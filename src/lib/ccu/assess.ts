import { interpretAbg, kdigo, meanArterialPressure, news2, pulsePressure, qsofa, scoreGcs, shockIndex, wellsDvt } from "./scores.ts";
import type {
  Assessment,
  ChecklistRow,
  Differential,
  EngineState,
  Exam,
  Finding,
  Plan,
  Question,
  Session,
  StageId,
  UrgentAlert,
} from "./types.ts";

const OPENING =
  "I am holding one patient-specific session. I observe, keep suspected findings separate from confirmed ones, and I will not generate a treatment plan until you accept a provisional diagnosis.";

export function openingStatement(): string {
  return OPENING;
}

function hasFinding(session: Session, key: string): Finding | undefined {
  return session.findings.find((finding) => finding.key === key);
}

function erythema(session: Session): Finding | undefined {
  return session.findings.find((finding) => finding.key.startsWith("vision.erythema.") || finding.key === "exam.erythema");
}

function unilateralSwelling(session: Session): boolean {
  return session.exam.limbSwelling === "yes" || Boolean(hasFinding(session, "history.unilateral-swelling"));
}

function limbPicture(session: Session): boolean {
  return Boolean(erythema(session)) || unilateralSwelling(session) || Boolean(hasFinding(session, "vision.asymmetry.legs"));
}

function certaintyWord(session: Session, keyPrefix: string, fallback: string): string {
  const finding = session.findings.find((item) => item.key === keyPrefix || item.key.startsWith(keyPrefix));
  if (!finding) return fallback;
  return finding.certainty;
}

function examWord(value: "yes" | "no" | "unknown"): string {
  if (value === "yes") return "doctor-confirmed";
  if (value === "no") return "absent";
  return "not examined";
}

function swellingLabel(session: Session): string {
  if (session.exam.limbSwelling === "no") return "absent";
  const finding = hasFinding(session, "history.unilateral-swelling");
  if (
    session.exam.limbSwelling === "yes" &&
    finding?.certainty === "observed" &&
    !session.lockedFindingKeys.includes(finding.key)
  ) {
    return "observed";
  }
  if (session.exam.limbSwelling === "yes") return "doctor-confirmed";
  if (finding) return finding.certainty;
  return "not established";
}

function checklist(session: Session): ChecklistRow[] | null {
  if (!limbPicture(session)) return null;
  const gcs = scoreGcs(session.gcs);
  let provisional = "not established";
  if (session.rejectedDiagnoses.includes("cellulitis")) provisional = "cellulitis rejected by you";
  else if (session.exam.limbWarm === "yes" && session.exam.limbTender === "yes" && (erythema(session) || unilateralSwelling(session))) {
    provisional = "cellulitis suspected";
  } else if (erythema(session) || unilateralSwelling(session)) {
    provisional = "not confirmed from the image alone";
  }
  const rows: ChecklistRow[] = [
    { label: "Visual erythema", value: erythema(session) ? certaintyWord(session, "vision.erythema.", "observed") : "not identified" },
    { label: "Unilateral swelling", value: swellingLabel(session) },
    { label: "Warmth", value: examWord(session.exam.limbWarm) },
    { label: "Tenderness", value: examWord(session.exam.limbTender) },
    { label: "Provisional diagnosis", value: provisional },
    {
      label: "Further assessment",
      value:
        session.exam.vascular === "unknown"
          ? "vascular examination still open"
          : "vascular examination and relevant investigations",
    },
  ];
  if (gcs?.severe) rows.push({ label: "GCS", value: gcs.display });
  return rows;
}

function contradictions(session: Session): string[] {
  const items: string[] = [];
  const gcs = scoreGcs(session.gcs);
  if (gcs && gcs.total === 15 && !gcs.intubated && session.exam.conscious === "not-alert") {
    items.push("GCS is 15, but consciousness was entered as not alert. Those cannot both stand.");
  }
  if ((session.vitals.spo2 ?? 0) >= 96 && hasFinding(session, "vision.cyanosis.face")?.certainty === "doctor-confirmed") {
    items.push("SpO2 is 96% or higher, but central cyanosis was confirmed. One of those needs to be checked again.");
  }
  if (session.exam.limbWarm === "yes" && session.exam.capillaryRefill === "delayed" && session.exam.pulses === "absent") {
    items.push("The limb is warm, but the pulse is absent and refill is delayed. Warmth and a threatened limb need a second look together.");
  }
  if (session.exam.limbSwelling === "no" && hasFinding(session, "history.unilateral-swelling")) {
    items.push("Unilateral swelling was recorded, then the examination said swelling is absent.");
  }
  if (session.exam.ketones === "negative" && session.accepted?.id === "dka") {
    items.push("Ketones are negative. DKA should not stay accepted on that result.");
  }
  return items;
}

