# 开发与发布指南

[English README](../README.md) · [中文首页](../README.zh-CN.md) · [Web 差异说明](web-diff-summary.md) · [更新日志](../CHANGELOG.md)

## 仓库结构与常用脚本

| 路径 | 职责 |
| --- | --- |
| `src/` | VS Code 扩展宿主源码（Webview 管理、TCP 帧桥接、配对存储、诊断、引用、Diff 与工作区匹配） |
| `shared/` | 双端协议、消息校验与 RPC，不依赖 VS Code API |
| `web/` | Webview 适配桥接（[web/bridge.ts](../web/bridge.ts)），通过 Vite 别名 `@vscode-bridge` 注入上游前端 |
| `scripts/` | Web 构建期补丁脚本、VSIX 产物校验、发布检测与桌面端烟测脚本 |
| `test/` | 宿主命令、视图切换、Webview 消息与 RPC、传输、配对、路径安全、引用重定位、工作区匹配与连接诊断测试 |
| `res/` | 扩展图标与活动栏 / 面板矢量资源 |
| `upstream/kettu` | 锁定的上游 Kettu Git 子模块（保持工作区干净，不直接修改） |
| `.kettu-release.json` | 当前锁定的上游正式版标签与完整提交哈希 |

| 命令 | 用途 |
| --- | --- |
| `pnpm update:upstream --check` | 核对当前锁定版本，列出近期上游正式版，不改动本地文件 |
| `pnpm setup:upstream` | 初始化或同步 `upstream/kettu` 子模块并安装其依赖（`--ignore-scripts --frozen-lockfile`） |
| `pnpm build` | 依次执行 `pnpm build:extension`（`tsdown`）和 `pnpm build:web`（构建期补丁 + Vite 输出 `dist/web/`） |
| `pnpm dev` | 监听并重建扩展宿主（修改 `web/` 时单独运行 `pnpm build:web`） |
| `pnpm lint` | 运行 ESLint 检查 |
| `pnpm typecheck` | 运行 TypeScript 类型检查（`tsc --noEmit`） |
| `pnpm test` | 运行 `test/` 与 `scripts/*.test.mjs` 单元测试 |
| `pnpm test:integration`（兼容 `pnpm test:desktop`） | 运行真实 VS Code 与隔离 Kettu 主机的端到端桌面烟测 |
| `pnpm ext:package` | 自动执行 `vscode:prepublish`（`pnpm build`）、打包 VSIX 并运行 `pnpm check:vsix` |
| `pnpm check:vsix` | 校验当前版本本地 VSIX 的清单、上游记录、静态资源、许可证与打包边界 |
| `pnpm changeset` | 生成待发布的 `.changeset/*.md` 变更说明（英文） |
| `pnpm version:packages` | 消费待发布 Changeset 并更新版本号与 `CHANGELOG.md`（通常由 CI 自动执行） |

## 本地开发与构建

