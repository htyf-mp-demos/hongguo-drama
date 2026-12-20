// SPDX-License-Identifier: GPL-3.0-only
// Portable equivalent of the abortable timer used by the desktop source.
const { abortError } = require('./request-signal');

function delay(ms, value, { signal } = {}) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(abortError(signal));
        let timer;
        const onAbort = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            reject(abortError(signal));
        };
        timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve(value);
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) onAbort();
    });
}

module.exports = { delay };
