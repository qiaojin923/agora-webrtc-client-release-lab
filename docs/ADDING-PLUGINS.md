# 新增发布包（插件或 SDK）

1. 在 Jenkins 中增加构建、测试、npm pack 和 CDN 上传规则。
2. 新增 plugins/<id>.json，填写 npm 包名、允许文件、必需文件、入口、依赖和 dist-tag。
3. 在最终 package.json 中填写共享仓库 repository 和 publishConfig；Jenkins 不补写元数据。
4. 为新 npm 包配置独立 Trusted Publisher，仓库统一为 AgoraIO/agora-webrtc-client-release，workflow 为 publish.yml，Environment 为 npm-production。
5. 增加发布校验测试并合入 main。

普通版本发布不新增代码：Jenkins 生成最终 tgz 后，将全部 tgz 和 SHA256SUMS 上传到一个 GitHub Release，再启动 Actions。一个批次可以包含一个或多个包，版本可以不同。

不要新增每版本 manifest，也不要创建 <id>-v<version> Git tag。GitHub Release tag 只标识制品批次，包名和版本以 tgz 内的 package.json 为准。
