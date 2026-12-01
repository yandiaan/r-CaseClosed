# r/CaseClosed

Daily detective game for Reddit Interactive Posts, built with **Devvit Web** (TypeScript / Hono) and **Unity 6 WebGL**.

Players inspect a crime scene, interrogate suspects, refute lies with evidence, and accuse the culprit in ~2 minutes. All case generation, validation, and scoring live on the TypeScript server so Unity remains a pure renderer.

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
