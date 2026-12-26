# Kettu for VS Code 开发路线图

[中文说明](../README.zh-CN.md) · [维护与发布](maintenance.md) · [Kettu v0.1.108](../.kettu-release.json)

本路线图记录各阶段能力、验收标准与验证进度。勾选任务前应完成对应单元测试或桌面端回归验收。

| 阶段 | 用户能完成的操作 | 进度 |
| --- | --- | --- |
| 1．本机聊天 | 一次配对，在侧边栏和编辑器继续已有会话 | 已验证核心流程 |
| 2．编辑器集成 | 引用选区、文件和目录树中的文件，从对话跳回源码与原生 Diff | 已实现并完成自动化验收 |
| 3．工作区感知 | 打开项目或 Worktree 后找到对应会话，支持手动添加项目 | 已实现并完成单元测试与基础 E2E 验收 |
| 4．稳定性与发布 | 处理断线、诊断状态和版本变化，可靠构建、验证并分发 VSIX | 进行中（4.1 状态诊断已完成） |
| 5．扩展能力 | 远程主机、Artifacts、终端和工作流等进阶场景 | 待评估 |

## 1．当前基线

- [x] 直接构建 Kettu 原版 Web 前端，保留 React 界面、状态管理、配对和 HostLink。上游子模块保持干净。
- [x] 自动读取本机直连端口，支持手动设置 `kettu.port`。扩展宿主只连接 `127.0.0.1`，Webview 通过消息桥传递加密帧。
- [x] 侧边栏和编辑器按本机端口共享 SecretStorage 中的设备身份，分别建立连接。任一视图完成配对，另一视图自动接入。
- [x] 两个视图重载后恢复配对，执行 `Kettu: Forget Pairing` 后同时退出。本地忘记配对与桌面端撤销设备授权是两个操作。
- [x] 在 Windows 的真实 VS Code 中，使用隔离的 Kettu 主机和测试 Agent 验证打开已有会话、发送消息和流式回复。

**仍需实机验证**。在日常使用的 Kettu Desktop 上，选择一个测试项目和真实 Agent，确认工具审批、取消生成、桌面端与插件同步。现有自动化使用脚本化回复，尚未覆盖真实模型、所有桌面设置及其他操作系统。

## 2．编辑器集成

### 2.1 把选区插入正确的草稿

- [x] 注册命令 `Kettu: Reference File or Selection`（`kettu.reference`）、编辑器/资源管理器右键入口与默认快捷键 `Ctrl+Alt+L`（macOS `Cmd+Alt+L`，仅 `editorTextFocus` 启用）。
- [x] 扩展宿主捕获实时编辑器缓冲区（含未保存修改、中文、空格路径、CRLF 与跨行选区），选区结束在下一行行首时不多算一行；项目内无空格路径生成原生 `@relPath:start-end` 头部，含空格或项目外使用反引号路径，并附带语言标识代码块。
- [x] 在 [src/index.ts](../src/index.ts) 跟踪最近交互的 Kettu 视图与输入框就绪状态；无可用目标时自动打开侧边栏并等待就绪，等待期间目标切换或关闭时中止并提示。
- [x] 在 [web/bridge.ts](../web/bridge.ts) 接入上游 `insert-at-caret`，配合独立撤销边界与 VS Code Webview 重复 `Ctrl+Z` 拦截，保留原有草稿、光标位置和单步撤销，兼容无 `sessionId` 的新建会话草稿，不自动发送。
- [x] 已在 Windows 真实 VS Code 的双配对顺序桌面回归（[desktop.smoke.ts](../scripts/desktop.smoke.ts) / [webview.smoke.cjs](../scripts/webview.smoke.cjs)）中验证双视图草稿隔离、未保存修改插入、单步撤销与交换焦点路由。

### 2.2 文件引用与跳转

- [x] 无选区时支持引用当前文件，资源管理器支持单选/多选文件及目录。按选择顺序去重，跳过二进制文件与超过 1 MB 的大文件并给出跳过原因，避免静默插入大量内容。
- [x] 点击草稿中的代码引用芯片时，在扩展宿主核对原文内容（支持未保存缓冲区与行位移唯一重定位），在 VS Code 中打开对应文件并选中原文；文件变动后无法唯一定位或存在歧义时自动回退到 Kettu 预览。
- [x] 支持对话中的文件链接、文件夹定位和原生 Diff（复用 Kettu `git.fileDiff` 与只读虚拟文档 `kettu-diff:`，二进制或超大 Diff 回退到 Kettu 预览），提供 `kettu.fileOpenMode`（默认 `vscode`，可切回 `kettu`）。工作区外路径弹确认框，无法确认归属本机的路径回退到 Kettu 预览。
- [x] 已在扩展宿主通过 `fs.realpath` 与路径边界校验覆盖 Windows 盘符大小写、路径分隔符、符号链接越界、路径遍历、删除/重命名，并补充单元测试（[paths.test.ts](../test/paths.test.ts)、[references.test.ts](../test/references.test.ts)）与点击草稿芯片跳回 E2E 验证。

## 3．工作区与 Worktree

