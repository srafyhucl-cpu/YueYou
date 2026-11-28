// 阅游小程序 TTS 执行层 + 双轨播放状态机。
// 溯源：对应 tts_engine_service.dart（下载重试/播放/倍速/音量）+
// tts_audio_notifier.dart（生产者-消费者预加载队列、Session Sentry）+
// tts_audio_downloader.dart（两步下载、指数退避）。
//
// 小程序硬约束：没有系统 TTS，Flutter 版 flutter_tts 本地降级改为
// 「重试耗尽后通过回调提示 CyberToast」，不再伪造本地朗读。
const ENV = require('../config/env.js');
const { request, downloadFile } = require('../utils/request.js');
const ttsCache = require('./tts_cache.js');
const storage = require('../utils/storage.js');

// 溯源：对应 cyber_error_messages.dart 的 TTS 文案。
// 小程序无法 import Dart，只能逐字复制常量，禁止自行改写。
const ERROR_MESSAGES = {
  ttsNodeUnresponsive: '语音服务暂不可用，请检查网络后重试',
  ttsConnectTimeout: '服务连接超时，请检查网络设置',
  ttsRequestTimeout: '请求处理超时，请稍后重试',
  ttsAudioLoadTimeout: '语音加载缓慢，为您切换至本地语音',
  ttsServerErrorCode: function (code) {
    return '服务器繁忙，请稍后重试 (错误码: ' + code + ')';
  },
  ttsFallbackDisconnected: '云端连接因网络波动断开，已自动切换为本地语音',
  ttsFallbackTimeout: '云端资源加载失败，正在使用本地语音播放',
  ttsInvalidFormat: '语音数据异常，请确保应用为最新版或稍后重试',
  ttsNotJsonObject: '语音服务暂不支持该解析，请稍后重试',
  ttsMissingUrl: '获取语音地址失败，请重新尝试',
  ttsRequireBookFirst: '请先导入一部书籍，再开启语音朗读',
  ttsNoContentRequiresBook: '当前没有内容可以朗读，请先选择一部书籍',
  ttsIdleTimeout: '您已经休息很久啦，为了省电，语音已自动暂停',
  ttsAudioParamFailed: '语音参数调节失败，请重启功能重试'
};

// 溯源：tts_engine_service.dart _speedTiers 常量。
const SPEED_TIERS = [1.0, 1.2, 1.5, 2.0, 2.5, 0.7];
const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';

// 溯源：settings_provider.dart voice 白名单，须与服务端 allowedVoices 同步。
const ALLOWED_VOICES = [
  'zh-CN-XiaoxiaoNeural',
  'zh-CN-YunxiNeural',
  'zh-CN-YunjianNeural',
  'zh-CN-XiaoyiNeural',
  'zh-CN-XiaomengNeural'
];

// 溯源：tts_engine_service.dart playFile 的 1024 字节播放门禁。
const MIN_AUDIO_BYTES = 1024;

// 溯源：tts_audio_notifier.dart _playFile 的 30 秒播放熔断。
const PLAY_TIMEOUT_MS = 30 * 1000;

