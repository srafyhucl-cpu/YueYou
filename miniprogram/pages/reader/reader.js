// 阅读页：ReaderProvider + KTV 提词器 + 播放控制台。
// 溯源：对应 reader_provider.dart、text_parser.dart、reader_sentence_cursor.dart、
// teleprompter_view.dart、cyber_player_console.dart。
const { TtsEngineService, ERROR_MESSAGES } = require('../../services/tts_engine_service.js');
const bookService = require('../../services/book_service.js');
const settingsStore = require('../../stores/settings_store.js');
const {
  ambientService
} = require('../../services/ambient_service.js');
const storage = require('../../utils/storage.js');
const { BookConstants } = require('../../constants/book_constants.js');

const STORAGE_KEYS = {
  readingRecords: 'reading_records',
  currentNovelId: 'current_novel_id',
  novelIndex: 'novel_index',
  currentChapterIndex: 'current_chapter_index',
  pendingNavigation: 'miniprogram_reader_pending_navigation',
  snapshot: 'miniprogram_reader_snapshot'
};

const EMPTY_RECORD = { cursor: 0, total: 1, percent: 0 };
// 溯源：tts_audio_notifier.dart _resetIdleTimer 的 Duration(minutes: minutes)。
const IDLE_MINUTE_MS = 60 * 1000;

function loadReaderSettings() {
  const settings = settingsStore.load();
  // 溯源：storage_service.dart:284-285 getSettingAmbientEnabled 默认 true。
  // 平台差异：settings_store.js 缺省读取为 false；这里只在键缺失时按 Flutter 默认兼容。
  if (storage.get('setting_ambient_enabled', null) === null) {
    settings.ambientEnabled = true;
  }
  return settings;
}

// 溯源：text_processing.dart chapterTitleRegex。
const CHAPTER_TITLE_REGEX = /^\s*(?:(?:正文|卷[0-9零一二三四五六七八九十百千两\s]+|.{0,4})\s*第?\s*[0-9零一二三四五六七八九十百千两]+\s*[章回节卷集部篇]|Chapter\s*[0-9]+|引子|序言|楔子|前言|内容简介|致读者)/i;

// 溯源：text_processing.dart noiseLineRegex。
const NOISE_LINE_REGEX = /^\s*(正文|正\s*文|正文卷|VIP卷|默认卷|上架感言|作品相关|\*{3,}|-{3,}|={3,})\s*$/i;

// 溯源：text_processing.dart titleGarbageRegex。
const TITLE_GARBAGE_REGEX = /(正文|VIP卷|默认卷)/g;

const SENTENCE_PUNCTUATION = '。！？；…';

function isChapterTitle(text) {
  return Boolean(text) && text.length < 50 && CHAPTER_TITLE_REGEX.test(text);
}

function isNoiseLine(text) {
  if (!text) return true;
  return NOISE_LINE_REGEX.test(text);
}

function cleanChapterTitle(raw) {
  return String(raw || '').replace(TITLE_GARBAGE_REGEX, '').trim();
}

// 溯源：text_parser.dart 按 [。！？；…] 后半零宽位置切分。
// 这里用逐字符扫描实现等价语义，避免部分小程序 JS 引擎不支持后行断言。
function splitAfterSentencePunctuation(line) {
  const parts = [];
  let start = 0;
  for (let index = 0; index < line.length; index++) {
    if (SENTENCE_PUNCTUATION.indexOf(line.charAt(index)) >= 0) {
      parts.push(line.slice(start, index + 1));
      start = index + 1;
    }
  }
  if (start < line.length) {
    parts.push(line.slice(start));
  }
  return parts;
}

function lastRegexIndex(text, pattern) {
  let last = -1;
  for (let index = 0; index < text.length; index++) {
    if (pattern.test(text.charAt(index))) {
      last = index;
    }
    pattern.lastIndex = 0;
  }
  return last;
}

