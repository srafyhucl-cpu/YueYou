'use strict';

const storage = require('../../utils/storage.js');

/**
 * 2048 纯逻辑引擎。
 * 溯源：对应 lib/features/game_2048/providers/game_provider.dart 的完整状态机；
 * 算法常量逐项对应旧版 GameEngine.js 注释中的 JS 行号。
 */
const BOARD_SIZE = 4;
const TILE_2_PROBABILITY = 0.9;
const DEFAULT_PERSIST_DEBOUNCE_MS = 1000;
const DIRECTIONS = Object.freeze({
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
});

const STORAGE_KEYS = Object.freeze({
  bestScore: 'bestScore_premium',
  maxCombo: 'maxCombo',
  localSave: 'local_save_data',
  novelIndex: 'novel_index',
  currentNovelId: 'current_novel_id',
});

function toInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

function isBoardShape(board) {
  return (
    Array.isArray(board) &&
    board.length === BOARD_SIZE &&
    board.every((row) => Array.isArray(row) && row.length === BOARD_SIZE)
  );
}

class Game2048Engine {
  constructor(options = {}) {
    this.size = BOARD_SIZE;
    this._random =
      typeof options.random === 'function' ? options.random : Math.random;
    this._storage = options.storage || storage;
    this._persistDebounceDuration =
      typeof options.persistDebounceDuration === 'number'
        ? options.persistDebounceDuration
        : DEFAULT_PERSIST_DEBOUNCE_MS;
    this._onGameOver =
      typeof options.onGameOver === 'function' ? options.onGameOver : null;

    this._board = this._createEmptyBoard();
    this._score = 0;
    this._bestScore = 0;
    this._combo = 0;
    this._maxCombo = 0;
    this._isOver = false;
    this._nextId = Date.now();
    this._lastMoveDirection = null;
    this._lastMergedValue = 0;
    this._lastMoveNoMerge = false;
    this._persistTimer = null;

    if (options.autoLoadState === false) {
      this._initFresh();
    } else {
      this._loadSavedState();
    }
  }

  get board() {
    return this._board;
  }

  get score() {
    return this._score;
  }

  get bestScore() {
    return this._bestScore;
  }

  get combo() {
    return this._combo;
  }

  get maxCombo() {
    return this._maxCombo;
  }

  get isOver() {
    return this._isOver;
  }

  get lastMoveDirection() {
    return this._lastMoveDirection;
  }

  get lastMergedValue() {
    return this._lastMergedValue;
  }

  get lastMoveNoMerge() {
    return this._lastMoveNoMerge;
  }

  _createEmptyBoard() {
    return Array.from({ length: this.size }, () =>
      Array.from({ length: this.size }, () => null)
    );
  }

  _storageGet(key, defaultValue) {
    try {
      if (this._storage && typeof this._storage.get === 'function') {
        return this._storage.get(key, defaultValue);
      }
    } catch (error) {
      // 溯源：对应 StorageService 读取失败时返回默认值的降级语义。
    }
    return defaultValue;
  }

  _storageSet(key, value) {
    try {
      if (this._storage && typeof this._storage.set === 'function') {
        return this._storage.set(key, value);
      }
    } catch (error) {
      // 溯源：对应 StorageService 写入失败不阻断游戏的降级语义。
    }
    return false;
  }

  _storageRemove(key) {
    try {
      if (this._storage && typeof this._storage.remove === 'function') {
        this._storage.remove(key);
      }
    } catch (error) {
      // 溯源：对应 StorageService 删除失败静默处理的降级语义。
    }
  }

