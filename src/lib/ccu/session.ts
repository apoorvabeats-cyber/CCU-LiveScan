import { assess, openingStatement } from "./assess.ts";
import { parseMonitorLine, sanitizeVitals } from "./monitor.ts";
import type { Abg, Action, Exam, Finding, GcsInput, Session, Vitals, WellsItems, YesNo } from "./types.ts";

const unknown = "unknown" as const;

export function emptyExam(): Exam {
  return {
    limbWarm: unknown,
    limbTender: unknown,
    limbSwelling: unknown,
    fluctuance: unknown,
    crepitus: unknown,
    painOutOfProportion: unknown,
    pulses: unknown,
    capillaryRefill: unknown,
    vascular: unknown,
    chestPain: unknown,
    workOfBreathing: unknown,
    crackles: unknown,
    focalNeuro: unknown,
    sourceSuspected: unknown,
    supplementalO2: unknown,
    hypercapnicFailure: unknown,
    conscious: unknown,
    ketones: unknown,
  };
}

export function emptyWells(): WellsItems {
  return {
    activeCancer: unknown,
    paralysisOrPlaster: unknown,
    bedriddenOrSurgery: unknown,
    localizedTenderness: unknown,
    entireLegSwollen: unknown,
    calfSwelling3cm: unknown,
    pittingEdema: unknown,
    collateralVeins: unknown,
    previousDvt: unknown,
    alternativeAsLikely: unknown,
  };
}

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

export function createSession(): Session {
  return {
    findings: [],
    rejectedFindingKeys: [],
    lockedFindingKeys: [],
    rejectedDiagnoses: [],
    exam: emptyExam(),
    wells: emptyWells(),
    vitals: {},
    abg: {},
    gcs: null,
    trend: [],
    accepted: null,
    reassess: null,
    transcript: [{ id: "open", role: "assistant", text: openingStatement() }],
    scanLatencyMs: 0,
    modules: ["livescan"],
    ventNote: "",
    mdtNote: "",
    microNote: "",
  };
}

function narrate(session: Session, doctorLine?: string): Session {
  const transcript = doctorLine
    ? [...session.transcript, { id: nextId("doc"), role: "doctor" as const, text: doctorLine }]
    : [...session.transcript];
  const draft = { ...session, transcript };
  const statement = assess(draft).statement;
  const question = assess(draft).question;
  const text = question ? `${statement}\n\n${question.prompt}` : statement;
  const last = [...transcript].reverse().find((item) => item.role === "assistant");
  if (last?.text === text) return draft;
  return {
    ...draft,
    transcript: [...transcript, { id: nextId("asst"), role: "assistant", text }],
  };
}

function upsertFinding(session: Session, finding: Finding): Session {
  if (session.rejectedFindingKeys.includes(finding.key)) return session;
  if (session.lockedFindingKeys.includes(finding.key)) return session;
  const findings = session.findings.filter((item) => item.key !== finding.key);
  findings.push(finding);
  return { ...session, findings };
}

function applyVitals(session: Session, patch: Vitals, trend: boolean): Session {
  const merged: Vitals = { ...session.vitals, ...patch };
  const next: Session = { ...session, vitals: merged };
  if (!trend) return next;
  return {
    ...next,
    trend: [
      ...session.trend,
      { t: session.trend.length + 1, hr: merged.hr, sbp: merged.sbp, spo2: merged.spo2, rr: merged.rr },
    ].slice(-24),
  };
}

function applyAnswer(session: Session, questionId: string, optionId: string): Session {
  const exam = { ...session.exam };
  const wells = { ...session.wells };
  if (questionId === "warm-tender") {
    if (optionId === "both") {
      exam.limbWarm = "yes";
      exam.limbTender = "yes";
    } else if (optionId === "warm-only") {
      exam.limbWarm = "yes";
      exam.limbTender = "no";
    } else if (optionId === "tender-only") {
      exam.limbWarm = "no";
      exam.limbTender = "yes";
    } else {
      exam.limbWarm = "no";
      exam.limbTender = "no";
    }
  }
  if (questionId === "limb-triad") {
    if (optionId === "all") {
      exam.limbSwelling = "yes";
      exam.limbWarm = "yes";
      exam.limbTender = "yes";
    } else if (optionId === "swollen-only") {
      exam.limbSwelling = "yes";
      exam.limbWarm = "no";
      exam.limbTender = "no";
    } else {
      exam.limbSwelling = "no";
      exam.limbWarm = "no";
      exam.limbTender = "no";
    }
  }
  if (questionId === "vascular") {
    if (optionId === "adequate") {
      exam.vascular = "adequate";
      exam.pulses = "present";
      exam.capillaryRefill = "brisk";
    } else if (optionId === "threatened") {
      exam.vascular = "threatened";
      exam.pulses = "absent";
      exam.capillaryRefill = "delayed";
    } else {
      exam.vascular = "deferred";
    }
  }
  if (questionId === "nec-flags") {
    if (optionId === "neither") {
      exam.painOutOfProportion = "no";
      exam.crepitus = "no";
    } else if (optionId === "pain") {
      exam.painOutOfProportion = "yes";
      exam.crepitus = "no";
    } else if (optionId === "crepitus") {
      exam.painOutOfProportion = "no";
      exam.crepitus = "yes";
    } else {
      exam.painOutOfProportion = "yes";
      exam.crepitus = "yes";
    }
  }
  if (questionId === "ketones") {
    exam.ketones = optionId === "positive" ? "positive" : "negative";
  }
  return { ...session, exam, wells };
}

