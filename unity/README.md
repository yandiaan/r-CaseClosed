# CaseClosed Unity project

Open this folder in Unity Hub using Unity `6000.3.29f1` and Web Build Support. The project uses the Universal 2D template and is configured for Force Text asset serialization and Visible Meta Files.

In Build Profiles, switch to **Web**, then run **CaseClosed → Build Devvit Web**. The exporter runs a GZip pass with decompression fallback and an uncompressed pass for the framework. It writes the three named payloads to `src/client/public/Build`, where Devvit’s customized starter loader can use them. Local standalone output is under `unity/Builds/Web/gzip/CaseClosed`.

The client host points to the exported `CaseClosed` files and uses the loader from Reddit’s Unity template (revision `df2b0f9`, license next to the loader). The loader reads the configured framework URL while retaining Reddit’s direct script-load behavior. The Devvit scaffold and v1 contract are available on dev. See [the API guide](../docs/API.md) for the contract and fixtures. Keep `src/client/public/Build` as the asset source for the Devvit build. See the [official Unity quickstart](https://developers.reddit.com/docs/quickstart/quickstart-unity#updating-your-unity-project).

The first Unity sample payload is 16,033,609 bytes and starts in a local Chromium browser. B-18 still needs the production build to meet the 10 MB budget. The local browser test covers engine startup. The Reddit webview and API remain part of the integration milestone.

The [B-02 art direction and interactive mockup](DESIGN.md) are ready for review.

## S1 integration review

- Verify that `init` can restore the inspected objects, collected evidence, heard statements, credibility, remaining accusations, and the terminal result after a refresh. Unity should render the authoritative response.
- Confirm the exact localized `{key, params}` shape, `v` on success and error responses, and how Unity can identify a stale case, a rejected action, and a retryable connection error.
- Check a mock for each documented refutation and accusation outcome, including multiple culprit IDs and optional method/evidence fields. Case mocks should expose the public view and keep the solution out of uncompleted sessions.
