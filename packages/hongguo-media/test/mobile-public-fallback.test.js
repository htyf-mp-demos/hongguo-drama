require('../node');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publicFallback } = require('../src/mobile-playback-source');
const sid = '7698653128735853593', vid = '7698653150575594558', token = 'v01_fixture-token-12345';
const unavailable = { status: 400, data: JSON.stringify({ error: 'public_fallback_unavailable' }) };
const good = { status: 200, data: JSON.stringify({ main_url: 'https://qznovelvod.com/fixture.mp4?Range=0-10&v=1' }) };
const html = seriesId => `window._ROUTER_DATA = ${JSON.stringify({ loaderData: { detail_page: { isSuccess: true, seriesDetail: { series_id: seriesId, vid_list: [token] } } } })}`;

test('public fallback binds the verified series and episode token to the selected episode', async () => {
  const calls = [];
  const result = await publicFallback(vid, { seriesId: sid, episodeIndex: 1, request: async config => {
    calls.push(config);
    return calls.length === 1 ? unavailable : calls.length === 2 ? { status: 200, data: html(sid) } : good;
  } });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].data.item_id, vid);
  assert.equal(calls[2].data.item_id, token);
  assert.equal(result.vid, vid);
  assert.equal(result.quality, '360p');
  assert.equal(result.contentKey, null);
  assert.equal(result.url, 'https://qznovelvod.com/fixture.mp4?v=1');
  assert.ok(calls.every(call => call.maxRedirects === 0 && call.withCredentials === false));
});

test('public fallback refuses mismatched series, later episodes, rate limits and untrusted media', async () => {
  let calls = 0;
  assert.equal(await publicFallback(vid, { seriesId: sid, episodeIndex: 1, request: async () => ++calls === 1 ? unavailable : { status: 200, data: html('1') } }), null);
  assert.equal(calls, 2);
  calls = 0;
  assert.equal(await publicFallback(vid, { seriesId: sid, episodeIndex: 11, request: async () => { calls++; return unavailable; } }), null);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(publicFallback(vid, { seriesId: sid, episodeIndex: 1, request: async () => { calls++; return { status: 429, data: unavailable.data }; } }), { code: 'PUBLIC_FALLBACK_FAILED' });
  assert.equal(calls, 1);
  await assert.rejects(publicFallback(vid, { request: async () => ({ status: 200, data: JSON.stringify({ main_url: 'https://127.0.0.1/private' }) }) }), { code: 'SECURITY_BLOCKED' });
});

test('public fallback observes cancellation before using a returned media URL', async () => {
  const controller = new AbortController();
  await assert.rejects(publicFallback(vid, { signal: controller.signal, request: async () => { controller.abort(); return good; } }), { code: 'ERR_CANCELED' });
});

test('public MP4 verification rejects previews, missing duration and invalid ranges', async () => {
  const { box } = require('./mp4-fixture');
  const { verifyPublicEpisode } = require('../src/mobile-playback-source');
  const mvhd = Buffer.alloc(20); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(44000, 16);
  const video = Buffer.concat([box('ftyp'), box('moov', box('mvhd', mvhd)), box('mdat', Buffer.from('test'))]);
  const source = { url: 'https://qznovelvod.com/fixture.mp4', userAgent: 'fixture', referer: 'https://hongguoduanju.com/' };
  const request = async config => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(config.headers.Range);
    return { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${video.length}` }, data: video.subarray(Number(start), Number(end) + 1) };
  };
  assert.equal(await verifyPublicEpisode(source, 44, { request }), source);
  await assert.rejects(verifyPublicEpisode(source, 120, { request }), { code: 'PUBLIC_FALLBACK_UNVERIFIED' });
  await assert.rejects(verifyPublicEpisode(source, null, { request }), { code: 'PUBLIC_FALLBACK_UNVERIFIED' });
  await assert.rejects(verifyPublicEpisode(source, 44, { request: async () => ({ status: 200, headers: {}, data: video }) }), /Range/);
});
