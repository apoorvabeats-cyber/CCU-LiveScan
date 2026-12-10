import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BookOpen,
  Brain,
  Check,
  ClipboardList,
  Eye,
  MessageSquare,
  Mic,
  Pencil,
  RotateCcw,
  ScanLine,
  ShieldAlert,
  Stethoscope,
  X,
} from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";
import { assess } from "@/lib/ccu/assess";
import { sanitizeVitals } from "@/lib/ccu/monitor";
import { SCENARIOS, createSession, reduce, reviveSession } from "@/lib/ccu/session";
import type { Action, Differential, Exam, GcsInput, Session, StageId, Vitals, WellsItems, YesNo } from "@/lib/ccu/types";
import { ScanViewport } from "./ScanViewport";

const STORAGE_KEY = "ccu-cia-session-v1";

const STAGES: { id: StageId; label: string }[] = [
  { id: "observe", label: "Observe" },
  { id: "understand", label: "Understand" },
  { id: "ask", label: "Ask" },
  { id: "reason", label: "Reason" },
  { id: "diagnose", label: "Diagnose" },
  { id: "await-doctor", label: "Doctor" },
  { id: "plan", label: "Plan" },
  { id: "reassess", label: "Reassess" },
];

const PORTS = [
  { id: "livescan", label: "LiveScan" },
  { id: "shock", label: "Shock Simulator" },
  { id: "vent", label: "Ventilator Simulator" },
  { id: "abg", label: "ABG" },
  { id: "ecg", label: "ECG" },
  { id: "mdt", label: "MDT" },
  { id: "antimicrobial", label: "Antimicrobial Lab" },
  { id: "guidelines", label: "Guidelines" },
];

const ENGINE_ICON = {
  orchestrator: Brain,
  vision: Eye,
  monitor: Activity,
  conversation: MessageSquare,
  examination: Stethoscope,
  diagnostic: ClipboardList,
  guideline: BookOpen,
  treatment: ShieldAlert,
} as const;

const EXAM_FIELDS: { key: keyof Exam; label: string; options: { id: string; label: string }[] }[] = [
  { key: "painOutOfProportion", label: "Pain out of proportion", options: yesNoOptions() },
  { key: "crepitus", label: "Crepitus", options: yesNoOptions() },
  { key: "fluctuance", label: "Fluctuance", options: yesNoOptions() },
  { key: "chestPain", label: "Chest pain", options: yesNoOptions() },
  { key: "crackles", label: "Crackles", options: yesNoOptions() },
  { key: "focalNeuro", label: "Focal neurological sign", options: yesNoOptions() },
  { key: "sourceSuspected", label: "Infectious source suspected", options: yesNoOptions() },
  { key: "supplementalO2", label: "Supplemental oxygen", options: yesNoOptions() },
  { key: "hypercapnicFailure", label: "Hypercapnic respiratory failure", options: yesNoOptions() },
  { key: "ketones", label: "Ketones", options: [{ id: "unknown", label: "Unknown" }, { id: "positive", label: "Positive" }, { id: "negative", label: "Negative" }] },
  { key: "conscious", label: "Consciousness", options: [{ id: "unknown", label: "Unknown" }, { id: "alert", label: "Alert" }, { id: "not-alert", label: "Not alert" }] },
  { key: "workOfBreathing", label: "Work of breathing", options: [{ id: "unknown", label: "Unknown" }, { id: "normal", label: "Normal" }, { id: "increased", label: "Increased" }] },
];

const WELLS_FIELDS: { key: keyof WellsItems; label: string }[] = [
  { key: "activeCancer", label: "Active cancer" },
  { key: "paralysisOrPlaster", label: "Paralysis, paresis, or plaster" },
  { key: "bedriddenOrSurgery", label: "Bedridden ≥3 days or recent surgery" },
  { key: "localizedTenderness", label: "Tenderness along the deep veins" },
  { key: "entireLegSwollen", label: "Entire leg swollen" },
  { key: "calfSwelling3cm", label: "Calf ≥3 cm larger" },
  { key: "pittingEdema", label: "Pitting edema, symptomatic leg only" },
  { key: "collateralVeins", label: "Collateral superficial veins" },
  { key: "previousDvt", label: "Previous DVT" },
  { key: "alternativeAsLikely", label: "Alternative diagnosis at least as likely" },
];

