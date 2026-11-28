// 小程序端单测共享工具。node 直接运行，不进入小程序包（位于 miniprogramRoot 之外）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MINIPROGRAM_ROOT = path.join(__dirname, '..', '..', 'miniprogram');

// md5 期望值以 Node crypto 为对照基准（RFC 1321 实现）。
function oracleMd5(text) {
  return crypto.createHash('md5').update(Buffer.from(text, 'utf8')).digest('hex');
}

// 构造 wx 全局 stub：同步存储用 Map 模拟，文件系统按需注入。
function installWxStub(overrides = {}) {
  const backing = new Map();
  const written = [];
  const wx = {
    env: { USER_DATA_PATH: '/mock/user-data' },
    getStorageSync(key) {
      return backing.has(key) ? backing.get(key) : '';
    },
    setStorageSync(key, value) {
      backing.set(key, value);
      written.push({ key, value });
    },
    removeStorageSync(key) {
      backing.delete(key);
    },
    getFileSystemManager() {
      throw new Error('测试未注入 FileSystemManager');
    }
  };
  Object.assign(wx, overrides);
  global.wx = wx;
  return { wx, backing, written };
}

function createAssert() {
  let passed = 0;
  let failed = 0;
  const failures = [];
  return {
    equal(actual, expected, label) {
      const a = JSON.stringify(actual);
      const e = JSON.stringify(expected);
      if (a === e) {
        passed += 1;
      } else {
        failed += 1;
        failures.push(`${label}: 期望 ${e}，实际 ${a}`);
      }
    },
    ok(value, label) {
      if (value) {
        passed += 1;
      } else {
        failed += 1;
        failures.push(`${label}: 期望真值，实际 ${JSON.stringify(value)}`);
      }
    },
    summary(suiteName) {
      failures.forEach((f) => console.error(`  FAIL ${f}`));
      console.log(`${suiteName}: ${passed} 通过, ${failed} 失败`);
      return failed === 0;
    }
  };
}

module.exports = { MINIPROGRAM_ROOT, oracleMd5, installWxStub, createAssert };
