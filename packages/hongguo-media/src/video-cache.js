const { Buffer } = require('buffer');

const MIB = 1024 * 1024;
const CACHE_LIMITS = [256 * MIB, 512 * MIB, 1024 * MIB];
const DEFAULT_LIMIT = CACHE_LIMITS[1];
const WRITE_CHUNK = 512 * 1024;
const MAX_STAGED_BYTES = 32 * MIB;
const MAX_STAGED_VIDEOS = 2;
const FILE_IO_CONCURRENCY = 8;
const RETRY_WRITE_MIN_BYTES = 4 * 1024;

async function writeBytesAt(fs, file, bytes, position, cancelled = () => false) {
  if (cancelled()) return false;
  try {
    // Hermes may return a plain Uint8Array from subarray(). Its toString()
    // ignores the encoding argument and emits comma-separated decimal bytes.
    await fs.write(file, Buffer.from(bytes).toString('base64'), position, 'base64');
    return !cancelled();
  } catch (error) {
    // The host's Base64 bridge can reject a valid large chunk. Retry only
    // that decoder error with smaller independent writes at exact offsets.
    if (!String(error?.message || '').includes('Input is not valid base64-encoded data') ||
        bytes.length <= RETRY_WRITE_MIN_BYTES) throw error;
    const middle = Math.floor(bytes.length / 2);
    if (!await writeBytesAt(fs, file, bytes.subarray(0, middle), position, cancelled)) return false;
    return writeBytesAt(fs, file, bytes.subarray(middle), position + middle, cancelled);
  }
}

const { CACHE_ID } = require('./download-quality');
function validVid(vid) {
  const value = String(vid || '');
  if (!CACHE_ID.test(value)) throw new Error('视频编号无效');
  return value;
}

