# 微信小程序实验归档

> 归档分支：`archive/miniprogram-2026-11`
> 基线：`origin/yueyou_test`（`v1.1.3+5`）
> 状态：实验原型，未发布，未真机验证，不进入发布线。

## 归档内容

- `miniprogram/`：微信原生小程序初版代码。
- `tests/miniprogram/`：66 项纯逻辑断言。
- [`PORT.md`](PORT.md)：移植范围、平台差异和测试边界。
- [`LAUNCH_BLOCKERS.md`](LAUNCH_BLOCKERS.md)：代码、资质、域名和真机阻塞。
- [`ARCHIVE_LOG.md`](ARCHIVE_LOG.md)：实验工作与封存记录。

## 已知运行阻塞

- `app.js` 启动入口调用不存在的 `bookService.loadCatalog()`，会抛出 `TypeError`。
- TTS 缺少 URL 的错误分支把字符串常量当作函数调用，会抛出 `TypeError`。
- 微信开发者工具、真机音频、后台播放和完整页面链路均未验证。
- AppID、阅读类目资质、合法域名和 OSS 访问策略未解决。

本归档只用于保留技术实验，不应作为发布、部署或继续扩展的基线。
