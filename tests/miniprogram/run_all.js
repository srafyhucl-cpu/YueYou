// 统一测试入口：node tests/miniprogram/run_all.js
const { spawnSync } = require('child_process');
const path = require('path');

const suites = [
  'md5.test.js',
  'tts_cache.test.js',
  'game_engine.test.js',
  'settings_store.test.js',
  'book_service.test.js',
  'tts_diagnostics.test.js'
];

let failed = 0;
suites.forEach((suite) => {
  const result = spawnSync(process.execPath, [path.join(__dirname, suite)], {
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    failed += 1;
  }
});

console.log(failed === 0 ? '\n全部测试通过' : `\n${failed} 个套件失败`);
process.exit(failed === 0 ? 0 : 1);