// 溯源：text_parser.dart _emergencySplit 的强断点/软断点/物理截断三级策略。
function emergencySplit(longText, limit) {
  const chunks = [];
  let start = 0;
  const hardBreakPattern = /[，, 、\s]/;
  const softBreakPattern = /[的了和与]/;

  while (start < longText.length) {
    const end = start + limit;
    if (end >= longText.length) {
      chunks.push(longText.slice(start));
      break;
    }

    const sub = longText.slice(start, end);
    let lastBreak = lastRegexIndex(sub, hardBreakPattern);

    if (lastBreak === -1 || lastBreak <= limit * 0.7) {
      const softBreak = lastRegexIndex(sub, softBreakPattern);
      if (softBreak !== -1 && softBreak > limit * 0.5) {
        lastBreak = softBreak;
      }
    }

    if (lastBreak !== -1 && lastBreak > limit * 0.5) {
      chunks.push(longText.slice(start, start + lastBreak + 1));
      start += lastBreak + 1;
    } else {
      chunks.push(longText.slice(start, end));
      start = end;
    }
  }
  return chunks;
}

// 溯源：text_parser.dart _internalParse。
function parseText(rawText) {
  if (!rawText || !rawText.trim()) {
    return { sentences: [], rawLineOrigins: [] };
  }

  let text = rawText.replace(/[。\.…]{2,}/g, '。');
  text = text
    .replace(/\u201C/g, '"')
    .replace(/\u201D/g, '"')
    .replace(/\u2018/g, "'")
    .replace(/\u2019/g, "'");

  const rawLines = text.split(/\r?\n/);
  const sentences = [];
  const rawLineOrigins = [];
  const meaningfulPattern = /[\u4e00-\u9fff\u3400-\u4dbf\w]/;

  for (let rawIndex = 0; rawIndex < rawLines.length; rawIndex++) {
    const line = rawLines[rawIndex].trim();
    if (!line) continue;

    const segments = splitAfterSentencePunctuation(line);
    for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
      const clean = segments[segmentIndex].trim();
      if (!clean) continue;
      if (!meaningfulPattern.test(clean)) continue;

      if (clean.length > 50) {
        const chunks = emergencySplit(clean, 50);
        for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
          sentences.push(chunks[chunkIndex]);
          rawLineOrigins.push(rawIndex);
        }
      } else {
        sentences.push(clean);
        rawLineOrigins.push(rawIndex);
      }
    }
  }

  return { sentences: sentences, rawLineOrigins: rawLineOrigins };
}

// 溯源：reader_sentence_cursor.dart fetchNextSentenceRequest。
function fetchNextSentenceRequest(sentences, fetchIndex, chapterTitle) {
  if (!sentences.length) {
    return { request: null, nextFetchIndex: 0 };
  }
  if (fetchIndex >= sentences.length) {
    return { request: null, nextFetchIndex: sentences.length };
  }

  let cursor = fetchIndex;
  while (cursor < sentences.length) {
    const lineIndex = cursor;
    let sentenceText = sentences[lineIndex].trim();

    if (isNoiseLine(sentenceText)) {
      cursor++;
      continue;
    }

    if (isChapterTitle(sentenceText)) {
      sentenceText = cleanChapterTitle(sentenceText);
      if (!sentenceText) {
        cursor++;
        continue;
      }
    }

    let consumed = cursor + 1;
    let endLine = lineIndex;
    while (sentenceText.length < 5 && consumed < sentences.length) {
      const mergeIndex = consumed;
      const nextText = sentences[mergeIndex].trim();
      consumed++;
      if (isNoiseLine(nextText)) continue;
      if (isChapterTitle(nextText)) break;
      sentenceText += nextText;
      endLine = mergeIndex;
      if (sentenceText.length >= 5) break;
    }

    if (sentenceText.length < 5) {
      cursor = consumed;
      continue;
    }

    return {
      request: {
        lineIndex: lineIndex,
        endLineIndex: endLine,
        text: sentenceText,
        title: chapterTitle
      },
      nextFetchIndex:
        consumed >= sentences.length ? sentences.length : consumed
    };
  }

  return { request: null, nextFetchIndex: sentences.length };
}

function loadReadingRecords() {
  const records = storage.get(STORAGE_KEYS.readingRecords, {});
  if (!records || typeof records !== 'object' || Array.isArray(records)) {
    return {};
  }
  return records;
}

function getReadingRecord(bookId) {
  const records = loadReadingRecords();
  const record = records[bookId];
  if (!record || typeof record !== 'object') {
    return Object.assign({}, EMPTY_RECORD);
  }
  return Object.assign({}, EMPTY_RECORD, record);
}

