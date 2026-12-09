# Agora WebRTC Client Release

目标私有仓库：`AgoraIO/agora-webrtc-client-release`。它统一发布 WebSDK 插件和微信小游戏 RTC SDK；npm 包公开发布，使用 GitHub OIDC，`provenance` 固定为 `false`。

Jenkins 负责构建、测试、`npm pack` 和 CDN 上传。GitHub Actions 只接收 Jenkins 已验收的 `.tgz`，通过 GitHub Release 资产保存并校验后发布到 npm，不重新打包、不修改包内容。

```text
Jenkins build/test/npm pack/CDN
        ↓
上传 .tgz + SHA256SUMS 到 GitHub Release
        ↓
Actions review → npm-production 审批 → OIDC npm publish
```

每次发布只需要上传产物并运行 Actions，不需要提交版本 manifest 或创建版本 Git tag。GitHub Release tag 只标识一批制品；npm 包名和版本从 tgz 内 `package.json` 读取，npm 安装通道由 Actions 的 `dist_tag` 输入决定。

当前配置 ID 和包名：

| 配置 ID | npm 包 |
|---|---|
| beauty-effect | `agora-extension-beauty-effect` |
| virtual-background | `agora-extension-virtual-background` |
| ai-denoiser | `agora-extension-ai-denoiser` |
| wechat-mini-game | `agora-wechat-mini-game-rtc-sdk` |

所有包共用 `.github/workflows/publish.yml` 和 `npm-production` Environment；每个 npm 包仍需单独配置 Trusted Publisher。新增包只需增加 `plugins/<id>.json`、测试包内容规则并为该包配置 trust。

研发负责在最终 `package.json` 中填写共享仓库 `repository` 和 `publishConfig`；Jenkins 不补写元数据。发布包不能设置 `private: true`，必须使用 `access: public`、官方 npm registry 和 `provenance: false`。

详见 [PUBLISHING.md](PUBLISHING.md)。
