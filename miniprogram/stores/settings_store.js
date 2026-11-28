// 全局设置存储。键名与默认值和 Flutter 版严格对齐。
// 溯源：lib/features/settings/providers/settings_provider.dart + lib/core/database/storage_service.dart
// （storage_service.dart:20-31 键名；259-294 默认值；settings_provider.dart:42-53 音色白名单校验）。
const { get, set } = require('../utils/storage.js');

// 溯源：settings_provider.dart 音色白名单，须与 server/handler_tts.go allowedVoices 同步。
const VOICE_WHITELIST = [
  'zh-CN-XiaoxiaoNeural',
  'zh-CN-YunxiNeural',
  'zh-CN-YunjianNeural',
  'zh-CN-XiaoyiNeural',
  'zh-CN-XiaomengNeural'
];

const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';

// 溯源：storage_service.dart 各 getSetting* 的默认值。
const settings = {
  sound: true,          // setting_sound
  storyTts: true,       // setting_story_tts
  voice: DEFAULT_VOICE, // setting_voice
  idleTimeout: 1,       // setting_idle_timeout
  ttsRate: 1.0,         // setting_tts_rate
  ambientVol: 0.5,      // 溯源：storage_service.dart:279 默认 0.5
  ambientEnabled: true, // 溯源：storage_service.dart:284 默认 true
  ambientStyle: 'wuxia' // setting_ambient_style
};

let loaded = false;

function load() {
  if (loaded) {
    return settings;
  }
  settings.sound = get('setting_sound', true);
  settings.storyTts = get('setting_story_tts', true);
  settings.voice = get('setting_voice', DEFAULT_VOICE);
  // 溯源：settings_provider.dart:42-53 无效音色回退默认
  if (VOICE_WHITELIST.indexOf(settings.voice) === -1) {
    settings.voice = DEFAULT_VOICE;
  }
  settings.idleTimeout = get('setting_idle_timeout', 1);
  settings.ttsRate = get('setting_tts_rate', 1.0);
  settings.ambientVol = get('setting_ambient_vol', 0.5);
  settings.ambientEnabled = get('setting_ambient_enabled', false);
  settings.ambientStyle = get('setting_ambient_style', 'wuxia');
  loaded = true;
  return settings;
}

// 溯源：settings_provider.dart 各 set* 方法 = 改内存 + 落盘。
// 驼峰键转下划线：storyTts -> setting_story_tts、ambientVol -> setting_ambient_vol。
function saveSetting(key, value) {
  settings[key] = value;
  const storageKey = `setting_${key.replace(/([A-Z])/g, '_$1').toLowerCase()}`;
  set(storageKey, value);
}

function setVoice(voice) {
  // 溯源：settings_provider.dart:69-81 setVoice 白名单校验
  const valid = VOICE_WHITELIST.indexOf(voice) !== -1 ? voice : DEFAULT_VOICE;
  saveSetting('voice', valid);
  return valid;
}

module.exports = { load, saveSetting, setVoice, VOICE_WHITELIST, DEFAULT_VOICE };
