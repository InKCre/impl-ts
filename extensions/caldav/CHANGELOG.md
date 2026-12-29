# @inkcre/ext-caldav

## 0.1.15

### Patch Changes

- 25a0e0c: 扩展声明支持 Core SDK 0.5 系列。检索协议升级不影响这些扩展使用的宿主接口。
- Updated dependencies [25a0e0c]
  - @inkcre/core@0.5.0

## 0.1.14

### Patch Changes

- Updated dependencies [73a401c]
  - @inkcre/core@0.4.15

## 0.1.13

### Patch Changes

- Updated dependencies [3c00da7]
- Updated dependencies [0f3c63d]
  - @inkcre/core@0.4.14

## 0.1.12

### Patch Changes

- Updated dependencies [d0593bd]
  - @inkcre/core@0.4.13

## 0.1.11

### Patch Changes

- Updated dependencies [fa18c02]
  - @inkcre/core@0.4.12

## 0.1.10

### Patch Changes

- Updated dependencies [955bede]
  - @inkcre/core@0.4.11

## 0.1.9

### Patch Changes

- Updated dependencies [c5252b0]
- Updated dependencies [b661a7f]
  - @inkcre/core@0.4.10

## 0.1.8

### Patch Changes

- Updated dependencies [641cf6c]
  - @inkcre/core@0.4.9

## 0.1.7

### Patch Changes

- b2362da: 日历、任务和日志的词法搜索只读取本块的业务字段，保留 UID、日期、时区、状态和重复规则。默认阅读仍展示完整资源。
- Updated dependencies [b2362da]
  - @inkcre/core@0.4.8

## 0.1.6

### Patch Changes

- c9aed98: Web App 可打开内嵌附件保存在 S3 或 WebDAV 可写存储中的日历和联系人记录。
- Updated dependencies [ec7e9a5]
  - @inkcre/core@0.4.7

## 0.1.5

### Patch Changes

- c0db49e: Resolve repository-backed Extension selections, use the matching Python repository during first-party setup, and publish all existing first-party Web Extensions through their repository.

  Support both manifest and single-script Module Federation releases from a publisher repository.

  Read and update Peer installation choices through the shared Extension record. This requires the `extension-installations-v1` database contract.

- Updated dependencies [9147400]
- Updated dependencies [c0db49e]
- Updated dependencies [e3bd38c]
  - @inkcre/core@0.4.6

## 0.1.4

### Patch Changes

- Updated dependencies [6bace9c]
  - @inkcre/core@0.4.5

## 0.1.3

### Patch Changes

- 4aaeb6d: 将应用命名统一为 Web / WebExt，明确应用与运行 Peer 的角色；保留浏览器身份、存储、已发布扩展协议与部署兼容入口，构建和开发工具采用新的应用目录与 Runtime 导入名。

  对仍准入的 Runtime 0.4.2 单独更新 Zod 依赖至修复版，保留原发布包身份与完整性。

- Updated dependencies [4aaeb6d]
- Updated dependencies [ca4cfd7]
- Updated dependencies [a1f34f3]
- Updated dependencies [16b127d]
  - @inkcre/core@0.4.4

## 0.1.2

### Patch Changes

- 85a3f16: 保留页面已有正文与 HTML 结构，增加 Markdown 通用解释与安全阅读，并衔接 Local Files v2 及旧网页材料。

  Web、WebExt 与 Local Files 使用正式 UI 2.7.0 阅读组件；移除已被上游修复取代的 WebExt 2.6.0 补丁，其余 2.5.0 消费者仍保留原补丁。

  MF 产物的 UI 要求取自各生产者自己的依赖声明，避免 Host 升级重写其它扩展的要求；保留单例、既有 fallback 和严格产物一致性检查。

- b93548b: Peer 管理改用正式 Runtime 0.4.2，保留宿主声明的原生分发标识；设置页不再因 Python／Module Federation 白名单拒绝原生状态。相关 MF 分发的最低 Core SDK 同步为 0.4.2。
- Updated dependencies [85a3f16]
  - @inkcre/core@0.4.3

## 0.1.1

### Patch Changes

- Updated dependencies [854291e]
- Updated dependencies [854291e]
- Updated dependencies [02ef335]
  - @inkcre/core@0.4.2

## 0.1.0

### Minor Changes

- 682f390: 新增 CalDAV Web 分发，提供目标 Peer 连接向导，以及日历、任务、联系人和集合的内容预览与阅读；从共享语义图组合 DAV 内容，并可打开独立电话、媒体及关联任务。
