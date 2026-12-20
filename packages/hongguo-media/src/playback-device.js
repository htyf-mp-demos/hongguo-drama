const { Buffer } = require('buffer');
const { abortError, throwIfAborted, boundedSignal, networkFailure } = require('./request-signal');
// SPDX-License-Identifier: GPL-3.0-only
// Registration follows jackotom/hongguo-drama v5.5; shared identities remain
// for catalog/search and playback, with bounded reset on upstream rejection.
// src/native/playback-device.js (GPL-3.0-only). That source credits
// tsukiyo-zero/hongguoTV for ttEncrypt and registration fields.
const { crypto } = require('./runtime');
const { gzipSync } = require('./runtime');

const REGISTER_URL = 'https://log5-applog-lf.fqnovel.com/service/2/device_register/?tt_data=a&cronet_version=8d40f833_2026-03-03&ttnet_version=4.2.243.31-douyin&use_store_region_cookie=1';
const KDF_SALT = Buffer.from('4dd4c2e6b83162090e52b3c7a6733ba41cb2462b829ab58a196b39db57177524f49baf7f08e8d68d26a72e37c1a95a2f1f05a51892aef2949732b62a38aadd58', 'hex');

let registrationRetryAfter = 0;
let lastRegistrationFailure;
let lastNetworkFailure;

function responseId(response, name) {
    const preferred = response?.[`${name}_str`];
    const value = preferred === undefined || preferred === null || preferred === '' ? response?.[name] : preferred;
    if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : '';
    return typeof value === 'string' && /^\d{1,30}$/.test(value) && /[1-9]/.test(value) ? value : '';
}

function createRegistrationRequest() {
    const now = Date.now();
    const cdid = crypto.randomUUID();
    const header = {
        display_name: '红果免费短剧', update_version_code: 73932, manifest_version_code: 73932,
        app_version_minor: '7.3.9.32', aid: 8662, channel: 'update_64', package: 'com.phoenix.read',
        app_version: '7.3.9.32', version_code: 73932, sdk_version: '3.7.0-rc.34-fanqie-xiaoshuo',
        sdk_target_version: 29, git_hash: '3a88f4e', os: 'Android', os_version: '16', os_api: 36,
        device_model: '25053RT47C', device_brand: 'Redmi', device_manufacturer: 'Redmi',
        cpu_abi: 'arm64-v8a', release_build: 'b5e187f', density_dpi: 520, display_density: 'mdpi',
        resolution: '1280x2772', language: 'zh', timezone: 8, access: 'wifi', not_request_sender: 0,
        carrier: 'CHINA MOBILE', mcc_mnc: '46000', rom: 'eng.root.20231116.160340',
        rom_version: 'W528JS release-keys', cdid,
        sig_hash: '56a962410c494bbaf0b58dba20cae56f', openudid: crypto.randomBytes(8).toString('hex'),
        clientudid: crypto.randomUUID(), ipv6_list: [], region: 'CN', tz_name: 'Asia/Shanghai',
        tz_offset: 28800, sim_region: 'cn', sim_serial_number: [], oaid_may_support: false,
        req_id: crypto.randomUUID(), device_platform: 'android',
        custom: { account_region_src: 'fallback', account_region: 'cn', host_bit: 64, dragon_device_type: 'phone' }, pre_installed_channel: '',
        apk_first_install_time: now, is_system_app: 0, sdk_flavor: 'china', guest_mode: 0,
    };
    const compressed = gzipSync(Buffer.from(JSON.stringify({ magic_tag: 'ss_app_log', header, _gen_time: now })));
    const random = crypto.randomBytes(32);
    const derived = crypto.createHash('sha512').update(Buffer.concat([
        crypto.createHash('sha512').update(random).digest(), KDF_SALT,
    ])).digest();
    const cipher = crypto.createCipheriv('aes-128-cbc', derived.subarray(0, 16), derived.subarray(16, 32));
    const plaintext = Buffer.concat([crypto.createHash('sha512').update(compressed).digest(), compressed]);
    const data = Buffer.concat([Buffer.from('746305100000', 'hex'), random, cipher.update(plaintext), cipher.final()]);
    const options = {
        method: 'POST',
        headers: {
            'User-Agent': 'com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)',
            Accept: 'application/json', 'Content-Type': 'application/octet-stream;tt-data=a',
            'log-encode-type': 'gzip', 'x-ss-dp': '8662', 'x-ss-req-ticket': String(now),
            'x-vc-bdturing-sdk-version': '4.0.3.cn', lc: '101', 'sdk-version': '2',
            'passport-sdk-version': '5051452', 'x-neptune': '-8|50:51:59:30:40:47:49:39',
            'x-ss-stub': crypto.createHash('md5').update(data).digest('hex').toUpperCase(),
        },
        data,
    };
    return { options, cdid };
}

