const IDENTITY_KEY = 'danmaku-identity-v1';
const ENABLED_KEY = 'danmaku-enabled-v1';

function createDanmakuPreferences(storage, createId) {
  return {
    identity() {
      const raw = storage.getString(IDENTITY_KEY);
      const identity = raw === undefined ? { deviceId: createId(), installId: createId() } : JSON.parse(raw);
      if (!/^\d{19}$/.test(identity?.deviceId || '') || !/^\d{19}$/.test(identity?.installId || '')) throw new Error('弹幕本机配置无效');
      if (raw === undefined) {
        storage.set(IDENTITY_KEY, JSON.stringify(identity));
        if (storage.getString(IDENTITY_KEY) !== JSON.stringify(identity)) throw new Error('弹幕本机配置保存失败');
      }
      return identity;
    },
    enabled: () => storage.getString(ENABLED_KEY) === '1',
    setEnabled: enabled => storage.set(ENABLED_KEY, enabled ? '1' : '0'),
  };
}

module.exports = { createDanmakuPreferences, IDENTITY_KEY, ENABLED_KEY };
