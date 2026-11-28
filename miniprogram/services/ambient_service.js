'use strict';

/**
 * 意境背景氛围音（小程序平台映射）。
 *
 * 溯源：lib/features/audio/services/ambient_service.dart 全文。
 *
 * 平台差异：
 * - Flutter 使用 audioplayers 播放内存 WAV；小程序使用
 *   wx.createWebAudioContext() 生成同一套 PCM 采样并写入 AudioBuffer 循环。
 * - Flutter 的 AudioContextAndroid(audioFocus: none) 用于避免抢占 TTS 焦点；
 *   WebAudioContext 本身与 InnerAudioContext 混流，无需重复设置音频焦点。
 * - AudioBuffer 循环能力受限时，退化为 ScriptProcessorNode 按同一采样序列循环。
 */

// 溯源：ambient_service.dart _generateAmbientWav 的 sampleRate 默认值 44100。
const SAMPLE_RATE = 44100;
// 溯源：ambient_service.dart _generateAmbientWav 的 durationMs 实际默认值 30000。
// 源码文档注释写作“3 秒”，但参数与 WAV 测试均以 30000ms 为准，这里按实际参数复刻。
const DURATION_MS = 30000;
// 溯源：ambient_service.dart _style 初始值与 settings_store.js 默认风格。
const DEFAULT_STYLE = 'wuxia';
// 溯源：ambient_service.dart _volume 初始值 0.5。
const DEFAULT_VOLUME = 0.5;
const WARM_STYLE = 'warm';

// 溯源：ambient_service.dart _generateAmbientWav 的 16 路 Voss-McCartney 状态。
const PINK_CHANNELS = 16;
// 溯源：ambient_service.dart 的 Warm 风格每 4410 个采样追加一次随机抖动。
const WARM_FLUCTUATION_INTERVAL = 4410;
// 溯源：ambient_service.dart 的 fadeLen = (sampleRate * 0.005).round()。
// 源码文档注释写作“50ms”，但代码系数是 0.005 秒（5ms），这里严格按代码复刻。
const FADE_SECONDS = 0.005;
const INT16_SCALE = 32767;
const INT16_MIN = -32768;
const INT16_MAX = 32767;
const FLOAT_PCM_SCALE = 32768;

// 平台映射：分块生成 30 秒 PCM，避免首次启动时长时间占用小程序渲染线程。
const RENDER_CHUNK_SIZE = 16384;
// 平台映射：AudioBuffer 循环不可用时的 ScriptProcessorNode 回调块大小。
const STREAM_BUFFER_SIZE = 4096;

