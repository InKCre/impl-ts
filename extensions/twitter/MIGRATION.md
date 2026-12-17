# Twitter / X 书签重新导入

Web 端按推文原生 ID 在 `extensions.twitter.tweet.v2` 中查重。仅有 `tweet.v1` 时，重新导入会新建可读的 v2 推文，保留原记录。两版并存时复用 v2，重试不会重复创建推文或作者关系。

1. 若有仅在旧记录中保存的内容，升级前用旧版另存。重新导入只能恢复导出文件包含的内容。
2. 在扩展设置的 **Import X bookmarks** 中选择带完整元数据的 Bookmarks JSON，点击 **Import bookmarks**。导出时请开启 **Include all metadata**。
3. 核对正文、媒体和引用。指向旧 Block ID 的笔记和链接不会自动改指新记录，需要时手动更新。未归档的作者只保留用户 ID。
