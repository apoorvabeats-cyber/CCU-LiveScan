import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assess } from "./assess.ts";
import { parseMonitorLine } from "./monitor.ts";
import { glasgowComaScale, interpretAbg, kdigo, qsofa, wellsDvt } from "./scores.ts";
import { createSession, emptyWells, reduce } from "./session.ts";
import { classifyFrame, type Frame } from "./vision.ts";

function paint(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Frame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x / width, y / height);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

const skin = (x: number, y: number): [number, number, number] => {
  if (x > 0.54 && x < 0.84 && y > 0.58) return [210, 64, 64];
  return [190, 156, 136];
};

describe("validated scores", () => {
  it("scores GCS and refuses an impossible eye score", () => {
    const low = glasgowComaScale(2, 2, 4);
    assert.equal(low.total, 8);
    assert.equal(low.severe, true);
    assert.equal(low.display, "E2V2M4 = 8");
    const tube = glasgowComaScale(3, "T", 5);
    assert.equal(tube.total, 9);
    assert.match(tube.display, /T/);
    assert.match(tube.note, /not measured/);
    assert.throws(() => glasgowComaScale(5, 1, 6), /Eye response/);
  });

  it("does not invent qSOFA, NEWS, KDIGO, or Wells when inputs are missing", () => {
    const partial = qsofa({ rr: 28 }, null, "unknown");
    assert.equal(partial.score, null);
    assert.match(partial.text, /not scored/);
    const full = qsofa({ rr: 24, sbp: 88 }, glasgowComaScale(4, 5, 6), "alert");
    assert.equal(full.score, 2);
    const renal = kdigo({ creatinine: 2.4, baselineCreatinine: 0.9 });
    assert.equal(renal.stage, 2);
    assert.equal(kdigo({ creatinine: 2.4 }).stage, null);
    assert.equal(wellsDvt(emptyWells()).score, null);
  });

  it("refuses a single acid-base label when both processes are present", () => {
    assert.match(interpretAbg({ ph: 7.2, pco2: 55, hco3: 12 }), /not forced into a single label/);
    assert.match(interpretAbg({ ph: 7.4, pco2: 40, hco3: 24 }), /No primary acid–base label/);
  });

  it("stores plausible monitor values and drops impossible ones", () => {
    const parsed = parseMonitorLine("HR 999 BP 86/48 SpO2 91 RR 28 Temp 38.9 Lactate 4.2");
    assert.equal(parsed.vitals.hr, undefined);
    assert.equal(parsed.vitals.sbp, 86);
    assert.equal(parsed.vitals.dbp, 48);
    assert.equal(parsed.vitals.spo2, 91);
    assert.equal(parsed.vitals.lactate, 4.2);
    assert.ok(parsed.rejected.some((line) => /heart rate/.test(line)));
  });
});

describe("vision engine", () => {
  it("flags unilateral erythema without calling it swelling or cellulitis", () => {
    const report = classifyFrame(paint(160, 90, skin));
    const keys = report.signals.map((signal) => signal.key);
    assert.ok(keys.includes("vision.erythema.legR"));
    assert.ok(keys.includes("vision.asymmetry.legs"));
    assert.equal(keys.some((key) => /swell|cellulitis/i.test(key)), false);
    assert.equal(report.signals.some((signal) => /cellulitis|swelling is|swollen/i.test(`${signal.label}. ${signal.detail}`)), false);
  });

  it("ignores a whole-frame color cast", () => {
    const report = classifyFrame(paint(160, 90, () => [40, 70, 190]));
    assert.equal(report.signals.some((signal) => signal.key.includes("cyanosis")), false);
    assert.equal(report.signals.some((signal) => signal.key.includes("erythema")), false);
  });

  it("classifies a frame in milliseconds", () => {
    const frame = paint(160, 90, skin);
    const started = performance.now();
    for (let i = 0; i < 30; i += 1) classifyFrame(frame);
    const average = (performance.now() - started) / 30;
    assert.ok(average < 15, `average ${average} ms`);
  });
});

