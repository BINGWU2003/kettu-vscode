# Kettu VS Code 架构

## 从页面进入会话

`src/index.ts` 在本机 UI 扩展宿主注册侧栏和编辑器。`src/view.ts` 在每次加载时创建新通道，废弃旧的 RPC 与传输连接。两页共享同一个端口对应的设备记录，各自维护焦点、会话和连接。`src/pairing.ts` 通过 SecretStorage 保存身份。解锁后页面按协议请求密钥，导入后清理临时字节。

上游页面从 `web/bridge.ts` 导入适配函数。`web/channel.ts` 只获取一次 VS Code API。`web/device.ts` 处理凭据，`web/transport.ts` 将二进制消息交给 `src/transport.ts`，后者用上游 streamTransport 连接本机 TCP。Desktop 的 Web 入口要求启用 Web 服务并校验浏览器同源，不能直接替换当前 Webview 拨号。

## 从编辑器加入引用

1. `src/referenceCommand.ts` 选择最近活跃的就绪视图，携带项目与会话标识发出请求。
2. `shared/protocol.ts` 校验消息，`shared/rpc.ts` 关联通道、请求及回复。`web/runtime.ts` 再次核对目标，操作上游输入框并检查是否生效。草稿仍属于上游。
3. 收到成功回执后保存引用快照。`web/editor.ts` 负责文件、文件夹和 Diff 拦截，`web/composer.ts` 处理撤销键。宿主独立验证路径与工作区边界。设置值 auto、kettu 分别映射为 workspace、preview，默认 auto，仅对工作区内的路径启用原生打开。

## 演进边界

运行时注册、输入框选择与工作区切换共用一份当前页面状态，集中在 runtime 内，避免重复订阅。状态变化用事件，需结果的操作用 RPC，数值 ID 留给传输帧。补丁由 [差异清单](web-diff-summary.md) 追踪。新增能力优先复用上游，再通过适配层增强。
