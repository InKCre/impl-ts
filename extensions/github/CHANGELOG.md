# @inkcre/ext-github

## 0.1.17

### Patch Changes

- 25a0e0c: 扩展声明支持 Core SDK 0.5 系列。检索协议升级不影响这些扩展使用的宿主接口。
- Updated dependencies [25a0e0c]
  - @inkcre/core@0.5.0

## 0.1.16

### Patch Changes

- Updated dependencies [73a401c]
  - @inkcre/core@0.4.15

## 0.1.15

### Patch Changes

- Updated dependencies [3c00da7]
- Updated dependencies [0f3c63d]
  - @inkcre/core@0.4.14

## 0.1.14

### Patch Changes

- Updated dependencies [d0593bd]
  - @inkcre/core@0.4.13

## 0.1.13

### Patch Changes

- Updated dependencies [fa18c02]
  - @inkcre/core@0.4.12

## 0.1.12

### Patch Changes

- Updated dependencies [955bede]
  - @inkcre/core@0.4.11

## 0.1.11

### Patch Changes

- c5252b0: GitHub 账号和列表可同时读取最多三批关联条目，保持展示顺序，减少收藏较多时的等待。
- Updated dependencies [c5252b0]
- Updated dependencies [b661a7f]
  - @inkcre/core@0.4.10

## 0.1.10

### Patch Changes

- 24b223e: GitHub 账号、列表和仓库页按批次读取关联内容，避免打开大量星标时耗尽数据库连接池。

## 0.1.9

### Patch Changes

- Updated dependencies [641cf6c]
  - @inkcre/core@0.4.9

## 0.1.8

### Patch Changes

- Updated dependencies [b2362da]
  - @inkcre/core@0.4.8

## 0.1.7

### Patch Changes

- Updated dependencies [ec7e9a5]
  - @inkcre/core@0.4.7

## 0.1.6

### Patch Changes

- c0db49e: Resolve repository-backed Extension selections, use the matching Python repository during first-party setup, and publish all existing first-party Web Extensions through their repository.

  Support both manifest and single-script Module Federation releases from a publisher repository.

  Read and update Peer installation choices through the shared Extension record. This requires the `extension-installations-v1` database contract.

- Updated dependencies [9147400]
- Updated dependencies [c0db49e]
- Updated dependencies [e3bd38c]
  - @inkcre/core@0.4.6

## 0.1.5

### Patch Changes

- Updated dependencies [6bace9c]
  - @inkcre/core@0.4.5

## 0.1.4

### Patch Changes

- 4aaeb6d: 将应用命名统一为 Web / WebExt，明确应用与运行 Peer 的角色；保留浏览器身份、存储、已发布扩展协议与部署兼容入口，构建和开发工具采用新的应用目录与 Runtime 导入名。

  对仍准入的 Runtime 0.4.2 单独更新 Zod 依赖至修复版，保留原发布包身份与完整性。

- Updated dependencies [4aaeb6d]
- Updated dependencies [ca4cfd7]
- Updated dependencies [a1f34f3]
- Updated dependencies [16b127d]
  - @inkcre/core@0.4.4

## 0.1.3

### Patch Changes

- 85a3f16: 保留页面已有正文与 HTML 结构，增加 Markdown 通用解释与安全阅读，并衔接 Local Files v2 及旧网页材料。

  Web、WebExt 与 Local Files 使用正式 UI 2.7.0 阅读组件；移除已被上游修复取代的 WebExt 2.6.0 补丁，其余 2.5.0 消费者仍保留原补丁。

  MF 产物的 UI 要求取自各生产者自己的依赖声明，避免 Host 升级重写其它扩展的要求；保留单例、既有 fallback 和严格产物一致性检查。

- Updated dependencies [85a3f16]
  - @inkcre/core@0.4.3

## 0.1.2

### Patch Changes

- Updated dependencies [854291e]
- Updated dependencies [854291e]
- Updated dependencies [02ef335]
  - @inkcre/core@0.4.2

## 0.1.1

### Patch Changes

- e74195b: Web 宿主与第一方 Module Federation 扩展统一采用正式 @inkcre/ui-web 2.3.0，共享同一 UI 单例。图片查看支持连续缩放、拖动平移、双指捏合与键盘操作，100% 仅作为快捷比例；保留按需媒体读取、关闭与焦点恢复。

## 0.1.0

### Minor Changes

- 26b535d: 增加独立 GitHub MF 分发，为已采集的账号、仓库和列表提供预览、内容渲染及持久关系导航。
