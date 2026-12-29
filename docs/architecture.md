# Kettu VS Code 架构设计

[中文首页](../README.zh-CN.md) · **架构设计** · [Web 适配与补丁](web-diff-summary.md) · [开发与发布](maintenance.md) · [上游升级](upstream.md)

## 系统分层与职责边界

扩展只连接本机已运行的 Kettu Desktop 直连服务，不启动、安装或管理 Agent；会话、草稿、审批与项目状态均由上游 Kettu 维护，扩展宿主仅负责 VS Code 原生能力与受控桥接。

| 层级 | 路径 | 职责边界 |
| --- | --- | --- |
| 扩展宿主 | `src/` | 在本机 UI 扩展宿主注册侧栏与编辑器视图、管理 Webview 生命周期与通道、桥接本机 TCP 传输、维护配对凭据与端口探测诊断、执行编辑器引用/路径校验/原生 Diff/工作区匹配及外部浏览器跳转 |
| 共享协议 | `shared/` | 定义独立于 VS Code API 的双向消息 Schema（`shared/protocol.ts`，基于 Valibot 校验并推导类型）与请求/响应关联层（`shared/rpc.ts`） |
| Web 适配层 | `web/` | 通过构建期别名 `@vscode-bridge`（入口 [web/bridge.ts](../web/bridge.ts)）向上游前端提供单次 VS Code API 封装、二进制传输拨号、设备凭据读写、运行时状态同步、撤销兼容、文件/Diff 拦截与网页外链接管 |
| 上游前端 | `upstream/kettu` | 锁定的只读 Git 子模块，经构建期最小补丁注入 `@vscode-bridge` 后输出至 `dist/web/`（详见 [Web 适配与补丁](web-diff-summary.md)） |

## 核心数据流与行为规则

### 1. 视图生命周期、配对与传输

1. **视图与通道**：[src/index.ts](../src/index.ts) 注册侧边栏与编辑器两类视图；[src/view.ts](../src/view.ts) 在每次加载或重载时生成新 `channel`，立即废弃旧 RPC 与传输桥接，丢弃过期页面的消息。两视图各自维护独立焦点、会话、连接与锁屏状态。
2. **共享配对凭据**：[src/pairing.ts](../src/pairing.ts) 按端口以键 `kettu.device.v1.127.0.0.1:<port>` 在 VS Code `SecretStorage` 中串行读写设备记录，防止并发写入或旧设备撤销覆盖新配对。页面解锁后，[web/device.ts](../web/device.ts) 经 RPC 请求密钥，通过上游 `importKeyPair` 导入为不可导出密钥并清零临时字节缓冲。
3. **本机 TCP 帧桥接**：[web/transport.ts](../web/transport.ts) 通过 `dialVSCode` 发送带数值 `id` 的二进制帧并跟踪待确认字节数（收到宿主 `ack` 后按 `drained(lowWater)` 阈值恢复背压等待）；[src/transport.ts](../src/transport.ts) 复用上游 `streamTransport` 建立 `127.0.0.1` TCP 连接（单视图上限 12 条并发连接）。Desktop 的 Web 入口要求启用 Web 服务并校验同源，不能直接替代当前 Webview 拨号。
4. **端口探测与自动恢复**：[src/diagnostics.ts](../src/diagnostics.ts) 读取本机 Kettu Desktop `settings.json` 并解析连接健康度（首次探测完成前保持“连接中”，普通断线保留配对）；[src/connection.ts](../src/connection.ts) 合并同端口并发探测，并在使用自动端口且视图未连接时每 6 秒重新发现端口——端口变化触发重载，已有草稿、锁屏、凭据不可用、明确停止或手动端口时暂停探测。

### 2. 编辑器与资源管理器引用

