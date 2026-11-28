// 书源服务回归：目录离线降级、章节文件缓存路径与三级缓存。
// 溯源：miniprogram/services/book_service.js ↔ default_book_service.dart/handler_book.go。
const { MINIPROGRAM_ROOT, installWxStub, createAssert } = require('./helpers.js');

const backing = new Map();
const writtenFiles = new Map();
let requestCount = 0;
let downloadCount = 0;

installWxStub({
  request(options) {
    requestCount += 1;
    if (options.url.indexOf('/api/v1/book/catalog') >= 0) {
      // 模拟网络失败 → 降级 BookConstants
      setTimeout(() => options.fail && options.fail({ errMsg: 'request:fail mock' }), 0);
    } else if (options.url.indexOf('/api/v1/book/chapter') >= 0) {
      setTimeout(() => options.success && options.success({
        statusCode: 200,
        data: { status: 'success', url: 'https://mock.oss/books/xiyouji/001.txt' }
      }), 0);
    }
  },
  downloadFile(options) {
    downloadCount += 1;
    setTimeout(() => options.success && options.success({
      statusCode: 200,
      tempFilePath: '/mock/temp/001.txt'
    }), 0);
  },
  getFileSystemManager() {
    return {
      accessSync() {
        throw new Error('not exist');
      },
      mkdirSync() {},
      readFileSync(p) {
        if (p === '/mock/temp/001.txt') {
          return '第一回正文';
        }
        throw new Error('no file');
      },
      writeFileSync(p, content) {
        writtenFiles.set(p, content);
      }
    };
  }
});

const bookService = require(`${MINIPROGRAM_ROOT}/services/book_service.js`);
const assert = createAssert();

(async () => {
  // 1. 目录离线降级：100 回标题
  const catalog = await bookService.loadCatalog();
  assert.equal(catalog.length, 100, '降级目录 100 章');
  assert.ok(catalog[0].title.indexOf('第一回') === 0, '第一章标题');

  // 2. 首次加载章节：POST 派发 → 下载 → 落盘
  const textA = await bookService.loadChapter(0);
  assert.equal(textA, '第一回正文', '章节正文');
  assert.equal(requestCount, 2, '目录+章节共两次请求');
  assert.equal(downloadCount, 1, '一次下载');
  assert.ok(writtenFiles.has('/mock/user-data/books/xiyouji/001.txt'), '缓存路径三位补零');
  assert.equal(writtenFiles.get('/mock/user-data/books/xiyouji/001.txt'), '第一回正文', '落盘内容');

  // 3. 二次加载：内存命中，零新增网络请求
  const textB = await bookService.loadChapter(0);
  assert.equal(textB, '第一回正文', '二次读取一致');
  assert.equal(requestCount, 2, '内存命中零请求');
  assert.equal(downloadCount, 1, '内存命中零下载');

  process.exitCode = assert.summary('book_service.test') ? 0 : 1;
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
