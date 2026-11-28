// 西游记书源服务：目录先行 + 分章懒加载 + 三级缓存（内存 → 本地文件 → 网络）。
// 溯源：对应 Flutter 版 lib/features/library/services/default_book_service.dart
// 与 server/handler_book.go 契约；章节正文为 UTF-8
// （default_book_service.dart:362 utf8.decode allowMalformed: true）。
const ENV = require('../config/env.js');
const { request, downloadFile } = require('../utils/request.js');
const { get, set } = require('../utils/storage.js');
const { BookConstants } = require('../constants/book_constants.js');

const CATALOG_KEY = 'book_catalog_xiyouji';

// 三级缓存第一级：内存章节正文，Map<chapterIndex, string>
const memoryChapters = new Map();

function getFsm() {
  return wx.getFileSystemManager();
}

function chapterDir() {
  return `${wx.env.USER_DATA_PATH}/books/xiyouji`;
}

function chapterFilePath(chapterIndex) {
  // 溯源：server/handler_book.go —— chapterIndex 0-based，文件名 1-based 三位补零。
  const name = String(chapterIndex + 1).padStart(3, '0');
  return `${chapterDir()}/${name}.txt`;
}

function ensureDir(dirPath) {
  const fsm = getFsm();
  try {
    fsm.accessSync(dirPath);
  } catch (e) {
    fsm.mkdirSync(dirPath, true);
  }
}

// 目录先行：启动时拉取 100 章目录，网络异常时降级内置常量。
async function loadCatalog() {
  const cached = get(CATALOG_KEY, null);
  if (cached && Array.isArray(cached.chapters) && cached.chapters.length > 0) {
    return cached.chapters;
  }
  try {
    const res = await request({
      url: `${ENV.serverBase}/api/v1/book/catalog?bookId=xiyouji`,
      timeout: ENV.timeouts.bookApi
    });
    if (res && res.status === 'success' && Array.isArray(res.chapters)) {
      set(CATALOG_KEY, { chapters: res.chapters });
      return res.chapters;
    }
    throw new Error('catalog status error');
  } catch (e) {
    // 离线降级：BookConstants.xiyoujiChapterTitles（100 回标题）
    return BookConstants.xiyoujiChapterTitles.map((title) => ({ title, lineIndex: 0 }));
  }
}

function readLocalChapter(chapterIndex) {
  try {
    const text = getFsm().readFileSync(chapterFilePath(chapterIndex), 'utf-8');
    if (text && text.length > 0) {
      return text;
    }
  } catch (e) {
    // 未命中本地文件缓存
  }
  return null;
}

// 按需下载章节正文，影子预读由阅读页自行触发。
async function fetchChapterText(chapterIndex) {
  const res = await request({
    url: `${ENV.serverBase}/api/v1/book/chapter`,
    method: 'POST',
    data: { bookId: 'xiyouji', chapterIndex },
    timeout: ENV.timeouts.bookApi
  });
  if (!res || res.status !== 'success' || !res.url) {
    throw new Error('章节地址派发失败');
  }
  const tempPath = await downloadFile({ url: res.url, timeout: ENV.timeouts.bookCdn });
  const fsm = getFsm();
  const text = fsm.readFileSync(tempPath, 'utf-8');
  if (!text || text.length === 0) {
    throw new Error('章节内容为空');
  }
  // 落盘本地文件缓存
  try {
    ensureDir(chapterDir());
    fsm.writeFileSync(chapterFilePath(chapterIndex), text, 'utf-8');
  } catch (e) {
    // 缓存写失败不阻塞阅读
  }
  memoryChapters.set(chapterIndex, text);
  return text;
}

async function loadChapter(chapterIndex) {
  if (memoryChapters.has(chapterIndex)) {
    return memoryChapters.get(chapterIndex);
  }
  const local = readLocalChapter(chapterIndex);
  if (local) {
    memoryChapters.set(chapterIndex, local);
    return local;
  }
  return fetchChapterText(chapterIndex);
}

module.exports = { loadCatalog, loadChapter, BookConstants };
