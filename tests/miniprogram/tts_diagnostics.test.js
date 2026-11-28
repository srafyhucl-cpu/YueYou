// 五步诊断回归：成功链路与服务器错误链路。
// 溯源：miniprogram/services/tts_diagnostics.js ↔ tts_diagnostics_service.dart。
const { MINIPROGRAM_ROOT, installWxStub, createAssert } = require('./helpers.js');

let httpStatus = 200;

installWxStub({
  request(options) {
    setTimeout(() => {
      if (httpStatus === 200) {
        options.success({
          statusCode: 200,
          data: { status: 'success', url: 'https://mock.oss/cache/test.mp3' }
        });
      } else {
        options.success({ statusCode: httpStatus, data: { status: 'error', message: 'boom' } });
      }
    }, 0);
  },
  downloadFile(options) {
    setTimeout(() => options.success({
      statusCode: 200,
      tempFilePath: '/mock/temp/tts_test.mp3'
    }), 0);
  },
  getFileSystemManager() {
    return {
      statSync() {
        return { size: 2048 };
      },
      unlinkSync() {}
    };
  }
});

const diagnostics = require(`${MINIPROGRAM_ROOT}/services/tts_diagnostics.js`);
const assert = createAssert();

(async () => {
  // 1. 成功链路：5 步全部产生，success=true
  httpStatus = 200;
  const okResult = await diagnostics.testConnection();
  assert.equal(okResult.success, true, '成功链路 success');
  assert.equal(okResult.steps.length, 5, '成功链路五步');
  assert.equal(okResult.steps[2].status, 'success', 'HTTP 步骤成功');
  assert.equal(okResult.steps[4].status, 'success', '下载步骤成功（>=1KB）');

  // 2. 服务器 500：success=false，错误码进入消息
  httpStatus = 500;
  const failResult = await diagnostics.testConnection();
  assert.equal(failResult.success, false, '失败链路 success=false');
  assert.ok(failResult.message.indexOf('500') >= 0, '错误码进入消息');
  assert.equal(failResult.steps[failResult.steps.length - 1].status, 'error', 'HTTP 步骤 error');

  process.exitCode = assert.summary('tts_diagnostics.test') ? 0 : 1;
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
