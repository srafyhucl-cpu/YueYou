// 章节目录页。
// 溯源：对应 chapter_list_screen.dart 的完整章节列表、正序/倒序、O(1) 定位、
// 当前章粉色标记与已读/未读状态。
const storage = require('../../utils/storage.js');
const { BookConstants } = require('../../constants/book_constants.js');

const STORAGE_KEYS = {
  currentChapterIndex: 'current_chapter_index',
  currentNovelId: 'current_novel_id',
  readingRecords: 'reading_records',
  pendingNavigation: 'miniprogram_reader_pending_navigation',
  snapshot: 'miniprogram_reader_snapshot'
};

const CHAPTER_ITEM_HEIGHT_RPX = 112;
const ANIM_FAST_MS = 250;

Page({
  data: {
    reversed: false,
    total: BookConstants.defaultTotalChapters,
    percent: 0,
    displayChapters: [],
    scrollTop: 0,
    empty: false
  },

  onLoad() {
    this._jumpTimer = null;
    const windowInfo = wx.getWindowInfo
      ? wx.getWindowInfo()
      : wx.getSystemInfoSync();
    this._rpxToPx = windowInfo.windowWidth / 750;

    this._loadReaderSnapshot();
    this._buildChapterList(true);
  },

  onUnload() {
    if (this._jumpTimer) {
      clearTimeout(this._jumpTimer);
      this._jumpTimer = null;
    }
  },

  _loadReaderSnapshot() {
    const snapshot = storage.get(STORAGE_KEYS.snapshot, null);
    const currentBookId = storage.get(
      STORAGE_KEYS.currentNovelId,
      BookConstants.defaultBookKey
    );
    const defaultMode =
      !snapshot ||
      snapshot.isDefaultBookMode ||
      currentBookId === BookConstants.defaultBookKey;

    this._isDefaultBookMode = defaultMode;
    this._currentIndex = snapshot ? Number(snapshot.currentIndex) || 0 : 0;
    this._chapterLoadState =
      snapshot && snapshot.chapterLoadState
        ? snapshot.chapterLoadState
        : 'idle';

    if (defaultMode) {
      const storedChapter = Number(
        storage.get(STORAGE_KEYS.currentChapterIndex, 0)
      );
      this._activeOriginalIndex =
        snapshot && snapshot.currentChapterIndex !== null
          ? Number(snapshot.currentChapterIndex) || 0
          : Number.isFinite(storedChapter)
            ? storedChapter
            : 0;
      this._chapters = BookConstants.xiyoujiChapterTitles.map(
        function (title, index) {
          return { title: title, lineIndex: index };
        }
      );
      this._totalLines = snapshot ? Number(snapshot.total) || 0 : 0;
    } else {
      this._chapters =
        snapshot && Array.isArray(snapshot.chapters)
          ? snapshot.chapters
          : [];
      this._totalLines = snapshot ? Number(snapshot.total) || 0 : 0;

      let activeIndex = -1;
      for (let index = this._chapters.length - 1; index >= 0; index--) {
        if (this._currentIndex >= this._chapters[index].lineIndex) {
          activeIndex = index;
          break;
        }
      }
      this._activeOriginalIndex = activeIndex;
    }

    // 溯源：chapter_list_screen.dart _buildStats 使用 cursor / totalLines。
    let percent = 0;
    if (this._totalLines > 0) {
      percent = Math.floor((this._currentIndex / this._totalLines) * 100);
    } else {
      const bookId = currentBookId || BookConstants.defaultBookKey;
      const records = storage.get(STORAGE_KEYS.readingRecords, {});
      const record =
        records && !Array.isArray(records) ? records[bookId] : null;
      if (record && Number(record.total) > 0) {
        percent = Math.floor(
          (Number(record.cursor) / Number(record.total)) * 100
        );
      }
    }
    this._percent = Math.max(0, Math.min(100, percent));
  },

  _buildChapterList(initialPosition) {
    const chapters = this._chapters || [];
    const activeIndex = Number(this._activeOriginalIndex);
    const displayChapters = [];

    for (let index = 0; index < chapters.length; index++) {
      const originalIndex = this.data.reversed
        ? chapters.length - 1 - index
        : index;
      const chapter = chapters[originalIndex];
      displayChapters.push({
        title: chapter.title,
        lineIndex: chapter.lineIndex,
        originalIdx: originalIndex,
        isActive: originalIndex === activeIndex,
        isRead: originalIndex < activeIndex
      });
    }

    const update = {
      total: this._isDefaultBookMode
        ? BookConstants.defaultTotalChapters
        : chapters.length,
      percent: this._percent,
      displayChapters: displayChapters,
      empty: chapters.length === 0
    };

    if (initialPosition) {
      // 溯源：chapter_list_screen.dart initialScrollOffset = index * itemHeight。
      const displayIndex =
        activeIndex < 0
          ? 0
          : this.data.reversed
            ? chapters.length - 1 - activeIndex
            : activeIndex;
      update.scrollTop =
        Math.max(0, displayIndex) *
        CHAPTER_ITEM_HEIGHT_RPX *
        this._rpxToPx;
    }

    this.setData(update, () => {
      if (initialPosition) {
        // 初始定位在首帧后写入，避免 scroll-view 尚未完成布局。
        this.setData({ scrollTop: update.scrollTop });
      }
    });
  },

  handleToggleSort() {
    // 溯源：chapter_list_screen.dart setState(() => _reversed = !_reversed)。
    this.setData(
      { reversed: !this.data.reversed },
      () => this._buildChapterList(false)
    );
  },

  handleClose() {
    this._leavePage();
  },

  handleChapterTap(event) {
    const originalIdx = Number(event.currentTarget.dataset.index);
    const chapter = this._chapters[originalIdx];
    if (!chapter) return;

    if (this._isDefaultBookMode) {
      storage.set(STORAGE_KEYS.pendingNavigation, {
        kind: 'chapter',
        chapterIndex: originalIdx
      });
    } else {
      storage.set(STORAGE_KEYS.pendingNavigation, {
        kind: 'line',
        lineIndex: chapter.lineIndex
      });
    }

    // 溯源：chapter_list_screen.dart 先关闭再等待 animFast(250ms) 跳转。
    if (this._jumpTimer) {
      clearTimeout(this._jumpTimer);
    }
    this._jumpTimer = setTimeout(() => {
      this._jumpTimer = null;
      this._leavePage();
    }, ANIM_FAST_MS);
  },

  _leavePage() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 });
    } else {
      wx.redirectTo({ url: '/pages/reader/reader' });
    }
  }
});
