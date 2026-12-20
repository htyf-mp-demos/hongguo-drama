const { sourceRejected } = require('./playback-source-fallback');

/** Choose only the nearest two rows per side, favoring swipe direction. */
function nearbyItems(items, index, direction = 1) {
  if (!Array.isArray(items) || !Number.isInteger(index)) return [];
  const result = [];
  for (const distance of [1, 2]) {
    for (const offset of direction < 0 ? [-distance, distance] : [distance, -distance]) {
      const row = index + offset;
      if (row >= 0 && row < items.length) result.push({ item: items[row], index: row });
    }
  }
  return result;
}

/** The drag-end fallback must be cancelled when a second swipe begins. */
function createPageSettleScheduler(delay = 180) {
  let timer = null;
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  return {
    cancel,
    schedule(offset, settle) {
      cancel();
      timer = setTimeout(() => { timer = null; settle(offset); }, delay);
    },
    finish(offset, settle) {
      cancel();
      settle(offset);
    },
    dispose: cancel,
  };
}

/** Ignore brief player buffer events so nearby work is not repeatedly restarted. */
function createPlaybackPreloadGate(onChange, bufferDelay = 600) {
  let frameReady = false;
  let ready = false;
  let timer = null;
  let disposed = false;
  const clear = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  const publish = value => {
    if (disposed || ready === value) return;
    ready = value;
    onChange(value);
  };
  return {
    reset() {
      clear();
      frameReady = false;
      publish(false);
    },
    frameReady() {
      clear();
      frameReady = true;
      publish(true);
    },
    buffer(waiting) {
      if (!frameReady || disposed) return;
      if (!waiting) { clear(); publish(true); return; }
      if (timer === null) timer = setTimeout(() => { timer = null; publish(false); }, bufferDelay);
    },
    dispose() { clear(); disposed = true; },
  };
}

