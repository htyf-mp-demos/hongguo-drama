const { configureRuntime } = require('./src/runtime');
configureRuntime({ crypto: require('node:crypto'), gzipSync: require('node:zlib').gzipSync });
module.exports = require('./src/index');