function updateReadingRecord(bookId, cursor, total) {
  if (total <= 0) return;
  const records = loadReadingRecords();
  // 溯源：storage_service.dart updateReadingRecord 的百分比公式。
  const percent = Math.min(
    100,
    Math.max(0, ((cursor + 1) / total) * 100)
  );
  records[bookId] = {
    cursor: cursor,
    total: total,
    percent: Number(percent.toFixed(2))
  };
  storage.set(STORAGE_KEYS.readingRecords, records);
}

function setCurrentNovelId(bookId) {
  if (bookId === null || bookId === undefined) {
    storage.remove(STORAGE_KEYS.currentNovelId);
    return;
  }
  storage.set(STORAGE_KEYS.currentNovelId, bookId);
}

class ReaderProvider {
  constructor(engine, onUpdate) {
    this._ttsEngine = engine;
    this._onUpdate = onUpdate;

    this._sentences = [];
    this._currentIndex = 0;
    this._fetchIndex = 0;
    this._isParsing = false;
    this._currentBookId = null;
    this._chapters = [];
    this._lastTtsError = engine.lastError;

    // 溯源：reader_provider.dart 分章懒加载状态字段。
    this._currentChapterIndex = null;
    this._chapterLoadState = 'idle';
    this._isDefaultBookMode = false;
  }

  get sentences() {
    return this._sentences;
  }

  get currentIndex() {
    return this._currentIndex;
  }

  get fetchIndex() {
    return this._fetchIndex;
  }

  get isParsing() {
    return this._isParsing;
  }

  get chapters() {
    return this._chapters;
  }

  get currentBookId() {
    return this._currentBookId;
  }

  get currentChapterIndex() {
    return this._currentChapterIndex;
  }

  get chapterLoadState() {
    return this._chapterLoadState;
  }

  get isDefaultBookMode() {
    return this._isDefaultBookMode;
  }

  get progress() {
    if (!this._sentences.length) return 0;
    return (this._currentIndex + 1) / this._sentences.length;
  }

  get currentChapterTitle() {
    if (!this._chapters.length) return '未知章节';
    let currentChapter = null;
    for (let index = 0; index < this._chapters.length; index++) {
      const chapter = this._chapters[index];
      if (chapter.lineIndex <= this._currentIndex) {
        currentChapter = chapter;
      } else {
        break;
      }
    }
    const raw = currentChapter
      ? currentChapter.title
      : this._chapters[0].title;
    return cleanChapterTitle(raw);
  }

  get currentSentence() {
    const currentItem = this._ttsEngine.currentItem;
    if (
      currentItem &&
      currentItem.session === this._ttsEngine.currentSession &&
      String(currentItem.text || '').trim()
    ) {
      return currentItem.text;
    }
    if (
      !this._sentences.length ||
      this._currentIndex >= this._sentences.length
    ) {
      return null;
    }
    return this._sentences[this._currentIndex];
  }

  nextTtsSentence() {
    const result = fetchNextSentenceRequest(
      this._sentences,
      this._fetchIndex,
      this.currentChapterTitle
    );
    this._fetchIndex = result.nextFetchIndex;
    return Promise.resolve(result.request);
  }

  onTtsItemStarted(item) {
    if (item.session !== this._ttsEngine.currentSession) return;
    if (this._currentIndex !== item.lineIndex) {
      this._currentIndex = item.lineIndex;
      this._notify();
    }
  }

  onTtsItemFinished(item) {
    if (item.session !== this._ttsEngine.currentSession) return;
    if (!this._sentences.length) return;

    // 溯源：reader_provider.dart onTtsItemFinished 从合并段末行后扫描噪音。
    let nextIndex = item.endLineIndex + 1;
    if (nextIndex <= this._currentIndex) {
      nextIndex = this._currentIndex + 1;
    }
    while (
      nextIndex < this._sentences.length &&
      isNoiseLine(this._sentences[nextIndex])
    ) {
      nextIndex++;
    }

    if (nextIndex < this._sentences.length) {
      this._currentIndex = nextIndex;
      this._notify();
    } else {
      if (item.lineIndex >= 0 && item.lineIndex < this._sentences.length) {
        this._currentIndex = item.lineIndex;
        this._notify();
      }
      if (this._isDefaultBookMode) {
        this._autoAdvanceChapter().catch(function () {});
      }
    }

    this._saveProgress();
  }

