// TTS 强缓存回归：键规则、存取回路、LRU 淘汰。
// 溯源：miniprogram/services/tts_cache.js + server/handler_tts.go md5(text+voice)。
const { MINIPROGRAM_ROOT, oracleMd5, installWxStub, createAssert } = require('./helpers.js');

const files = new Map();
const sizes = new Map();
let accessFailSet = null;

installWxStub({
  getFileSystemManager() {
    return {
      accessSync(p) {
        if (accessFailSet && accessFailSet.has(p)) {
          throw new Error('no such file');
        }
        if (!files.has(p)) {
          throw new Error('no such file');
        }
      },
      mkdirSync() {},
      saveFileSync(tempPath, target) {
        files.set(target, `bytes:${tempPath}`);
      },
      statSync(p) {
        // LRU 用例统一把 tts_cache 下文件视为 60MB，便于触发 100MB 上限。
        return { size: p.indexOf('/tts_cache/') >= 0 ? 60 * 1024 * 1024 : (sizes.get(p) || 1) };
      },
      unlinkSync(p) {
        files.delete(p);
      },
      rmdirSync() {
        files.clear();
      }
    };
  }
});

const ttsCache = require(`${MINIPROGRAM_ROOT}/services/tts_cache.js`);
const assert = createAssert();

// 1. 键规则与服务端一致：md5(text + voice)
assert.equal(
  ttsCache.audioKey('第一回 正文', 'zh-CN-XiaoxiaoNeural'),
  oracleMd5('第一回 正文zh-CN-XiaoxiaoNeural'),
  'audioKey 规则'
);

// 2. 未命中 → 写入 → 命中
assert.ok(ttsCache.getCachedAudio('句子A', 'v1') === null, '初始未命中');
const stored = ttsCache.putCachedAudio('句子A', 'v1', '/tmp/a.mp3', 1024);
assert.ok(stored && stored.indexOf('.mp3') > 0, '固化路径返回');
assert.ok(ttsCache.getCachedAudio('句子A', 'v1') === stored, '写入后命中');

// 3. 脏索引自清理：文件被系统清除后返回 null 并移除索引
accessFailSet = new Set([stored]);
assert.ok(ttsCache.getCachedAudio('句子A', 'v1') === null, '脏索引返回 null');
accessFailSet = null;

// 4. LRU：总量超限时按 at 从旧到新淘汰（上限 100MB）
const p1 = ttsCache.putCachedAudio('大句1', 'v1', '/tmp/b1.mp3');
const p2 = ttsCache.putCachedAudio('大句2', 'v1', '/tmp/b2.mp3');
const p3 = ttsCache.putCachedAudio('大句3', 'v1', '/tmp/b3.mp3');
const statsAfter = ttsCache.cacheStats();
assert.ok(statsAfter.totalBytes <= 100 * 1024 * 1024, 'LRU 后总量不超限');
assert.ok(ttsCache.getCachedAudio('大句1', 'v1') === null, '最旧者被淘汰');
assert.ok(ttsCache.getCachedAudio('大句3', 'v1') === p3, '最新者保留');
assert.ok(p1 !== p3 && p2 !== p3, '路径互异');

// 5. clearCache 后全空
ttsCache.clearCache();
const statsCleared = ttsCache.cacheStats();
assert.equal(statsCleared.count, 0, '清空后计数');
assert.equal(statsCleared.totalBytes, 0, '清空后总量');

process.exitCode = assert.summary('tts_cache.test') ? 0 : 1;
