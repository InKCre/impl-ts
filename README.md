# ![InKCre · Web app and browser extension](.github/banner.svg)

**English** · [简体中文](README.zh-CN.md)　 [![GitHub Actions](https://github.com/InKCre/impl-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/InKCre/impl-ts/actions/workflows/ci.yml)

**Clip a passage in your browser. Find it again in the [InKCre](https://github.com/InKCre) web app.** Read it alongside your notes, email and feeds, or ask an authorized assistant to check a claim against the source.

[Open the web app](https://app.inkcre.dev/) · [Get the clipper](https://github.com/InKCre/impl-ts/releases?q=webext) · [Connect](https://inkcre.dev/guide/connect) · [Contribute](CONTRIBUTING.md)

## Keep the words you might need later

1. Connect the web app and browser extension to the same InKCre instance. You can [host your own](https://inkcre.dev/self-hosted/). For the extension, pick the Chrome or Firefox package in a `webext` release.
2. Select a passage, open the extension, check the destination and save the selection. To keep the whole page, use the page capture action instead.
3. After indexing, [search for a few words](https://inkcre.dev/guide/search) in the web app. Check the saved text and its source. A bookmark alone may contain only a link.

You can also ask an [assistant connected to the same instance](https://inkcre.dev/guide/sinks/chatgpt) to compare what you wrote with the passages it can read.

> My notes say everyone agreed. Find the original quotes. Who was asked, and whose opinion is still missing?

<details>
<summary>See search results in the web app</summary>

![Three issues of Python Weekly found by searching for the publication name](https://raw.githubusercontent.com/InKCre/impl-py/main/extensions/mail/docs/global/images/newsletter-search-desktop.png)

The example shows indexed newsletters. You can use the same search box for saved passages.

</details>

## Develop in TypeScript

The [web app](apps/web) and [browser extension](apps/webext) share the [TypeScript Core SDK](packages/core) (`@inkcre/core`). Browse the [first-party extensions](extensions) for examples. The [Python implementation](https://github.com/InKCre/impl-py) provides server-side collection and MCP access.

Follow the [setup guide](CONTRIBUTING.md#setup), then run `pnpm dev` for the web app or `pnpm dev:webext` for the clipper. Use `pnpm doctor` to diagnose your environment.

[User guide](https://inkcre.dev/) · [Browser capture and recovery](docs/30-unit-tdd/webext-collection.md) · [Development docs](docs/index.md)