使用 Node.js 24、pnpm 10.27.0 和 Git：

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm lint
pnpm typecheck
pnpm test
pnpm ext:package
```

`pnpm ext:package` 会自动触发构建并校验 VSIX 内的发布者、版本、入口、Web 资源、`dist/web/upstream.json`、`third-party-notices.txt`、图标与许可证文件。在 VS Code 中按 `F5` 可先构建再启动扩展开发宿主调试。

## 测试与验收

### CI 检查

[CI](../.github/workflows/ci.yml) 在 `ubuntu-latest`、`windows-latest` 和 `macos-latest` 三平台上执行 `pnpm install --frozen-lockfile`、`pnpm setup:upstream`、`pnpm typecheck` 和 `pnpm test`；其中 Linux 额外核对 `.kettu-release.json` 的上游标签与提交、运行 `pnpm lint` 与 `pnpm ext:package`，Windows 与 macOS 运行 `pnpm build`。

### 单元测试与桌面端烟测

普通改动运行 `pnpm lint`、`pnpm typecheck` 和 `pnpm test`。涉及 Web 入口、连接、配对、编辑器引用或视图生命周期的改动，需在执行 `pnpm build` 后运行桌面端烟测：

```sh
pnpm build
pnpm test:desktop
```

桌面烟测依赖本机桌面版 VS Code，会启动独立的临时 VS Code 配置、Kettu RemoteServer、AgentHost 和脚本化测试 Agent（不连接日常 Kettu 账号，也不调用真实模型），验证单次配对、双视图连接、已有会话流式回复、编辑器选区引用与单步撤销、草稿芯片跳回、工作区自动匹配、状态菜单中的版本与提交、重载恢复和忘记配对。烟测只查看菜单，剪贴板写入与敏感字段排除由模拟宿主测试覆盖。常用环境变量：

- `VSCODE_EXE`：无法从 `PATH` 自动找到 VS Code 时，指定本机 `Code.exe` 绝对路径。
- `KETTU_SMOKE_EDITOR_FIRST=1`：切换为“先从编辑器配对、再打开侧边栏”的顺序（未设置时默认侧边栏优先）。发布或大改动前建议两种配对顺序各跑一遍。
- `KETTU_SMOKE_EXTENSION_PATH`：指向从 VSIX 解压出的 `extension` 目录，用于验证成品包不依赖源码目录；未设置时加载当前工作区构建结果。
- `KETTU_SMOKE_BROWSER`：外链烟测使用的替代程序路径，默认使用当前 Node 可执行文件。可指定测试程序记录收到的地址，核对系统实际交付次数。

### README 演示

[英文演示](images/workflow.gif) 和 [中文演示](images/workflow.zh-CN.gif) 使用隔离的 VS Code 配置、测试项目和模拟 Agent。更新演示时从完成配对后开始取景，避免录入配对链接或个人工作区。依次展示选区引用、引用跳回、双视图草稿、变更卡片的「查看差异」和连接诊断。演示中的版本来自录制时的构建，实际版本请以状态菜单为准。两份 GIF 随 VSIX 分发。

### 实机手工验收

在日常使用的 Kettu Desktop 上使用测试项目与真实 Agent 核对：工具审批、取消生成、与桌面端实时同步，以及升级后旧配对记录能否无感恢复。

## 升级 Kettu Web

扩展与上游分别管理版本。先运行一次 `pnpm setup:upstream` 初始化当前锁定版本，之后可通过 [升级脚本](../scripts/update-upstream.mjs) 检查、升级或切回指定正式版。

| 命令 | 行为 |
| --- | --- |
| `pnpm update:upstream --check` | 核对当前正式 Release 与 Git 标签，列出近期版本 |
| `pnpm update:upstream --check --tag v0.1.112` | 只读核对指定候选版本 |
| `pnpm update:upstream` | 在交互式终端中选择版本并确认，回车可取消 |
| `pnpm update:upstream --tag v0.1.112` | 切换到指定正式版并验证，指定当前版本时直接验证 |
| `pnpm update:upstream --latest` | 选择 GitHub 最新正式版并验证 |

匿名 API 限流时，脚本尝试通过本机已登录的 `gh` 读取发布信息，也支持 `GH_TOKEN` 或 `GITHUB_TOKEN`。脚本核对正式版、标签指向和提交，拒绝切换有未提交修改或偏离锁定提交的子模块。切换版本时同步更新 [.kettu-release.json](../.kettu-release.json) 和两份 README 徽章。随后安装上游冻结依赖，运行类型检查、ESLint、单元测试和构建。构建会核对 [补丁清单](../scripts/patch-audit.mjs) 中每个锚点的命中次数。

版本切换期间，原有依赖与构建产物暂存到 `temp/upstream-*`。检查抛错时脚本尝试恢复原子模块、锁定文件、两份 README、依赖和构建产物。若进程被强制中断或恢复失败，请保留备份并检查 `git status`。脚本不自动暂存、提交或发布。

成功后核对上游许可、[Web 差异说明](web-diff-summary.md) 和配对兼容性，执行 `pnpm ext:package` 和两种顺序的桌面烟测，并验证旧配对记录。提交时将 `upstream/kettu`、版本锁、双语徽章和 Changeset 一起提交。**暂存新子模块指针前不要再次运行 `pnpm setup:upstream`**，以免 Git 按旧索引还原子模块。

[上游兼容性工作流](../.github/workflows/upstream.yml) 在默认分支每天 UTC 06:23（北京时间 14:23）检查最新正式版，也可手动指定标签。检查在临时 Linux 环境执行，仓库权限为只读，结果不会改变主分支或触发市场发布。

## 自动发布

发布工作流定义在 [release.yml](../.github/workflows/release.yml)（版本检测与 Release Notes 生成见 [scripts/release.mjs](../scripts/release.mjs)）。

### 仓库与市场凭据配置

- **GitHub Actions**：在仓库 Actions 设置中启用 Actions 并勾选 `Allow GitHub Actions to create and approve pull requests`（无需自定义 GitHub PAT）。
- **Visual Studio Marketplace**：在 [发布者后台](https://marketplace.visualstudio.com/manage) 为 `BINGWU2003` 配置 Trusted Publishing（Owner 填 `BINGWU2003`，仓库填 `kettu-vscode`，工作流填 `release.yml`，Environment 留空）。仅 `marketplace` 任务申请 `id-token: write`，无需 `VSCE_PAT`。
- **Eclipse Open VSX**：签署发布者协议并确认具备 `BINGWU2003` 命名空间权限后，在仓库 Actions Secrets 中配置 `OVSX_PAT`（缺失时 `open-vsx` 任务会明确报错失败）。

### 常规发版流程

1. 有用户可见改动时运行 `pnpm changeset`，选择 `kettu-vscode` 并用英文编写变更说明，将生成的 `.changeset/*.md` 随代码合入 `master`（纯内部维护可不加 Changeset）。
2. 合入 `master` 后，三平台 CI 通过即由 Changesets 自动创建或更新 `changeset-release/master` 分支的版本 PR。
3. 核对版本 PR 中的 `package.json`、`CHANGELOG.md` 与被消耗的 Changeset，确认许可与本地回归后合并（无需手动改版本号或打标签）。
4. 合并版本 PR 后，`detect` 校验合并来源与稳定版本递增，三平台 CI 通过后将 Linux 检查过的 VSIX 发布至 [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases)（附带上游版本、提交与 VSIX SHA-256），随后 `marketplace` 与 `open-vsx` 独立下载、校验同一份 VSIX 并以 `--skip-duplicate` 发布。

### 失败恢复

| 现象 | 处理方式 |
| --- | --- |
| 没有版本 PR | 检查 `pnpm changeset status`、三平台 CI 结果，以及 GitHub Actions 创建 PR 权限，修复后重跑失败任务。 |
| 版本检测失败 | 仅允许合并 `changeset-release/master` 版本 PR 递增稳定版本；直接手改版本、回退版本或保留未消费 Changeset 均会拒绝发版。 |
| 单个市场发布失败 | 修复对应 OIDC 策略或 `OVSX_PAT` 后，在原运行中点击 **Re-run failed jobs**；已发布版本会自动跳过。 |
| 整次运行重试 / 标签异常 | 同一提交的正式 Release 会复用原附件及已记录 SHA-256；若同名标签指向其他提交或校验失败，立即人工核对，切勿覆盖已发布版本，需要修复时新增 Changeset。 |

## 升级与发版文档核对项

- **升级上游版本后**：确认脚本已同步更新 [README.md](../README.md) 与 [README.zh-CN.md](../README.zh-CN.md) 顶部的 `Kettu` 版本徽章。
- **修改构建补丁或适配模块后**：同步更新 [Web 差异说明](web-diff-summary.md) 中的补丁清单、模块列表与升级不变量。
- **增删命令、快捷键或设置项后**：同步更新 [README.md](../README.md) 与 [README.zh-CN.md](../README.zh-CN.md) 的对应表格与说明。
- **公开发布构建产物前**：核对 [AGPL-3.0-only](../LICENSE.kettu)、[模板 MIT](../LICENSE.md) 与 [affectUI 附加条款](../LICENSE-EXCEPTION)，确认组件再分发、品牌素材授权与对应源码提供方式。
