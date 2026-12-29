# Kettu Web 适配与构建补丁

[中文首页](../README.zh-CN.md) · [架构设计](architecture.md) · **Web 适配与补丁** · [开发与发布](maintenance.md) · [上游升级](upstream.md)

当前上游基线以 [.kettu-release.json](../.kettu-release.json) 和 `upstream/kettu` Git 子模块为准。本仓库不维护上游 Web 源码副本，而是保持子模块干净，在构建期通过 Vite 插件按审计清单注入 VS Code 适配点并输出到 `dist/web/`。系统分层与双端行为规则见 [架构设计](architecture.md)，版本升级与回滚流程见 [上游升级](upstream.md)。

## 构建注入与校验流水线

1. **基线核对与配置复用**（[scripts/build-web.mjs](../scripts/build-web.mjs)）— 校验 `upstream/kettu` 的 `HEAD` 与 `.kettu-release.json` 中的 `commit` 一致；直接加载上游 `vite.web.config.mts`，注入 `__KETTU_VERSION__` 与 `@vscode-bridge`（指向 [web/bridge.ts](../web/bridge.ts)）别名，输出静态产物到 `dist/web/` 并生成 `dist/web/upstream.json`。
2. **构建期补丁审计与 Worker 内联**（[scripts/build-web.mjs](../scripts/build-web.mjs)、[scripts/patch-audit.mjs](../scripts/patch-audit.mjs)）— 通过 `enforce: 'pre'` 的 Vite `transform` 插件按路径和锚点应用补丁，并在 `buildEnd` 核对 [scripts/patch-audit.mjs](../scripts/patch-audit.mjs) 中登记的全部条目；缺失、重复或未登记补丁均会导致构建失败。同时将 `renderer/src/` 下的 `?worker'` 重写为 `?worker&inline'`，以同源 Blob 绕过 VS Code Webview 的跨源 Worker 限制。
3. **Webview CSP 与资源重写**（[src/view.ts](../src/view.ts)）— 扩展宿主读取 `dist/web/index.html`，向 `<html>` 写入 `data-channel`、`data-port`、`data-file-open-mode`，注入严格 CSP，移除 `manifest`/`icon`/`apple-touch-icon` 标签，并将 `./` 静态资源路径转换为 `webview.asWebviewUri(...)`。
4. **VSIX 产物边界校验**（[scripts/check-vsix.mjs](../scripts/check-vsix.mjs)）— 核对 `package.json` 清单、`dist/web/upstream.json`、`dist/web/third-party-notices.txt`、HTML 引用的全部静态资源、演示 GIF 与许可证文件，并断言 `src/`、`shared/`、`web/`、`test/`、`upstream/`、`scripts/`、`.github/` 等目录未被打包进 VSIX。

## 构建期补丁清单

精确的目标文件路径、补丁名与期望命中次数以 [scripts/patch-audit.mjs](../scripts/patch-audit.mjs) 为唯一真源；以下按功能分组说明各补丁模块在 `upstream/kettu/src/renderer/src/` 下的适配意图：

