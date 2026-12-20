require('react-native-url-polyfill/auto');
const { configureRuntime } = require('./src/runtime');
const { Buffer } = require('buffer');
const pako = require('pako');
const crypto = require('react-native-quick-crypto');
configureRuntime({ crypto, gzipSync: value => Buffer.from(pako.gzip(value)) });
module.exports = { ...require('./src/index'), ...require('./src/rn-cache'),
  ...require('./src/rn-file'), ...require('./src/rn-stream') };
