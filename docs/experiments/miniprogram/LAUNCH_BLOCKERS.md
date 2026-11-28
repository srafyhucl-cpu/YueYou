# 阅游微信小程序上线阻塞清单

> 状态：实验原型，2026-11-29 封存；不是可发布版本。
> 代码侧已完成默认行为的初版移植，但存在启动级缺陷且未做真机验证；
> 以下事项同时依赖代码修复、账号、资质或外部服务。

## P0 — 不解决无法发布

1. **AppID**：当前 `project.config.json` 为 `touristappid`。需注册小程序账号
   并替换；同时确认主体（个人主体对「阅读-小说」类目限制更严）。
2. **类目资质**：微信「阅读 > 小说」类目通常要求出版/网络文学相关资质。
   需先在小程序后台确认可开类目与所需材料，这是最可能的一票否决项。
3. **合法域名**：
   - `request` 合法域名：业务服务器（当前 `localhost:8081` 仅开发）
   - `downloadFile` 合法域名：OSS/CDN 域名
   - 全部要求 HTTPS + ICP 备案；需确认现网域名是否满足
4. **OSS 访问 403**：本地直连
   `general-storage.oss-cn-beijing.aliyuncs.com/books/xiyouji/001.txt`
   返回 `AccessDenied`。需确认生产 `YUEYOU_OSS_PUB` 是 CDN 域名还是桶域名、
   桶 ACL/Referer 策略，否则章节与音频下载会失败。
5. **启动入口崩溃**：`app.js` 解构了不存在的 `bookService`，`onLaunch` 调用
   `bookService.loadCatalog()` 时抛出 `TypeError`。
6. **TTS 错误分支崩溃**：`ERROR_MESSAGES.ttsMissingUrl` 是字符串，却被当作函数调用；
   服务端返回缺少 URL 的响应时会抛出 `TypeError`。

## P1 — 发布前必须验证

1. **真机 UAT 清单**
   - 首章加载 → 播放 → 缓存命中（关网后重播已听句子应成功）
   - 弱网/服务端 5xx 降级提示
   - 章末自动续播与跨章进度恢复
   - 2048 滑动方向、合并音效、彩蛋 8 连击、切后台落盘
   - 设置项持久化（音色、音效、氛围音、静默暂停）
2. **后台播放**：如需锁屏/切后台继续听书，需接入
   `BackgroundAudioManager` 并配置 `requiredBackgroundModes`（当前未接）。
3. **隐私合规**：首次进入的隐私弹窗已 1:1 移植（`has_agreed_privacy` 落盘，
   拒绝即退出小程序）；发布前仍需在小程序后台填写《用户隐私保护指引》。
4. **包体积**：主包 2MB 限制；当前无大资源，但正式字体/图标需评估。

## P2 — 后续增强

1. XIAOYO 陪伴形象与价值系统（依赖原创 IP 母版定稿）
2. 本地 txt 导入（`wx.chooseMessageFile` + GBK 解码库 + 分块读取）
3. 环境音/静默暂停的真机音质与耗电调优（功能已移植：纯算法粉噪声 + 空闲计时）
4. 崩溃上报（`sentry-miniapp` 或微信 APM）
5. 包体积与启动性能专项（分包、按需注入）

## 已完成的代码侧验收

- 17+ JS 文件 `node --check` 全部通过
- `node tests/miniprogram/run_all.js`：66 项纯逻辑断言全部通过
- 强缓存链路、存储键一致性静态核验通过
- 未覆盖 `App.onLaunch`、页面启动、阅读页交互和完整 TTS 播放状态机
- 微信开发者工具与真机运行尚未执行（本机无法自动化）