  /**
   * 启动恢复。
   * 溯源：game_provider.dart _loadSavedState()：
   * bestScore/maxCombo 先读快捷键，再被 local_save_data 中的快照覆盖；
   * board_data 为二重 JSON 字符串，行数必须为 4。
   */
  _loadSavedState() {
    this._bestScore = toInt(
      this._storageGet(STORAGE_KEYS.bestScore, 0),
      0
    );
    this._maxCombo = toInt(
      this._storageGet(STORAGE_KEYS.maxCombo, 0),
      0
    );

    let saved = this._storageGet(STORAGE_KEYS.localSave, null);
    if (typeof saved === 'string' && saved.length > 0) {
      try {
        saved = JSON.parse(saved);
      } catch (error) {
        saved = null;
      }
    }

    if (saved && typeof saved === 'object') {
      try {
        let boardRaw = saved.board_data;
        if (typeof boardRaw === 'string' && boardRaw.length > 0) {
          boardRaw = JSON.parse(boardRaw);
        }

        if (isBoardShape(boardRaw)) {
          const restoredBoard = boardRaw.map((row) =>
            row.map((cell) => {
              if (cell === null || cell === undefined) return null;
              if (typeof cell !== 'object') {
                throw new Error('非法 tile');
              }
              const id = toInt(cell.id, NaN);
              const value = toInt(cell.value, NaN);
              if (!Number.isFinite(id) || !Number.isFinite(value)) {
                throw new Error('非法 tile 数值');
              }
              return { id, value };
            })
          );

          this._board = restoredBoard;
          this._score = toInt(saved.score, 0);
          this._combo = toInt(saved.combo, 0);
          if (saved.bestScore !== undefined && saved.bestScore !== null) {
            this._bestScore = toInt(saved.bestScore, this._bestScore);
          }
          if (saved.maxCombo !== undefined && saved.maxCombo !== null) {
            this._maxCombo = toInt(saved.maxCombo, this._maxCombo);
          }

          // 溯源：game_provider.dart 恢复后取最大 tile.id 并令 _nextId = maxId + 1。
          let maxId = 0;
          for (let row = 0; row < this.size; row++) {
            for (let col = 0; col < this.size; col++) {
              const tile = this._board[row][col];
              if (tile && tile.id > maxId) maxId = tile.id;
            }
          }
          this._nextId = maxId + 1;
          return true;
        }
      } catch (error) {
        // 溯源：game_provider.dart 解析失败时捕获并降级为新局。
      }
    }

    this._initFresh();
    return false;
  }

  _initFresh() {
    this._isOver = false;
    this._score = 0;
    this._combo = 0;
    this._board = this._createEmptyBoard();
    this.addRandomTile();
    this.addRandomTile();
    this.updateScore();
  }

  /**
   * 重置。
   * 溯源：game_provider.dart reset() / JS L15-26：
   * 清空棋盘后连续生成两个随机块，再执行全盘求和。
   */
  reset() {
    this._isOver = false;
    this._score = 0;
    this._combo = 0;
    this._board = this._createEmptyBoard();
    this.addRandomTile();
    this.addRandomTile();
    this.updateScore();
    this._schedulePersistState();
  }

  /**
   * 滑动核心。
   * 溯源：game_provider.dart move() / JS L32-112：
   * 1. 从移动方向的反侧开始遍历；
   * 2. 先把 tile 推到最远空格；
   * 3. 再检查一次等值合并，目标格本轮只能合并一次；
   * 4. 合并采用“目标 tile 保留 id、数值乘 2”，不做全盘合并累加。
   */
  move(direction) {
    this._lastMoveDirection = direction;
    this._lastMergedValue = 0;
    this._lastMoveNoMerge = false;

    if (this._isOver) {
      this._emitGameOver();
      return {
        moved: false,
        mergeEvents: [],
        isOver: true,
        lastMergedValue: 0,
      };
    }

    let moved = false;
    const mergedTiles = [];
    const vector = this._getVector(direction);
    const traversal = this._getTraversalOrder(vector);
    const mergedFlags = Array.from({ length: this.size }, () =>
      Array.from({ length: this.size }, () => false)
    );

    for (const row of traversal.rows) {
      for (const col of traversal.cols) {
        const tile = this._board[row][col];
        if (!tile) continue;

        let currentRow = row;
        let currentCol = col;
        let nextRow = row + vector.y;
        let nextCol = col + vector.x;

        // 溯源：game_provider.dart L54-62，while 循环推移到最远空格。
        while (
          this._inBounds(nextRow, nextCol) &&
          this._board[nextRow][nextCol] === null
        ) {
          this._board[nextRow][nextCol] = tile;
          this._board[currentRow][currentCol] = null;
          currentRow = nextRow;
          currentCol = nextCol;
          nextRow = currentRow + vector.y;
          nextCol = currentCol + vector.x;
          moved = true;
        }

        // 溯源：game_provider.dart L63-82，等值且目标格未在本轮合并过才合并。
        if (this._inBounds(nextRow, nextCol)) {
          const targetTile = this._board[nextRow][nextCol];
          if (
            targetTile &&
            targetTile.value === tile.value &&
            !mergedFlags[nextRow][nextCol]
          ) {
            this._board[nextRow][nextCol] = {
              // 溯源：tile_model.dart copyWith(id: id, value: value * 2)。
              id: targetTile.id,
              value: targetTile.value * 2,
            };
            this._board[currentRow][currentCol] = null;
            mergedFlags[nextRow][nextCol] = true;
            moved = true;
            this._combo += 1;

            // 溯源：game_provider.dart L71-74，合并时同步刷新 maxCombo。
            if (this._combo > this._maxCombo) {
              this._maxCombo = this._combo;
            }

            mergedTiles.push({
              r: nextRow,
              c: nextCol,
              value: this._board[nextRow][nextCol].value,
              id: targetTile.id,
            });
          }
        }
      }
    }

    if (moved) {
      if (mergedTiles.length === 0) {
        // 溯源：game_provider.dart L87，有效滑动但无合并时 Combo 归零。
        this._combo = 0;
        this._lastMoveNoMerge = true;
      } else {
        // 溯源：game_provider.dart L292-297，记录本轮最大合并值供音效/表现层使用。
        this._lastMergedValue = mergedTiles.reduce(
          (maxValue, event) => Math.max(maxValue, event.value),
          0
        );
      }

      // 溯源：game_provider.dart L89-90，移动成功后生成一个随机块并全盘重算分数。
      this.addRandomTile();
      this.updateScore();

      if (!this._movesAvailable()) {
        this._markGameOver();
      }

      this._schedulePersistState();
      return {
        moved: true,
        mergeEvents: mergedTiles,
        isOver: this._isOver,
        lastMergedValue: this._lastMergedValue,
      };
    }

    // 溯源：game_provider.dart L307-312，即使未发生位移也重新判定是否无路可走。
    if (!this._movesAvailable()) {
      this._markGameOver();
      this._schedulePersistState();
    }

    return {
      moved: false,
      mergeEvents: mergedTiles,
      isOver: this._isOver,
      lastMergedValue: this._lastMergedValue,
    };
  }

