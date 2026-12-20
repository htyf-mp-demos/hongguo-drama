const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const nodeFs = require('node:fs/promises');
const { createVideoCache, MIB } = require('../src/video-cache');

const adapter = {
  mkdir: dir => nodeFs.mkdir(dir, { recursive: true }),
  exists: async file => Boolean(await nodeFs.stat(file).catch(() => null)),
  unlink: file => nodeFs.unlink(file),
  readFile: (file, encoding) => nodeFs.readFile(file, encoding),
  read: async (file, length, offset, encoding) => {
    const handle = await nodeFs.open(file, 'r');
    try {
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, offset);
      return bytes.subarray(0, bytesRead).toString(encoding);
    } finally { await handle.close(); }
  },
  writeFile: (file, data, encoding) => nodeFs.writeFile(file, data, encoding),
  readDir: async dir => Promise.all((await nodeFs.readdir(dir)).map(async name => {
    const file = path.join(dir, name);
    const stat = await nodeFs.stat(file);
    return { name, path: file, size: stat.size, mtime: stat.mtime, isFile: () => stat.isFile() };
  })),
  stat: file => nodeFs.stat(file),
  moveFile: (from, to) => nodeFs.rename(from, to),
  touch: file => nodeFs.utimes(file, new Date(), new Date()),
  write: async (file, data, offset) => {
    const handle = await nodeFs.open(file, 'r+');
    try { await handle.write(Buffer.from(data, 'base64'), 0, undefined, offset); }
    finally { await handle.close(); }
  },
};

async function withCache(run) {
  const directory = await nodeFs.mkdtemp(path.join(os.tmpdir(), 'hongguo-video-cache-test-'));
  try { await run(directory, path.join(directory, 'cache')); }
  finally { await nodeFs.rm(directory, { recursive: true, force: true }); }
}

async function sparseFile(file, bytes) {
  const handle = await nodeFs.open(file, 'w');
  try { await handle.truncate(bytes); }
  finally { await handle.close(); }
}

const mp4Bytes = payload => Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('ftypisom'), Buffer.from(payload)]);

test('full video survives a new cache instance and is reused', async () => withCache(async (dir, root) => {
  const source = path.join(dir, 'source.mp4');
  await nodeFs.writeFile(source, mp4Bytes('sample video bytes'));
  const cache = createVideoCache(adapter, root);
  const first = await cache.adoptFile('123', source, '样例 · 第 1 集');
  assert.equal(first.mode, 'cache');
  await first.dispose();
  const reopened = createVideoCache(adapter, root);
  const second = await reopened.get('123');
  assert.equal(second.uri, `file://${root}/123.mp4`);
  assert.equal((await reopened.info()).entries[0].label, '样例 · 第 1 集');
  await second.dispose();
}));

test('cache hit avoids a redundant file touch unless the index write fails', async () => withCache(async (dir, root) => {
  let touches = 0;
  let failManifest = false;
  let trackAccess = false;
  let resolveNormalWrite;
  let resolveFallbackTouch;
  const normalWritten = new Promise(resolve => { resolveNormalWrite = resolve; });
  const fallbackTouched = new Promise(resolve => { resolveFallbackTouch = resolve; });
  const fs = { ...adapter,
    touch: async file => { touches++; await adapter.touch(file); resolveFallbackTouch(); },
    writeFile: async (file, data, encoding) => {
      if (failManifest && file.endsWith('index.json')) throw new Error('index write failed');
      const result = await adapter.writeFile(file, data, encoding);
      if (trackAccess && file.endsWith('index.json')) { trackAccess = false; resolveNormalWrite(); }
      return result;
    },
  };
  const source = path.join(dir, 'source.mp4');
  await nodeFs.writeFile(source, Buffer.from('cached episode'));
  const cache = createVideoCache(fs, root);
  const first = await cache.adoptFile('55', source);
  await first.dispose();
  trackAccess = true;
  const normal = await cache.get('55');
  await normalWritten;
  await normal.dispose();
  assert.equal(touches, 0);
  failManifest = true;
  const fallback = await cache.get('55');
  await fallbackTouched;
  await fallback.dispose();
  assert.equal(touches, 1);
}));

