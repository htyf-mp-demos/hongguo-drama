const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encryptedMp4 } = require('./mp4-fixture');
const { decryptMp4Buffer, rewriteLocalMp4, parsePlayerRange, prepareRangePlan, readPlannedRange } = require('../node');
const { readPlannedRangeWithPrefix, exactArrayBuffer } = require('../src/range-stream');
const { checkedPlaybackUrl } = require('../src/app-source');

test('reused playback URLs keep the same HTTPS host boundary as fresh sources', () => {
  assert.equal(checkedPlaybackUrl('https://video.qznovelvod.com/episode.mp4'),
    'https://video.qznovelvod.com/episode.mp4');
  assert.throws(() => checkedPlaybackUrl('http://video.qznovelvod.com/episode.mp4'),
    { code: 'SECURITY_BLOCKED' });
  assert.throws(() => checkedPlaybackUrl('https://other.example/episode.mp4'),
    { code: 'SECURITY_BLOCKED' });
});

for (const metadataLast of [false, true]) {
  test(`bounded local rewrite matches original whole-file decrypt (tail moov=${metadataLast})`, async () => {
    const key = crypto.randomBytes(16);
    const plain = crypto.randomBytes(1024 * 1024 + 19);
    const encrypted = encryptedMp4(plain, key, crypto.randomBytes(8), 0, { metadataLast, largeOffsets: metadataLast });
    const expected = decryptMp4Buffer(encrypted, key);
    const destination = Buffer.alloc(expected.length);
    let maxRead = 0;
    let largestMediaWrite = 0;
    let finalProgress = 0;
    const result = await rewriteLocalMp4({
      total: encrypted.length, contentKey: key.toString('hex'),
      readAt: async (offset, length) => {
        maxRead = Math.max(maxRead, length);
        return Buffer.from(encrypted.subarray(offset, offset + length));
      },
      writeAt: async (offset, bytes) => {
        largestMediaWrite = Math.max(largestMediaWrite, bytes.length);
        bytes.copy(destination, offset);
      },
      onProgress: done => { finalProgress = done; },
    });
    assert.equal(result.encryptedSamples, 1);
    assert.ok(maxRead <= 4 * 1024 * 1024);
    assert.equal(largestMediaWrite, 1024 * 1024);
    assert.equal(finalProgress, expected.length);
    assert.deepEqual(destination, expected);
  });
}

test('rejects missing key before creating a playable file', async () => {
  const key = crypto.randomBytes(16);
  const encrypted = encryptedMp4(Buffer.alloc(32), key, crypto.randomBytes(8));
  await assert.rejects(rewriteLocalMp4({
    total: encrypted.length,
    readAt: async (offset, length) => encrypted.subarray(offset, offset + length),
    writeAt: async () => { throw new Error('should not write'); },
  }), /CENC 密钥无效/);
});

test('range playback matches whole-file decryption for head, media, and tail bytes', async () => {
  const key = crypto.randomBytes(16);
  const plain = crypto.randomBytes(2 * 1024 * 1024 + 23);
  const encrypted = encryptedMp4(plain, key, crypto.randomBytes(8), 0, { metadataLast: true });
  const expected = decryptMp4Buffer(encrypted, key);
  let maxRead = 0;
  const readAt = async (offset, length) => {
    maxRead = Math.max(maxRead, length);
    return encrypted.subarray(offset, offset + length);
  };
  const plan = await prepareRangePlan(encrypted.length, readAt, key.toString('hex'));
  assert.equal(plan.size, expected.length);
  for (const [start, end] of [[0, 1023], [1000, 600000], [expected.length - 1048576, expected.length - 1], [0, expected.length - 1]]) {
    const result = await readPlannedRange(plan, start, end, readAt);
    assert.deepEqual(result, expected.subarray(start, end + 1));
  }
  assert.ok(maxRead <= 2 * 1024 * 1024);
});

test('large player ranges read at most two CDN chunks concurrently and keep exact bytes', async () => {
  const key = crypto.randomBytes(16);
  const encrypted = encryptedMp4(crypto.randomBytes(4 * 1024 * 1024 + 37), key,
    crypto.randomBytes(8), 0, { metadataLast: true });
  const expected = decryptMp4Buffer(encrypted, key);
  const directRead = async (offset, length) => encrypted.subarray(offset, offset + length);
  const plan = await prepareRangePlan(encrypted.length, directRead, key.toString('hex'));
  let inFlight = 0;
  let maximum = 0;
  let calls = 0;
  const readAt = async (offset, length) => {
    inFlight++;
    maximum = Math.max(maximum, inFlight);
    await new Promise(resolve => setTimeout(resolve, ++calls === 1 ? 5 : 1));
    const bytes = encrypted.subarray(offset, offset + length);
    inFlight--;
    return bytes;
  };
  assert.deepEqual(await readPlannedRange(plan, 0, plan.size - 1, readAt), expected);
  assert.equal(maximum, 2);
});

test('cancelling a large player read aborts both in-flight CDN chunks', async () => {
  const key = crypto.randomBytes(16);
  const encrypted = encryptedMp4(Buffer.alloc(4 * 1024 * 1024 + 37), key,
    crypto.randomBytes(8), 0, { metadataLast: true });
  const directRead = async (offset, length) => encrypted.subarray(offset, offset + length);
  const plan = await prepareRangePlan(encrypted.length, directRead, key.toString('hex'));
  const controller = new AbortController();
  let started = 0;
  let aborted = 0;
  const stalledRead = (_offset, _length, signal) => new Promise((_resolve, reject) => {
    started++;
    signal.addEventListener('abort', () => { aborted++; reject(new Error('已取消')); }, { once: true });
  });
  const reading = readPlannedRange(plan, 0, plan.size - 1, stalledRead, controller.signal);
  await Promise.resolve();
  assert.equal(started, 2);
  controller.abort();
  await assert.rejects(reading, /已取消/);
  assert.equal(aborted, 2);
});