function missingOf(session: Session, differentials: Differential[]): string[] {
  const missing = new Set<string>();
  for (const item of differentials) {
    if (item.likelihood === "insufficient") item.missing.forEach((gap) => missing.add(gap));
  }
  if (session.vitals.sbp != null && session.vitals.sbp < 90 && session.vitals.lactate == null) {
    missing.add("Lactate is missing while systolic pressure is under 90.");
  }
  if ((session.exam.conscious === "not-alert" || session.exam.focalNeuro === "yes") && !session.gcs) {
    missing.add("GCS has not been calculated. Mentation is not guessed.");
  }
  if (session.vitals.creatinine != null && session.vitals.baselineCreatinine == null) {
    missing.add("Baseline creatinine is missing, so a KDIGO stage is not assigned from creatinine.");
  }
  if (limbPicture(session) && session.exam.limbWarm === "unknown") missing.add("Warmth of the affected limb is not known.");
  if (limbPicture(session) && session.exam.limbTender === "unknown") missing.add("Tenderness of the affected limb is not known.");
  return [...missing];
}

function pushDx(list: Differential[], item: Differential) {
  if (item.score <= 0 && item.likelihood !== "urgent-consideration") return;
  list.push(item);
}

function rank(session: Session): Differential[] {
  const list: Differential[] = [];
  const gcs = scoreGcs(session.gcs);
  const red = erythema(session);
  const swelling = unilateralSwelling(session);
  const warm = session.exam.limbWarm === "yes";
  const tender = session.exam.limbTender === "yes";
  const skin = red || swelling || hasFinding(session, "vision.asymmetry.legs");

  if (skin && !session.rejectedDiagnoses.includes("necrotizing")) {
    const support: string[] = [];
    const against: string[] = [];
    const gaps: string[] = [];
    if (session.exam.painOutOfProportion === "yes") support.push("Pain out of proportion was confirmed.");
    if (session.exam.crepitus === "yes") support.push("Crepitus was confirmed.");
    if (session.exam.painOutOfProportion === "unknown") gaps.push("Pain out of proportion has not been asked.");
    if (session.exam.crepitus === "unknown") gaps.push("Crepitus has not been asked.");
    const shock = (session.vitals.sbp ?? 999) < 90;
    if (shock && (session.exam.painOutOfProportion === "yes" || session.exam.crepitus === "yes")) {
      support.push("Hypotension is present together with a soft-tissue red flag.");
    }
    const flagged = session.exam.painOutOfProportion === "yes" || session.exam.crepitus === "yes";
    if (session.exam.painOutOfProportion === "no" && session.exam.crepitus === "no") {
      against.push("Pain is not out of proportion and crepitus is absent.");
    }
    if (flagged) {
      pushDx(list, {
        id: "necrotizing",
        label: "Necrotizing soft-tissue infection",
        likelihood: "urgent-consideration",
        score: 96,
        support,
        against,
        missing: gaps,
      });
    }
  }

  if (skin && !session.rejectedDiagnoses.includes("cellulitis")) {
    const support: string[] = [];
    const against: string[] = [];
    const gaps: string[] = [];
    if (red) support.push(`${red.label}: ${red.certainty}.`);
    if (swelling) support.push("Unilateral swelling is recorded.");
    if (hasFinding(session, "vision.asymmetry.legs")) support.push("The frame shows a unilateral color difference, not a swelling measurement.");
    if (warm) support.push("Warmth: doctor-confirmed.");
    else if (session.exam.limbWarm === "no") against.push("The limb is not warm.");
    else gaps.push("Warmth is unknown.");
    if (tender) support.push("Tenderness: doctor-confirmed.");
    else if (session.exam.limbTender === "no") against.push("The limb is not tender.");
    else gaps.push("Tenderness is unknown.");
    if (session.exam.fluctuance === "yes") against.push("Fluctuance fits a collection better than cellulitis alone.");
    if ((session.vitals.temp ?? 0) >= 38) support.push("Temperature is 38°C or higher.");
    const ready = warm && tender && Boolean(red || swelling);
    pushDx(list, {
      id: "cellulitis",
      label: "Cellulitis",
      likelihood: ready ? "consideration" : "insufficient",
      score: (red ? 20 : 0) + (swelling ? 15 : 0) + (warm ? 20 : 0) + (tender ? 20 : 0) + ((session.vitals.temp ?? 0) >= 38 ? 8 : 0) - (session.exam.fluctuance === "yes" ? 25 : 0),
      support,
      against,
      missing: gaps,
    });
  }

  if ((session.exam.fluctuance === "yes" || (red && warm && tender)) && !session.rejectedDiagnoses.includes("abscess")) {
    const support: string[] = [];
    const against: string[] = [];
    const gaps: string[] = [];
    if (session.exam.fluctuance === "yes") support.push("Fluctuance was confirmed.");
    else gaps.push("Fluctuance has not been examined.");
    if (red) support.push("Erythema is present, which does not by itself mean a drainable collection.");
    if (session.exam.fluctuance === "no") against.push("No fluctuance on examination.");
    const ready = session.exam.fluctuance === "yes";
    pushDx(list, {
      id: "abscess",
      label: "Abscess or other purulent collection",
      likelihood: ready ? "consideration" : "insufficient",
      score: (ready ? 40 : 8) + (red ? 10 : 0),
      support,
      against,
      missing: gaps,
    });
  }

  if (swelling && !session.rejectedDiagnoses.includes("dvt")) {
    const support = ["Unilateral swelling is a reason to think about deep-vein thrombosis."];
    const against: string[] = [];
    if (red && warm && tender) against.push("Erythema with warmth and tenderness makes a skin infection at least as plausible.");
    const wells = wellsDvt(session.wells);
    if (wells.complete) support.push(wells.text);
    const skinStillOpen = session.exam.limbWarm === "unknown" && session.exam.limbTender === "unknown";
    pushDx(list, {
      id: "dvt",
      label: "Deep-vein thrombosis",
      likelihood: skinStillOpen ? "insufficient" : "consideration",
      score: 36 + (session.wells.entireLegSwollen === "yes" ? 8 : 0) - (red && warm ? 10 : 0),
      support,
      against,
      missing: [
        ...(wells.complete ? [] : ["A full Wells score is not in yet. Missing items are not counted as zero."]),
        ...(skinStillOpen ? ["Warmth and tenderness are still unknown, so this stays below a diagnosis you can accept."] : []),
      ],
    });
  }

  const temp = session.vitals.temp;
  const febrile = temp != null && (temp >= 38 || temp <= 36);
  const source = session.exam.sourceSuspected === "yes" || (red && warm && tender);
  const hypotensive = session.vitals.sbp != null && session.vitals.sbp < 90;
  const lactateHigh = session.vitals.lactate != null && session.vitals.lactate >= 2;
  const lactateShock = session.vitals.lactate != null && session.vitals.lactate >= 4;
  const altered = (gcs != null && gcs.total < 15) || session.exam.conscious === "not-alert";
  const dysfunctional = hypotensive || lactateHigh || altered || (session.vitals.rr != null && session.vitals.rr >= 22 && source);
  if ((source || febrile) && !session.rejectedDiagnoses.includes("sepsis")) {
    const support: string[] = [];
    const against: string[] = [];
    const gaps: string[] = [];
    if (source) support.push("An infectious source is suspected or a skin infection is already a consideration.");
    if (febrile && temp != null) support.push(`Temperature ${temp}°C.`);
    if (hypotensive) support.push(`Systolic pressure ${session.vitals.sbp} mmHg.`);
    if (lactateHigh) support.push(`Lactate ${session.vitals.lactate} mmol/L.`);
    if (altered) support.push(gcs ? gcs.display : "Consciousness is not alert.");
    if (session.vitals.lactate == null) gaps.push("Lactate has not been entered.");
    if (session.exam.sourceSuspected === "unknown" && !(red && warm && tender)) gaps.push("An infectious source has not been confirmed or denied.");
    if (!dysfunctional) against.push("No organ-dysfunction marker is in the session yet.");
    const shocky = source && (hypotensive || lactateShock);
    pushDx(list, {
      id: shocky ? "septic-shock" : "sepsis",
      label: shocky ? "Septic shock" : "Sepsis",
      likelihood: source && dysfunctional ? (shocky ? "urgent-consideration" : "consideration") : "insufficient",
      score: (source ? 20 : 8) + (febrile ? 10 : 0) + (hypotensive ? 25 : 0) + (lactateHigh ? 15 : 0) + (altered ? 10 : 0),
      support,
      against,
      missing: gaps,
    });
  }

  if (hypotensive && !session.rejectedDiagnoses.includes("shock-pattern")) {
    const pp = pulsePressure(session.vitals);
    const support = [`Systolic pressure ${session.vitals.sbp} mmHg.`];
    const against: string[] = [];
    if (pp != null) support.push(`Pulse pressure ${pp} mmHg.`);
    if (session.exam.capillaryRefill === "delayed") support.push("Capillary refill is delayed.");
    if (session.exam.crackles === "yes") support.push("Crackles were confirmed, which raises a cardiogenic pattern.");
    if (session.exam.crackles === "no" && pp != null && pp <= 30) support.push("Lungs are clear and pulse pressure is narrow, which fits a hypovolemic pattern better than cardiogenic.");
    if (pp != null && pp >= 60 && session.exam.limbWarm === "yes") support.push("Wide pulse pressure with a warm limb fits a distributive pattern.");
    if (session.exam.sourceSuspected === "unknown") against.push("The type of shock is not named from the blood pressure alone.");
    pushDx(list, {
      id: "shock-pattern",
      label: "Undifferentiated shock",
      likelihood: "urgent-consideration",
      score: 70,
      support,
      against,
      missing: ["The session does not distinguish hypovolemic, cardiogenic, obstructive, and distributive shock unless the extra signs are entered."],
    });
  }

  const renal = kdigo(session.vitals);
  if (renal.stage != null && renal.stage >= 1 && !session.rejectedDiagnoses.includes("aki")) {
    pushDx(list, {
      id: "aki",
      label: `Acute kidney injury, KDIGO stage ${renal.stage}`,
      likelihood: "consideration",
      score: 60 + renal.stage,
      support: [renal.text],
      against: [],
      missing: [],
    });
  }

  const abgText = interpretAbg(session.abg);
  const metabolicAcid =
    session.abg.ph != null &&
    session.abg.hco3 != null &&
    session.abg.ph < 7.35 &&
    session.abg.hco3 < 22;
  if ((session.vitals.glucose != null && session.vitals.glucose >= 200) || metabolicAcid) {
    if (!session.rejectedDiagnoses.includes("dka")) {
      const support: string[] = [];
      const against: string[] = [];
      const gaps: string[] = [];
      if (session.vitals.glucose != null) support.push(`Glucose ${session.vitals.glucose} mg/dL.`);
      if (metabolicAcid) support.push(abgText);
      if (session.exam.ketones === "positive") support.push("Ketones are positive.");
      if (session.exam.ketones === "negative") against.push("Ketones are negative, so DKA is not supported.");
      if (session.exam.ketones === "unknown") gaps.push("Ketones have not been entered. High glucose is not DKA by itself.");
      const ready = (session.vitals.glucose ?? 0) >= 200 && metabolicAcid && session.exam.ketones === "positive";
      pushDx(list, {
        id: "dka",
        label: "Diabetic ketoacidosis",
        likelihood: ready ? "urgent-consideration" : "insufficient",
        score: ready ? 88 : 22,
        support,
        against,
        missing: gaps,
      });
    }
  }

  if (gcs?.severe && !session.rejectedDiagnoses.includes("low-gcs")) {
    pushDx(list, {
      id: "low-gcs",
      label: "Depressed consciousness",
      likelihood: "urgent-consideration",
      score: 90,
      support: [gcs.display, gcs.note],
      against: [],
      missing: ["The cause is not identified from the score alone."],
    });
  }

  if (session.exam.focalNeuro === "yes" && !session.rejectedDiagnoses.includes("stroke")) {
    pushDx(list, {
      id: "stroke",
      label: "Stroke",
      likelihood: "urgent-consideration",
      score: 84,
      support: ["A focal neurological sign was confirmed."],
      against: [],
      missing: ["This assistant does not read imaging and does not start a stroke pathway as an order."],
    });
  }

  if (session.exam.chestPain === "yes" && !session.rejectedDiagnoses.includes("acs")) {
    pushDx(list, {
      id: "acs",
      label: "Possible acute coronary syndrome",
      likelihood: "consideration",
      score: 64,
      support: ["Chest pain was confirmed on history."],
      against: [],
      missing: ["No ECG has been interpreted here. Pain alone is not a diagnosis of infarction."],
    });
  }

  if ((session.vitals.spo2 != null && session.vitals.spo2 < 90) || session.exam.workOfBreathing === "increased") {
    if (!session.rejectedDiagnoses.includes("respiratory-failure")) {
      const support: string[] = [];
      if (session.vitals.spo2 != null && session.vitals.spo2 < 90) support.push(`SpO2 ${session.vitals.spo2}%.`);
      if (session.exam.workOfBreathing === "increased") support.push("Work of breathing is increased.");
      pushDx(list, {
        id: "respiratory-failure",
        label: "Threatened oxygenation or ventilation",
        likelihood: session.vitals.spo2 != null && session.vitals.spo2 < 90 ? "urgent-consideration" : "consideration",
        score: session.vitals.spo2 != null && session.vitals.spo2 < 90 ? 92 : 58,
        support,
        against: [],
        missing: session.vitals.spo2 == null ? ["SpO2 has not been entered."] : [],
      });
    }
  }

  return list.sort((a, b) => b.score - a.score);
}

