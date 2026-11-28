// 阅游微信小程序入口。
// 溯源：对应 Flutter 版 lib/main.dart 的应用启动与全局初始化。
App({
  onLaunch() {
    const { bookService } = require('./services/book_service.js');
    // 溯源：对应 README「目录先行」——启动时拉取西游记目录，异常降级内置常量。
    bookService.loadCatalog().catch(() => {});
  }
});
