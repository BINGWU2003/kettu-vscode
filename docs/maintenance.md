# Kettu for VS Code 维护与发布

[英文首页](../README.md) · [中文说明](../README.zh-CN.md) · [开发路线图](roadmap.md) · [发布工作流](../.github/workflows/release.yml)

**合并版本 PR 就会触发公开发布。** 首次把项目代码和 Changeset 合入 `master` 只会启动检查和版本 PR。确认分发许可、账号权限和桌面回归后，再合并由 Changesets 生成的 PR。

## 首发清单

| 检查项 | 操作 |
| --- | --- |
| 源码与授权 | 核对 [AGPL](../LICENSE.kettu)、[附加条款](../LICENSE-EXCEPTION) 和 [affectUI 条款](https://www.affectui.com/license)。确认所用组件和品牌素材允许分发，保留模板 MIT 声明、第三方声明及授权记录。确保用户能获取扩展和所用上游组件的对应源码。GitHub 自动源码压缩包不含子模块内容，应同时提供可访问的上游完整提交及构建说明。 |
| GitHub | 在 [Actions 设置](https://github.com/BINGWU2003/kettu-vscode/settings/actions) 启用 Actions 和 `Allow GitHub Actions to create and approve pull requests`。工作流按任务申请写权限。无需设置自定义 GitHub PAT。 |
| Visual Studio Marketplace | 在 [发布者后台](https://marketplace.visualstudio.com/manage) 为 `BINGWU2003` 配置 [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace)。GitHub 所有者填 `BINGWU2003`，仓库填 `kettu-vscode`，工作流文件填 `release.yml`，Environment 留空。只有该市场任务申请 `id-token: write`，无需 `VSCE_PAT`。 |
| Eclipse Open VSX | 按 [Open VSX 发布指南](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions) 签署发布者协议，确认账号有 `BINGWU2003` 命名空间的发布权限。在 [GitHub Actions Secrets](https://github.com/BINGWU2003/kettu-vscode/settings/secrets/actions) 添加仓库密钥 `OVSX_PAT`。不要把令牌写进文件或日志。 |
| 版本 PR | 首次预期从 `0.0.1` 升到稳定版 `0.1.0`，使用 Kettu Web `v0.1.108`。检查版本、英文更新日志、子模块提交、市场 README 和图标。完成下方本地回归。 |

上述权限需要在 Kettu 插件仓库和对应发布者账号配置。其他仓库已有的发布策略和仓库密钥不会自动复用。

## 本地构建与回归

使用 Node.js 24、pnpm 10.27.0 和 Git。在扩展仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm setup:upstream
pnpm lint
pnpm typecheck
pnpm test
pnpm changeset status
pnpm ext:package
```

`pnpm ext:package` 通过 `vscode:prepublish` 构建宿主和 Web，再检查 VSIX 内的发布者、版本、入口、页面资源、图标、许可证、第三方声明和上游提交。可用 `pnpm check:vsix` 复查与当前版本同名的本地安装包。

首次发布时，在版本 PR 的检出目录验证 `0.1.0`。在普通开发分支打包得到的是当前开发版本。需要提前演练升版时，在独立副本运行 `pnpm version:packages`，这个命令会消耗待发布的 Changeset 并修改清单和日志。

### Windows 桌面回归

安装桌面版 VS Code。若无法自动定位，先把 `VSCODE_EXE` 设为 `Code.exe` 绝对路径。以下 PowerShell 命令从解压后的 VSIX 加载扩展，在隔离配置中分别从侧边栏和编辑器首次配对。测试使用本机临时 Kettu 主机与脚本化 Agent。

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$dir = Join-Path $env:TEMP ("kettu-smoke-" + [guid]::NewGuid())
$vsix = (Resolve-Path "kettu-vscode-$version.vsix").Path
[System.IO.Compression.ZipFile]::ExtractToDirectory($vsix, $dir)
$oldPath = $env:KETTU_SMOKE_EXTENSION_PATH
$oldOrder = $env:KETTU_SMOKE_EDITOR_FIRST
try {
  $env:KETTU_SMOKE_EXTENSION_PATH = Join-Path $dir 'extension'
  $env:KETTU_SMOKE_EDITOR_FIRST = $null
  pnpm test:desktop
  if ($LASTEXITCODE) { throw 'Sidebar-first smoke failed' }
  $env:KETTU_SMOKE_EDITOR_FIRST = '1'
  pnpm test:desktop
  if ($LASTEXITCODE) { throw 'Editor-first smoke failed' }
} finally {
  $env:KETTU_SMOKE_EXTENSION_PATH = $oldPath
  $env:KETTU_SMOKE_EDITOR_FIRST = $oldOrder
}
```

检查一次批准、两个视图独立连接、历史会话、流式回复、重载恢复和忘记配对。未设置 `KETTU_SMOKE_EXTENSION_PATH` 时使用当前源码目录的构建。另用实际 Kettu Desktop 和测试项目核对工具审批、取消生成和同步。

## 日常发布

1. 有用户可见的改动时运行 `pnpm changeset`，选择 `kettu-vscode`，用英文描述变化。修复选 patch，新能力选 minor，不兼容变更评估 major。将生成的 Markdown 随代码提交。纯内部维护可不加 Changeset。
2. 普通 PR 和合入 `master` 后的日常 [CI](../.github/workflows/ci.yml) 在 Linux、Windows 上执行类型检查、测试和构建。Linux 还检查上游标签、运行 ESLint 并打包。主分支检查通过后 Changesets 创建或更新 `changeset-release/master` 分支上的版本 PR。为避免排队阻塞升版，macOS 只在合并版本 PR 后运行。
3. 检查版本 PR 中的 `package.json`、`CHANGELOG.md` 和被消耗的 Changeset。完成上述清单后合并。无需手动改版本、打标签或发布 npm 包。
4. 发布任务验证合并提交来自本仓库的版本分支、稳定版本递增且没有待发布条目。三平台检查通过后，将 Linux 检查过的 VSIX 上传至 [GitHub Releases](https://github.com/BINGWU2003/kettu-vscode/releases)。发布说明包含本次更新、上游标签和提交、VSIX 的 SHA256。
5. 两个市场独立下载并校验同一份安装包。检查 [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=BINGWU2003.kettu-vscode) 和 [Open VSX](https://open-vsx.org/extension/BINGWU2003/kettu-vscode) 的版本、安装和详情页。首次发布前链接可能尚不可用。

## 失败恢复

| 现象 | 处理方式 |
| --- | --- |
| 没有版本 PR | 确认 `pnpm changeset status` 有变更、Linux 和 Windows 检查通过且 GitHub 允许 Actions 创建 PR。修复权限后重跑失败任务。 |
| 版本检测失败 | 核对合并提交、来源分支、版本与未消费的 Changeset。直接改版本、回退版本或把版本 PR 的提交单独摘取到主分支均不能发版。 |
| 一个市场失败 | 修复对应 OIDC 策略或 `OVSX_PAT` 后，在原运行中选择 `Re-run failed jobs`。缺失令牌会明确失败。已发布的相同版本会跳过。 |
| 整次运行重试 | 如果标签已存在，只复用同一提交的正式 Release 和已记录校验值的原始附件。即使重新构建产生不同字节，也不会覆盖原包。 |
| 同名标签指向别处、Release 不完整或校验失败 | 暂停发版，人工核对提交、发布说明和附件来源。不要移动标签或覆盖市场版本。需要修改已发布代码时新增修复 Changeset。 |

## 升级 Kettu Web

扩展与上游分别管理版本。发布期间只使用 [版本记录](../.kettu-release.json) 和 Git 子模块固定的源码。升级时先确认子模块没有本地改动，再选定上游标签。例如复检首发版本可执行以下命令。

```sh
git -C upstream/kettu status --short
git -C upstream/kettu fetch --depth 1 origin refs/tags/v0.1.108
git -C upstream/kettu checkout --detach FETCH_HEAD
git -C upstream/kettu rev-parse HEAD
```

同步更新子模块指针和 `.kettu-release.json` 的 `tag`、`commit`，检查上游许可、[Web 适配](../scripts/build-web.mjs)、传输和配对兼容性。先暂存新的子模块指针，再执行 `pnpm setup:upstream`，否则 Git 会恢复索引记录的旧提交。重新构建、运行两种桌面回归并验证旧配对记录。将升级说明写入 Changeset。
