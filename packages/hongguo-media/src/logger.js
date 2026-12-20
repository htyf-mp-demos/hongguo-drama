// Keep source diagnostics without exposing request bodies, content keys or URLs.
const entry = (level, scope, message) => {
  const safe = String(message).replace(/(?:device_id|iid|cdid)=\d+/g, '$1=[redacted]');
  if (level === 'error') console.error(`[${scope}] ${safe}`);
  else if (level === 'warn') console.warn(`[${scope}] ${safe}`);
};
module.exports = {
  info: (scope, message) => entry('info', scope, message),
  warn: (scope, message) => entry('warn', scope, message),
  error: (scope, message) => entry('error', scope, message),
};
