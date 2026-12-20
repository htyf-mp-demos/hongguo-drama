import { customSleepMinutes, sleepTimerExpired, sleepTimerLabel } from '../src/sleep-timer';

test('uses the deadline when callbacks are delayed in background', () => {
  const timer = { mode: 'deadline', deadline: 90000 };
  expect(sleepTimerExpired(timer, 89999)).toBe(false);
  expect(sleepTimerExpired(timer, 90000)).toBe(true);
  expect(sleepTimerExpired({ mode: 'expired' }, 0)).toBe(true);
  expect(sleepTimerExpired({ mode: 'episode' }, 999999)).toBe(false);
});

test('shows remaining time and validates custom duration', () => {
  expect(sleepTimerLabel({ mode: 'deadline', deadline: 61000 }, 0)).toBe('剩余 1分01秒');
  expect(sleepTimerLabel({ mode: 'episode' }, 0)).toBe('播完当前');
  expect(sleepTimerLabel({ mode: 'deadline', deadline: 1 }, 1)).toBe('时间已到');
  expect(customSleepMinutes('1', '30')).toBe(90);
  expect(customSleepMinutes('0', '0')).toBeNull();
  expect(customSleepMinutes('0', '60')).toBeNull();
  expect(customSleepMinutes('24', '0')).toBeNull();
  expect(customSleepMinutes('1x', '2')).toBeNull();
});
