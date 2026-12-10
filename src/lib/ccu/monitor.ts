import type { Vitals } from "./types.ts";

export type ParseResult = {
  vitals: Vitals;
  rejected: string[];
  accepted: string[];
};

const LIMITS: { key: keyof Vitals; min: number; max: number; label: string }[] = [
  { key: "hr", min: 20, max: 260, label: "heart rate" },
  { key: "sbp", min: 40, max: 280, label: "systolic pressure" },
  { key: "dbp", min: 20, max: 180, label: "diastolic pressure" },
  { key: "rr", min: 4, max: 70, label: "respiratory rate" },
  { key: "spo2", min: 50, max: 100, label: "SpO2" },
  { key: "temp", min: 30, max: 43, label: "temperature" },
  { key: "lactate", min: 0, max: 30, label: "lactate" },
  { key: "creatinine", min: 0.1, max: 20, label: "creatinine" },
  { key: "baselineCreatinine", min: 0.1, max: 20, label: "baseline creatinine" },
  { key: "glucose", min: 20, max: 1200, label: "glucose" },
  { key: "urineMlKgH", min: 0, max: 20, label: "urine output" },
];

export function sanitizeVitals(input: Vitals): ParseResult {
  const vitals: Vitals = {};
  const rejected: string[] = [];
  const accepted: string[] = [];
  for (const rule of LIMITS) {
    const value = input[rule.key];
    if (typeof value !== "number" || Number.isNaN(value)) continue;
    if (value < rule.min || value > rule.max) {
      rejected.push(`${rule.label} ${value} was not stored — outside ${rule.min}–${rule.max}.`);
      continue;
    }
    vitals[rule.key] = value as never;
    accepted.push(rule.label);
  }
  if (typeof input.onRrt === "boolean") vitals.onRrt = input.onRrt;
  if (vitals.sbp != null && vitals.dbp != null && vitals.dbp >= vitals.sbp) {
    rejected.push(`Blood pressure ${vitals.sbp}/${vitals.dbp} was not stored — diastolic is not below systolic.`);
    delete vitals.sbp;
    delete vitals.dbp;
  }
  if (typeof input.urineHours === "number" && input.urineHours >= 0 && input.urineHours <= 168) {
    vitals.urineHours = input.urineHours;
  }
  if (typeof input.anuriaHours === "number" && input.anuriaHours >= 0 && input.anuriaHours <= 168) {
    vitals.anuriaHours = input.anuriaHours;
  }
  return { vitals, rejected, accepted };
}

function num(source: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(source);
  if (!match?.[1]) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}

/** Deterministic bedside-monitor line reader. No network, no guess beyond the regex. */
export function parseMonitorLine(line: string): ParseResult {
  const text = line.trim();
  const bp = /\b(?:bp|nibp|blood\s*pressure)\s*[:=]?\s*(\d{2,3})\s*\/\s*(\d{2,3})\b/i.exec(text);
  const draft: Vitals = {
    hr: num(text, /\b(?:hr|heart\s*rate|pulse)\s*[:=]?\s*(\d{2,3})\b/i),
    rr: num(text, /\b(?:rr|resp(?:iratory)?\s*rate)\s*[:=]?\s*(\d{1,2})\b/i),
    spo2: num(text, /\b(?:spo2|sp02|o2\s*sat|sats?)\s*[:=]?\s*(\d{2,3})\s*%?/i),
    temp: num(text, /\b(?:temp(?:erature)?)\s*[:=]?\s*(\d{2}(?:\.\d)?)\b/i),
    lactate: num(text, /\b(?:lactate|lac)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\b/i),
    creatinine: num(text, /\b(?:creatinine|cr)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\b/i),
    glucose: num(text, /\b(?:glucose|bgl|cbg)\s*[:=]?\s*(\d{2,4}(?:\.\d+)?)\b/i),
  };
  if (bp?.[1] && bp[2]) {
    draft.sbp = Number(bp[1]);
    draft.dbp = Number(bp[2]);
  }
  return sanitizeVitals(draft);
}
