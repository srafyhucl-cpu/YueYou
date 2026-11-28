'use strict';

/**
 * 2048 合并音效与分级触觉。
 * 溯源：对应 lib/features/audio/services/sfx_service.dart 的 SfxService V4。
 *
 * 解析式线性 chirp 相位保持完全一致：
 * φ(t) = 2π(f₀t + (f₁-f₀)t²/2T)  [t < T]
 * φ(t) = φ(T) + 2πf₁(t-T)        [t ≥ T]
 */
const SAMPLE_RATE = 44100;
const ATTACK_SECONDS = 0.003;

// 溯源：sfx_service.dart _tierWavs 的四阶段参数，顺序不可调整。
const SFX_TIERS = Object.freeze([
  Object.freeze({
    freqStart: 440,
    freqEnd: 880,
    chirpMs: 100,
    decayRate: 16,
    durationMs: 300,
    volume: 0.12,
  }),
  Object.freeze({
    freqStart: 400,
    freqEnd: 900,
    chirpMs: 110,
    decayRate: 14,
    durationMs: 340,
    volume: 0.15,
  }),
  Object.freeze({
    freqStart: 350,
    freqEnd: 950,
    chirpMs: 120,
    decayRate: 12,
    durationMs: 380,
    volume: 0.18,
  }),
  Object.freeze({
    freqStart: 330,
    freqEnd: 1000,
    chirpMs: 130,
    decayRate: 10,
    durationMs: 420,
    volume: 0.22,
  }),
]);

/**
 * 溯源：sfx_service.dart _getTier()：
 * ≤16 / ≤128 / ≤1024 / >1024 四阶段。
 */
function getTier(mergedValue) {
  if (mergedValue <= 16) return 0;
  if (mergedValue <= 128) return 1;
  if (mergedValue <= 1024) return 2;
  return 3;
}

/**
 * 生成与 Dart WAV 生成器等价的归一化 PCM 浮点采样。
 * 溯源：sfx_service.dart _generateMergeTone()：
 * 3ms 余弦柔攻击、解析式 chirp、exp(-t * decayRate) 指数衰减。
 *
 * 平台差异：Dart 将采样乘以 32767 写入 16-bit PCM；
 * WebAudio AudioBuffer 直接接收 -1..1 的 Float32 数据。
 */
function buildChirpSamples(tierIndex, sampleRate = SAMPLE_RATE) {
  const tier = SFX_TIERS[tierIndex];
  if (!tier) return new Float32Array(0);

  const numSamples = Math.round((sampleRate * tier.durationMs) / 1000);
  const samples = new Float32Array(numSamples);
  const chirpT = tier.chirpMs / 1000;
  const attackEnd = Math.round(sampleRate * ATTACK_SECONDS);
  const phaseAtChirpEnd =
    2 *
    Math.PI *
    (tier.freqStart * chirpT +
      ((tier.freqEnd - tier.freqStart) * chirpT) / 2);

  for (let index = 0; index < numSamples; index++) {
    const t = index / sampleRate;

    // 溯源：sfx_service.dart 3ms 柔攻击。
    let attack = 1;
    if (index < attackEnd) {
      attack = 0.5 - 0.5 * Math.cos((Math.PI * index) / attackEnd);
    }

    // 溯源：sfx_service.dart 解析式上行 chirp，保证相位连续。
    let phase;
    if (t < chirpT) {
      phase =
        2 *
        Math.PI *
        (tier.freqStart * t +
          ((tier.freqEnd - tier.freqStart) * t * t) / (2 * chirpT));
    } else {
      phase =
        phaseAtChirpEnd + 2 * Math.PI * tier.freqEnd * (t - chirpT);
    }

    // 溯源：sfx_service.dart exponentialRampToValueAtTime 等效包络。
    const envelope = Math.exp(-t * tier.decayRate);
    samples[index] =
      Math.sin(phase) * envelope * tier.volume * attack;
  }

  return samples;
}

