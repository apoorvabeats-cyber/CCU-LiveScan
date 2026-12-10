import type { Abg, GcsInput, Vitals, WellsItems, YesNo } from "./types.ts";

export type GcsResult = {
  eyes: number;
  verbal: number | "T";
  motor: number;
  total: number;
  intubated: boolean;
  severe: boolean;
  display: string;
  note: string;
};

/** Glasgow Coma Scale. Verbal "T" assigns 1 only for the arithmetic total and marks it with T. */
export function glasgowComaScale(e: number, v: number | "T", m: number): GcsResult {
  if (!Number.isInteger(e) || e < 1 || e > 4) {
    throw new Error("Eye response must be an integer from 1 to 4.");
  }
  if (v !== "T" && (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 5)) {
    throw new Error("Verbal response must be an integer from 1 to 5, or T if intubated.");
  }
  if (!Number.isInteger(m) || m < 1 || m > 6) {
    throw new Error("Motor response must be an integer from 1 to 6.");
  }
  if (v === "T") {
    const total = e + 1 + m;
    return {
      eyes: e,
      verbal: "T",
      motor: m,
      total,
      intubated: true,
      severe: total <= 8,
      display: `E${e}VT M${m} (${total}T)`,
      note: "Verbal is unscorable with a tube. 1 is assigned only so the points can be added. The T means that point was not measured.",
    };
  }
  const total = e + v + m;
  const band =
    total <= 8 ? "8 or below is severe." : total <= 12 ? "9–12 is moderate." : "13–15 is mild.";
  return {
    eyes: e,
    verbal: v,
    motor: m,
    total,
    intubated: false,
    severe: total <= 8,
    display: `E${e}V${v}M${m} = ${total}`,
    note: band,
  };
}

export function scoreGcs(input: GcsInput | null): GcsResult | null {
  if (!input) return null;
  return glasgowComaScale(input.e, input.v, input.m);
}

export type Qsofa = {
  complete: boolean;
  score: number | null;
  text: string;
  altered: boolean | null;
};

export function qsofa(vitals: Vitals, gcs: GcsResult | null, conscious: "alert" | "not-alert" | "unknown"): Qsofa {
  const missing: string[] = [];
  let score = 0;
  if (vitals.rr == null) missing.push("respiratory rate");
  else if (vitals.rr >= 22) score += 1;
  if (vitals.sbp == null) missing.push("systolic pressure");
  else if (vitals.sbp <= 100) score += 1;
  let altered: boolean | null = null;
  if (gcs) altered = gcs.total < 15;
  else if (conscious === "alert") altered = false;
  else if (conscious === "not-alert") altered = true;
  else missing.push("mentation");
  if (altered) score += 1;
  if (missing.length) {
    return {
      complete: false,
      score: null,
      altered,
      text: `qSOFA not scored — missing ${missing.join(", ")}. Known points are not reported as a total.`,
    };
  }
  return {
    complete: true,
    score,
    altered,
    text: `qSOFA ${score} of 3. A score of 2 or more is a marker of higher risk, not a diagnosis of sepsis.`,
  };
}

function spo2Scale1(spo2: number): number {
  if (spo2 <= 91) return 3;
  if (spo2 <= 93) return 2;
  if (spo2 <= 95) return 1;
  return 0;
}

function spo2Scale2(spo2: number, onOxygen: boolean): number {
  if (spo2 <= 83) return 3;
  if (spo2 <= 85) return 2;
  if (spo2 <= 87) return 1;
  if (spo2 <= 92) return 0;
  if (!onOxygen) return 0;
  if (spo2 <= 94) return 1;
  if (spo2 <= 96) return 2;
  return 3;
}

