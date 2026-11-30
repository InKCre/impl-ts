# Contributing

The organization-wide Git and pull-request policy lives in
[InKCre Git and GitHub Governance](https://github.com/InKCre/.github/blob/main/GOVERNANCE.md).
This guide owns the `impl-ts` setup, monorepo boundaries, verification, and release-intent details
required by that policy.

## Public dependencies

The lockfile downloads the original `@inkcre/ui-web` tarballs from public versioned GitHub Releases.
Local clone and fork setup requires no organization membership, package access, or GitHub/npm token.
The exact-version overrides and any compatibility patches are recorded in [pnpm-workspace.yaml](pnpm-workspace.yaml). The lockfile retains the integrity of the original downloads.

Keep workspace `package.json` UI dependencies as semver: Module Federation reads them as
`requiredVersion`. Maintainers adopting a new UI version follow the
[UI delivery contract](https://github.com/InKCre/ui/blob/main/CONTRIBUTING.md#public-package-delivery)
to publish and anonymously verify its original tarball first, add its exact-version root override,
and regenerate the lockfile. Verify a fresh frozen install and consumer builds with no token.
Dependabot leaves UI upgrades to this coordinated step; other dependency updates remain automated.
If a locked public URL fails, report its version and redacted response rather than adding credentials
or switching the lockfile back to a private URL.

## Setup

Use the Node.js and pnpm versions pinned in [package.json](package.json), then run from the repository root:

```bash
git submodule update --init --recursive
pnpm install --frozen-lockfile
pnpm doctor
```

`pnpm doctor` diagnoses the pinned toolchain. Use `pnpm dev` for the Web peer and read
[`docs/40-deployment/development-runtime.md`](docs/40-deployment/development-runtime.md) before
starting a database runtime, browser-extension lane, local Extension remotes, or joint UI source
lane. Integration and E2E commands create or mutate development data; never point them at a shared
development or production info-base.

## Monorepo boundaries and change names

- `apps/web/` and `apps/webext/` are independently delivered applications.
- `packages/core/` and `packages/ext-dev-utils/` are shared packages.
- Each `extensions/<id>/` is an independently versioned Module Federation distribution.

Use the primary area as the `type(scope): summary` scope: `web`, `webext`, `core`,
`ext-dev-utils`, or an Extension ID such as `twitter`. Use `extensions` for one coherent change
spanning several Extensions and `release` for release tooling. The title does not select versions;
list every affected release project in the pull-request body. Examples: `fix(web): retain peer
selection`, `feat(twitter): show archived media`, and `ref(extensions): share host bootstrap`.

For user-visible behavior or another delivered contract, run `pnpm changeset` and select the exact
affected workspace projects. Do not edit generated versions or changelogs in a feature pull request.
Pure contributor documentation or release-tooling changes do not invent package news. The
[delivery contract](docs/40-deployment/native-extension-delivery.md) owns preparation, publication,
and the distinction between applications, SDK packages, and native Extension releases.

## Verification and pull requests

Run `pnpm check` before opening or updating a pull request. The [root scripts](package.json)
define this local workspace gate. The [CI workflow](.github/workflows/ci.yml) also prepares compatible
Host and Extension versions in its temporary checkout and verifies Web and WebExt against the same admitted Core image using separate disposable databases. Before the Chromium checks, install their Playwright browser with
`pnpm exec playwright install chromium` if it is missing.

| What you need to verify                    | Entry and evidence                                                                                                                                                                                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web against real Core and PostgREST        | `pnpm test:e2e:web` starts and cleans up an isolated database and serves the built app. See [database providers](docs/40-deployment/development-runtime.md#database-providers-and-ownership).                                                                                         |
| Installed Chromium extension               | `pnpm test:e2e:webext` builds the extension and exercises it against an isolated database. See the [WebExt contributor guide](apps/webext/CONTRIBUTING.md#verification) for native browser automation and delivery checks.                                                            |
| An unpublished Core revision               | `pnpm test:e2e:core /path/to/impl-py-worktree` runs both browser suites against one image built from that source. See [candidate provenance and receipt reuse](docs/40-deployment/development-runtime.md#database-providers-and-ownership).                                           |
| Firefox extension                          | `pnpm --filter @inkcre/webext build:firefox` proves that Firefox builds. Exercise Firefox in an isolated browser when the change depends on runtime or native permissions.                                                                                                            |
| A specific release or real account journey | Use the capability's acceptance entry, for example [Twitter candidate acceptance](docs/40-deployment/development-runtime.md#operator-commands) or the [Pages preview procedure](docs/40-deployment/web-delivery.md#pull-request-preview). Record the candidate and what you observed. |

Report the commands that actually ran, skipped cases, and unavailable prerequisites in the
pull-request body.

External fork workflows require maintainer approval and receive no preview or production credentials.
Pages previews use the [same-repository build and deploy workflows](docs/40-deployment/web-delivery.md#pull-request-preview). Frozen dependency installation runs without an npm authentication token. Never add a credential to the branch to make
a fork workflow run.
