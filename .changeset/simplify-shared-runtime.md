---
'@inkcre/core': patch
'@inkcre/web': patch
'@inkcre/webext': patch
'@inkcre/web-collection': patch
'@inkcre/ext-bilibili': patch
'@inkcre/ext-caldav': patch
'@inkcre/ext-github': patch
'@inkcre/ext-local-files': patch
'@inkcre/ext-mail': patch
'@inkcre/ext-memos': patch
'@inkcre/ext-twitter': patch
---

合并二进制内容解析、图路径查询与扩展构建中的重复逻辑。收紧任务准入和网页采集的状态类型，保留旧版采集队列的读取和重试。修复联合开发模式下扩展资源路径错误导致清单和脚本返回 HTML 的问题。
