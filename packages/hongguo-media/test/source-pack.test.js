require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { parsePack, canonicalize, createSourcePackService } = require('../src/source-pack');
const { getPolicy, normalizePolicy, setPolicy } = require('../src/source-policy');
const bundled = require('../src/source-pack-default.json');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const keys = { test: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
function makePack(revision, overrides = {}) {
  const payload = { format: 2, id: 'hongguo-playback', keyId: 'test', revision, issuedAt: '2026-11-25T02:30:00.000Z',
    policy: { routes: [{ id: 'preload_current', auth: 'v5', url: 'https://reading.snssdk.com/novel/player', order: 10 }] }, ...overrides };
  const raw = Buffer.from(canonicalize(payload));
  return { format: 2, keyId: 'test', payload: raw.toString('base64'), signature: crypto.sign(null, raw, privateKey).toString('base64') };
}
function memory() { let data; return { getString: () => data, set: (_key, value) => { data = value; } }; }
test('upstream bundled policy verifies and rejects signature or payload tampering', async () => {
  assert.equal((await parsePack(bundled)).revision, 1);
  const pack = makePack(2);
  assert.equal((await parsePack(pack, { keyring: keys })).revision, 2);
  await assert.rejects(parsePack({ ...pack, payload: makePack(3).payload }, { keyring: keys }), /签名校验失败/);
  await assert.rejects(parsePack({ ...pack, signature: pack.signature.slice(1) }, { keyring: keys }));
  await assert.rejects(parsePack({ ...pack, keyId: 'unknown' }, { keyring: keys }));
  await assert.rejects(parsePack(makePack(3, { expiresAt: '2000-01-01T00:00:00Z' }), { keyring: keys }), /过期/);
});
test('policy rejects unsafe hosts, identities, headers, body fields and unsigned routes', () => {
  const route = { id: 'preload_current', auth: 'v5' };
  for (const patch of [
    { url: 'https://snssdk.com.evil.example/' }, { url: 'http://reading.snssdk.com/' },
    { values: { DEVICE_ID: '99' } }, { values: { video_id: '99' } },
    { headers: { Cookie: 'secret' } }, { body: { 'mixed_video_id_map.x': '99' } },
    { body: { 'biz_param.x.y': 1 } }, { auth: 'none' },
  ]) assert.throws(() => normalizePolicy({ revision: 1, routes: [{ ...route, ...patch }] }));
});
test('signed upgrades persist, roll back and do not reactivate automatically', async () => {
  const storage = memory(), first = makePack(1), second = makePack(2);
  let response = second;
  const options = { storage, keys, bundled: first, now: () => 1800000000000, request: async () => ({ data: JSON.stringify(response) }) };
  const service = createSourcePackService(options);
  assert.equal((await service.initialize()).revision, 1);
  assert.equal((await service.check()).revision, 2);
  assert.equal(getPolicy().revision, 2);
  assert.equal((await service.rollback()).revision, 1);
  assert.equal((await service.check({ force: false })).revision, 1);
  const restarted = createSourcePackService({ ...options, bundled: second });
  assert.equal((await restarted.initialize()).revision, 1);
  assert.equal((await restarted.check({ force: true })).revision, 2);
  response = { ...second, signature: first.signature };
  assert.equal((await restarted.check({ force: true })).revision, 2);
  setPolicy(null);
});
test('failed persistent write does not activate a new policy', async () => {
  const storage = { getString: () => undefined, set: () => { throw Error('disk full'); } };
  const service = createSourcePackService({ storage, keys, bundled: makePack(1), request: async () => ({ data: makePack(2) }), now: () => 1800000000000 });
  await service.initialize();
  await assert.rejects(service.check(), /disk full/);
  assert.equal(getPolicy().revision, 1);
  setPolicy(null);
});