  resetFetchIndex() {
    this._fetchIndex = this._currentIndex;
  }

  clearTtsError() {
    this._ttsEngine.clearLastError();
    this._lastTtsError = null;
  }

  async loadBook(rawText, options) {
    const config = options || {};
    if (this._isParsing) return;
    this._isParsing = true;
    this._notify();

    try {
      const parseResult = parseText(rawText);
      this._sentences = parseResult.sentences;
      this._currentBookId = config.bookId || null;

      if (config.bookId !== BookConstants.defaultBookKey) {
        this._isDefaultBookMode = false;
        this._currentChapterIndex = null;
        this._chapterLoadState = 'idle';
      }

      const rawLineToSentenceIndex = {};
      for (let index = 0; index < parseResult.rawLineOrigins.length; index++) {
        const origin = parseResult.rawLineOrigins[index];
        if (rawLineToSentenceIndex[origin] === undefined) {
          rawLineToSentenceIndex[origin] = index;
        }
      }

      const rawChapters = config.chapters || [];
      this._chapters = rawChapters.map((chapter) => {
        const mappedIndex =
          rawLineToSentenceIndex[chapter.lineIndex] !== undefined
            ? rawLineToSentenceIndex[chapter.lineIndex]
            : chapter.lineIndex;
        return {
          title: cleanChapterTitle(chapter.title),
          lineIndex: mappedIndex
        };
      });

      let targetIndex = 0;
      if (config.initialIndex !== undefined && config.initialIndex !== null) {
        targetIndex = config.initialIndex;
      } else if (this._currentBookId !== null) {
        const record = getReadingRecord(this._currentBookId);
        const total = Number(record.total) || 0;
        if (total > 1) {
          targetIndex = Number(record.cursor) || 0;
        }
      }

      const maxIndex = this._sentences.length ? this._sentences.length - 1 : 0;
      this._currentIndex = Math.min(maxIndex, Math.max(0, targetIndex));
      this._fetchIndex = this._currentIndex;

      setCurrentNovelId(this._currentBookId);

      // 溯源：reader_provider.dart _applyLoadedBook 仅在 TTS 活跃时刷新会话。
      if (this._ttsEngine.isActivelyPlaying) {
        this._ttsEngine.refreshSession().catch(function () {});
      }
    } catch (error) {
      // 解析异常保持当前阅读上下文，由章节加载状态负责可视化提示。
    } finally {
      this._isParsing = false;
      this._notify();
    }
  }

  toggleTTS() {
    if (this._currentBookId === null || !this._sentences.length) {
      return 'noContent';
    }

    // 溯源：reader_provider.dart toggleTTS 的五态穷尽分支。
    if (
      this._ttsEngine.state === 'playing' ||
      this._ttsEngine.state === 'buffering'
    ) {
      this._ttsEngine.pause();
      return 'paused';
    }
    if (this._ttsEngine.state === 'error') {
      this._ttsEngine.clearLastError();
      this._ttsEngine.play();
      return 'playing';
    }
    this._ttsEngine.play();
    return 'playing';
  }

  cycleSpeed() {
    this._ttsEngine.cycleSpeed();
  }

  nextSentence() {
    if (this._currentIndex < this._sentences.length - 1) {
      this._currentIndex++;
      this._fetchIndex = this._currentIndex;
      this._notify();
      this._saveProgress();
      this._refreshIfActive();
    }
  }

  previousSentence() {
    if (this._currentIndex > 0) {
      this._currentIndex--;
      this._fetchIndex = this._currentIndex;
      this._notify();
      this._saveProgress();
      this._refreshIfActive();
    }
  }

  jumpToLine(index) {
    return this.jumpTo(index);
  }

  jumpTo(index) {
    if (!this._sentences.length) return;
    if (index < 0 || index >= this._sentences.length) return;

    let targetIndex = index;
    let attempts = 0;
    // 溯源：reader_provider.dart jumpTo 最多跳过 20 个噪音行。
    while (
      attempts < 20 &&
      targetIndex < this._sentences.length &&
      isNoiseLine(this._sentences[targetIndex].trim())
    ) {
      targetIndex++;
      attempts++;
    }
    if (targetIndex >= this._sentences.length) {
      targetIndex = index;
    }

    this._currentIndex = targetIndex;
    this._fetchIndex = targetIndex;
    this._notify();
    this._saveProgress();
    this._refreshIfActive();
  }

