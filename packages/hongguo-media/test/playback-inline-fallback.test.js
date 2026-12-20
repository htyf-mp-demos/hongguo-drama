// SPDX-License-Identifier: GPL-3.0-only
// Adapted from jackotom/hongguo-drama PR #92, commit 23e4d463985b3fcb2661244affa0c450be822c82.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
require('../node');

const vid = '7701643128951802904';
const fallbackUrl = 'https://api5-normal-sinfonlineb.fqnovel.com/fallback';
const row = (pixels = 1080, encrypt_info) => ({
    codec_type: 'h264', quality_desc: `${pixels}p`, vwidth: pixels, vheight: pixels * 2,
    main_url: 'https://qznovelvod.com/fixture.mp4',
    ...(encrypt_info === undefined ? {} : { encrypt_info }),
});
const model = (overrides = {}) => ({
    video_id: 'same-video', video_duration: 56.007,
    video_list: [row()], fallback_api: fallbackUrl, ...overrides,
});

function fixture(inline, fallback, { status = 200, code = 0, stringModel = false, empty = false } = {}) {
    const calls = [];
    const filename = path.resolve(__dirname, '../src/app-source.js');
    const nativeRequire = createRequire(filename);
    const module = { exports: {} };
    const requestJson = async (url, _options, deadline, signal) => {
        if (new URL(url).pathname === '/novel/player/multi_video_model/preload/v1') throw Object.assign(new Error('Empty response'), { code: 'EMPTY_RESPONSE' });
        calls.push({ url, signal, timeout: deadline - Date.now() });
        const isFallback = url === fallbackUrl;
        if (isFallback && status !== 200) throw Object.assign(new Error(`HTTP ${status}`), { status });
        if (isFallback && empty) throw Object.assign(new Error('Empty response'), { code: 'EMPTY_RESPONSE' });
        return isFallback ? { code, video_info: { data: fallback } }
            : { code: 0, data: { [vid]: { video_model: stringModel ? JSON.stringify(inline) : inline } } };
    };
    vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}\nrequestJson = globalThis.__fakeRequestJson;`, {
        module, exports: module.exports, Buffer, URL, AbortSignal, AbortController, setTimeout, clearTimeout,
        __fakeRequestJson: requestJson,
        require(name) {
            if (name === './playback-device') return {
                registerPlaybackDevice: async () => ({ device_id: '1000000000000001', iid: '1000000000000002', cdid: 'fixture' }),
            };
            if (name === './abort') return {
                makeTimeoutSignal: () => new AbortController().signal,
                combineSignals: signals => signals.at(-1),
            };
            return nativeRequire(name);
        },
    }, { filename });
    return { calls, fetch: options => module.exports.fetchAppPlayUrl(vid, options) };
}

test('missing inline encryption metadata recovers through one verified fallback', async () => {
    const f = fixture(model(), model({ video_list: [row(1080, { encrypt: false })] }), { stringModel: true });
    const result = await f.fetch({ quality: 'auto' });
    assert.equal(result.vid, vid);
    assert.equal(result.contentKey, null);
    assert.equal(result.url, 'https://qznovelvod.com/fixture.mp4');
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[1].url, fallbackUrl);
    assert.equal(f.calls[1].signal, f.calls[0].signal);
    assert.ok(f.calls[1].timeout <= f.calls[0].timeout);
});

test('complete inline metadata does not request fallback', async () => {
    const f = fixture(model({ video_list: [row(1080, { encrypt: false })] }), null);
    await f.fetch({ quality: '1080p' });
    assert.equal(f.calls.length, 1);
});

for (const encrypt of [false, 0, '0', 'false']) {
    test(`plaintext flag on the rendition is accepted: ${JSON.stringify(encrypt)}`, async () => {
        const f = fixture(model({ video_list: [{ ...row(), encrypt }] }), null);
        const result = await f.fetch();
        assert.equal(result.contentKey, null);
        assert.equal(f.calls.length, 1);
        const recovered = fixture(model(), model({ video_list: [{ ...row(), encrypt }] }));
        assert.equal((await recovered.fetch()).contentKey, null);
        assert.equal(recovered.calls.length, 2);
    });
}

test('explicit encrypted metadata takes precedence over a conflicting plaintext flag', async () => {
    const f = fixture(model({ video_list: [{ ...row(1080, { encrypt: true }), encrypt: false }] }), null);
    await assert.rejects(f.fetch(), error => error.code === 'INVALID_RESPONSE');
    assert.equal(f.calls.length, 1);
});

test('verified fallback decodes key_seed URLs and preserves validated backups', async () => {
    const seed = Buffer.alloc(16, 7);
    const constants = Buffer.from('4dd4c2e6b83162090e52b3c7a6733ba41cb2462b829ab58a196b39db57177524f49baf7f08e8d68d26a72e37c1a95a2f1f05a51892aef2949732b62a38aadd58', 'hex');
    const material = crypto.createHash('sha512').update(Buffer.concat([crypto.createHash('sha512').update(seed).digest(), constants])).digest();
    const encode = url => {
        const cipher = crypto.createCipheriv('aes-128-cbc', material.subarray(0, 16), material.subarray(16, 32));
        return Buffer.concat([Buffer.from([0xa8, 0, 1, 0]), cipher.update(url), cipher.final()]).toString('base64');
    };
    const f = fixture(model(), model({ key_seed: seed.toString('base64'), video_list: [{
        ...row(1080, { encrypt: false }), main_url: encode('https://qznovelvod.com/main.mp4'),
        backup_url: encode('https://fqnovelvod.com/backup.mp4'),
    }] }));
    const result = await f.fetch({ quality: '1080p' });
    assert.equal(result.variants.length, 2);
    assert.equal(result.variants[0].url, 'https://qznovelvod.com/main.mp4');
    assert.equal(result.variants[1].url, 'https://fqnovelvod.com/backup.mp4');
    assert.equal(result.width, 1080);
});

test('every recovered variant respects the original resolution floor', async () => {
    const f = fixture(model(), model({ video_list: [row(1080, { encrypt: false }), row(720, { encrypt: false })] }));
    const result = await f.fetch({ quality: '1080p', allowLowerQuality: true });
    assert.equal(result.variants.length, 1);
    assert.equal(result.width, 1080);
});

test('verified fallback accepts a valid content key using the existing decoder', async () => {
    const keyHex = '0123456789abcdef0123456789abcdef';
    const raw = Buffer.alloc(34), previous = [246, 85], plain = Buffer.from(`0${keyHex}`);
    for (let i = 0; i < plain.length; i++) {
        raw[i + 1] = ((plain[i] + 21 + i.toString(2).split('1').length - 1) & 255) ^ previous[i & 1];
        previous[i & 1] = raw[i + 1];
    }
    raw[0] = 48 ^ raw[1] ^ raw[2];
    const f = fixture(model(), model({ video_list: [row(1080, { encrypt: true, spade_a: raw.toString('base64') })] }));
    assert.equal((await f.fetch()).contentKey, keyHex);
    assert.equal(f.calls.length, 2);
});

test('unsafe fallback endpoint is rejected before another network request', async () => {
    const f = fixture(model({ fallback_api: 'https://127.0.0.1/private' }), null);
    await assert.rejects(f.fetch(), error => error.code === 'SECURITY_BLOCKED');
    assert.equal(f.calls.length, 1);
});

test('small duration rounding differences are accepted', async () => {
    const f = fixture(model(), model({ video_duration: 56.006644, video_list: [row(1080, { encrypt: false })] }));
    await f.fetch();
    assert.equal(f.calls.length, 2);
});

for (const [name, overrides] of [
    ['different video', { video_id: 'other-video' }],
    ['missing video ID', { video_id: undefined }],
    ['preview', { video_duration: 10 }],
    ['missing duration', { video_duration: undefined }],
    ['non-positive duration', { video_duration: 0 }],
    ['duration outside tolerance', { video_duration: 56.508 }],
    ['unknown encryption', { video_list: [row()] }],
    ['encrypted without key', { video_list: [row(1080, { encrypt: true })] }],
    ['invalid key', { video_list: [{ ...row(), spade_a: 'invalid' }] }],
    ['lower resolution', { video_list: [row(720, { encrypt: false })] }],
    ['unconfirmed dimensions', { video_list: [{ ...row(1080, { encrypt: false }), vwidth: 0 }] }],
    ['unsafe media URL', { video_list: [{ ...row(1080, { encrypt: false }), main_url: 'http://127.0.0.1/media' }] }],
]) {
    test(`verified fallback rejects ${name}`, async () => {
        const f = fixture(model(), model({ video_list: [row(1080, { encrypt: false })], ...overrides }));
        await assert.rejects(f.fetch({ quality: 'auto' }));
        assert.equal(f.calls.length, 2);
    });
}

test('allowLowerQuality cannot downgrade the original inline resolution during recovery', async () => {
    const f = fixture(model(), model({ video_list: [row(720, { encrypt: false })] }));
    await assert.rejects(f.fetch({ quality: '1080p', allowLowerQuality: true }));
    assert.equal(f.calls.length, 2);
});

for (const overrides of [{ video_id: undefined }, { video_id: 9007199254740992 }, { video_duration: undefined }, { video_duration: 0 },
    { video_list: [{ ...row(), vwidth: 0 }] }, { video_list: [row(1080, { encrypt: true })] },
    { video_list: [{ ...row(), spade_a: 'invalid' }] }]) {
    test(`ineligible inline model does not use fallback: ${JSON.stringify(overrides)}`, async () => {
        const f = fixture(model(overrides), model({ video_list: [row(1080, { encrypt: false })] }));
        await assert.rejects(f.fetch({ quality: 'auto' }));
        assert.equal(f.calls.length, 1);
    });
}

for (const options of [{ status: 403 }, { status: 429 }, { code: 1 }, { empty: true }]) {
    test(`fallback failure respects the bounded recovery policy: ${JSON.stringify(options)}`, async () => {
        const f = fixture(model(), model({ video_list: [row(1080, { encrypt: false })] }), options);
        await assert.rejects(f.fetch({ quality: 'auto' }));
        assert.equal(f.calls.length, options.empty ? 4 : 2);
    });
}

test('ByteVC2-only source keeps its codec while ordinary sources remain preferred', async () => {
    const byte = { ...row(1080, { encrypt: false }), codec_type: 'ByteVC2' };
    const result = await fixture(model({ video_list: [byte] }), null).fetch();
    assert.equal(result.codec, 'bytevc2');
    assert.equal(result.width, 1080);
    assert.equal(result.height, 2160);
    assert.equal(result.duration, 56.007);
    assert.equal((await fixture(model({ video_list: [byte, row(720, { encrypt: false })] }), null).fetch()).codec, 'h264');
});

for (const overrides of [{ video_id: undefined }, { video_duration: 0 },
    { video_list: [{ ...row(1080, { encrypt: false }), codec_type: 'bytevc2', vwidth: 0 }] }]) {
    test('ByteVC2 source requires verified identity, duration and dimensions', async () => {
        const byte = { ...row(1080, { encrypt: false }), codec_type: 'bytevc2' };
        await assert.rejects(fixture(model({ video_list: [byte], ...overrides }), null).fetch());
    });
}

test('fixed quality prefers a sufficiently large ordinary codec over ByteVC2, without lowering quality', async () => {
    const byte = { ...row(720, { encrypt: false }), codec_type: 'bytevc2', main_url: 'https://qznovelvod.com/byte.mp4' };
    const ordinary = { ...row(1080, { encrypt: false }), main_url: 'https://qznovelvod.com/ordinary.mp4' };
    const selected = await fixture(model({ video_list: [byte, ordinary] }), null).fetch({ quality: '720p' });
    assert.equal(selected.codec, 'h264');
    assert.equal(selected.url, ordinary.main_url);
    const fixed = await fixture(model({ video_list: [byte, row(480, { encrypt: false })] }), null).fetch({ quality: '720p' });
    assert.equal(fixed.codec, 'bytevc2');
});

test('new 540p and 360p quality requests retain strict resolution checks', async () => {
    const video = model({ video_list: [row(360, { encrypt: false }), row(540, { encrypt: false }), row(720, { encrypt: false })] });
    const at540 = await fixture(video, null).fetch({ quality: '540p' });
    assert.equal(at540.quality, '540p'); assert.equal(at540.width, 540);
    const at360 = await fixture(video, null).fetch({ quality: '360p' });
    assert.equal(at360.quality, '360p'); assert.equal(at360.width, 360);
    const lowOnly = model({ video_list: [row(360, { encrypt: false })] });
    await assert.rejects(fixture(lowOnly, null).fetch({ quality: '540p' }), { code: 'QUALITY_UNAVAILABLE' });
});
