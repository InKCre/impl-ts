---
'@inkcre/core': patch
'@inkcre/ext-dev-utils': patch
'@inkcre/web': patch
'@inkcre/webext': minor
'@inkcre/ext-bilibili': minor
'@inkcre/ext-caldav': minor
'@inkcre/ext-github': patch
'@inkcre/ext-local-files': minor
'@inkcre/ext-mail': patch
'@inkcre/ext-memos': patch
'@inkcre/ext-twitter': minor
---

合并二进制内容解析、图路径查询与扩展构建中的重复逻辑。Twitter、Memos 和 CalDAV 共用 Python 版本选择流程，CalDAV 的连接准备和界面使用同一套运行状态判断。Twitter 和 B 站各自复用导入分页逻辑。Web 启动和设置页共用 Peer 连接流程。修复扩展安装页在 Peer 列表返回较慢时遗漏可选目标的问题。收紧任务准入和网页采集的状态类型。采集源详情页切换标签时保留未保存的配置，保存时提交编辑后的 JSON。配置编辑器从紧凑 JSON 切回表单后，仍可保存校验通过的内容。修复联合开发模式下扩展资源路径错误导致清单和脚本返回 HTML 的问题。

B 站收藏只使用收藏夹指向视频的直接关系，保留各夹独立的收藏时间和可用性。旧收藏条目不再显示，请按 `extensions/bilibili/MIGRATION.md` 重新采集或转换旧资料。

浏览器扩展保存设置后只刷新一次，导入时按请求读取队列记录。Web 的列表和图谱共用路由与内容渲染入口，图谱增量展开时保留已有节点位置。邮件按批读取关联记录，保留刊物顺序。普通邮件与 Newsletter 共用正文归属和刊物查询，关系缺失、截断或归属不明时保留搜索原文。邮件头局部更新后仍按原序展示。B 站采集取消结果不明时仍按原任务核对。

Twitter 旧推文、CalDAV 旧日历、联系人和集合、本地文件的 v1 阅读入口已退役，同时移除 Twitter 的旧 ContentTweet 远程组件。若信息库仍含这些旧记录，请先保留原版扩展完成迁移。Twitter 书签导入只复用 v2 推文，修复仅有旧记录时导入成功却无法阅读的问题。旧链接不会自动迁移，详见 `extensions/twitter/MIGRATION.md`。

WebExt 只读取由来源链接指向正文的网页材料。升级前请用旧版完成待办并另存历史快照，详见 `apps/webext/MIGRATION.md`。

WebExt 在本机按提交状态保存材料或回执，重试沿用原请求和原信息库。导入等待回执时，其他任务可以继续。迁入前会检查导入进度与待办是否指向同一连接。

七个第一方扩展共用构建配置，仍可单独发布。当前浏览器的版本列表只列出支持本机 SDK 的版本，并标记其中最新的稳定版。保留手动选版和其他 Peer 的独立选择。

Memos 和 CalDAV 共用连接准备状态，保留各自的离线和重试规则。修复两套显隐按钮互相干扰、点击隐藏后凭据仍可见的问题。

WebExt 启动时一次读取旧配置，写入私有存储成功后只清理本次读到的键，避免误删迁移过程中新增的旧连接配置。
