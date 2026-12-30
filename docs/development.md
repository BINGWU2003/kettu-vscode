# 开发与维护指南

[中文首页](../README.zh-CN.md) · [English](../README.md)

## 架构与开发约束

- **四层职责**：`src/` 为本机 UI 扩展宿主（视图、TCP 帧桥接、配对凭据、端口诊断、引用、原生 Diff 与工作区匹配）；`shared/` 为独立于 VS Code API 的 Valibot 协议与 RPC；`web/` 通过构建期别名 `@vscode-bridge`（[web/bridge.ts](../web/bridge.ts)）为上游前端提供适配桥接；`upstream/kettu` 为只读 Git 子模块，经 Vite 构建期补丁输出至 `dist/web/`。
- **边界原则**：生产代码只连接本机已运行的 Kettu Desktop 直连服务，不启动、安装或管理 Agent；会话、草稿、审批与项目状态由上游维护，原生操作不可用时在安全前提下回退上游。
- **兼容性与安全**：保持扩展、视图、命令 ID、快捷键、设置旧值与 SecretStorage 键（`kettu.device.v1.127.0.0.1:<port>`）兼容；严禁输出密钥或配对链接。
- **子模块与补丁**：保持 `upstream/kettu` 干净，所有适配留在主仓。补丁文件、名称与命中次数以 [scripts/patch-audit.mjs](../scripts/patch-audit.mjs) 为唯一真源，非显而易见的意图在 `scripts/patches/*.mjs` 用简短注释说明；禁止静默跳过匹配失败或仅通过放宽命中次数绕过校验。
- **变更隔离**：结构调整、功能改动与上游升级分开验证，不顺带修改发布版本或依赖。

## 关键不变量

升级或修改桥接与补丁时须重点核对以下跨文件约定：

- **通道与消息隔离**：每次加载/重载生成新 `channel` 并立即拒绝旧页面 RPC、断开旧传输桥接；单向状态同步走事件，需结果操作走 `shared/rpc.ts`（覆盖旧页面、超时、返回值与销毁），数值 `id` 专用于二进制传输帧。[web/channel.ts](../web/channel.ts) 仅获取一次 VS Code API。
- **Webview 沙箱与 CSP**：保留 `?worker&inline` 重写（满足同源 Worker）与移除 `startMediaWorker(mediaWorker)`（改走上游 Blob 回退）；`web/main.tsx` 保持 `pluginShell = Promise.resolve(false)` 并屏蔽 `location.reload`、`location.replace`、`history.replaceState` 与 `installStaleChunkReload`。
- **单步撤销与文件拦截**：`composer/editor.tsx` 须保持 `isolateHistory.of('full')` 与重复原生撤销抑制；`prompt-chips.tsx`、`file-link.tsx`、`stores/files.ts` 与 [web/editor.ts](../web/editor.ts) 对 `fromDraft`、`endLine`、`draftSnippet` 及防递归回退标记 `__kettuInternal` 的约定须两侧一致。
- **网页外链顺序**：核对上游 `open-link.ts` 与 [web/links.ts](../web/links.ts) 在文档冒泡阶段拦截的顺序，避免单次点击同时触发 Kettu 与 VS Code 打开两个标签页。

## 本地开发、构建与测试

