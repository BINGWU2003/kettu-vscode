# 更新 Kettu 基线

1. 在干净工作区记录主仓提交、子模块 SHA 和旧标签。执行 `pnpm update:upstream --check`，确认目标正式版本和变更范围。
2. 用 `pnpm update:upstream` 选择版本。核对 .kettu-release.json 与子模块 HEAD，再运行 `pnpm setup:upstream`。手写适配留在主仓。
3. 执行 `pnpm build:web`。如审计失败，对照上游查找变更，调整 scripts/patches、scripts/patch-audit.mjs 和差异说明。检查 Worker、设备配对与文件操作，不能只放宽命中次数。
4. 执行 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm ext:package` 和 `pnpm test:integration`。Windows 上可用 VSCODE_EXE 指向 Code.exe。CI 在三个系统构建，Linux 验包，Windows 运行桌面测试。
5. 如需回滚，在升级命令中选择原标签，恢复同一基线的补丁和记录，重新构建、验包和冒烟测试。检查子模块干净及生成文件差异。发布另行执行。
