const { createSearchHistory, filterSearchHistory, LIMIT } = require('../src/state/search-history');

function makeStorage() {
  const data = new Map();
  return { getString: key => data.get(key), set: (key, value) => data.set(key, value) };
}

test('persists recent submitted terms, normalizes whitespace and moves duplicates to the front', () => {
  const storage = makeStorage();
  const history = createSearchHistory(storage);
  history.add('  Hello   World  ');
  history.add('短剧');
  expect(history.add('hello world')).toEqual(['hello world', '短剧']);
  expect(createSearchHistory(storage).read()).toEqual(['hello world', '短剧']);
  expect(history.add('   ')).toEqual(['hello world', '短剧']);
  expect(filterSearchHistory(history.read(), ' WORLD ')).toEqual(['hello world']);
  expect(history.remove('HELLO WORLD')).toEqual(['短剧']);
  expect(history.clear()).toEqual([]);
  expect(createSearchHistory(storage).read()).toEqual([]);
});

test('caps history and recovers from malformed stored values', () => {
  const storage = makeStorage();
  const history = createSearchHistory(storage);
  for (let n = 0; n < LIMIT + 5; n++) history.add(`剧${n}`);
  expect(history.read()).toHaveLength(LIMIT);
  expect(history.read()[0]).toBe('剧34');
  expect(history.read()).not.toContain('剧0');
  storage.set('search-history-v1', '{bad');
  expect(history.read()).toEqual([]);
  storage.set('search-history-v1', JSON.stringify(['  剧  ', null, '剧', 1]));
  expect(history.read()).toEqual(['剧']);
});

test('storage failures are surfaced to the page', () => {
  const history = createSearchHistory({ getString: () => undefined, set: () => { throw new Error('disk'); } });
  expect(() => history.add('短剧')).toThrow('disk');
  expect(() => history.clear()).toThrow('disk');
});
