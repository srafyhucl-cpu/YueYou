// TTS 五步链路诊断。1:1 移植 lib/features/audio/services/tts_diagnostics_service.dart。
// 步骤：地址校验 / URL 解析 / POST / 解析 / 下载（<1KB 记 warning）。
const ENV = require('../config/env.js');
const { request, downloadFile } = require('../utils/request.js');
const settingsStore = require('../stores/settings_store.js');

// 溯源：tts_diagnostics_service.dart testConnection 的测试文本。
const TEST_TEXT = '测试文本一二三四五';

// 溯源：cyber_error_messages.dart 对应常量。
const ERROR_MESSAGES = {
  notJsonObject: '语音服务暂不支持该解析，请稍后重试',
  missingUrlTest: '语音服务通道发生异常，请联系开发者获取支持',
  serverErrorCode: (code) => `服务器繁忙，请稍后重试 (错误码: ${code})`,
  requestTimeout: '请求处理超时，请稍后重试',
  connectTimeout: '服务连接超时，请检查网络设置',
  testFailedUnresponsive: '连通性测试未通过：网络连接异常，服务不可用'
};

function formatUnknownError(error) {
  return error && error.message ? error.message : String(error);
}

async function testConnection() {
  const voice = settingsStore.load().voice;
  const serverUrl = ENV.serverBase + '/api/v1/tts';
  const result = {
    success: false,
    serverUrl,
    timestamp: new Date().toISOString(),
    steps: []
  };

  // 步骤 1：检查服务器地址格式（溯源：dart step 1）
  result.steps.push({
    step: 1,
    name: '检查服务器地址',
    status: 'success',
    message: `服务器地址: ${serverUrl}`
  });

  // 步骤 2：解析 URL（溯源：dart step 2）
  // 小程序无 URL 解析类，用等价字段拼接；host/port/path 取自 ENV 配置。
  result.steps.push({
    step: 2,
    name: '解析 URL',
    status: 'success',
    message: `Host: ${ENV.serverBase.replace(/^https?:\/\//, '')}, Path: /api/v1/tts`
  });

  try {
    const response = await request({
      url: serverUrl,
      method: 'POST',
      data: { text: TEST_TEXT, voice },
      timeout: ENV.timeouts.ttsPost
    });

    // request() 对 2xx 直接 resolve，非 2xx reject（message 含状态码）。
    const status = response && response.status ? String(response.status).trim() : '';
    const audioUrl = response && response.url ? String(response.url).trim() : '';
    if (status !== 'success' || audioUrl.length === 0) {
      throw new Error(ERROR_MESSAGES.missingUrlTest);
    }

    result.steps.push({
      step: 3,
      name: 'HTTP 请求',
      status: 'success',
      message: '状态码: 200, 已获取音频 URL'
    });
    result.steps.push({
      step: 4,
      name: '解析音频地址',
      status: 'success',
      message: `URL: ${audioUrl}`
    });

    // 步骤 5：下载并检查文件大小（溯源：dart step 5，<1KB 记 warning）
    try {
      const tempPath = await downloadFile({
        url: audioUrl,
        timeout: ENV.timeouts.ttsDownload
      });
      let fileSize = 0;
      try {
        fileSize = wx.getFileSystemManager().statSync(tempPath).size || 0;
      } catch (error) {
        fileSize = 0;
      }
      result.steps.push({
        step: 5,
        name: '下载并写入文件',
        status: fileSize < 1024 ? 'warning' : 'success',
        message: fileSize < 1024
          ? '警告：音频文件太小 (<1KB)，可能是错误响应'
          : `成功写入: 临时文件 ${fileSize} 字节`
      });
      try {
        wx.getFileSystemManager().unlinkSync(tempPath);
      } catch (error) {
        // 临时文件由系统回收，忽略清理失败
      }
    } catch (error) {
      result.steps.push({
        step: 5,
        name: '下载并写入文件',
        status: 'error',
        message: `写入文件失败: ${formatUnknownError(error)}`
      });
    }

    result.success = true;
    result.message = 'TTS 服务器连接成功！';
    return result;
  } catch (error) {
    const raw = formatUnknownError(error);
    const httpMatch = raw.match(/HTTP (\d{3})/);
    if (httpMatch) {
      const code = Number(httpMatch[1]);
      result.steps.push({
        step: 3,
        name: 'HTTP 请求',
        status: 'error',
        message: `服务器返回错误: ${code}`
      });
      result.statusCode = code;
      result.message = ERROR_MESSAGES.serverErrorCode(code);
    } else if (raw.indexOf('timeout') >= 0 || raw.indexOf('超时') >= 0) {
      result.steps.push({
        step: 3,
        name: 'HTTP 请求',
        status: 'error',
        message: `请求超时: ${raw}`
      });
      result.message = ERROR_MESSAGES.requestTimeout;
    } else if (raw.indexOf('downloadFile') >= 0 || raw.indexOf('download HTTP') >= 0) {
      result.steps.push({
        step: 3,
        name: 'HTTP 请求',
        status: 'error',
        message: `网络错误: ${raw}`
      });
      result.message = ERROR_MESSAGES.connectTimeout;
    } else {
      result.steps.push({
        step: 3,
        name: 'HTTP 请求',
        status: 'error',
        message: `未知错误: ${raw}`
      });
      result.message = `测试失败: ${raw}`;
    }
    return result;
  }
}

module.exports = { testConnection, ERROR_MESSAGES, TEST_TEXT };
