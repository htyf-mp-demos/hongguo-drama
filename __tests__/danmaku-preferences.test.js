const { createDanmakuPreferences, IDENTITY_KEY } = require('../src/state/danmaku');

test('anonymous identity and enabled preference survive a new store instance', () => {
  const values = new Map();
  const storage = { getString: key => values.get(key), set: (key, value) => values.set(key, value) };
  let next = 0;
  const create = () => createDanmakuPreferences(storage, () => `100000000000000000${++next}`);
  const first = create();
  expect(first.enabled()).toBe(false);
  const identity = first.identity();
  first.setEnabled(true);
  expect(create().identity()).toEqual(identity);
  expect(create().enabled()).toBe(true);
  expect(next).toBe(2);
});

test('corrupt identity is kept and fails explicitly', () => {
  const storage = { getString: () => '{broken', set: jest.fn() };
  expect(() => createDanmakuPreferences(storage, jest.fn()).identity()).toThrow();
  expect(storage.set).not.toHaveBeenCalledWith(IDENTITY_KEY, expect.anything());
});
