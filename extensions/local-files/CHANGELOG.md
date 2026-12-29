# @inkcre/ext-local-files

## 0.2.13

### Patch Changes

- 25a0e0c: 扩展声明支持 Core SDK 0.5 系列。检索协议升级不影响这些扩展使用的宿主接口。
- Updated dependencies [25a0e0c]
  - @inkcre/core@0.5.0

## 0.2.12

### Patch Changes

- Updated dependencies [73a401c]
  - @inkcre/core@0.4.15

## 0.2.11

### Patch Changes

- Updated dependencies [3c00da7]
- Updated dependencies [0f3c63d]
  - @inkcre/core@0.4.14

## 0.2.10

### Patch Changes

- Updated dependencies [d0593bd]
  - @inkcre/core@0.4.13

## 0.2.9

### Patch Changes

- Updated dependencies [fa18c02]
  - @inkcre/core@0.4.12

## 0.2.8

### Patch Changes

- Updated dependencies [955bede]
  - @inkcre/core@0.4.11

## 0.2.7

### Patch Changes

- Updated dependencies [c5252b0]
- Updated dependencies [b661a7f]
  - @inkcre/core@0.4.10

## 0.2.6

### Patch Changes

- Updated dependencies [641cf6c]
  - @inkcre/core@0.4.9

## 0.2.5

### Patch Changes

- b2362da: 本地文件 v1 和 v2 的词法投影只包含文件路径与原件状态，避免重复索引相邻正文。普通阅读仍显示最后一次成功提取的内容。
- Updated dependencies [b2362da]
  - @inkcre/core@0.4.8

## 0.2.4

### Patch Changes

- Updated dependencies [ec7e9a5]
  - @inkcre/core@0.4.7

## 0.2.3

### Patch Changes

- c0db49e: Resolve repository-backed Extension selections, use the matching Python repository during first-party setup, and publish all existing first-party Web Extensions through their repository.

  Support both manifest and single-script Module Federation releases from a publisher repository.

  Read and update Peer installation choices through the shared Extension record. This requires the `extension-installations-v1` database contract.

- Updated dependencies [9147400]
- Updated dependencies [c0db49e]
- Updated dependencies [e3bd38c]
  - @inkcre/core@0.4.6

## 0.2.2

### Patch Changes

- Updated dependencies [6bace9c]
  - @inkcre/core@0.4.5

## 0.2.1

### Patch Changes

- 4aaeb6d: 将应用命名统一为 Web / WebExt，明确应用与运行 Peer 的角色；保留浏览器身份、存储、已发布扩展协议与部署兼容入口，构建和开发工具采用新的应用目录与 Runtime 导入名。

  对仍准入的 Runtime 0.4.2 单独更新 Zod 依赖至修复版，保留原发布包身份与完整性。

- Updated dependencies [4aaeb6d]
- Updated dependencies [ca4cfd7]
- Updated dependencies [a1f34f3]
- Updated dependencies [16b127d]
  - @inkcre/core@0.4.4

## 0.2.0

### Minor Changes

- 85a3f16: 保留页面已有正文与 HTML 结构，增加 Markdown 通用解释与安全阅读，并衔接 Local Files v2 及旧网页材料。

  Web、WebExt 与 Local Files 使用正式 UI 2.7.0 阅读组件；移除已被上游修复取代的 WebExt 2.6.0 补丁，其余 2.5.0 消费者仍保留原补丁。

  MF 产物的 UI 要求取自各生产者自己的依赖声明，避免 Host 升级重写其它扩展的要求；保留单例、既有 fallback 和严格产物一致性检查。

### Patch Changes

- Updated dependencies [85a3f16]
  - @inkcre/core@0.4.3

## 0.1.1

### Patch Changes

- 854291e: 读取本地文件资料及已提取正文，展示原件失效与提取范围。
- Updated dependencies [854291e]
- Updated dependencies [854291e]
- Updated dependencies [02ef335]
  - @inkcre/core@0.4.2
