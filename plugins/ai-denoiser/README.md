# AI Denoiser 发布配置

npm：`agora-extension-ai-denoiser`；入口 `index.js` / `index.es.js`；peer dependency `agora-rtc-sdk-ng >=4.15.1`。

初始策略参考 2.0.2 真实包结构，要求 `external/ai_denoiser_module.wasm` 和 `external/ai_denoiser_module_simd.wasm`。包内存在资源不代表网页 URL 已正确部署；SIMD 回退、麦克风降噪和远端听感由 Jenkins/产品测试完成。

devDependencies 中的 `agora-rte-extension` 作为原始包元数据保留；消费检查不安装该插件的开发依赖。配置为相邻的 `plugins/ai-denoiser.json`。