test('a slow access-index write does not delay opening a cached video', async () => withCache(async (dir, root) => {
  let clock = 100;
  let blockManifest = false;
  let releaseWrite;
  let notifyWrite;
  let notifyWritten;
  const held = new Promise(resolve => { releaseWrite = resolve; });
  const started = new Promise(resolve => { notifyWrite = resolve; });
  const written = new Promise(resolve => { notifyWritten = resolve; });
  const fs = { ...adapter, writeFile: async (file, data, encoding) => {
    const blocked = blockManifest && file.endsWith('index.json');
    if (blocked) { blockManifest = false; notifyWrite(); await held; }
    const result = await adapter.writeFile(file, data, encoding);
    if (blocked) notifyWritten();
    return result;
  } };
  const source = path.join(dir, 'source.mp4');
  await nodeFs.writeFile(source, Buffer.from('cached episode'));
  const cache = createVideoCache(fs, root, () => clock);
  const initial = await cache.adoptFile('67', source);
  await initial.dispose();
  clock = 200;
  blockManifest = true;
  let opened = false;
  const opening = cache.get('67').then(value => { opened = true; return value; });
  await started;
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(opened, true);
  } finally { releaseWrite(); }
  const playing = await opening;
  await playing.dispose();
  await written;
  const manifest = JSON.parse(await nodeFs.readFile(path.join(root, 'index.json'), 'utf8'));
  assert.equal(manifest.entries[0].lastAccess, 200);
}));

test('a second cached episode opens while the previous access-index write is slow', async () => withCache(async (dir, root) => {
  let clock = 100;
  let holdAccess = false;
  let blockNextAccess = true;
  let accessWrites = 0;
  let releaseWrite;
  let notifyWrite;
  let notifySecondWrite;
  const held = new Promise(resolve => { releaseWrite = resolve; });
  const started = new Promise(resolve => { notifyWrite = resolve; });
  const secondWritten = new Promise(resolve => { notifySecondWrite = resolve; });
  const fs = { ...adapter,
    exists: file => holdAccess && file.endsWith('/2.mp4') ? Promise.resolve(true) : adapter.exists(file),
    writeFile: async (file, data, encoding) => {
      const writeNumber = holdAccess && file.endsWith('index.json') ? ++accessWrites : 0;
      if (holdAccess && blockNextAccess && file.endsWith('index.json')) {
        blockNextAccess = false;
        notifyWrite();
        await held;
      }
      const result = await adapter.writeFile(file, data, encoding);
      if (writeNumber === 2) notifySecondWrite();
      return result;
    },
  };
  const cache = createVideoCache(fs, root, () => clock);
  for (const vid of ['1', '2']) {
    const source = path.join(dir, `source-${vid}.mp4`);
    await nodeFs.writeFile(source, Buffer.from(`cached episode ${vid}`));
    const lease = await cache.adoptFile(vid, source);
    await lease.dispose();
  }
  holdAccess = true;
  clock = 200;
  const first = await cache.get('1');
  await started;
  clock = 300;
  let second;
  const opening = cache.get('2').then(value => { second = value; return value; });
  let timeout;
  try {
    const openedBeforeWrite = await Promise.race([
      opening.then(() => true),
      new Promise(resolve => { timeout = setTimeout(() => resolve(false), 500); }),
    ]);
    assert.equal(openedBeforeWrite, true);
    assert.equal(second.vid, '2');
  } finally { clearTimeout(timeout); releaseWrite(); }
  await opening;
  await secondWritten;
  const manifest = JSON.parse(await nodeFs.readFile(path.join(root, 'index.json'), 'utf8'));
  assert.deepEqual(Object.fromEntries(manifest.entries.map(entry => [entry.vid, entry.lastAccess])),
    { '1': 200, '2': 300 });
  await first.dispose();
  await second.dispose();
}));

