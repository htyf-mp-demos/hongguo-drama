const { Buffer } = require('buffer');
const { createMp4StreamingPlan } = require('./mp4');
const { inspectFile, decryptRange } = require('./local-mp4');

// AVPlayer requests an explicit 0..EOF range during startup and rejects
// a shorter 206. Keep the response bounded and let larger files fall back.
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const REMOTE_CHUNK_BYTES = 2 * 1024 * 1024;
const REMOTE_READ_CONCURRENCY = 2;

/** Parse one player byte range and bound the memory used by one HTTP response. */
function parsePlayerRange(value, total, limit = MAX_RESPONSE_BYTES) {
  if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(limit) || limit < 1) return null;
  if (typeof value !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : total - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= total) return null;
  return { start, end: Math.min(end, total - 1, start + limit - 1) };
}

/** Read only the MP4 box metadata and build the same relocated moov plan as the source player. */
async function prepareRangePlan(total, readAt, contentKey) {
  const { boxes, metadata } = await inspectFile(readAt, total);
  const plan = createMp4StreamingPlan(metadata, boxes, total);
  const key = Buffer.isBuffer(contentKey) ? contentKey : Buffer.from(contentKey || '', 'hex');
  if (plan.samples.length && key.length !== 16) throw new Error('CENC 密钥无效');
  return { ...plan, key };
}

function assertRange(plan, start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= plan.size ||
      end - start + 1 > MAX_RESPONSE_BYTES) throw new Error('视频 Range 超出支持范围');
}

/** Nitro needs an exact ArrayBuffer; full owned buffers need no second copy. */
function exactArrayBuffer(bytes) {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function fillPlannedRange(plan, start, end, readAt, signal, output, origin) {
  let written = 0;
  const remoteTasks = [];
  for (const segment of plan.segments) {
    signal?.throwIfAborted?.();
    const from = Math.max(start, segment.start);
    const to = Math.min(end, segment.start + segment.size - 1);
    if (from > to) continue;
    if (segment.buffer) {
      segment.buffer.copy(output, from - origin, from - segment.start, to - segment.start + 1);
      written += to - from + 1;
      continue;
    }
    for (let position = from; position <= to;) {
      const length = Math.min(REMOTE_CHUNK_BYTES, to - position + 1);
      const remote = segment.remote + position - segment.start;
      remoteTasks.push({ position, remote, length });
      position += length;
    }
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  let next = 0;
  let firstError = null;
  const worker = async () => {
    while (next < remoteTasks.length && !controller.signal.aborted) {
      const task = remoteTasks[next++];
      try {
        const bytes = Buffer.from(await readAt(task.remote, task.length, controller.signal));
        if (controller.signal.aborted) return;
        if (bytes.length !== task.length) throw new Error('视频 Range 读取不完整');
        if (plan.samples.length) decryptRange(bytes, task.remote, plan.samples, plan.key);
        bytes.copy(output, task.position - origin);
        written += task.length;
      } catch (error) {
        if (!firstError) firstError = error;
        controller.abort();
        return;
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(REMOTE_READ_CONCURRENCY, remoteTasks.length) }, worker));
    if (firstError) throw firstError;
    if (signal?.aborted) throw signal.reason || new Error('视频读取已取消');
  } finally { signal?.removeEventListener('abort', cancel); }
  if (written !== end - start + 1) throw new Error('视频 Range 映射不完整');
}

/** Produce one bounded cleartext range without downloading the whole episode. */
async function readPlannedRange(plan, start, end, readAt, signal) {
  assertRange(plan, start, end);
  const output = Buffer.alloc(end - start + 1);
  await fillPlannedRange(plan, start, end, readAt, signal, output, start);
  return output;
}

/** Reuse a warmed cleartext prefix while still reading all uncached bytes on demand. */
async function readPlannedRangeWithPrefix(plan, start, end, readAt, signal, prefix) {
  assertRange(plan, start, end);
  if (!prefix || start >= prefix.length) return readPlannedRange(plan, start, end, readAt, signal);
  if (signal?.aborted) throw signal.reason || new Error('视频读取已取消');
  // The nearest short episode may already be held as one owned cleartext
  // buffer. Nitro accepts its exact ArrayBuffer, so an EOF request needs no
  // second multi-megabyte allocation or JS copy.
  if (start === 0 && end === plan.size - 1 && prefix.length === plan.size) return prefix;
  const cachedEnd = Math.min(end, prefix.length - 1);
  const output = Buffer.alloc(end - start + 1);
  prefix.copy(output, 0, start, cachedEnd + 1);
  if (cachedEnd < end) await fillPlannedRange(plan, cachedEnd + 1, end, readAt, signal, output, start);
  return output;
}

module.exports = { MAX_RESPONSE_BYTES, parsePlayerRange, prepareRangePlan, readPlannedRange,
  readPlannedRangeWithPrefix, exactArrayBuffer };