const STORAGE_KEYS = {
  voice: 'setting_voice',
  rate: 'setting_tts_rate',
  volume: 'setting_ambient_vol'
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sleep(milliseconds) {
  return new Promise(function (resolve) {
    setTimeout(resolve, milliseconds);
  });
}

function normalizeVoice(voice) {
  return ALLOWED_VOICES.indexOf(voice) >= 0 ? voice : DEFAULT_VOICE;
}

function readNumber(key, fallback) {
  const value = storage.get(key, fallback);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseHttpStatus(error) {
  if (error && typeof error.statusCode === 'number') {
    return error.statusCode;
  }
  const match = /^HTTP\s+(\d+)/i.exec(error && error.message ? error.message : '');
  return match ? Number(match[1]) : 0;
}

function fileSize(path) {
  try {
    return wx.getFileSystemManager().statSync(path).size || 0;
  } catch (error) {
    return 0;
  }
}

function removeFile(path) {
  if (!path) return;
  try {
    wx.getFileSystemManager().unlinkSync(path);
  } catch (error) {
    // 临时文件可能已被系统回收，删除失败可容忍。
  }
}

class TtsEngineService {
  constructor() {
    // 溯源：settings_provider.dart 的 voice / ttsRate / ambientVol。
    this._voice = normalizeVoice(storage.get(STORAGE_KEYS.voice, DEFAULT_VOICE));
    this._playbackRate = readNumber(STORAGE_KEYS.rate, 1.0);
    this._volume = clamp(readNumber(STORAGE_KEYS.volume, 0.5), 0.0, 1.0);

    // 溯源：tts_audio_state.dart 的五态 + TtsAudioIdle。
    this._state = 'idle';
    this._lastError = null;
    this._errorTimestamp = 0;
    this._fallbackNotification = null;

    // 溯源：tts_audio_notifier.dart 双轨泵与会话哨兵字段。
    this._disposed = false;
    this._pumpActive = false;
    this._runnerEpoch = 0;
    this._session = 0;
    this._isPausing = false;
    this._pausedGuard = null;
    this._currentItem = null;
    this._currentFilePath = null;
    this._consecutiveFailures = 0;
    // 溯源：tts_engine_service.dart _wakeLockHeld 去重字段。
    this._wakeLockHeld = false;

    // 溯源：TtsAudioBuffer(maxSize: TtsConfig.maxPrefetchQueue)，默认 6。
    this._maxBuffer = Math.max(0, Number(ENV.maxPrefetchQueue) || 6);
    this._buffer = [];

    // 当前句物理进度：onTimeUpdate 驱动提词器逐字扫光。
    this._audioContext = null;
    this._currentDuration = 0;
    this._progress = 0;
    this._playbackFinish = null;
    this._playbackTimer = null;

    this._sentenceSource = null;
    this._onStateChange = null;
    this._onProgress = null;
    this._onError = null;
    this._onFallbackNotification = null;
  }

  // ── 依赖注入 ──────────────────────────────────────────────────────────

  setSentenceSource(source) {
    this._sentenceSource = source;
  }

  setStateChangeListener(listener) {
    this._onStateChange = listener;
  }

  setProgressListener(listener) {
    this._onProgress = listener;
  }

  setErrorListener(listener) {
    this._onError = listener;
  }

  setFallbackNotificationListener(listener) {
    this._onFallbackNotification = listener;
  }

  // ── 只读状态 ──────────────────────────────────────────────────────────

  get state() {
    return this._state;
  }

  get session() {
    return this._session;
  }

  get currentSession() {
    return this._session;
  }

  get currentItem() {
    return this._currentItem;
  }

  get lastError() {
    return this._lastError;
  }

  get errorTimestamp() {
    return this._errorTimestamp;
  }

  get fallbackNotification() {
    return this._fallbackNotification;
  }

  get playbackRate() {
    return this._playbackRate;
  }

  get voice() {
    return this._voice;
  }

  get isEnabled() {
    return this._state !== 'idle';
  }

  get isPlaying() {
    return this._state === 'playing';
  }

  get isPaused() {
    return this._state === 'paused';
  }

  get isError() {
    return this._state === 'error';
  }

  get isActivelyPlaying() {
    // 溯源：tts_audio_notifier.dart isActivelyPlaying 仅认 Playing/Buffering。
    return this._state === 'playing' || this._state === 'buffering';
  }

  get maxBufferedCount() {
    return this._maxBuffer;
  }

  get bufferedCount() {
    return this._buffer.length;
  }

  get bufferHealthRatio() {
    if (this._maxBuffer <= 0) return 1.0;
    return clamp(this._buffer.length / this._maxBuffer, 0.0, 1.0);
  }

  getStateSnapshot() {
    return this._buildStateSnapshot(this._state);
  }

  // ── 设置同步 ──────────────────────────────────────────────────────────

  syncSettingsFromStorage() {
    this._syncSettingsInternal(true);
  }

  _syncSettingsInternal(refreshOnVoiceChange) {
    if (this._disposed) return;
    const nextVoice = normalizeVoice(
      storage.get(STORAGE_KEYS.voice, DEFAULT_VOICE)
    );
    const nextRate = readNumber(STORAGE_KEYS.rate, 1.0);
    const nextVolume = clamp(
      readNumber(STORAGE_KEYS.volume, 0.5),
      0.0,
      1.0
    );
    const voiceChanged = nextVoice !== this._voice;

    this._voice = nextVoice;
    if (this._playbackRate !== nextRate) {
      this._playbackRate = nextRate;
      this._safeSetPlaybackRate(nextRate);
    }
    if (this._volume !== nextVolume) {
      this._volume = nextVolume;
      this._safeSetVolume(nextVolume);
    }

    // 溯源：tts_engine_service.dart _onSettingsChanged 换音色刷新会话。
    if (voiceChanged && refreshOnVoiceChange && this.isActivelyPlaying) {
      this.refreshSession().catch(function () {});
    } else {
      this._emitState();
    }
  }

  cycleSpeed() {
    const currentIndex = SPEED_TIERS.indexOf(this._playbackRate);
    const nextIndex = (currentIndex + 1) % SPEED_TIERS.length;
    this._playbackRate = SPEED_TIERS[nextIndex];
    // 溯源：tts_engine_service.dart cycleSpeed。
    this._safeSetPlaybackRate(this._playbackRate);
    storage.set(STORAGE_KEYS.rate, this._playbackRate);
    this._emitState();
  }

  _safeSetPlaybackRate(rate) {
    if (!this._audioContext) return;
    try {
      this._audioContext.playbackRate = rate;
    } catch (error) {
      this._setLastError(ERROR_MESSAGES.ttsAudioParamFailed);
      this._onError && this._onError(ERROR_MESSAGES.ttsAudioParamFailed);
    }
  }

  _safeSetVolume(volume) {
    if (!this._audioContext) return;
    try {
      this._audioContext.volume = clamp(volume, 0.0, 1.0);
    } catch (error) {
      this._setLastError(ERROR_MESSAGES.ttsAudioParamFailed);
      this._onError && this._onError(ERROR_MESSAGES.ttsAudioParamFailed);
    }
  }

  // ── 公开播放 API ──────────────────────────────────────────────────────

  play() {
    if (this._disposed) return;
    this._clearLastError();
    if (!this._sentenceSource) {
      this.setBusinessError(ERROR_MESSAGES.ttsRequireBookFirst);
      return;
    }

    this._consecutiveFailures = 0;

    if (this._currentFilePath) {
      // 溯源：tts_audio_notifier.dart play() 恢复暂停时把当前文件 prepend。
      const alreadyQueued = this._buffer.some(
        (item) => item.filePath === this._currentFilePath
      );
      if (!alreadyQueued) {
        this._buffer.unshift({
          filePath: this._currentFilePath,
          lineIndex: this._currentItem ? this._currentItem.lineIndex : -1,
          endLineIndex: this._currentItem
            ? this._currentItem.endLineIndex
            : -1,
          text: this._currentItem ? this._currentItem.text : '',
          title: this._currentItem ? this._currentItem.title : '',
          session: this._session
        });
      }
      this._startPump();
      this._applyState('playing');
      return;
    }

    if (this._currentItem) {
      this._startPump();
      return;
    }

    this._session++;
    this._applyState('buffering');
    this._startPump();
  }

  async pause() {
    if (this._disposed) return;
    // 溯源：tts_audio_notifier.dart pause() 的 runner 失效与暂停中断守卫。
    this._invalidateRunner();
    this._pausedGuard = this._currentItem
      ? { id: this._currentItem.id, session: this._currentItem.session }
      : null;
    this._isPausing = true;
    try {
      this._stopAudio(false);
      this._pauseAudio();
    } finally {
      this._isPausing = false;
    }
    this._applyState('paused');
  }

  async stopAll() {
    if (this._disposed) return;
    // 溯源：tts_audio_notifier.dart stopAll。
    this._invalidateRunner();
    this._session++;
    this._stopAudio(true);
    this._pauseAudio();
    this._buffer = [];
    this._currentItem = null;
    this._currentFilePath = null;
    this._consecutiveFailures = 0;
    this._pausedGuard = null;
    this._fallbackNotification = null;
    this._applyState('idle');
  }

  async refreshSession() {
    if (this._disposed) return;
    // 溯源：tts_audio_notifier.dart refreshSession 的完整清理顺序。
    // 刷新会话仅同步硬件参数，避免「换音色 -> refreshSession」递归。
    this._syncSettingsInternal(false);
    this._invalidateRunner();
    this._session++;
    this._buffer = [];
    this._currentItem = null;
    this._currentFilePath = null;
    this._consecutiveFailures = 0;
    this._fallbackNotification = null;
    this._pausedGuard = null;
    if (this._sentenceSource) {
      this._sentenceSource.resetFetchIndex();
    }
    this._stopAudio(true);
    this._pauseAudio();
    this._applyState('buffering');
    this._startPump();
  }

  recover() {
    this.clearLastError();
    this.play();
  }

  setBusinessError(message) {
    this._setLastError(message);
    this._onError && this._onError(message);
  }

  clearLastError() {
    this._clearLastError();
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    // 溯源：tts_engine_service.dart dispose() → _wakeLock.disable()。
    this._syncWakeLock(false);
    this._invalidateRunner();
    this._stopAudio(true);
    if (this._audioContext) {
      try {
        this._audioContext.destroy();
      } catch (error) {
        // InnerAudioContext 已销毁时重复 destroy 可容忍。
      }
      this._audioContext = null;
    }
    this._buffer = [];
    this._currentItem = null;
    this._currentFilePath = null;
    this._sentenceSource = null;
    this._onStateChange = null;
    this._onProgress = null;
    this._onError = null;
    this._onFallbackNotification = null;
  }

  // ── 双轨泵：生产者与消费者互不阻塞 ────────────────────────────────────

  _startPump() {
    if (this._pumpActive || this._disposed) return;
    this._pumpActive = true;
    const epoch = this._runnerEpoch;
    this._prefetchRunner(epoch).catch(() => {});
    this._playRunner(epoch).catch(() => {});
  }

  _invalidateRunner() {
    // 溯源：tts_audio_notifier.dart _invalidateRunner 的代际令牌。
    this._runnerEpoch++;
    this._pumpActive = false;
  }

  _isCurrentRunner(session, epoch) {
    if (this._disposed || !this._pumpActive) return false;
    return session === this._session && epoch === this._runnerEpoch;
  }

  async _prefetchRunner(epoch) {
    // 溯源：tts_audio_notifier.dart _prefetchRunner 的 2000/1000ms 退避。
    while (this._pumpActive && !this._disposed && epoch === this._runnerEpoch) {
      try {
        if (this._buffer.length >= this._maxBuffer) {
          await sleep(2000);
        } else if (this.bufferHealthRatio >= 0.6) {
          await sleep(1000);
        } else {
          await this._refillBuffer();
        }
      } catch (error) {
        await sleep(500);
      }
    }
  }

  async _playRunner(epoch) {
    // 溯源：tts_audio_notifier.dart _playRunner 的 300ms 空队列轮询。
    while (this._pumpActive && !this._disposed && epoch === this._runnerEpoch) {
      if (this._buffer.length > 0) {
        await this._playNext();
      } else {
        await sleep(300);
      }
    }
  }

  async _refillBuffer() {
    if (!this._sentenceSource || this._disposed) return;
    const currentSession = this._session;
    const runnerEpoch = this._runnerEpoch;
    const source = this._sentenceSource;

    const requestModel = await source.nextTtsSentence(currentSession);
    if (!this._isCurrentRunner(currentSession, runnerEpoch)) return;
    if (!requestModel) {
      // 溯源：句子源耗尽后 500ms 退避，避免紧循环饿死 UI。
      await sleep(500);
      return;
    }
    if (requestModel.text.length < 5) return;
    if (this._buffer.length >= this._maxBuffer) return;

    const filePath = await this.downloadAudio(requestModel);
    if (!this._isCurrentRunner(currentSession, runnerEpoch)) return;
    if (!filePath) return;

    this._consecutiveFailures = 0;
    this._buffer.push({
      filePath: filePath,
      lineIndex: requestModel.lineIndex,
      endLineIndex: requestModel.endLineIndex,
      text: requestModel.text,
      title: requestModel.title,
      session: currentSession
    });
  }

  async _playNext() {
    const item = this._buffer.shift();
    if (!item || this._disposed) return;

    // 溯源：tts_audio_notifier.dart _playNext 的 Session 哨兵。
    if (item.session !== this._session) return;

    const startItem = {
      id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
      session: this._session,
      lineIndex: item.lineIndex,
      endLineIndex: item.endLineIndex,
      text: item.text,
      title: item.title
    };
    this._currentItem = startItem;
    this._currentFilePath = item.filePath;

    if (this._sentenceSource) {
      Promise.resolve()
        .then(() => this._sentenceSource.onTtsItemStarted(startItem))
        .catch(() => {});
    }

    this._applyState('playing');
    await this._playFile(item.filePath, () => {
      this._onPlaybackComplete(startItem);
    });

    if (this._disposed) return;
    // 溯源：暂停/切会话时保留当前缓存文件，供恢复或后续播放复用。
    if (this._currentFilePath === item.filePath) return;
  }

  _onPlaybackComplete(item) {
    // 溯源：tts_audio_notifier.dart 的会话、暂停中断双重守卫。
    if (this._disposed || item.session !== this._session) return;
    if (this._isPausing || this._isPausedGuardInterrupt(item)) {
      this._pausedGuard = null;
      return;
    }

    if (this._currentItem && this._currentItem.id === item.id) {
      this._currentItem = null;
      this._currentFilePath = null;
    }

    if (this._sentenceSource) {
      Promise.resolve()
        .then(() => this._sentenceSource.onTtsItemFinished(item))
        .catch(() => {});
    }
  }

  _isPausedGuardInterrupt(item) {
    return Boolean(
      this._pausedGuard &&
        this._pausedGuard.id === item.id &&
        this._pausedGuard.session === item.session
    );
  }

  // ── InnerAudioContext 播放 ───────────────────────────────────────────

  _ensureAudioContext() {
    if (this._audioContext) return this._audioContext;
    const audio = wx.createInnerAudioContext();
    this._audioContext = audio;
    // 溯源：tts_engine_service.dart 的 iOS playback + mixWithOthers 音频上下文。
    audio.obeyMuteSwitch = false;
    audio.mixWithOther = true;

    // 溯源：tts_engine_service.dart onPositionChanged -> progressStream。
    audio.onTimeUpdate(() => {
      if (!this._currentDuration && audio.duration) {
        this._currentDuration = audio.duration;
      }
      if (this._currentDuration > 0) {
        this._progress = clamp(
          audio.currentTime / this._currentDuration,
          0.0,
          1.0
        );
        this._onProgress && this._onProgress(this._progress);
      }
    });

    audio.onEnded(() => {
      this._finishPlayback();
    });

    audio.onError(() => {
      if (this._disposed) return;
      this._setLastError(ERROR_MESSAGES.ttsInvalidFormat);
      this._onError && this._onError(ERROR_MESSAGES.ttsInvalidFormat);
      this._finishPlayback();
    });

    audio.volume = this._volume;
    audio.playbackRate = this._playbackRate;
    return audio;
  }

  _playFile(path, onComplete) {
    return new Promise((resolve) => {
      const audio = this._ensureAudioContext();
      const size = fileSize(path);
      if (size < MIN_AUDIO_BYTES) {
        // 溯源：tts_engine_service.dart playFile 的文件太小跳过逻辑。
        this._setLastError(ERROR_MESSAGES.ttsInvalidFormat);
        this._onError && this._onError(ERROR_MESSAGES.ttsInvalidFormat);
        onComplete && onComplete();
        resolve();
        return;
      }

      this._currentDuration = 0;
      this._progress = 0;
      this._onProgress && this._onProgress(0);

      let settled = false;
      const finish = (notifyComplete) => {
        if (settled) return;
        settled = true;
        if (this._playbackTimer) {
          clearTimeout(this._playbackTimer);
          this._playbackTimer = null;
        }
        this._playbackFinish = null;
        if (notifyComplete !== false) {
          onComplete && onComplete();
        }
        resolve();
      };
      this._playbackFinish = finish;

      try {
        audio.stop();
        audio.src = path;
        audio.volume = this._volume;
        audio.playbackRate = this._playbackRate;
        audio.play();
      } catch (error) {
        this._setLastError(ERROR_MESSAGES.ttsInvalidFormat);
        this._onError && this._onError(ERROR_MESSAGES.ttsInvalidFormat);
        finish();
        return;
      }

      // 溯源：tts_engine_service.dart playFile 30 秒播放熔断。
      this._playbackTimer = setTimeout(() => {
        // 平台硬约束：无本地 TTS 降级，不能复用「已切换本地语音」的旧文案。
        this._setLastError(ERROR_MESSAGES.ttsRequestTimeout);
        this._onError && this._onError(ERROR_MESSAGES.ttsRequestTimeout);
        this._stopAudio(false);
      }, PLAY_TIMEOUT_MS);
    });
  }

  _finishPlayback() {
    if (this._playbackFinish) {
      this._playbackFinish();
    }
  }

  _stopAudio(suppressComplete) {
    if (suppressComplete) {
      const finish = this._playbackFinish;
      this._playbackFinish = null;
      if (this._playbackTimer) {
        clearTimeout(this._playbackTimer);
        this._playbackTimer = null;
      }
      if (finish) {
        // 只解除 playFile 的 await，不触发 onComplete 推进游标。
        finish(false);
      }
    } else {
      this._finishPlayback();
    }
    if (this._audioContext) {
      try {
        this._audioContext.stop();
      } catch (error) {
        // stop 在尚未设置音源时可能抛错，忽略即可。
      }
    }
  }

  _pauseAudio() {
    if (!this._audioContext) return;
    try {
      this._audioContext.pause();
    } catch (error) {
      // 暂停失败不改变业务状态，下一次 stop/play 会重新校正。
    }
  }

  // ── 强缓存 + 两步下载 + 指数退避 ──────────────────────────────────────

  async downloadAudio(requestModel) {
    // 溯源：用户强缓存要求——播放/预下载前必须先查 getCachedAudio。
    // 命中时直接返回本地路径，绝不发起任何网络请求。
    const cachedPath = ttsCache.getCachedAudio(
      requestModel.text,
      this._voice
    );
    if (cachedPath && fileSize(cachedPath) >= MIN_AUDIO_BYTES) {
      this._clearLastError();
      return cachedPath;
    }

    const startSession = this._session;
    const startEpoch = this._runnerEpoch;
    const maxRetries = Math.max(1, Number(ENV.maxRetries) || 2);
    const baseRetryDelay = Math.max(
      0,
      Number(ENV.baseRetryDelay) || 800
    );
    let shouldStopRetry = false;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const path = await this._executeDownload(requestModel);
        if (path) {
          this._clearLastError();
          return path;
        }
      } catch (error) {
        const statusCode = parseHttpStatus(error);
        if (statusCode >= 400 && statusCode < 500) {
          // 溯源：tts_audio_downloader.dart 4xx 立即停止重试。
          this._setLastError(ERROR_MESSAGES.ttsServerErrorCode(statusCode));
          shouldStopRetry = true;
        } else if (statusCode >= 500) {
          this._setLastError(ERROR_MESSAGES.ttsServerErrorCode(statusCode));
        } else if (error && error.isFormatError) {
          this._setLastError(error.message);
          shouldStopRetry = true;
        } else {
          this._setLastError(
            this._mapNetworkError(error)
          );
        }

        if (
          shouldStopRetry ||
          attempt >= maxRetries - 1
        ) {
          break;
        }
        // 溯源：tts_audio_downloader.dart baseRetryDelay * (1 << attempt)。
        await sleep(baseRetryDelay * (1 << attempt));
      }
    }

    if (
      !this._disposed &&
      startSession === this._session &&
      startEpoch === this._runnerEpoch
    ) {
      const message =
        this._lastError || ERROR_MESSAGES.ttsNodeUnresponsive;
      this._finishWithFailure(message);
    }
    return null;
  }

  async _executeDownload(requestModel) {
    const voice = this._voice;
    const response = await request({
      url: ENV.serverBase + '/api/v1/tts',
      method: 'POST',
      data: {
        text: requestModel.text,
        voice: voice
      },
      timeout: ENV.timeouts.ttsPost
    });

    const decoded = this._decodeTtsResponse(response);
    if (!decoded.url) {
      throw this._formatError(ERROR_MESSAGES.ttsMissingUrl(''));
    }

    const tempPath = await downloadFile({
      url: decoded.url,
      timeout: ENV.timeouts.ttsDownload
    });
    const size = fileSize(tempPath);

    // 溯源：用户强缓存要求——下载结果必须先 putCachedAudio 固化。
    const storedPath = ttsCache.putCachedAudio(
      requestModel.text,
      voice,
      tempPath,
      size
    );
    if (!storedPath) {
      removeFile(tempPath);
      throw this._formatError(ERROR_MESSAGES.ttsInvalidFormat);
    }
    if (fileSize(storedPath) < MIN_AUDIO_BYTES) {
      throw this._formatError(ERROR_MESSAGES.ttsInvalidFormat);
    }
    return storedPath;
  }

  _decodeTtsResponse(response) {
    // 溯源：tts_audio_downloader.dart _mainThreadDownload 的协议校验。
    let body = response;
    if (typeof body === 'string') {
      body = body.trim();
      if (
        !body ||
        (body.charAt(0) !== '{' && body.charAt(0) !== '[')
      ) {
        throw this._formatError(ERROR_MESSAGES.ttsInvalidFormat);
      }
      try {
        body = JSON.parse(body);
      } catch (error) {
        throw this._formatError(ERROR_MESSAGES.ttsInvalidFormat);
      }
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw this._formatError(ERROR_MESSAGES.ttsNotJsonObject);
    }

    const status =
      typeof body.status === 'string' ? body.status.trim() : '';
    const audioUrl =
      typeof body.url === 'string' ? body.url.trim() : '';
    if (status !== 'success' || !audioUrl) {
      throw this._formatError(
        ERROR_MESSAGES.ttsMissingUrl(JSON.stringify(body))
      );
    }
    return { status: status, url: audioUrl };
  }

  _formatError(message) {
    const error = new Error(message);
    error.isFormatError = true;
    return error;
  }

  _mapNetworkError(error) {
    const message = error && error.message ? String(error.message) : '';
    if (/timeout/i.test(message)) {
      return ERROR_MESSAGES.ttsRequestTimeout;
    }
    if (/connect/i.test(message)) {
      return ERROR_MESSAGES.ttsConnectTimeout;
    }
    return ERROR_MESSAGES.ttsNodeUnresponsive;
  }

  _finishWithFailure(message) {
    if (this._disposed) return;
    // 平台硬约束：无系统 TTS，因此重试耗尽后停止本次会话并提示失败。
    this._invalidateRunner();
    this._buffer = [];
    this._currentItem = null;
    this._currentFilePath = null;
    this._stopAudio(true);
    this._pauseAudio();
    this._lastError = message;
    this._errorTimestamp = Date.now();
    if (this._sentenceSource) {
      this._sentenceSource.resetFetchIndex();
    }
    this._applyState('error');
    this._onError && this._onError(message);
  }

  // ── 状态与错误 ────────────────────────────────────────────────────────

  _setLastError(message) {
    this._lastError = message || ERROR_MESSAGES.ttsNodeUnresponsive;
    this._errorTimestamp = Date.now();
  }

  _clearLastError() {
    if (this._lastError === null) return;
    this._lastError = null;
    this._emitState();
  }

  _buildStateSnapshot(status) {
    return {
      status: status,
      session: this._session,
      bufferedCount: this._buffer.length,
      targetCount: this._maxBuffer,
      progress: this.bufferHealthRatio,
      playbackRate: this._playbackRate,
      item: this._currentItem ? this._snapshotItem(this._currentItem) : null,
      error: this._lastError,
      errorTimestamp: this._errorTimestamp,
      fallbackMessage: this._fallbackNotification
    };
  }

  _snapshotItem(item) {
    return {
      id: item.id,
      session: item.session,
      lineIndex: item.lineIndex,
      endLineIndex: item.endLineIndex,
      title: item.title,
      text: item.text
    };
  }

  _applyState(status) {
    if (this._disposed) return;
    this._state = status;
    // 溯源：tts_engine_service.dart syncShadow —— 仅 playing/buffering 申请
    // wakelock，暂停/停止/错误等状态集中释放（P1-1 状态机驱动策略）。
    this._syncWakeLock(status === 'playing' || status === 'buffering');
    this._emitState();
  }

  // 溯源：tts_engine_service.dart _syncWakeLock(enable)。
  // 平台映射：wakeLock_plus → wx.setKeepScreenOn；不支持的环境静默降级。
  _syncWakeLock(enable) {
    if (this._wakeLockHeld === enable) return;
    this._wakeLockHeld = enable;
    try {
      wx.setKeepScreenOn({ keepScreenOn: enable, fail() {} });
    } catch (error) {
      // 忽略平台不支持时的异常，避免播放链路崩溃。
    }
  }

  _emitState() {
    if (this._disposed) return;
    this._onStateChange && this._onStateChange(this.getStateSnapshot());
  }
}

module.exports = {
  TtsEngineService,
  SPEED_TIERS,
  ALLOWED_VOICES,
  ERROR_MESSAGES
};
