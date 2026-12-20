// SPDX-License-Identifier: GPL-3.0-only
// Request-local cancellation: never abort a caller's or another consumer's signal.
function abortError(signal) {
    const timeout = signal?.reason?.name === 'TimeoutError';
    return Object.assign(new Error(timeout ? 'App 片源请求超时' : '已取消 App 片源请求'), {
        code: timeout ? 'ETIMEDOUT' : 'ERR_CANCELED',
    });
}

function throwIfAborted(signal) {
    if (signal?.aborted) throw abortError(signal);
}

function boundedSignal(parent, timeout) {
    const controller = new AbortController();
    const timeoutReason = () => Object.assign(new Error('App 片源请求超时'), { name: 'TimeoutError' });
    const abort = () => controller.abort(parent?.reason?.name === 'TimeoutError' ? timeoutReason() : undefined);
    let timer;
    if (parent?.aborted) abort();
    else {
        parent?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => controller.abort(timeoutReason()), timeout);
        timer.unref?.();
    }
    return { signal: controller.signal, cancel: abort, dispose() {
        clearTimeout(timer);
        parent?.removeEventListener('abort', abort);
    } };
}

// Fixed transport codes only; never retain axios config/cause, response or identity.
function networkFailure(code) {
    if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return 'DNS';
    if (['ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'ECONNABORTED'].includes(code)) return 'CONNECTION';
    if (['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED',
        'ERR_SSL_WRONG_VERSION_NUMBER', 'EPROTO'].includes(code)) return 'TLS';
    return undefined;
}

// Some host engines lack Promise.any. The deadline must also end the wait
// when a native transport has not acknowledged cancellation yet.
function firstAvailable(attempts, signal) {
  return new Promise((resolve, reject) => {
    const errors = [];
    const abort = () => reject(abortError(signal));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    for (const attempt of attempts) {
      attempt.then(value => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      }, error => {
        errors.push(error);
        if (errors.length === attempts.length) {
          signal.removeEventListener('abort', abort);
          reject(Object.assign(new Error('片源读取失败'), { errors }));
        }
      });
    }
  });
}

module.exports = { firstAvailable, abortError, throwIfAborted, boundedSignal, networkFailure };