function scenarioLimb(session: Session): Session {
  let next = upsertFinding(session, {
    key: "vision.erythema.legR",
    engine: "vision",
    label: "Visual erythema",
    detail: "Illustrative finding, not a live camera frame and not a real patient.",
    certainty: "observed",
    region: "Frame-right lower limb",
    urgent: false,
  });
  next = upsertFinding(next, {
    key: "history.unilateral-swelling",
    engine: "history",
    label: "Unilateral swelling",
    detail: "Illustrative examination finding. The camera does not measure swelling.",
    certainty: "observed",
    region: "Lower limb",
    urgent: false,
  });
  next.exam = { ...next.exam, limbSwelling: "yes" };
  return next;
}

function scenarioShock(session: Session): Session {
  let next = applyVitals(session, { hr: 128, sbp: 78, dbp: 46, rr: 30, temp: 38.9, spo2: 93, lactate: 4.6 }, true);
  next = {
    ...next,
    exam: { ...next.exam, sourceSuspected: "yes", supplementalO2: "yes", conscious: "not-alert" },
    modules: [...new Set([...next.modules, "shock"])],
  };
  return next;
}

function scenarioGcs(session: Session): Session {
  const gcs: GcsInput = { e: 2, v: 2, m: 4 };
  return { ...session, gcs, exam: { ...session.exam, conscious: "not-alert" } };
}

function scenarioAki(session: Session): Session {
  return applyVitals(session, { creatinine: 2.4, baselineCreatinine: 0.9, urineMlKgH: 0.3, urineHours: 14 }, false);
}

function scenarioAirway(session: Session): Session {
  return applyVitals(
    { ...session, exam: { ...session.exam, workOfBreathing: "increased", supplementalO2: "yes" } },
    { spo2: 86, rr: 32, hr: 118, sbp: 104, dbp: 68 },
    true,
  );
}

export function applyScenario(session: Session, id: string): Session {
  if (id === "limb") return scenarioLimb(session);
  if (id === "shock") return scenarioShock(session);
  if (id === "gcs") return scenarioGcs(session);
  if (id === "aki") return scenarioAki(session);
  if (id === "airway") return scenarioAirway(session);
  return session;
}

export const SCENARIOS: { id: string; title: string; detail: string }[] = [
  { id: "limb", title: "Unilateral limb", detail: "The worked example. Illustrative, not a real patient." },
  { id: "shock", title: "Shock physiology", detail: "Hypotension, fever, lactate. Source marked suspected." },
  { id: "gcs", title: "Low GCS", detail: "E2 V2 M4, scored by the scale, not by a model." },
  { id: "aki", title: "KDIGO inputs", detail: "Creatinine rise plus timed oliguria." },
  { id: "airway", title: "Hypoxaemia", detail: "SpO2 under 90 interrupts the rest of the scan." },
];

function importModule(session: Session, id: string): Session {
  const modules = [...new Set([...session.modules, id])];
  if (id === "shock") {
    return narrate(applyVitals({ ...session, modules, exam: { ...session.exam, sourceSuspected: session.exam.sourceSuspected } }, { hr: 124, sbp: 82, dbp: 48, rr: 28 }, true));
  }
  if (id === "vent") {
    return narrate({
      ...session,
      modules,
      ventNote: "Ventilator context imported: plateau pressure 32 cmH2O, PEEP 10, FiO2 0.60. Context only. Nothing is changed on a ventilator.",
    });
  }
  if (id === "abg") {
    const abg: Abg = { ph: 7.22, pco2: 28, hco3: 12 };
    return narrate(applyVitals({ ...session, modules, abg }, { lactate: 4.6 }, true));
  }
  if (id === "ecg") {
    return narrate({
      ...session,
      modules: [...new Set([...modules, "abg"])],
      findings: session.findings.some((item) => item.key === "module.ecg")
        ? session.findings
        : [
            ...session.findings,
            {
              key: "module.ecg",
              engine: "module",
              label: "ECG context",
              detail: "Sinus tachycardia was imported as context. The tracing was not interpreted here.",
              certainty: "observed",
              urgent: false,
            },
          ],
    });
  }
  if (id === "mdt") {
    return narrate({
      ...session,
      modules,
      mdtNote: "MDT context: an infected source is a concern. It is not confirmed by the meeting note alone.",
      exam: { ...session.exam, sourceSuspected: "yes" },
    });
  }
  if (id === "antimicrobial") {
    return narrate({
      ...session,
      modules,
      microNote: "Antimicrobial lab: no culture result is in this session. No agent is recommended.",
    });
  }
  if (id === "guidelines") {
    return narrate({ ...session, modules });
  }
  return { ...session, modules };
}

