# Kettu VS Code 开发约定

## 文档导航

- 架构、数据流与模块边界：[docs/architecture.md](docs/architecture.md)
- 构建注入、源码补丁与升级不变量：[docs/web-diff-summary.md](docs/web-diff-summary.md)
- 本地开发、测试、CI 与自动发布：[docs/maintenance.md](docs/maintenance.md)
- 上游 Kettu 基线升级与回滚：[docs/upstream.md](docs/upstream.md)

## 开发红线

- 先读 [架构设计](docs/architecture.md) 和 [开发与发布](docs/maintenance.md)。生产代码只连接已有本机服务，不启动、安装或管理 Agent。
- 扩展宿主管理 VS Code 能力，双端共享协议（`shared/`）独立于 VS Code API。会话、草稿、审批和项目状态由上游维护；原生操作不可用时，在安全前提下回退上游。
- 保持扩展、视图、命令 ID、快捷键、设置旧值和 SecretStorage 键（`kettu.device.v1.127.0.0.1:<port>`）兼容。严禁输出密钥或配对链接。
- 保持 `upstream/kettu` 子模块干净。优先使用官方接口、构建配置和最小构建期补丁；所有源码补丁均须在 `scripts/patch-audit.mjs` 登记文件、名称与命中次数，并在补丁模块或 [Web 适配与补丁](docs/web-diff-summary.md) 说明用途，禁止静默跳过匹配失败。
- 结构调整、功能变化与 [上游升级](docs/upstream.md) 分开验证，不顺带修改发布版本或依赖。
- 交付前执行 [开发与发布](docs/maintenance.md) 中的验证步骤。协议改动须覆盖旧页面、超时、返回值与销毁；打包校验实际 VSIX，发版与升级前须验证真实桌面交互，无法执行的检查须明确说明。