function leadReady(differentials: Differential[]): boolean {
  return differentials.some((item) => item.likelihood !== "insufficient");
}

function questionFor(session: Session, _differentials: Differential[]): Question | null {
  if (session.accepted) return null;
  const red = erythema(session);
  const swelling = unilateralSwelling(session);
  if ((red || hasFinding(session, "vision.asymmetry.legs")) && !swelling && session.exam.limbSwelling === "unknown" && session.exam.limbWarm === "unknown") {
    return {
      id: "limb-triad",
      prompt: "Is the affected limb unilaterally swollen, and is it warm and tender on examination?",
      options: [
        { id: "all", label: "Yes — swollen, warm, and tender" },
        { id: "color-only", label: "Not swollen, warm, or tender" },
        { id: "swollen-only", label: "Swollen, but not warm or tender" },
      ],
    };
  }
  if (red && swelling && session.exam.limbWarm === "unknown" && session.exam.limbTender === "unknown") {
    return {
      id: "warm-tender",
      prompt: "Is the affected limb warm and tender on examination?",
      options: [
        { id: "both", label: "Yes, both are present" },
        { id: "warm-only", label: "Warm only" },
        { id: "tender-only", label: "Tender only" },
        { id: "neither", label: "Neither" },
      ],
    };
  }
  if (session.exam.limbWarm === "yes" && session.exam.limbTender === "yes" && (red || swelling) && session.exam.vascular === "unknown") {
    return {
      id: "vascular",
      prompt: "Would you like to complete the vascular examination?",
      options: [
        { id: "adequate", label: "Yes — pulses present and refill is brisk" },
        { id: "threatened", label: "Yes — pulse deficit or delayed refill" },
        { id: "deferred", label: "Not now" },
      ],
    };
  }
  if (session.vitals.glucose != null && session.vitals.glucose >= 200 && session.abg.ph != null && session.abg.ph < 7.35 && session.exam.ketones === "unknown") {
    return {
      id: "ketones",
      prompt: "Are ketones positive? High glucose with acidosis is not DKA until ketones are known.",
      options: [
        { id: "positive", label: "Ketones positive" },
        { id: "negative", label: "Ketones negative" },
      ],
    };
  }
  return null;
}

