const { createMMKV } = require('react-native-mmkv');
const { NAMESPACE, createStore } = require('./model');

const mmkv = createMMKV({ id: NAMESPACE });
module.exports = { mmkv, store: createStore(mmkv) };
