const fs = require('fs');
const vm = require('vm');
const parser = require('@babel/parser');

// Execute the real Home AppState listener, including the forward transition.
test('home resumes after entering background without an exception', () => {
  const source = fs.readFileSync(require('path').join(__dirname, '../src/App.js'), 'utf8');
  const ast = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const home = ast.program.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'Home');
  let listener;
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee?.object?.name === 'AppState' && node.callee?.property?.name === 'addEventListener') listener = node.arguments[1];
    for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value);
  };
  visit(home);
  expect(listener).toBeDefined();
  const focus = jest.fn(), setActive = jest.fn(), setEpoch = jest.fn();
  const callback = vm.runInNewContext(`(${source.slice(listener.start, listener.end)})`, {
    feedPreloader: { current: { setFocus: focus } }, setAppActive: setActive, setAppStateEpoch: setEpoch,
  });
  callback('background');
  expect(() => callback('active')).not.toThrow();
  expect(setActive.mock.calls.map(call => call[0])).toEqual([false, true]);
  expect(focus).toHaveBeenCalledTimes(1);
});

test('theater checks its timer on foreground and pauses in background', () => {
  const source = fs.readFileSync(require('path').join(__dirname, '../src/App.js'), 'utf8');
  const ast = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const theater = ast.program.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'Theater');
  let listener;
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee?.object?.name === 'AppState' && node.callee?.property?.name === 'addEventListener') listener = node.arguments[1];
    for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value);
  };
  visit(theater);
  expect(listener).toBeDefined();
  const check = jest.fn(), pause = jest.fn(), focus = jest.fn(), setActive = jest.fn();
  const callback = vm.runInNewContext(`(${source.slice(listener.start, listener.end)})`, {
    episodePreloader: { current: { setFocus: focus } }, checkSleepTimer: check,
    setAppActive: setActive, setAppStateEpoch: jest.fn(), setPaused: pause,
  });
  callback('background');
  callback('active');
  expect(check).toHaveBeenCalledTimes(1);
  expect(pause).toHaveBeenCalledWith(true);
  expect(setActive.mock.calls.map(call => call[0])).toEqual([false, true]);
});
