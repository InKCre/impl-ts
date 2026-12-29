# @inkcre/core

## 0.5.0

### Minor Changes

- 25a0e0c: Core SDK 统一词法、语义向量和媒体特征查询。通过 FeatureRetrievalManager.retrieve 选择 features，通过 RetrievalProgramManager 运行 v4 程序。移除分开的词法和语义查询管理器及旧版 Peer 回退。升级时请同步更新 Core 和脚本。

  Web 搜索和来源追溯改用统一特征查询与图检索，需与新版 Core 配套使用。

## 0.4.15

### Patch Changes

- 73a401c: 检索结果保留实际响应的 Peer，Web 在读取后续页、分组证据和图召回时会继续访问同一端。列表和图谱合并分页结果时保留先前的标签和不同证据。扩展恢复后，图谱仍保留已经加载的后续页。

  图路径搜索改为分批读取关系，按不同的 Block 统计探索预算，修复大量平行关系遮住有效路径的情况。双向邻域会把相同的筛选条件应用于两个方向。

## 0.4.14

### Patch Changes

- 3c00da7: 词法与语义检索、路径起点选择、图谱邻域、正文关联资料和单个目标的匹配证据均可分批继续读取。图召回在支持检索程序 v3 的设备上按完整排名分组选取起点，支持继续探索后续邻居和起点，并提示缺失的特征。

  作业列表支持分页，来源概览独立核对活动作业，Web 端按批次轮流检查待处理任务。观测记录可以继续读取同一时间窗内的后续记录。

- 0f3c63d: SDK 新增检索脚本提交入口、会话和结构化诊断。会话 ID 跨轮保持不变，并发提交冲突返回 `session_conflict`。Web 图召回从词法和语义各取最多 20 个候选，融合后取前 5 项沿图传导，显示检索理由及证据总数。普通搜索继续直接查询词法或语义接口。设备未提供脚本能力时，图召回使用词法搜索。

## 0.4.13

### Patch Changes

- d0593bd: 在后台静音标签页读取 B 站收藏夹，并可选保存已登录账号能读取的字幕。

## 0.4.12

### Patch Changes

- fa18c02: 将原件块的文件元数据写入 content，继续支持历史存储指针。WebExt 保存 PDF 和 B 站封面时记录文件类型、大小和来源。

## 0.4.11

### Patch Changes

- 955bede: 原件块的读取、创建和更新保留可选文件元数据，沿用原存储指针。创建时可省略由数据库分配的块 ID。

## 0.4.10

### Patch Changes

- c5252b0: 直达内容页时，所需解析器注册后即可展示内容。同一连接的操作记录共享接收端发现并分批发送。
- b661a7f: WebExt 直接维护网页采集、正文提取和历史材料读取。PDF 与 B 站封面使用 Core SDK 提供的按连接选择可写存储和存储池成员的能力，旧材料沿用原存储地址。

## 0.4.9

### Patch Changes

- 641cf6c: Web 列表和图检索按阅读目标加载完整资料，命中证据只传输块编号和解释器标识，并保留摘要、排序及打开入口。兼容仍返回完整证据或仅支持逐块检索的 Peer。Core SDK 新增可选的精简检索，原有检索继续返回完整证据。

## 0.4.8

### Patch Changes

- b2362da: Web 列表和图搜索优先按阅读目标取回结果。同一封邮件的正文和主题共用一个名额，仍可查看和打开每条命中。旧 Peer 继续按块检索，由解释器在本地合并阅读入口。

## 0.4.7

### Patch Changes

- ec7e9a5: Web App 可读取存放在 S3 兼容存储和 WebDAV 中的 Block。WebExt 可选用这两种存储保存 PDF 并读回原始文件。Core SDK 提供字节的创建、读取、条件更新和删除接口。

## 0.4.6

### Patch Changes

