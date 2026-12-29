# Kettu for VS Code

> 本扩展由社区独立开发，与 KettuAI 无关联，也未获其背书或由其维护。

[English](README.md) · **简体中文**

[![Kettu v0.1.112](https://img.shields.io/badge/Kettu-v0.1.112-27864a)](https://github.com/KettuAI/Kettu/releases/tag/v0.1.112)

在 VS Code 侧边栏或编辑器标签页继续本机 [Kettu Desktop](https://github.com/KettuAI/Kettu) 对话。双视图共享一次配对，按 **Alt+J**（macOS 为 **Option+J**）可将当前文件或选区插入草稿，并支持从对话直接跳回本机源码或原生 VS Code Diff。

[VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) · [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest)

![选区引用、跳回源码、双视图会话、原生差异对比和连接诊断](docs/images/workflow.zh-CN.gif)

*演示使用真实 VS Code、本机测试项目和模拟 Agent。macOS 上的引用快捷键为 Option+J。*

## 快速开始

需要桌面版 VS Code 1.97 或更高版本、可信工作区，以及在同一台电脑上运行并开启本机回环（`127.0.0.1`）直连的 Kettu Desktop。

1. **安装**：通过 [VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) 安装；也可从 [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest) 下载 VSIX，运行 `Extensions: Install from VSIX...` 安装。
2. **开启直连**：在 Kettu Desktop 的远程访问设置中开启直连，并确保监听地址包含本机回环地址。
3. **打开**：点击活动栏中的 Kettu 图标（`Kettu: Open Sidebar`），或在命令面板运行 `Kettu: Open in Editor`。
4. **配对**：在 Kettu Desktop 添加设备，将完整配对链接粘贴到任一视图的配对页并在桌面端批准。批准一次后，另一个视图会自动连接。

## 常用操作

- **项目与 Git Worktree** — 连接后自动按当前 VS Code 工作区和 Git Worktree 匹配 Kettu 项目与会话（由 `kettu.autoOpenWorkspace` 控制，默认开启，不会打断手动切换或已有草稿）。匹配到多个项目时可手动选择。未匹配时可运行 `Kettu: Add Workspace to Kettu` 手动添加。
- **双视图与会话** — 侧边栏与编辑器标签页可同时查看不同会话，按本机端口共享同一设备身份。侧边栏较窄时可使用左上角的会话抽屉。
- **代码与文件引用** — 在编辑器中选中代码后按 `Alt+J`（macOS 为 `Option+J`）或右键选择 **Reference in Kettu**，即可在最近聚焦的 Kettu 会话草稿中插入精简的文件行号引用（`@路径:行号`，不展开代码块），支持单步撤销且不自动发送。无选区时，快捷键和命令面板引用当前文件，编辑器右键引用光标所在的非空行，空行则引用文件。点击草稿中的引用可跳回原选区，若代码移动则尝试唯一匹配。
- **文件树引用** — 在资源管理器中选中一个或多个文件或目录，右键选择 **Reference in Kettu** 加入草稿。二进制文件和超过 1 MB 的文件会被跳过并提示原因。
- **项目外文件引用** — 用 `Alt+J` 引用当前项目外的本机文件时，输入框显示文件图标和文件名。发送时会包含绝对路径及所选行号。默认模式下，点击引用可跳回 VS Code 中已打开的文件，打开新的工作区外文件前会要求确认。
- **文件链接与原生 Diff** — 默认使用 `auto`，工作区内的文件链接、目录和 Diff 在 VS Code 中打开。工作区外的普通链接保留在 Kettu。
- **网页链接** — 点击对话中的 HTTP(S) 链接时遵循 Kettu 的确认弹窗与站点偏好，通过系统外部浏览器打开，失败时提供复制链接操作。
- **连接诊断** — 通过底部状态栏或 `Kettu: Connection Status` 查看本机连接状态（桌面端未启动、直连未开启、端口不可达、配对失效、凭据不可用、版本不兼容）并执行快捷恢复操作。

## 命令与快捷键

| 命令 | 快捷键 / 入口 | 说明 |
| --- | --- | --- |
| `Kettu: Open Sidebar` | 活动栏图标 | 打开并聚焦 Kettu 侧边栏视图 |
| `Kettu: Open in Editor` | 侧边栏标题栏 / 命令面板 | 在编辑器标签页中打开或聚焦 Kettu |
| `Reference in Kettu` | `Alt+J`（macOS `Option+J`）/ 编辑器与资源管理器右键 | 将当前选区、当前文件或资源管理器选中项插入最近聚焦的 Kettu 草稿 |
| `Kettu: Add Project` | 侧边栏文件夹加号 / 命令面板 | 选择任意本机目录添加到 Kettu，无需切换 VS Code 工作区 |
| `Kettu: Add Workspace to Kettu` | 命令面板 | 手动将当前打开的 VS Code 工作区目录添加到 Kettu 项目列表 |
| `Kettu: Connection Status` | 状态栏 / 命令面板 | 查看本机连接诊断信息并执行快捷操作 |
| `Kettu: Copy Diagnostics` | 连接状态菜单 / 命令面板 | 复制版本和连接信息，方便反馈问题 |
| `Kettu: Reconnect` | 侧边栏标题栏 / 命令面板 | 重新读取本机端口配置并重新连接 |
| `Kettu: Forget Pairing` | 命令面板 | 清除当前端口的本地设备凭据，并使双视图返回配对页 |

## 设置项

| 设置 | 作用域 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `kettu.port` | 机器 | `0` | 本机 `127.0.0.1` 直连 TCP 端口。`0` 表示自动读取本机 Kettu Desktop 设置；自定义数据目录或本机 Daemon 可手动指定端口。 |
| `kettu.fileOpenMode` | 用户 / 工作区 | `auto` | `auto` 在 VS Code 中打开工作区内路径及草稿中的外部文件引用，其他路径由 Kettu 处理。`vscode` 优先原生打开，工作区外路径弹确认。`kettu` 保持在 Kettu 内打开，预览受项目访问权限限制。 |
| `kettu.autoOpenWorkspace` | 用户 / 工作区 | `true` | 自动将打开的 VS Code 工作区和 Git Worktree 匹配到 Kettu 项目与会话，不打断手动切换或已有草稿。 |
| `kettu.addWorkspaceMode` | 机器 | `prompt` | 自动匹配已开启且没有匹配项目时，`prompt` 先询问，`always` 自动添加第一个本机工作区目录，`never` 仅手动添加。 |
| `kettu.enableReferenceShortcut` | 应用 | `true` | 关闭可释放默认快捷键，避免与其他扩展冲突。 |

## 连接、权限与注意事项

点击状态栏的 Kettu 可查看扩展版本、内嵌 Web 版本、上游提交和已连接的桌面端版本。未打开视图时也可运行 **Kettu: Copy Diagnostics**。复制的报告包含版本、上游提交、连接状态、端口发现方式、VS Code 版本、操作系统与架构，无法获取的版本显示为 `unknown`。报告不含主机名、设备名、端口号、文件路径、配对信息或会话内容，仅写入本机剪贴板。

- **自动恢复** — 使用自动端口时，未连接的视图每 6 秒重新读取直连配置。端口改变后重新连接，已有草稿或锁屏时暂缓。新端口可能需要重新配对，原端口凭据会保留。
- **共享配对** — 侧边栏和编辑器标签页按本机端口在 VS Code SecretStorage 中共享同一设备身份，窗口重载后自动恢复。两个视图各自维护独立连接与锁屏状态；外部浏览器配对相互独立。
- **仅限本机回环** — 插件只连接 `127.0.0.1` 并使用完整本机配对链接。暂不支持远程主机、中继连接、短码兑换、Artifacts 和远程桌面。
- **安全与撤销授权** — 请勿分享配对链接，已配对设备可操作主机上的编程助手和终端。`Kettu: Forget Pairing` 仅清除本地凭据；如需撤销主机授权，请在 Kettu Desktop 中移除该设备。

## 从源码构建

需要 Git、Node.js 24 和 pnpm 10.27.0：

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm ext:package
```

本地调试、桌面端烟测、架构与适配文档、上游升级与自动发布入口见 [开发与发布指南](docs/maintenance.md)。

## 更多信息

本扩展采用 [AGPL-3.0-only](LICENSE.kettu)，保留模板 [MIT 声明](LICENSE.md)，并包含适用独立条款的上游 `affectUI` 组件（[LICENSE-EXCEPTION](LICENSE-EXCEPTION)）。内置 Kettu Web 版本锁定在 [`.kettu-release.json`](.kettu-release.json)。

[更新日志](CHANGELOG.md) · [开发与发布指南](docs/maintenance.md) · [AGPL-3.0-only](LICENSE.kettu) · [附加条款](LICENSE-EXCEPTION) · [模板 MIT](LICENSE.md)