class GameSfx {
  constructor() {
    this._enabled = true;
    this._context = null;
    this._tierBuffers = [];
    this._activeSource = null;
    this._vibrationTimers = new Set();
    this._disposed = false;
  }

  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
  }

  isEnabled() {
    return this._enabled;
  }

  /**
   * 初始化 WebAudioContext。
   * 平台映射：小程序使用 wx.createWebAudioContext() 替代 Dart audioplayers。
   * 若基础库或设备不支持，则保留阶段映射与触觉，静默降级为无合并音效。
   */
  init() {
    if (this._context || this._disposed) return;
    if (
      typeof wx === 'undefined' ||
      typeof wx.createWebAudioContext !== 'function'
    ) {
      return;
    }
    try {
      this._context = wx.createWebAudioContext();
    } catch (error) {
      // 溯源：SfxService 对音频初始化失败的处理语义是“不阻断游戏”。
      this._context = null;
    }
  }

  _resumeContext() {
    if (!this._context) return;
    try {
      if (
        this._context.state === 'suspended' &&
        typeof this._context.resume === 'function'
      ) {
        const resumeResult = this._context.resume();
        if (resumeResult && typeof resumeResult.catch === 'function') {
          resumeResult.catch(() => {
            // 溯源：音频恢复失败时仅降级，不影响游戏状态。
          });
        }
      }
    } catch (error) {
      // 溯源：音频恢复失败时仅降级，不影响游戏状态。
    }
  }

  /**
   * 触觉分级。
   * 溯源：sfx_service.dart playMoveFeedback()：
   * ≤16 light；≤128 medium；≤1024 heavy；>1024 heavy 两次，间隔 40ms。
   *
   * 平台映射：Flutter HapticFeedback.light/medium/heavyImpact
   * → wx.vibrateShort({ type: 'light'|'medium'|'heavy' })。
   */
  playMoveFeedback(mergedValue) {
    if (!this._enabled || this._disposed) return;
    if (typeof wx === 'undefined' || typeof wx.vibrateShort !== 'function') {
      return;
    }

    let type = 'light';
    if (mergedValue <= 16) {
      type = 'light';
    } else if (mergedValue <= 128) {
      type = 'medium';
    } else {
      type = 'heavy';
    }

    this._vibrate(type);

    if (mergedValue > 1024) {
      const timer = setTimeout(() => {
        this._vibrationTimers.delete(timer);
        if (!this._disposed) this._vibrate('heavy');
      }, 40);
      this._vibrationTimers.add(timer);
    }
  }

  _vibrate(type) {
    try {
      wx.vibrateShort({
        type,
        fail() {
          // 平台映射：部分 Android/开发者工具不支持 type，失败时静默降级。
        },
      });
    } catch (error) {
      // 平台映射：触觉不可用时不影响游戏主流程。
    }
  }

  /**
   * 合并音效。
   * 溯源：sfx_service.dart playMerge()：先触发分级触觉，再播放对应阶段 Chirp。
   */
  playMerge(mergedValue) {
    if (!this._enabled || this._disposed) return;
    this.playMoveFeedback(mergedValue);
    this._playChirp(getTier(mergedValue));
  }

  _playChirp(tierIndex) {
    this.init();
    if (!this._context) return;
    this._resumeContext();

    const buffer = this._getTierBuffer(tierIndex);
    if (buffer) {
      this._playBuffer(buffer, tierIndex);
      return;
    }

    /*
     * 降级路径：若 createBuffer/copyToChannel 能力受限，则用 OscillatorNode
     * 的频率曲线复现同一线性 chirp 的瞬时频率 φ'(t)/2π：
     * f(t) = f₀ + (f₁-f₀)t/T。
     * 包络与四阶段参数仍来自 SFX_TIERS，不改变档位映射。
     */
    this._playOscillatorFallback(tierIndex);
  }

  _getTierBuffer(tierIndex) {
    if (!this._context) return null;
    if (this._tierBuffers[tierIndex]) {
      return this._tierBuffers[tierIndex];
    }

    try {
      if (typeof this._context.createBuffer !== 'function') return null;
      const samples = buildChirpSamples(tierIndex);
      const buffer = this._context.createBuffer(
        1,
        samples.length,
        SAMPLE_RATE
      );

      if (typeof buffer.getChannelData === 'function') {
        buffer.getChannelData(0).set(samples);
      } else if (typeof buffer.copyToChannel === 'function') {
        buffer.copyToChannel(samples, 0);
      } else {
        return null;
      }

      this._tierBuffers[tierIndex] = buffer;
      return buffer;
    } catch (error) {
      // 平台映射：AudioBuffer 能力受限时切换到 OscillatorNode 降级路径。
      return null;
    }
  }

  _playBuffer(buffer, tierIndex) {
    try {
      this._stopActiveSource();
      if (typeof this._context.createBufferSource !== 'function') {
        this._playOscillatorFallback(tierIndex);
        return;
      }
      const source = this._context.createBufferSource();
      source.buffer = buffer;
      source.connect(this._context.destination);
      source.start(0);
      this._activeSource = source;
      source.onended = () => {
        if (this._activeSource === source) this._activeSource = null;
      };
    } catch (error) {
      // 平台映射：播放失败时静默降级，不阻断合并与计分。
    }
  }

  _playOscillatorFallback(tierIndex) {
    if (!this._context) return;
    const tier = SFX_TIERS[tierIndex];
    if (!tier) return;

    try {
      if (
        typeof this._context.createOscillator !== 'function' ||
        typeof this._context.createGain !== 'function'
      ) {
        return;
      }

      this._stopActiveSource();
      const now = Number(this._context.currentTime) || 0;
      const chirpSeconds = tier.chirpMs / 1000;
      const durationSeconds = tier.durationMs / 1000;
      const oscillator = this._context.createOscillator();
      const gain = this._context.createGain();

      oscillator.type = 'sine';
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(tier.volume, now + ATTACK_SECONDS);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        now + durationSeconds
      );

      if (
        oscillator.frequency &&
        typeof oscillator.frequency.setValueCurveAtTime === 'function'
      ) {
        const curve = new Float32Array(64);
        for (let index = 0; index < curve.length; index++) {
          const progress = index / (curve.length - 1);
          curve[index] =
            tier.freqStart + (tier.freqEnd - tier.freqStart) * progress;
        }
        oscillator.frequency.setValueCurveAtTime(
          curve,
          now,
          chirpSeconds
        );
      } else if (
        oscillator.frequency &&
        typeof oscillator.frequency.linearRampToValueAtTime === 'function'
      ) {
        oscillator.frequency.setValueAtTime(tier.freqStart, now);
        oscillator.frequency.linearRampToValueAtTime(
          tier.freqEnd,
          now + chirpSeconds
        );
      } else if (oscillator.frequency) {
        oscillator.frequency.value = tier.freqStart;
      }

      oscillator.connect(gain);
      gain.connect(this._context.destination);
      oscillator.start(now);
      oscillator.stop(now + durationSeconds);
      this._activeSource = oscillator;
      oscillator.onended = () => {
        if (this._activeSource === oscillator) {
          this._activeSource = null;
        }
      };
    } catch (error) {
      // 平台映射：振荡器能力缺失时保留触觉，静默放弃音频。
    }
  }

  _stopActiveSource() {
    if (!this._activeSource) return;
    try {
      this._activeSource.stop(0);
    } catch (error) {
      // 溯源：SfxService 播放前 stop 旧音源，失败不影响新音源。
    }
    this._activeSource = null;
  }

  dispose() {
    this._disposed = true;
    for (const timer of this._vibrationTimers) clearTimeout(timer);
    this._vibrationTimers.clear();
    this._stopActiveSource();
    this._tierBuffers = [];

    if (this._context) {
      try {
        if (typeof this._context.close === 'function') {
          const closeResult = this._context.close();
          if (closeResult && typeof closeResult.catch === 'function') {
            closeResult.catch(() => {
              // 溯源：SfxService.dispose 对平台通道异常静默处理。
            });
          }
        }
      } catch (error) {
        // 溯源：SfxService.dispose 对平台通道异常静默处理。
      }
    }
    this._context = null;
  }
}

module.exports = {
  GameSfx,
  SFX_TIERS,
  getTier,
  buildChirpSamples,
  SAMPLE_RATE,
};
