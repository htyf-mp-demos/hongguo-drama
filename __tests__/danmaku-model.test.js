const { visibleDanmaku } = require('../src/danmaku-model');

test('time, pause and seek select only the current video timeline', () => {
  const rows = [{ time: 1, text: '第一条', color: '#FFFFFF', mode: 'scroll' },
    { time: 12, text: '第二条', color: '#FF0000', mode: 'bottom' }];
  expect(visibleDanmaku(rows, 0, 300)).toEqual([]);
  const early = visibleDanmaku(rows, 2, 300);
  expect(early[0].text).toBe('第一条');
  expect(visibleDanmaku(rows, 3, 300)[0].x).toBeLessThan(early[0].x);
  expect(visibleDanmaku(rows, 13, 300).map(item => item.text)).toEqual(['第二条']);
  expect(visibleDanmaku(rows, 13, 300)[0].bottom).toBe(true);
  expect(visibleDanmaku(rows, 2, 300)).toEqual(early);
});