function statementFor(session: Session, differentials: Differential[], question: Question | null): string {
  if (session.reassess && session.accepted) {
    const word = session.reassess.response;
    return `Reassessment recorded: ${word}. ${session.reassess.note || "No extra note."} The accepted diagnosis remains ${session.accepted.label}. I have not started a new diagnosis from the response alone.`;
  }
  if (session.accepted) {
    return `You accepted ${session.accepted.label}. The plan below is a set of considerations linked to that diagnosis. It is not an order.`;
  }
  const red = erythema(session);
  const swelling = unilateralSwelling(session);
  if (question?.id === "warm-tender") {
    return "I have identified possible unilateral lower-limb swelling and erythema. I cannot confirm cellulitis from the image alone.";
  }
  if (question?.id === "limb-triad") {
    return "I have identified possible erythema. I cannot confirm swelling or cellulitis from the image alone.";
  }
  if (question?.id === "vascular") {
    return "Thank you. Cellulitis is now a consideration. I would also assess for DVT, abscess and other causes. Would you like to complete the vascular examination?";
  }
  if (session.exam.limbWarm === "yes" && session.exam.limbTender === "yes" && (red || swelling) && session.exam.vascular !== "unknown") {
    return "Cellulitis is suspected. I am waiting for you to accept, modify, or reject that provisional diagnosis before any treatment plan.";
  }
  const urgent = differentials.find((item) => item.likelihood === "urgent-consideration");
  if (urgent) {
    return `${urgent.label} is an urgent consideration. I am not waiting for a full head-to-toe pass. ${urgent.support[0] ?? ""} I still need you to accept a diagnosis before a treatment plan.`;
  }
  const lead = differentials.find((item) => item.likelihood === "consideration");
  if (lead) {
    return `${lead.label} is a provisional consideration, ranked from the findings already in this session. Accept, modify, or reject it. I will not plan treatment before that.`;
  }
  if (session.findings.length || Object.keys(session.vitals).length || session.gcs) {
    return "I have separated what was seen from what is still only suspected. I need the missing examination before I will rank a diagnosis you can accept.";
  }
  return OPENING;
}

