# ![InKCre · Web app and browser extension](.github/banner.svg)

[English](README.md) · **简体中文**　 [![GitHub Actions](https://github.com/InKCre/impl-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/InKCre/impl-ts/actions/workflows/ci.yml)

**在浏览器里留下一段话，回到 [InKCre](https://github.com/InKCre) 的 Web 应用就能找出来。** 你可以把它和笔记、邮件、订阅放在一起读，也可以请有权限的 AI 助手核对原文。

[打开 Web 应用](https://app.inkcre.dev/) · [获取浏览器扩展](https://github.com/InKCre/impl-ts/releases?q=webext) · [连接实例](https://inkcre.dev/guide/connect) · [参与开发](CONTRIBUTING.md)

从 `webext` 发布页选择 Chrome 或 Firefox 对应的压缩包。还没有可连接的实例？可以先[自行部署](https://inkcre.dev/self-hosted/)。

## 读到一句值得引用的话，先留下来

写文章时才知道一句话该用在哪里。读到它的那一刻，先把原话和出处放在一起。

1. 把浏览器扩展和 Web 应用连到同一个 InKCre 实例。在网页中选中一段文字，打开扩展，确认要保存的内容和目标实例，点「保存选区」。
2. 等选文进入索引后，在 Web 应用里[搜索原话中的几个字](https://inkcre.dev/guide/search)。打开命中项，核对选文和来源。想保留整页时，另选「保存当前页」。
3. 要写稿时，你可以把选文和已收集的笔记、邮件放在一起读，也可以让[接入同一实例的 AI 助手](https://inkcre.dev/guide/sinks/chatgpt)帮忙核对。

> 我的笔记里说「所有受访者都赞成」。找出当时保存的原话，看看它说的是哪些人。列出出处，如果选文不足以判断，告诉我还缺什么。

只存了书签时，先确认实际保存了哪些内容。助手能核对的范围取决于已有材料和获准访问的来源。

<details>
<summary>看看 Web 应用里的检索结果</summary>

![按刊名找到多期 Python Weekly 的检索结果](https://raw.githubusercontent.com/InKCre/impl-py/main/extensions/mail/docs/global/images/newsletter-search-desktop.png)

图中搜的是已收录的订阅邮件，保存的网页选文也可以从同一个搜索框检索。

</details>

## TypeScript 开发

在 InKCre 的 TypeScript 实现中，[Web 应用](apps/web)和[浏览器扩展](apps/webext)共用 [Core SDK](packages/core)（`@inkcre/core`）。开发自己的应用时可以直接使用这个包，也可以参考仓库里的[第一方扩展](extensions)。

部署支持 MCP 的 HTTP 服务和配置服务端采集，见 [Python 实现](https://github.com/InKCre/impl-py)。

按[环境准备](CONTRIBUTING.md#setup)安装依赖。开发 Web 应用运行 `pnpm dev`，开发浏览器扩展运行 `pnpm dev:webext`，排查环境用 `pnpm doctor`。

[使用指南](https://inkcre.dev/) · [浏览器采集与恢复](docs/30-unit-tdd/webext-collection.md) · [维护文档](docs/index.md) · [参与贡献](CONTRIBUTING.md)