- 9147400: 默认数据库认证按连接快照签发和续签 JWT，在实际请求边界拒绝已切换连接的旧查询，避免过期凭据和跨连接认证竞态。保留显式 SDK token provider 的调用方式。
- c0db49e: Resolve repository-backed Extension selections, use the matching Python repository during first-party setup, and publish all existing first-party Web Extensions through their repository.

  Support both manifest and single-script Module Federation releases from a publisher repository.

  Read and update Peer installation choices through the shared Extension record. This requires the `extension-installations-v1` database contract.

- e3bd38c: 在 Info Base 查看词法索引维护任务，并提交增量维护或重建。支持从已完成的批次继续，使用普通 Job 详情查看状态、结果和诊断。

## 0.4.5

### Patch Changes

- 6bace9c: 为 Web Source 提供基于 Puppeteer 的本机浏览器能力，支持明确的 Web origin 授权、精确浏览器绑定、登录态页面交互与网络响应读取。

  Chromium 扩展新增 debugger 权限，最低 Chrome 125。新建页与借用页分别清理，取消和断连不会自动重放操作。普通 Source Job 通过业务资格钩子选择执行 Peer。

## 0.4.4

### Patch Changes

- 4aaeb6d: 将应用命名统一为 Web / WebExt，明确应用与运行 Peer 的角色；保留浏览器身份、存储、已发布扩展协议与部署兼容入口，构建和开发工具采用新的应用目录与 Runtime 导入名。

  对仍准入的 Runtime 0.4.2 单独更新 Zod 依赖至修复版，保留原发布包身份与完整性。

- ca4cfd7: 在既有 0.4 兼容线新增无 Vue/Pinia 依赖的 `@inkcre/core/sdk` 入口，提供显式连接的数据访问、字节存储、认证与协议合同；现有应用入口保留兼容，并复用相同传输和存储实现。Web/WebExt 随其内嵌 Core 更新，不要求 MF 分发迁移 Host ABI。
- a1f34f3: 修复 Job 详情的观测时间范围与成功提交后的弹窗关闭。详情明确展示信息库中的提交事实，历史诊断支持带时钟余量的默认窗口和最长 31 天的绝对范围，并说明部分生命周期覆盖。Core 导出单次查询宽度常量供界面复用。
- 16b127d: 统一观测记录的采集与查询，默认使用内置信息库，选定 Loki 时通过具备能力的 Peer 读写；Web 提供全局筛选、关联时间线与明确的后端/历史状态，Job 生命周期记录不再依赖额外 OTEL 出口开关。

## 0.4.3

### Patch Changes

- 85a3f16: 保留页面已有正文与 HTML 结构，增加 Markdown 通用解释与安全阅读，并衔接 Local Files v2 及旧网页材料。

  Web、WebExt 与 Local Files 使用正式 UI 2.7.0 阅读组件；移除已被上游修复取代的 WebExt 2.6.0 补丁，其余 2.5.0 消费者仍保留原补丁。

  MF 产物的 UI 要求取自各生产者自己的依赖声明，避免 Host 升级重写其它扩展的要求；保留单例、既有 fallback 和严格产物一致性检查。

## 0.4.2

### Patch Changes

- 854291e: 新增随手收集分发，从共享信息库读取有序原文、原始图片、真实来源与用户附注。展示不依赖原 Mac 或 Python 执行 Peer 在线。

  Core 与 Web 可解释随签名应用交付的 swift_bundled 参与身份；版本管理提示转到对应应用，不调用不支持该格式的 Registry 接口。

- 854291e: 共享 Extension 参与与状态模型保留宿主的分发标识，移除固定语言／打包格式白名单。
- 02ef335: 支持在 Web 与浏览器扩展保存、切换命名连接，并保留连接身份和上次选择；Web 备份包含完整连接列表。

## 0.4.1

### Patch Changes