  switchChapter(chapterIndex) {
    if (!this._chapters.length) return;
    if (chapterIndex < 0 || chapterIndex >= this._chapters.length) return;
    const lineIndex = this._chapters[chapterIndex].lineIndex;
    this._currentIndex = lineIndex;
    this._fetchIndex = lineIndex;
    this._refreshIfActive();
    this._notify();
    this._saveProgress();
  }

  async loadChapter(chapterIndex, options) {
    const config = options || {};
    if (
      chapterIndex < 0 ||
      chapterIndex >= BookConstants.defaultTotalChapters
    ) {
      return;
    }

    this._currentChapterIndex = chapterIndex;
    this._isDefaultBookMode = true;
    this._chapterLoadState = 'loading';
    this._notify();

    try {
      const text = await bookService.loadChapter(chapterIndex);
      if (!text) {
        this._chapterLoadState = 'error';
        this._notify();
        return;
      }

      await this.loadBook(text, {
        bookId: BookConstants.defaultBookKey,
        chapters: [
          {
            title: BookConstants.xiyoujiChapterTitles[chapterIndex],
            lineIndex: 0
          }
        ],
        initialIndex: config.resume ? null : 0
      });

      this._chapterLoadState = 'loaded';
      storage.set(STORAGE_KEYS.currentChapterIndex, chapterIndex);

      // 溯源：reader_provider.dart loadChapter 的下一章影子预读。
      const nextIndex = chapterIndex + 1;
      if (nextIndex < BookConstants.defaultTotalChapters) {
        bookService.loadChapter(nextIndex).catch(function () {});
      }
      this._notify();
    } catch (error) {
      this._chapterLoadState = 'error';
      this._notify();
    }
  }

  restoreDefaultBook() {
    if (this._isDefaultBookMode) return;
    const storedChapter = Number(
      storage.get(STORAGE_KEYS.currentChapterIndex, 0)
    );
    const chapterIndex = Number.isFinite(storedChapter) ? storedChapter : 0;

    this._isDefaultBookMode = true;
    this._currentChapterIndex = chapterIndex;
    this._chapterLoadState = 'idle';
    if (!this._chapters.length) {
      // 溯源：reader_provider.dart restoreDefaultBook 先用常量填充章节标题。
      this._chapters = BookConstants.xiyoujiChapterTitles.map(
        function (title, index) {
          return { title: title, lineIndex: index };
        }
      );
    }
    this._currentIndex = chapterIndex;
    this._notify();
    this.loadChapter(chapterIndex, { resume: true }).catch(function () {});
  }

  async _autoAdvanceChapter() {
    const nextChapter = (this._currentChapterIndex === null
      ? -1
      : this._currentChapterIndex) + 1;
    if (nextChapter >= BookConstants.defaultTotalChapters) {
      return;
    }
    await this.loadChapter(nextChapter, { resume: false });
  }

  _refreshIfActive() {
    if (this._ttsEngine.isActivelyPlaying) {
      this._ttsEngine.refreshSession().catch(function () {});
    }
  }

  _saveProgress() {
    if (this._currentBookId === null || !this._sentences.length) return;
    updateReadingRecord(
      this._currentBookId,
      this._currentIndex,
      this._sentences.length
    );
    storage.set(STORAGE_KEYS.novelIndex, this._currentIndex);
  }

  _saveSnapshot() {
    storage.set(STORAGE_KEYS.snapshot, {
      bookId: this._currentBookId,
      chapters: this._chapters,
      currentIndex: this._currentIndex,
      total: this._sentences.length,
      currentChapterIndex: this._currentChapterIndex,
      isDefaultBookMode: this._isDefaultBookMode,
      chapterLoadState: this._chapterLoadState,
      chapterTitle: this.currentChapterTitle
    });
  }

  _notify() {
    this._saveSnapshot();
    if (this._onUpdate) {
      this._onUpdate();
    }
  }

  dispose() {
    this._onUpdate = null;
  }
}