/** NEWS2. Scale 2 is used only when hypercapnic respiratory failure is explicitly set. */
export function news2(
  vitals: Vitals,
  gcs: GcsResult | null,
  conscious: "alert" | "not-alert" | "unknown",
  supplementalO2: YesNo,
  hypercapnic: YesNo,
): { complete: boolean; score: number | null; text: string } {
  const missing: string[] = [];
  let score = 0;
  if (vitals.rr == null) missing.push("respiratory rate");
  else if (vitals.rr <= 8) score += 3;
  else if (vitals.rr <= 11) score += 1;
  else if (vitals.rr <= 20) score += 0;
  else if (vitals.rr <= 24) score += 2;
  else score += 3;

  if (vitals.spo2 == null) missing.push("SpO2");
  else if (hypercapnic === "yes") score += spo2Scale2(vitals.spo2, supplementalO2 === "yes");
  else score += spo2Scale1(vitals.spo2);

  if (supplementalO2 === "unknown") missing.push("oxygen use");
  else if (supplementalO2 === "yes") score += 2;

  if (vitals.temp == null) missing.push("temperature");
  else if (vitals.temp <= 35) score += 3;
  else if (vitals.temp <= 36) score += 1;
  else if (vitals.temp <= 38) score += 0;
  else if (vitals.temp <= 39) score += 1;
  else score += 2;

  if (vitals.sbp == null) missing.push("systolic pressure");
  else if (vitals.sbp <= 90) score += 3;
  else if (vitals.sbp <= 100) score += 2;
  else if (vitals.sbp <= 110) score += 1;
  else if (vitals.sbp <= 219) score += 0;
  else score += 3;

  if (vitals.hr == null) missing.push("heart rate");
  else if (vitals.hr <= 40) score += 3;
  else if (vitals.hr <= 50) score += 1;
  else if (vitals.hr <= 90) score += 0;
  else if (vitals.hr <= 110) score += 1;
  else if (vitals.hr <= 130) score += 2;
  else score += 3;

  const alert = gcs ? gcs.total === 15 && !gcs.intubated : conscious === "alert" ? true : conscious === "not-alert" ? false : null;
  if (alert == null) missing.push("consciousness");
  else if (!alert) score += 3;

  const scale = hypercapnic === "yes" ? "scale 2" : "scale 1";
  if (missing.length) {
    return {
      complete: false,
      score: null,
      text: `NEWS2 (${scale}) not scored — missing ${missing.join(", ")}.`,
    };
  }
  return {
    complete: true,
    score,
    text: `NEWS2 ${score} (${scale}). This is a track-and-trigger score, not a diagnosis.`,
  };
}

export function shockIndex(vitals: Vitals): { value: number; text: string } | null {
  if (vitals.hr == null || vitals.sbp == null || vitals.sbp <= 0) return null;
  const value = vitals.hr / vitals.sbp;
  const rounded = Math.round(value * 100) / 100;
  let band = "below 0.7 is often unremarkable.";
  if (rounded >= 1) band = "1.0 or higher supports shock physiology. It does not name the type of shock.";
  else if (rounded >= 0.9) band = "0.9 or higher is elevated.";
  return { value: rounded, text: `Shock index ${rounded}. ${band}` };
}

export function meanArterialPressure(vitals: Vitals): number | null {
  if (vitals.sbp == null || vitals.dbp == null) return null;
  if (vitals.dbp >= vitals.sbp) return null;
  return Math.round(vitals.dbp + (vitals.sbp - vitals.dbp) / 3);
}

export type Kdigo = { stage: 0 | 1 | 2 | 3; text: string } | { stage: null; text: string };

/** KDIGO AKI staging. No stage is assigned when the required inputs are absent. */
export function kdigo(vitals: Vitals): Kdigo {
  const hasCr = vitals.creatinine != null && vitals.baselineCreatinine != null;
  const hasUrine = vitals.urineMlKgH != null && vitals.urineHours != null;
  const hasAnuria = vitals.anuriaHours != null;
  if (!vitals.onRrt && !hasCr && !hasUrine && !hasAnuria) {
    return {
      stage: null,
      text: "KDIGO stage not assigned. Baseline creatinine or a timed urine output is required.",
    };
  }
  let stage: 0 | 1 | 2 | 3 = 0;
  const reasons: string[] = [];
  if (vitals.onRrt) {
    stage = 3;
    reasons.push("renal replacement therapy");
  }
  if (hasCr && vitals.creatinine != null && vitals.baselineCreatinine != null && vitals.baselineCreatinine > 0) {
    const ratio = vitals.creatinine / vitals.baselineCreatinine;
    const delta = vitals.creatinine - vitals.baselineCreatinine;
    if (ratio >= 3 || vitals.creatinine >= 4) {
      stage = 3;
      reasons.push(`creatinine ${vitals.creatinine} versus baseline ${vitals.baselineCreatinine}`);
    } else if (ratio >= 2) {
      stage = stage >= 3 ? stage : 2;
      reasons.push(`creatinine ${ratio.toFixed(1)}× baseline`);
    } else if (ratio >= 1.5 || delta >= 0.3) {
      stage = stage >= 2 ? stage : 1;
      reasons.push(delta >= 0.3 ? `creatinine rise ${delta.toFixed(1)} mg/dL` : `creatinine ${ratio.toFixed(1)}× baseline`);
    }
  } else if (vitals.creatinine != null && vitals.baselineCreatinine == null) {
    reasons.push("current creatinine is recorded but baseline is missing, so the creatinine criterion was not used");
  }
  if (hasAnuria && (vitals.anuriaHours ?? 0) >= 12) {
    stage = 3;
    reasons.push(`anuria ${vitals.anuriaHours} h`);
  }
  if (hasUrine && vitals.urineMlKgH != null && vitals.urineHours != null) {
    if (vitals.urineMlKgH < 0.3 && vitals.urineHours >= 24) {
      stage = 3;
      reasons.push(`urine ${vitals.urineMlKgH} mL/kg/h for ${vitals.urineHours} h`);
    } else if (vitals.urineMlKgH < 0.5 && vitals.urineHours >= 12) {
      stage = stage >= 3 ? stage : 2;
      reasons.push(`urine ${vitals.urineMlKgH} mL/kg/h for ${vitals.urineHours} h`);
    } else if (vitals.urineMlKgH < 0.5 && vitals.urineHours >= 6) {
      stage = stage >= 2 ? stage : 1;
      reasons.push(`urine ${vitals.urineMlKgH} mL/kg/h for ${vitals.urineHours} h`);
    }
  }
  if (stage === 0) {
    return { stage: 0, text: "KDIGO criteria were checked. They do not meet stage 1 or higher with the numbers entered." };
  }
  return { stage, text: `KDIGO AKI stage ${stage}. ${reasons.join("; ")}.` };
}