test('clearing cache after a slow access write cannot restore a removed entry', async () => withCache(async (dir, root) => {
  let blockAccess = false;
  let releaseWrite;
  let notifyWrite;
  const held = new Promise(resolve => { releaseWrite = resolve; });
  const started = new Promise(resolve => { notifyWrite = resolve; });
  const fs = { ...adapter, writeFile: async (file, data, encoding) => {
    if (blockAccess && file.endsWith('index.json')) {
      blockAccess = false;
      notifyWrite();
      await held;
    }
    return adapter.writeFile(file, data, encoding);
  } };
  const source = path.join(dir, 'source.mp4');
  await nodeFs.writeFile(source, Buffer.from('cached episode'));
  const cache = createVideoCache(fs, root);
  const initial = await cache.adoptFile('44', source);
  await initial.dispose();
  blockAccess = true;
  const playing = await cache.get('44');
  await started;
  let timeout;
  let clearing;
  try {
    const disposed = await Promise.race([
      playing.dispose().then(() => true),
      new Promise(resolve => { timeout = setTimeout(() => resolve(false), 500); }),
    ]);
    assert.equal(disposed, true);
    clearing = cache.clear();
  } finally { clearTimeout(timeout); releaseWrite(); }
  assert.deepEqual(await clearing, { removed: 1, remaining: 0 });
  assert.equal(await cache.get('44'), null);
  const manifest = JSON.parse(await nodeFs.readFile(path.join(root, 'index.json'), 'utf8'));
  assert.deepEqual(manifest.entries, []);
}));

test('cache manager checks entries concurrently and prunes missing files in one manifest update', async () => withCache(async (dir, root) => {
  let checking = false;
  let activeChecks = 0;
  let peakChecks = 0;
  let manifestWrites = 0;
  const fs = { ...adapter,
    exists: async file => {
      if (!checking || !file.endsWith('.mp4')) return adapter.exists(file);
      activeChecks++;
      peakChecks = Math.max(peakChecks, activeChecks);
      try { await new Promise(resolve => setTimeout(resolve, 2)); return await adapter.exists(file); }
      finally { activeChecks--; }
    },
    writeFile: async (file, data, encoding) => {
      if (checking && file.endsWith('index.json')) manifestWrites++;
      return adapter.writeFile(file, data, encoding);
    },
  };
  const cache = createVideoCache(fs, root);
  for (let index = 1; index <= 10; index++) {
    const source = path.join(dir, `source-${index}.mp4`);
    await nodeFs.writeFile(source, Buffer.from([index]));
    const lease = await cache.adoptFile(String(index), source, `第 ${index} 集`);
    await lease.dispose();
  }
  await nodeFs.unlink(path.join(root, '3.mp4'));
  await nodeFs.unlink(path.join(root, '7.mp4'));
  checking = true;
  const result = await cache.info();
  checking = false;
  assert.equal(result.entries.length, 8);
  assert.ok(peakChecks > 1 && peakChecks <= 8);
  assert.equal(manifestWrites, 1);
  const manifest = JSON.parse(await nodeFs.readFile(path.join(root, 'index.json'), 'utf8'));
  assert.equal(manifest.entries.length, 8);
}));

test('cache startup removes abandoned whole-file download and decrypt parts', async () => withCache(async (_dir, root) => {
  await nodeFs.mkdir(root, { recursive: true });
  await nodeFs.writeFile(path.join(root, 'hongguo-old.download.part'), Buffer.alloc(1024));
  await nodeFs.writeFile(path.join(root, 'hongguo-old.mp4.part'), Buffer.alloc(1024));
  const cache = createVideoCache(adapter, root);
  assert.deepEqual((await cache.info()).entries, []);
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')), []);
}));

test('cache startup cleans many abandoned parts in bounded parallel batches', async () => withCache(async (_dir, root) => {
  await nodeFs.mkdir(root, { recursive: true });
  await nodeFs.writeFile(path.join(root, '42.mp4'), mp4Bytes('complete cached video'));
  for (let index = 0; index < 18; index++) {
    await nodeFs.writeFile(path.join(root, `abandoned-${index}.part`), Buffer.from('partial'));
  }
  let activeDeletes = 0;
  let peakDeletes = 0;
  const fs = { ...adapter, unlink: async file => {
    activeDeletes++;
    peakDeletes = Math.max(peakDeletes, activeDeletes);
    try {
      await new Promise(resolve => setTimeout(resolve, 3));
      await adapter.unlink(file);
    } finally { activeDeletes--; }
  } };
  const cache = createVideoCache(fs, root);
  assert.equal(await cache.has('42'), true);
  assert.ok(peakDeletes > 1 && peakDeletes <= 8);
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')), []);
  assert.deepEqual(await nodeFs.readFile(path.join(root, '42.mp4')), mp4Bytes('complete cached video'));
}));

