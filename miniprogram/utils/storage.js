// 存储封装：wx 同步存储 + JSON 序列化。
// 溯源：对应 Flutter 版 lib/features/audio/services/local_storage_service.dart
// 的 get/set 契约；持久化防抖策略由各 Provider 层自行实现。

function get(key, defaultValue = null) {
  try {
    const raw = wx.getStorageSync(key);
    if (raw === '' || raw === null || raw === undefined) {
      return defaultValue;
    }
    return raw;
  } catch (e) {
    return defaultValue;
  }
}

function set(key, value) {
  try {
    wx.setStorageSync(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

function remove(key) {
  try {
    wx.removeStorageSync(key);
  } catch (e) {
    // 静默：删除失败不影响主流程
  }
}

module.exports = { get, set, remove };