- [x] 读取 `projects.list` 与 `sessions.list`，按规范化路径与目录边界匹配已打开目录（根目录精确匹配优先、嵌套子目录选最近有效项目，避免 `app-old` 误匹配 `app`）。
- [x] 支持未匹配时询问调用 `projects.add`（取消不创建、双视图同时打开仅询问一次、本窗口内取消后不重复打扰），并新增手动入口 `Kettu: Add Workspace to Kettu`（`kettu.addWorkspace`）。
- [x] 结合会话 `worktree` 元数据与磁盘 `.git` 指针匹配 Git Worktree：已有 Worktree 会话优先恢复，新 Worktree 直接切到主项目的新建会话并预选该 Worktree，不串到主仓库或其他分支。
- [x] 支持多根工作区按顺序匹配、工作区文件夹增删监听与配置开关 `kettu.autoOpenWorkspace`（默认 `true`）；用户手动选定会话或已有未发送草稿时绝不强制跳转、不覆盖草稿。已通过单元测试（[workspace.test.ts](../test/workspace.test.ts)）与桌面端自动定位 E2E 回归验证。

## 4．稳定性、升级与发布

### 4.1 可与编辑器集成并行

- [x] 区分桌面端未启动、直连关闭、端口不可达、配对失效、凭据存储不可用和版本不兼容（[diagnostics.ts](../src/diagnostics.ts)）。新增底部状态栏项与 `Kettu: Connection Status` 诊断操作菜单，双视图故障通知去重，普通断线不清除配对。
- [ ] 验证生成中断网、桌面端重启和连续重载。恢复后不重复发送消息，不丢失已有历史，关闭一个视图不影响另一个。
- [ ] 验证侧边栏窄屏、明暗主题、输入法组合输入、长对话滚动和高频工具输出。记录首次加载耗时、双视图内存占用和 VSIX 体积，再决定优化项。
- [ ] 补充 macOS、Linux 和最低支持版本 VS Code 的验证记录。区分构建通过与桌面交互验证通过。

### 4.2 跟进上游

1. 同步更新 [版本记录](../.kettu-release.json) 和 [子模块](../.gitmodules) 指向的提交。检查上游 Web 入口、设备存储、Transport、Worker 和许可文件变化。
2. 优先使用上游接口。确需替换源码时，集中在 [构建脚本](../scripts/build-web.mjs) 中处理，关键替换失效应让构建报错。避免直接修改子模块或 `dist`。
3. 在干净检出环境执行 [README 构建与验证步骤](../README.zh-CN.md#从源码构建)，记录扩展版本、上游标签、提交和实际验证平台。
4. 用旧版配对记录做升级验证。若升级必须重新配对，在更新说明中明确原因和操作步骤。

### 4.3 首次公开发布前

- [x] 接入 [Changesets 发布工作流](../.github/workflows/release.yml)，由版本 PR 管理升版，复用 [CI](../.github/workflows/ci.yml) 检查过的 VSIX 分发到 GitHub Releases 和两个市场。
- [ ] 按[维护文档](maintenance.md)配置发布账号和权限，验证远端三平台构建，并在本地执行两种首次配对顺序的桌面回归。
- [ ] 在干净的 VS Code 配置中安装生成的 VSIX，检查扩展入口、Web 静态资源、Worker、图标、许可证和第三方声明。确认不依赖源码目录。
- [ ] 对照 [Kettu 许可](../LICENSE.kettu) 和 [affectUI 附加条款](../LICENSE-EXCEPTION)，确认组件再分发、品牌素材使用及对应源码提供方式，记录核实结果。

## 5．后续评估

| 方向 | 开始开发前需要明确的问题 |
| --- | --- |
| 局域网或远程 Daemon | 如何显式选择可信主机、区分设备身份、映射本地与远端路径，避免将本地代码误发给远端 |
| 中继和短码 | 哪些连接模式需要账号，如何提示数据路径、处理失败及撤销设备 |
| Artifacts 和文件预览 | 如何保留 Webview 的内容安全策略和沙箱隔离，验证媒体回退、大文件和动态资源加载 |
| 终端、工作流和多 Agent | 先逐项验证原版 Web 客户端已有能力，再决定哪些场景需要 VS Code 专用入口或额外权限 |

## 回归测试入口

普通改动运行 `pnpm lint`、`pnpm typecheck` 和 `pnpm test`。修改 Web 入口、连接、配对或视图生命周期后，重新构建并执行两种配对顺序。在 PowerShell 中可运行以下命令。

```powershell
pnpm build
$previous = $env:KETTU_SMOKE_EDITOR_FIRST
try {
  $env:KETTU_SMOKE_EDITOR_FIRST = $null
  pnpm test:desktop
  $env:KETTU_SMOKE_EDITOR_FIRST = '1'
  pnpm test:desktop
} finally {
  $env:KETTU_SMOKE_EDITOR_FIRST = $previous
}
```

测试入口包括 [传输测试](../test/index.test.ts)、[配对测试](../test/pairing.test.ts)、[路径安全测试](../test/paths.test.ts)、[引用格式化与重定位测试](../test/references.test.ts)、[工作区与 Worktree 匹配测试](../test/workspace.test.ts)、[连接诊断测试](../test/diagnostics.test.ts)、[隔离主机](../scripts/desktop.smoke.ts) 和 [Webview 操作](../scripts/webview.smoke.cjs)。