test('oldest idle episode is evicted when capacity is reached', async () => withCache(async (dir, root) => {
  const cache = createVideoCache(adapter, root);
  await cache.setLimit(256 * MIB);
  const one = path.join(dir, 'one.mp4');
  const two = path.join(dir, 'two.mp4');
  await sparseFile(one, 140 * MIB);
  await sparseFile(two, 140 * MIB);
  const first = await cache.adoptFile('1', one);
  await first.dispose();
  const second = await cache.adoptFile('2', two);
  assert.equal(await cache.has('1'), false);
  assert.equal(await cache.has('2'), true);
  await second.dispose();
}));

test('active playback prevents eviction and deletion until released', async () => withCache(async (dir, root) => {
  const cache = createVideoCache(adapter, root);
  await cache.setLimit(256 * MIB);
  const one = path.join(dir, 'one.mp4');
  const two = path.join(dir, 'two.mp4');
  await sparseFile(one, 140 * MIB);
  await sparseFile(two, 140 * MIB);
  const active = await cache.adoptFile('1', one);
  assert.equal(await cache.remove('1'), false);
  assert.equal(await cache.adoptFile('2', two), null);
  assert.equal(await cache.has('1'), true);
  assert.equal(await adapter.exists(two), true);
  await active.dispose();
  const next = await cache.adoptFile('2', two);
  assert.equal(await cache.has('1'), false);
  await next.dispose();
}));

test('clearing a large cache deletes idle videos in bounded batches and keeps the playing video', async () => withCache(async (_dir, root) => {
  await nodeFs.mkdir(root, { recursive: true });
  for (let index = 1; index <= 20; index++) {
    await nodeFs.writeFile(path.join(root, `${index}.mp4`), mp4Bytes(`video ${index}`));
  }
  let activeDeletes = 0;
  let peakDeletes = 0;
  const fs = { ...adapter, unlink: async file => {
    activeDeletes++;
    peakDeletes = Math.max(peakDeletes, activeDeletes);
    try {
      await new Promise(resolve => setTimeout(resolve, 3));
      await adapter.unlink(file);
    } finally { activeDeletes--; }
  } };
  const cache = createVideoCache(fs, root);
  const playing = await cache.get('1');
  assert.deepEqual(await cache.clear(), { removed: 19, remaining: 1 });
  assert.ok(peakDeletes > 1 && peakDeletes <= 8);
  assert.deepEqual((await cache.info()).entries.map(entry => entry.vid), ['1']);
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.mp4')), ['1.mp4']);
  await playing.dispose();
  assert.deepEqual(await cache.clear(), { removed: 1, remaining: 0 });
}));

test('a failed parallel clear waits for other deletes and keeps its manifest reusable', async () => withCache(async (dir, root) => {
  await nodeFs.mkdir(root, { recursive: true });
  for (let index = 1; index <= 5; index++) {
    await nodeFs.writeFile(path.join(root, `${index}.mp4`), mp4Bytes(`video ${index}`));
  }
  let failOnce = true;
  const fs = { ...adapter, unlink: async file => {
    if (failOnce && file.endsWith('/3.mp4')) {
      failOnce = false;
      throw new Error('delete failed');
    }
    await new Promise(resolve => setTimeout(resolve, 3));
    return adapter.unlink(file);
  } };
  const cache = createVideoCache(fs, root);
  await assert.rejects(cache.clear(), /delete failed/);
  assert.deepEqual((await cache.info()).entries.map(entry => entry.vid), ['3']);
  const saved = JSON.parse(await nodeFs.readFile(path.join(root, 'index.json'), 'utf8'));
  assert.deepEqual(saved.entries.map(entry => entry.vid), ['3']);
  const source = path.join(dir, 'replacement.mp4');
  await nodeFs.writeFile(source, Buffer.from('new video 2'));
  const replacement = await cache.adoptFile('2', source);
  assert.deepEqual(await nodeFs.readFile(path.join(root, '2.mp4')), Buffer.from('new video 2'));
  await replacement.dispose();
  assert.deepEqual(await cache.clear(), { removed: 2, remaining: 0 });
}));

test('cleartext buffer is persisted exactly and a concurrent get waits for it', async () => withCache(async (_dir, root) => {
  const cache = createVideoCache(adapter, root);
  const bytes = Buffer.alloc(800000);
  for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
  const saving = cache.storeRange('7', 0, bytes, bytes.length, '缓存视频');
  const playing = cache.get('7');
  assert.equal(await saving, true);
  const lease = await playing;
  assert.equal(lease.mode, 'cache');
  assert.deepEqual(await nodeFs.readFile(path.join(root, '7.mp4')), bytes);
  assert.equal(await cache.remove('7'), false);
  await lease.dispose();
  assert.equal(await cache.remove('7'), true);
}));

