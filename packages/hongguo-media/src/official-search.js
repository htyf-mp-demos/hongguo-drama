// SPDX-License-Identifier: GPL-3.0-only
// Mobile equivalent of the 9.5 signedWebSearchRequest. The website handles its
// own SDK. The only result passed to the app is the public search response.
const { Buffer } = require('buffer');
const { parseSearchBody, classifyRequestError, HongguoSearchError, MAX_RESPONSE_BYTES } = require('./hongguo-search');
const { abortError } = require('./request-signal');
const SITE = 'https://hongguoduanju.com/';
const officialPage = url => url === SITE || url === SITE.slice(0, -1);

function searchScript(keyword, page, id) {
  if (!Number.isInteger(page) || page < 1 || page > 50 || !Number.isSafeInteger(id)) throw new Error('搜索参数无效');
  const data = Buffer.from(JSON.stringify(String(keyword)), 'utf8').toString('base64');
  return `(async function () {
    if (location.origin !== 'https://hongguoduanju.com' || location.pathname !== '/' || window.top !== window) return;
    const send = value => window.ReactNativeWebView.postMessage(JSON.stringify({id:${id}, ...value}));
    const max = ${MAX_RESPONSE_BYTES};
    try {
      const query = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('${data}'), c => c.charCodeAt(0))));
      const response = await fetch('/api/search/result?' + new URLSearchParams({aid:'8662',query,page:'${page}'}),
        {credentials:'same-origin',redirect:'error'});
      if (!response.ok) return send({status:response.status});
      if (Number(response.headers.get('content-length')) > max) return send({oversized:true});
      if (!response.body || !response.body.getReader) {
        const data = await response.arrayBuffer();
        return send(data.byteLength > max ? {oversized:true} : {status:response.status,body:new TextDecoder().decode(data)});
      }
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let body = '', size = 0;
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > max) { reader.cancel().catch(() => {}); return send({oversized:true}); }
        body += decoder.decode(chunk.value, {stream:true});
      }
      send({status:response.status,body:body + decoder.decode()});
    } catch (_) { send({failed:true}); }
  })(); true;`;
}

// One bridge per screen. Removing the WebView also stops page loading and I/O.
// The timeout includes mounting, navigation and receiving the response.
function createOfficialSearch(render) {
  let active, sequence = 0;
  const cancel = () => active?.finish(abortError());
  function request(keyword, page, { timeout, signal }) {
    cancel();
    if (signal?.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const script = searchScript(keyword, page, id);
      const abort = () => finish(abortError(signal));
      function finish(error, value) {
        if (active?.id !== id) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        active = null;
        render(null);
        if (error) reject(error);
        else resolve(value);
      }
      const timer = setTimeout(() => finish(new HongguoSearchError('官网搜索超时', 'timeout')), timeout);
      active = { id, finish };
      signal?.addEventListener('abort', abort, { once: true });
      const fail = () => finish(new HongguoSearchError('官网搜索暂不可用', 'upstream'));
      render({ id, script, fail, receive({ url, data }) {
        if (active?.id !== id || !officialPage(url) || typeof data !== 'string') return;
        if (data.length > MAX_RESPONSE_BYTES * 2 + 512) return fail();
        let result;
        try { result = JSON.parse(data); } catch (_) { return; }
        if (result?.id !== id) return;
        if (result.oversized || result.failed) return fail();
        if (result.status !== 200) return finish(classifyRequestError({ response: { status: result.status } }));
        try { finish(null, parseSearchBody(result.body)); } catch (error) { finish(error); }
      } });
    });
  }
  return { request, cancel };
}

module.exports = { SITE, officialPage, createOfficialSearch, searchScript };