| 功能分组 | 维护模块 | 上游目标范围 | 适配要点 |
| --- | --- | --- | --- |
| Worker 内联 | [scripts/build-web.mjs](../scripts/build-web.mjs) | `renderer/src/**/*.{ts,tsx,js,jsx}` | 将 `?worker'` 重写为 `?worker&inline'`，满足 Webview 同源 Worker 要求（涉及模块列表见 `patch-audit.mjs`） |
| 网页外链 | [scripts/patches/patchWeb.mjs](../scripts/patches/patchWeb.mjs) | `features/session/open-link.ts` | 安装冒泡阶段链接拦截并替换 `window.open` 为宿主外部浏览器跳转；保留 Kettu 确认弹窗与站点偏好，失败或超时提供复制链接 |
| 传输、设备存储与生命周期 | [scripts/patches/patchWeb.mjs](../scripts/patches/patchWeb.mjs) | `web/main.tsx`、`web/lock-screen.tsx` | 用 `dialVSCode`、`loadDevice`、`saveDevice`、`localAddress` 替换 WebSocket 拨号与 IndexedDB 存储；设备名加 `VS Code · ` 前缀；禁用 `pluginShell`、`history.replaceState` 与 `installStaleChunkReload`；将 `location.reload`/`location.replace` 改为 `reloadView`/`resetDevice`；上报 `pairing`/`locked` 状态 |
| 媒体回退、连接状态与运行时注册 | [scripts/patches/patchWeb.mjs](../scripts/patches/patchWeb.mjs) | `web/launch.ts` | 移除 `startMediaWorker(mediaWorker)`（改走上游内置 Blob 回退）；订阅 `link.onState` 上报连接诊断；在 `markWebAppMounted()` 后动态加载事件、Host RPC 与相关 Store，通过 `registerAppRuntime` 暴露工作区查询、会话跳转与项目添加能力 |
| 编辑器引用与撤销兼容 | [scripts/patches/patchComposer.mjs](../scripts/patches/patchComposer.mjs) | `features/session/composer/editor.tsx`、`use-prompt-box.ts` | 引用插入附加 `isolateHistory.of('full')`；配合 `markKeyUndo`/`isDuplicateNativeUndo` 抑制 VS Code Webview 重复原生撤销；通过 `registerComposer` 跟踪各视图输入框焦点、就绪状态与草稿 |
| 项目外文件引用 | [scripts/patches/patchComposer.mjs](../scripts/patches/patchComposer.mjs) | `features/session/composer/editor-chips.tsx`、`prompt-chips.tsx` | `externalFiles` 将带反引号的绝对路径引用显示为文件芯片，保留草稿原文。`externalHover` 使用上游外部文件提示，避免悬停时请求读取 Agent 会话文件。 |
| 文件链接、目录与原生 Diff | [scripts/patches/patchComposer.mjs](../scripts/patches/patchComposer.mjs)、[scripts/patches/patchFiles.mjs](../scripts/patches/patchFiles.mjs)、[scripts/patches/patchWeb.mjs](../scripts/patches/patchWeb.mjs) | `features/session/composer/prompt-chips.tsx`、`features/files/file-link.tsx`、`stores/files.ts`、`web/main.tsx` | 为草稿芯片和文件链接补传 `fromDraft`、`endLine` 及芯片后紧随代码块；在 `openFile`/`revealFolder`/`openDiff` 与 `overrides.shell`（`locateItem`/`showItem`/`openFile`）前置宿主拦截，未处理时以 `__kettuInternal: true` 回退上游 |

## 上游内部模块直接依赖

除构建期补丁外，以下主仓模块直接导入 `upstream/kettu` 内部代码（升级时须重点核对路径与签名）：

- [web/device.ts](../web/device.ts) → `upstream/kettu/src/shared/remote/noise`（`importKeyPair`）
- [web/referenceChips.ts](../web/referenceChips.ts) → `upstream/kettu/src/shared/composer-mentions`（`mentionBasename`、`disambiguateMentionChipLabels`）
- [web/transport.ts](../web/transport.ts) → `upstream/kettu/src/shared/remote/transport`（`Transport` 类型）
- [src/transport.ts](../src/transport.ts) → `upstream/kettu/src/remote-host/stream-transport`（`streamTransport`）

## 升级必查不变量

- **构建期精确锚点**：补丁审计报错（`Kettu patch` / `Missing Kettu patches` / `Unexpected or repeated Kettu patch`）时，必须对照上游源码变更更新补丁模块与 `scripts/patch-audit.mjs`，切勿直接修改 `upstream/kettu` 或单纯放宽命中次数。
- **Webview 沙箱与 CSP 约束**：继续移除 `startMediaWorker(mediaWorker)`、保留 `?worker&inline` 重写，并在 `web/main.tsx` 中保持 `pluginShell = Promise.resolve(false)` 且屏蔽 `location.reload`、`location.replace`、`history.replaceState` 与 `installStaleChunkReload`。
- **单步撤销与文件拦截约定**：`composer/editor.tsx` 须保持 `isolateHistory.of('full')` 与重复原生撤销拦截；`prompt-chips.tsx`、`file-link.tsx`、`stores/files.ts` 与 `web/editor.ts` 之间对 `fromDraft`、`endLine`、`draftSnippet` 和 `__kettuInternal` 的字段约定须两侧一致。
- **网页外链拦截顺序**：升级时核对上游 `open-link.ts` 的打开入口，以及 [web/links.ts](../web/links.ts) 在文档冒泡阶段拦截与 VS Code 窗口点击监听的先后顺序，避免一次点击打开两个标签页。
- **核心验证覆盖**：构建与补丁完整性由 `scripts/patch-audit.test.mjs`、`scripts/upstream.test.mjs`、`test/` 单元测试及 `pnpm test:integration` 桌面烟测保障，完整升级步骤见 [上游升级](upstream.md)。