function createVideoCache(fs, root, now = Date.now) {
  const manifestPath = `${root}/index.json`;
  const entries = new Map();
  const leases = new Map();
  const pending = new Map();
  const staged = new Map();
  const revisions = new Map();
  const accessed = new Set();
  let accessPersistScheduled = false;
  let limitBytes = DEFAULT_LIMIT;
  let generation = 0;
  let initialization = null;
  let queue = Promise.resolve();
  let manifestQueue = Promise.resolve();
  let serialNumber = 0;
  const videoPath = vid => `${root}/${vid}.mp4`;
  const removeIfExists = async path => { if (await fs.exists(path)) await fs.unlink(path); };
  const usedBytes = () => [...entries.values()].reduce((sum, entry) => sum + entry.size, 0);

  async function hasMp4Header(path) {
    const prefix = Buffer.from(await fs.read(path, 8, 0, 'base64'), 'base64');
    return prefix.length === 8 && prefix.toString('ascii', 4, 8) === 'ftyp';
  }

  function discardStaged(vid) {
    const state = staged.get(vid);
    if (!state) return false;
    staged.delete(vid);
    state.cancelled = true;
    state.tail.finally(() => removeIfExists(state.temp).catch(() => {})).catch(() => {});
    return true;
  }

  function addCoverage(intervals, start, end) {
    const merged = [];
    for (const [from, to] of [...intervals, [start, end]].sort((a, b) => a[0] - b[0])) {
      const last = merged[merged.length - 1];
      if (last && from <= last[1]) last[1] = Math.max(last[1], to);
      else merged.push([from, to]);
    }
    return merged;
  }

  function uncoveredRanges(intervals, start, end) {
    const gaps = [];
    let cursor = start;
    for (const [from, to] of intervals) {
      if (to <= cursor) continue;
      if (from >= end) break;
      if (from > cursor) gaps.push([cursor, Math.min(from, end)]);
      cursor = Math.max(cursor, to);
      if (cursor >= end) return gaps;
    }
    if (cursor < end) gaps.push([cursor, end]);
    return gaps;
  }

  async function initialize() {
    if (!initialization) initialization = (async () => {
      await fs.mkdir(root);
      let saved = {};
      try { saved = JSON.parse(await fs.readFile(manifestPath, 'utf8')); } catch (_) { /* Rebuild from files. */ }
      if (CACHE_LIMITS.includes(saved.limitBytes)) limitBytes = saved.limitBytes;
      const descriptions = new Map((Array.isArray(saved.entries) ? saved.entries : [])
        .filter(entry => CACHE_ID.test(String(entry?.vid || ''))).map(entry => [String(entry.vid), entry]));
      const files = await fs.readDir(root);
      const abandoned = files.filter(file => file.name.endsWith('.part'));
      // Crashes and quick swipes can leave many temporary downloads. Keep
      // first cache lookup from paying one native unlink round trip per file.
      for (let index = 0; index < abandoned.length; index += FILE_IO_CONCURRENCY) {
        const batch = abandoned.slice(index, index + FILE_IO_CONCURRENCY);
        const results = await Promise.allSettled(batch.map(file => removeIfExists(file.path)));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      }
      const mediaFiles = files.filter(file => !file.name.endsWith('.part'));
      for (let index = 0; index < mediaFiles.length; index += FILE_IO_CONCURRENCY) {
        const batch = mediaFiles.slice(index, index + FILE_IO_CONCURRENCY);
        const results = await Promise.allSettled(batch.map(async file => {
          const match = /^(.+)\.mp4$/.exec(file.name);
          if (!match || !CACHE_ID.test(match[1]) || !file.isFile()) return;
          const previous = descriptions.get(match[1]);
          const size = Number(file.size);
          if (!Number.isSafeInteger(size) || size < 1) { await removeIfExists(file.path); return; }
          if (previous && Number(previous.size) !== size) { await removeIfExists(file.path); return; }
          // Some older bridge writes produced a same-size file of decoded
          // decimal text. A size check alone would admit it as a cache hit.
          if (!await hasMp4Header(file.path)) { await removeIfExists(file.path); return; }
          entries.set(match[1], {
            vid: match[1], size, codec: typeof previous?.codec === 'string' ? previous.codec : '',
            label: typeof previous?.label === 'string' ? previous.label.slice(0, 120) : '',
            lastAccess: Number.isFinite(previous?.lastAccess) ? previous.lastAccess
              : (file.mtime ? new Date(file.mtime).getTime() : now()),
          });
        }));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      }
      await evictToFit();
    })().catch(error => { initialization = null; throw error; });
    await initialization;
  }

  function enqueue(operation) {
    const task = queue.then(async () => { await initialize(); return operation(); });
    queue = task.catch(() => {});
    return task;
  }

  function persist() {
    // Serialize snapshots independently of cache lookups. A slow access-time
    // write must not hold the queue that opens the next cached episode.
    const snapshot = JSON.stringify({ limitBytes, entries: [...entries.values()] });
    const task = manifestQueue.then(() => fs.writeFile(manifestPath, snapshot, 'utf8'));
    manifestQueue = task.catch(() => {});
    return task;
  }

  async function evictToFit(incoming = 0) {
    let used = usedBytes();
    // A lease is released on every episode switch. Avoid sorting the whole
    // cache when its current contents already fit the configured capacity.
    if (used + incoming <= limitBytes) return true;
    let changed = false;
    const oldest = [...entries.values()].sort((a, b) => a.lastAccess - b.lastAccess);
    for (const entry of oldest) {
      if (used + incoming <= limitBytes) break;
      if (leases.get(entry.vid)) continue;
      await removeIfExists(videoPath(entry.vid));
      entries.delete(entry.vid);
      used -= entry.size;
      changed = true;
    }
    if (changed) await persist();
    return used + incoming <= limitBytes;
  }

  function lease(entry) {
    leases.set(entry.vid, (leases.get(entry.vid) || 0) + 1);
    let released = false;
    return {
      uri: `file://${videoPath(entry.vid)}`, vid: entry.vid, mode: 'cache', size: entry.size, codec: entry.codec || '',
      async dispose() {
        if (released) return;
        released = true;
        await enqueue(async () => {
          const count = leases.get(entry.vid) || 0;
          if (count <= 1) leases.delete(entry.vid);
          else leases.set(entry.vid, count - 1);
          await evictToFit();
        });
      },
    };
  }

  async function cachedEntry(vid) {
    const entry = entries.get(vid);
    if (!entry) return null;
    if (!await fs.exists(videoPath(vid))) { entries.delete(vid); await persist(); return null; }
    return entry;
  }

  function flushAccesses() {
    if (accessPersistScheduled) return;
    if (!accessed.size) return;
    accessPersistScheduled = true;
    const ids = [...accessed];
    accessed.clear();
    persist().catch(() => Promise.all(ids.map(id => fs.touch(videoPath(id)).catch(() => {}))))
      .catch(() => {}).finally(() => {
        accessPersistScheduled = false;
        if (accessed.size) flushAccesses();
      });
  }

  function persistAccessLater(vid) {
    accessed.add(vid);
    flushAccesses();
  }

  async function get(vid, { waitPending = true } = {}) {
    const key = validVid(vid);
    // A just-played stream may still be writing; reuse it instead of fetching again.
    if (pending.has(key)) {
      if (!waitPending) return null;
      await pending.get(key).catch(() => {});
    }
    return enqueue(async () => {
      const entry = await cachedEntry(key);
      if (!entry) return null;
      entry.lastAccess = now();
      const playing = lease(entry);
      persistAccessLater(key);
      return playing;
    });
  }

  async function has(vid, { includePending = false, includeStaged = includePending } = {}) {
    const key = validVid(vid);
    if (includeStaged && staged.has(key)) return true;
    if (pending.has(key)) {
      if (includePending) return true;
      await pending.get(key).catch(() => {});
    }
    return enqueue(async () => Boolean(await cachedEntry(key)));
  }

  async function adoptFile(vid, sourcePath, label = '', codec = '') {
    const key = validVid(vid);
    discardStaged(key);
    return enqueue(async () => {
      const existing = await cachedEntry(key);
      if (existing) { await removeIfExists(sourcePath); return lease(existing); }
      const size = Number((await fs.stat(sourcePath)).size);
      if (!Number.isSafeInteger(size) || size < 1 || size > limitBytes || !await evictToFit(size)) return null;
      await fs.moveFile(sourcePath, videoPath(key));
      const entry = { vid: key, size, label: String(label || '').slice(0, 120), codec: String(codec || '').slice(0, 32), lastAccess: now() };
      entries.set(key, entry);
      await persist().catch(() => {});
      return lease(entry);
    });
  }

  function storeBuffer(vid, input, label = '', signal, codec = '') {
    const key = validVid(vid);
    if (signal?.aborted) return Promise.resolve(false);
    discardStaged(key);
    if (pending.has(key)) return pending.get(key);
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
    const ticket = generation;
    const revision = revisions.get(key) || 0;
    const task = (async () => {
      if (!bytes.length || bytes.length > CACHE_LIMITS[CACHE_LIMITS.length - 1]) return false;
      if (await has(key)) return true;
      // The configured limit is loaded by has(); skip disk I/O for videos that cannot fit.
      if (bytes.length > limitBytes || signal?.aborted) return false;
      const temp = `${root}/${key}-${++serialNumber}.part`;
      const cancelled = () => signal?.aborted || generation !== ticket ||
        (revisions.get(key) || 0) !== revision;
      try {
        if (cancelled()) return false;
        await fs.writeFile(temp, '', 'utf8');
        for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK) {
          if (cancelled()) return false;
          const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + WRITE_CHUNK));
          if (!await writeBytesAt(fs, temp, chunk, offset, cancelled)) return false;
        }
        return await enqueue(async () => {
          if (cancelled()) return false;
          if (await cachedEntry(key)) return true;
          if (bytes.length > limitBytes || !await evictToFit(bytes.length)) return false;
          if (Number((await fs.stat(temp)).size) !== bytes.length) return false;
          await fs.moveFile(temp, videoPath(key));
          entries.set(key, { vid: key, size: bytes.length, label: String(label || '').slice(0, 120), codec: String(codec || '').slice(0, 32), lastAccess: now() });
          await persist().catch(() => {});
          return true;
        });
      } finally { await removeIfExists(temp).catch(() => {}); }
    })();
    pending.set(key, task);
    task.finally(() => { if (pending.get(key) === task) pending.delete(key); }).catch(() => {});
    return task;
  }

  /** Assemble player-requested byte ranges without another CDN download. */
  function storeRange(vid, start, input, total, label = '', codec = '') {
    const key = validVid(vid);
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(total) ||
        total < 1 || total > MAX_STAGED_BYTES || !bytes.length || start + bytes.length > total) {
      return Promise.resolve(false);
    }
    if (start === 0 && bytes.length === total) return storeBuffer(key, bytes, label, undefined, codec);
    if (pending.has(key)) return pending.get(key);
    let state = staged.get(key);
    if (state && state.total !== total) { discardStaged(key); state = null; }
    if (!state) {
      if (staged.size >= MAX_STAGED_VIDEOS) discardStaged(staged.keys().next().value);
      state = { total, temp: `${root}/${key}-range-${++serialNumber}.part`,
        label: String(label || '').slice(0, 120), codec: String(codec || '').slice(0, 32), coverage: [], started: false,
        cancelled: false, finished: false, ticket: generation,
        revision: revisions.get(key) || 0, tail: Promise.resolve() };
      staged.set(key, state);
    }
    const current = state;
    const cancelled = () => current.cancelled || generation !== current.ticket ||
      (revisions.get(key) || 0) !== current.revision;
    const task = current.tail.then(async () => {
      if (cancelled() || current.finished) return false;
      if (!current.started) {
        if (await has(key)) { discardStaged(key); return true; }
        if (cancelled() || total > limitBytes) { discardStaged(key); return false; }
        await fs.writeFile(current.temp, '', 'utf8');
        current.started = true;
      }
      const gaps = uncoveredRanges(current.coverage, start, start + bytes.length);
      if (!gaps.length) return false;
      for (const [from, to] of gaps) {
        for (let position = from; position < to; position += WRITE_CHUNK) {
          if (cancelled()) return false;
          const length = Math.min(WRITE_CHUNK, to - position);
          const chunk = bytes.subarray(position - start, position - start + length);
          if (!await writeBytesAt(fs, current.temp, chunk, position, cancelled)) return false;
        }
      }
      if (cancelled()) return false;
      current.coverage = addCoverage(current.coverage, start, start + bytes.length);
      if (current.coverage.length !== 1 || current.coverage[0][0] !== 0 || current.coverage[0][1] !== total) {
        return false;
      }
      const saved = await enqueue(async () => {
        if (cancelled()) return false;
        if (await cachedEntry(key)) return true;
        if (total > limitBytes || !await evictToFit(total)) return false;
        const size = Number((await fs.stat(current.temp)).size);
        if (cancelled() || size !== total) return false;
        await fs.moveFile(current.temp, videoPath(key));
        entries.set(key, { vid: key, size: total, label: current.label, codec: current.codec, lastAccess: now() });
        await persist().catch(() => {});
        return true;
      });
      current.finished = true;
      discardStaged(key);
      return saved;
    }).catch(error => { if (staged.get(key) === current) discardStaged(key); throw error; })
      .finally(async () => {
        if (current.cancelled || current.finished) await removeIfExists(current.temp).catch(() => {});
      });
    current.tail = task.catch(() => {});
    return task;
  }

  async function info() {
    return enqueue(async () => {
      const ids = [...entries.keys()];
      let changed = false;
      for (let index = 0; index < ids.length; index += FILE_IO_CONCURRENCY) {
        const batch = ids.slice(index, index + FILE_IO_CONCURRENCY);
        const present = await Promise.all(batch.map(vid => fs.exists(videoPath(vid))));
        for (let offset = 0; offset < batch.length; offset++) {
          if (!present[offset]) { entries.delete(batch[offset]); changed = true; }
        }
      }
      if (changed) await persist();
      return infoSnapshot();
    });
  }

  async function setLimit(bytes) {
    if (!CACHE_LIMITS.includes(bytes)) throw new Error('缓存容量无效');
    return enqueue(async () => {
      limitBytes = bytes;
      for (const [vid, state] of staged) if (state.total > bytes) discardStaged(vid);
      await evictToFit();
      await persist();
      return infoSnapshot();
    });
  }

  function infoSnapshot() {
    return { limitBytes, usedBytes: usedBytes(), entries: [...entries.values()]
      .sort((a, b) => b.lastAccess - a.lastAccess).map(entry => ({ ...entry, playing: Boolean(leases.get(entry.vid)) })) };
  }

  async function remove(vid, force = false) {
    const key = validVid(vid);
    // A damaged cache entry may be invalidated while an older full-video
    // writer is still unwinding. Detach it now so a retry can start at once.
    pending.delete(key);
    discardStaged(key);
    revisions.set(key, (revisions.get(key) || 0) + 1);
    return enqueue(async () => {
      if (leases.get(key) && !force) return false;
      await removeIfExists(videoPath(key));
      const existed = entries.delete(key);
      if (existed) await persist();
      return existed;
    });
  }

  function cancelPending(vid) {
    const key = validVid(vid);
    const writing = pending.has(key);
    // The old writer still cleans up its own temporary file, but it should
    // no longer make nearby preload or a new cache lookup wait for it.
    if (writing) pending.delete(key);
    const stagedWriting = discardStaged(key);
    if (writing || stagedWriting) revisions.set(key, (revisions.get(key) || 0) + 1);
    return writing || stagedWriting;
  }

  async function clear() {
    generation++;
    // Invalidated writers retain their own cleanup Promise, but must not
    // block a new lookup or recache after the user clears the library.
    pending.clear();
    for (const vid of [...staged.keys()]) discardStaged(vid);
    return enqueue(async () => {
      const ids = [...entries.keys()].filter(vid => !leases.get(vid));
      let removed = 0;
      let failure;
      for (let index = 0; index < ids.length; index += FILE_IO_CONCURRENCY) {
        const batch = ids.slice(index, index + FILE_IO_CONCURRENCY);
        // Wait for every delete in a batch before unlocking the cache queue;
        // otherwise a late delete could remove a newly cached replacement.
        const results = await Promise.allSettled(batch.map(vid => removeIfExists(videoPath(vid))));
        for (let offset = 0; offset < batch.length; offset++) {
          if (results[offset].status === 'fulfilled') {
            entries.delete(batch[offset]);
            removed++;
          } else if (!failure) failure = results[offset].reason;
        }
        if (failure) break;
      }
      await persist();
      if (failure) throw failure;
      return { removed, remaining: entries.size };
    });
  }

  return { get, has, adoptFile, storeBuffer, storeRange, info, setLimit, remove,
    cancelPending, discardStaged, clear };
}

module.exports = { MIB, CACHE_LIMITS, DEFAULT_LIMIT, createVideoCache };
