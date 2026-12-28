# Kettu Web 与 VS Code 适配

[返回中文首页](../README.zh-CN.md) · [开发与发布指南](maintenance.md) · [版本记录](../.kettu-release.json)

当前上游基线以 [.kettu-release.json](../.kettu-release.json) 和 `upstream/kettu` Git 子模块为准。本仓库不维护上游 Web 源码副本，而是保持子模块干净，在构建时通过 Vite 插件实时注入 VS Code 适配点并输出到 `dist/web/`。

## 构建与注入流水线

1. **基线核对与配置复用**（[scripts/build-web.mjs](../scripts/build-web.mjs)）— 校验 `upstream/kettu` 的 `HEAD` 与 `.kettu-release.json` 中的 `commit` 一致；直接加载上游 `vite.web.config.mts`，注入 `__KETTU_VERSION__` 和 `@vscode-bridge`（指向 [web/bridge.ts](../web/bridge.ts)）别名，输出静态产物到 `dist/web/` 并生成 `dist/web/upstream.json`。
2. **构建期补丁与 Worker 内联**（[scripts/build-web.mjs](../scripts/build-web.mjs)）— 使用 `enforce: 'pre'` 的 Vite `transform` 插件，根据 [补丁清单](../scripts/patch-audit.mjs) 对 16 个模块中的 35 项补丁逐一核对路径和锚点次数。缺失、重复或未登记的补丁会让构建失败。同时将 `renderer/src/` 中的 `?worker'` 重写为 `?worker&inline'`，以同源 Blob 绕过 VS Code Webview 的跨源 Worker 限制。
3. **Webview CSP 与资源重写**（[src/view.ts](../src/view.ts)）— 扩展宿主读取 `dist/web/index.html`，向 `<html>` 写入 `data-channel`、`data-port`、`data-file-open-mode`，注入严格 CSP，移除 `manifest`/`icon`/`apple-touch-icon` 标签，并将 `./` 静态资源路径转换为 `webview.asWebviewUri(...)`。
4. **VSIX 产物校验**（[scripts/check-vsix.mjs](../scripts/check-vsix.mjs)）— 核对清单字段、`dist/web/upstream.json`、`dist/web/third-party-notices.txt`、HTML 引用的全部资源及许可证文件，并断言 `src/`、`test/`、`upstream/`、`scripts/`、`.github/` 等目录未被打包进 VSIX。

## 构建期补丁清单

以下均为 [补丁模块](../scripts/patches) 与 [scripts/build-web.mjs](../scripts/build-web.mjs) 在 `upstream/kettu/src/` 下按路径匹配的构建期补丁：

| 功能分组 | 上游目标文件 | 适配要点 |
| --- | --- | --- |
| 网页链接 | `renderer/src/features/session/open-link.ts` | `external` 替换两处浏览器跳转，保留 Kettu 的确认、站点偏好和右键菜单。宿主只接收 HTTP(S)，通过 `vscode.env.openExternal` 调用外部浏览器。调用失败或超时后提供复制链接操作，不自动重试。 |
| Worker 与媒体回退 | `renderer/src/**/*.{ts,tsx,js,jsx}`、`renderer/src/web/launch.ts` | 将 `?worker'` 替换为 `?worker&inline'`；移除 `startMediaWorker(mediaWorker)`，由于 VS Code 接管 Webview Service Worker，媒体加载走上游内置 Blob 回退 |
| 传输、设备存储与生命周期 | `renderer/src/web/main.tsx`、`renderer/src/web/lock-screen.tsx` | 将 WebSocket 拨号与 IndexedDB 设备存储替换为 `dialVSCode` / `loadDevice` / `saveDevice` / `localAddress`；设备名加 `VS Code · ` 前缀；禁用 `pluginShell`、`history.replaceState` 与 `installStaleChunkReload`；将 `location.reload`/`location.replace` 改为 `reloadView`/`resetDevice`；上报 `pairing` / `locked` 视图状态 |
| 运行时注册与连接诊断 | `renderer/src/web/launch.ts` | 订阅 `link.onState` 上报连接状态至扩展宿主；在 `markWebAppMounted()` 后动态导入事件、Host RPC 与 `projects`/`sessions`/`view`/`worktree-choice` Store，通过 `registerAppRuntime` 暴露工作区查询、会话跳转与项目添加能力 |
| 编辑器引用插入与撤销兼容 | `renderer/src/features/session/composer/editor.tsx`、`renderer/src/features/session/composer/use-prompt-box.ts` | 插入引用时附加 `isolateHistory.of('full')` 独立撤销边界；配合 `markKeyUndo` / `isDuplicateNativeUndo` 阻止 VS Code Webview 触发重复原生撤销；通过 `registerComposer` 跟踪各视图输入框焦点、就绪状态与草稿内容 |
| 文件链接、目录与原生 Diff | `renderer/src/features/session/composer/prompt-chips.tsx`、`renderer/src/features/files/file-link.tsx`、`renderer/src/stores/files.ts`、`renderer/src/web/main.tsx` | 为草稿芯片和文件链接补传 `fromDraft` 与 `endLine`，通过 `chip.to` 提取该引用紧随的代码块；在 `openFile`、`revealFolder`、`openDiff` 以及 `overrides.shell`（`locateItem`/`showItem`/`openFile`）前置宿主拦截，未处理时通过 `__kettuInternal: true` 回退至 Kettu 原生逻辑 |