function stageFor(session: Session, differentials: Differential[], question: Question | null): StageId {
  if (session.reassess && session.accepted) return "reassess";
  if (session.accepted) return "plan";
  if (question) return "ask";
  if (leadReady(differentials)) return "await-doctor";
  if (differentials.length) return "reason";
  if (session.findings.length || Object.keys(session.vitals).length || session.gcs) return "understand";
  return "observe";
}

function urgentAlerts(session: Session, differentials: Differential[]): UrgentAlert[] {
  const alerts: UrgentAlert[] = [];
  const gcs = scoreGcs(session.gcs);
  if (gcs?.severe) alerts.push({ id: "gcs", text: `GCS ${gcs.display}. Airway protection is an immediate clinical concern. This is an alert, not a treatment plan.` });
  if (session.vitals.spo2 != null && session.vitals.spo2 < 90) {
    alerts.push({ id: "spo2", text: `SpO2 ${session.vitals.spo2}% is under 90. I am interrupting the rest of the scan for oxygenation.` });
  }
  if (session.vitals.sbp != null && session.vitals.sbp < 90) {
    alerts.push({ id: "sbp", text: `Systolic pressure ${session.vitals.sbp} mmHg is under 90. Perfusion comes before the rest of the head-to-toe pass.` });
  }
  if (session.vitals.rr != null && (session.vitals.rr >= 30 || session.vitals.rr <= 8)) {
    alerts.push({ id: "rr", text: `Respiratory rate ${session.vitals.rr} is in a danger range.` });
  }
  if (session.vitals.hr != null && (session.vitals.hr >= 150 || session.vitals.hr <= 40)) {
    alerts.push({ id: "hr", text: `Heart rate ${session.vitals.hr} is in a danger range.` });
  }
  if (hasFinding(session, "vision.cyanosis.face")) {
    alerts.push({ id: "cyanosis", text: "Possible central cyanosis on the camera. Confirm it at the bedside before acting. Lighting can mimic blue skin." });
  }
  if (differentials.some((item) => item.id === "necrotizing")) {
    alerts.push({ id: "nec", text: "Soft-tissue red flags are in the session. Necrotizing infection is an urgent consideration and should not wait for the rest of the examination." });
  }
  if (session.exam.vascular === "threatened") {
    alerts.push({ id: "limb", text: "The vascular examination suggests a threatened limb." });
  }
  return alerts;
}