function yesNoOptions() {
  return [
    { id: "unknown", label: "Unknown" },
    { id: "yes", label: "Yes" },
    { id: "no", label: "No" },
  ];
}

function stageIndex(stage: StageId): number {
  if (stage === "await-doctor") return STAGES.findIndex((item) => item.id === "diagnose");
  return STAGES.findIndex((item) => item.id === stage);
}

export function Workstation() {
  const [session, setSession] = useState<Session>(createSession);
  const [hydrated, setHydrated] = useState(false);
  const [warn, setWarn] = useState("");
  const [line, setLine] = useState("");
  const [modifyId, setModifyId] = useState<string | null>(null);
  const [modifyNote, setModifyNote] = useState("");
  const [reassessNote, setReassessNote] = useState("");
  const [spoken, setSpoken] = useState("");
  const view = useMemo(() => assess(session), [session]);

  useEffect(() => {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const revived = reviveSession(JSON.parse(raw));
        if (revived) setSession(revived);
      } catch {
        /* keep the fresh session */
      }
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  }, [session, hydrated]);

  function dispatch(action: Action) {
    setWarn("");
    setSession((current) => reduce(current, action));
  }

  function commitVital(key: keyof Vitals, raw: string) {
    if (raw.trim() === "") return;
    const value = Number(raw);
    const result = sanitizeVitals({ [key]: value });
    if (result.rejected.length) {
      setWarn(result.rejected[0] ?? "Value refused.");
      return;
    }
    dispatch({ type: "vitals", vitals: result.vitals, trend: true });
  }

  function listen() {
    const host = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const Ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
    if (!Ctor) {
      setSpoken("Speech recognition is not available in this browser.");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript ?? "";
      setSpoken(text ? `Heard: ${text}. Tap the answer yourself — speech does not accept a diagnosis.` : "Nothing was recognized.");
    };
    rec.onerror = () => setSpoken("Speech recognition failed.");
    rec.start();
  }

  const active = stageIndex(view.stage);

  return (
    <main className="mx-auto min-h-dvh max-w-6xl px-4 pt-6 pb-16">
      <header className="mb-5 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-cyan uppercase">CCU Clinical Intelligence</p>
          <h1 className="font-display text-4xl leading-tight text-fg">LiveScan</h1>
          <p className="mt-1 max-w-xl text-sm text-muted">One assistant. One patient state. Seven engines. A plan opens only after you accept a diagnosis.</p>
        </div>
        <button type="button" className="tap shrink-0" onClick={() => dispatch({ type: "reset" })}>
          <span className="inline-flex items-center gap-2">
            <RotateCcw className="size-4" aria-hidden="true" />
            New session
          </span>
        </button>
      </header>

      <p className="mb-4 text-sm text-warn">Educational illustration. Not a medical device. Not for the diagnosis or treatment of a real patient.</p>

      {view.urgent.length > 0 && (
        <div className="urgent-bar mb-4 rounded-xl border border-danger bg-surface px-4 py-3">
          <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-danger">
            <ShieldAlert className="size-4" aria-hidden="true" />
            Urgent finding. The rest of the scan does not come first.
          </p>
          <ul className="space-y-1 text-sm text-fg">
            {view.urgent.map((alert) => (
              <li key={alert.id}>{alert.text}</li>
            ))}
          </ul>
        </div>
      )}

      <ol className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {STAGES.map((stage, index) => (
          <li
            key={stage.id}
            className={`shrink-0 rounded-full border px-3 py-2 text-xs ${index <= active ? "border-cyan text-cyan" : "border-line text-muted"}`}
          >
            {stage.label}
          </li>
        ))}
      </ol>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <div className="grid gap-4">
          <ScanViewport
            activeKeys={session.findings.map((finding) => finding.key)}
            latencyMs={session.scanLatencyMs}
            onSignals={(signals, latencyMs) => dispatch({ type: "vision", signals, latencyMs })}
          />

          <section className="card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-display text-2xl">Conversation</h2>
              <button type="button" className="tap" onClick={listen}>
                <span className="inline-flex items-center gap-2">
                  <Mic className="size-4" aria-hidden="true" />
                  Speak
                </span>
              </button>
            </div>
            {spoken && <p className="mb-3 text-sm text-muted">{spoken}</p>}
            <div className="grid max-h-80 gap-2 overflow-y-auto pr-1">
              {session.transcript.map((item) => (
                <p
                  key={item.id}
                  className={`rounded-lg px-3 py-2 text-sm leading-relaxed ${item.role === "assistant" ? "border-l-2 border-cyan bg-bg" : "bg-surface-2 text-muted"}`}
                >
                  <span className="mb-1 block text-xs tracking-wide text-muted uppercase">{item.role === "assistant" ? "Assistant" : "Doctor"}</span>
                  {item.text}
                </p>
              ))}
            </div>
            {view.question && (
              <div className="mt-3 grid gap-2">
                {view.question.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className="tap"
                    onClick={() =>
                      dispatch({
                        type: "answer",
                        questionId: view.question?.id ?? "",
                        optionId: option.id,
                        label: option.label,
                      })
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </section>

          {session.findings.length > 0 && (
            <section className="card p-4">
              <h2 className="mb-3 font-display text-2xl">Findings</h2>
              <ul className="grid gap-2">
                {session.findings.map((finding) => (
                  <li key={finding.key} className="rounded-lg border border-line px-3 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm text-fg">{finding.label}</p>
                        <p className="text-xs text-muted">{finding.certainty}{finding.region ? ` · ${finding.region}` : ""}</p>
                        <p className="mt-1 text-sm text-muted">{finding.detail}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" className="tap px-2" aria-label={`Confirm ${finding.label}`} onClick={() => dispatch({ type: "confirm-finding", key: finding.key })}>
                          <Check className="size-4 text-ok" aria-hidden="true" />
                        </button>
                        <button type="button" className="tap px-2" aria-label={`Reject ${finding.label}`} onClick={() => dispatch({ type: "reject-finding", key: finding.key })}>
                          <X className="size-4 text-danger" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="grid gap-4">
          {view.checklist && (
            <section className="card p-4">
              <h2 className="mb-3 font-display text-2xl">Assistant assessment</h2>
              <dl className="grid gap-2">
                {view.checklist.map((row) => (
                  <div key={row.label} className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
                    <dt className="text-sm text-muted">{row.label}</dt>
                    <dd className="text-right text-sm text-fg">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <section className="card p-4">
            <h2 className="mb-1 font-display text-2xl">Provisional diagnosis</h2>
            <p className="mb-3 text-sm text-muted">{view.blockedReason || view.statement}</p>
            {view.differentials.length === 0 && <p className="text-sm text-muted">No ranked diagnosis yet.</p>}
            <div className="grid gap-3">
              {view.differentials.map((item) => (
                <DiagnosisCard
                  key={item.id}
                  item={item}
                  acceptedId={session.accepted?.id ?? null}
                  modifying={modifyId === item.id}
                  note={modifyNote}
                  onNote={setModifyNote}
                  onAccept={() => dispatch({ type: "accept", id: item.id })}
                  onReject={() => dispatch({ type: "reject-diagnosis", id: item.id })}
                  onModify={() => {
                    setModifyId(item.id);
                    setModifyNote("");
                  }}
                  onSaveModify={() => {
                    dispatch({ type: "modify", id: item.id, note: modifyNote });
                    setModifyId(null);
                  }}
                />
              ))}
            </div>
          </section>

          {view.plan && (
            <section className="card p-4">
              <h2 className="mb-1 font-display text-2xl">Plan</h2>
              <p className="mb-3 text-sm text-cyan">{view.plan.diagnosisLabel}</p>
              {view.plan.doctorNote && <p className="mb-3 text-sm text-muted">Your modification: {view.plan.doctorNote}</p>}
              <PlanList title="Investigations" items={view.plan.investigations} />
              <PlanList title="Treatment considerations" items={view.plan.considerations} />
              <PlanList title="Monitoring" items={view.plan.monitoring} />
              <PlanList title="Reassessment" items={view.plan.reassessment} />
              <ul className="mt-3 grid gap-2">
                {view.plan.guidelines.map((guide) => (
                  <li key={guide.id} className="text-sm text-muted">
                    <span className="text-fg">{guide.title}. </span>
                    {guide.point}
                  </li>
                ))}
              </ul>
              <div className="mt-4 grid gap-2">
                <label className="text-sm text-muted" htmlFor="reassess-note">
                  Response
                </label>
                <input id="reassess-note" className="field" value={reassessNote} onChange={(event) => setReassessNote(event.target.value)} placeholder="What changed" />
                <div className="grid grid-cols-3 gap-2">
                  {(["improved", "unchanged", "worse"] as const).map((response) => (
                    <button key={response} type="button" className="tap text-center" onClick={() => dispatch({ type: "reassess", response, note: reassessNote })}>
                      {response}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          <section className="card p-4">
            <h2 className="mb-3 font-display text-2xl">Rules, not a guess</h2>
            <dl className="grid gap-3">
              {(
                [
                  ["GCS", view.scores.gcs],
                  ["qSOFA", view.scores.qsofa],
                  ["NEWS2", view.scores.news2],
                  ["Shock index", view.scores.shockIndex],
                  ["MAP", view.scores.map],
                  ["KDIGO", view.scores.kdigo],
                  ["Wells", view.scores.wells],
                  ["Acid–base", view.scores.abg],
                ] as const
              ).map(([label, text]) => (
                <div key={label}>
                  <dt className="text-xs tracking-wide text-cyan uppercase">{label}</dt>
                  <dd className="text-sm text-fg">{text}</dd>
                </div>
              ))}
            </dl>
          </section>

          {(view.missing.length > 0 || view.contradictions.length > 0) && (
            <section className="card p-4">
              {view.contradictions.length > 0 && (
                <>
                  <h2 className="mb-2 font-display text-2xl">Contradictions</h2>
                  <ul className="mb-3 grid gap-1 text-sm text-warn">
                    {view.contradictions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </>
              )}
              {view.missing.length > 0 && (
                <>
                  <h2 className="mb-2 font-display text-2xl">Still missing</h2>
                  <ul className="grid gap-1 text-sm text-muted">
                    {view.missing.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>
      </div>

      <section className="card mt-4 p-4">
        <h2 className="mb-1 font-display text-2xl">Illustrative sessions</h2>
        <p className="mb-3 text-sm text-muted">Not real patients. The limb case is the worked examination.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {SCENARIOS.map((scenario) => (
            <button key={scenario.id} type="button" className="tap" onClick={() => dispatch({ type: "scenario", id: scenario.id })}>
              <span className="block text-fg">{scenario.title}</span>
              <span className="block text-sm text-muted">{scenario.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card mt-4 p-4">
        <h2 className="mb-1 flex items-center gap-2 font-display text-2xl">
          <ScanLine className="size-5 text-cyan" aria-hidden="true" />
          Monitor
        </h2>
        <p className="mb-3 text-sm text-muted">Paste a bedside line. Values outside a plausible range are refused.</p>
        <form
          className="mb-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            dispatch({ type: "monitor-line", line });
            setLine("");
          }}
        >
          <input className="field" value={line} onChange={(event) => setLine(event.target.value)} aria-label="Monitor line" placeholder="HR 110 BP 88/50 SpO2 94 RR 24" />
          <button type="submit" className="tap tap-primary shrink-0">
            Read
          </button>
        </form>
        {warn && <p className="mb-3 text-sm text-warn">{warn}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <VitalField label="HR" unit="/min" value={session.vitals.hr} onCommit={(raw) => commitVital("hr", raw)} />
          <VitalField label="Systolic" unit="mmHg" value={session.vitals.sbp} onCommit={(raw) => commitVital("sbp", raw)} />
          <VitalField label="Diastolic" unit="mmHg" value={session.vitals.dbp} onCommit={(raw) => commitVital("dbp", raw)} />
          <VitalField label="RR" unit="/min" value={session.vitals.rr} onCommit={(raw) => commitVital("rr", raw)} />
          <VitalField label="SpO2" unit="%" value={session.vitals.spo2} onCommit={(raw) => commitVital("spo2", raw)} />
          <VitalField label="Temp" unit="°C" value={session.vitals.temp} onCommit={(raw) => commitVital("temp", raw)} />
          <VitalField label="Lactate" unit="mmol/L" value={session.vitals.lactate} onCommit={(raw) => commitVital("lactate", raw)} />
          <VitalField label="Glucose" unit="mg/dL" value={session.vitals.glucose} onCommit={(raw) => commitVital("glucose", raw)} />
          <VitalField label="Creatinine" unit="mg/dL" value={session.vitals.creatinine} onCommit={(raw) => commitVital("creatinine", raw)} />
          <VitalField label="Baseline Cr" unit="mg/dL" value={session.vitals.baselineCreatinine} onCommit={(raw) => commitVital("baselineCreatinine", raw)} />
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <VitalField label="pH" value={session.abg.ph} onCommit={(raw) => commitAbg(raw, "ph", dispatch, setWarn)} />
          <VitalField label="PaCO2" unit="mmHg" value={session.abg.pco2} onCommit={(raw) => commitAbg(raw, "pco2", dispatch, setWarn)} />
          <VitalField label="HCO3" unit="mmol/L" value={session.abg.hco3} onCommit={(raw) => commitAbg(raw, "hco3", dispatch, setWarn)} />
        </div>
        {session.trend.length > 1 && (
          <div className="mt-4 h-28">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={session.trend}>
                <CartesianGrid stroke="var(--color-line)" vertical={false} />
                <YAxis hide domain={["dataMin - 5", "dataMax + 5"]} />
                <Tooltip contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-line)", color: "var(--color-fg)" }} />
                <Line type="monotone" dataKey="hr" stroke="var(--color-cyan)" dot={false} strokeWidth={2} isAnimationActive={false} />
                <Line type="monotone" dataKey="sbp" stroke="var(--color-warn)" dot={false} strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {session.ventNote && <p className="mt-3 text-sm text-muted">{session.ventNote}</p>}
        {session.mdtNote && <p className="mt-2 text-sm text-muted">{session.mdtNote}</p>}
        {session.microNote && <p className="mt-2 text-sm text-muted">{session.microNote}</p>}
      </section>

      <GcsPad value={session.gcs} onChange={(gcs) => dispatch({ type: "gcs", gcs })} />

      <details className="card mt-4 p-4">
        <summary className="min-h-11 cursor-pointer text-lg">Examination</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {EXAM_FIELDS.map((field) => (
            <label key={field.key} className="grid gap-1 text-sm text-muted">
              {field.label}
              <select
                className="field"
                value={String(session.exam[field.key])}
                onChange={(event) => dispatch({ type: "exam", patch: { [field.key]: event.target.value } })}
              >
                {field.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>

      <details className="card mt-4 p-4">
        <summary className="min-h-11 cursor-pointer text-lg">Wells score for DVT</summary>
        <p className="mt-2 text-sm text-muted">Every item has to be answered. An unknown item is not scored as zero.</p>
        <div className="mt-3 grid gap-3">
          {WELLS_FIELDS.map((field) => (
            <label key={field.key} className="grid gap-1 text-sm text-muted">
              {field.label}
              <select
                className="field"
                value={session.wells[field.key]}
                onChange={(event) => dispatch({ type: "wells", patch: { [field.key]: event.target.value as YesNo } })}
              >
                <option value="unknown">Unknown</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
          ))}
        </div>
      </details>

      <section className="mt-4">
        <h2 className="mb-2 font-display text-2xl">Same patient, other modules</h2>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {PORTS.map((port) => {
            const on = session.modules.includes(port.id);
            return (
              <button
                key={port.id}
                type="button"
                className={`tap shrink-0 ${on ? "border-cyan text-cyan" : ""}`}
                onClick={() => dispatch({ type: "module", id: port.id })}
              >
                {port.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4 grid gap-2 sm:grid-cols-2">
        {view.engines.map((engine) => {
          const Icon = ENGINE_ICON[engine.id];
          return (
            <article key={engine.id} className="card p-3">
              <div className="mb-1 flex items-center gap-2">
                <Icon className="size-4 text-violet" aria-hidden="true" />
                <h3 className="text-sm text-fg">{engine.label}</h3>
                <span className="ml-auto text-xs text-muted">{engine.state}</span>
              </div>
              <p className="text-sm text-muted">{engine.detail}</p>
            </article>
          );
        })}
      </section>
    </main>
  );
}

function commitAbg(raw: string, key: "ph" | "pco2" | "hco3", dispatch: (action: Action) => void, setWarn: (value: string) => void) {
  if (raw.trim() === "") return;
  const value = Number(raw);
  if (!Number.isFinite(value)) return;
  const limits = { ph: [6.8, 7.8], pco2: [5, 130], hco3: [2, 60] } as const;
  const [min, max] = limits[key];
  if (value < min || value > max) {
    setWarn(`${key} ${value} was not stored — outside ${min}–${max}.`);
    return;
  }
  dispatch({ type: "abg", abg: { [key]: value } });
}

function DiagnosisCard({
  item,
  acceptedId,
  modifying,
  note,
  onNote,
  onAccept,
  onReject,
  onModify,
  onSaveModify,
}: {
  item: Differential;
  acceptedId: string | null;
  modifying: boolean;
  note: string;
  onNote: (value: string) => void;
  onAccept: () => void;
  onReject: () => void;
  onModify: () => void;
  onSaveModify: () => void;
}) {
  const ready = item.likelihood !== "insufficient";
  return (
    <article className="rounded-lg border border-line p-3">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h3 className="text-base text-fg">{item.label}</h3>
        <span className="text-xs text-muted">{item.likelihood}</span>
      </div>
      {item.support.map((line) => (
        <p key={line} className="text-sm text-ok">{line}</p>
      ))}
      {item.against.map((line) => (
        <p key={line} className="text-sm text-warn">{line}</p>
      ))}
      {item.missing.map((line) => (
        <p key={line} className="text-sm text-muted">{line}</p>
      ))}
      {acceptedId === item.id && <p className="mt-2 text-sm text-cyan">Accepted by you.</p>}
      {ready && acceptedId !== item.id && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button type="button" className="tap tap-primary justify-center text-center" onClick={onAccept}>
            Accept
          </button>
          <button type="button" className="tap justify-center text-center" onClick={onModify}>
            <span className="inline-flex items-center gap-1">
              <Pencil className="size-4" aria-hidden="true" />
              Modify
            </span>
          </button>
          <button type="button" className="tap justify-center text-center" onClick={onReject}>
            Reject
          </button>
        </div>
      )}
      {!ready && <p className="mt-2 text-sm text-muted">Not enough to accept.</p>}
      {modifying && (
        <div className="mt-2 grid gap-2">
          <input className="field" value={note} onChange={(event) => onNote(event.target.value)} aria-label="Modification" placeholder="Your wording" />
          <button type="button" className="tap tap-primary" onClick={onSaveModify}>
            Accept with this modification
          </button>
        </div>
      )}
    </article>
  );
}

function PlanList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="mt-3">
      <h3 className="text-sm text-cyan">{title}</h3>
      <ul className="mt-1 grid gap-1">
        {items.map((item) => (
          <li key={item} className="text-sm text-fg">{item}</li>
        ))}
      </ul>
    </div>
  );
}

function VitalField({ label, unit, value, onCommit }: { label: string; unit?: string; value?: number; onCommit: (raw: string) => void }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => {
    setText(value == null ? "" : String(value));
  }, [value]);
  return (
    <label className="grid gap-1 text-xs text-muted">
      {label}
      {unit ? ` (${unit})` : ""}
      <input
        className="field"
        inputMode="decimal"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => onCommit(text)}
      />
    </label>
  );
}

const EYES = ["None", "To pain", "To speech", "Spontaneous"];
const VERBAL = ["None", "Incomprehensible", "Words", "Confused", "Oriented"];
const MOTOR = ["None", "Extension", "Abnormal flexion", "Withdraws", "Localizes", "Obeys"];

function GcsPad({ value, onChange }: { value: GcsInput | null; onChange: (gcs: GcsInput) => void }) {
  const [eyes, setEyes] = useState<number>(value?.e ?? 0);
  const [verbal, setVerbal] = useState<number | "T">(value?.v ?? 0);
  const [motor, setMotor] = useState<number>(value?.m ?? 0);
  useEffect(() => {
    setEyes(value?.e ?? 0);
    setVerbal(value?.v ?? 0);
    setMotor(value?.m ?? 0);
  }, [value]);

  function commit(nextE: number, nextV: number | "T", nextM: number) {
    if (nextE >= 1 && nextE <= 4 && nextM >= 1 && nextM <= 6 && (nextV === "T" || (nextV >= 1 && nextV <= 5))) {
      onChange({ e: nextE as GcsInput["e"], v: nextV as GcsInput["v"], m: nextM as GcsInput["m"] });
    }
  }

  return (
    <section className="card mt-4 p-4">
      <h2 className="mb-1 font-display text-2xl">Glasgow Coma Scale</h2>
      <p className="mb-3 text-sm text-muted">Scored by the three responses. T means the verbal score was not measured.</p>
      <ChoiceRow
        label="Eyes"
        options={EYES.map((label, index) => ({ id: String(index + 1), label: `${index + 1} ${label}` }))}
        selected={eyes ? String(eyes) : ""}
        onSelect={(id) => {
          const next = Number(id);
          setEyes(next);
          commit(next, verbal, motor);
        }}
      />
      <ChoiceRow
        label="Verbal"
        options={[...VERBAL.map((label, index) => ({ id: String(index + 1), label: `${index + 1} ${label}` })), { id: "T", label: "T Tube" }]}
        selected={verbal ? String(verbal) : ""}
        onSelect={(id) => {
          const next = id === "T" ? "T" : Number(id);
          setVerbal(next);
          commit(eyes, next, motor);
        }}
      />
      <ChoiceRow
        label="Motor"
        options={MOTOR.map((label, index) => ({ id: String(index + 1), label: `${index + 1} ${label}` }))}
        selected={motor ? String(motor) : ""}
        onSelect={(id) => {
          const next = Number(id);
          setMotor(next);
          commit(eyes, verbal, next);
        }}
      />
    </section>
  );
}

function ChoiceRow({
  label,
  options,
  selected,
  onSelect,
}: {
  label: string;
  options: { id: string; label: string }[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="mb-3">
      <p className="mb-1 text-xs tracking-wide text-muted uppercase">{label}</p>
      <div className="flex gap-2 overflow-x-auto">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`tap shrink-0 ${selected === option.id ? "border-cyan text-cyan" : ""}`}
            onClick={() => onSelect(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type SpeechRec = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
};
