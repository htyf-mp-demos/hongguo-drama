const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('@babel/parser');

function statements(file) {
  return parse(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'),
    { sourceType: 'module', plugins: ['jsx'] }).program.body;
}

test('all named UI imports exist so loading screens can render at runtime', () => {
  const names = new Set();
  for (const item of statements('ui.js')) {
    if (item.type !== 'ExportNamedDeclaration') continue;
    const declaration = item.declaration;
    if (declaration?.id?.name) names.add(declaration.id.name);
    for (const variable of declaration?.declarations || []) names.add(variable.id.name);
    for (const specifier of item.specifiers || []) names.add(specifier.exported.name);
  }
  for (const file of ['App.js', 'CacheManager.js', 'CachedEpisode.js', 'FeedVideo.js', 'PlayerSheet.js']) {
    for (const item of statements(file)) {
      if (item.type !== 'ImportDeclaration' || item.source.value !== './ui') continue;
      for (const specifier of item.specifiers) {
        if (specifier.type === 'ImportSpecifier') expect([...names]).toContain(specifier.imported.name);
      }
    }
  }
});

test('lazy gesture components used by the player are exported by the installed package', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.js'), 'utf8');
  const imported = [...app.matchAll(/const\s*\{([^}]+)\}\s*=\s*require\('react-native-gesture-handler'\)/g)]
    .flatMap(([, names]) => names.split(',').map(name => name.trim().split(':')[0].trim()));
  const packageEntry = fs.readFileSync(require.resolve('react-native-gesture-handler/src/index.ts'), 'utf8');
  const exports = parse(packageEntry, { sourceType: 'module', plugins: ['typescript'] }).program.body
    .filter(item => item.type === 'ExportNamedDeclaration')
    .flatMap(item => item.specifiers.map(specifier => specifier.exported.name));
  expect(imported.length).toBeGreaterThan(0);
  for (const name of imported) expect(exports).toContain(name);
});
