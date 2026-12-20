// One screen operation owns the right to update its state. Replacing a query
// also cancels the network request. Duplicate taps join the current operation.
function createRequestSlot() {
  let current;
  function cancel() {
    const previous = current;
    current = null;
    previous?.controller.abort();
  }
  function start(key) {
    if (current?.key === key) return null;
    cancel();
    const controller = new AbortController();
    current = { controller, key };
    return {
      signal: controller.signal,
      isCurrent: () => current?.controller === controller,
      finish() { if (current?.controller === controller) current = null; },
    };
  }
  return { start, cancel };
}

function requestMessage(error) {
  const status = Number(error?.status ?? error?.response?.status);
  const code = error?.code;
  if (status === 429 || code === 'HTTP_429') return '请求过于频繁，请稍后再试';
  if (status === 403 || code === 'HTTP_403' || code === 'BUSINESS_REJECTED') return '来源暂不提供此内容，请稍后再试';
  if (status >= 500) return '来源服务暂时不可用，请稍后重试';
  if (code === 'QUALITY_UNAVAILABLE') return '本集没有满足所选清晰度的片源，可切换为自动';
  if (['ECONNABORTED', 'ETIMEDOUT', 'APP_TIMEOUT'].includes(code) || error?.kind === 'timeout') return '连接超时，请检查网络后重试';
  if (['ECONNRESET', 'ERR_NETWORK', 'ENOTFOUND', 'APP_NETWORK'].includes(code) || error?.networkFailure) return '连接中断，请检查网络后重试';
  const text = String(error?.message || error || '');
  if (!/[\u4e00-\u9fff]/.test(text) || /https?:|cookie|authorization|token|signature|sessionid/i.test(text))
    return '请求未完成，请稍后重试';
  return text.slice(0, 100);
}
module.exports = { createRequestSlot, requestMessage };