Page({
  data: {
    canGoBack: false,
    bookTitle: BookConstants.defaultBookTitle,
    chapterTitle: '未知章节',
    statusLabel: '准备继续',
    statusKey: 'ready',
    progressPercent: '0.0',
    progressWidth: 0,
    playbackRateLabel: '1.0x',
    chapterLoadState: 'idle',
    isPlaying: false,
    isActive: false,
    isBuffering: false,
    showPlaceholder: true,
    placeholderText: '正在连接神经数据链路...',
    showSkeleton: false,
    teleprompterText: '',
    readPart: '',
    unreadPart: '',
    teleprompterScroll: 0,
    toastVisible: false,
    toastMessage: ''
  },

  onLoad() {
    this._textWidth = 0;
    this._lastProgress = 0;
    this._teleprompterText = '';
    this._toastTimer = null;
    this._skipNextShow = true;
    this._idleTimer = null;
    // 溯源：storage_service.dart:271 getSettingIdleTimeout 默认 1（分钟）。
    this._idleTimeoutMinutes = 1;
    this._lastTtsItemId = null;
    this._ambientStarted = false;

    const pages = getCurrentPages();
    this.setData({ canGoBack: pages.length > 1 });

    this.engine = new TtsEngineService();
    this.reader = new ReaderProvider(this.engine, () => this._refreshView());
    this.engine.setSentenceSource(this.reader);
    this._bindEngineEvents();
    this._loadLifecycleSettings();

    // 小程序当前只有内置《西游记》书源；首次进入按默认书恢复，
    // 避免出现没有书架入口却永远空白的状态。
    const pending = storage.get(STORAGE_KEYS.pendingNavigation, null);
    storage.remove(STORAGE_KEYS.pendingNavigation);
    const lastBookId = storage.get(STORAGE_KEYS.currentNovelId, null);
    const canRestoreDefault =
      lastBookId === null || lastBookId === BookConstants.defaultBookKey;

    if (pending && pending.kind === 'chapter') {
      this.reader.loadChapter(Number(pending.chapterIndex) || 0, {
        resume: false
      }).catch(() => {});
    } else if (canRestoreDefault) {
      this.reader.restoreDefaultBook();
      if (pending && pending.lineIndex !== undefined) {
        this.reader.jumpToLine(Number(pending.lineIndex) || 0);
      }
    }
  },

  onReady() {
    this._measureTeleprompterText();
  },

  onShow() {
    // 平台差异：微信 Page 无 onStart；Flutter resumed 映射到 onShow，
    // paused/inactive/hidden 映射到 onHide，detached 映射到 onUnload。
    // 溯源：main.dart:126-139 AmbientService 的 pause/resume/dispose。
    const settings = this._loadLifecycleSettings();
    this._activateAmbient(settings);
    this._resetIdleTimer();

    if (this._skipNextShow) {
      this._skipNextShow = false;
      return;
    }
    if (!this.engine || !this.reader) return;

    // 设置页可能修改音色/倍速；回到阅读页时同步。
    this.engine.syncSettingsFromStorage();
    const pending = storage.get(STORAGE_KEYS.pendingNavigation, null);
    if (pending) {
      storage.remove(STORAGE_KEYS.pendingNavigation);
      if (pending.kind === 'chapter') {
        this.reader.loadChapter(Number(pending.chapterIndex) || 0, {
          resume: false
        }).catch(() => {});
      } else if (pending.lineIndex !== undefined) {
        this.reader.jumpToLine(Number(pending.lineIndex) || 0);
      }
    }
  },

  onHide() {
    ambientService.pause().catch(() => {});
  },

  onUnload() {
    ambientService.dispose();
    this._clearIdleTimer();
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    if (this.engine) {
      this.engine.dispose();
      this.engine = null;
    }
    if (this.reader) {
      this.reader.dispose();
      this.reader = null;
    }
  },

  _loadLifecycleSettings() {
    const settings = loadReaderSettings();
    this._idleTimeoutMinutes = Number(settings.idleTimeout);
    ambientService.init();
    ambientService.configure({
      enabled: settings.ambientEnabled,
      volume: settings.ambientVol,
      style: settings.ambientStyle
    });
    return settings;
  },

  _activateAmbient(settings) {
    if (!settings.ambientEnabled) {
      this._ambientStarted = false;
      ambientService.setEnabled(false).catch(() => {});
      return;
    }
    if (!this._ambientStarted) {
      this._ambientStarted = true;
      ambientService.setEnabled(true).catch(() => {});
      return;
    }
    ambientService.resume().catch(() => {});
  },

  /**
   * 静默暂停计时器。
   * 溯源：tts_audio_notifier.dart:133-152 _resetIdleTimer：
   * 0 表示永不；当前为 Idle 不启动；其余状态按 settings.idleTimeout 分钟计时后 pause。
   */
  _resetIdleTimer() {
    this._clearIdleTimer();
    const minutes = this._idleTimeoutMinutes;
    if (!(minutes > 0)) return;
    if (!this.engine || this.engine.state === 'idle') return;

    this._idleTimer = setTimeout(() => {
      this._idleTimer = null;
      if (!this.engine) return;
      // 溯源：tts_audio_notifier.dart:145-150 超时后调用 pause()。
      this.engine.pause().catch(() => {});
      this._refreshView();
    }, minutes * IDLE_MINUTE_MS);
  },

  _clearIdleTimer() {
    if (!this._idleTimer) return;
    clearTimeout(this._idleTimer);
    this._idleTimer = null;
  },

  _bindEngineEvents() {
    this.engine.setStateChangeListener(() => this._refreshView());
    this.engine.setProgressListener((progress) => {
      this._handleProgress(progress);
    });
    this.engine.setErrorListener((message) => {
      this._showToast(message);
      this._refreshView();
    });
    this.engine.setFallbackNotificationListener((message) => {
      if (message) this._showToast(message);
    });
  },

  _refreshView() {
    if (!this.reader || !this.engine) return;
    const snapshot = this.engine.getStateSnapshot();
    const currentItemId = snapshot.item ? snapshot.item.id : null;
    if (currentItemId !== this._lastTtsItemId) {
      this._lastTtsItemId = currentItemId;
      // 溯源：tts_audio_notifier.dart:506 每开始新的一句刷新静默暂停计时。
      if (currentItemId !== null) this._resetIdleTimer();
    }
    const status = snapshot.status;
    const isPlaying = status === 'playing';
    const isBuffering = status === 'buffering';
    const isActive = isPlaying || isBuffering;
    const hasSentences = this.reader.sentences.length > 0;

    // 溯源：teleprompter_view.dart 文本来源分支。
    let displayText = '';
    if (isPlaying && snapshot.item) {
      displayText = snapshot.item.text;
    } else if (status === 'paused') {
      displayText = snapshot.item ? snapshot.item.text : '';
    } else {
      displayText = this.reader.currentSentence || '';
    }

    let placeholderText = '';
    if (this.reader.isParsing) {
      placeholderText = '正在连接神经数据链路...';
    } else if (
      this.reader.isDefaultBookMode &&
      this.reader.chapterLoadState === 'loading' &&
      !hasSentences
    ) {
      placeholderText = '正在同步云端卷宗...';
    } else if (!displayText && status === 'idle') {
      placeholderText = '数据流未开启';
    }

    const showSkeleton =
      !displayText && (status === 'buffering' || status === 'paused');
    const showPlaceholder =
      !displayText && !showSkeleton && this.reader.chapterLoadState !== 'error';

    const progress = this.reader.progress;
    const statusLabel = this._statusLabel(status);
    const percent = (progress * 100).toFixed(1);

    this.setData({
      bookTitle: BookConstants.defaultBookTitle,
      chapterTitle: this.reader.currentChapterTitle,
      statusLabel: statusLabel,
      statusKey: status,
      progressPercent: percent,
      progressWidth: Number(percent),
      playbackRateLabel: snapshot.playbackRate.toFixed(1) + 'x',
      chapterLoadState: this.reader.chapterLoadState,
      isPlaying: isPlaying,
      isActive: isActive,
      isBuffering: isBuffering,
      showPlaceholder: showPlaceholder,
      placeholderText: placeholderText,
      showSkeleton: showSkeleton
    });

    this._updateTeleprompter(displayText, isPlaying);
  },

  _statusLabel(status) {
    // 溯源：reading_home_screen.dart 七态文案，映射到 TTS 五态。
    if (status === 'buffering') return '正在准备下一句';
    if (status === 'playing') return '正在听读';
    if (status === 'paused') return '已暂停';
    if (status === 'error') return '朗读需要恢复';
    return '准备继续';
  },

  _updateTeleprompter(text, isPlaying) {
    const nextText = text || '';
    if (nextText !== this._teleprompterText) {
      this._teleprompterText = nextText;
      this._textWidth = 0;
      this._lastProgress = 0;
      this.setData(
        {
          teleprompterText: nextText,
          readPart: '',
          unreadPart: nextText,
          teleprompterScroll: 0,
          isPlaying: isPlaying
        },
        () => this._measureTeleprompterText()
      );
      return;
    }

    if (!isPlaying) {
      // 溯源：teleprompter_view.dart 非播放态整句回到未读色，保留上次滚动位置。
      this.setData({
        readPart: '',
        unreadPart: nextText,
        isPlaying: false
      });
      return;
    }

    this._applyProgress(this._lastProgress, true);
  },

  _measureTeleprompterText() {
    if (!this._teleprompterText) return;
    const query = wx.createSelectorQuery().in(this);
    query.select('.ktv-measure').boundingClientRect((rect) => {
      if (!rect || !this.engine) return;
      this._textWidth = rect.width || 0;
      this._applyProgress(this._lastProgress, this.engine.isPlaying);
    });
    query.exec();
  },

  _handleProgress(progress) {
    this._lastProgress = Math.min(1, Math.max(0, Number(progress) || 0));
    if (!this.engine || !this.engine.isPlaying) return;
    this._applyProgress(this._lastProgress, true);
  },

  _applyProgress(progress, isPlaying) {
    if (!isPlaying || !this._teleprompterText) return;
    const text = this._teleprompterText;
    const charIndex = Math.min(
      text.length,
      Math.max(0, Math.floor(progress * text.length))
    );
    const readPart = text.slice(0, charIndex);
    const unreadPart = text.slice(charIndex);
    const scrollLeft = Math.min(
      progress * this._textWidth,
      this._textWidth
    );

    if (
      readPart === this.data.readPart &&
      unreadPart === this.data.unreadPart &&
      Math.abs(scrollLeft - this.data.teleprompterScroll) < 0.5
    ) {
      return;
    }

    this.setData({
      readPart: readPart,
      unreadPart: unreadPart,
      teleprompterScroll: scrollLeft
    });
  },

  _showToast(message) {
    if (!message) return;
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    // 平台硬约束：系统 Toast 无法复刻 CyberToast 的青色边框/毛玻璃，
    // 因此用页面自定义 toast 节点模拟，保持青色语义。
    this.setData({
      toastVisible: true,
      toastMessage: message
    });
    this._toastTimer = setTimeout(() => {
      this.setData({ toastVisible: false });
      this._toastTimer = null;
    }, 2500);
  },

  handleDismissToast() {
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    this.setData({ toastVisible: false });
  },

  handlePlayTap() {
    if (!this.reader || !this.engine) return;
    const result = this.reader.toggleTTS();
    if (result === 'noContent') {
      this._showToast(ERROR_MESSAGES.ttsRequireBookFirst);
    }
    // 溯源：tts_audio_notifier.dart:165 启动/恢复播放时激活计时器。
    if (result === 'playing') this._resetIdleTimer();
    this._refreshView();
  },

  handleUserActivity() {
    // 溯源：main.dart:230-232 全局 onPointerDown 调用 notifyUserActivity；
    // tts_audio_notifier.dart:111-114 收到心跳后重置静默暂停计时。
    this._resetIdleTimer();
    ambientService.init();
    if (this._ambientStarted) {
      ambientService.resume().catch(() => {});
    }
  },

  handleSpeedTap() {
    if (!this.reader) return;
    this.reader.cycleSpeed();
    this._refreshView();
  },

  handleOpenChapters() {
    wx.navigateTo({ url: '/pages/chapters/chapters' });
  },

  handleBack() {
    if (this.data.canGoBack) {
      wx.navigateBack({ delta: 1 });
    }
  },

  handleRetryChapter() {
    if (!this.reader) return;
    const chapterIndex = this.reader.currentChapterIndex === null
      ? 0
      : this.reader.currentChapterIndex;
    this.reader.loadChapter(chapterIndex, { resume: false }).catch(() => {});
  }
});