  _markGameOver() {
    this._isOver = true;
    this._emitGameOver();
  }

  _emitGameOver() {
    if (this._onGameOver) this._onGameOver();
  }

  /**
   * 全盘求和计分。
   * 溯源：game_provider.dart updateScore() / JS L113-119。
   * 严禁替换为标准 2048 的“仅累加合并值”。
   */
  updateScore() {
    let total = 0;
    for (let row = 0; row < this.size; row++) {
      for (let col = 0; col < this.size; col++) {
        const tile = this._board[row][col];
        if (tile) total += tile.value;
      }
    }
    this._score = total;

    // 溯源：game_provider.dart L130-132，实时分超过历史最佳时更新 bestScore。
    if (this._score > this._bestScore) {
      this._bestScore = this._score;
    }
  }

  /**
   * 在空格中生成 2 或 4。
   * 溯源：game_provider.dart addRandomTile() / JS L179-191：
   * 先对空格列表取随机下标，再按 90% / 10% 决定 2 / 4。
   */
  addRandomTile() {
    const emptyCells = [];
    for (let row = 0; row < this.size; row++) {
      for (let col = 0; col < this.size; col++) {
        if (this._board[row][col] === null) {
          emptyCells.push({ r: row, c: col });
        }
      }
    }

    if (emptyCells.length === 0) return null;

    const rawIndex = Math.floor(this._random() * emptyCells.length);
    const index = Math.min(emptyCells.length - 1, Math.max(0, rawIndex));
    const cell = emptyCells[index];
    const value = this._random() < TILE_2_PROBABILITY ? 2 : 4;
    const tile = { id: this._nextId, value };
    this._nextId += 1;
    this._board[cell.r][cell.c] = tile;
    return tile;
  }

  _inBounds(row, col) {
    // 溯源：game_provider.dart _inBounds() / JS L144-146。
    return row >= 0 && row < this.size && col >= 0 && col < this.size;
  }

  _getVector(direction) {
    // 溯源：game_provider.dart _getVector() / JS L147-154。
    switch (direction) {
      case DIRECTIONS.up:
        return { x: 0, y: -1 };
      case DIRECTIONS.down:
        return { x: 0, y: 1 };
      case DIRECTIONS.left:
        return { x: -1, y: 0 };
      case DIRECTIONS.right:
        return { x: 1, y: 0 };
      default:
        return { x: 0, y: 0 };
    }
  }

