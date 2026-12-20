let runtime;

function configureRuntime(next) {
  if (!next?.crypto || typeof next.gzipSync !== 'function') {
    throw new Error('Hongguo media runtime requires crypto and gzipSync');
  }
  runtime = next;
}

module.exports = {
  configureRuntime,
  get crypto() {
    if (!runtime) throw new Error('Load hongguo-media/node or hongguo-media/react-native first');
    return runtime.crypto;
  },
  gzipSync(value) {
    if (!runtime) throw new Error('Hongguo media runtime is not configured');
    return runtime.gzipSync(value);
  },
};
