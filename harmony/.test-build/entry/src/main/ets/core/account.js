"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 账号服务（cookie 会话）
 *
 * 接口契约：account/docs/API.md（三端一致，parity.md §4）
 *   POST /api/auth/register | /api/auth/login | /api/auth/logout
 *   GET  /api/auth/me
 *   PUT  /api/me/profile
 *   DELETE /api/me
 *
 * 与 Web 的最大差异：**鸿蒙的 @ohos.net.http 不会自动保存/回传 Cookie**，
 * 所以这里手动管理 `wa_uid`：
 *   - 从响应头 `set-cookie` 里抠出 `wa_uid=...`
 *   - 存进 KeyValueStore（重启后仍保持登录）
 *   - 每次请求手动拼 `Cookie: wa_uid=...`
 *
 * 未登录也能用（本地单机），登录只是多一个「同步到账号 / 从账号恢复」。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROFILE_MAX_BYTES = exports.DEVICE_ID_KEY = exports.ACCOUNT_SESSION_KEY = exports.ACCOUNT_CONFIG_KEY = exports.ACCOUNT_BASE_DEFAULT = void 0;
exports.readAccountConfig = readAccountConfig;
exports.writeAccountConfig = writeAccountConfig;
exports.isLoggedIn = isLoggedIn;
exports.readDeviceID = readDeviceID;
exports.normalizeBaseUrl = normalizeBaseUrl;
exports.extractCookie = extractCookie;
exports.accountErrorText = accountErrorText;
exports.register = register;
exports.login = login;
exports.logout = logout;
exports.me = me;
exports.pushProfile = pushProfile;
exports.deleteAccount = deleteAccount;
exports.health = health;
exports.accountStatusText = accountStatusText;
exports.fetchProviders = fetchProviders;
exports.loginWithHuawei = loginWithHuawei;
exports.isValidPhone = isValidPhone;
exports.isValidSmsCode = isValidSmsCode;
exports.sendSmsCode = sendSmsCode;
exports.smsErrorText = smsErrorText;
exports.loginWithSms = loginWithSms;
const http_1 = require("./http");
/** 账号服务默认地址（本地开发；设置里可改） */
exports.ACCOUNT_BASE_DEFAULT = 'https://xqlounge.top';
/** 账号配置 / 会话的存储键 */
exports.ACCOUNT_CONFIG_KEY = 'walkaholic.account.v1';
exports.ACCOUNT_SESSION_KEY = 'walkaholic.account.session.v1';
/** 匿名设备标识（惊喜上传/回执用它区分作者；不含任何个人信息） */
exports.DEVICE_ID_KEY = 'walkaholic.deviceId.v1';
/** 整包同步上限：服务端 256KB，客户端留一点余量 */
exports.PROFILE_MAX_BYTES = 240 * 1024;
function okResult(value) {
    const result = { ok: true, value: value };
    return result;
}
function failResult(message, code) {
    const result = { ok: false, error: message };
    if (code !== undefined)
        result.code = code;
    return result;
}
// ============================================================
// 本地配置读写
// ============================================================
/** 读账号配置（坏数据回退默认） */
function readAccountConfig(kv) {
    const raw = kv.getString(exports.ACCOUNT_CONFIG_KEY);
    const fallback = { baseUrl: exports.ACCOUNT_BASE_DEFAULT };
    if (raw === undefined)
        return fallback;
    try {
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null)
            return fallback;
        const record = parsed;
        const config = { baseUrl: exports.ACCOUNT_BASE_DEFAULT };
        const baseUrl = record['baseUrl'];
        if (typeof baseUrl === 'string' && baseUrl.length > 0)
            config.baseUrl = baseUrl;
        const cookie = record['cookie'];
        if (typeof cookie === 'string' && cookie.length > 0)
            config.cookie = cookie;
        const user = record['user'];
        if (typeof user === 'object' && user !== null) {
            const userRecord = user;
            const id = userRecord['id'];
            const username = userRecord['username'];
            const createdAt = userRecord['createdAt'];
            if (typeof username === 'string' && username.length > 0) {
                const accountUser = {
                    id: typeof id === 'string' ? id : '',
                    username: username,
                    createdAt: typeof createdAt === 'number' ? createdAt : 0
                };
                config.user = accountUser;
            }
        }
        return config;
    }
    catch (error) {
        return fallback;
    }
}
/** 写账号配置 */
function writeAccountConfig(kv, config) {
    try {
        kv.putString(exports.ACCOUNT_CONFIG_KEY, JSON.stringify(config));
    }
    catch (error) {
        // 忽略
    }
}
/** 是否已登录 */
function isLoggedIn(config) {
    return config.user !== undefined;
}
/**
 * 匿名设备标识（随机串，存本机；不含任何个人信息）。
 * 未登录埋惊喜 / 拉回执时用它区分作者 —— 与 iOS `SurpriseService.deviceID` 同义。
 *
 * 用 `config` 里携带的 kv 不方便，所以单独接一个 KeyValueStore。
 */
