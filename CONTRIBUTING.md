# 参与贡献

遵循[组织治理](https://github.com/InKCre/.github/blob/main/GOVERNANCE.md)与[验证政策](https://github.com/InKCre/.github/blob/main/TESTING.md)。

<a id="setup"></a>

## 准备环境

在仓根运行 `pnpm install --frozen-lockfile`。开发 Web 或 WebExt 从 `pnpm dev` 或 `pnpm dev:webext` 开始，环境诊断用 `pnpm doctor`。

<a id="public-dependencies"></a>

## 公开依赖

发布使用锁定的公开制品。改用本地源码联调时核对[环境边界](docs/40-deployment/development-runtime.md#joint-development-lanes)。

<a id="verification-and-pull-requests"></a>

## 验证与评审

提交前运行 `pnpm check`。涉及浏览器或数据库的变更运行 `pnpm run ci`，验收指定 Core 源码用 `pnpm test:e2e:core <impl-py worktree>`。发行提交按受影响的独立交付记录用户可感的变化，恢复所需的候选来源与制品信息见发布运行摘要。
