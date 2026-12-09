# Virtual Background 发布配置

npm：`agora-extension-virtual-background`；入口 `agora-extension-virtual-background.js`；peer dependency `agora-rtc-sdk-ng >=4.15.0`。

初始策略参考 2.1.0 真实包结构；历史包中的 `LISENCE` 拼写按实际文件纳入必需清单，不在发布流程里偷偷重命名。未来构建若修正此名字或增加模型/WASM 文件，应通过 PR 同步 requiredFiles/allowedFiles。浏览器测试由 Jenkins 完成。

CDN 文件名是本项目的版本化 tgz 约定，配置为相邻的 `plugins/virtual-background.json`。
