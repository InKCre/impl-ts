# InKCre TypeScript Implementation

This repository ships the InKCre Web and browser-extension Peers, the shared `@inkcre/core` SDK, and first-party TypeScript Extension distributions.

## Repository shape

- `packages/core/` — `@inkcre/core` shared SDK (info-base model, storage, resolvers, retrieval, extension host)
- `apps/web/` — Vue 3 web application (static Vite artifact)
- `apps/webext/` — WXT browser extension
- `extensions/` — independently versioned Module Federation distributions

## Quickstart

### Use the product

- Open the [Web App](https://app.inkcre.dev) and use Settings to join your info-base. For setup and configuration, see the [browser runtime guide](docs/40-deployment/development-runtime.md#browser-runtime-configuration).
- Install or update the [browser extension](docs/40-deployment/webext-delivery.md#安装和手动更新), then use it to [collect and import browser material](apps/webext/README.md).
- For a self-hosted info-base and database protocol endpoint, see [InKCre/impl-py](https://github.com/InKCre/impl-py).

### Develop locally

Follow [contributor setup](CONTRIBUTING.md#setup), then run `pnpm dev` for the Web App. Choose
[verification for your change](CONTRIBUTING.md#verification-and-pull-requests) and consult the
[development runtime guide](docs/40-deployment/development-runtime.md) for databases, worktree
connections, WebExt, or joint development with UI or local Extension builds.

Independent TypeScript programs can start from the [Core SDK package guide](packages/core/README.md).

## Documentation

- [Repository architecture](ARCHITECTURE.md)
- [Agent operating guide](AGENTS.md)
- [Deployment and runtime](docs/40-deployment/README.md)
- [App naming and retained deployment identifiers](docs/40-deployment/web-delivery.md#app-命名与兼容身份)
- [Documentation index](docs/index.md)
- Shared product truth Hub: [`InKCre/docs`](https://github.com/InKCre/docs) (mounted read-only at `docs/_shared/`)
