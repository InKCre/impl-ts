# InKCre for the web

**English** · [简体中文](README.zh-CN.md)

**Search what you've saved, and save what you're reading.**

This repository contains two ways to use [InKCre](https://github.com/InKCre), a self-hosted library for your articles, email, bookmarks and notes:

- **The web app** at [app.inkcre.dev](https://app.inkcre.dev). Search the whole library, browse items as a list or a graph, and manage what gets collected.
- **The browser extension** for Chrome and Firefox. Save the page you are on, or just the part you selected, so you can search for it later. Download the ZIP from [Releases](https://github.com/InKCre/impl-ts/releases?q=webext&expanded=true).

Both connect to an InKCre server that you run. If you don't have one yet, [start one with Docker](https://github.com/InKCre/impl-py#try-it-with-docker) first, then follow the [connection guide](https://inkcre.dev/guide/connect).

## What gets saved from a page

The extension keeps the text and links of the page as it is loaded in your browser. Content inside embedded frames, canvas drawings and long lists that load as you scroll may be missing.

## Work on the code

You will also find the TypeScript SDK and the web side of InKCre's extensions here, including email, GitHub, X and Bilibili.

[Documentation](docs/index.md) · [Contributing](CONTRIBUTING.md) · [Third-party notices](THIRD_PARTY_NOTICES.txt)