describe("orchestrator", () => {
  it("follows the limb examination and withholds treatment until acceptance", () => {
    let session = reduce(createSession(), { type: "scenario", id: "limb" });
    let view = assess(session);
    assert.match(view.statement, /cannot confirm cellulitis from the image alone/);
    assert.equal(view.question?.prompt, "Is the affected limb warm and tender on examination?");
    assert.equal(view.plan, null);
    assert.equal(view.checklist?.find((row) => row.label === "Visual erythema")?.value, "observed");
    assert.equal(view.checklist?.find((row) => row.label === "Unilateral swelling")?.value, "observed");
    session = reduce(session, { type: "answer", questionId: "warm-tender", optionId: "both", label: "Yes, both are present" });
    view = assess(session);
    assert.match(view.statement, /Cellulitis is now a consideration/);
    assert.match(view.statement, /DVT, abscess/);
    assert.equal(view.question?.id, "vascular");
    assert.equal(view.plan, null);
    assert.equal(view.checklist?.find((row) => row.label === "Warmth")?.value, "doctor-confirmed");
    assert.equal(view.checklist?.find((row) => row.label === "Provisional diagnosis")?.value, "cellulitis suspected");
    session = reduce(session, { type: "answer", questionId: "vascular", optionId: "adequate", label: "Yes — pulses present and refill is brisk" });
    view = assess(session);
    assert.equal(view.stage, "await-doctor");
    assert.equal(view.plan, null);
    const blocked = reduce(session, { type: "accept", id: "not-a-diagnosis" });
    assert.equal(blocked.accepted, null);
    session = reduce(session, { type: "accept", id: "cellulitis" });
    view = assess(session);
    assert.equal(view.stage, "plan");
    assert.ok(view.plan);
    assert.equal(view.plan?.guidelines[0]?.id, "idsa");
    assert.match(view.plan?.considerations.join(" ") ?? "", /does not prescribe/);
  });

  it("interrupts for hypoxaemia and does not treat sepsis before acceptance", () => {
    const session = reduce(createSession(), { type: "scenario", id: "shock" });
    const view = assess(session);
    assert.ok(view.urgent.some((alert) => alert.id === "sbp"));
    assert.equal(view.plan, null);
    assert.equal(view.engines.find((engine) => engine.id === "treatment")?.state, "holding");
  });

  it("does not call high glucose DKA until ketones are positive", () => {
    let session = reduce(createSession(), { type: "vitals", vitals: { glucose: 480 }, trend: false });
    session = reduce(session, { type: "abg", abg: { ph: 7.18, pco2: 22, hco3: 10 } });
    let view = assess(session);
    assert.equal(view.differentials.find((item) => item.id === "dka")?.likelihood, "insufficient");
    assert.equal(view.question?.id, "ketones");
    session = reduce(session, { type: "answer", questionId: "ketones", optionId: "negative", label: "Ketones negative" });
    view = assess(session);
    assert.equal(view.differentials.find((item) => item.id === "dka")?.likelihood, "insufficient");
    session = reduce(createSession(), { type: "vitals", vitals: { glucose: 480 }, trend: false });
    session = reduce(session, { type: "abg", abg: { ph: 7.18, pco2: 22, hco3: 10 } });
    session = reduce(session, { type: "answer", questionId: "ketones", optionId: "positive", label: "Ketones positive" });
    view = assess(session);
    assert.equal(view.differentials.find((item) => item.id === "dka")?.likelihood, "urgent-consideration");
    session = reduce(session, { type: "accept", id: "dka" });
    assert.match(assess(session).plan?.considerations.join(" ") ?? "", /does not give doses/);
  });

  it("scores a low GCS with the scale and surfaces it immediately", () => {
    const view = assess(reduce(createSession(), { type: "scenario", id: "gcs" }));
    assert.match(view.scores.gcs, /E2V2M4 = 8/);
    assert.ok(view.urgent.some((alert) => alert.id === "gcs"));
    assert.equal(view.plan, null);
  });
});
