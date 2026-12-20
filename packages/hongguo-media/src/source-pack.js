// SPDX-License-Identifier: GPL-3.0-only
// Mobile adaptation of jackotom/hongguo-drama src/server/native/source-pack.js.
'use strict';
const { Buffer } = require('buffer');
const axios = require('axios');
const runtime = require('./runtime');
const { normalizePolicy, setPolicy } = require('./source-policy');
const bundledEnvelope = require('./source-pack-default.json');
const KEYS = Object.freeze({
  'primary-2026-11': 'MCowBQYDK2VwAyEAjuRI96E/T54X9FP806UEfoS1cwnWPsvPAnePBFSWA6M=',
  'standby-2026-11': 'MCowBQYDK2VwAyEA+WpDTdstYLrCl9EdDwtSV1PrwojElbPnOZk1LoXwnEU=',
});
const MIRRORS = Object.freeze([
  'https://raw.githubusercontent.com/jackotom/hongguo-drama/main/source-packs/hongguo-playback.pack.json',
  'https://cdn.jsdelivr.net/gh/jackotom/hongguo-drama@main/source-packs/hongguo-playback.pack.json',
  'https://fastly.jsdelivr.net/gh/jackotom/hongguo-drama@main/source-packs/hongguo-playback.pack.json',
]);
const MAX_BYTES = 256 * 1024;
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const STORAGE_KEY = 'hongguo-signed-source-pack-v1';
function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function decodeBase64(value, max) {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('取源更新包编码无效');
  const result = Buffer.from(value, 'base64');
  if (!result.length || result.length > max || result.toString('base64') !== value) throw new Error('取源更新包编码无效');
  return result;
}
async function parsePack(envelope, { keyring = KEYS, now = Date.now, subtle = runtime.crypto.subtle || runtime.crypto.webcrypto?.subtle } = {}) {
  if (!envelope || envelope.format !== 2 || typeof envelope.keyId !== 'string' || !Object.prototype.hasOwnProperty.call(keyring, envelope.keyId)) throw new Error('取源更新包格式或密钥无效');
  const raw = decodeBase64(envelope.payload, MAX_BYTES);
  const signature = decodeBase64(envelope.signature, 64);
  if (signature.length !== 64 || !subtle) throw new Error('取源更新包签名校验不可用');
  const keyBytes = decodeBase64(keyring[envelope.keyId], 128);
  const key = await subtle.importKey('spki', Uint8Array.from(keyBytes), { name: 'Ed25519' }, false, ['verify']);
  if (!await subtle.verify({ name: 'Ed25519' }, key, Uint8Array.from(signature), Uint8Array.from(raw))) throw new Error('取源更新包签名校验失败');
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch (_) { throw new Error('取源更新包不是有效 JSON'); }
  if (canonicalize(payload) !== raw.toString('utf8') || payload.format !== 2 || payload.id !== 'hongguo-playback' || payload.keyId !== envelope.keyId) throw new Error('取源更新包内容无效');
  const revision = Number(payload.revision);
  if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isFinite(Date.parse(payload.issuedAt))) throw new Error('取源更新包版本或时间无效');
  if (payload.expiresAt != null && (!Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= now())) throw new Error('取源更新包已过期');
  return { revision, issuedAt: payload.issuedAt, keyId: payload.keyId,
    policy: normalizePolicy({ revision, routes: payload.policy?.routes }), envelope };
}
function createSourcePackService({ storage, request = axios.get, now = Date.now, keys = KEYS, bundled = bundledEnvelope } = {}) {
  if (!storage || typeof storage.getString !== 'function' || typeof storage.set !== 'function') throw new Error('缺少取源策略存储');
  let record = { enabled: true, activeEnvelope: null, previousEnvelope: null, lastCheckAt: 0, suppressedRevision: 0, error: '' };
  let active = null, chain = Promise.resolve(), initialized = false;
  const run = fn => { const task = chain.then(fn, fn); chain = task.catch(() => {}); return task; };
  const parse = envelope => parsePack(envelope, { keyring: keys, now });
  const status = extra => ({ enabled: record.enabled !== false, revision: active?.revision || 0, issuedAt: active?.issuedAt || '',
    lastCheckAt: record.lastCheckAt || 0, canRollback: Boolean(record.previousEnvelope), error: record.error || '', ...extra });
  const commit = (next, pack) => { storage.set(STORAGE_KEY, JSON.stringify(next)); record = next; active = pack; setPolicy(pack?.policy || null); };
  async function safeParse(envelope) { if (!envelope) return null; try { return await parse(envelope); } catch (_) { return null; } }
  async function initialize() {
    if (initialized) return status();
    try { const saved = JSON.parse(storage.getString(STORAGE_KEY) || '{}'); if (saved && typeof saved === 'object') record = { ...record, ...saved }; } catch (_) { /* use built-in policy */ }
    const saved = await safeParse(record.activeEnvelope);
    const builtIn = await safeParse(bundled);
    active = builtIn && builtIn.revision > Number(record.suppressedRevision || 0) && (!saved || builtIn.revision > saved.revision) ? builtIn : saved;
    if (active) { record.activeEnvelope = active.envelope; setPolicy(active.policy); }
    else { setPolicy(null); record.error = '签名策略校验不可用，继续使用内置播放线路'; }
    initialized = true;
    return status();
  }
  return {
    status: () => status(), initialize: () => run(initialize),
    setEnabled(enabled) { return run(async () => { await initialize(); commit({ ...record, enabled: enabled !== false, error: '' }, active); return status(); }); },
    check({ force = false } = {}) { return run(async () => {
      await initialize();
      if (!record.enabled || (!force && now() - Number(record.lastCheckAt || 0) < CHECK_INTERVAL)) return status();
      let next = null;
      for (const url of MIRRORS) {
        try {
          const response = await request(url, { timeout: 8000, responseType: 'text', maxContentLength: MAX_BYTES, maxRedirects: 0, withCredentials: false, headers: { Accept: 'application/json' } });
          const text = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
          if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new Error('取源更新包过大');
          next = await parse(JSON.parse(text)); break;
        } catch (_) { /* Try the next signed mirror. */ }
      }
      if (!next) { commit({ ...record, lastCheckAt: now(), error: '取源更新检查失败，继续使用当前线路' }, active); return status(); }
      if ((!force && next.revision <= Number(record.suppressedRevision || 0)) || next.revision <= (active?.revision || 0)) {
        commit({ ...record, lastCheckAt: now(), error: '' }, active); return status({ upToDate: true });
      }
      commit({ ...record, activeEnvelope: next.envelope, previousEnvelope: active?.envelope || null,
        lastCheckAt: now(), suppressedRevision: 0, error: '' }, next);
      return status({ updated: true });
    }); },
    rollback() { return run(async () => {
      await initialize();
      const previous = await safeParse(record.previousEnvelope);
      if (!previous) return status({ error: '没有可回滚的取源策略' });
      commit({ ...record, activeEnvelope: previous.envelope, previousEnvelope: null,
        suppressedRevision: Math.max(Number(record.suppressedRevision || 0), active?.revision || 0), error: '' }, previous);
      return status({ rolledBack: true });
    }); },
  };
}
module.exports = { createSourcePackService, parsePack, canonicalize, KEYS, MIRRORS };
