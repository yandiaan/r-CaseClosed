# CaseClosed Unity project

Open this folder in Unity Hub using Unity `6000.3.29f1` and Web Build Support. The project uses the Universal 2D template and is configured for Force Text asset serialization and Visible Meta Files.

In Build Profiles, switch to **Web**, then run **CaseClosed → Build Devvit Web**. The exporter runs a GZip pass with decompression fallback and extracts the matching framework script. It writes the three named payloads to `src/client/public/Build`, where Devvit’s customized starter loader can use them. Local standalone output is under `unity/Builds/Web/gzip/CaseClosed`.

The client host points to the exported `CaseClosed` files and uses the loader from Reddit’s Unity template (revision `df2b0f9`, license next to the loader). The loader reads the configured framework URL while retaining Reddit’s direct script-load behavior. The Devvit scaffold and v1 contract are available on dev. See [the API guide](../docs/API.md) for the contract and fixtures. Keep `src/client/public/Build` as the asset source for the Devvit build. See the [official Unity quickstart](https://developers.reddit.com/docs/quickstart/quickstart-unity#updating-your-unity-project).

The first Unity sample payload is 16,033,609 bytes and starts in a local Chromium browser. B-18 still needs the production build to meet the 10 MB budget. The local browser test covers engine startup. The Reddit webview and API remain part of the integration milestone.

See the [Coastal Radio art direction and controls](DESIGN.md).

## S1 integration review

- Verify that `init` can restore the inspected objects, collected evidence, heard statements, credibility, remaining accusations, and the terminal result after a refresh. Unity should render the authoritative response.
- Confirm the exact localized `{key, params}` shape, `v` on success and error responses, and how Unity can identify a stale case, a rejected action, and a retryable connection error.
- Check a mock for each documented refutation and accusation outcome, including multiple culprit IDs and optional method/evidence fields. Case mocks should expose the public view and keep the solution out of uncompleted sessions.

## API bridge and localization

Attach `DevvitBridge` to the scene when wiring gameplay. Editor and Development builds expose `USE_MOCK` and selectors for Wednesday, refutation, and accusation outcomes. Mock calls read the canonical JSON from `src/shared/mocks`. The crime scene mock keeps inspected objects and discovered evidence for the current Editor session. Other mock endpoints return individual outcomes. Set `USE_MOCK` off and provide a Devvit HTTP origin to make live calls from the Editor. Web builds use the current page's origin.

Handle `ApiRequestException.Code` in gameplay code. Use `ui.error.<code>` for known server error codes and a localized generic fallback when a code is unknown. Refresh the session via `Init()` after an uncertain mutation before presenting a retry.

Call `await StringTable.Load("en")` (or `"id"`) before rendering case text, then `table.T(locText)`. The table reads the shared EN and ID `case.json` and `ui.json` files when available. Indonesian entries fall back to English and then `[key]`. Web exports include available language files in `Build/i18n`. Official mock outcomes appear only in Editor and Development builds.

In Unity Test Runner, run `CaseClosed.Tests.ApiContractTests` in EditMode. The test suite reads all 15 official fixture files directly.

## Crime scene preview

Open `Assets/Scenes/CrimeScene.unity` and enter Play Mode. Drag across the radio studio and tap the seven illustrated props. The search list shows what to look for. Select a list entry for a visual clue, or use the magnifier to frame it. Click an already inspected object to read its report again without adding another card. Use Tab and Shift+Tab to move between objects and Enter to inspect. In the bridge Inspector, enable **Mock Indonesian** or **Mock Wednesday** before starting Play Mode to preview those variants.

Run `npx tsx unity/Tools/generate-scene-mocks.ts` after Dev A regenerates the canonical fixtures. The script uses the same generator and inspection engine and verifies that it reproduces the official public cases. The generated inspection responses are included only in Development builds. Run `npm run preview:studio` from the repository root for a local WebGL playtest using the real routes, in-memory storage and the same case seed. The preview binds to loopback. Each browser session has its own evidence log.
