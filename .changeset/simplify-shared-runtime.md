---
'@inkcre/core': patch
'@inkcre/ext-dev-utils': patch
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

合并二进制内容解析、图路径查询与扩展构建中的重复逻辑。Twitter、Memos 和 CalDAV 共用 Python 版本选择流程，CalDAV 的连接准备和界面使用同一套运行状态判断。B 站收藏按视频直接关联收藏条目，保留跨收藏夹的独立记录。Twitter 和 B 站各自复用导入分页逻辑。Web 启动和设置页共用 Peer 连接流程。修复扩展安装页在 Peer 列表返回较慢时遗漏可选目标的问题。收紧任务准入和网页采集的状态类型，保留旧版采集队列的读取和重试。采集源详情页切换标签时保留未保存的配置，保存时提交编辑后的 JSON。修复联合开发模式下扩展资源路径错误导致清单和脚本返回 HTML 的问题。
