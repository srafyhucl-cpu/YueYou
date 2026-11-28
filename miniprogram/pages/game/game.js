'use strict';

const {
  Game2048Engine,
  DIRECTIONS,
} = require('../../features/game_2048/game_engine.js');
const { GameSfx } = require('../../features/game_2048/sfx.js');
const storage = require('../../utils/storage.js');

// 溯源：square_board.dart L269-270，累积位移超过 20px 立即触发一次滑动。
const TOUCH_THRESHOLD_PX = 20;

// 溯源：cyber_dimensions.dart animXFast / animInstant / animMedium / animSlow。
const TILE_MOVE_MS = 150;
const MERGE_GLOW_MS = 120;
const PARTICLE_MS = 400;
const BOARD_FLIP_MS = 600;
const MERGE_CLEAR_MS = 120;
const TAP_WINDOW_MS = 1500;
const TAP_PULSE_MS = 84;
const ELIMINATE_MS = 450;
const FLOAT_MS = 1200;
const COUNTER_MS = 400;

// 溯源：rain_effect.dart rainCount=20、AnimationController 5s。
const RAIN_COUNT = 20;
const RAIN_DURATION_SECONDS = 5;

// 溯源：tile_widget.dart 粒子距离 40px = 80rpx，尺寸 6-10px = 12-20rpx。
const PARTICLE_DISTANCE_RPX = 80;
const PARTICLE_SIZE_MIN_RPX = 12;
const PARTICLE_SIZE_RANGE_RPX = 8;

const COLORS = Object.freeze({
  // 溯源：cyber_colors.dart 工具色与 2048 方块色。
  tileBlue: '#3B82F6',
  neonPurple: '#8B5CF6',
  hotPink: '#EC4899',
  neonCyan: '#22D3EE',
  tileGold: '#FFD700',
  neonPink: '#FE019A',
});

const VALUE_CLASS_MAP = Object.freeze({
  2: 'value--2',
  4: 'value--4',
  8: 'value--8',
  16: 'value--16',
  32: 'value--32',
  64: 'value--64',
  128: 'value--128',
  256: 'value--256',
  512: 'value--512',
  1024: 'value--1024',
  2048: 'value--2048',
});

function pad2(value) {
  return String(value).padStart(2, '0');
}

