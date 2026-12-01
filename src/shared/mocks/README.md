# API Mocks (`src/shared/mocks`)

Generated deterministically from the real `caseGenerator`, `toPublicCase`, and `buildCaseReveal` via `npm run mocks` (`scripts/mocks.ts`). Do not hand-edit JSON files; re-run `npm run mocks` after contract or generator changes.

| File | Endpoint | Scenario |
|---|---|---|
| `init.json` | `GET /api/init` | Fresh session on Tuesday (`tue_fake_evidence`, 1 culprit + 1 fake evidence) |
| `init.wed.json` | `GET /api/init` | Fresh session on Wednesday (`wed_accomplices`, 2 culprits) |
| `inspect.evidence.json` | `POST /api/inspect` | Inspecting a scene hotspot that yields evidence |
| `inspect.decoy.json` | `POST /api/inspect` | Inspecting a decoy hotspot (`evidence: null`) |
| `ask.json` | `POST /api/ask` | Interrogating a suspect (2 initial statements) |
| `refute.correct.json` | `POST /api/refute` | Correct Bantah! refutation unlocking a bonus statement |
| `refute.wrong.json` | `POST /api/refute` | Wrong Bantah! refutation reducing credibility by 1 |
| `accuse.wrong.json` | `POST /api/accuse` | Wrong accusation with tries remaining (`result: null`) |
| `accuse.correct.json` | `POST /api/accuse` | Correct accusation (`CASE_CLOSED`) with `CaseResult` + `CaseReveal` |
| `accuse.perfect.json` | `POST /api/accuse` | Correct culprit + method + key evidence (`PERFECT`, +300 bonus) |
| `accuse.failed.json` | `POST /api/accuse` | 3rd wrong accusation (`triesLeft: 0`, `COLD_CASE`, `score: 0`) |
| `error.json` | Any `/api/*` | Standard `ApiErrorResponse` envelope (`NO_CREDIBILITY`) |
| `leaderboard.json` | `GET /api/leaderboard?scope=day` | Daily leaderboard (`top` + `me`) |
| `settings.json` | `POST /api/settings` | Language and flair preference update confirmation |
| `share.json` | `POST /api/share` | Posted spoiler-free result comment confirmation |
