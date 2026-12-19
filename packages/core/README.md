# TypeScript Core

[独立消费边界](../../docs/_shared/20-product-tdd/core-app-boundary.md) · [维护与验收](../../CONTRIBUTING.md)

## 原件块

持久化的 `Block.content` 是字符串。存储的原件可用
`encodeBlockFileContent(pointer, metadata)` 把驱动指针和可选文件元数据写入该字段。
`Block.fileMetadata` 和 `decodeBlockFileContent(row)` 提供元数据的读取入口。
独立客户端可从 `@inkcre/core/sdk` 导入编解码函数。

`Block.getHydratedContent()` 和 `WritableStorageCatalog.getRawContent(row)` 自动把原始指针交给存储。
直接调用驱动更新或删除时，使用 `getBlockStoragePointer(row)` 获取指针。
这套格式适用于带存储编号的块，兼容旧指针、内联文本和内联 JSON。