const WELLS_FIELDS: { key: keyof WellsItems; label: string; weight: number }[] = [
  { key: "activeCancer", label: "active cancer", weight: 1 },
  { key: "paralysisOrPlaster", label: "paralysis, paresis, or plaster", weight: 1 },
  { key: "bedriddenOrSurgery", label: "bedridden ≥3 days or surgery within 12 weeks", weight: 1 },
  { key: "localizedTenderness", label: "tenderness along the deep veins", weight: 1 },
  { key: "entireLegSwollen", label: "entire leg swollen", weight: 1 },
  { key: "calfSwelling3cm", label: "calf ≥3 cm larger than the other side", weight: 1 },
  { key: "pittingEdema", label: "pitting edema confined to the symptomatic leg", weight: 1 },
  { key: "collateralVeins", label: "collateral superficial veins", weight: 1 },
  { key: "previousDvt", label: "previously documented DVT", weight: 1 },
  { key: "alternativeAsLikely", label: "alternative diagnosis at least as likely", weight: -2 },
];

/** Two-level Wells score for DVT. Incomplete inputs are not treated as zero. */
export function wellsDvt(items: WellsItems): { complete: boolean; score: number | null; text: string } {
  const missing = WELLS_FIELDS.filter((item) => items[item.key] === "unknown").map((item) => item.label);
  if (missing.length) {
    return {
      complete: false,
      score: null,
      text: `Wells score for DVT not calculated — still missing ${missing.join(", ")}.`,
    };
  }
  const score = WELLS_FIELDS.reduce((sum, item) => sum + (items[item.key] === "yes" ? item.weight : 0), 0);
  const band = score >= 2 ? "DVT likely on the two-level score (≥2)" : "DVT unlikely on the two-level score (≤1)";
  return {
    complete: true,
    score,
    text: `Wells score ${score}. ${band}. This does not confirm or exclude thrombus.`,
  };
}

export function interpretAbg(abg: Abg): string {
  const { ph, pco2, hco3 } = abg;
  if (ph == null || pco2 == null || hco3 == null) {
    return "Acid–base pattern not assigned. pH, PaCO2, and bicarbonate are all required.";
  }
  if (ph < 6.8 || ph > 7.8 || pco2 < 5 || pco2 > 130 || hco3 < 2 || hco3 > 60) {
    return "Acid–base pattern not assigned. One of the ABG values is outside a plausible range.";
  }
  const acid = ph < 7.35;
  const alk = ph > 7.45;
  const lowHco3 = hco3 < 22;
  const highHco3 = hco3 > 26;
  const highCo2 = pco2 > 45;
  const lowCo2 = pco2 < 35;
  if (!acid && !alk) {
    return "pH is within 7.35–7.45. No primary acid–base label is assigned from a normal pH; a compensated disorder is not excluded.";
  }
  if (acid && lowHco3 && highCo2) {
    return "pH is acidemic with a low bicarbonate and a high PaCO2. Both a metabolic and a respiratory acidotic process are present. They are not forced into a single label.";
  }
  if (alk && highHco3 && lowCo2) {
    return "pH is alkalemic with a high bicarbonate and a low PaCO2. Both a metabolic and a respiratory alkalotic process are present. They are not forced into a single label.";
  }
  if (acid && lowHco3 && !highCo2) return "Metabolic acidosis pattern: acidemic pH with bicarbonate below 22 and PaCO2 not elevated.";
  if (acid && highCo2 && !lowHco3) return "Respiratory acidosis pattern: acidemic pH with PaCO2 above 45 and bicarbonate not low.";
  if (alk && highHco3 && !lowCo2) return "Metabolic alkalosis pattern: alkalemic pH with bicarbonate above 26 and PaCO2 not low.";
  if (alk && lowCo2 && !highHco3) return "Respiratory alkalosis pattern: alkalemic pH with PaCO2 below 35 and bicarbonate not high.";
  return "The pH is abnormal but the PaCO2 and bicarbonate do not meet a single clean pattern. No label is forced.";
}

export function pulsePressure(vitals: Vitals): number | null {
  if (vitals.sbp == null || vitals.dbp == null || vitals.dbp >= vitals.sbp) return null;
  return vitals.sbp - vitals.dbp;
}
