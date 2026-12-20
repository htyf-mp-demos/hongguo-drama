// Deterministic positions make pause, seek and episode changes follow media time.
function visibleDanmaku(items, seconds, width) {
  if (!(width > 0) || !Number.isFinite(seconds)) return [];
  const lanes = new Set();
  const output = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i], age = seconds - item.time;
    if (age < 0) continue;
    if (age > 8) break;
    const lane = i % 6;
    if (lanes.has(lane)) continue;
    lanes.add(lane);
    const text = Array.from(item.text).slice(0, 80).join('');
    const estimatedWidth = Math.min(80, Array.from(text).length) * 17;
    const x = item.mode === 'top' || item.mode === 'bottom'
      ? Math.max(8, (width - estimatedWidth) / 2)
      : width - (width + estimatedWidth) * age / 8;
    output.push({ key: `${i}-${item.time}`, text, color: item.color, lane,
      bottom: item.mode === 'bottom', x });
  }
  return output;
}
module.exports = { visibleDanmaku };
