# Bilibili Extension

## 0.5.3

### Patch Changes

- 25a0e0c: 扩展声明支持 Core SDK 0.5 系列。检索协议升级不影响这些扩展使用的宿主接口。
- Updated dependencies [25a0e0c]
  - @inkcre/core@0.5.0

## 0.5.2

### Patch Changes

- Updated dependencies [73a401c]
  - @inkcre/core@0.4.15

## 0.5.1

### Patch Changes

- Updated dependencies [3c00da7]
- Updated dependencies [0f3c63d]
  - @inkcre/core@0.4.14

## 0.5.0

### Minor Changes

- d0593bd: 在后台静音标签页读取 B 站收藏夹，并可选保存已登录账号能读取的字幕。

### Patch Changes

- Updated dependencies [d0593bd]
  - @inkcre/core@0.4.13

## 0.4.4

### Patch Changes

- fa18c02: 将原件块的文件元数据写入 content，继续支持历史存储指针。WebExt 保存 PDF 和 B 站封面时记录文件类型、大小和来源。
- Updated dependencies [fa18c02]
  - @inkcre/core@0.4.12

## 0.4.3

### Patch Changes

- Updated dependencies [955bede]
  - @inkcre/core@0.4.11

## 0.4.2

### Patch Changes

- b661a7f: WebExt 直接维护网页采集、正文提取和历史材料读取。PDF 与 B 站封面使用 Core SDK 提供的按连接选择可写存储和存储池成员的能力，旧材料沿用原存储地址。
- Updated dependencies [c5252b0]
- Updated dependencies [b661a7f]
  - @inkcre/core@0.4.10

## 0.4.1

### Patch Changes

- Updated dependencies [641cf6c]
  - @inkcre/core@0.4.9
  - @inkcre/web-collection@0.2.1

## 0.4.0

### Minor Changes

- b2362da: 新采集的 B 站收藏直接连接收藏夹与视频，各夹独立保存可用性、收藏时间和分页位置。已有条目保留原有引用，收藏夹与视频可以双向浏览新旧记录。旧版 Web 扩展无法列出新关系，请先更新用于浏览和采集的 Web 扩展。

### Patch Changes

- Updated dependencies [b2362da]
- Updated dependencies [b2362da]
  - @inkcre/core@0.4.8
  - @inkcre/web-collection@0.2.0

## 0.3.0

### Minor Changes

- f79c0a1: 可以从收藏视频详情将封面保存到当前 Web Peer 支持的可写存储或存储池，并独立打开已保存的图片。

## 0.2.2

### Patch Changes

- Updated dependencies [ec7e9a5]
  - @inkcre/core@0.4.7

## 0.2.1

### Patch Changes

- c0db49e: Resolve repository-backed Extension selections, use the matching Python repository during first-party setup, and publish all existing first-party Web Extensions through their repository.

  Support both manifest and single-script Module Federation releases from a publisher repository.

  Read and update Peer installation choices through the shared Extension record. This requires the `extension-installations-v1` database contract.

- Updated dependencies [9147400]
- Updated dependencies [c0db49e]
- Updated dependencies [e3bd38c]
  - @inkcre/core@0.4.6

## 0.2.0

### Minor Changes

- 6bace9c: 新增 B 站收藏夹插件，通过所选浏览器采集自己的公开和私密收藏夹，保存原生身份、文字资料和成员关系，并提供独立读取视图。支持有界分批与进度复核，不保存视频二进制。

### Patch Changes

- Updated dependencies [6bace9c]
  - @inkcre/core@0.4.5

## 0.1.0

- 新增自己的公开及私密收藏夹采集、原生身份与成员关系存储，以及独立读取视图。
- 通过所选浏览器的登录态执行普通 collection Job，支持有界分页和经边界复核的继续采集。
- 保存文字与元数据，不保存视频二进制。
