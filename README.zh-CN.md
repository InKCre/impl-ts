# InKCre 网页版

[English](README.md) · **简体中文**

**存过的能搜到，正在看的能存下来。**

[InKCre](https://github.com/InKCre) 是一个自己部署的资料库，用来存放文章、邮件、书签和笔记。这个仓库提供两种使用方式：

- **网页应用**：[app.inkcre.dev](https://app.inkcre.dev)。搜索全部资料，用列表或关系图浏览，管理要收集哪些来源。
- **浏览器扩展**：支持 Chrome 和 Firefox。把当前网页或选中的一段存下来，以后就能搜到。到 [Releases](https://github.com/InKCre/impl-ts/releases?q=webext&expanded=true) 下载 ZIP。

两者都要连接你自己运行的 InKCre 服务端。还没有的话，先[用 Docker 启动一个](https://github.com/InKCre/impl-py/blob/main/README.zh-CN.md#用-docker-试一试)，再按[连接指南](https://inkcre.dev/guide/connect)操作。

## 剪藏会保存什么

扩展保存网页在浏览器里已经加载出来的文字和链接。嵌入的框架、画布里的内容，以及滚动时才加载的长列表，可能保存不全。

## 参与开发

这里还有 TypeScript SDK，以及邮件、GitHub、X、B 站等扩展的网页端部分。

[文档](docs/index.md) · [参与贡献](CONTRIBUTING.md) · [第三方许可](THIRD_PARTY_NOTICES.txt)
