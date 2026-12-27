---
'@inkcre/core': patch
---

数据库类型移除了 `ai_dialects` 及 `ai_providers` 到该表的关联。调用方可直接读取 provider 记录的 `provider.dialect` 文本字段获取方言标识。
