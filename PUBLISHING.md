# WebRTC 客户端 npm 发布手册

目标私有仓库：`AgoraIO/agora-webrtc-client-release`。npm 包公开发布，使用 OIDC，`provenance=false`。

## 一次性配置

本地命令使用 Node.js 24 和 npm 12.2.3。首次使用先执行：

```bash
npm ci --prefix scripts/npm-release --ignore-scripts --registry=https://registry.npmjs.org/
```

1. 创建私有仓库，并将本项目合入 `main`。
2. 创建 `npm-production` Environment，配置 required reviewers；私仓是否支持人工审批取决于 GitHub 套餐，需由管理员在正式仓库验证。
3. 每个 npm 包分别配置 Trusted Publisher：

   - Organization: `AgoraIO`
   - Repository: `agora-webrtc-client-release`
   - Workflow filename: `publish.yml`
   - Environment: `npm-production`
   - 允许 `npm publish`

4. 保护 `main`，限制 Release 资产和 workflow 的操作权限。GitHub Release tag 不能作为包版本来源，版本必须来自 tgz 内的 `package.json`。

研发生成最终包时补齐：

```json
{
  "repository": {
    "type": "git",
    "url": "git+https://github.com/AgoraIO/agora-webrtc-client-release.git",
    "directory": "plugins/beauty-effect"
  },
  "publishConfig": {
    "access": "public",
    "registry": "https://registry.npmjs.org/",
    "provenance": false
  }
}
```

小游戏 SDK 将 `directory` 改为 `plugins/wechat-mini-game`。Jenkins 只执行 `npm pack`，不修改 package.json，也不重新打包已验收 tgz。

## 每次发布

### 1. Jenkins 产出并验收

Jenkins 构建 demo、执行测试和 `npm pack`，将本批最终 tgz 以及校验文件整理为：

```text
npm-tgz/
├── agora-extension-beauty-effect-2.0.0.tgz
├── agora-wechat-mini-game-rtc-sdk-1.0.1.tgz
└── SHA256SUMS
```

一个批次可以只包含一个包，也可以包含多个包；包的版本可以不同。`SHA256SUMS` 必须列出目录中的全部 tgz，且由 Jenkins 对最终字节计算。

### 2. 上传 GitHub Release 资产

在包含 `scripts/npm-release/release.mjs` 的仓库中执行：

```bash
node scripts/npm-release/release.mjs upload ./npm-tgz npm-2026-12-09-001
```

该命令会检查包名、版本、文件、入口、依赖、repository、publishConfig、tar 安全性和 SHA256，然后使用 `gh` 创建目标仓库的 GitHub Release，上传 `SHA256SUMS` 和全部 tgz。发布人员需要对正式仓库有创建 Release 的权限。

### 3. 先 dry run，再真实发布

```bash
node scripts/npm-release/release.mjs start ./npm-tgz npm-4.24.10-200 special --dry-run
```

也可以直接在 Actions 页面运行 `Publish npm release assets`，填写：

- `release_tag`：GitHub Release tag，例如 `npm-2026-12-09-001`
- `dist_tag`：`latest`、`special`、`beta` 或 `next`
- `checksums_sha256`：上传时命令输出的 `SHA256SUMS` 摘要
- `dry_run`：首次选择 `true`

Review job 会重新下载 GitHub Release 资产，并在 Summary 展示每个包的版本、SHA256 和 `publish/reuse` 计划。审批弹窗不会代替 Summary，先查看同一运行的 Summary。

确认清单无误后再次运行，将 `dry_run` 改为 `false`：

```bash
node scripts/npm-release/release.mjs start ./npm-tgz npm-4.24.10-200 special
```

Publish job 经过 `npm-production` 审批后重新下载同一资产，重新校验 `SHA256SUMS`，再逐包通过 npm OIDC 发布。GitHub Actions 不执行 `npm pack`。

### 4. 重复发布与恢复

- npm 已有相同名称、版本和完整性摘要，且目标 dist-tag 已指向该版本：`reuse`，跳过上传。
- 同名同版本字节不同：停止，禁止覆盖。
- 目标 dist-tag 指向更高版本：停止回退；需要维护者单独处理 npm 通道。
- npm 响应超时或可见性延迟：先查询 npm，再用相同 Release tag 和摘要重试；已成功的包会 `reuse`。
- 批次中的包按依赖顺序发布，单包失败后不会盲目重复前面的包。

发布锁为统一的 `npm-production-release`，防止多个批次同时修改 npm dist-tag。

## 新增插件或 SDK

新增包需要：

1. 增加 `plugins/<id>.json`，定义包名、允许文件、入口、依赖和 dist-tag。
2. 为最终包配置共享仓库 `repository`、`publishConfig` 和独立 npm Trusted Publisher。
3. 增加对应校验测试后合入 `main`。

普通版本发布不改仓库代码；新增包或规则变化才需要改配置。
