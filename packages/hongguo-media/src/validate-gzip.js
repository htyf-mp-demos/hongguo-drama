// Validate the signed gzip body without retaining unbounded decompressed data.
const pako = require('pako');

function validateBoundedGzip(body, maxOutputLength) {
  let length = 0;
  const inflate = new pako.Inflate({ chunkSize: 16384 });
  inflate.onData = chunk => {
    length += chunk.length;
    if (length > maxOutputLength) throw new RangeError('gzip output exceeds limit');
  };
  if (!inflate.push(body, true) || inflate.err || !inflate.ended) throw new Error('invalid gzip data');
}
module.exports = { validateBoundedGzip };
