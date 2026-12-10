# CCU LiveScan

CCU Clinical Intelligence Assistant. One assistant. One patient state. Seven engines.

Educational illustration. Not a medical device. Not for the diagnosis or treatment of a real patient.

The scanner classifies a camera frame on the device, in milliseconds. It reports color signals only. It does not name a disease from a picture, and it does not measure swelling. Glasgow Coma Scale, qSOFA, NEWS2, shock index, MAP, KDIGO, and the Wells score are calculated by validated functions. Missing inputs stay missing. A treatment plan is not generated until a doctor accepts, modifies, or rejects the provisional diagnosis.

## How the assistant works

1. **Observe.** Camera frames, monitor lines, examination items, and imported module context.
2. **Understand.** Visible color signals and extracted parameters are kept apart from confirmed findings.
3. **Ask.** One targeted question at a time, for the missing part of the examination.
4. **Reason.** History, examination, laboratory values, and physiology share one patient state.
5. **Diagnose provisionally.** Ranked considerations, with support and contradiction.
6. **Wait for the doctor.** Accept, modify, or reject. Nothing is planned before that.
7. **Plan.** Diagnosis-specific investigations, treatment considerations, monitoring, and reassessment. Considerations are not orders, and this assistant does not prescribe a dose.

An urgent finding interrupts the head-to-toe pass. It is an alert, not a plan.

## Engines

The orchestrator decides which engine runs, what is missing, and whether the next stage is allowed.

| Engine | Role |
| --- | --- |
| Vision | Appearance and visible color signals |
| Monitor | Monitor lines, vitals, and trends. Impossible values are refused |
| Conversation | Examination questions. Speech can be heard; it cannot accept a diagnosis |
| Examination | GCS and structured findings |
| Diagnostic | Differentials, evidence, and contradictions |
| Guideline | IDSA, Surviving Sepsis, KDIGO, ESC, AHA/ACC, ADA — linked only after acceptance |
| Treatment and reassessment | The doctor-approved plan, then the response |

## Where the code lives

- `src/lib/ccu/` — patient state, scores, vision, monitor reader, orchestrator
- `src/components/livescan/` — the LiveScan workstation
- `src/lib/ccu/engine.test.ts` — the limb examination, the withheld plan, GCS, KDIGO, DKA, and frame timing

Illustrative sessions are labeled as such. The unilateral-limb case is the worked example: erythema and swelling are not cellulitis until warmth and tenderness are confirmed, and DVT and abscess stay on the list.

## Run

```bash
npm install
npm run dev
```

The clinical rules are checked separately from the interface:

```bash
node --experimental-strip-types --test src/lib/ccu/engine.test.ts
```

The session stays in the browser. There is no account and no patient database.