test('a live handoff skips an unfinished cache write but uses the completed video later', async () => withCache(async (_dir, root) => {
  let startWrite;
  let releaseWrite;
  const writing = new Promise(resolve => { startWrite = resolve; });
  const paused = new Promise(resolve => { releaseWrite = resolve; });
  let once = true;
  const fs = { ...adapter, write: async (...args) => {
    if (once) { once = false; startWrite(); await paused; }
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const saving = cache.storeBuffer('8', Buffer.alloc(800000, 8));
  await writing;
  assert.equal(await cache.has('8', { includePending: true }), true);
  assert.equal(await cache.get('8', { waitPending: false }), null);
  releaseWrite();
  assert.equal(await saving, true);
  const playing = await cache.get('8', { waitPending: false });
  assert.equal(playing.mode, 'cache');
  await playing.dispose();
}));

test('a rejected large Base64 bridge write is split and the cached video stays byte-exact', async () => withCache(async (_dir, root) => {
  const bytes = Buffer.alloc(2 * MIB + 29);
  for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
  let bridgeFailures = 0;
  let smallerRetries = 0;
  const fs = { ...adapter, write: async (file, data, offset, encoding) => {
    const size = Buffer.from(data, 'base64').length;
    if (offset === 1572864 && size > 256 * 1024) {
      bridgeFailures++;
      throw new Error('Input is not valid base64-encoded data');
    }
    if (offset === 1572864 && size <= 256 * 1024) smallerRetries++;
    return adapter.write(file, data, offset, encoding);
  } };
  const cache = createVideoCache(fs, root);
  assert.equal(await cache.storeBuffer('818', bytes, '邻集'), true);
  assert.equal(bridgeFailures, 1);
  assert.ok(smallerRetries >= 1);
  assert.deepEqual(await nodeFs.readFile(path.join(root, '818.mp4')), bytes);
  const playing = await cache.get('818');
  assert.equal(playing.mode, 'cache');
  await playing.dispose();
}));

test('plain Uint8Array slices are encoded as bytes, not decimal text', async () => withCache(async (_dir, root) => {
  const bytes = Buffer.alloc(800000);
  for (let index = 0; index < bytes.length; index++) bytes[index] = index % 253;
  const original = Buffer.prototype.subarray;
  Buffer.prototype.subarray = function (start, end) {
    const view = original.call(this, start, end);
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  };
  try {
    const cache = createVideoCache(adapter, root);
    assert.equal(await cache.storeBuffer('819', bytes), true);
    assert.deepEqual(await nodeFs.readFile(path.join(root, '819.mp4')), bytes);
  } finally { Buffer.prototype.subarray = original; }
}));

test('a cache write with the wrong file size cannot be promoted', async () => withCache(async (_dir, root) => {
  const fs = { ...adapter, write: async (file, data, offset, encoding) => {
    await adapter.write(file, data, offset, encoding);
    if (offset === 0) await nodeFs.appendFile(file, Buffer.from('extra bytes'));
  } };
  const cache = createVideoCache(fs, root);
  assert.equal(await cache.storeBuffer('820', Buffer.alloc(1000, 3)), false);
  assert.equal(await cache.get('820'), null);
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.mp4')), []);
}));

test('startup removes a cache file whose recorded size differs from disk', async () => withCache(async (_dir, root) => {
  const cache = createVideoCache(adapter, root);
  assert.equal(await cache.storeBuffer('821', Buffer.alloc(1000, 4)), true);
  await nodeFs.appendFile(path.join(root, '821.mp4'), Buffer.from('extra bytes'));
  const reopened = createVideoCache(adapter, root);
  assert.equal(await reopened.get('821'), null);
  assert.equal(await adapter.exists(path.join(root, '821.mp4')), false);
}));

test('startup removes a same-size cache file without an MP4 header', async () => withCache(async (_dir, root) => {
  const cache = createVideoCache(adapter, root);
  const bytes = mp4Bytes(Buffer.alloc(1000, 7));
  assert.equal(await cache.storeBuffer('822', bytes), true);
  await nodeFs.writeFile(path.join(root, '822.mp4'), Buffer.alloc(bytes.length, 9));
  const reopened = createVideoCache(adapter, root);
  assert.equal(await reopened.get('822'), null);
  assert.equal(await adapter.exists(path.join(root, '822.mp4')), false);
}));

test('cancelled neighbor cache write removes its partial file and never becomes playable', async () => withCache(async (_dir, root) => {
  let startWrite;
  let releaseWrite;
  const writing = new Promise(resolve => { startWrite = resolve; });
  const paused = new Promise(resolve => { releaseWrite = resolve; });
  let once = true;
  const fs = { ...adapter, write: async (...args) => {
    if (once) { once = false; startWrite(); await paused; }
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const controller = new AbortController();
  const saving = cache.storeBuffer('96', Buffer.alloc(800000, 6), '邻集', controller.signal);
  await writing;
  controller.abort();
  releaseWrite();
  assert.equal(await saving, false);
  assert.equal(await cache.get('96'), null);
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')), []);
}));

test('discarding a failed stream cancels its pending cache write', async () => withCache(async (_dir, root) => {
  let startWrite;
  let releaseWrite;
  const writing = new Promise(resolve => { startWrite = resolve; });
  const paused = new Promise(resolve => { releaseWrite = resolve; });
  let once = true;
  const fs = { ...adapter, write: async (...args) => {
    if (once) { once = false; startWrite(); await paused; }
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const saving = cache.storeBuffer('10', Buffer.alloc(800000, 10));
  await writing;
  assert.equal(cache.cancelPending('10'), true);
  assert.equal(await cache.has('10', { includePending: true, includeStaged: false }), false);
  assert.equal(await cache.get('10', { waitPending: true }), null);
  const replacement = cache.storeBuffer('10', Buffer.alloc(800000, 11));
  assert.equal(await replacement, true);
  releaseWrite();
  assert.equal(await saving, false);
  const playing = await cache.get('10');
  assert.equal(playing.mode, 'cache');
  assert.deepEqual(await nodeFs.readFile(path.join(root, '10.mp4')), Buffer.alloc(800000, 11));
  await playing.dispose();
}));

test('clear detaches an unfinished write and allows a fresh cache entry', async () => withCache(async (_dir, root) => {
  let startWrite;
  let releaseWrite;
  const writing = new Promise(resolve => { startWrite = resolve; });
  const paused = new Promise(resolve => { releaseWrite = resolve; });
  let once = true;
  const fs = { ...adapter, write: async (...args) => {
    if (once) { once = false; startWrite(); await paused; }
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const saving = cache.storeBuffer('9', Buffer.alloc(800000, 7));
  await writing;
  await cache.clear();
  assert.equal(await cache.has('9', { includePending: true, includeStaged: false }), false);
  assert.equal(await cache.get('9', { waitPending: true }), null);
  const replacement = cache.storeBuffer('9', Buffer.alloc(800000, 8));
  assert.equal(await replacement, true);
  releaseWrite();
  assert.equal(await saving, false);
  const playing = await cache.get('9');
  assert.deepEqual(await nodeFs.readFile(path.join(root, '9.mp4')), Buffer.alloc(800000, 8));
  await playing.dispose();
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')), []);
}));

test('invalidating a damaged video detaches its unfinished writer before retry', async () => withCache(async (_dir, root) => {
  let startWrite;
  let releaseWrite;
  const writing = new Promise(resolve => { startWrite = resolve; });
  const paused = new Promise(resolve => { releaseWrite = resolve; });
  let once = true;
  const fs = { ...adapter, write: async (...args) => {
    if (once) { once = false; startWrite(); await paused; }
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const stale = cache.storeBuffer('12', Buffer.alloc(800000, 12));
  await writing;
  try {
    assert.equal(await cache.remove('12', true), false);
    assert.equal(await cache.has('12', { includePending: true, includeStaged: false }), false);
    assert.equal(await cache.get('12', { waitPending: true }), null);
    assert.equal(await cache.storeBuffer('12', Buffer.alloc(800000, 13)), true);
  } finally { releaseWrite(); }
  assert.equal(await stale, false);
  const playing = await cache.get('12');
  assert.deepEqual(await nodeFs.readFile(path.join(root, '12.mp4')), Buffer.alloc(800000, 13));
  await playing.dispose();
}));

test('out-of-order overlapping player ranges become a cache entry only after full coverage', async () => withCache(async (_dir, root) => {
  let writtenBytes = 0;
  const fs = { ...adapter, write: async (...args) => {
    writtenBytes += Buffer.from(args[1], 'base64').length;
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const bytes = Buffer.alloc(900000);
  for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
  assert.equal(await cache.storeRange('21', 450000, bytes.subarray(450000, 700000), bytes.length, '分段视频'), false);
  assert.equal(await cache.has('21', { includePending: true }), true);
  assert.equal(await cache.has('21', { includePending: true, includeStaged: false }), false);
  assert.equal(await cache.get('21', { waitPending: false }), null);
  assert.deepEqual((await cache.info()).entries, []);
  assert.equal(await cache.storeRange('21', 0, bytes.subarray(0, 500000), bytes.length), false);
  assert.equal(await cache.storeRange('21', 450000, bytes.subarray(450000, 700000), bytes.length), false);
  assert.equal(await cache.storeRange('21', 700000, bytes.subarray(700000), bytes.length), true);
  const playing = await cache.get('21');
  assert.equal(playing.mode, 'cache');
  assert.deepEqual(await nodeFs.readFile(path.join(root, '21.mp4')), bytes);
  assert.equal(writtenBytes, bytes.length);
  assert.equal((await cache.info()).entries[0].label, '分段视频');
  await playing.dispose();
}));

test('clearing cache cancels an in-flight range write without exposing a partial video', async () => withCache(async (_dir, root) => {
  let startWrite;
  let releaseWrite;
  const writing = new Promise(resolve => { startWrite = resolve; });
  const paused = new Promise(resolve => { releaseWrite = resolve; });
  let once = true;
  const fs = { ...adapter, write: async (...args) => {
    if (once) { once = false; startWrite(); await paused; }
    return adapter.write(...args);
  } };
  const cache = createVideoCache(fs, root);
  const saving = cache.storeRange('22', 0, Buffer.alloc(600000, 7), 900000);
  await writing;
  await cache.clear();
  releaseWrite();
  assert.equal(await saving, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await cache.has('22'), false);
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')), []);
}));

test('abandoned player ranges are removed and no more than two videos are staged', async () => withCache(async (_dir, root) => {
  const cache = createVideoCache(adapter, root);
  for (const vid of ['31', '32', '33']) {
    assert.equal(await cache.storeRange(vid, 0, Buffer.alloc(100, Number(vid)), 200), false);
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    if (!(await adapter.exists(path.join(root, '31-range-1.part')))) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(await adapter.exists(path.join(root, '31-range-1.part')), false);
  assert.equal((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')).length, 2);
  assert.equal(cache.discardStaged('32'), true);
  assert.equal(cache.discardStaged('33'), true);
  for (let attempt = 0; attempt < 50; attempt++) {
    if (!(await nodeFs.readdir(root)).some(name => name.endsWith('.part'))) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.deepEqual((await nodeFs.readdir(root)).filter(name => name.endsWith('.part')), []);
}));

test('ByteVC2 codec survives cache restart and range assembly', async () => withCache(async (_dir, root) => {
  const input = mp4Bytes('bytevc2 media bytes');
  const first = createVideoCache(adapter, root);
  const split = 8;
  await first.storeRange('4444', 0, input.subarray(0, split), input.length, '剧集', 'bytevc2');
  await first.storeRange('4444', split, input.subarray(split), input.length, '剧集', 'bytevc2');
  const reopened = createVideoCache(adapter, root);
  const cached = await reopened.get('4444');
  assert.equal(cached.codec, 'bytevc2');
  await cached.dispose();
}));

test('both quality-specific files and the old auto file survive a cache restart', async () => withCache(async (dir, root) => {
  const keys = ['123', '123-540p', '123-360p'];
  const cache = createVideoCache(adapter, root);
  for (const key of keys) {
    const file = path.join(dir, key + '.mp4');
    await nodeFs.writeFile(file, mp4Bytes('cache fixture ' + key));
    const entry = await cache.adoptFile(key, file, key);
    await entry.dispose();
  }
  const reopened = createVideoCache(adapter, root);
  for (const key of keys) {
    const entry = await reopened.get(key);
    assert.equal(entry.uri, 'file://' + root + '/' + key + '.mp4');
    await entry.dispose();
  }
  assert.equal(await reopened.get('123-720p'), null);
}));
