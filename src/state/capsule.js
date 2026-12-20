function normalizeCapsule(value) {
  if (!value) return null;
  const x = Number(value.left ?? value.x);
  const y = Number(value.top ?? value.y);
  const width = Number(value.width ?? (Number(value.right) - x));
  const height = Number(value.height ?? (Number(value.bottom) - y));
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { left: x, top: y, right: x + width, bottom: y + height };
}

function overlapsCapsule(rect, capsule, gap = 8) {
  if (!rect || !capsule) return false;
  return rect.left < capsule.right + gap && rect.right > capsule.left - gap &&
    rect.top < capsule.bottom + gap && rect.bottom > capsule.top - gap;
}

function titleWidthForCapsule(rect, capsule, naturalWidth, gap = 8) {
  if (!overlapsCapsule(rect, capsule, gap)) return naturalWidth;
  return Math.max(0, Math.min(naturalWidth, capsule.left - gap - rect.left));
}

module.exports = { normalizeCapsule, overlapsCapsule, titleWidthForCapsule };
