// Keep the source's quality order. Only alternate CDN addresses for the same
// codec and resolution may overlap, and only while opening an episode.
const { boundedSignal, throwIfAborted, firstAvailable } = require('./request-signal');
const { delay } = require('./request-delay');

function sameQuality(a, b) {
  return a.codec && a.codec === b.codec && a.quality && a.quality === b.quality &&
    a.width === b.width && a.height === b.height && a.contentKey === b.contentKey;
}

function preferVariant(source, variant) {
  if (!variant || !source.variants || source.variants[0] === variant) return source;
  return { ...source, ...variant, variants: [variant, ...source.variants.filter(item => item !== variant)] };
}

async function selectStream(source, open, { signal, foreground = false, stagger = 350 } = {}) {
  const variants = source.variants || [source];
  const end = Date.now() + 14000;
  let last, oversized;
  for (let i = 0; i < variants.length && Date.now() < end;) {
    throwIfAborted(signal);
    const group = [variants[i++]];
    if (foreground && i < variants.length && sameQuality(group[0], variants[i])) group.push(variants[i++]);
    const limit = boundedSignal(signal, Math.min(end - Date.now(), 6000));
    const scope = limit.signal;
    const stop = new AbortController();
    const cancel = () => stop.abort();
    scope.addEventListener('abort', cancel, { once: true });
    try {
      const attempts = group.map(async (variant, index) => {
        if (index) await delay(stagger, null, { signal: stop.signal });
        throwIfAborted(stop.signal);
        const result = await open(variant, stop.signal);
        throwIfAborted(stop.signal);
        return { ...result, playbackSource: preferVariant(source, variant) };
      });
      // Any returned readAt accepts a separate, per-range signal. It does not
      // retain the short-lived signal used for opening the index.
      const result = await firstAvailable(attempts, scope);
      throwIfAborted(signal);
      return result;
    } catch (error) {
      throwIfAborted(signal);
      for (const cause of error.errors || [error]) {
        if (cause?.preloadVariant && !oversized) oversized = cause;
        last = cause;
      }
    } finally {
      scope.removeEventListener('abort', cancel);
      stop.abort();
      limit.dispose();
    }
  }
  const failure = oversized || last || new Error('没有可用的视频片源');
  failure.playbackSource = preferVariant(source, oversized?.preloadVariant);
  throw failure;
}
module.exports = { selectStream };
