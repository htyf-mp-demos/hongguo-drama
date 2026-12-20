const { createRequestSlot, requestMessage } = require('../src/request-state');

test('double taps join, replacement cancels and old completion cannot release a newer request', () => {
  const slot = createRequestSlot();
  const first = slot.start('app-1');
  expect(slot.start('app-1')).toBeNull();
  expect(first.signal.aborted).toBe(false);
  const next = slot.start('web-1');
  first.finish();
  expect(first.signal.aborted).toBe(true);
  expect(next.isCurrent()).toBe(true);
  slot.cancel();
  expect(next.signal.aborted).toBe(true);
  expect(next.isCurrent()).toBe(false);
  const retry = slot.start('web-1');
  retry.finish();
  expect(retry.signal.aborted).toBe(false);
  expect(slot.start('web-1')).toBeTruthy();
});

test.each([
  [{ response: { status: 429 } }, '频繁'],
  [{ code: 'BUSINESS_REJECTED' }, '暂不提供'],
  [{ code: 'ECONNRESET' }, '连接中断'],
  [{ code: 'QUALITY_UNAVAILABLE' }, '清晰度'],
  [{ message: '连接失败 https://invalid.example/' }, '请求未完成'],
  [{ message: '异常 Authorization: example' }, '请求未完成'],
])('request feedback classifies and sanitizes %j', (failure, expected) => {
  const message = requestMessage(failure);
  expect(message).toContain(expected);
  expect(message).not.toMatch(/example/);
});

test('resume follows the saved video when the source reorders a series', () => {
  const { resumeEpisodeIndex } = require('../src/state/navigation');
  const episodes = [{ vid: '22' }, { vid: '11' }];
  expect(resumeEpisodeIndex(episodes, { vid: '11', episode_index: 1 })).toBe(1);
  expect(resumeEpisodeIndex(episodes, { episode_index: 9 })).toBe(1);
  expect(resumeEpisodeIndex(episodes, { episode_index: 0.5 })).toBe(0);
  expect(resumeEpisodeIndex([], null)).toBe(0);
});
