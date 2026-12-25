# Kettu for VS Code

在 VS Code 侧边栏或编辑器标签页使用 Kettu 原版 Web 客户端，连接本机运行的 Kettu Desktop。社区独立开发，未获 KettuAI 官方背书。

[English](README.md) · [后续开发规划](docs/roadmap.md) · [维护与发布](docs/maintenance.md)

## 连接 Kettu Desktop

1. 启动 Kettu Desktop，在远程访问设置中开启直连，确保监听地址包括本机回环地址。
2. 在桌面版 VS Code 1.97 或更高版本中安装扩展，打开一个可信工作区。安装本地包时，运行 `Extensions: Install from VSIX...` 并选择 VSIX 文件。
3. 点击活动栏 Kettu 图标，或运行 `Kettu: Open in Editor`。
4. 在 Kettu Desktop 添加设备，将完整配对链接粘贴到任一视图的配对页。在桌面端核对并批准一次，另一个视图会自动连接。
5. 在项目列表中打开已有会话，即可继续聊天。窗口较窄时可展开左上角的会话抽屉。

插件从 Kettu 的用户设置读取直连端口。自定义数据目录或本机 Daemon 可手动设置 `kettu.port`。默认值 `0` 表示自动检测。连接只发往 `127.0.0.1`，请使用完整的本机配对链接。暂不支持远程主机、中继和短码兑换。

### 共享配对

侧边栏和编辑器标签页使用同一个设备身份，各自建立连接，可同时查看不同会话。插件按本机直连端口将设备凭据保存在 VS Code SecretStorage 中。重载后会自动恢复。切换端口后可运行 `Kettu: Reconnect` 重新读取配置。外部浏览器的配对独立于插件。

运行 `Kettu: Forget Pairing` 会清除当前端口的本地配对，两个视图都会返回配对页。要撤销主机上的授权，请在 Kettu Desktop 中移除相应设备。配对设备能操作主机上的编程助手和终端，请勿分享配对链接。Web 客户端的锁屏设置仍限于各自视图。

## 从源码构建

使用 Node.js 24、pnpm 10 和 Git。

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm ext:package
```

`pnpm ext:package` 自动构建并检查安装包。按 F5 会先构建，再启动扩展开发宿主。只修改扩展宿主时可用 `pnpm dev` 监听，修改 Web 适配层时使用 `pnpm build:web`。

## 验证

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:desktop
```

最后一项需要先构建并安装桌面版 VS Code。Windows 下从 PATH 查找 Code.exe，也可设置 `VSCODE_EXE` 为可执行文件的绝对路径。测试会启动独立的 VS Code 配置、Kettu RemoteServer、AgentHost 和脚本化测试 Agent，使用临时目录验证单次配对、双视图同时连接、打开已有会话、流式回复、重载恢复和忘记配对。不会连接日常使用的 Kettu 账号或调用真实模型。

## 适配范围

上游由 `.kettu-release.json` 和 `upstream/kettu` 子模块锁定。构建脚本通过上游 Vite 配置加载原版 React 组件、状态管理、配对流程和 HostLink。只在构建时替换 Web 入口中的环境相关代码，保留子模块工作区。Webview 与扩展宿主通过二进制消息传输加密帧，宿主使用上游 TCP 帧处理代码。

第一阶段面向本机聊天。插件页面沙箱和媒体 Service Worker 未启用，媒体使用上游 Blob 回退逻辑。Artifacts、远程桌面、文件跳转、工作区自动匹配和选区引用尚未适配。

## 许可

Kettu 代码使用 AGPL-3.0-only，见 [LICENSE.kettu](LICENSE.kettu)。保留原始模板的 [MIT 声明](LICENSE.md)。Kettu 所含 affectUI 组件另有许可，详见 [LICENSE-EXCEPTION](LICENSE-EXCEPTION)。此仓库用于本地开发验证，公开分发含这些组件的构建产物前需要确认相应授权。