## 链接、引用与工作区行为规则

- **代码与文件引用**：`kettu.reference`（`Alt+J` / `Option+J`）在命令触发时捕获本地文件的选区行号、起止列与文本快照（用于点击草稿 Chip 精确跳回与重定位），也可读取资源管理器多选。等待输入框就绪最多 8 秒。等待期间目标视图关闭、重载或切换会话时取消插入。宿主发送前与 Webview 插入前均会核对目标会话和项目。项目内不含空格及中文标点的路径格式化为精简的 `@relPath:start-end`（不展开代码块），其余使用反引号路径；自动跳过二进制文件与超过 1 MB 的文件。插入经由上游 `insert-at-caret` 事件完成，支持单步撤销且不自动发送。
- **文件跳转与原生 Diff**：默认 `kettu.fileOpenMode = "auto"`，仅工作区内路径交给 VS Code。设为 `vscode` 时工作区外文件需确认，设为 `kettu` 时完全交回上游。草稿芯片点击时读取对应的围栏代码块。[选区索引](../src/selectionHistory.ts) 在工作区保存最近 100 条路径、行号与正文的组合摘要、起始列和末尾换行标记，不保存源码和路径明文。优先核对原始字符范围，移动后仅接受唯一文本匹配，失败时回退到 Kettu；Diff 复用上游 `git.fileDiff` 并通过只读虚拟文档 `kettu-diff:` 打开（最多缓存 60 份，二进制或超大 Diff 回退到 Kettu 预览）；所有本机路径均经 `fs.realpath` 与边界校验，工作区外路径弹确认框，无法定位时回退 Kettu 预览。
- **工作区与 Git Worktree 匹配**：项目和会话加载完成后上报快照，按“已有 Worktree 会话 → 关联主项目已存在的 Worktree（新建会话并预选）→ 项目根精确/最近祖先匹配 → 未匹配时按 `kettu.addWorkspaceMode` 处理第一个本机目录”顺序处理；多个候选项目由用户选择，双视图共享同一端口下的选择。用户手动导航或当前草稿非空时不强制切换。
- **共享配对与诊断**：按端口使用键 `kettu.device.v1.127.0.0.1:<port>` 在 SecretStorage 中串行读写设备凭据，私钥导入为不可导出密钥并清零临时缓冲；首次探测完成前显示“连接中”。探测后结合端口、Socket 错误、凭据健康度与 HostLink 状态更新诊断，普通断线保留配对。

## 独立适配模块与测试覆盖

### Web 适配层

- [web/links.ts](../web/links.ts) 在文档冒泡阶段拦截网页链接，防止 VS Code 再次处理 Kettu 已接管的点击。普通锚点交给上游 `openSessionLink`，确认后通过 `host.openExternal` 交给宿主。升级时需核对 Kettu 的打开入口和 VS Code 的点击监听顺序。
- [web/bridge.ts](../web/bridge.ts)：导出设备身份请求、活跃输入框与视图状态上报、工作区快照与动作执行、文件/目录/Diff 宿主拦截，以及 Webview 重复 `Ctrl+Z`/`Ctrl+Y` 拦截等适配接口。
- [web/transport.ts](../web/transport.ts)：通过 `dialVSCode` 传输二进制帧。收到宿主确认后，待确认字节数降至各自阈值的 `drained(lowWater)` 请求恢复执行。默认阈值为 0，连接关闭时结束全部等待。

### 扩展宿主（`src/`）