function createNearbyPreloader({ keyOf, warm, release, delay = 350 }) {
  let focus = { items: [], index: -1, enabled: false, ready: false, direction: 1 };
  let scrolling = false;
  let disposed = false;
  let generation = 0;
  let timer = null;
  let controller = null;
  let runningGeneration = null;
  let preferredKey = null;
  let blockedKey = null;
  // A cancelled native request can take time to settle. Bound that overlap so
  // repeated swipes cannot accumulate background downloads without a limit.
  const inFlight = new Set();
  const maxInFlight = 2;
  const retained = new Map();

  const clearTimer = () => { if (timer) clearTimeout(timer); timer = null; };
  const candidatesFor = value => {
    const rows = nearbyItems(value.items, value.index, value.direction)
      .map(row => ({ ...row, key: keyOf(row.item) }))
      .filter(row => row.key != null);
    const preferredIndex = rows.findIndex(row => row.key === preferredKey);
    if (preferredIndex > 0) rows.unshift(rows.splice(preferredIndex, 1)[0]);
    return rows;
  };
  const candidates = () => candidatesFor(focus);
  const focusedKey = value => value.enabled && value.items?.[value.index] !== undefined
    ? keyOf(value.items[value.index]) : null;
  const blocked = () => blockedKey !== null && blockedKey === focusedKey(focus);
  const clearFailureMarkers = () => { for (const [key, value] of retained) if (value === null) retained.delete(key); };
  const sameFocus = (previous, next) => {
    if (previous.index !== next.index || previous.enabled !== next.enabled ||
        previous.ready !== next.ready || previous.direction !== next.direction) return false;
    const before = candidatesFor(previous);
    const after = candidatesFor(next);
    return before.length === after.length && before.every((row, index) => row.key === after[index].key);
  };

  async function pump() {
    if (runningGeneration === generation || disposed || scrolling || !focus.enabled || !focus.ready || blocked()) return;
    if (inFlight.size >= maxInFlight) return;
    const ticket = generation;
    runningGeneration = ticket;
    inFlight.add(ticket);
    try {
      for (const [priority, row] of candidates().entries()) {
        if (ticket !== generation || disposed || scrolling) break;
        if (retained.has(row.key)) continue;
        const request = new AbortController();
        controller = request;
        let value, failure;
        try { value = await warm(row.item, { signal: request.signal, index: row.index, priority }); }
        catch (error) { failure = error; /* A failed neighbor must never interrupt the current video. */ }
        finally { if (controller === request) controller = null; }
        if (ticket !== generation || disposed || request.signal.aborted) {
          // The destination may have become the currently playing item while
          // its cache write was finishing. Keep that source for the handoff.
          const currentItem = Array.isArray(focus.items) ? focus.items[focus.index] : undefined;
          if (value != null && (currentItem === undefined || keyOf(currentItem) !== row.key)) release?.(value);
          break;
        }
        // Retain a failed result as a marker until focus changes, avoiding a retry storm.
        retained.set(row.key, value ?? null);
        if (sourceRejected(failure)) {
          blockedKey = focusedKey(focus);
          break;
        }
      }
    } finally {
      inFlight.delete(ticket);
      // A cancelled request may take time to settle. Its successor is already
      // scheduled; when overlap was full, start the latest focus as soon as a
      // slot opens instead of retrying a stale page.
      if (runningGeneration === ticket) runningGeneration = null;
      if (ticket !== generation && timer === null && !disposed && !scrolling &&
          focus.enabled && focus.ready) pump();
    }
  }

  function schedule() {
    clearTimer();
    if (!disposed && !scrolling && focus.enabled && focus.ready && !blocked()) timer = setTimeout(() => { timer = null; pump(); }, delay);
  }

  function reschedule(recheckNearest = false) {
    generation++;
    clearTimer();
    controller?.abort();
    const keep = new Set(focus.enabled ? candidates().map(row => row.key) : []);
    const currentItem = Array.isArray(focus.items) ? focus.items[focus.index] : undefined;
    const currentKey = focus.enabled && currentItem !== undefined ? keyOf(currentItem) : null;
    for (const [key, value] of retained) {
      if (!keep.has(key)) {
        retained.delete(key);
        // Playback takes the newly focused source from the media warm cache.
        if (key !== currentKey && value != null) release?.(value);
      }
    }
    // A neighbor previously warmed only as a small prefix may become the
    // nearest target after a direction change. Revisit it with full priority;
    // the media layer keeps and extends its existing source plan.
    const nearest = candidates()[0];
    if (nearest && (recheckNearest || retained.get(nearest.key)?.fullAttempted === false)) {
      retained.delete(nearest.key);
    }
    schedule();
  }

  return {
    setFocus(items, index, options = {}) {
      const next = { items, index, ...options };
      const nextKey = focusedKey(next);
      if (nextKey !== null && blockedKey !== null && nextKey !== blockedKey) { blockedKey = null; clearFailureMarkers(); }
      const recheckNearest = next.index !== focus.index || next.direction !== focus.direction;
      if (next.index !== focus.index || !next.enabled) preferredKey = null;
      if (sameFocus(focus, next)) { focus = next; return; }
      focus = next;
      reschedule(recheckNearest);
    },
    prioritizeKey(key) {
      if (disposed || scrolling || !focus.enabled || !focus.ready ||
          candidates()[0]?.key === key || !candidates().some(row => row.key === key)) return false;
      preferredKey = key;
      reschedule(true);
      return true;
    },
    refreshKey(key, minRemainingMs = null) {
      if (disposed || blocked() || !retained.has(key)) return false;
      // A retained marker may outlive the media module's short warm TTL.
      // Near the episode end, avoid restarting a still-valid neighbor. A
      // paused episode may need this check again after the source expires.
      const value = retained.get(key);
      if (minRemainingMs != null && value?.expiresAt > Date.now() + minRemainingMs) return false;
      retained.delete(key);
      reschedule();
      return true;
    },
    setScrolling(value) {
      if (scrolling === Boolean(value)) return;
      scrolling = Boolean(value);
      if (scrolling) preferredKey = null;
      reschedule();
    },
    resetRejection() {
      if (blockedKey === null) return;
      blockedKey = null;
      clearFailureMarkers();
      reschedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      clearTimer();
      controller?.abort();
      for (const value of retained.values()) if (value != null) release?.(value);
      retained.clear();
    },
  };
}

module.exports = { nearbyItems, createNearbyPreloader, createPageSettleScheduler,
  createPlaybackPreloadGate };