async function registerPlaybackDevice(requestJson, signal) {
    throwIfAborted(signal);
    if (Date.now() < registrationRetryAfter) throw Object.assign(new Error('匿名播放设备注册暂时冷却，请稍后重试'), {
        code: 'DEVICE_REGISTRATION_FAILED', registrationFailure: lastRegistrationFailure,
        ...(lastNetworkFailure ? { networkFailure: lastNetworkFailure } : {}),
    });
    const request = boundedSignal(signal, 8000);
    try {
        throwIfAborted(request.signal);
        const { options, cdid } = createRegistrationRequest();
        const response = await requestJson(REGISTER_URL, options, Date.now() + 8000, request.signal);
        throwIfAborted(request.signal);
        if (Number(response?.code ?? response?.Code ?? 0) !== 0) {
            throw Object.assign(new Error('Registration rejected'), { code: 'BUSINESS_REJECTED' });
        }
        const device_id = responseId(response, 'device_id');
        const iid = responseId(response, 'install_id');
        if (!device_id || !iid) throw Object.assign(new Error('Invalid registration'), { code: 'INVALID_RESPONSE' });
        registrationRetryAfter = 0;
        return Object.freeze({ device_id, iid, cdid });
    } catch (error) {
        if (request.signal.aborted) error = abortError(request.signal);
        if (error?.code === 'ERR_CANCELED') throw abortError();
        const status = Number(error?.status);
        const detail = networkFailure(error?.code);
        const registrationFailure = Number.isInteger(status) && status >= 300 && status <= 599 ? `HTTP_${status}`
            : ['ECONNABORTED', 'ETIMEDOUT'].includes(error?.code) ? 'TIMEOUT'
            : detail || error?.code === 'ERR_NETWORK' ? 'NETWORK_ERROR'
            : ['EMPTY_RESPONSE', 'INVALID_RESPONSE', 'BUSINESS_REJECTED', 'SECURITY_BLOCKED'].includes(error?.code) ? error.code : 'UNKNOWN';
        registrationRetryAfter = Date.now() + 10000;
        lastRegistrationFailure = registrationFailure;
        lastNetworkFailure = registrationFailure === 'NETWORK_ERROR' ? detail : undefined;
        const transient = /^(?:TIMEOUT|NETWORK_ERROR|HTTP_(?:408|5\d\d))$/.test(registrationFailure);
        throw Object.assign(new Error(transient ? '匿名播放设备注册失败，请检查网络后重试'
            : '匿名播放设备注册失败，请稍后手动重试；上游何时恢复暂无法确认'), {
            code: 'DEVICE_REGISTRATION_FAILED', registrationFailure,
            ...(lastNetworkFailure ? { networkFailure: lastNetworkFailure } : {}),
        });
    } finally {
        request.dispose();
    }
}

// A shared identity avoids repeated registration when several callers fail together.
// The underlying registration is cancelled only after all signal-bound callers leave.
function createPlaybackDeviceRegistrar() {
    let current = null;
    let retryAfter = 0;
    function reset() {
        const old = current;
        current = null;
        retryAfter = 0;
        if (old && !old.settled) old.controller.abort();
    }
    function getDevice(requestJson, options = {}) {
        const signal = options?.signal;
        if (signal?.aborted) return Promise.reject(abortError(signal));
        if (current?.failed && Date.now() >= retryAfter) current = null;
        if (!current) {
            const state = { controller: new AbortController(), waiters: 0, settled: false, failed: false };
            current = state;
            state.promise = Promise.resolve().then(() => registerPlaybackDevice(requestJson, state.controller.signal))
              .then(value => { state.settled = true; return value; }, error => {
                  state.settled = true; state.failed = true;
                  if (current === state) {
                      if (error.code === 'ERR_CANCELED') current = null;
                      else retryAfter = Date.now() + 10000;
                  }
                  throw error;
              });
        }
        const state = current;
        if (!signal) { if (!state.settled) state.waiters++; return state.promise; }
        state.waiters++;
        return new Promise((resolve, reject) => {
            let done = false;
            const finish = (fn, value, cancelled) => {
                if (done) return;
                done = true; signal.removeEventListener('abort', onAbort);
                state.waiters = Math.max(0, state.waiters - 1);
                if (cancelled && !state.settled && state.waiters === 0) {
                    if (current === state) current = null;
                    state.controller.abort();
                }
                fn(value);
            };
            const onAbort = () => finish(reject, abortError(signal), true);
            signal.addEventListener('abort', onAbort, { once: true });
            if (signal.aborted) onAbort();
            state.promise.then(value => finish(resolve, value, false), error => finish(reject, error, false));
        });
    }
    getDevice.reset = reset;
    return getDevice;
}

const getPlaybackDevice = createPlaybackDeviceRegistrar();
// Resetting the cached identity must not bypass a registration refusal cooldown.
function resetPlaybackDevice() { getPlaybackDevice.reset(); }
module.exports = { getPlaybackDevice, resetPlaybackDevice, createPlaybackDeviceRegistrar, registerPlaybackDevice };
