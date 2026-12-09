# 制品与验证约定

Jenkins 生成的最终 tgz 是 npm 发布和 CDN 交付使用的同一份文件：

    npm-tgz/
    ├── <package>-<version>.tgz
    ├── <another-package>-<version>.tgz
    └── SHA256SUMS

GitHub 发布项目不接受 ZIP，不执行 npm pack，不修改 package.json。发布人员上传 SHA256SUMS 和全部 tgz 到 GitHub Release；Actions 绑定 SHA256SUMS 的 SHA256，审批后重新下载并校验相同字节。

验证内容：

- GitHub Release 资产名称、安全的 tar 路径、gzip/tar 大小限制；
- 包名、版本、必需文件、入口文件和允许文件；
- dependencies、peerDependencies、optionalDependencies 与 profile 一致；
- repository 指向共享私有 GitHub 仓库；
- publishConfig 使用 access: public、官方 registry、provenance: false；
- npm publish dry-run 不改变 tgz integrity；
- 既有版本按 npm integrity 和目标 dist-tag 对账；
- 新版本发布后轮询 npm registry，确认版本和 dist-tag 可见。

包可以独立发布，也可以组成一个批次。批次内有依赖时按依赖顺序发布；已发布相同字节的包会 reuse。不同字节、dist-tag 回退和不完整的 npm 状态都会停止。

浏览器运行测试、demo 测试、WASM 功能测试由 Jenkins/产品测试负责。小游戏 SDK 的真机运行结果由上游验收，GitHub 发布阶段不解压或重新构建。