- [src/index.ts](../src/index.ts) 负责注册命令、组合模块并协调视图焦点。[src/view.ts](../src/view.ts) 负责页面生成、重载和销毁。[src/settings.ts](../src/settings.ts) 读取扩展配置和工作区路径。
- [shared/protocol.ts](../shared/protocol.ts) 使用 Valibot 定义双向消息格式，并从中推导 TypeScript 类型。[src/router.ts](../src/router.ts) 将已校验的消息分派给宿主处理器。[shared/rpc.ts](../shared/rpc.ts) 按页面通道、请求 ID 和响应类型关联请求。重载或销毁会拒绝待处理请求并清除定时器。二进制传输帧继续由独立的传输桥接处理。
- [src/connection.ts](../src/connection.ts) 合并同一端口配置下并发的探测请求，并在断开时每 6 秒重新发现自动端口。端口不变时由 HostLink 重试，已有草稿、锁定、凭据不可用、明确停止或使用手动端口时暂停探测。[src/statusBar.ts](../src/statusBar.ts) 展示最近使用视图的诊断和恢复操作。[src/i18n.ts](../src/i18n.ts) 提供中英文提示。
- [src/referenceCommand.ts](../src/referenceCommand.ts) 捕获选区并处理资源管理器多选。[src/insertTarget.ts](../src/insertTarget.ts) 等待并核对目标视图。[src/editor.ts](../src/editor.ts) 处理本地文件、目录和 Diff 导航。[src/workspaceController.ts](../src/workspaceController.ts) 负责匹配后的会话跳转和项目添加。
- **传输、配对与诊断**：[src/transport.ts](../src/transport.ts)（复用上游 `streamTransport` 建立 `127.0.0.1` TCP 帧桥接，单视图最多 12 条并发连接）、[src/pairing.ts](../src/pairing.ts)（SecretStorage 串行配对状态机）、[src/diagnostics.ts](../src/diagnostics.ts)（桌面端 `settings.json` 端口探测与诊断状态解析）。
- **编辑器、路径、Diff 与工作区**：[src/references.ts](../src/references.ts)（选区行号换算、引用格式化、二进制判断与文本重定位）、[src/paths.ts](../src/paths.ts)（跨平台路径规范化、`realpath` 边界校验与 Git Worktree 探测）、[src/diff.ts](../src/diff.ts)（`kettu-diff:` 虚拟文档提供器）、[src/workspace.ts](../src/workspace.ts)（多根工作区与 Worktree 匹配逻辑）。

### 回归测试（`test/` 与 `scripts/`）

- [test/extension.test.ts](../test/extension.test.ts) 覆盖首次连接和命令触发时的选区捕获。[test/insertTarget.test.ts](../test/insertTarget.test.ts) 覆盖输入框等待、视图切换和取消。[test/protocol.test.ts](../test/protocol.test.ts) 验证消息校验、请求超时及清理。[test/bridge.test.ts](../test/bridge.test.ts) 验证 Webview 对延迟插入请求的处理。
- [自动发现](../test/connection.test.ts)、[编辑器与选区索引](../test/editor.test.ts)、[工作区交互](../test/workspaceController.test.ts)、[补丁完整性](../scripts/patch-audit.test.mjs) 和 [上游切换与回滚](../scripts/upstream.test.mjs) 分别覆盖连接恢复、原生打开策略、添加项目、补丁计数和失败恢复。
- **单元测试**：[test/index.test.ts](../test/index.test.ts)（传输桥接）、[test/pairing.test.ts](../test/pairing.test.ts)（配对并发与隔离）、[test/diagnostics.test.ts](../test/diagnostics.test.ts)（端口探测与诊断）、[test/paths.test.ts](../test/paths.test.ts)（路径安全与 Worktree）、[test/references.test.ts](../test/references.test.ts)（引用格式与重定位）、[test/workspace.test.ts](../test/workspace.test.ts)（工作区匹配）、[scripts/release.test.mjs](../scripts/release.test.mjs)（发版校验与 Release Notes）。
- **桌面端端到端烟测**：[scripts/desktop.smoke.ts](../scripts/desktop.smoke.ts)、[scripts/webview.smoke.cjs](../scripts/webview.smoke.cjs)、[scripts/smoke.config.mjs](../scripts/smoke.config.mjs)。

## 升级必查不变量

- **构建期精确锚点**：[scripts/build-web.mjs](../scripts/build-web.mjs) 与补丁清单依赖上游源码片段。若报 `Kettu patch` 或 `Missing Kettu patches`，需对照上游变更调整脚本，切勿直接修改 `upstream/kettu`。
- **上游内部模块路径**：[web/bridge.ts](../web/bridge.ts) 直接导入 `upstream/kettu/src/shared/remote/noise`（`importKeyPair`）与 `transport` 类型，[src/transport.ts](../src/transport.ts) 导入 `upstream/kettu/src/remote-host/stream-transport`（`streamTransport`）；升级时需确认路径与加密帧接口兼容。
- **Webview 沙箱与 CSP 约束**：必须继续移除 `startMediaWorker(mediaWorker)`、保留 `?worker&inline` 重写，并在 `main.tsx` 中保持 `pluginShell = Promise.resolve(false)` 且屏蔽 `location.reload` / `history.replaceState`。
- **单步撤销与草稿芯片字段**：`composer/editor.tsx` 需保留 `isolateHistory.of('full')` 与重复原生撤销拦截，`prompt-chips.tsx` 与 `web/bridge.ts` 对 `fromDraft` / `endLine` 及 `__kettuInternal` 的约定需两侧一致。完整升级流程见 [开发与发布指南 — 升级 Kettu Web](maintenance.md#升级-kettu-web)。