function hexToRgba(hex, alpha) {
  const normalized = hex.replace('#', '');
  const red = parseInt(normalized.slice(0, 2), 16);
  const green = parseInt(normalized.slice(2, 4), 16);
  const blue = parseInt(normalized.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function getParticleColor(value, eliminating) {
  // 溯源：tile_widget.dart _getParticleColor()：
  // 消除强制 neonPink；≤16 tileBlue；≤64 neonPurple；≤256 hotPink；
  // ≤1024 neonCyan；其余 tileGold。
  if (eliminating) return COLORS.neonPink;
  if (value <= 16) return COLORS.tileBlue;
  if (value <= 64) return COLORS.neonPurple;
  if (value <= 256) return COLORS.hotPink;
  if (value <= 1024) return COLORS.neonCyan;
  return COLORS.tileGold;
}

function getGlowClass(value) {
  // 溯源：tile_widget.dart _getDynamicGlow() 五档阈值。
  if (value <= 16) return 'glow--low';
  if (value <= 64) return 'glow--purple';
  if (value <= 256) return 'glow--pink';
  if (value <= 1024) return 'glow--cyan';
  return 'glow--gold';
}

function getFontClass(value) {
  // 溯源：tile_widget.dart _getFontSize()：<100=24, <1000=20, 其余=16。
  if (value < 100) return 'tile-text--large';
  if (value < 1000) return 'tile-text--medium';
  return 'tile-text--small';
}

function getTileValueClass(value) {
  // 溯源：tile_widget.dart _getTileGradient() 11 级，默认 neonPink→neonPurple。
  return VALUE_CLASS_MAP[value] || 'value--default';
}

function calculateRating(maxTile) {
  // 溯源：square_board.dart _calculateRating()。
  if (maxTile >= 2048) return '传奇';
  if (maxTile >= 1024) return '大师';
  if (maxTile >= 512) return '专家';
  if (maxTile >= 256) return '熟练';
  if (maxTile >= 128) return '进阶';
  return '入门';
}

function getRatingClass(rating) {
  switch (rating) {
    case '传奇':
      return 'legend';
    case '大师':
      return 'master';
    case '专家':
      return 'expert';
    case '熟练':
      return 'skilled';
    case '进阶':
      return 'advanced';
    default:
      return 'starter';
  }
}

function getMaxTileColorClass(maxTile) {
  // 溯源：square_board.dart _tileValueColor()。
  switch (maxTile) {
    case 2:
      return 'stat-value--tile-2';
    case 4:
      return 'stat-value--tile-4';
    case 8:
      return 'stat-value--tile-8';
    case 16:
      return 'stat-value--tile-16';
    case 32:
      return 'stat-value--tile-32';
    case 64:
      return 'stat-value--tile-64';
    case 128:
      return 'stat-value--tile-128';
    case 256:
      return 'stat-value--tile-256';
    case 512:
      return 'stat-value--tile-512';
    case 1024:
      return 'stat-value--tile-1024';
    case 2048:
      return 'stat-value--tile-2048';
    default:
      return 'stat-value--default';
  }
}

Page({
  data: {
    bgCells: Array.from({ length: 16 }, (_, index) => index),
    tiles: [],
    displayScore: 0,
    displayCombo: 0,
    displayBest: 0,
    displayMaxCombo: 0,
    score: 0,
    bestScore: 0,
    combo: 0,
    maxCombo: 0,
    tiltClass: '',
    flipClass: '',
    floatingScores: [],
    rainDrops: [],
    showGameOver: false,
    gameOver: {
      time: '',
      rating: '入门',
      ratingClass: 'starter',
      score: 0,
      maxTile: 0,
      maxTileDisplay: '-',
      maxTileClass: 'stat-value--default',
      maxCombo: 0,
    },
  },

  onLoad() {
    this._unloaded = false;
    this._timers = new Set();
    this._tapStates = Object.create(null);
    this._particlesByTile = Object.create(null);
    this._eliminationParticles = Object.create(null);
    this._mergeIds = new Set();
    this._tappedTileId = null;
    this._eliminatingTileIds = new Set();
    this._eliminationTimers = Object.create(null);
    this._gameOverPending = false;
    this._gameOverTime = null;
    this._wasShowingGameOver = false;
    this._tiltParity = 0;
    this._flipParity = 0;
    this._mergeRunParity = 0;
    this._counterToken = 0;
    this._counterTimer = null;
    this._mergeClearTimer = null;
    this._particleClearTimer = null;
    this._tapPulseTimer = null;
    this._flipTimer = null;
    this._touchTriggered = false;
    this._suppressTapUntil = 0;

    // 溯源：settings_provider.dart sound 默认 true，GameProvider 注入 soundEnabled。
    this._soundEnabled = storage.get('setting_sound', true) !== false;
    this._sfx = new GameSfx();
    this._sfx.setEnabled(this._soundEnabled);
    this._sfx.init();

    this._engine = new Game2048Engine({
      onGameOver: () => {
        // 溯源：square_board.dart onGameOver 监听器只负责显示结束层。
        this._gameOverTime = new Date();
        this._gameOverPending = true;
      },
    });

    this._syncAll({ animateCounters: true });
  },

  onHide() {
    // 溯源：game_provider.dart didChangeAppLifecycleState(paused) → flushPersistState()。
    if (this._engine) this._engine.flushPersistState();
  },

  onUnload() {
    this._unloaded = true;
    for (const timer of this._timers) clearTimeout(timer);
    this._timers.clear();
    if (this._counterTimer) {
      clearTimeout(this._counterTimer);
      this._counterTimer = null;
    }
    if (this._engine) {
      this._engine.flushPersistState();
      this._engine.dispose();
    }
    if (this._sfx) this._sfx.dispose();
  },

  _schedule(callback, delay) {
    const timer = setTimeout(() => {
      this._timers.delete(timer);
      if (!this._unloaded) callback();
    }, delay);
    this._timers.add(timer);
    return timer;
  },

  _cancelTimer(timer) {
    if (!timer) return;
    clearTimeout(timer);
    this._timers.delete(timer);
  },

  _syncAll(options = {}) {
    const engine = this._engine;
    if (!engine) return;

    const showGameOver = this._gameOverPending && engine.isOver;
    const data = {
      tiles: this._buildTileViews(),
      score: engine.score,
      bestScore: engine.bestScore,
      combo: engine.combo,
      maxCombo: engine.maxCombo,
      showGameOver,
    };

    if (showGameOver) {
      data.gameOver = this._buildGameOverView();
      // 溯源：rain_effect.dart 在结束层首次挂载时于 initState() 生成雨滴；
      // 结束层每次重新显示都重新生成，保持随机雨幕与旧组件生命周期一致。
      if (!this._wasShowingGameOver) {
        data.rainDrops = this._createRainDrops(RAIN_COUNT);
      }
    }
    this._wasShowingGameOver = showGameOver;
    if (typeof options.flipClass === 'string') {
      data.flipClass = options.flipClass;
    }
    this.setData(data);

    // 溯源：dashboard_screen.dart _buildAnimatedCounter()，400ms easeOutCubic。
    if (options.animateCounters !== false) this._animateCounters();
  },

  _buildTileViews() {
    const tiles = [];
    const board = this._engine.board;

    for (let row = 0; row < board.length; row++) {
      for (let col = 0; col < board[row].length; col++) {
        const tile = board[row][col];
        if (!tile) continue;

        const isEliminating = this._eliminatingTileIds.has(tile.id);
        const particles =
          (isEliminating
            ? this._eliminationParticles[tile.id]
            : this._particlesByTile[tile.id]) || [];
        const isMerging = this._mergeIds.has(tile.id);
        tiles.push({
          id: tile.id,
          value: tile.value,
          posClass: `pos--${row}-${col}`,
          valueClass: getTileValueClass(tile.value),
          fontClass: getFontClass(tile.value),
          glowClass: getGlowClass(tile.value),
          isMerging,
          mergeRunClass: isMerging
            ? this._mergeRunParity
              ? 'merge-run--a'
              : 'merge-run--b'
            : '',
          isTapped: this._tappedTileId === tile.id,
          isEliminating,
          particles,
        });
      }
    }

    return tiles;
  },

  _renderTilesOnly(callback) {
    if (this._unloaded || !this._engine) return;
    const data = { tiles: this._buildTileViews() };
    if (typeof callback === 'function') {
      this.setData(data, callback);
    } else {
      this.setData(data);
    }
  },

  _animateCounters() {
    const target = {
      score: this._engine.score,
      combo: this._engine.combo,
      bestScore: this._engine.bestScore,
      maxCombo: this._engine.maxCombo,
    };
    const from = {
      score: Number(this.data.displayScore) || 0,
      combo: Number(this.data.displayCombo) || 0,
      bestScore: Number(this.data.displayBest) || 0,
      maxCombo: Number(this.data.displayMaxCombo) || 0,
    };
    const token = ++this._counterToken;
    const startedAt = Date.now();

    if (this._counterTimer) {
      clearTimeout(this._counterTimer);
      this._counterTimer = null;
    }

    const tick = () => {
      if (this._unloaded || token !== this._counterToken) return;
      const progress = Math.min(1, (Date.now() - startedAt) / COUNTER_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      this.setData({
        displayScore: Math.round(
          from.score + (target.score - from.score) * eased
        ),
        displayCombo: Math.round(
          from.combo + (target.combo - from.combo) * eased
        ),
        displayBest: Math.round(
          from.bestScore + (target.bestScore - from.bestScore) * eased
        ),
        displayMaxCombo: Math.round(
          from.maxCombo + (target.maxCombo - from.maxCombo) * eased
        ),
      });

      if (progress < 1) {
        this._counterTimer = setTimeout(tick, 16);
      } else {
        this._counterTimer = null;
      }
    };

    tick();
  },

  /**
   * 手势判定。
   * 溯源：square_board.dart L258-287：
   * 累积位移 >20px 后按绝对值较大的轴判定方向，一次手势只执行一次。
   * 平台映射：touchstart 记录起点，touchmove 复刻连续累积，touchend 兜底判定。
   */
  onTouchStart(event) {
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    this._touchStartX = touch.clientX;
    this._touchStartY = touch.clientY;
    this._touchLastX = touch.clientX;
    this._touchLastY = touch.clientY;
    this._touchAccumulatedX = 0;
    this._touchAccumulatedY = 0;
    this._touchTriggered = false;
  },

  onTouchMove(event) {
    if (this._touchTriggered) return;
    const touch = event.touches && event.touches[0];
    if (!touch || this._touchLastX === undefined) return;

    this._touchAccumulatedX += touch.clientX - this._touchLastX;
    this._touchAccumulatedY += touch.clientY - this._touchLastY;
    this._touchLastX = touch.clientX;
    this._touchLastY = touch.clientY;

    if (
      Math.abs(this._touchAccumulatedX) > TOUCH_THRESHOLD_PX ||
      Math.abs(this._touchAccumulatedY) > TOUCH_THRESHOLD_PX
    ) {
      this._touchTriggered = true;
      this._handleSwipe(
        this._resolveDirection(
          this._touchAccumulatedX,
          this._touchAccumulatedY
        )
      );
    }
  },

  onTouchEnd(event) {
    if (!this._touchTriggered && this._touchStartX !== undefined) {
      const touch =
        (event.changedTouches && event.changedTouches[0]) ||
        (event.touches && event.touches[0]);
      if (touch) {
        const deltaX = touch.clientX - this._touchStartX;
        const deltaY = touch.clientY - this._touchStartY;
        if (
          Math.abs(deltaX) > TOUCH_THRESHOLD_PX ||
          Math.abs(deltaY) > TOUCH_THRESHOLD_PX
        ) {
          this._handleSwipe(this._resolveDirection(deltaX, deltaY));
        }
      }
    }
    this._touchTriggered = false;
  },

  _resolveDirection(deltaX, deltaY) {
    // 溯源：square_board.dart L271-277，绝对值较大的轴决定方向。
    if (Math.abs(deltaX) > Math.abs(deltaY)) {
      return deltaX > 0 ? DIRECTIONS.right : DIRECTIONS.left;
    }
    return deltaY > 0 ? DIRECTIONS.down : DIRECTIONS.up;
  },

  _handleSwipe(direction) {
    if (!this._engine || this._unloaded) return;
    // 平台映射：Flutter Pan 手势胜出后不会再派发 Tap；小程序用短窗口屏蔽尾随 tap。
    this._suppressTapUntil = Date.now() + 100;

    // 溯源：square_board.dart L278-279，先 move 再触发倾斜；无效滑动也倾斜。
    this._triggerTilt(direction);
    const result = this._engine.move(direction);

    if (result.moved) {
      if (this._soundEnabled && this._sfx) {
        if (result.mergeEvents.length > 0) {
          this._sfx.playMerge(result.lastMergedValue);
        } else {
          // 溯源：game_provider.dart 有效但无合并且取全盘最大值作为震动强度。
          this._sfx.playMoveFeedback(this._engine.getMaxTileValue());
        }
      }

      if (result.mergeEvents.length > 0) {
        this._setMergeVisuals(result.mergeEvents);
        this._showFloatingScores(result.mergeEvents);
      }
      this._syncAll({ animateCounters: true });
      return;
    }

    if (result.isOver) {
      // 溯源：游戏结束后再次滑动仍会重新发出 onGameOver，重开结束层。
      this._syncAll({ animateCounters: false });
    }
  },

  _triggerTilt(direction) {
    // 溯源：square_board.dart L215-235，tiltAngle=0.08rad（约5°），
    // 150ms forward + 150ms reverse，对齐 easeOut 两段。
    this._tiltParity = this._tiltParity ? 0 : 1;
    const runClass = this._tiltParity ? 'tilt-run--a' : 'tilt-run--b';
    this.setData({
      tiltClass: `tilt--${direction} ${runClass}`,
    });
  },

  _setMergeVisuals(mergeEvents) {
    this._cancelTimer(this._mergeClearTimer);
    this._cancelTimer(this._particleClearTimer);

    this._mergeRunParity = this._mergeRunParity ? 0 : 1;
    this._mergeIds = new Set(mergeEvents.map((event) => event.id));
    this._particlesByTile = Object.create(null);
    for (const event of mergeEvents) {
      this._particlesByTile[event.id] = this._createParticles(
        event.value,
        false
      );
    }

    const mergeToken = Date.now();
    this._mergeToken = mergeToken;
    this._mergeClearTimer = this._schedule(() => {
      if (this._mergeToken !== mergeToken) return;
      this._mergeIds.clear();
      this._renderTilesOnly();
    }, MERGE_CLEAR_MS);
    this._particleClearTimer = this._schedule(() => {
      if (this._mergeToken !== mergeToken) return;
      this._particlesByTile = Object.create(null);
      this._renderTilesOnly();
    }, PARTICLE_MS);
  },

  _createParticles(value, eliminating) {
    // 溯源：merge_particle.dart 8 个粒子均匀圆周、40px 飘散、6-10px 尺寸。
    const color = getParticleColor(value, eliminating);
    const particles = [];
    for (let index = 0; index < 8; index++) {
      const angle = (index * Math.PI * 2) / 8;
      const size =
        PARTICLE_SIZE_MIN_RPX +
        Math.random() * PARTICLE_SIZE_RANGE_RPX;
      const offsetX = Math.cos(angle) * PARTICLE_DISTANCE_RPX;
      const offsetY = Math.sin(angle) * PARTICLE_DISTANCE_RPX;
      const particleId = `particle-${Date.now()}-${index}-${Math.random()
        .toString(36)
        .slice(2)}`;

      particles.push({
        id: particleId,
        style:
          `--tx:${offsetX.toFixed(2)}rpx;` +
          `--ty:${offsetY.toFixed(2)}rpx;` +
          `width:${size.toFixed(2)}rpx;` +
          `height:${size.toFixed(2)}rpx;` +
          `background:${hexToRgba(color, 0.8)};` +
          `box-shadow:0 0 8rpx ${hexToRgba(color, 0.3)};`,
      });
    }
    return particles;
  },

  _showFloatingScores(mergeEvents) {
    /*
     * 溯源：floating_score.dart 文案为 `+${score}`、1200ms、向上 80px、50% 后淡出。
     * 旧 square_board.dart 当前未接线该组件；这里按“合并目标格 + 本轮合并值”接线，
     * 不改变全盘求和计分，也不把该浮字当作实际得分增量。
     */
    const createdAt = Date.now();
    const additions = mergeEvents.map((event, index) => ({
      id: `float-${createdAt}-${event.id}-${index}`,
      value: event.value,
      posClass: `pos--${event.r}-${event.c}`,
    }));

    this.setData({
      floatingScores: this.data.floatingScores.concat(additions),
    });

    for (const addition of additions) {
      this._schedule(() => {
        this.setData({
          floatingScores: this.data.floatingScores.filter(
            (item) => item.id !== addition.id
          ),
        });
      }, FLOAT_MS);
    }
  },

  /**
   * 黑客后门。
   * 溯源：tile_widget.dart _handleTap()：
   * 同一 tile 连续 8 次；非第 8 次重置 1.5s 计时；
   * 第 8 次执行 450ms 三段式自毁后调用 eliminateTileById。
   */
  onTileTap(event) {
    if (!this._engine || this._unloaded) return;
    if (Date.now() < this._suppressTapUntil) return;
    const dataset = event.currentTarget.dataset || {};
    const id = Number(dataset.id);
    if (!Number.isFinite(id) || this._eliminatingTileIds.has(id)) return;

    let tapState = this._tapStates[id];
    if (tapState && tapState.timer) this._cancelTimer(tapState.timer);
    if (!tapState) tapState = { count: 0, timer: null };
    tapState.count += 1;

    if (tapState.count < 8) {
      tapState.timer = this._schedule(() => {
        const current = this._tapStates[id];
        if (current) {
          current.count = 0;
          current.timer = null;
        }
      }, TAP_WINDOW_MS);
      this._tapStates[id] = tapState;
      this._pulseTile(id);
      return;
    }

    delete this._tapStates[id];
    this._startElimination(id);
  },

  _pulseTile(id) {
    // 溯源：tile_widget.dart L134-136，非第 8 次点击从 merge 动画 0.3 位置续播。
    this._tappedTileId = id;
    this._renderTilesOnly();
    this._cancelTimer(this._tapPulseTimer);
    this._tapPulseTimer = this._schedule(() => {
      if (this._tappedTileId !== id) return;
      this._tappedTileId = null;
      this._renderTilesOnly();
    }, TAP_PULSE_MS);
  },

  _startElimination(id) {
    // 溯源：tile_widget.dart 每个 _TileWidgetState 独立维护 _isEliminating，
    // 小程序按 tile id 记录多个并行消除状态与计时器。
    this._eliminatingTileIds.add(id);
    const tile = this._findTileById(id);
    this._eliminationParticles[id] = this._createParticles(
      tile ? tile.value : 2048,
      true
    );
    this._renderTilesOnly(() => {
      if (this._unloaded || !this._eliminatingTileIds.has(id)) return;
      // 平台映射：对齐 AnimationController 完成回调，视图渲染后再起算 450ms。
      this._eliminationTimers[id] = this._schedule(() => {
        delete this._eliminationTimers[id];
        const removal = this._engine.eliminateTileById(id);
        this._eliminatingTileIds.delete(id);
        delete this._eliminationParticles[id];

        // 溯源：game_provider.dart eliminateTileById() 只补一次 2048 档触觉。
        if (removal.removed && this._soundEnabled && this._sfx) {
          this._sfx.playMoveFeedback(2048);
        }
        this._syncAll({ animateCounters: true });
      }, ELIMINATE_MS);
    });
  },

  _findTileById(id) {
    const board = this._engine.board;
    for (const row of board) {
      for (const tile of row) {
        if (tile && tile.id === id) return tile;
      }
    }
    return null;
  },

  onResetTap() {
    if (!this._engine || this._unloaded) return;
    // 溯源：dashboard_screen.dart L289-298 的重置确认文案。
    wx.showModal({
      title: '重置棋盘',
      content: '确定要重置当前游戏吗？所有进度将会丢失。',
      confirmText: '确认重置',
      cancelText: '取消',
      confirmColor: '#22D3EE',
      success: (result) => {
        if (result.confirm && !this._unloaded) this._resetGame(true);
      },
    });
  },

  _resetGame(withFlip) {
    if (!this._engine || this._unloaded) return;

    this._cancelTimer(this._mergeClearTimer);
    this._cancelTimer(this._particleClearTimer);
    this._cancelTimer(this._tapPulseTimer);
    for (const id of Object.keys(this._eliminationTimers)) {
      this._cancelTimer(this._eliminationTimers[id]);
    }
    this._cancelTimer(this._flipTimer);
    for (const id of Object.keys(this._tapStates)) {
      const state = this._tapStates[id];
      if (state && state.timer) this._cancelTimer(state.timer);
    }
    this._tapStates = Object.create(null);
    this._particlesByTile = Object.create(null);
    this._eliminationParticles = Object.create(null);
    this._eliminationTimers = Object.create(null);
    this._mergeIds.clear();
    this._tappedTileId = null;
    this._eliminatingTileIds.clear();

    this._engine.reset();
    this._gameOverPending = false;
    this._gameOverTime = null;
    this._wasShowingGameOver = false;

    let flipClass = '';
    if (withFlip) {
      // 溯源：board_reset_animation.dart 600ms easeInOutCubic、Y 轴翻转 π。
      // 父级 square_board.dart 以 score/combo 同时归零作为触发信号；
      // 小程序在 reset 动作提交时映射为一次性翻转类。
      this._flipParity = this._flipParity ? 0 : 1;
      flipClass = this._flipParity ? 'flip-run--a' : 'flip-run--b';
      this._flipTimer = this._schedule(() => {
        this.setData({ flipClass: '' });
      }, BOARD_FLIP_MS);
    }

    this._syncAll({
      animateCounters: true,
      flipClass,
    });
    this.setData({ floatingScores: [] });
  },

  onCancelGameOver() {
    // 溯源：square_board.dart L668-674，取消只隐藏结束层，不改变 isOver。
    this._gameOverPending = false;
    this._wasShowingGameOver = false;
    this.setData({ showGameOver: false });
  },

  onRestartGame() {
    // 溯源：square_board.dart L711-722，结束层“重新开始”无需二次确认。
    this._resetGame(true);
  },

  onCopyRecord() {
    if (!this._engine || this._unloaded) return;
    const record = this._buildGameOverView();
    const text = this._generateShareText(record);
    wx.setClipboardData({
      data: text,
      success: () => {
        // 溯源：square_board.dart L131-135 成功提示“战绩已复制到剪贴板”。
        wx.showToast({
          title: '战绩已复制到剪贴板',
          icon: 'none',
        });
      },
    });
  },

  _buildGameOverView() {
    if (!this._gameOverTime) this._gameOverTime = new Date();
    const endTime = this._gameOverTime;
    const maxTile = this._engine.getMaxTileValue();
    const rating = calculateRating(maxTile);

    return {
      time:
        `${pad2(endTime.getMonth() + 1)}-${pad2(endTime.getDate())} ` +
        `${pad2(endTime.getHours())}:${pad2(endTime.getMinutes())}`,
      rating,
      ratingClass: getRatingClass(rating),
      score: this._engine.score,
      maxTile,
      maxTileDisplay: maxTile === 0 ? '-' : String(maxTile),
      maxTileClass: getMaxTileColorClass(maxTile),
      maxCombo: this._engine.maxCombo,
    };
  },

  _generateShareText(record) {
    // 溯源：square_board.dart _generateShareText() 文案与换行完全一致。
    return (
      '阅游2048 战报\n' +
      `时间：${record.time}\n` +
      `评级：${record.rating}\n` +
      `得分：${record.score}\n` +
      `最大棋子：${record.maxTile}\n` +
      `最高连击：${record.maxCombo}\n` +
      '—— 快来挑战我吧！——'
    );
  },

  _createRainDrops(count) {
    const drops = [];
    for (let index = 0; index < count; index++) {
      // 溯源：rain_effect.dart initState()：
      // xOffset 随机、initialProgress=i/rainCount、speed=0.8-1.2、
      // opacity=0.3-0.6，控制器总周期 5s。
      const xOffset = Math.random();
      const initialProgress = index / count;
      const speed = 0.8 + Math.random() * 0.4;
      const opacity = 0.3 + Math.random() * 0.3;
      const duration = RAIN_DURATION_SECONDS / speed;
      const delay = -initialProgress * duration;
      const animationStyle =
        `animation-duration:${duration.toFixed(3)}s;` +
        `animation-delay:${delay.toFixed(3)}s;`;

      drops.push({
        id: index,
        dropStyle:
          `left:${(xOffset * 100).toFixed(3)}%;` +
          `opacity:${opacity.toFixed(3)};` +
          animationStyle,
        lineStyle: animationStyle,
      });
    }
    return drops;
  },

  noop() {
    // 结束层 catchtouch* 占位，阻止触摸冒泡到棋盘手势。
  },
});