function readDeviceID(kv) {
    const existing = kv.getString(exports.DEVICE_ID_KEY);
    if (existing !== undefined && existing.length > 0)
        return existing;
    const fresh = randomDeviceID();
    try {
        kv.putString(exports.DEVICE_ID_KEY, fresh);
    }
    catch (error) {
        // 写不进去也能用（本次会话内一致）
    }
    return fresh;
}
/** 生成一个 32 位十六进制随机串（不依赖 crypto，够用作设备区分） */
function randomDeviceID() {
    const digits = '0123456789abcdef';
    let text = '';
    for (let i = 0; i < 32; i += 1) {
        const index = Math.floor(Math.random() * 16);
        text += digits.charAt(index);
    }
    return text;
}
/** 服务地址是否可以访问（HTTPS 页面不能调 http —— 鸿蒙无此限制，仅提示用） */
function normalizeBaseUrl(value) {
    const trimmed = value.trim();
    if (trimmed.length === 0)
        return exports.ACCOUNT_BASE_DEFAULT;
    return trimmed.replace(/\/+$/, '');
}
// ============================================================
// Cookie：从 set-cookie 响应头里抠
// ============================================================
/** 从 set-cookie 头里提取 wa_uid=<token>；没有返回空串 */
function extractCookie(headers) {
    if (headers === undefined)
        return '';
    const keys = Object.keys(headers);
    for (let i = 0; i < keys.length; i += 1) {
        const name = keys[i].toLowerCase();
        if (name !== 'set-cookie' && name !== 'set-cookie2')
            continue;
        const value = headers[keys[i]];
        // 一个响应头里可能出现多条 Cookie（用逗号分隔，例如代理合并），
        // 也可能只有一条（分号分隔属性），所以两种分隔符都要拆
        const cookies = value.split(',');
        for (let c = 0; c < cookies.length; c += 1) {
            const pieces = cookies[c].split(';');
            for (let j = 0; j < pieces.length; j += 1) {
                const pair = pieces[j].trim();
                if (pair.indexOf('wa_uid=') !== 0)
                    continue;
                const token = pair.substring('wa_uid='.length).trim();
                if (token.length > 0)
                    return 'wa_uid=' + token;
            }
        }
    }
    return '';
}
/** 调一次账号 API；非 2xx 也返回 json（服务端错误体里有 code） */
async function callApi(client, baseUrl, path, method, cookie, body) {
    const headers = {
        'Content-Type': 'application/json; charset=utf-8'
    };
    if (cookie.length > 0)
        headers['Cookie'] = cookie;
    let text = '';
    try {
        const response = await client.request({
            url: normalizeBaseUrl(baseUrl) + path,
            method: method,
            headers: headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            timeoutMs: 8000
        });
        text = response.body;
        let json = {};
        if (text.length > 0) {
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed === 'object' && parsed !== null) {
                    json = parsed;
                }
            }
            catch (error) {
                json = {};
            }
        }
        const outcome = {
            status: response.status,
            json: json,
            headers: response.headers === undefined ? {} : response.headers
        };
        return outcome;
    }
    catch (error) {
        throw new Error('连不上账号服务（检查地址 / 服务是否启动）：' + (0, http_1.errorText)(error));
    }
}
function errorCodeOf(json) {
    const code = json['code'];
    return typeof code === 'string' ? code : '';
}
function errorMessageOf(json, fallback) {
    const message = json['error'];
    return typeof message === 'string' && message.length > 0 ? message : fallback;
}
function userOf(json) {
    const value = json['user'];
    if (typeof value !== 'object' || value === null)
        return undefined;
    const record = value;
    const username = record['username'];
    if (typeof username !== 'string' || username.length === 0)
        return undefined;
    const id = record['id'];
    const createdAt = record['createdAt'];
    const user = {
        id: typeof id === 'string' ? id : '',
        username: username,
        createdAt: typeof createdAt === 'number' ? createdAt : 0
    };
    return user;
}
/** 把 API 错误码翻译成人话（与 Web 版 accountErrText 一致） */
function accountErrorText(code, fallback) {
    if (code === 'BAD_CREDENTIALS')
        return '用户名或密码不对';
    if (code === 'USERNAME_TAKEN')
        return '这个用户名已被注册';
    if (code === 'BAD_REQUEST')
        return '用户名 3–24 字符，密码至少 6 位';
    if (code === 'TOO_MANY_ATTEMPTS')
        return '尝试次数太多，10 分钟后再试';
    if (code === 'ACCOUNT_DISABLED')
        return '这个账号已被停用，请联系管理员';
    if (code === 'UNAUTHENTICATED')
        return '登录已过期，请重新登录';
    return fallback;
}
/** 登录 / 注册共用：成功后把 Cookie 与用户写进配置 */
async function authRequest(client, kv, baseUrl, path, username, password) {
    const name = username.trim();
    if (name.length < 3 || name.length > 24) {
        return failResult('用户名 3–24 字符', 'BAD_REQUEST');
    }
    if (password.length < 6) {
        return failResult('密码至少 6 位', 'BAD_REQUEST');
    }
    const body = { username: name, password: password };
    let outcome;
    try {
        outcome = await callApi(client, baseUrl, path, 'POST', '', body);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        const code = errorCodeOf(outcome.json);
        const message = accountErrorText(code, errorMessageOf(outcome.json, '操作失败'));
        return failResult(message, code);
    }
    const user = userOf(outcome.json);
    if (user === undefined) {
        return failResult('服务没有返回账号信息');
    }
    const cookie = extractCookie(outcome.headers);
    const config = {
        baseUrl: normalizeBaseUrl(baseUrl),
        user: user
    };
    if (cookie.length > 0)
        config.cookie = cookie;
    writeAccountConfig(kv, config);
    return okResult(user);
}
/** 注册并登录 */
async function register(client, kv, baseUrl, username, password) {
    return authRequest(client, kv, baseUrl, '/api/auth/register', username, password);
}
/** 登录 */
async function login(client, kv, baseUrl, username, password) {
    return authRequest(client, kv, baseUrl, '/api/auth/login', username, password);
}
/** 退出（清 Cookie 与用户） */
async function logout(client, kv, config) {
    const cookie = config.cookie === undefined ? '' : config.cookie;
    try {
        await callApi(client, config.baseUrl, '/api/auth/logout', 'POST', cookie, undefined);
    }
    catch (error) {
        // 网络失败也要清本地（用户点了退出就该退出）
    }
    const next = { baseUrl: config.baseUrl };
    writeAccountConfig(kv, next);
    return okResult(true);
}
/** 取当前账号信息（用于「检查登录是否还有效」） */
async function me(client, kv, config) {
    if (config.cookie === undefined || config.cookie.length === 0) {
        return failResult('还没登录', 'UNAUTHENTICATED');
    }
    let outcome;
    try {
        outcome = await callApi(client, config.baseUrl, '/api/auth/me', 'GET', config.cookie, undefined);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status === 401) {
        // 会话过期：清本地登录态
        const next = { baseUrl: config.baseUrl };
        writeAccountConfig(kv, next);
        return failResult('登录已过期，请重新登录', 'UNAUTHENTICATED');
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        return failResult(accountErrorText(errorCodeOf(outcome.json), errorMessageOf(outcome.json, '获取账号信息失败')), errorCodeOf(outcome.json));
    }
    const user = userOf(outcome.json);
    if (user !== undefined) {
        const updated = {
            baseUrl: config.baseUrl,
            user: user
        };
        if (config.cookie !== undefined)
            updated.cookie = config.cookie;
        writeAccountConfig(kv, updated);
    }
    const profileValue = outcome.json['profile'];
    const payload = {};
    if (typeof profileValue === 'object' && profileValue !== null) {
        const profileRecord = profileValue;
        payload.profile = profileRecord;
        const surprises = profileRecord['surprises'];
        if (Array.isArray(surprises))
            payload.surprises = surprises;
        const settings = profileRecord['settings'];
        if (typeof settings === 'object' && settings !== null) {
            payload.settings = settings;
        }
        const savedAt = profileRecord['savedAt'];
        if (typeof savedAt === 'number')
            payload.savedAt = savedAt;
    }
    return okResult(payload);
}
/** 同步到账号（整包覆盖云端） */
async function pushProfile(client, config, payload) {
    if (config.cookie === undefined || config.cookie.length === 0) {
        return failResult('还没登录', 'UNAUTHENTICATED');
    }
    const body = { profile: payload };
    const bytes = JSON.stringify(body).length;
    if (bytes > exports.PROFILE_MAX_BYTES) {
        return failResult('数据太大了（' + String(Math.round(bytes / 1024)) + ' KB，上限 240 KB）', 'BAD_REQUEST');
    }
    let outcome;
    try {
        outcome = await callApi(client, config.baseUrl, '/api/me/profile', 'PUT', config.cookie, body);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        const code = errorCodeOf(outcome.json);
        return failResult(accountErrorText(code, errorMessageOf(outcome.json, '同步失败')), code);
    }
    const savedAt = outcome.json['savedAt'];
    return okResult(typeof savedAt === 'number' ? savedAt : Date.now());
}
/** 删除账号（需要密码二次确认） */
async function deleteAccount(client, kv, config, password) {
    if (config.cookie === undefined || config.cookie.length === 0) {
        return failResult('还没登录', 'UNAUTHENTICATED');
    }
    if (password.length === 0) {
        return failResult('要输入密码才能删号', 'BAD_REQUEST');
    }
    const body = { password: password };
    let outcome;
    try {
        outcome = await callApi(client, config.baseUrl, '/api/me', 'DELETE', config.cookie, body);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        const code = errorCodeOf(outcome.json);
        return failResult(accountErrorText(code, errorMessageOf(outcome.json, '删除失败')), code);
    }
    const next = { baseUrl: config.baseUrl };
    writeAccountConfig(kv, next);
    return okResult(true);
}
/** 健康检查（设置页「测试连接」用） */
async function health(client, baseUrl) {
    let outcome;
    try {
        outcome = await callApi(client, baseUrl, '/api/health', 'GET', '', undefined);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        return failResult('服务返回 HTTP ' + String(outcome.status));
    }
    return okResult(outcome.json);
}
/** 账号状态文案（设置页入口右侧小字） */
function accountStatusText(config) {
    if (config.user === undefined)
        return '未登录';
    return config.user.username;
}
function emptyAvailability() {
    const item = { enabled: false, missing: [], appid: '', clientId: '' };
    return item;
}
function readAvailability(value) {
    const item = emptyAvailability();
    if (typeof value !== 'object' || value === null)
        return item;
    const record = value;
    item.enabled = record['enabled'] === true;
    const missing = record['missing'];
    if (Array.isArray(missing)) {
        for (let i = 0; i < missing.length; i += 1) {
            if (typeof missing[i] === 'string')
                item.missing.push(missing[i]);
        }
    }
    if (typeof record['appid'] === 'string')
        item.appid = record['appid'];
    if (typeof record['clientId'] === 'string')
        item.clientId = record['clientId'];
    return item;
}
/**
 * 问一次服务端「哪些登录方式可用」。
 * 客户端据此决定按钮显示 / 如实说明缺什么，**绝不下发任何 secret**。
 */
