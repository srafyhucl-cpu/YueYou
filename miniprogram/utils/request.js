// 请求封装：Promise 化 + 独立超时控制。
// 溯源：对应 Flutter 版 tts_config.dart 中各阶段超时常量的网络层映射。
const ENV = require('../config/env.js');

function request({ url, method = 'GET', data = null, timeout = 4000 }) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method,
      data: data || undefined,
      timeout,
      header: { 'content-type': 'application/json' },
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${(res.data && res.data.message) || ''}`));
        }
      },
      fail(err) {
        reject(new Error(err.errMsg || 'request:fail'));
      }
    });
  });
}

// 下载文件到临时路径。分离下载原则：先 POST/GET 拿 URL，再自行下载。
function downloadFile({ url, timeout = ENV.timeouts.bookCdn }) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url,
      timeout,
      success(res) {
        if (res.statusCode === 200) {
          resolve(res.tempFilePath);
        } else {
          reject(new Error(`download HTTP ${res.statusCode}`));
        }
      },
      fail(err) {
        reject(new Error(err.errMsg || 'downloadFile:fail'));
      }
    });
  });
}

function getTextFile(url) {
  // 章节正文是 GBK 或 UTF-8 文本：downloadFile 拿到临时文件后由调用方解码。
  return downloadFile({ url, timeout: ENV.timeouts.bookCdn });
}

module.exports = { request, downloadFile, getTextFile };