// 溯源：ambient_service.dart 使用 Random(42)；
// 以下常量复刻 Dart VM math_patch.dart 的 64 位 Multiply-with-Carry 状态机。
const DART_MWC_A = 0xffffda61;
const DART_RANDOM_POW2_26 = 1 << 26;
const DART_RANDOM_POW2_27 = 1 << 27;
const DART_RANDOM_POW2_53 = 9007199254740992;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// 溯源：Dart double.round() 在 .5 时远离 0；JS Math.round(-0.5) 会得到 -0。
function dartRound(value) {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

function add64(a, b) {
  const lowSum = a[1] + b[1];
  const low = lowSum >>> 0;
  const carry = lowSum >= 0x100000000 ? 1 : 0;
  return [(a[0] + b[0] + carry) >>> 0, low];
}

function not64(value) {
  return [(~value[0]) >>> 0, (~value[1]) >>> 0];
}

function xor64(a, b) {
  return [(a[0] ^ b[0]) >>> 0, (a[1] ^ b[1]) >>> 0];
}

function shiftLeft64(value, bits) {
  const high = value[0] >>> 0;
  const low = value[1] >>> 0;
  if (bits === 0) return [high, low];
  if (bits < 32) {
    return [
      ((high << bits) | (low >>> (32 - bits))) >>> 0,
      (low << bits) >>> 0
    ];
  }
  if (bits === 32) return [low, 0];
  if (bits < 64) return [(low << (bits - 32)) >>> 0, 0];
  return [0, 0];
}

function shiftRight64(value, bits) {
  const high = value[0] >>> 0;
  const low = value[1] >>> 0;
  if (bits === 0) return [high, low];
  if (bits < 32) {
    return [
      high >>> bits,
      ((low >>> bits) | (high << (32 - bits))) >>> 0
    ];
  }
  if (bits === 32) return [0, high];
  if (bits < 64) return [0, high >>> (bits - 32)];
  return [0, 0];
}

function multiply64BySmall(value, multiplier) {
  const high = value[0] >>> 0;
  const low = value[1] >>> 0;
  const lowLow = low & 0xffff;
  const lowHigh = low >>> 16;
  const product0 = lowLow * multiplier;
  const product1 = lowHigh * multiplier;
  const lowSum =
    product0 + (product1 & 0xffff) * 0x10000;
  const lowResult = lowSum >>> 0;
  const carry = Math.floor(lowSum / 0x100000000);

  const highLow = high & 0xffff;
  const highHigh = high >>> 16;
  const highProduct0 = highLow * multiplier;
  const highProduct1 = highHigh * multiplier;
  const highSum =
    highProduct0 +
    (highProduct1 & 0xffff) * 0x10000 +
    (product1 >>> 16) +
    carry;

  return [highSum >>> 0, lowResult];
}

function multiply32x32To64(a, b) {
  const aLow = a & 0xffff;
  const aHigh = a >>> 16;
  const bLow = b & 0xffff;
  const bHigh = b >>> 16;
  const product0 = aLow * bLow;
  const product1 = aHigh * bLow;
  const product2 = aLow * bHigh;
  const product3 = aHigh * bHigh;
  const middle =
    (product0 >>> 16) +
    (product1 & 0xffff) +
    (product2 & 0xffff);
  const low =
    (middle & 0xffff) * 0x10000 +
    (product0 & 0xffff);
  const high =
    product3 +
    (product1 >>> 16) +
    (product2 >>> 16) +
    (middle >>> 16);
  return [high >>> 0, low >>> 0];
}

function setupDartSeed(seed) {
  // 溯源：Dart VM math_patch.dart _setupSeed 的 Thomas Wang 64-bit mix。
  let state = [0, seed >>> 0];
  state = add64(not64(state), shiftLeft64(state, 21));
  state = xor64(state, shiftRight64(state, 24));
  state = multiply64BySmall(state, 265);
  state = xor64(state, shiftRight64(state, 14));
  state = multiply64BySmall(state, 21);
  state = xor64(state, shiftRight64(state, 28));
  state = add64(state, shiftLeft64(state, 31));
  if (state[0] === 0 && state[1] === 0) {
    state = [0, 0x5a17];
  }
  return state;
}

/**
 * 复刻 Dart Random(42) 的确定性序列。
 * 溯源：Dart VM math_patch.dart _Random 的 MWC 与 nextDouble 位组合。
 */
class DartRandom {
  constructor(seed) {
    this._state = setupDartSeed(seed);
    // 溯源：Dart Random 工厂构造后连续预热 4 次 _nextState。
    for (let index = 0; index < 4; index++) {
      this._nextState();
    }
  }

  _nextState() {
    // 溯源：math_patch.dart _nextState 的 A=0xffffda61、state=(A*lo)+hi。
    const product = multiply32x32To64(
      DART_MWC_A,
      this._state[1]
    );
    const lowSum = product[1] + this._state[0];
    const carry = lowSum >= 0x100000000 ? 1 : 0;
    this._state = [
      (product[0] + carry) >>> 0,
      lowSum >>> 0
    ];
  }

  _nextPowerOfTwo(max) {
    this._nextState();
    return this._state[1] & (max - 1);
  }

  nextDouble() {
    // 溯源：math_patch.dart nextDouble：
    // (nextInt(2^26) * 2^27 + nextInt(2^27)) / 2^53。
    return (
      this._nextPowerOfTwo(DART_RANDOM_POW2_26) *
        DART_RANDOM_POW2_27 +
      this._nextPowerOfTwo(DART_RANDOM_POW2_27)
    ) / DART_RANDOM_POW2_53;
  }
}

function getAmbientParameters(style) {
  const isWarm = style === WARM_STYLE;
  return {
    isWarm: isWarm,
    // 溯源：ambient_service.dart isWarm ? 45 : 60。
    humHz: isWarm ? 45 : 60,
    // 溯源：ambient_service.dart humVol = isWarm ? 0.08 : 0.18。
    humVol: isWarm ? 0.08 : 0.18,
    // 溯源：ambient_service.dart noiseVol = isWarm ? 0.15 : 0.12。
    noiseVol: isWarm ? 0.15 : 0.12,
    // 溯源：ambient_service.dart lowPassWeight = isWarm ? 0.8 : 0.92。
    lowPassWeight: isWarm ? 0.8 : 0.92
  };
}

class AmbientRenderer {
  constructor(style, sampleRate, durationMs) {
    const parameters = getAmbientParameters(style);
    this._sampleRate = sampleRate;
    this._numSamples = dartRound(
      (sampleRate * durationMs) / 1000
    );
    // 溯源：ambient_service.dart fadeLen = (sampleRate * 0.005).round()。
    this._fadeLength = dartRound(sampleRate * FADE_SECONDS);
    this._isWarm = parameters.isWarm;
    this._humHz = parameters.humHz;
    this._humVol = parameters.humVol;
    this._noiseVol = parameters.noiseVol;
    this._lowPassWeight = parameters.lowPassWeight;

    // 溯源：ambient_service.dart Random(42)。
    this._random = new DartRandom(42);
    this._pinkState = new Float64Array(PINK_CHANNELS);
    this._pinkRunningSum = 0;
    this._lastNoise = 0;
  }

  get length() {
    return this._numSamples;
  }

  render(target, start, end) {
    for (let index = start; index < end; index++) {
      const time = index / this._sampleRate;

      // 溯源：ambient_service.dart Voss-McCartney 的 16 路分频随机更新。
      for (let channel = 0; channel < PINK_CHANNELS; channel++) {
        if (index % (1 << channel) === 0) {
          const oldValue = this._pinkState[channel];
          this._pinkState[channel] =
            this._random.nextDouble() * 2 - 1;
          this._pinkRunningSum +=
            this._pinkState[channel] - oldValue;
        }
      }

      let pink = clamp(
        this._pinkRunningSum / PINK_CHANNELS,
        -1,
        1
      );

      // 溯源：ambient_service.dart Warm 风格每 4410 采样增加随机抖动。
      if (
        this._isWarm &&
        index % WARM_FLUCTUATION_INTERVAL === 0
      ) {
        pink *= 0.8 + this._random.nextDouble() * 0.4;
      }

      // 溯源：ambient_service.dart 一阶低通：
      // lastNoise * lowPassWeight + pink * (1 - lowPassWeight)。
      pink =
        this._lastNoise * this._lowPassWeight +
        pink * (1 - this._lowPassWeight);
      this._lastNoise = pink;

      // 溯源：ambient_service.dart 60/45Hz 工频嗡鸣基波与二次谐波 7:3 叠加。
      const hum =
        Math.sin(2 * Math.PI * this._humHz * time) * 0.7 +
        Math.sin(4 * Math.PI * this._humHz * time) * 0.3;
      let signal =
        pink * this._noiseVol + hum * this._humVol;

      // 溯源：ambient_service.dart 头尾淡入淡出：
      // i < fadeLen 时 i/fadeLen；i > numSamples-fadeLen 时 (numSamples-i)/fadeLen。
      if (index < this._fadeLength) {
        signal *= index / this._fadeLength;
      } else if (index > this._numSamples - this._fadeLength) {
        signal *=
          (this._numSamples - index) / this._fadeLength;
      }

      // 溯源：ambient_service.dart 写入 16-bit PCM：
      // (signal * 32767).round().clamp(-32768, 32767)。
      target[index] = clamp(
        dartRound(signal * INT16_SCALE),
        INT16_MIN,
        INT16_MAX
      );
    }
  }
}

/**
 * 同步生成 16-bit PCM 采样，供 Node 校验和缓存首帧使用。
 * 溯源：ambient_service.dart _generateAmbientWav 的采样循环；
 * 平台差异：去掉 WAV 头，直接保留 WebAudio 所需的 Int16 PCM。
 */
function buildAmbientSamples(
  style,
  sampleRate,
  durationMs
) {
  const resolvedRate = sampleRate || SAMPLE_RATE;
  const resolvedDuration = durationMs || DURATION_MS;
  const renderer = new AmbientRenderer(
    style || DEFAULT_STYLE,
    resolvedRate,
    resolvedDuration
  );
  const samples = new Int16Array(renderer.length);
  renderer.render(samples, 0, samples.length);
  return samples;
}

function buildAmbientSamplesAsync(style) {
  return new Promise(function (resolve) {
    const renderer = new AmbientRenderer(
      style || DEFAULT_STYLE,
      SAMPLE_RATE,
      DURATION_MS
    );
    const samples = new Int16Array(renderer.length);
    let offset = 0;

    function renderNextChunk() {
      const end = Math.min(
        renderer.length,
        offset + RENDER_CHUNK_SIZE
      );
      try {
        renderer.render(samples, offset, end);
      } catch (error) {
        resolve(null);
        return;
      }
      offset = end;
      if (offset < renderer.length) {
        setTimeout(renderNextChunk, 0);
      } else {
        resolve(samples);
      }
    }

    setTimeout(renderNextChunk, 0);
  });
}

class AmbientService {
  constructor() {
    this._context = null;
    this._gain = null;
    this._source = null;
    this._streamNode = null;
    this._audioBuffer = null;
    this._audioBufferStyle = null;
    this._initialized = false;
    this._enabled = true;
    this._volume = DEFAULT_VOLUME;
    this._style = DEFAULT_STYLE;
    this._pausedByLifecycle = false;
    this._playbackEpoch = 0;
    this._sampleCache = Object.create(null);
    this._samplePromises = Object.create(null);
  }

  /**
   * 初始化 WebAudioContext。
   * 溯源：ambient_service.dart AmbientService.init 的播放器初始化与失败静默降级。
   */
  init() {
    if (this._initialized) return;
    if (
      typeof wx === 'undefined' ||
      typeof wx.createWebAudioContext !== 'function'
    ) {
      return;
    }

    try {
      const context = wx.createWebAudioContext();
      if (
        !context ||
        typeof context.createGain !== 'function' ||
        !context.destination
      ) {
        return;
      }
      const gain = context.createGain();
      gain.gain.value = this._volume;
      gain.connect(context.destination);
      this._context = context;
      this._gain = gain;
      this._initialized = true;
      this._resumeContext();
    } catch (error) {
      // 溯源：ambient_service.dart init 失败后保持 _initialized=false。
      this._context = null;
      this._gain = null;
      this._initialized = false;
    }
  }

  /**
   * 页面启动时无副作用地同步三项设置。
   *
   * 平台差异：Flutter 由 main.dart 的 Bootstrapper 在全局同步设置；
   * 小程序页面没有该全局层，因此先写入状态，再由生命周期显式启停。
   */
  configure(options) {
    const config = options || {};
    if (typeof config.enabled === 'boolean') {
      this._enabled = config.enabled;
    }
    if (config.volume !== undefined) {
      this._volume = this._normalizeVolume(config.volume);
    }
    if (
      typeof config.style === 'string' &&
      config.style.length > 0
    ) {
      this._style = config.style;
    }
    if (this._gain) {
      this._gain.gain.value = this._volume;
    }
  }

  /**
   * 设置启用状态。
   * 溯源：ambient_service.dart setEnabled：
   * true 立即开始，false 立即停止；未初始化时只更新状态。
   */
  async setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    if (!this._initialized) return;
    if (this._enabled) {
      await this._startIfNeeded();
    } else {
      this._stopPlayback();
    }
  }

  /**
   * 设置风格。
   * 溯源：ambient_service.dart setStyle：
   * 风格未变化时早返；启用且已初始化时立即重新生成并播放。
   */
  async setStyle(style) {
    if (typeof style !== 'string' || style.length === 0) {
      return;
    }
    if (this._style === style) return;
    this._style = style;
    if (this._enabled && this._initialized) {
      await this._startIfNeeded();
    }
  }

  /**
   * 设置输出增益。
   * 溯源：ambient_service.dart setVolume 的 0.0–1.0 clamp。
   */
  async setVolume(volume) {
    this._volume = this._normalizeVolume(volume);
    if (this._gain) {
      this._gain.gain.value = this._volume;
    }
  }

  /**
   * App 切后台/阅读页隐藏时暂停。
   * 溯源：ambient_service.dart pause：未初始化或未启用时早返；
   * 记录 _pausedByLifecycle 后暂停播放器。
   */
  async pause() {
    if (!this._initialized || !this._enabled) return;
    this._pausedByLifecycle = true;
    this._stopPlayback();
  }

  /**
   * App 回前台/阅读页显示时恢复。
   * 溯源：ambient_service.dart resume：仅在生命周期暂停后重新开始播放。
   * 平台差异：同时尝试恢复 suspended 的 WebAudioContext，绕过小程序自动播放限制。
   */
  async resume() {
    if (!this._initialized || !this._enabled) return;
    this._resumeContext();
    if (this._pausedByLifecycle) {
      this._pausedByLifecycle = false;
      await this._startIfNeeded();
    }
  }

  /**
   * 释放平台资源。
   * 溯源：ambient_service.dart dispose：
   * 清理播放器、初始化标记与生命周期暂停标记，平台异常静默处理。
   */
  dispose() {
    this._stopPlayback();
    if (this._context) {
      try {
        if (typeof this._context.close === 'function') {
          const closeResult = this._context.close();
          if (
            closeResult &&
            typeof closeResult.catch === 'function'
          ) {
            closeResult.catch(function () {});
          }
        }
      } catch (error) {
        // 溯源：ambient_service.dart dispose 对平台通道异常静默处理。
      }
    }
    this._context = null;
    this._gain = null;
    this._audioBuffer = null;
    this._audioBufferStyle = null;
    this._initialized = false;
    this._pausedByLifecycle = false;
  }

  _normalizeVolume(volume) {
    const parsed = Number(volume);
    if (!Number.isFinite(parsed)) {
      return DEFAULT_VOLUME;
    }
    return clamp(parsed, 0.0, 1.0);
  }

  _resumeContext() {
    if (!this._context) return;
    try {
      if (
        this._context.state === 'suspended' &&
        typeof this._context.resume === 'function'
      ) {
        const resumeResult = this._context.resume();
        if (
          resumeResult &&
          typeof resumeResult.catch === 'function'
        ) {
          resumeResult.catch(function () {
            // 平台差异：自动播放策略拒绝时，等待下一次用户触摸重试。
          });
        }
      }
    } catch (error) {
      // 平台差异：上下文恢复失败时保持静音，不影响 TTS。
    }
  }

  async _startIfNeeded() {
    if (
      !this._context ||
      !this._gain ||
      !this._enabled
    ) {
      return;
    }

    const epoch = this._playbackEpoch + 1;
    this._playbackEpoch = epoch;
    this._stopCurrentSource();

    const samples = await this._getSamples(this._style);
    if (
      !samples ||
      epoch !== this._playbackEpoch ||
      !this._context ||
      !this._gain ||
      !this._enabled
    ) {
      return;
    }

    this._resumeContext();
    const buffer = this._createAudioBuffer(
      this._style,
      samples
    );
    if (buffer) {
      this._playBuffer(buffer);
      return;
    }
    // 平台差异：AudioBuffer/循环能力受限时，用同一 PCM 序列流式循环。
    this._playStream(samples);
  }

  _getSamples(style) {
    if (this._sampleCache[style]) {
      return Promise.resolve(this._sampleCache[style]);
    }
    if (this._samplePromises[style]) {
      return this._samplePromises[style];
    }

    const promise = buildAmbientSamplesAsync(style)
      .then((samples) => {
        if (samples) {
          this._sampleCache[style] = samples;
        }
        return samples;
      })
      .catch(function () {
        return null;
      })
      .then((samples) => {
        delete this._samplePromises[style];
        return samples;
      });

    this._samplePromises[style] = promise;
    return promise;
  }

  _createAudioBuffer(style, samples) {
    if (
      this._audioBuffer &&
      this._audioBufferStyle === style
    ) {
      return this._audioBuffer;
    }
    if (
      !this._context ||
      typeof this._context.createBuffer !== 'function'
    ) {
      return null;
    }

    this._audioBuffer = null;
    this._audioBufferStyle = null;
    try {
      const buffer = this._context.createBuffer(
        1,
        samples.length,
        SAMPLE_RATE
      );
      if (typeof buffer.getChannelData === 'function') {
        const channel = buffer.getChannelData(0);
        for (let index = 0; index < samples.length; index++) {
          // 平台差异：Dart 的 16-bit WAV 样本转 WebAudio -1..1 Float32。
          channel[index] =
            samples[index] / FLOAT_PCM_SCALE;
        }
      } else if (typeof buffer.copyToChannel === 'function') {
        const channel = new Float32Array(samples.length);
        for (let index = 0; index < samples.length; index++) {
          channel[index] =
            samples[index] / FLOAT_PCM_SCALE;
        }
        buffer.copyToChannel(channel, 0);
      } else {
        return null;
      }
      this._audioBuffer = buffer;
      this._audioBufferStyle = style;
      return buffer;
    } catch (error) {
      return null;
    }
  }

  _playBuffer(buffer) {
    if (
      !this._context ||
      !this._gain ||
      typeof this._context.createBufferSource !== 'function'
    ) {
      return false;
    }

    try {
      const source = this._context.createBufferSource();
      source.buffer = buffer;
      // 溯源：ambient_service.dart init 的 ReleaseMode.loop。
      source.loop = true;
      source.loopStart = 0;
      source.loopEnd = buffer.duration;
      source.connect(this._gain);
      source.start(0);
      this._source = source;
      source.onended = () => {
        if (this._source === source) {
          this._source = null;
        }
      };
      return true;
    } catch (error) {
      return false;
    }
  }

  _playStream(samples) {
    if (
      !this._context ||
      !this._gain ||
      typeof this._context.createScriptProcessor !==
        'function'
    ) {
      return;
    }

    try {
      const node = this._context.createScriptProcessor(
        STREAM_BUFFER_SIZE,
        1,
        1
      );
      let cursor = 0;
      node.onaudioprocess = function (event) {
        const output =
          event.outputBuffer.getChannelData(0);
        for (
          let index = 0;
          index < output.length;
          index++
        ) {
          output[index] =
            samples[cursor] / FLOAT_PCM_SCALE;
          cursor++;
          if (cursor >= samples.length) {
            cursor = 0;
          }
        }
      };
      node.connect(this._gain);
      this._streamNode = node;
    } catch (error) {
      this._streamNode = null;
    }
  }

  _stopCurrentSource() {
    if (this._source) {
      const source = this._source;
      this._source = null;
      try {
        source.stop(0);
      } catch (error) {
        // 音源可能已被平台停止。
      }
      try {
        source.disconnect();
      } catch (error) {
        // 部分基础库不支持显式 disconnect。
      }
      source.onended = null;
    }

    if (this._streamNode) {
      const node = this._streamNode;
      this._streamNode = null;
      try {
        node.onaudioprocess = null;
        node.disconnect();
      } catch (error) {
        // ScriptProcessorNode 已失效时无需二次处理。
      }
    }
  }

  _stopPlayback() {
    this._playbackEpoch++;
    this._stopCurrentSource();
  }
}

const ambientService = new AmbientService();

module.exports = {
  AmbientService,
  ambientService,
  buildAmbientSamples,
  DartRandom
};
