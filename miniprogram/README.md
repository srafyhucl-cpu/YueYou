# 阅游微信小程序实验原型

> 状态：2026-11-29 封存的实验原型，不是可发布版本。

本目录将阅游 Flutter 版的默认行为移植到微信原生小程序，用于验证跨端复刻可行性。
它不属于 `yueyou_test` 发布线，也不会自动进入 Flutter CI。

## 已知阻塞

- `app.js` 启动入口调用不存在的 `bookService.loadCatalog()`，会抛出 `TypeError`。
- TTS 缺少 URL 的错误分支把字符串常量当作函数调用，会抛出 `TypeError`。
- 微信开发者工具、真机音频、后台播放和完整页面链路均未验证。
- AppID、阅读类目资质、合法域名和 OSS 访问策略未解决。

## 测试边界

```bash
node tests/miniprogram/run_all.js
```

当前 66 项断言只覆盖 MD5、缓存、2048、设置、书籍服务和诊断等纯逻辑，
不覆盖 `App.onLaunch`、页面启动、阅读页交互或完整 TTS 播放状态机。

详细说明见 [`PORT.md`](../docs/experiments/miniprogram/PORT.md) 与
[`LAUNCH_BLOCKERS.md`](../docs/experiments/miniprogram/LAUNCH_BLOCKERS.md)。
