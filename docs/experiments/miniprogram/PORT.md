# 阅游微信小程序移植实验文档

> 状态：实验原型，2026-11-29 封存；不是可发布版本。
> 定位：将 Flutter 版**默认行为**移植为微信原生小程序，用于技术验证。
> 代码位置：`miniprogram/`。Flutter 工程不受影响。
> 已知问题：启动入口与 TTS 异常分支存在 `TypeError`，微信开发者工具和真机均未验证。

## 一、运行方式

1. 微信开发者工具 → 导入项目 → 选择本仓库的 `miniprogram/` 目录
2. AppID 使用 `touristappid`（体验模式）；正式发布前替换为真实 AppID
3. 本地启动 Go 服务（`server/yueyou-server.exe`，监听 8081），开发阶段在
   开发者工具勾选「不校验合法域名」
4. 试听章节需保证 `http://localhost:8081` 可访问；章节与音频下载走服务端
   派发的 OSS/CDN 地址

## 二、目录结构

```
miniprogram/
├── app.js / app.json / app.wxss      # 入口与全局设计 Token
├── config/env.js                     # 服务地址与超时（对齐 tts_config.dart）
├── constants/book_constants.js       # 西游记 100 回标题（离线降级）
├── services/
│   ├── book_service.js               # 目录先行 + 分章三级缓存
│   ├── tts_engine_service.js         # 播放内核（队列/哨兵/重试/强缓存）
│   ├── tts_cache.js                  # mp3 磁盘缓存（md5 键 + LRU 100MB）
│   └── tts_diagnostics.js            # 五步链路自检
├── features/game_2048/               # 2048 纯逻辑引擎 + 音效
├── stores/settings_store.js          # 设置持久化（键名与 Flutter 一致）
├── pages/                            # dashboard / reader / chapters / game / settings
└── utils/                            # request / storage / md5
```

测试：`tests/miniprogram/`（仓库根目录，不进入小程序包）。
运行：`node tests/miniprogram/run_all.js`。

## 三、服务端契约（1:1 沿用）

| 能力 | 请求 | 响应 |
| :--- | :--- | :--- |
| 目录 | `GET /api/v1/book/catalog?bookId=xiyouji` | `{status, chapters:[{title,lineIndex}]}` |
| 章节 | `POST /api/v1/book/chapter {bookId, chapterIndex}` | `{status, url}` → GET 下载 UTF-8 正文 |
| TTS | `POST /api/v1/tts {text, voice}` | `{status, url}` → GET 下载 mp3 |

音色白名单：`zh-CN-XiaoxiaoNeural / Yunxi / Yunjian / Xiaoyi / XiaomengNeural`。
与 `server/handler_tts.go`、`settings_provider.dart` 三方同步。

## 四、音频强缓存（用户核心诉求）

- 缓存键：`md5(text + voice)`，与服务端 OSS 对象键 `cache/<hash>.mp3` 完全一致
  （溯源 `server/handler_tts.go`）
- 播放链路：**先查本地缓存 → 命中零网络请求** → 未命中才 POST + 下载并固化
- 存储位置：`USER_DATA_PATH/tts_cache/<hash>.mp3`，索引持久化在
  `tts_cache_index`
- 容量策略：LRU，上限 100MB；索引指向的文件被系统清理时自动剔除脏索引
- 设置页提供缓存条数/占用展示与一键清除

## 五、1:1 移植纪律

- 所有核心算法、颜色、时长、文案旁强制 `// 溯源：对应 [dart文件] 的 [功能/数值]`
- 视觉 Token 一律来自 `app.wxss`（溯源 `cyber_colors.dart` /
  `cyber_dimensions.dart`），页面禁止新增色值字面量
- 存储键与默认值与 `storage_service.dart` 一致：
  `setting_sound`、`setting_story_tts`、`setting_voice`、`setting_idle_timeout`、
  `setting_tts_rate`、`current_chapter_index`、`reading_records`、`local_save_data`、
  `bestScore_premium` 等

## 六、平台差异（不可直译项）

| Flutter 能力 | 小程序方案 | 说明 |
| :--- | :--- | :--- |
| `flutter_tts` 系统朗读降级 | 重试耗尽后 Toast 提示 | 小程序无系统 TTS API |
| Rive 动画 | 静态/TODO（默认关闭的 XIAOYO 子系统） | 无小程序运行时；Flutter 侧 .riv 母版也未定稿 |
| 本地 txt 导入 | 未移植（本期书城仅西游记） | `wx.chooseMessageFile` 体验与限制不同 |
| 应用内热更新 | 小程序 `UpdateManager` | 自有更新服务不适用 |
| 外链隐私政策 | 复制链接 | `web-view` 需业务域名 |
| 棋盘 Matrix4 倾斜 | CSS transform 约 5° | 视觉等价映射 |
| 后台播放 | 需 `BackgroundAudioManager`（待接入） | 当前 InnerAudioContext 前台播放 |
| `wakelock_plus` 屏幕保活 | `wx.setKeepScreenOn` | 由播放状态机驱动（playing/buffering 申请） |
| `url_launcher` 外链 | 复制链接 | `web-view` 需业务域名 |

## 七、测试覆盖

`node tests/miniprogram/run_all.js` 覆盖 66 项纯逻辑断言：

- MD5 实现与 Node crypto 逐字节对照（UTF-8 中文、长文本）
- TTS 缓存键规则、存取回路、脏索引清理、LRU 淘汰、清空
- 2048 引擎：滑动合并、单轮单次合并、0.9/0.1 生成概率、Combo 归零与保留、
  无位移判定、二重序列化落盘
- 设置键名推导与音色白名单回退
- 书源目录离线降级、章节文件缓存路径（三位补零）、内存命中零请求
- TTS 五步链路自检：成功链路与 5xx 失败链路

以上测试不覆盖 `App.onLaunch`、页面启动、阅读页交互和完整 TTS 播放状态机；
`node --check` 只能检查语法，不能证明小程序可启动。

## 八、未纳入本期（Flutter 侧默认关闭的阶段性能力）

以下在 Flutter 中均由 FeatureFlag 默认关闭，不属于「默认行为」：
`READING_FIRST_SHELL_ENABLED` 三根导航壳、`XIAOYO_VALUE_SYSTEM_ENABLED`
价值系统、`COMMERCE_PREVIEW_ENABLED` 商业预览、`XIAOYO_3D_ENABLED`。

## 九、上线前置

见 [`LAUNCH_BLOCKERS.md`](LAUNCH_BLOCKERS.md)。
