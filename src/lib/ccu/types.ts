export type YesNo = "yes" | "no" | "unknown";

export type Certainty = "observed" | "suspected" | "doctor-confirmed";

export type EngineId =
  | "vision"
  | "monitor"
  | "conversation"
  | "examination"
  | "diagnostic"
  | "guideline"
  | "treatment";

export type StageId =
  | "observe"
  | "understand"
  | "ask"
  | "reason"
  | "diagnose"
  | "await-doctor"
  | "plan"
  | "reassess";

export type Finding = {
  key: string;
  engine: EngineId | "history" | "module";
  label: string;
  detail: string;
  certainty: Certainty;
  region?: string;
  urgent: boolean;
};

export type Exam = {
  limbWarm: YesNo;
  limbTender: YesNo;
  limbSwelling: YesNo;
  fluctuance: YesNo;
  crepitus: YesNo;
  painOutOfProportion: YesNo;
  pulses: "present" | "reduced" | "absent" | "unknown";
  capillaryRefill: "brisk" | "delayed" | "unknown";
  vascular: "unknown" | "adequate" | "threatened" | "deferred";
  chestPain: YesNo;
  workOfBreathing: "normal" | "increased" | "unknown";
  crackles: YesNo;
  focalNeuro: YesNo;
  sourceSuspected: YesNo;
  supplementalO2: YesNo;
  hypercapnicFailure: YesNo;
  conscious: "alert" | "not-alert" | "unknown";
  ketones: "positive" | "negative" | "unknown";
};

export type WellsItems = {
  activeCancer: YesNo;
  paralysisOrPlaster: YesNo;
  bedriddenOrSurgery: YesNo;
  localizedTenderness: YesNo;
  entireLegSwollen: YesNo;
  calfSwelling3cm: YesNo;
  pittingEdema: YesNo;
  collateralVeins: YesNo;
  previousDvt: YesNo;
  alternativeAsLikely: YesNo;
};

export type Vitals = {
  hr?: number;
  sbp?: number;
  dbp?: number;
  rr?: number;
  spo2?: number;
  temp?: number;
  lactate?: number;
  creatinine?: number;
  baselineCreatinine?: number;
  urineMlKgH?: number;
  urineHours?: number;
  anuriaHours?: number;
  onRrt?: boolean;
  glucose?: number;
};

export type Abg = {
  ph?: number;
  pco2?: number;
  hco3?: number;
};

export type GcsInput = {
  e: 1 | 2 | 3 | 4;
  v: 1 | 2 | 3 | 4 | 5 | "T";
  m: 1 | 2 | 3 | 4 | 5 | 6;
};

export type TrendPoint = {
  t: number;
  hr?: number;
  sbp?: number;
  spo2?: number;
  rr?: number;
};

export type TranscriptItem = {
  id: string;
  role: "assistant" | "doctor";
  text: string;
};

export type Accepted = {
  id: string;
  label: string;
  note: string;
};

export type Reassess = {
  response: "improved" | "unchanged" | "worse";
  note: string;
};

export type Session = {
  findings: Finding[];
  rejectedFindingKeys: string[];
  lockedFindingKeys: string[];
  rejectedDiagnoses: string[];
  exam: Exam;
  wells: WellsItems;
  vitals: Vitals;
  abg: Abg;
  gcs: GcsInput | null;
  trend: TrendPoint[];
  accepted: Accepted | null;
  reassess: Reassess | null;
  transcript: TranscriptItem[];
  scanLatencyMs: number;
  modules: string[];
  ventNote: string;
  mdtNote: string;
  microNote: string;
};

export type Question = {
  id: string;
  prompt: string;
  options: { id: string; label: string }[];
};

export type Differential = {
  id: string;
  label: string;
  likelihood: "urgent-consideration" | "consideration" | "insufficient";
  score: number;
  support: string[];
  against: string[];
  missing: string[];
};

export type Plan = {
  diagnosisLabel: string;
  doctorNote: string;
  investigations: string[];
  considerations: string[];
  monitoring: string[];
  reassessment: string[];
  guidelines: { id: string; title: string; point: string }[];
};

export type UrgentAlert = {
  id: string;
  text: string;
};

export type ChecklistRow = {
  label: string;
  value: string;
};

export type EngineState = {
  id: "orchestrator" | EngineId;
  label: string;
  state: "holding" | "active" | "waiting";
  detail: string;
};

export type Assessment = {
  stage: StageId;
  statement: string;
  question: Question | null;
  urgent: UrgentAlert[];
  missing: string[];
  contradictions: string[];
  differentials: Differential[];
  plan: Plan | null;
  blockedReason: string;
  checklist: ChecklistRow[] | null;
  engines: EngineState[];
  scores: ScoreCard;
};

export type ScoreCard = {
  gcs: string;
  gcsNote: string;
  qsofa: string;
  news2: string;
  shockIndex: string;
  map: string;
  kdigo: string;
  wells: string;
  abg: string;
};

export type Action =
  | { type: "reset" }
  | { type: "scenario"; id: string }
  | { type: "vision"; signals: VisionSignal[]; latencyMs: number }
  | { type: "reject-finding"; key: string }
  | { type: "confirm-finding"; key: string }
  | { type: "vitals"; vitals: Vitals; trend: boolean }
  | { type: "monitor-line"; line: string }
  | { type: "abg"; abg: Abg }
  | { type: "gcs"; gcs: GcsInput }
  | { type: "exam"; patch: Partial<Exam> }
  | { type: "wells"; patch: Partial<WellsItems> }
  | { type: "answer"; questionId: string; optionId: string; label: string }
  | { type: "accept"; id: string }
  | { type: "modify"; id: string; note: string }
  | { type: "reject-diagnosis"; id: string }
  | { type: "reassess"; response: Reassess["response"]; note: string }
  | { type: "module"; id: string };

export type VisionSignal = {
  key: string;
  label: string;
  detail: string;
  region: string;
  strength: number;
  urgent: boolean;
};
