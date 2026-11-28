// md5 实现回归：与 Node crypto 逐字节对照。
// 溯源：miniprogram/utils/md5.js 服务于 handler_tts.go 的 md5(text+voice) 缓存键规则。
const { MINIPROGRAM_ROOT, oracleMd5, createAssert } = require('./helpers.js');
const { md5 } = require(`${MINIPROGRAM_ROOT}/utils/md5.js`);

const assert = createAssert();

const CASES = [
  '',
  'abc',
  '西游记',
  'zh-CN-XiaoxiaoNeural',
  '灵根育孕源流出 心性修持大道生',
  'x'.repeat(3000)
];

CASES.forEach((text) => {
  assert.equal(md5(text), oracleMd5(text), `md5(${JSON.stringify(text.slice(0, 12))}...)`);
});

process.exitCode = assert.summary('md5.test') ? 0 : 1;
