# 上游 Kettu 基线升级与回滚

[中文首页](../README.zh-CN.md) · [架构设计](architecture.md) · [Web 适配与补丁](web-diff-summary.md) · [开发与发布](maintenance.md) · **上游升级**

扩展与上游 Kettu 分别管理版本，当前锁定基线记录在 [.kettu-release.json](../.kettu-release.json) 与 `upstream/kettu` Git 子模块中。本手册是上游版本核对、升级、回滚与兼容性检查的唯一操作指南。

## 升级命令一览

首次克隆或切换分支后，先运行一次 `pnpm setup:upstream` 初始化当前锁定版本；之后通过 [scripts/update-upstream.mjs](../scripts/update-upstream.mjs) 检查、升级或回退到指定正式版：

| 命令 | 行为 |
| --- | --- |
| `pnpm update:upstream --check` | 核对当前正式 Release 与 Git 标签，列出近期稳定版本，不改动本地文件 |
| `pnpm update:upstream --check --tag v0.1.112` | 只读核对指定候选版本 |
| `pnpm update:upstream` | 在交互式终端中选择目标正式版并确认（回车取消） |
| `pnpm update:upstream --tag v0.1.112` | 切换到指定正式版并运行验证；指定当前版本时直接校验并运行验证 |
| `pnpm update:upstream --latest` | 选择 GitHub 最新正式版并运行验证 |

匿名调用 GitHub API 触发限流时，脚本会自动尝试使用本机已登录的 `gh` 读取发布信息，也支持通过 `GH_TOKEN` 或 `GITHUB_TOKEN` 提供凭据。

## 标准升级步骤

1. **确认工作区干净**：确保主仓与 `upstream/kettu` 均无未提交改动（脚本会拒绝切换有未提交修改或偏离版本锁的子模块），记录当前主仓提交、子模块 SHA 与旧标签。
2. **检查候选版本**：运行 `pnpm update:upstream --check`，确认目标正式版标签及上游变更范围。
3. **执行切换与自动验证**：运行 `pnpm update:upstream`（或指定 `--tag` / `--latest`）。脚本会依次完成：
   - 校验目标正式 Release、Git 标签指向与提交哈希一致；
   - 将 `upstream/kettu` 切换至目标提交，并同步更新 [.kettu-release.json](../.kettu-release.json) 以及 [README.md](../README.md)、[README.zh-CN.md](../README.zh-CN.md) 中的 Kettu 版本徽章；
   - 在 `upstream/kettu` 下安装冻结依赖（`--ignore-scripts --frozen-lockfile`）；
   - 依次执行 `pnpm typecheck`、`pnpm lint`、`pnpm test` 与 `pnpm build`（含 [scripts/patch-audit.mjs](../scripts/patch-audit.mjs) 补丁锚点审计）。
4. **处理补丁或接口变更**（如第 3 步失败）：
   - 切勿直接修改 `upstream/kettu`，所有手写适配留在主仓；
   - 对照上游差异调整 `scripts/patches/*`、[scripts/patch-audit.mjs](../scripts/patch-audit.mjs)、`web/`/`src/` 适配代码与 [Web 适配与补丁](web-diff-summary.md)；
   - 逐项核对 [升级必查不变量](web-diff-summary.md#升级必查不变量)（Worker、媒体回退、设备配对、链接与文件操作），禁止仅通过放宽命中次数绕过失败；
   - 调整完成后重新运行 `pnpm lint`、`pnpm typecheck`、`pnpm test` 和 `pnpm build`。

> [!WARNING]
> **暂存新的子模块指针前，不要再次运行 `pnpm setup:upstream`**，否则 Git 会按旧索引将 `upstream/kettu` 还原回旧提交。

## 失败自动恢复与手工回滚

- **自动恢复**：版本切换期间，脚本会将原有上游依赖与 `dist/` 产物暂存到 `temp/upstream-*`。任意检查抛错时，脚本会自动恢复原子模块指针、`.kettu-release.json`、两份 README、依赖和构建产物。若进程被强制中断或恢复报错，请保留 `temp/upstream-*` 备份并检查 `git status`。
- **手工回滚**：如需从已切换的新版本退回旧基线，执行 `pnpm update:upstream --tag <原标签>`，恢复对应基线的补丁与文档改动，再重新执行 `pnpm build`、`pnpm ext:package` 和 `pnpm test:integration`，确认子模块干净且无多余生成文件差异。

## 升级后验收与提交核对

自动验证通过后，提交前还需完成以下验证与核对（脚本不自动暂存、提交或发布）：

1. **产物与双顺序桌面烟测**：
   - 执行 `pnpm ext:package`，验证 VSIX 打包与 `check:vsix` 全部断言通过；
   - 在本机桌面版 VS Code 下运行两种配对顺序的端到端烟测：
     - `pnpm test:integration`（侧边栏优先）
     - `KETTU_SMOKE_EDITOR_FIRST=1 pnpm test:integration`（编辑器优先；Windows PowerShell 可先设 `$env:KETTU_SMOKE_EDITOR_FIRST = '1'`）
2. **实机兼容性与许可核对**：
   - 使用日常 Kettu Desktop 验证旧配对记录无感恢复及核心交互；
   - 核对上游许可证与 `third-party-notices.txt` 是否有实质变化。
3. **升级提交核对项**：
   - `upstream/kettu` 工作区干净且新指针与 `.kettu-release.json` 一致；
   - [README.md](../README.md) 与 [README.zh-CN.md](../README.zh-CN.md) 顶部 `Kettu` 版本徽章已由脚本同步更新；
   - 补丁或上游依赖有调整时，已同步更新 [Web 适配与补丁](web-diff-summary.md)；
   - 将 `upstream/kettu`、`.kettu-release.json`、双语 README 徽章、适配改动与英文 Changeset（`pnpm changeset`）一起提交。发布由常规发版流程另行执行，见 [开发与发布](maintenance.md#自动发布)。

## 定时兼容性检查

[上游兼容性工作流](../.github/workflows/upstream.yml) 每天 UTC 06:23（北京时间 14:23）在临时 Linux 环境中以只读权限运行 `pnpm update:upstream --latest`，也支持通过 `workflow_dispatch` 手动指定 `vX.Y.Z` 标签。该工作流仅用于提前暴露上游破坏性变更，不会修改主分支或触发发布。
