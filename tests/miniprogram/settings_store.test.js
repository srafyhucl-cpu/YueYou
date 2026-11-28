// 设置存储回归：键名推导、音色白名单回退。
// 溯源：miniprogram/stores/settings_store.js ↔ storage_service.dart/settings_provider.dart。
const { MINIPROGRAM_ROOT, installWxStub, createAssert } = require('./helpers.js');

const { wx } = installWxStub();
const settingsStore = require(`${MINIPROGRAM_ROOT}/stores/settings_store.js`);

const assert = createAssert();

// 1. 驼峰键转下划线存储键
settingsStore.saveSetting('storyTts', false);
assert.equal(wx.getStorageSync('setting_story_tts'), false, 'storyTts 键名');
settingsStore.saveSetting('ambientVol', 0.7);
assert.equal(wx.getStorageSync('setting_ambient_vol'), 0.7, 'ambientVol 键名');
settingsStore.saveSetting('sound', true);
assert.equal(wx.getStorageSync('setting_sound'), true, 'sound 键名');

// 2. 白名单外音色回退默认
const saved = settingsStore.setVoice('en-US-FakeNeural');
assert.equal(saved, 'zh-CN-XiaoxiaoNeural', '非法音色回退');
assert.equal(wx.getStorageSync('setting_voice'), 'zh-CN-XiaoxiaoNeural', '回退后落盘');

// 3. 合法音色正常保存
const savedOk = settingsStore.setVoice('zh-CN-YunxiNeural');
assert.equal(savedOk, 'zh-CN-YunxiNeural', '合法音色保存');

process.exitCode = assert.summary('settings_store.test') ? 0 : 1;
