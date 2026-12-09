# 微信小游戏 RTC SDK 发布配置

npm 包：`agora-wechat-mini-game-rtc-sdk`；发布配置 ID：`wechat-mini-game`。

入口 `main` 和 `miniprogram` 均为 `rtc-sdk.min.js`，`type` 为 `module`。包内必需六个文件：`package.json`、`README.md`、`LICENSE`、`rtc-sdk.min.js`、`rtc-wasm.min.js`、`rtc_audio.wasm.br`。

文件/依赖策略参考本机 Downloads 中的 1.0.1 样包，仅用于结构参考，不导入历史生产清单，也不重新发布该历史样包。

研发应在生成发布用 `package.json` 时带上以下字段，再由 Jenkins 执行 `npm pack`：

```json
{
  "repository": {
    "type": "git",
    "url": "git+https://github.com/AgoraIO/agora-webrtc-client-release.git",
    "directory": "plugins/wechat-mini-game"
  },
  "publishConfig": {
    "access": "public",
    "registry": "https://registry.npmjs.org/",
    "provenance": false
  }
}
```

Jenkins 上传最终包到 `https://download.agora.io/sdk/release/agora-wechat-mini-game-rtc-sdk-<version>.tgz`。提交清单 `releases/wechat-mini-game/<version>.json`，其中 `plugin` 填 `wechat-mini-game`，其余字段结构见 PUBLISHING.md。

只验证：

```sh
gh workflow run publish.yml --repo AgoraIO/agora-webrtc-client-release \
  --ref main -f plugin=wechat-mini-game -f version=<version>
```

把 `<version>` 替换为真实版本后执行。发布标签为 `wechat-mini-game-v<version>`；与插件共用 `publish.yml` 和 `npm-production`，npm 包单独配置 Trusted Publisher。

微信小游戏 iOS/Android 真机上的 WASM 初始化、入会、双向音频、静音恢复、离会重入及切后台恢复，应由上游测试流程验证最终 tgz。本发布仓库不执行微信运行测试，也不从源码重新构建 SDK。发布仓库私有，OIDC 认证保持启用，provenance 关闭；npm 包仍公开发布。