  _getTraversalOrder(vector) {
    // 溯源：game_provider.dart _getTraversalOrder() / JS L155-161。
    let rows = [0, 1, 2, 3];
    let cols = [0, 1, 2, 3];
    if (vector.y === 1) rows = rows.slice().reverse();
    if (vector.x === 1) cols = cols.slice().reverse();
    return { rows, cols };
  }

  /**
   * 判断是否仍有合法移动。
   * 溯源：game_provider.dart _movesAvailable() / JS L162-178。
   */
  _movesAvailable() {
    for (let row = 0; row < this.size; row++) {
      for (let col = 0; col < this.size; col++) {
        const tile = this._board[row][col];
        if (tile === null) return true;

        const directions = [
          DIRECTIONS.up,
          DIRECTIONS.down,
          DIRECTIONS.left,
          DIRECTIONS.right,
        ];
        for (const direction of directions) {
          const vector = this._getVector(direction);
          const nextRow = row + vector.y;
          const nextCol = col + vector.x;
          if (!this._inBounds(nextRow, nextCol)) continue;
          const target = this._board[nextRow][nextCol];
          if (target === null || target.value === tile.value) return true;
        }
      }
    }
    return false;
  }

  /**
   * 黑客后门：按 id 删除第一个匹配 tile。
   * 溯源：game_provider.dart eliminateTileById() / P1-2：
   * 删除后必须 updateScore()，并按当前盘面重新判定 isOver；
   * 该方法不触发 onGameOver 流，仅由表现层补 2048 档触觉反馈。
   */
  eliminateTileById(id) {
    let removed = false;
    for (let row = 0; row < this.size && !removed; row++) {
      for (let col = 0; col < this.size; col++) {
        const tile = this._board[row][col];
        if (tile && tile.id === id) {
          this._board[row][col] = null;
          removed = true;
          break;
        }
      }
    }

    if (removed) {
      this.updateScore();
      this._isOver = !this._movesAvailable();
      this._schedulePersistState();
    }

    return { removed, id };
  }

  getMaxTileValue() {
    let maxTile = 0;
    for (let row = 0; row < this.size; row++) {
      for (let col = 0; col < this.size; col++) {
        const tile = this._board[row][col];
        if (tile && tile.value > maxTile) maxTile = tile.value;
      }
    }
    return maxTile;
  }

  _schedulePersistState() {
    // 溯源：game_provider.dart _schedulePersistState()：默认 1 秒防抖。
    if (this._persistTimer) {
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
    }
    if (this._persistDebounceDuration <= 0) {
      this._persistState();
      return;
    }
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null;
      this._persistState();
    }, this._persistDebounceDuration);
  }

  /**
   * 强制落盘。
   * 溯源：game_provider.dart flushPersistState()，供 onHide/onUnload 调用。
   */
  flushPersistState() {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
    }
    this._persistState();
  }

  _persistState() {
    // 溯源：game_provider.dart _persistState() + storage_service.dart saveGameState()。
    // board_data 必须再次 JSON.stringify，保持旧版二重序列化格式。
    const boardJson = this._board.map((row) =>
      row.map((tile) => (tile ? { id: tile.id, value: tile.value } : null))
    );
    const novelIndex = toInt(
      this._storageGet(STORAGE_KEYS.novelIndex, 0),
      0
    );
    const currentNovelId = this._storageGet(
      STORAGE_KEYS.currentNovelId,
      null
    );
    const snapshot = {
      board_data: JSON.stringify(boardJson),
      score: this._score,
      combo: this._combo,
      bestScore: this._bestScore,
      maxCombo: this._maxCombo,
      novel_index: novelIndex,
      current_novel_id: currentNovelId,
    };

    this._storageSet(STORAGE_KEYS.localSave, JSON.stringify(snapshot));
    this._storageSet(STORAGE_KEYS.bestScore, this._bestScore);
    this._storageSet(STORAGE_KEYS.maxCombo, this._maxCombo);
    this._storageSet(STORAGE_KEYS.novelIndex, novelIndex);
    if (currentNovelId === null || currentNovelId === undefined) {
      this._storageRemove(STORAGE_KEYS.currentNovelId);
    } else {
      this._storageSet(STORAGE_KEYS.currentNovelId, currentNovelId);
    }
  }

  dispose() {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
    }
  }
}

module.exports = {
  Game2048Engine,
  BOARD_SIZE,
  TILE_2_PROBABILITY,
  DEFAULT_PERSIST_DEBOUNCE_MS,
  DIRECTIONS,
  STORAGE_KEYS,
};
