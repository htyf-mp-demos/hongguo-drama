const test = require('node:test');
const assert = require('node:assert/strict');
const { selectStream } = require('../src/stream-candidates');
const main = { url: 'first', width: 720, height: 1280, codec: 'h264', quality: '720p' };
const alternate = { ...main, url: 'second' };
const lower = { ...main, url: 'third', width: 540, height: 960, quality: '540p' };
const source = { ...main, vid: '123', variants: [main, alternate, lower] };

test('stalled index loses to the same-quality CDN, without changing original source order', async () => {
  let first;
  const calls = [];
  const result = await selectStream(source, async (v, signal) => {
    calls.push(v.url);
    if (v === main) {
      first = signal;
      return new Promise(() => {});
    }
    return { size: 100 };
  }, { foreground: true, stagger: 1 });
  assert.equal(first.aborted, true);
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(result.playbackSource.url, 'second');
  assert.equal(result.playbackSource.vid, '123');
  assert.equal(result.playbackSource.variants[0], alternate);
  assert.equal(source.variants[0], main);
});

test('different qualities and background preloads must never overlap probes', async () => {
  for (const foreground of [false, true]) {
    const variants = foreground ? [main, lower] : [main, alternate];
    let active = 0;
    const result = await selectStream({ ...main, variants }, async v => {
      assert.equal(++active, 1);
      await new Promise(resolve => setTimeout(resolve, 12));
      active--;
      if (v === main) throw Error('network');
      return { size: 30 };
    }, { foreground, stagger: 1 });
    assert.equal(result.playbackSource.url, variants[1].url);
  }
});

test('cancel ends a stalled native call and suppresses later candidates', async () => {
  const controller = new AbortController();
  let count = 0;
  const pending = selectStream(source, () => { count++; return new Promise(() => {}); },
    { signal: controller.signal, foreground: true });
  controller.abort();
  await assert.rejects(pending, { code: 'ERR_CANCELED' });
  assert.equal(count, 1);
});

test('failed range probes preserve the source for a single file fallback', async () => {
  await assert.rejects(selectStream(source, async v => {
    if (v === alternate) throw Object.assign(Error('large'), { preloadVariant: v });
    throw Error('range');
  }), error => error.message === 'large' && error.playbackSource.url === 'second');
});