- 2d260e3: 普通 Web Peer JWT 保持 24 小时签发默认值，并与数据库准入策略解耦；生成的协议合同不再把客户端默认值声明为数据库准入上限。
- 304cb5d: Core SDK 在 0.4 兼容线新增可选阅读目标接口 `Resolver.getRecallTarget`、`RecallTarget`、`RecallGroup` 和 `presentLexicalMatches`，让宿主将同封 newsletter 的多条命中汇入阅读入口，保留原始证据、顺序和独立投递副本。旧 Resolver 默认返回 null，无需改动。

  保留 SDK 0.4 的 `peerJwtContract.maximum_lifetime_seconds` 兼容字段（包含 `databaseRuntimeContract.jwt` 别名），其值仅代表历史客户端签发默认值，不代表数据库准入上限。现有 Runtime 0.4.1、Mail 0.4.0 与其他声明支持 Core 0.4 的原生分发继续兼容。

## 0.4.0

### Minor Changes

- 插件配置与业务状态在部署内共享；精确分发版本和启用意图分别保存在每个 Peer。Client Web 在同一插件入口管理各 Peer 的安装、版本和运行状态，并采用 Extension management v2。

  原生 SDK 不再提供全局插件版本与 enabled 数组。新版 MF 使用 0.4 SDK 的参与记录接口，历史 MF 需按其 SDK 范围运行或明确选择新版；不会自动改写旧版本选择。Python 与 MF 分别从自己的仓库发布，插件负责共享数据契约兼容。

### Patch Changes

- 7307dda: 按任务精简 Settings、Peer 与 Extension 界面，统一页面和浏览器标题，补齐场景化加载、刷新失败保留、保存与取消的动作反馈。修正重复检索、任务不存在及日志读取失败的可观察结果，保留失败后的恢复入口。
- 7307dda: Source 与 Peer 配置使用可视化表单，保留完整 JSON 编辑模式；Peers 页面可确认删除离线 Peer 并清理其扩展启用记录。Extension 浏览与版本选择交由 Registry，Web 接收精确版本并确认安装；Web 与 Module Federation 扩展统一升级正式 UI 2.2.0，Peer AI 凭据在 schema 中标记为密码输入。

## 0.3.0

### Minor Changes

- 47fa3f6: 支持 Job 的 best-effort 停止意图：worker 集中读取 abort_requested，传递 AbortSignal，并在执行与清理结束后关闭 Job；应用退出先等待 worker 再释放 Extension runtime。

### Patch Changes

- ec5dd1e: Block.find 传播数据库读取错误，避免 Graph 与 inspector 将读取失败误报为对象缺失。成功读取但没有匹配对象时仍返回 null。
- ec5dd1e: 迁移至正式 @inkcre/ui-web 2.0.0，统一 Vue 最低版本、Token 角色、按钮提交与加载态、JSON 草稿保存和日期确认行为；维护 Agent 从安装包读取同版本 DESIGN.md 与 Skill。

  Peer 保存现在传播数据库错误，配置保存失败时保留草稿与弹窗，阻止无效或尚在验证中的内容提交，并在持久化期间禁止重复操作。

  Host 与扩展共享 UI 运行时以继承 i18n、路由和表单上下文；Info-Base 浮层与 Mail 附件操作适应窄视口。

  移除普通业务容器的旧圆角，按正文／标题／元数据职责使用字体角色，调整 Sources、Extensions 和 Job 详情的布局以适应容器宽度。打开的 Text、HTML 文本和 Tweet 内容不再沿用摘要截断。

- ec5dd1e: 来源列表集中展示名称、类型、ID 与当前采集入口；完整配置和删除集中到详情，创建来源与定时采集表单由明确动作打开。配置使用独立草稿，读取失败、schema 不可用、保存／删除等待和失败均有对应反馈，离开前保护未保存修改。

  Source、SourceType 和来源页使用的 Job／Cron 数据库边界传播请求错误，避免把失败显示成空结果或删除成功。普通任务状态与例行保存采用中性表达，失败与超时继续强调。

  Twitter 设置向导在来源切换读取失败时保留之前的来源与时间草稿，并显示错误，避免选项与实际采集目标不一致。

  Web 注册同版本 UI Uno preset，让已有语义反馈工具类实际生效；来源创建与任务配置弹层的宽度受视口和宿主容器共同约束。

## 0.2.0

### Minor Changes

- d72d88c: Add peer-local graph-navigation retrieval and the required Resolver preview presentation contract.