环境要求：Git、Node.js 24、pnpm 10.27.0。完整脚本列表见 [package.json](../package.json)，CI 矩阵见 [ci.yml](../.github/workflows/ci.yml)。

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm lint && pnpm typecheck && pnpm test
pnpm ext:package
```

- 在 VS Code 中按 `F5` 可先构建再启动扩展开发宿主调试；`pnpm dev` 仅监听扩展宿主，改动 `web/` 需另跑 `pnpm build:web`。
- 涉及 Web 入口、连接、配对、引用、文件导航、工作区匹配或视图生命周期的改动，构建后运行桌面端烟测：

```sh
pnpm build
pnpm test:integration
```

桌面烟测启动隔离的 VS Code 配置、Kettu RemoteServer 与脚本化 Agent（不触碰日常账号或真实模型）。常用环境变量：

- `VSCODE_EXE`：无法从 `PATH` 找到 VS Code 时指定 `Code.exe` 绝对路径。
- `KETTU_SMOKE_EDITOR_FIRST=1`：切换为“先编辑器配对、再开侧边栏”（默认侧边栏优先）；发版或升级前两种顺序各跑一次。
- `KETTU_SMOKE_EXTENSION_PATH`：指向解压后的 VSIX `extension/` 目录，验证成品包不依赖源码目录。
- `KETTU_SMOKE_BROWSER`：外链烟测替代程序路径（默认使用当前 Node 可执行文件）。

发版与升级前须使用日常 Kettu Desktop 与真实 Agent 核对：工具审批、取消生成、双端实时同步，以及升级后旧配对记录无感恢复；无法执行的检查须明确说明。

打包时，`pnpm ext:package` 执行一次 `vscode:prepublish`，再按 `package.json` 的 `files` 清单复制到临时目录，移除开发依赖和脚本后交给 VSCE。可用 `--out <路径>` 指定输出文件，打包后自动检查该文件。

## 持续集成与成品验收

[CI](../.github/workflows/ci.yml) 在面向 `master` 的 PR 或手动运行时启动。同一 PR 的新运行取消旧运行。`master` 推送只由发布工作流调用一次 CI。发布流程图中，`checks / linux` 单独运行，`checks / check` 矩阵包含 Windows 和 Intel macOS（`macos-15-intel`）。Linux 运行 `pnpm verify` 和完整打包，并核对远端标签解引用、锁定提交与子模块 HEAD。Windows 和 macOS 安装上游共享模块后运行 `pnpm verify:host`，保留单测和宿主构建，跳过完整 Web 构建。每周一在 `macos-15` 上检查锁定版本并确认 ARM64 架构。普通 CI 和上游检查的 VSIX 产物保留 7 天。外部 Actions 固定到提交 SHA，Dependabot 每周分组检查更新。矩阵中任一平台失败不会取消另一平台，三个平台均通过后才能发布。

- Linux 的 `pnpm ext:package` 包含构建和 `pnpm check:vsix`，校验扩展版本和包内上游锁定信息。每次尝试独立上传，PR 也上传。工作流传递制品 ID 和 **VSIX 文件本身** 的 SHA-256。已有 Release 时 Linux 构建源码并检查下载的原包，避免重新制包。
- Linux 下载稳定版 VS Code，解压本次 VSIX，在 Xvfb 下用同一个 `extension/` 依次验证侧边栏优先和编辑器优先配对。两轮分别使用隔离配置。测试通过且原包 SHA-256 不变后才上传，失败会阻止发布。Windows 与 macOS 独立执行跨平台检查。

在 Linux 上复现两轮桌测时，请安装 Xvfb 和 xauth，将 `VSCODE_EXE` 指向 VS Code 的实际可执行文件，将 `VSIX` 指向待测安装包，并在项目根目录用 Bash 执行以下命令。

```bash
(
  set -eu
  test -x "$VSCODE_EXE"
  dir=$(mktemp -d)
  unzip -q "$VSIX" 'extension/*' -d "$dir"
  export KETTU_SMOKE_EXTENSION_PATH="$dir/extension"
  unset KETTU_SMOKE_EDITOR_FIRST
  xvfb-run -a pnpm test:integration
  KETTU_SMOKE_EDITOR_FIRST=1 xvfb-run -a pnpm test:integration
)
```

在 Windows 上手动复现时，将 `VSCODE_EXE` 指向本机 VS Code，在项目根目录用 PowerShell 执行以下命令，`$expected` 为 Linux 运行摘要中的 SHA-256。

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$vsix = (Resolve-Path "kettu-vscode-$version.vsix").Path
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $vsix).Hash -ne $expected) { throw 'VSIX SHA256 mismatch' }
$dir = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
[IO.Compression.ZipFile]::ExtractToDirectory($vsix, $dir)
$env:KETTU_SMOKE_EXTENSION_PATH = (Resolve-Path (Join-Path $dir 'extension')).Path
Remove-Item Env:KETTU_SMOKE_EDITOR_FIRST -ErrorAction SilentlyContinue
pnpm test:integration
if ($LASTEXITCODE) { throw 'Sidebar-first test failed' }
$env:KETTU_SMOKE_EDITOR_FIRST = '1'
pnpm test:integration
if ($LASTEXITCODE) { throw 'Editor-first test failed' }
```

首轮必须移除变量，字符串 `0` 也会启用编辑器优先。修改工作流后运行 `actionlint` 和 `pnpm test`，后者包含工作流、发版失败与重试、上游锁定与回滚回归。

## 上游基线升级与回滚

锁定版本记录在 [.kettu-release.json](../.kettu-release.json) 与 `upstream/kettu`（详见 [scripts/update-upstream.mjs](../scripts/update-upstream.mjs)，定时只读巡检见 [upstream.yml](../.github/workflows/upstream.yml)）。