test('player ranges are bounded and invalid ranges are rejected', () => {
  assert.deepEqual(parsePlayerRange('bytes=0-', 3000000), { start: 0, end: 2999999 });
  assert.deepEqual(parsePlayerRange('bytes=0-', 40000000), { start: 0, end: 32 * 1024 * 1024 - 1 });
  assert.deepEqual(parsePlayerRange('bytes=-100', 3000000), { start: 2999900, end: 2999999 });
  assert.deepEqual(parsePlayerRange('bytes=100-199', 3000000), { start: 100, end: 199 });
  assert.equal(parsePlayerRange('bytes=3000000-', 3000000), null);
  assert.equal(parsePlayerRange('bytes=0-1,4-5', 3000000), null);
});

test('HTTP response reuses an exact owned buffer and trims a sliced view', () => {
  const full = Buffer.alloc(1024, 0x5a);
  assert.strictEqual(exactArrayBuffer(full), full.buffer);
  const view = full.subarray(100, 300);
  const response = exactArrayBuffer(view);
  assert.notStrictEqual(response, full.buffer);
  assert.deepEqual(Buffer.from(response), view);
  assert.equal(response.byteLength, 200);
});

test('a complete warmed video reaches the HTTP response without another JS buffer copy', async () => {
  const bytes = Buffer.alloc(1024, 0x5a);
  const plan = { size: bytes.length };
  const result = await readPlannedRangeWithPrefix(plan, 0, bytes.length - 1,
    async () => { throw new Error('complete warm video must not read CDN'); }, null, bytes);
  assert.strictEqual(result, bytes);
  assert.strictEqual(exactArrayBuffer(result), bytes.buffer);
});

test('upgrading a partial neighbor reads only its missing tail', async () => {
  const plan = { size: 1024, segments: [{ start: 0, size: 1024, remote: 0 }], samples: [] };
  const prefix = Buffer.alloc(256, 0x5a);
  const reads = [];
  const result = await readPlannedRangeWithPrefix(plan, 0, 1023,
    async (offset, length) => { reads.push([offset, length]); return Buffer.alloc(length, 0x42); },
    null, prefix);
  assert.deepEqual(reads, [[256, 768]]);
  assert.deepEqual(result.subarray(0, 256), prefix);
  assert.deepEqual(result.subarray(256), Buffer.alloc(768, 0x42));
});

test('warmed prefix is reused without skipping uncached encrypted media bytes', async () => {
  const key = crypto.randomBytes(16);
  const plain = crypto.randomBytes(512 * 1024 + 19);
  const encrypted = encryptedMp4(plain, key, crypto.randomBytes(8), 0, { metadataLast: true });
  const expected = decryptMp4Buffer(encrypted, key);
  const reads = [];
  const readAt = async (offset, length) => {
    reads.push([offset, length]);
    return encrypted.subarray(offset, offset + length);
  };
  const plan = await prepareRangePlan(encrypted.length, readAt, key.toString('hex'));
  const prefix = await readPlannedRange(plan, 0, 256 * 1024 - 1, readAt);
  reads.length = 0;
  const result = await readPlannedRangeWithPrefix(plan, 0, expected.length - 1, readAt, null, prefix);
  assert.deepEqual(result, expected);
  assert.ok(reads.length > 0);
  const beforeCachedOnly = reads.length;
  assert.deepEqual(await readPlannedRangeWithPrefix(plan, 0, 1023, readAt, null, prefix), expected.subarray(0, 1024));
  assert.equal(reads.length, beforeCachedOnly);
  await assert.rejects(readPlannedRangeWithPrefix(plan, 0, expected.length, readAt, null, prefix), /Range 超出支持范围/);
});

test('ByteVC2 protection is restored in whole-file and streaming rewrites', async () => {
  const {box} = require('./mp4-fixture');
  const key = crypto.randomBytes(16);
  const sampleEntry = box('encv', Buffer.concat([Buffer.alloc(78), box('bv2C', Buffer.from([1, 2])),
    box('sinf', box('frma', Buffer.from('bvc2')))]));
  const encrypted = encryptedMp4(crypto.randomBytes(4096), key, crypto.randomBytes(8), 0,
    { metadataLast: true, sampleEntry });
  const expected = decryptMp4Buffer(encrypted, key);
  assert.ok(expected.includes(Buffer.from('bvc2')));
  assert.ok(expected.includes(Buffer.from('bv2C')));
  const readAt = async (offset, length) => Buffer.from(encrypted.subarray(offset, offset + length));
  const plan = await prepareRangePlan(encrypted.length, readAt, key.toString('hex'));
  assert.deepEqual(await readPlannedRange(plan, 0, plan.size - 1, readAt), expected);
  const output = Buffer.alloc(expected.length);
  await rewriteLocalMp4({total: encrypted.length, contentKey: key.toString('hex'), readAt,
    writeAt: async (offset, bytes) => bytes.copy(output, offset)});
  assert.deepEqual(output, expected);
});

test('ByteVC2 metadata without its configuration box is rejected', () => {
  const {box} = require('./mp4-fixture');
  const key = crypto.randomBytes(16);
  const sampleEntry = box('encv', Buffer.concat([Buffer.alloc(78), box('sinf', box('frma', Buffer.from('bvc2')))]));
  const encrypted = encryptedMp4(crypto.randomBytes(256), key, crypto.randomBytes(8), 0, {sampleEntry});
  assert.throws(() => decryptMp4Buffer(encrypted, key), /原始编码/);
});