function planFor(session: Session): Plan | null {
  if (!session.accepted) return null;
  const id = session.accepted.id;
  const note = session.accepted.note;
  const shared = {
    diagnosisLabel: session.accepted.label,
    doctorNote: note,
    reassessment: [
      "Record whether the patient is improved, unchanged, or worse, and what changed on examination.",
      "A worse response does not silently switch the diagnosis. It returns you to the same engines with the new findings.",
    ],
  };
  if (id === "cellulitis") {
    return {
      ...shared,
      investigations: [
        "Mark the border and the time, and look again for spread.",
        "If the person is systemically unwell, check lactate, blood cultures before antimicrobials, and a full vital-sign trend.",
        "Use duplex ultrasound if deep-vein thrombosis is still plausible. Do not treat the Wells score as proof.",
        "Use soft-tissue ultrasound if fluctuance suggests a collection.",
      ],
      considerations: [
        "IDSA treats nonpurulent cellulitis differently from a drainable abscess. Simple cellulitis is not an indication for an incision.",
        "Elevate the limb.",
        "Antimicrobial choice and the need for admission are your decision, using local resistance patterns. This assistant does not prescribe.",
        "If systolic pressure is under 90 or lactate is 4 mmol/L or higher, septic shock has to be accepted as its own diagnosis before that plan is released.",
      ],
      monitoring: ["Border, pain, temperature, heart rate, and blood pressure.", "New pain out of proportion, bullae, crepitus, or shock cancels the ordinary cellulitis pace."],
      guidelines: [
        { id: "idsa", title: "IDSA skin and soft-tissue infection guidance", point: "Separate purulent from nonpurulent infection, and look for deeper infection when pain or toxicity is out of proportion." },
      ],
    };
  }
  if (id === "abscess") {
    return {
      ...shared,
      investigations: ["Confirm a drainable collection. Fluctuance on examination is supportive; ultrasound can settle doubt."],
      considerations: [
        "Source control for a drainable abscess is drainage, not antibiotics alone. Whether to drain, and when, is your decision.",
        "This assistant does not choose an agent or a dose.",
      ],
      monitoring: ["Pain, spread of erythema, and systemic signs after drainage."],
      guidelines: [{ id: "idsa", title: "IDSA skin and soft-tissue infection guidance", point: "Purulent collections are managed by drainage. Antibiotics depend on severity and host factors." }],
    };
  }
  if (id === "dvt") {
    return {
      ...shared,
      investigations: [
        "Complete a two-level Wells score only when every item is actually known.",
        "Compression ultrasound is the usual definitive test. A score does not replace it.",
      ],
      considerations: ["Anticoagulation is a bleeding-risk decision. This assistant does not start it."],
      monitoring: ["Limb swelling, pain, and any sign of pulmonary embolism: sudden hypoxia, chest pain, or collapse."],
      guidelines: [{ id: "esc", title: "ESC venous thromboembolism guidance", point: "Use a structured pretest probability, then imaging. Do not treat a partial score as low risk." }],
    };
  }
  if (id === "sepsis" || id === "septic-shock") {
    return {
      ...shared,
      investigations: [
        "Lactate, if it is not already known.",
        "Blood cultures before antimicrobials when that delay is safe.",
        "Look for a source that can be controlled.",
      ],
      considerations: [
        "Surviving Sepsis hour-1 considerations: measure lactate, obtain cultures, give antimicrobials, give fluid if hypotensive or lactate is at least 4 mmol/L, and use vasopressors if hypotension persists during or after fluid to target a MAP of 65.",
        "Each of those is a consideration for you to accept or discard. This assistant does not place the order or choose the drug.",
      ],
      monitoring: ["Repeat lactate if the first was elevated.", "MAP, urine output, mentation, and the source."],
      guidelines: [{ id: "ssc", title: "Surviving Sepsis Campaign", point: "Hour-1 bundle elements are considerations after a clinician accepts sepsis or septic shock. They are not automatic orders." }],
    };
  }
  if (id === "aki") {
    return {
      ...shared,
      investigations: ["Confirm the stage with a real baseline or a timed urine output. Do not stage from a single creatinine of unknown vintage.", "Review nephrotoxins, obstruction, and perfusion."],
      considerations: ["KDIGO staging describes severity. It does not choose fluid, diuretic, or dialysis. Dialysis indications remain a bedside decision."],
      monitoring: ["Creatinine, urine output, potassium, and volume status."],
      guidelines: [{ id: "kdigo", title: "KDIGO AKI", point: "Stage 1 needs a 0.3 mg/dL rise, a 1.5× baseline, or oliguria. Missing inputs stay missing." }],
    };
  }
  if (id === "dka") {
    return {
      ...shared,
      investigations: ["Ketones are already positive in this accepted path. Repeat glucose, potassium, and the acid–base values."],
      considerations: [
        "Fluid, insulin, and potassium replacement are protocolized and dangerous if copied blindly. This assistant does not give doses.",
        "Potassium must be known before insulin.",
      ],
      monitoring: ["Glucose, potassium, pH or bicarbonate, and anion gap until they close."],
      guidelines: [{ id: "ada", title: "ADA hyperglycemic crises", point: "DKA needs hyperglycemia, acidosis, and ketones. One of the three is not the diagnosis." }],
    };
  }
  if (id === "low-gcs") {
    return {
      ...shared,
      investigations: ["Re-score eye, verbal, and motor responses. Do not accept a single remembered total.", "Glucose at the bedside. Look for a focal sign and a pupil change."],
      considerations: ["A total of 8 or below raises airway protection. Intubation is your decision, not an order from this screen."],
      monitoring: ["Repeat GCS the same way it was scored, including the T suffix if the person is intubated."],
      guidelines: [{ id: "gcs", title: "Glasgow Coma Scale", point: "The total is the sum of three observed responses. An intubated patient does not have a measured verbal score." }],
    };
  }
  if (id === "stroke") {
    return {
      ...shared,
      investigations: ["Bedside glucose, time of onset, and an urgent imaging decision by the stroke team."],
      considerations: ["This assistant does not thrombolyse, does not read a CT, and does not calculate a dose."],
      monitoring: ["Airway, GCS, pupils, and blood pressure while definitive care is arranged."],
      guidelines: [{ id: "aha", title: "AHA/ASA stroke guidance", point: "Focal deficit is a trigger for a stroke pathway. It is not, by itself, a diagnosis or a treatment." }],
    };
  }
  if (id === "acs") {
    return {
      ...shared,
      investigations: ["A 12-lead ECG read by a clinician now. This module does not interpret the tracing."],
      considerations: ["Antiplatelet and reperfusion decisions are time-critical and yours. No drug is recommended as an order here."],
      monitoring: ["Pain, rhythm, blood pressure, and signs of heart failure or shock."],
      guidelines: [{ id: "esc-aha", title: "ESC and AHA/ACC chest-pain guidance", point: "Suspected ACS is an ECG emergency. History alone does not confirm infarction." }],
    };
  }
  if (id === "respiratory-failure") {
    return {
      ...shared,
      investigations: ["Confirm the SpO2 on a reliable trace. If a ventilator context was imported, read it as context, not as a mode change."],
      considerations: ["Oxygen and ventilatory support are titrated by you. Imported ventilator numbers are not an order to change them."],
      monitoring: ["SpO2, respiratory rate, work of breathing, and mentation."],
      guidelines: [{ id: "vent", title: "Ventilator context", point: "A simulator snapshot can enter the same patient state. It cannot retune the ventilator." }],
    };
  }
  if (id === "shock-pattern" || id === "necrotizing") {
    return {
      ...shared,
      investigations: ["Repeat the blood pressure, look at lactate, and name a source if there is one."],
      considerations: [
        id === "necrotizing"
          ? "Necrotizing infection is a surgical emergency when you agree it is present. This screen does not call the theatre and does not start antibiotics by itself."
          : "The pattern of shock is still broader than one disease. Fluid, vasopressors, and inotropes are not chosen here.",
      ],
      monitoring: ["MAP, mentation, skin, urine output, and the original red flag."],
      guidelines: [{ id: "ssc", title: "Surviving Sepsis Campaign", point: "Use a sepsis bundle only when sepsis itself has been accepted. Undifferentiated shock is not automatically septic." }],
    };
  }
  return {
    ...shared,
    investigations: ["No guideline module is linked to this label yet."],
    considerations: ["No treatment considerations are released for an unlisted diagnosis."],
    monitoring: ["Stay with the bedside examination."],
    guidelines: [],
  };
}