每日巡检先校验当前正式 Release、远程标签指向和主仓中的子模块指针，再解析最新正式版。版本未变时跳过项目安装与构建。手动运行可指定 `tag`（`vX.Y.Z`），勾选 `force` 可重检相同版本。兼容性任务在临时检出中执行类型检查、lint、单测和 VSIX 打包校验，通过后上传成品包。只有远程读取权限。

1. 确保主仓与 `upstream/kettu` 均无未提交改动，运行 `pnpm upstream:check` 查看候选正式版。
2. 执行 `pnpm upstream:update`（或 `--tag vX.Y.Z` / `--latest`）。脚本会自动校验 Release/Tag 哈希、切换子模块、同步更新 `.kettu-release.json` 与双语 README 徽章、安装冻结依赖，并跑完 `typecheck` / `lint` / `test` / `build`（含补丁审计）。
3. 若补丁审计失败，对照上游差异更新 `scripts/patches/*`、[scripts/patch-audit.mjs](../scripts/patch-audit.mjs) 与适配层，逐项核对上方不变量后重跑检查。
4. 通过后执行 `pnpm ext:package`、双顺序 `pnpm test:integration` 与实机兼容性/许可证核对（含 `dist/web/third-party-notices.txt`），随后将子模块指针、`.kettu-release.json`、双语徽章、适配改动与英文 Changeset 一并提交。

> [!WARNING]
> **暂存新的子模块指针前，切勿再次运行 `pnpm setup:upstream`**，否则 Git 会按旧索引将 `upstream/kettu` 还原回旧提交。

- **失败恢复与回滚**：切换期间旧依赖与 `dist/` 暂存在 `temp/upstream-*`，任意步骤失败会自动回滚（若进程被强杀导致恢复失败，保留 `temp/upstream-*` 检查 `git status`）。手工回退执行 `pnpm update:upstream --tag <原标签>` 并还原对应补丁改动，重跑 `pnpm ext:package` 与 `pnpm test:integration`。

## 自动发布

发版工作流见 [release.yml](../.github/workflows/release.yml) 与 [scripts/release.mjs](../scripts/release.mjs)。

1. 用户可见改动运行 `pnpm changeset`（选 `kettu-vscode`，写英文说明），随代码合入 `master`（纯内部维护可不加）。
2. 三平台 CI 通过后再次确认远端 `master` 仍指向本次提交，再创建/更新 `changeset-release/master` 版本 PR；核对版本号、`CHANGELOG.md` 与许可条款后合并（禁止手改版本或打标签）。
3. 仅同仓已合并到 `master` 的版本 PR 的精确合并提交可以发版。稳定版本必须相对上一版本和合并前第一父提交严格递增，不能遗留 Changeset，首条更新说明须匹配版本且非空，上游锁必须匹配 gitlink。
4. 发布任务按唯一的正整数产物 ID 下载 Linux 已验收的安装包并复核摘要。全部 CI 通过后按版本串行创建正式 Release，记录 `SHA256: <摘要>`，回读标签、目标提交、发布状态和原包。Marketplace 与 Open VSX 并行下载并校验同一原件，各自按版本串行，重复版本跳过。

**凭据与恢复备忘**：仓库需开启 `Allow GitHub Actions to create and approve pull requests`；Marketplace 在发布者后台为 `BINGWU2003` 配置 Trusted Publishing（仓库 `kettu-vscode`、工作流 `release.yml`、Environment 留空，使用 OIDC）；Open VSX 配置仓库 Secret `OVSX_PAT`。单市场发布失败修复凭据后直接 **Re-run failed jobs**（`--skip-duplicate` 会跳过已发布目标）；未配置 `OVSX_PAT` 时会提示并跳过 Open VSX 发布。

若需要手动补发市场，在 `master` 上运行 [发布工作流](../.github/workflows/release.yml)，在 `commit` 填写原版本 PR 的完整 40 位合并 SHA。工作流核对提交属于主线历史、版本 PR 与正式 Release，使用该提交和原包重跑三平台验收。手动运行不能创建 Release 或更新版本 PR。标签、原提交、正式 Release、摘要和附件任一缺失或冲突都会阻断补发。首次创建前，即使按标签查询返回 404，写入任务也会逐页排查同名草稿或其他 Release。查询失败时停止创建。禁止移动标签或覆盖附件，需要修复时新增 Changeset。