async function fetchProviders(client, baseUrl) {
    const result = {
        password: emptyAvailability(),
        apple: emptyAvailability(),
        huawei: emptyAvailability(),
        sms: emptyAvailability(),
        wechat: emptyAvailability()
    };
    result.password.enabled = true;
    let outcome;
    try {
        outcome = await callApi(client, baseUrl, '/api/auth/providers', 'GET', '', undefined);
    }
    catch (error) {
        return result;
    }
    if (outcome.status < 200 || outcome.status >= 300)
        return result;
    const providers = outcome.json['providers'];
    if (typeof providers !== 'object' || providers === null)
        return result;
    const record = providers;
    result.password = readAvailability(record['password']);
    result.apple = readAvailability(record['apple']);
    result.huawei = readAvailability(record['huawei']);
    result.sms = readAvailability(record['sms']);
    result.wechat = readAvailability(record['wechat']);
    return result;
}
// ============================================================
// 华为账号登录（HUAWEI ID）—— 鸿蒙端原生登录
// ============================================================
/**
 * 用华为账号授权码换本站会话。
 * 授权码由 AccountKit（@kit.AccountKit）在客户端取得，这里只做交换。
 */
async function loginWithHuawei(client, kv, baseUrl, code) {
    const trimmed = code.trim();
    if (trimmed.length === 0) {
        return failResult('没有拿到华为账号授权码', 'BAD_REQUEST');
    }
    const body = { code: trimmed };
    let outcome;
    try {
        outcome = await callApi(client, baseUrl, '/api/auth/huawei', 'POST', '', body);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        const code_ = errorCodeOf(outcome.json);
        const message = accountErrorText(code_, errorMessageOf(outcome.json, '华为账号登录失败'));
        return failResult(message, code_);
    }
    const user = userOf(outcome.json);
    if (user === undefined) {
        return failResult('服务没有返回账号信息');
    }
    const cookie = extractCookie(outcome.headers);
    const config = {
        baseUrl: normalizeBaseUrl(baseUrl),
        user: user
    };
    if (cookie.length > 0)
        config.cookie = cookie;
    writeAccountConfig(kv, config);
    return { ok: true, value: user };
}
/** 手机号格式（11 位，1 开头） */
function isValidPhone(phone) {
    return /^1\d{10}$/.test(phone.trim());
}
/** 6 位数字验证码 */
function isValidSmsCode(code) {
    return /^\d{6}$/.test(code.trim());
}
/** 发一条验证码（限流由服务端判定，客户端不做本地拦截） */
async function sendSmsCode(client, baseUrl, phone) {
    if (!isValidPhone(phone)) {
        const invalid = { ok: false, ttlSeconds: 0, devMode: false, error: '手机号格式不对' };
        return invalid;
    }
    let outcome;
    try {
        outcome = await callApi(client, baseUrl, '/api/auth/sms/send', 'POST', '', { phone: phone.trim() });
    }
    catch (error) {
        const failed = { ok: false, ttlSeconds: 0, devMode: false, error: (0, http_1.errorText)(error) };
        return failed;
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        const failed = {
            ok: false, ttlSeconds: 0, devMode: false,
            error: errorMessageOf(outcome.json, '发送失败（' + String(outcome.status) + '）')
        };
        return failed;
    }
    const ttl = outcome.json['ttlSeconds'];
    const devMode = outcome.json['devMode'];
    const ok = {
        ok: true,
        ttlSeconds: typeof ttl === 'number' ? ttl : 300,
        devMode: devMode === true
    };
    return ok;
}
/** 短信验证码登录错误码 → 人话 */
function smsErrorText(code, fallback) {
    if (code === 'SMS_NOT_CONFIGURED')
        return '服务端还没配置短信服务';
    if (code === 'SMS_TOO_MANY_SENDS')
        return '发送太频繁，10 分钟后再试';
    if (code === 'SMS_NO_CODE')
        return '还没发过验证码，先点「获取验证码」';
    if (code === 'SMS_EXPIRED')
        return '验证码已过期，重新获取';
    if (code === 'SMS_WRONG_CODE')
        return '验证码不对，再输一次';
    if (code === 'SMS_TOO_MANY_ATTEMPTS')
        return '试错次数太多，重新获取验证码';
    if (code === 'BAD_PHONE')
        return '手机号格式不对';
    return fallback;
}
/** 用手机号 + 验证码登录（没有账号时服务端自动建号） */
async function loginWithSms(client, kv, baseUrl, phone, code) {
    if (!isValidPhone(phone)) {
        return failResult('手机号格式不对', 'BAD_PHONE');
    }
    if (!isValidSmsCode(code)) {
        return failResult('验证码是 6 位数字', 'BAD_CODE');
    }
    const body = { phone: phone.trim(), code: code.trim() };
    let outcome;
    try {
        outcome = await callApi(client, baseUrl, '/api/auth/sms/verify', 'POST', '', body);
    }
    catch (error) {
        return failResult((0, http_1.errorText)(error));
    }
    if (outcome.status < 200 || outcome.status >= 300) {
        const codeText = errorCodeOf(outcome.json);
        return failResult(smsErrorText(codeText, errorMessageOf(outcome.json, '登录失败')), codeText);
    }
    const user = userOf(outcome.json);
    if (user === undefined) {
        return failResult('服务没有返回账号信息');
    }
    const config = {
        baseUrl: normalizeBaseUrl(baseUrl),
        user: user
    };
    const cookie = extractCookie(outcome.headers);
    if (cookie.length > 0)
        config.cookie = cookie;
    writeAccountConfig(kv, config);
    return okResult(user);
}
