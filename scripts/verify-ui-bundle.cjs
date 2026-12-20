const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('@babel/parser');

const root = path.resolve(__dirname, '..');
const app = require(path.join(root, 'app.json')).htyf;
const bundlePath = process.argv[2] || path.join(root, 'dist', 'dist',
  `${app.appid}_v${app.version.replaceAll('.', '_')}.bundle`);
const bundle = fs.readFileSync(bundlePath, 'utf8');
const imports = new Set();

for (const file of ['App.js', 'CacheManager.js', 'CachedEpisode.js', 'FeedVideo.js', 'PlayerSheet.js']) {
  const source = fs.readFileSync(path.join(root, 'src', file), 'utf8');
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  for (const statement of ast.program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== './ui') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ImportSpecifier') imports.add(specifier.imported.name);
    }
  }
}

const missing = [...imports].filter(name => !bundle.includes(`exports.${name}=`));
if (missing.length) {
  console.error(`${path.basename(bundlePath)} is missing UI exports: ${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log(`${path.basename(bundlePath)} contains all ${imports.size} imported UI exports`);
}
