// Deadlines use wall-clock time, so background suspension cannot extend a timer.
export function sleepTimerExpired(timer, now = Date.now()) {
  return timer.mode === 'expired' || (timer.mode === 'deadline' && now >= timer.deadline);
}

export function sleepTimerLabel(timer, now = Date.now()) {
  if (sleepTimerExpired(timer, now)) return '时间已到';
  if (timer.mode === 'episode') return '播完当前';
  if (timer.mode !== 'deadline') return '不开启';
  const seconds = Math.max(0, Math.ceil((timer.deadline - now) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return `剩余 ${hours ? `${hours}小时` : ''}${minutes}分${String(seconds % 60).padStart(2, '0')}秒`;
}

export function customSleepMinutes(hours, minutes) {
  if (!/^\d{1,2}$/.test(hours) || !/^\d{1,2}$/.test(minutes)) return null;
  const h = Number(hours), m = Number(minutes);
  const total = h * 60 + m;
  return h <= 23 && m <= 59 && total > 0 ? total : null;
}