1. **捕获与目标校验**：`kettu.reference`（`Alt+J` / `Option+J`）在命令触发瞬间由 [src/referenceCommand.ts](../src/referenceCommand.ts) 捕获活动编辑器选区（含行列与文本快照）或资源管理器多选。[src/insertTarget.ts](../src/insertTarget.ts) 选择最近活跃视图并最多等待 8 秒，等待期间视图关闭、重载或切换会话即取消插入；宿主发送前与 [web/runtime.ts](../web/runtime.ts) 插入前均核对目标 `projectPath` 与 `sessionId`。
2. **格式化与过滤**。[src/references.ts](../src/references.ts) 对目标项目内不含空格与中文标点的路径使用 `@relPath:start-end`，其余项目内路径使用反引号。其他根目录下的本机文件使用完整路径，如 ``@`D:/My Docs/example.ts`:3-5``。输入框复用文件图标，发送保留路径与行号，不展开代码块。资源管理器引用会跳过二进制文件和超过 1 MB 的文件并提示原因。
3. **插入、单步撤销与选区索引**：上游经 `insert-at-caret` 写入草稿且永不自动发送；补丁与 [web/composer.ts](../web/composer.ts) 附加 `isolateHistory.of('full')` 独立撤销边界并抑制 VS Code Webview 重复原生撤销。收到成功回执后，[src/selectionHistory.ts](../src/selectionHistory.ts) 在 `workspaceState` 中分别保存最近 100 条哈希索引与范围摘要，不落盘源码正文或路径明文。

### 3. 文件链接、目录与原生 Diff 导航

1. **打开模式映射**。[src/fileMode.ts](../src/fileMode.ts) 在 VS Code 设置边界将对外值 `vscode`、`auto`、`kettu` 分别映射为协议内部值 `vscode`、`workspace`、`preview`。默认 `auto` 在工作区内启用原生打开。工作区外仅对草稿绝对路径引用复用已打开的本机文档，若无匹配则先确认真实路径。其他外部链接仍交给 Kettu。
2. **拦截与安全回退**：[web/editor.ts](../web/editor.ts) 拦截文件链接、草稿芯片（补传 `fromDraft`、`endLine` 及芯片后紧随代码块）、目录与 Diff 打开请求；未在宿主处理时通过 `__kettuInternal: true` 回退上游。
3. **路径校验、跳回与虚拟 Diff**：[src/editor.ts](../src/editor.ts) 与 [src/paths.ts](../src/paths.ts) 通过 `fs.realpath` 验证所有本机路径与工作区边界（`vscode` 模式下工作区外路径弹确认，无法定位时回退 Kettu）。草稿芯片跳回优先核对原始字符范围，代码移动后仅接受唯一文本匹配。原生 Diff 复用上游 `git.fileDiff`，经 [src/diff.ts](../src/diff.ts) 提供的只读虚拟文档 `kettu-diff:` 打开（最多缓存 60 份，二进制或超大 Diff 回退 Kettu 预览）。

### 4. 工作区与 Git Worktree 自动匹配

项目与会话加载完成后，[web/runtime.ts](../web/runtime.ts) 上报快照。[src/workspace.ts](../src/workspace.ts) 与 [src/workspaceController.ts](../src/workspaceController.ts) 在开启 `kettu.autoOpenWorkspace` 且未发生手动导航或存在非空草稿时，按以下优先级自动匹配：

1. 已关联当前 Git Worktree 的现有会话；
2. 关联主项目已存在的 Worktree（新建会话并预选该 Worktree）；
3. 项目根目录精确匹配或最近祖先匹配；
4. 未匹配时按 `kettu.addWorkspaceMode`（`prompt` / `always` / `never`）处理首个本机工作区目录。

多个项目同时命中时由用户选择，同一端口下的双视图共享本次选择。

### 5. 外部网页链接拦截

[web/links.ts](../web/links.ts) 在文档冒泡阶段拦截 HTTP(S) 链接点击（左键/中键），阻止 VS Code 重复接管 Kettu 已处理的跳转。普通锚点交回上游 `openSessionLink` 保留确认弹窗与站点偏好，确认后经 `host.openExternal` RPC 交由宿主调用 `vscode.env.openExternal`；打开失败或超时后提供复制链接操作，不自动重试。

## 演进与通信不变量

- **单点状态汇聚**：运行时注册、输入框状态与工作区切换集中在 [web/runtime.ts](../web/runtime.ts)，[web/channel.ts](../web/channel.ts) 仅获取一次 VS Code API，避免重复订阅。
- **消息通道分离**：单向状态同步使用事件，需要结果的操作使用 `shared/rpc.ts`（按 `channel`、请求 ID、响应类型关联，重载或销毁时立即拒绝待处理请求并清理定时器），数值 `id` 专用于二进制传输帧。
- **最小增强原则**：新增能力优先复用上游机制，再通过适配层与构建期补丁增强；上游集成与补丁清单统一由 [Web 适配与补丁](web-diff-summary.md) 维护。
