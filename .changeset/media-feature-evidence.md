---
'@inkcre/core': minor
'@inkcre/web': patch
---

Core SDK 统一词法、语义向量和媒体特征查询。通过 FeatureRetrievalManager.retrieve 选择 features，通过 RetrievalProgramManager 运行 v4 程序。移除分开的词法和语义查询管理器及旧版 Peer 回退。升级时请同步更新 Core 和脚本。

Web 搜索和来源追溯改用统一特征查询与图检索，需与新版 Core 配套使用。