function engines(session: Session, stage: StageId, plan: Plan | null, question: Question | null): EngineState[] {
  const visionOn = session.findings.some((finding) => finding.engine === "vision") || session.scanLatencyMs > 0;
  const monitorOn = Object.keys(session.vitals).length > 0 || session.trend.length > 0;
  const examOn = session.gcs != null || Object.values(session.exam).some((value) => value !== "unknown");
  return [
    { id: "orchestrator", label: "Orchestrator", state: "active", detail: `Stage: ${stage}. It decides what is still missing and whether a plan is allowed.` },
    { id: "vision", label: "Vision", state: visionOn ? "active" : "waiting", detail: visionOn ? `Last frame classified in ${session.scanLatencyMs || "—"} ms, on device.` : "Waiting for a camera frame or an illustrative finding." },
    { id: "monitor", label: "Monitor", state: monitorOn ? "active" : "waiting", detail: monitorOn ? "Vitals in the shared patient state." : "No verified monitor values yet." },
    { id: "conversation", label: "Conversation", state: question ? "active" : "holding", detail: question ? "A targeted question is open." : "No question. Nothing useful to ask right now." },
    { id: "examination", label: "Examination", state: examOn ? "active" : "waiting", detail: examOn ? "Structured findings, including GCS when it has been scored." : "No examination items yet." },
    { id: "diagnostic", label: "Diagnostic", state: stage === "observe" ? "waiting" : "active", detail: "Ranked considerations with support and contradiction. Insufficient items cannot be accepted." },
    { id: "guideline", label: "Guideline", state: plan ? "active" : "holding", detail: plan ? plan.guidelines.map((item) => item.title).join(", ") || "Linked once a diagnosis is accepted." : "Guidelines stay closed until you accept a diagnosis." },
    {
      id: "treatment",
      label: "Treatment and reassessment",
      state: plan ? "active" : "holding",
      detail: plan ? "Considerations only, after your acceptance." : "Held. The doctor has not accepted a diagnosis.",
    },
  ];
}

