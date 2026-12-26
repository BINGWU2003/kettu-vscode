# Kettu for VS Code

> 本扩展由社区独立开发，与 KettuAI 无关联，也未获其背书或由其维护。

[English](README.md) · **简体中文**

[![Kettu v0.1.109](https://img.shields.io/badge/Kettu-v0.1.109-27864a)](https://github.com/KettuAI/Kettu/releases/tag/v0.1.109)

在 VS Code 侧边栏或编辑器标签页继续本机 [Kettu Desktop](https://github.com/KettuAI/Kettu) 对话。双视图共享一次配对，按 **Ctrl+Alt+L**（macOS 为 **Cmd+Alt+L**）可将当前文件或选区插入草稿，并支持从对话直接跳回本机源码或原生 VS Code Diff。

[VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) · [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest)

## 快速开始

需要桌面版 VS Code 1.97 或更高版本、可信工作区，以及在同一台电脑上运行并开启本机回环（`127.0.0.1`）直连的 Kettu Desktop。

1. **安装**：通过 [VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) 安装；也可从 [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases/latest) 下载 VSIX，运行 `Extensions: Install from VSIX...` 安装。
2. **开启直连**：在 Kettu Desktop 的远程访问设置中开启直连，并确保监听地址包含本机回环地址。
3. **打开**：点击活动栏中的 Kettu 图标（`Kettu: Open Sidebar`），或在命令面板运行 `Kettu: Open in Editor`。
4. **配对**：在 Kettu Desktop 添加设备，将完整配对链接粘贴到任一视图的配对页并在桌面端批准。批准一次后，另一个视图会自动连接。

## 常用操作

- **项目与 Git Worktree** — 连接后自动按当前 VS Code 工作区和 Git Worktree 匹配 Kettu 项目与会话（由 `kettu.autoOpenWorkspace` 控制，默认开启，不会打断手动切换或已有草稿）。未匹配时可运行 `Kettu: Add Workspace to Kettu` 手动添加。
- **双视图与会话** — 侧边栏与编辑器标签页可同时查看不同会话，按本机端口共享同一设备身份。侧边栏较窄时可使用左上角的会话抽屉。
- **代码与文件引用** — 在编辑器中选中代码后按 `Ctrl+Alt+L`（macOS 为 `Cmd+Alt+L`）或右键选择 **Kettu: Reference File or Selection**，即可将选区（含未保存修改）插入最近聚焦的 Kettu 会话草稿，支持单步撤销且不自动发送。无选区时引用当前文件。
- **文件树引用** — 在资源管理器中选中一个或多个文件或目录，右键选择 **Kettu: Reference File or Selection** 加入草稿。二进制文件和超过 1 MB 的文件会被跳过并提示原因。
- **文件链接与原生 Diff** — 默认（`kettu.fileOpenMode = "vscode"`）优先在 VS Code 中原生打开点击的文件链接、草稿代码引用、目录和 Diff；工作区外路径会弹出确认，无法定位时自动回退到 Kettu 预览。
- **连接诊断** — 通过底部状态栏或 `Kettu: Connection Status` 查看本机连接状态（桌面端未启动、直连未开启、端口不可达、配对失效、凭据不可用、版本不兼容）并执行快捷恢复操作。

## 命令与快捷键

| 命令 | 快捷键 / 入口 | 说明 |
| --- | --- | --- |
| `Kettu: Open Sidebar` | 活动栏图标 | 打开并聚焦 Kettu 侧边栏视图 |
| `Kettu: Open in Editor` | 侧边栏标题栏 / 命令面板 | 在编辑器标签页中打开或聚焦 Kettu |
| `Kettu: Reference File or Selection` | `Ctrl+Alt+L`（macOS `Cmd+Alt+L`）/ 编辑器与资源管理器右键 | 将当前选区、当前文件或资源管理器选中项插入最近聚焦的 Kettu 草稿 |
| `Kettu: Add Workspace to Kettu` | 命令面板 | 手动将当前打开的 VS Code 工作区目录添加到 Kettu 项目列表 |
| `Kettu: Connection Status` | 状态栏 / 命令面板 | 查看本机连接诊断信息并执行快捷操作 |
| `Kettu: Reconnect` | 侧边栏标题栏 / 命令面板 | 重新读取本机端口配置并重新连接 |
| `Kettu: Forget Pairing` | 命令面板 | 清除当前端口的本地设备凭据，并使双视图返回配对页 |

## 设置项

| 设置 | 作用域 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `kettu.port` | 机器 | `0` | 本机 `127.0.0.1` 直连 TCP 端口。`0` 表示自动读取本机 Kettu Desktop 设置；自定义数据目录或本机 Daemon 可手动指定端口。 |
| `kettu.fileOpenMode` | 用户 / 工作区 | `vscode` | 控制点击文件链接、草稿代码引用、目录和 Diff 的打开方式：`vscode` 优先原生打开（工作区外路径弹确认，失败回退），`kettu` 保持在 Kettu 内打开。 |
| `kettu.autoOpenWorkspace` | 用户 / 工作区 | `true` | 自动将打开的 VS Code 工作区和 Git Worktree 匹配到 Kettu 项目与会话，不打断手动切换或已有草稿。 |

## 连接、权限与注意事项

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

本地调试、桌面端烟测、上游升级与自动发布说明见 [开发与发布指南](docs/maintenance.md)。

## 更多信息

本扩展采用 [AGPL-3.0-only](LICENSE.kettu)，保留模板 [MIT 声明](LICENSE.md)，并包含适用独立条款的上游 `affectUI` 组件（[LICENSE-EXCEPTION](LICENSE-EXCEPTION)）。内置 Kettu Web 版本锁定在 [`.kettu-release.json`](.kettu-release.json)。

[更新日志](CHANGELOG.md) · [开发与发布指南](docs/maintenance.md) · [Web 差异说明](docs/web-diff-summary.md) · [AGPL-3.0-only](LICENSE.kettu) · [附加条款](LICENSE-EXCEPTION) · [模板 MIT](LICENSE.md)
