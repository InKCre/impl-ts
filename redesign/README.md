# PR #211 词法索引维护验收

录制版本 `8779cd56cb831338939f0570f5330177aa50e3e8`。Chromium 加载生产构建，连接隔离的 PostgreSQL、PostgREST 和真实 Core worker。截图使用合成验收样本。

## 桌面（1360 × 900）

- [搜索入口](01-desktop-search.png)
- [索引维护与初始状态](02-desktop-maintenance.png)
- [重建确认](03-desktop-rebuild.png)
- [增量维护待执行](04-desktop-pending.png)
- [任务完成与批次结果](05-desktop-job.png)
- [返回搜索并命中样本](06-desktop-results.png)
- [31 秒操作录屏（MP4）](keyword-index-maintenance.mp4)

## 手机（375 × 812）

- [搜索结果](07-mobile-search.png)
- [索引维护](08-mobile-index.png)
- [增量维护完成](09-mobile-job.png)
- [确认重建后的任务报告](10-mobile-rebuild.png)

桌面录屏演示了打开重建确认、取消后提交增量维护、查看任务结果，再返回原搜索。增量维护写入 1 条索引，失败 0 条。手机端也验证了确认重建后任务完成并显示批次结果。
