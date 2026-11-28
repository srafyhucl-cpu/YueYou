// 设置页。1:1 移植 lib/features/settings/presentation/screens/settings_screen.dart
// 的分组结构与 settings_texts.dart 文案。
const settingsStore = require('../../stores/settings_store.js');
const { clearCache, cacheStats } = require('../../services/tts_cache.js');
const { testConnection } = require('../../services/tts_diagnostics.js');
const {
  ambientService
} = require('../../services/ambient_service.js');
const storage = require('../../utils/storage.js');

// 溯源：settings_texts.dart:90-98 音色显示名
const VOICE_LABELS = {
  'zh-CN-XiaoxiaoNeural': '晓晓 (温柔)',
  'zh-CN-YunxiNeural': '云溪 (阳光)',
  'zh-CN-YunjianNeural': '云健 (稳重)',
  'zh-CN-XiaoyiNeural': '晓伊 (知性)',
  'zh-CN-XiaomengNeural': '晓梦 (活泼)'
};

// 溯源：settings_texts.dart ambientStyleWuxia / ambientStyleWarm。
const AMBIENT_STYLES = [
  { value: 'wuxia', label: '江湖风云 (深沉)' },
  { value: 'warm', label: '围炉夜话 (温馨)' }
];

// 溯源：settings_screen.dart:185-195 的 _ChoiceSelector 选项与 settings_texts.dart 文案。
const IDLE_TIMEOUT_OPTIONS = [
  { value: 0, label: '永不' },
  { value: 1, label: '1m' },
  { value: 5, label: '5m' },
  { value: 10, label: '10m' },
  { value: 20, label: '20m' },
  { value: 30, label: '30m' },
  { value: 60, label: '1h' }
];

function normalizeVolume(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0.5;
  return Math.min(1, Math.max(0, parsed));
}

function loadSettings() {
  const settings = settingsStore.load();
  // 溯源：storage_service.dart:284-285 getSettingAmbientEnabled 默认 true。
  // 平台差异：settings_store.js 缺省读取为 false；该文件不在本次写入范围，
  // 因而只在“键完全缺失”时按 Flutter 默认值兼容，显式 false 不受影响。
  if (storage.get('setting_ambient_enabled', null) === null) {
    settings.ambientEnabled = true;
  }
  return settings;
}

