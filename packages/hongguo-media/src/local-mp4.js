const { Buffer } = require('buffer');
const { crypto } = require('./runtime');
const { createMp4StreamingPlan } = require('./mp4');

// Fewer RNFS read/write bridge calls during whole-episode fallback, while
// keeping each base64 conversion bounded for phone memory.
const CHUNK = 1024 * 1024;

async function inspectFile(readAt, total) {
  if (!Number.isSafeInteger(total) || total < 8 || total > 1024 * 1024 * 1024) {
    throw new Error('MP4 文件大小超出支持范围');
  }
  const boxes = [];
  let metadata;
  for (let offset = 0; offset < total;) {
    if (boxes.length >= 128) throw new Error('MP4 box 数量超出限制');
    const header = await readAt(offset, Math.min(16, total - offset));
    if (header.length < 8) throw new Error('MP4 box 头部不完整');
    let size = header.readUInt32BE(0);
    const typ = header.toString('latin1', 4, 8);
    const minimum = size === 1 ? 16 : 8;
    if (size === 1) {
      if (header.length < 16) throw new Error('MP4 扩展头部不完整');
      size = Number(header.readBigUInt64BE(8));
    } else if (size === 0) size = total - offset;
    if (!Number.isSafeInteger(size) || size < minimum || offset + size > total) {
      throw new Error('MP4 box 大小无效');
    }
    boxes.push({ off: offset, size, typ });
    if (typ === 'moov') {
      if (metadata || size > 4 * 1024 * 1024) throw new Error('MP4 元数据不受支持');
      metadata = await readAt(offset, size);
      if (metadata.length !== size) throw new Error('MP4 元数据不完整');
    }
    offset += size;
  }
  if (!metadata) throw new Error('MP4 缺少 moov');
  return { boxes, metadata };
}

function decryptRange(buffer, remote, samples, key) {
  let lo = 0, hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid].offset + samples[mid].size <= remote) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < samples.length && samples[i].offset < remote + buffer.length; i++) {
    const sample = samples[i];
    const begin = Math.max(remote, sample.offset);
    const finish = Math.min(remote + buffer.length, sample.offset + sample.size);
    if (begin >= finish) continue;
    const within = begin - sample.offset;
    const iv = Buffer.alloc(16);
    sample.iv.copy(iv);
    iv.writeBigUInt64BE(BigInt(Math.floor(within / 16)), 8);
    const decipher = crypto.createDecipheriv('aes-128-ctr', key, iv);
    if (within % 16) decipher.update(Buffer.alloc(within % 16));
    const plaintext = decipher.update(buffer.subarray(begin - remote, finish - remote));
    decipher.final();
    plaintext.copy(buffer, begin - remote);
  }
}

// readAt(offset, length) and writeAt(offset, Buffer) keep memory bounded on a phone.
async function rewriteLocalMp4({ total, readAt, writeAt, contentKey, signal, onProgress }) {
  const { boxes, metadata } = await inspectFile(readAt, total);
  const plan = createMp4StreamingPlan(metadata, boxes, total);
  const key = Buffer.from(contentKey || '', 'hex');
  if (plan.samples.length && key.length !== 16) throw new Error('CENC 密钥无效');
  let written = 0;
  for (const segment of plan.segments) {
    if (signal?.aborted) throw new Error('已取消视频处理');
    if (segment.buffer) {
      await writeAt(segment.start, segment.buffer);
      written += segment.size;
      onProgress?.(written, plan.size);
      continue;
    }
    for (let position = 0; position < segment.size; position += CHUNK) {
      if (signal?.aborted) throw new Error('已取消视频处理');
      const length = Math.min(CHUNK, segment.size - position);
      const remote = segment.remote + position;
      const bytes = await readAt(remote, length);
      if (bytes.length !== length) throw new Error('视频文件读取不完整');
      if (plan.samples.length) decryptRange(bytes, remote, plan.samples, key);
      await writeAt(segment.start + position, bytes);
      written += length;
      onProgress?.(written, plan.size);
    }
  }
  return { size: plan.size, encryptedSamples: plan.samples.length };
}

module.exports = { inspectFile, rewriteLocalMp4, decryptRange };
