const KEY = 'search-history-v1';
const LIMIT = 30;
const normalize = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const identity = value => normalize(value).toLocaleLowerCase();

function createSearchHistory(storage) {
  function read() {
    try {
      const value = JSON.parse(storage.getString(KEY) || '[]');
      if (!Array.isArray(value)) return [];
      const seen = new Set();
      return value.map(normalize).filter(word => {
        const key = identity(word);
        if (!key || seen.has(key)) return false;
        seen.add(key); return true;
      }).slice(0, LIMIT);
    } catch (_) { return []; }
  }
  function write(words) { storage.set(KEY, JSON.stringify(words)); return words; }
  return {
    read,
    add(word) {
      const clean = normalize(word);
      if (!clean) return read();
      return write([clean, ...read().filter(item => identity(item) !== identity(clean))].slice(0, LIMIT));
    },
    remove(word) { return write(read().filter(item => identity(item) !== identity(word))); },
    clear() { return write([]); },
  };
}
function filterSearchHistory(words, query) {
  const clean = identity(query);
  return clean ? words.filter(word => identity(word).includes(clean)) : words;
}
module.exports = { createSearchHistory, filterSearchHistory, LIMIT };
