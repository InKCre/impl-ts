# PR #211 搜索与词法索引维护验收

验收代码 `2c435b2bda2269425a6c5aa19f459741cfc20cca`。使用 Chromium、隔离的 PostgreSQL、PostgREST 和真实 Core worker。截图中的内容和任务来自验收样本。

## 桌面 1360 × 900

- [搜索入口](01-desktop-search.png)
- [关键词无结果与查看索引任务](01b-desktop-empty.png)
- [维护页与初始状态](02-desktop-maintenance.png)
- [重建确认](03-desktop-rebuild.png)
- [增量维护待执行](04-desktop-pending.png)
- [批次结果](05-desktop-job.png)
- [展开任务日志](05b-desktop-diagnostics.png)
- [返回搜索并命中原查询](06-desktop-results.png)
- [真实流程录屏](keyword-index-maintenance.mp4)

## 手机 375 × 812

- 搜索结果 [浅色](07-mobile-search.png) · [深色](13-mobile-dark-search.png)
- 维护页 [浅色](08-mobile-index.png) · [深色](12-mobile-dark-maintenance.png)
- [增量维护完成](09-mobile-job.png)
- 同一重建任务 [浅色](10-mobile-rebuild.png) · [深色](11-mobile-dark-job.png)

桌面增量维护写入一条索引，返回后可以搜到刚才无结果的样本。手机端也提交了重建并收到了批次结果。浏览器同时核对了浅色和深色下搜索与维护主按钮的背景色。
