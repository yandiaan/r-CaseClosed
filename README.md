# r/CaseClosed

Daily detective game for Reddit Interactive Posts, built with **Devvit Web** (TypeScript / Hono) and **Unity 6 WebGL**.

Players investigate the same daily mystery from a Reddit post, then compare spoiler-free results with other detectives. Case generation, validation, and scoring run on the TypeScript server. Unity renders the crime scene and interviews.

## How to play

1. Open the daily Reddit post and select **Investigate today’s case**. The first investigation offers a short tour of the controls.
2. Tap a listed object in the room and check **Evidence** for clues. Drag to explore the room or tap **Hint** to locate a selected object.
3. Open **Interviews** and hear each suspect’s testimony. In **Analysis**, put one clue next to a statement. Challenge it when the evidence contradicts the claim. Check **How to play** for the day’s twist and your next step.
4. Open **Accuse** when you know who did it. Supply the correct location, time, and evidence for a Perfect result.
5. Read the solution and select **Post result to Reddit** to share a spoiler-free comment on the case thread. The next case opens at 00:00 UTC. Finished cases build your detective career, while weekly rankings restart on a new week.

Run `npm run preview:studio` and open `http://127.0.0.1:4178` for a local demo. The demo resets when the server restarts and simulates sharing without posting to Reddit.

## Prerequisites

- **Node.js** `>= 22.12.0` (Node 22 LTS or 24)
- **npm** `>= 10`
- **Git LFS** (`git lfs install`) for binary art, audio, and Unity WebGL artifacts
- **Reddit Developer account** (`npm run login` via Devvit CLI) for playtesting and deployment
- **Unity 6** with WebGL Build Support (for Dev B working under `unity/`)

## Getting Started

```bash
# Install dependencies
npm install

# Run TypeScript typecheck
npm run typecheck

# Run unit tests
npm test

# Build client & server bundles
npm run build

# Start a Devvit playtest session (requires Devvit login)
npm run dev
```

### Other Scripts

- `npm run deploy` — typecheck and upload the app via `devvit upload`
- `npm run login` — authenticate the Devvit CLI with Reddit
- `npm run mocks` — generate mock API JSON responses into `src/shared/mocks/` (once `scripts/mocks.ts` is added)

## Project Layout

```text
devvit.json                 # Devvit Web app manifest
package.json                # Scripts & dependencies
tsconfig*.json              # Strict TypeScript configs (base, server, client)
vite.config.ts              # Vite + @devvit/start/vite build config
vitest.config.ts            # Vitest test runner config
src/
  server/                   # Devvit Web Hono server, API routes, generator & solver
  client/                   # WebGL loader (index.html, script.ts), splash, public/Build/
  shared/
    types/                  # Shared API contract (api.ts)
    i18n/{en,id}/           # Shared EN/ID localization tables
    mocks/                  # Generated API response fixtures for Unity mock mode
tests/                      # Unit & integration tests (Vitest)
unity/                      # Unity 6 project (Dev B)
docs/                       # PRD, API docs, and sprint task list
```

## File Ownership & Workflow

To avoid merge conflicts between **Dev A** (server / TypeScript / content) and **Dev B** (Unity / visual / build), every path has a single owner.

See the full file ownership table, API contract rules, and Git workflow in [docs/TASKS.md](docs/TASKS.md#01-kepemilikan-file-paling-penting).
