# 浏览器的运行与委派

浏览器应用的在线身份单独参与信息库。可直接完成的业务按当前环境执行；依赖本机或不同运行环境的能力由实际具备的 Peer 承接。页面关闭时已确认保存的任务仍可追踪，浏览器睡眠期间不能声称继续本地工作。涉及写入失败依[共享委派与重试](../_shared/20-product-tdd/semantic-retrieval-and-peer-capabilities.md)核对结果。

## 检索委派

词法、语义向量和媒体都经 `FeatureRetrievalManager.retrieve` 调用 `core.feature_retrieval.v1`。服务端返回有序实体引用和各项证据。列表批量读取 Block 或 Relation 后按原序呈现。路径选择器用 `target="block"` 直接取原始块。续页传回同一个 Peer 和游标。证据续页独立于列表续页。

混合检索通过 `core.retrieval_program.v4` 先调用 `features(["lexical", "semantic"], query=...)`，再执行图传导。执行端不可用时呈现原有错误状态，保留查询供重试。
