# Kettu for VS Code

> 本扩展由社区独立开发，与 KettuAI 无关联，也未获其背书或由其维护。

[English](README.md) · **简体中文**

[![Kettu v0.2.1](https://img.shields.io/badge/Kettu-v0.2.1-27864a)](https://github.com/KettuAI/Kettu/releases/tag/v0.2.1)

在 VS Code 侧边栏或编辑器标签页继续本机 [Kettu Desktop](https://github.com/KettuAI/Kettu) 对话。双视图共享一次配对，按 **Alt+J**（macOS 为 **Option+J**）可将当前文件或选区插入草稿，并支持从对话直接跳回本机源码或原生 VS Code Diff。

[VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) · [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest)

![选区引用、跳回源码、双视图会话、原生差异对比和连接诊断](docs/images/workflow.zh-CN.gif)

*演示使用真实 VS Code、本机测试项目和模拟 Agent。macOS 上的引用快捷键为 Option+J。*

## 快速开始

需要桌面版 VS Code 1.97+、可信工作区，以及同机运行并开启本机回环（`127.0.0.1`）直连的 Kettu Desktop。

1. **安装**：从 [VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) 安装，或到 [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest) 下载 VSIX 运行 `Extensions: Install from VSIX...`。
2. **开启直连**：在 Kettu Desktop 的远程访问设置中开启直连并允许本机回环连接。
3. **打开**：点击活动栏 Kettu 图标（`Kettu: Open Sidebar`），或从命令面板运行 `Kettu: Open in Editor`。
4. **配对**：在 Kettu Desktop 添加设备，将完整配对链接粘贴到任一视图并在桌面端批准，另一视图会自动连接。

## 核心能力

- **项目与 Git Worktree 匹配** — 自动将打开的工作区和 Git Worktree 匹配到 Kettu 项目与会话（由 `kettu.autoOpenWorkspace` 控制，不打断手动切换或已有草稿）；多匹配时支持选择，未匹配可运行 `Kettu: Add Workspace to Kettu` 手动添加。
- **双视图并行会话** — 侧边栏与编辑器标签页可同时查看不同会话，按本机端口共享同一设备身份。
- **代码、文件树与外部文件引用** — 按 `Alt+J`（macOS 为 `Option+J`）或在编辑器/资源管理器右键 **Reference in Kettu**，向最近聚焦的草稿插入精简的 `@路径:行号` 引用（支持单步撤销、永不自动发送；资源管理器自动跳过二进制与 >1 MB 文件）。项目外文件保留绝对路径与行号，点击草稿引用可跳回原选区。
- **原生文件、Diff 与网页外链** — 默认在 VS Code 中打开工作区内的文件、目录和 Diff（`kettu.fileOpenMode: auto`）；HTTP(S) 外链保留 Kettu 确认弹窗与站点偏好并交由系统浏览器打开。
- **连接诊断** — 点击底部状态栏或运行 `Kettu: Connection Status` 查看连接健康度、核对版本并执行快捷恢复操作。

## 命令与快捷键

| 命令 | 快捷键 / 入口 | 说明 |
| --- | --- | --- |
| `Kettu: Open Sidebar` | 活动栏图标 | 打开并聚焦 Kettu 侧边栏视图 |
| `Kettu: Open in Editor` | 侧边栏标题栏 / 命令面板 | 在编辑器标签页中打开或聚焦 Kettu |
| `Reference in Kettu` | `Alt+J`（macOS `Option+J`）/ 编辑器与资源管理器右键 | 将当前选区、文件或资源管理器选中项插入最近草稿 |
| `Kettu: Add Project` | 侧边栏文件夹加号 / 命令面板 | 添加任意本机目录到 Kettu，无需切换工作区 |
| `Kettu: Add Workspace to Kettu` | 命令面板 | 手动将当前打开的 VS Code 工作区目录添加到 Kettu |
| `Kettu: Connection Status` | 状态栏 / 命令面板 | 查看本机连接诊断信息并执行快捷恢复 |
| `Kettu: Copy Diagnostics` | 连接状态菜单 / 命令面板 | 复制脱敏后的版本与连接信息用于反馈问题 |
| `Kettu: Reconnect` | 侧边栏标题栏 / 命令面板 | 重新读取本机端口配置并重连 |
| `Kettu: Forget Pairing` | 命令面板 | 清除当前端口的本地设备凭据并返回配对页 |

## 设置项

| 设置 | 作用域 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `kettu.port` | 机器 | `0` | 本机 `127.0.0.1` 直连 TCP 端口；`0` 表示自动读取 Kettu Desktop 设置。 |
| `kettu.fileOpenMode` | 用户 / 工作区 | `auto` | `auto` 在 VS Code 打开工作区内路径与外部草稿引用；`vscode` 优先原生打开（工作区外弹确认）；`kettu` 保持 Kettu 预览。 |
| `kettu.autoOpenWorkspace` | 用户 / 工作区 | `true` | 自动将工作区和 Git Worktree 匹配到 Kettu 项目与会话。 |
| `kettu.addWorkspaceMode` | 机器 | `prompt` | 无匹配项目时：`prompt` 先询问，`always` 自动添加首个目录，`never` 仅手动添加。 |
| `kettu.enableReferenceShortcut` | 应用 | `true` | 关闭可释放默认快捷键，避免与其他扩展冲突。 |

## 安全与注意事项

- **仅限本机回环** — 只通过完整本机配对链接连接 `127.0.0.1`，暂不支持远程主机、中继、短码、Artifacts 与远程桌面。
- **共享配对与自动恢复** — 双视图按端口在 VS Code SecretStorage 中共享设备身份（与浏览器配对独立），窗口重载后自动恢复；自动端口模式下断线后会自动检测端口变化（已有草稿或锁屏时暂缓）。
- **隐私与撤销授权** — 请勿分享配对链接，已配对设备可操作主机上的编程助手和终端。`Kettu: Forget Pairing` 仅清除本地凭据，撤销主机授权需在 Kettu Desktop 中移除设备。`Kettu: Copy Diagnostics` 仅复制脱敏后的版本与环境信息到剪贴板。

## 从源码构建

需要 Git、Node.js 24 和 pnpm 10.27.0：

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm ext:package
```

本地调试、桌面烟测、架构不变量、上游升级与自动发布见 [开发与维护指南](docs/development.md)。

## 许可证

本扩展采用 [AGPL-3.0-only](LICENSE.kettu)，保留模板 [MIT 声明](LICENSE.md)，并包含适用独立条款的上游 `affectUI` 组件（[LICENSE-EXCEPTION](LICENSE-EXCEPTION)）。内置 Kettu Web 版本锁定在 [`.kettu-release.json`](.kettu-release.json)。

[更新日志](CHANGELOG.md) · [开发与维护指南](docs/development.md) · [AGPL-3.0-only](LICENSE.kettu) · [附加条款](LICENSE-EXCEPTION) · [模板 MIT](LICENSE.md)