export function assess(session: Session): Assessment {
  const differentials = rank(session);
  const question = questionFor(session, differentials);
  const stage = stageFor(session, differentials, question);
  const plan = planFor(session);
  const gcs = scoreGcs(session.gcs);
  const q = qsofa(session.vitals, gcs, session.exam.conscious);
  const news = news2(session.vitals, gcs, session.exam.conscious, session.exam.supplementalO2, session.exam.hypercapnicFailure);
  const shock = shockIndex(session.vitals);
  const map = meanArterialPressure(session.vitals);
  const renal = kdigo(session.vitals);
  const wells = wellsDvt(session.wells);
  const actionable = leadReady(differentials);
  return {
    stage,
    statement: statementFor(session, differentials, question),
    question,
    urgent: urgentAlerts(session, differentials),
    missing: missingOf(session, differentials),
    contradictions: contradictions(session),
    differentials,
    plan,
    blockedReason: session.accepted
      ? ""
      : actionable
        ? "A treatment plan stays closed until you accept one diagnosis."
        : "Nothing is ready to accept. Suspected findings are not a diagnosis.",
    checklist: checklist(session),
    engines: engines(session, stage, plan, question),
    scores: {
      gcs: gcs ? `${gcs.display}. ${gcs.note}` : "GCS not scored. It is not guessed.",
      gcsNote: gcs?.note ?? "",
      qsofa: q.text,
      news2: news.text,
      shockIndex: shock ? shock.text : "Shock index not calculated. Heart rate and systolic pressure are both required.",
      map: map == null ? "MAP not calculated." : `MAP ${map} mmHg, from diastolic plus one third of the pulse pressure.`,
      kdigo: renal.text,
      wells: wells.text,
      abg: interpretAbg(session.abg),
    },
  };
}
