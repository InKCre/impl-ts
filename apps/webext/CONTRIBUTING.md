# Contributing to WebExt

Use the [workspace setup](../../CONTRIBUTING.md#setup). Run `pnpm dev:webext` from the repository
root to build and watch Chromium in this worktree. Browser selection and profile isolation follow
the [development runtime guide](../../docs/40-deployment/development-runtime.md#capability-contract).

From the repository root, `pnpm --filter @inkcre/webext dev:firefox` starts the WXT Firefox lane.
Use `pnpm --filter @inkcre/webext build` or `build:firefox` to build the corresponding Manifest V3
artifact. Load the directory containing `manifest.json`, `.output/chrome-mv3` or
`.output/firefox-mv3`, under this package. [wxt.config.ts](wxt.config.ts) owns the installed-browser
requirements, permissions and output configuration.

## Verification

Run `pnpm test:e2e:webext` from the repository root. The
[runner](../../scripts/test-webext-e2e.mjs) provisions a disposable database, builds the
extension, and passes the connection to [Playwright's WebExt project](../../playwright.config.ts).
Use `--grep` to select a case. Set `INKCRE_CHROMIUM_BINARY` to select a different
supported Chromium executable on your machine.

After the Chromium build, `pnpm verify:browser-automation` exercises native messaging and CDP
against a synthetic site. `pnpm verify:webext-delivery` adds the Firefox build and checks browser
delivery artifacts. CI runs both commands after the WebExt suite. Synthetic test permissions use
a separate profile and copied manifest. Exercise native permission prompts and Firefox runtime
behavior separately when they affect the change.

Versioning, packaging, and install or upgrade checks are in the
[WebExt delivery guide](../../docs/40-deployment/webext-delivery.md).