Page({
  data: {
    screenTitle: '神经系统配置',          // 溯源：settings_texts.dart screenTitle
    ttsSectionTitle: '语音播报 (TTS)',     // 溯源：settings_texts.dart ttsSectionTitle
    autoReadTitle: '自动朗读',             // 溯源：settings_texts.dart autoReadTitle
    autoReadSubtitle: '接入神经链路，自动播报小说文本',
    voiceLabel: '核心音色',                // 溯源：settings_texts.dart voiceLabel
    voiceHint: '💡 提示：若音色生硬，请在系统设置中下载高品质语音包。',
    ambientSectionTitle: '意境氛围',       // 溯源：settings_texts.dart ambientSectionTitle
    ambientSoundTitle: '背景氛围音',       // 溯源：settings_texts.dart ambientSoundTitle
    ambientSoundSubtitle: '注入沉浸式白噪声，屏蔽外界干扰', // 溯源：settings_texts.dart ambientSoundSubtitle
    ambientStyleLabel: '意境风格',         // 溯源：settings_texts.dart ambientStyleLabel
    ambientVolumeLabel: '输出增益',        // 溯源：settings_texts.dart ambientVolumeLabel
    powerSectionTitle: '省电管理',         // 溯源：settings_texts.dart powerSectionTitle
    idleTimeoutLabel: '静默暂停 (无操作自动停止)', // 溯源：settings_texts.dart idleTimeoutLabel
    soundSectionTitle: '系统音效',         // 溯源：settings_texts.dart systemSoundSectionTitle
    mergeSoundTitle: '方块合并音效',
    mergeSoundSubtitle: '2048 核心交互音频反馈',
    cacheSectionTitle: '语音缓存管理',     // 新增组：2026-11-08 用户要求音频强缓存
    privacySectionTitle: '隐私与合规',     // 溯源：settings_texts.dart privacyComplianceTitle
    privacyPolicyTitle: '隐私政策',
    privacyPolicySubtitle: '查看数据存储、TTS 云端合成与权限使用说明',
    ttsTestButtonLabel: '执行系统自检 (TTS Test)',   // 溯源：settings_texts.dart ttsTestButtonLabel
    ttsTestingLabel: '正在进行神经链路诊断...',       // 溯源：settings_texts.dart ttsTestingLabel
    ttsTestSuccessTitle: '链路诊断报告：通畅',        // 溯源：settings_texts.dart ttsTestSuccessTitle
    ttsTestFailureTitle: '链路诊断报告：故障',        // 溯源：settings_texts.dart ttsTestFailureTitle
    isTesting: false,
    voiceNames: [],
    voiceIndex: 0,
    storyTts: true,
    ambientEnabled: true,
    ambientStyle: 'wuxia',
    ambientStyles: AMBIENT_STYLES,
    ambientVol: 0.5,
    ambientVolPercent: '50%',
    idleTimeout: 1,
    idleOptions: IDLE_TIMEOUT_OPTIONS,
    sound: true,
    cacheCount: 0,
    cacheSizeText: '0 MB'
  },

  onLoad() {
    const settings = loadSettings();
    const voiceNames = Object.keys(VOICE_LABELS).map((k) => VOICE_LABELS[k]);
    const voiceIndex = Math.max(0, Object.keys(VOICE_LABELS).indexOf(settings.voice));
    const ambientVol = normalizeVolume(settings.ambientVol);
    ambientService.init();
    ambientService.configure({
      enabled: settings.ambientEnabled,
      volume: ambientVol,
      style: settings.ambientStyle
    });
    this.setData({
      voiceNames,
      voiceIndex,
      storyTts: settings.storyTts,
      ambientEnabled: settings.ambientEnabled,
      ambientStyle: settings.ambientStyle,
      ambientVol,
      ambientVolPercent: `${Math.round(ambientVol * 100)}%`,
      idleTimeout: Number(settings.idleTimeout),
      sound: settings.sound
    });
    this.refreshCacheStats();
  },

  onShow() {
    this.refreshCacheStats();
  },

  refreshCacheStats() {
    const { count, totalBytes } = cacheStats();
    const mb = (totalBytes / (1024 * 1024)).toFixed(1);
    this.setData({ cacheCount: count, cacheSizeText: `${mb} MB` });
  },

  onAutoReadChange(e) {
    settingsStore.saveSetting('storyTts', e.detail.value);
    this.setData({ storyTts: e.detail.value });
  },

  onSoundChange(e) {
    settingsStore.saveSetting('sound', e.detail.value);
    this.setData({ sound: e.detail.value });
  },

  onVoiceChange(e) {
    const keys = Object.keys(VOICE_LABELS);
    const saved = settingsStore.setVoice(keys[e.detail.value]);
    this.setData({ voiceIndex: keys.indexOf(saved) });
  },

  onAmbientToggle(e) {
    const enabled = Boolean(e.detail.value);
    // 溯源：settings_provider.dart setAmbientEnabled + settings_screen.dart:154-157。
    settingsStore.saveSetting('ambientEnabled', enabled);
    ambientService.setEnabled(enabled).catch(() => {});
    this.setData({ ambientEnabled: enabled });
  },

  onAmbientStyleTap(e) {
    const style = e.currentTarget.dataset.value;
    // 溯源：settings_provider.dart setAmbientStyle + settings_screen.dart:168-171。
    settingsStore.saveSetting('ambientStyle', style);
    ambientService.setStyle(style).catch(() => {});
    this.setData({ ambientStyle: style });
  },

  onAmbientVolumeChanging(e) {
    this._applyAmbientVolume(e.detail.value);
  },

  onAmbientVolumeChange(e) {
    this._applyAmbientVolume(e.detail.value);
  },

  _applyAmbientVolume(rawValue) {
    const value = normalizeVolume(rawValue);
    // 溯源：settings_provider.dart setAmbientVol + settings_screen.dart:774-777。
    settingsStore.saveSetting('ambientVol', value);
    ambientService.setVolume(value).catch(() => {});
    this.setData({
      ambientVol: value,
      ambientVolPercent: `${Math.round(value * 100)}%`
    });
  },

  onIdleTimeoutTap(e) {
    const value = Number(e.currentTarget.dataset.value);
    // 溯源：settings_provider.dart setIdleTimeout + settings_screen.dart:196。
    settingsStore.saveSetting('idleTimeout', value);
    this.setData({ idleTimeout: value });
  },

  onClearCache() {
    clearCache();
    this.refreshCacheStats();
    wx.showToast({ title: '语音缓存已清除', icon: 'none' });
  },

  async onTestTts() {
    if (this.data.isTesting) {
      return;
    }
    this.setData({ isTesting: true });
    try {
      const result = await testConnection();
      this.setData({ isTesting: false });
      // 溯源：settings_screen.dart _TtsTestResultDialog —— 展示前 4 步
      // 名称与状态，成功/失败标题分别使用 ttsTestSuccessTitle/ttsTestFailureTitle。
      const lines = result.steps.slice(0, 4).map((step) => {
        const mark = step.status === 'success' ? '✓' : '✕';
        return `${mark} ${step.name}`;
      });
      if (result.message) {
        lines.push('');
        lines.push(result.message);
      }
      wx.showModal({
        title: result.success ? this.data.ttsTestSuccessTitle : this.data.ttsTestFailureTitle,
        content: lines.join('\n'),
        showCancel: false,
        confirmText: '了解'
      });
    } catch (error) {
      this.setData({ isTesting: false });
      wx.showToast({ title: '连通性测试未通过', icon: 'none' });
    }
  },

  onOpenPrivacy() {
    // 溯源：lib/core/config/app_info_config.dart privacyPolicyUrl 默认值。
    // 平台差异：小程序打开外链需 web-view 业务域名配置，雏形阶段复制链接。
    wx.setClipboardData({
      data: 'https://hclstudio.cn/privacy',
      success() {
        wx.showToast({ title: '链接已复制', icon: 'none' });
      }
    });
  }
});
