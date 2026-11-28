// 环境配置。与 Flutter 版 lib/core/config/tts_config.dart 对齐：
// 开发默认指向本地服务，发布前必须替换为真实已备案 HTTPS 域名，
// 严禁硬编码生产域名（yueyou-config-constants-guard）。
const ENV = {
  // TTS 服务器与书籍 API 同源：http://localhost:8081
  serverBase: 'http://localhost:8081',

  // OSS/CDN 公网前缀。溯源：server/config.go YUEYOU_OSS_PUB 默认值。
  ossPub: 'https://general-storage.oss-cn-beijing.aliyuncs.com',

  // 网络层超时常量。溯源：tts_config.dart 中的超时定义。
  timeouts: {
    ttsPost: 10000,
    ttsDownload: 15000,
    bookApi: 4000,
    bookCdn: 15000
  },

  // 溯源：tts_config.dart maxPrefetchQueue = 6。
  maxPrefetchQueue: 6,

  // 溯源：tts_config.dart maxRetries = 2, baseRetryDelay = 800ms。
  maxRetries: 2,
  baseRetryDelay: 800
};

module.exports = ENV;
