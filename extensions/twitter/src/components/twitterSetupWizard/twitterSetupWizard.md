# TwitterSetupWizard

Twitter 扩展提供四步配置视图，宿主 Extensions dialog 挂载组件并处理 `close` 事件。进度来自当前 Core、OAuth、来源和调度事实，不持久化页面步骤。已走过的步骤提供返回入口，已完成时显示账户、来源与可读的每日采集时间。

用户先选择采集客户端，再配置自己的 X OAuth 应用。已有应用的凭据默认折叠；未保存的修改不能用于创建授权链接。授权在独立标签页完成，当前页只轮询不透明交易引用，显示等待或失败，并在成功后进入来源配置。凭据保存失败保留草稿，Secret 保持掩码。

当所选 Core 的 Twitter setup status 提供 `x_monkey_base_url` 时，准备页另外显示 x-monkey 服务地址和通向同一 Core `/twitter/x-monkey/account` 页的普通链接，保留部署路径前缀。Web 不在此流程中读取密钥或签发 JWT；用户在自己信任的 Core HTTPS 账户页完成连接，再返回脚本检测。连接不依赖 X OAuth，也不要求安装 Web 分发。旧 Core 未提供此字段时不猜测功能版本，也不展示连接操作。

来源选择、创建和每日调度围绕当前对象显示。保存完成后进入确认，只有明确激活 Start collecting bookmarks 才启用调度并触发首次采集。普通进度保持中性色，错误直接显示；请求等待期间禁止重复动作与组件内 Close，关闭或卸载会停止授权轮询。宿主 dialog 自身的关闭策略仍由宿主负责。

Import bookmarks from JSON 接收 twitter-web-exporter v1.4.3 在 Bookmarks 视图以 Include all metadata 导出的 JSON。浏览器解析并预览可归档书签数，获得用户确认后，通过当前 Web 连接逐批写入信息库。文件导入复用已有原生 ID 和归档内容，再补齐缺失的记录与关系。账号授权、采集来源和调度独立设置。

导入先写记录，再补关系。提交中断时，重试会重新读取中断批次，补齐剩余部分。与其他采集同时首次写入同一原生 ID 可能产生重复记录。
