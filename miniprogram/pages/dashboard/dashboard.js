// 主仪表盘。视觉溯源：dashboard_screen.dart:98-110 背景径向渐变、
// _buildTopNavigation 顶部导航。
// 结构适配说明：Flutter 版将 SquareBoard/TeleprompterView/PlayerConsole 内嵌
// 同屏组合；小程序雏形按页面导航习惯拆分入口，视觉 token 保持 1:1。
const storage = require('../../utils/storage.js');

// 溯源：storage_service.dart:28 _kHasAgreedPrivacy = 'has_agreed_privacy'。
const PRIVACY_AGREED_KEY = 'has_agreed_privacy';

Page({
  data: {
    appTitle: '阅游',           // 溯源：README 项目名
    appSubtitle: '赛博朋克沉浸式小说听读器',
    version: 'v1.1.0',          // 溯源：pubspec.yaml version: 1.1.0+2
    entries: [
      { key: 'reader', title: '继续听读', subtitle: '西游记 · 云端神经语音', url: '/pages/reader/reader' },
      { key: 'chapters', title: '章节目录', subtitle: '一百回 · 正序倒序', url: '/pages/chapters/chapters' },
      { key: 'game', title: '2048 挑战', subtitle: 'Combo 连击 · 霓虹方块', url: '/pages/game/game' },
      { key: 'settings', title: '神经系统配置', subtitle: '音色 · 音效 · 缓存', url: '/pages/settings/settings' }
    ],
    // 溯源：privacy_agreement_modal.dart —— 首次启动强制展示，不可跳过。
    showPrivacy: false
  },

  onLoad() {
    // 溯源：main.dart 隐私前置拦截：同意后才执行初始化。
    // 本页初始化仅展示入口，目录加载在 app.js 中已触发，因此先判断再决定弹窗。
    if (!storage.get(PRIVACY_AGREED_KEY, false)) {
      this.setData({ showPrivacy: true });
    }
  },

  onAgreePrivacy() {
    // 溯源：storage_service.dart:301 setHasAgreedPrivacy(true)
    storage.set(PRIVACY_AGREED_KEY, true);
    this.setData({ showPrivacy: false });
  },

  onDeclinePrivacy() {
    // 溯源：privacy_agreement_modal.dart _DeclineButton → SystemNavigator.pop()
    // 平台映射：小程序退出用 wx.exitMiniProgram。
    wx.exitMiniProgram({});
  },

  onOpenFullPolicy() {
    // 溯源：app_info_config.dart privacyPolicyUrl 默认值。
    // 平台差异：web-view 需业务域名，先复制链接。
    wx.setClipboardData({
      data: 'https://hclstudio.cn/privacy',
      success() {
        wx.showToast({ title: '链接已复制', icon: 'none' });
      }
    });
  },

  onEntryTap(e) {
    const url = e.currentTarget.dataset.url;
    wx.navigateTo({ url });
  }
});
