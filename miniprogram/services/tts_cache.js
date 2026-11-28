// TTS 音频强缓存：已听过的句子不再实时请求服务端。
// 缓存键规则与服务端 OSS 对象键一致：md5(text + voice)。
// 溯源：server/handler_tts.go —— objKey = "cache/" + md5(text + voice) + ".mp3"。
// 需求来源：2026-11-08 用户要求「直接把声音缓存，不再实时请求」。
const { md5 } = require('../utils/md5.js');
const { get, set } = require('../utils/storage.js');

const INDEX_KEY = 'tts_cache_index';

// 本地缓存总上限（字节）。微信用户文件目录总配额 200MB，预留系统空间。
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

// 进程内热缓存：Map<key, {path, size, at}>，避免每次播放都查索引。
const memIndex = new Map();
let indexLoaded = false;

function cacheDir() {
  return `${wx.env.USER_DATA_PATH}/tts_cache`;
}

function ensureDir(dirPath) {
  const fsm = wx.getFileSystemManager();
  try {
    fsm.accessSync(dirPath);
  } catch (e) {
    fsm.mkdirSync(dirPath, true);
  }
}

function loadIndex() {
  if (indexLoaded) {
    return;
  }
  const list = get(INDEX_KEY, []);
  if (Array.isArray(list)) {
    list.forEach((item) => memIndex.set(item.key, item));
  }
  indexLoaded = true;
}

function persistIndex() {
  set(INDEX_KEY, Array.from(memIndex.values()));
}

function audioKey(text, voice) {
  return md5(`${text}${voice}`);
}

// 命中返回本地文件路径，未命中返回 null。
function getCachedAudio(text, voice) {
  loadIndex();
  const key = audioKey(text, voice);
  const item = memIndex.get(key);
  if (!item) {
    return null;
  }
  try {
    wx.getFileSystemManager().accessSync(item.path);
    item.at = Date.now();
    persistIndex();
    return item.path;
  } catch (e) {
    // 索引在但文件已被系统清理：移除脏索引
    memIndex.delete(key);
    persistIndex();
    return null;
  }
}

function evictIfNeeded(fsm) {
  let total = 0;
  memIndex.forEach((item) => { total += item.size || 0; });
  if (total <= MAX_TOTAL_BYTES) {
    return;
  }
  // LRU：按 at 时间戳从旧到新淘汰
  const sorted = Array.from(memIndex.values()).sort((a, b) => a.at - b.at);
  for (const item of sorted) {
    if (total <= MAX_TOTAL_BYTES) {
      break;
    }
    try {
      fsm.unlinkSync(item.path);
    } catch (e) {
      // 文件可能已不存在
    }
    total -= item.size || 0;
    memIndex.delete(item.key);
  }
  persistIndex();
}

// 下载完成后调用：把临时 mp3 固化到用户目录并登记索引。
function putCachedAudio(text, voice, tempFilePath, sizeBytes) {
  loadIndex();
  const key = audioKey(text, voice);
  const fsm = wx.getFileSystemManager();
  ensureDir(cacheDir());
  const target = `${cacheDir()}/${key}.mp3`;
  try {
    fsm.saveFileSync(tempFilePath, target);
  } catch (e) {
    return null;
  }
  let size = sizeBytes || 0;
  if (!size) {
    try {
      size = fsm.statSync(target).size;
    } catch (e) {
      size = 0;
    }
  }
  memIndex.set(key, { key, path: target, size, at: Date.now() });
  persistIndex();
  evictIfNeeded(fsm);
  return target;
}

// 清空音频缓存（设置页「清除缓存」用）。
function clearCache() {
  const fsm = wx.getFileSystemManager();
  try {
    fsm.rmdirSync(cacheDir(), true);
  } catch (e) {
    // 目录不存在视为已清空
  }
  memIndex.clear();
  persistIndex();
}

function cacheStats() {
  loadIndex();
  let total = 0;
  let count = 0;
  memIndex.forEach((item) => {
    total += item.size || 0;
    count += 1;
  });
  return { count, totalBytes: total };
}

module.exports = { audioKey, getCachedAudio, putCachedAudio, clearCache, cacheStats };