export function reduce(session: Session, action: Action): Session {
  if (action.type === "reset") return createSession();
  if (action.type === "scenario") {
    const fresh = createSession();
    return narrate(applyScenario(fresh, action.id));
  }
  if (action.type === "vision") {
    let next: Session = { ...session, scanLatencyMs: action.latencyMs };
    const incoming = new Set(action.signals.map((signal) => signal.key));
    next = {
      ...next,
      findings: next.findings.filter((finding) => finding.engine !== "vision" || incoming.has(finding.key) || next.lockedFindingKeys.includes(finding.key) || next.rejectedFindingKeys.includes(finding.key)),
    };
    for (const signal of action.signals) {
      next = upsertFinding(next, {
        key: signal.key,
        engine: "vision",
        label: signal.label,
        detail: signal.detail,
        certainty: "suspected",
        region: signal.region,
        urgent: signal.urgent,
      });
    }
    return narrate(next);
  }
  if (action.type === "reject-finding") {
    return narrate({
      ...session,
      rejectedFindingKeys: [...new Set([...session.rejectedFindingKeys, action.key])],
      lockedFindingKeys: session.lockedFindingKeys.filter((key) => key !== action.key),
      findings: session.findings.filter((finding) => finding.key !== action.key),
    });
  }
  if (action.type === "confirm-finding") {
    return narrate({
      ...session,
      lockedFindingKeys: [...new Set([...session.lockedFindingKeys, action.key])],
      findings: session.findings.map((finding) =>
        finding.key === action.key ? { ...finding, certainty: "doctor-confirmed" } : finding,
      ),
    });
  }
  if (action.type === "vitals") {
    const clean = sanitizeVitals(action.vitals);
    return narrate(applyVitals(session, clean.vitals, action.trend));
  }
  if (action.type === "monitor-line") {
    const parsed = parseMonitorLine(action.line);
    const note = parsed.rejected.length ? ` Refused: ${parsed.rejected.join(" ")}` : "";
    const doctor = parsed.accepted.length ? `Monitor line stored: ${parsed.accepted.join(", ")}.${note}` : `Nothing on that line was stored.${note}`;
    return narrate(applyVitals(session, parsed.vitals, true), doctor);
  }
  if (action.type === "abg") return narrate({ ...session, abg: { ...session.abg, ...action.abg } });
  if (action.type === "gcs") return narrate({ ...session, gcs: action.gcs });
  if (action.type === "exam") return narrate({ ...session, exam: { ...session.exam, ...action.patch } });
  if (action.type === "wells") return narrate({ ...session, wells: { ...session.wells, ...action.patch } });
  if (action.type === "answer") {
    return narrate(applyAnswer(session, action.questionId, action.optionId), action.label);
  }
  if (action.type === "accept") {
    const view = assess(session);
    const diagnosis = view.differentials.find((item) => item.id === action.id && item.likelihood !== "insufficient");
    if (!diagnosis) return session;
    return narrate({
      ...session,
      accepted: { id: diagnosis.id, label: diagnosis.label, note: "" },
      reassess: null,
    });
  }
  if (action.type === "modify") {
    const view = assess(session);
    const diagnosis = view.differentials.find((item) => item.id === action.id && item.likelihood !== "insufficient");
    if (!diagnosis) return session;
    const label = action.note.trim() ? `${diagnosis.label} — ${action.note.trim()}` : diagnosis.label;
    return narrate({
      ...session,
      accepted: { id: diagnosis.id, label, note: action.note.trim() },
      reassess: null,
    });
  }
  if (action.type === "reject-diagnosis") {
    return narrate({
      ...session,
      rejectedDiagnoses: [...new Set([...session.rejectedDiagnoses, action.id])],
      accepted: session.accepted?.id === action.id ? null : session.accepted,
    }, "Rejected.");
  }
  if (action.type === "reassess") {
    if (!session.accepted) return session;
    return narrate({ ...session, reassess: { response: action.response, note: action.note } });
  }
  if (action.type === "module") return importModule(session, action.id);
  return session;
}

export function reviveSession(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<Session>;
  if (!Array.isArray(candidate.transcript) || !candidate.exam || !candidate.vitals || !candidate.wells) return null;
  const blank = createSession();
  return {
    ...blank,
    ...candidate,
    exam: { ...blank.exam, ...candidate.exam },
    wells: { ...blank.wells, ...candidate.wells },
    vitals: candidate.vitals ?? {},
    abg: candidate.abg ?? {},
    findings: Array.isArray(candidate.findings) ? candidate.findings : [],
    transcript: candidate.transcript.length ? candidate.transcript : blank.transcript,
  };
}

export const yesNo = ["unknown", "yes", "no"] as YesNo[];
