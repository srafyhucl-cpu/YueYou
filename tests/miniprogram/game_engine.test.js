// 2048 引擎确定性回归：遍历/合并/概率/连击/防抖落盘。
// 溯源：miniprogram/features/game_2048/game_engine.js ↔ game_provider.dart。
const { MINIPROGRAM_ROOT, installWxStub, createAssert } = require('./helpers.js');

installWxStub();

const {
  Game2048Engine,
  TILE_2_PROBABILITY,
  DEFAULT_PERSIST_DEBOUNCE_MS,
  STORAGE_KEYS
} = require(`${MINIPROGRAM_ROOT}/features/game_2048/game_engine.js`);

const assert = createAssert();

// 内存存储 stub：get/set 直接走 Map，记录写入。
function makeStorage() {
  const map = new Map();
  return {
    map,
    get(key, defaultValue = null) {
      return map.has(key) ? map.get(key) : defaultValue;
    },
    set(key, value) {
      map.set(key, value);
    },
    remove(key) {
      map.delete(key);
    }
  };
}

// 用持久化格式种子化棋盘（board_data 为二重 JSON 字符串）。
function seedEngine(rows, extra = {}) {
  const storage = makeStorage();
  const board = Array.from({ length: 4 }, (_, r) =>
    Array.from({ length: 4 }, (_, c) => (rows[r] && rows[r][c] !== undefined ? rows[r][c] : null))
  );
  storage.set(STORAGE_KEYS.localSave, JSON.stringify({
    board_data: JSON.stringify(board),
    score: extra.score || 0,
    combo: extra.combo || 0,
    bestScore: extra.bestScore,
    maxCombo: extra.maxCombo
  }));
  return new Game2048Engine({
    random: () => 0.5,
    storage,
    persistDebounceDuration: 0,
    autoLoadState: true
  });
}

assert.equal(TILE_2_PROBABILITY, 0.9, '生成 2 的概率');
assert.ok(DEFAULT_PERSIST_DEBOUNCE_MS > 0, '默认防抖为正');

// 1. 左滑合并：[2,2,_,_] → [4,...]，combo=1，全盘求和计分
const engineA = seedEngine([
  [{ id: 1, value: 2 }, { id: 2, value: 2 }],
  [],
  [],
  []
], { score: 0 });
const resultA = engineA.move('left');
assert.equal(resultA.moved, true, '左滑发生位移');
assert.equal(resultA.mergeEvents.length, 1, '一次合并');
assert.equal(resultA.mergeEvents[0].value, 4, '合并值 4');
// 溯源：game_provider.dart L63-82 —— 目标 tile 保留 id，被推入的 tile 被移除。
assert.equal(resultA.mergeEvents[0].id, 1, '合并保留目标 id');
assert.equal(engineA.combo, 1, '连击 +1');
assert.equal(engineA.board[0][0].value, 4, '结果格值');
assert.equal(engineA.score, 4 + 2, '全盘求和计分（含新块 2）');

// 2. 每格本轮只合并一次：[2,2,2,2] → [4,4]
const engineB = seedEngine([
  [{ id: 1, value: 2 }, { id: 2, value: 2 }, { id: 3, value: 2 }, { id: 4, value: 2 }],
  [],
  [],
  []
]);
const resultB = engineB.move('left');
assert.equal(resultB.mergeEvents.length, 2, '两对合并');
assert.equal(engineB.board[0][0].value, 4, '第一格 4');
assert.equal(engineB.board[0][1].value, 4, '第二格 4');
assert.ok(engineB.board[0][2] === null, '右侧清空');
assert.equal(engineB.combo, 2, '连击累计 2');

// 3. 生成概率：random ≥ 0.9 → 4，random < 0.9 → 2
const engineC = new Game2048Engine({
  random: () => 0.95,
  storage: makeStorage(),
  persistDebounceDuration: 0,
  autoLoadState: false
});
const spawnedC = engineC.board.flat().filter(Boolean);
assert.equal(spawnedC.length, 2, '新局两块');
assert.ok(spawnedC.every((tile) => tile.value === 4), '0.95 全部生成 4');
const engineD = new Game2048Engine({
  random: () => 0.5,
  storage: makeStorage(),
  persistDebounceDuration: 0,
  autoLoadState: false
});
assert.ok(engineD.board.flat().filter(Boolean).every((tile) => tile.value === 2), '0.5 全部生成 2');

// 4. 有效滑动但无合并 → Combo 归零，maxCombo 保留
const engineE = seedEngine([
  [null, { id: 1, value: 2 }, { id: 2, value: 4 }, { id: 3, value: 2 }],
  [],
  [],
  []
], { combo: 5, maxCombo: 5 });
const resultE = engineE.move('left');
assert.equal(resultE.moved, true, '左滑有效');
assert.equal(resultE.mergeEvents.length, 0, '无合并');
assert.equal(engineE.combo, 0, 'Combo 归零');
assert.equal(engineE.maxCombo, 5, 'maxCombo 保留');

// 5. 无位移：moved=false，不生成新块
const engineF = seedEngine([
  [{ id: 1, value: 2 }, { id: 2, value: 4 }, { id: 3, value: 2 }, { id: 4, value: 4 }],
  [{ id: 5, value: 4 }, { id: 6, value: 2 }, { id: 7, value: 4 }, { id: 8, value: 2 }],
  [{ id: 9, value: 2 }, { id: 10, value: 4 }, { id: 11, value: 2 }, { id: 12, value: 4 }],
  [{ id: 13, value: 4 }, { id: 14, value: 2 }, { id: 15, value: 4 }, { id: 16, value: 2 }]
]);
const beforeCount = engineF.board.flat().filter(Boolean).length;
const resultF = engineF.move('left');
assert.equal(resultF.moved, false, '交替行左滑无位移');
assert.equal(engineF.board.flat().filter(Boolean).length, beforeCount, '不生成新块');

// 6. flushPersistState：二重序列化 + 快捷键写回
const storageG = makeStorage();
const engineG = new Game2048Engine({
  random: () => 0.5,
  storage: storageG,
  persistDebounceDuration: 0,
  autoLoadState: false
});
engineG.flushPersistState();
const savedRaw = storageG.map.get(STORAGE_KEYS.localSave);
assert.ok(typeof savedRaw === 'string', 'localSave 为字符串');
const saved = JSON.parse(savedRaw);
assert.ok(typeof saved.board_data === 'string', 'board_data 二重序列化');
const restored = JSON.parse(saved.board_data);
assert.equal(restored.length, 4, '棋盘 4 行');

process.exitCode = assert.summary('game_engine.test') ? 0 : 1;
