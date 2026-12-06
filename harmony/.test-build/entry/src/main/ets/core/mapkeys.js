"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 地图 Key 下发
 *
 * 产品要求（docs/parity.md §1）：**不写死、不让用户填**。
 * 按顺序读，任一成功即停止：
 *
 *   1. 应用包内 `mapkeys.json`（rawfile，部署时注入；结构 {keys:{amap,baidu},version}）
 *   2. 公网 `https://xiaoqiangch.github.io/walkaholic/mapkeys.json`（Pages 发布产物）
 *   3. 后台公开端点 `GET {adminBase}/api/public/mapkeys`
 *
 * 三条都失败 → 空 Key（只用 OSM + 维基，功能不受影响）。
 *
 * 缓存 12 小时（parity.md 要求），缓存落 KeyValueStore（UI 注入 preferences）。
 * 本文件是纯 TS：rawfile 的读取由 UI 注入（`readBundledKeys` 回调）。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAPKEYS_CACHE_TTL_MS = exports.MAPKEYS_CACHE_KEY = exports.ADMIN_MAPKEYS_PATH = exports.ADMIN_BASE_DEFAULT = exports.PAGES_MAPKEYS_URL = void 0;
exports.parseMapKeys = parseMapKeys;
exports.keysEmpty = keysEmpty;
exports.readCachedKeys = readCachedKeys;
exports.writeCachedKeys = writeCachedKeys;
exports.fetchAdminKeys = fetchAdminKeys;
exports.fetchPagesKeys = fetchPagesKeys;
exports.loadMapKeys = loadMapKeys;
exports.mapKeysSourceText = mapKeysSourceText;
exports.maskKey = maskKey;
exports.describeFetchError = describeFetchError;
const http_1 = require("./http");
const http_2 = require("./http");
/** 公网 mapkeys.json（GitHub Pages 部署产物） */
exports.PAGES_MAPKEYS_URL = 'https://xiaoqiangch.github.io/walkaholic/mapkeys.json';
/** 后台公开端点（本地开发 / 局域网） */
exports.ADMIN_BASE_DEFAULT = 'http://127.0.0.1:8802';
exports.ADMIN_MAPKEYS_PATH = '/api/public/mapkeys';
/** 拉 Key 的请求头（原生 HTTP 客户端不会自动带 UA） */
const MAPKEYS_HEADERS = {
    'User-Agent': 'Walkaholic-Harmony/0.7 (https://github.com/xiaoqiangch/walkaholic)',
    'Accept': 'application/json'
};
/** Key 缓存的存储键与有效期 */
exports.MAPKEYS_CACHE_KEY = 'walkaholic.mapkeys.v1';
exports.MAPKEYS_CACHE_TTL_MS = 12 * 3600 * 1000;
/** 从 JSON 里读 keys 对象（结构容错：两种命名都认） */
function parseMapKeys(json) {
    const keys = (0, http_1.emptyKeys)();
    const nested = json['keys'];
    let record = undefined;
    if (typeof nested === 'object' && nested !== null && !Array.isArray(nested)) {
        record = nested;
    }
    else {
        record = json;
    }
    const amap = record['amap'];
    const baidu = record['baidu'];
    if (typeof amap === 'string')
        keys.amap = amap.trim();
    if (typeof baidu === 'string')
        keys.baidu = baidu.trim();
    return keys;
}
/** 两个 Key 是否都为空 */
function keysEmpty(keys) {
    return keys.amap.length === 0 && keys.baidu.length === 0;
}
/** 读缓存（12h 内有效） */
function readCachedKeys(kv, now) {
    const raw = kv.getString(exports.MAPKEYS_CACHE_KEY);
    if (raw === undefined)
        return undefined;
    try {
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null)
            return undefined;
        const record = parsed;
        const at = record['at'];
        if (typeof at !== 'number')
            return undefined;
        if (now - at > exports.MAPKEYS_CACHE_TTL_MS || now < at)
            return undefined;
        const keys = (0, http_1.emptyKeys)();
        const amap = record['amap'];
        const baidu = record['baidu'];
        if (typeof amap === 'string')
            keys.amap = amap;
        if (typeof baidu === 'string')
            keys.baidu = baidu;
        const source = record['source'];
        const result = {
            keys: keys,
            source: typeof source === 'string' ? 'cache:' + source : 'cache',
            adminBase: exports.ADMIN_BASE_DEFAULT
        };
        return result;
    }
    catch (error) {
        return undefined;
    }
}
/** 写缓存 */
function writeCachedKeys(kv, keys, source, now) {
    const cache = {
        amap: keys.amap,
        baidu: keys.baidu,
        source: source,
        at: now
    };
    try {
        kv.putString(exports.MAPKEYS_CACHE_KEY, JSON.stringify(cache));
    }
    catch (error) {
        // 缓存失败不影响主流程
    }
}
/**
 * 拉取台端点：`{adminBase}/api/public/mapkeys`。
 * 服务端返回 { ok:true, keys:{amap,baidu}, version }。
 */
async function fetchAdminKeys(client, adminBase, timeoutMs) {
    const base = adminBase.replace(/\/+$/, '');
    const url = base + exports.ADMIN_MAPKEYS_PATH;
    const body = await (0, http_2.requestText)(client, {
        url: url,
        method: 'GET',
        headers: MAPKEYS_HEADERS,
        timeoutMs: timeoutMs
    });
    return parseMapKeys((0, http_2.parseJson)(body));
}
/** 拉取 Pages 上的 mapkeys.json */
async function fetchPagesKeys(client, timeoutMs) {
    const body = await (0, http_2.requestText)(client, {
        url: exports.PAGES_MAPKEYS_URL,
        method: 'GET',
        headers: MAPKEYS_HEADERS,
        timeoutMs: timeoutMs
    });
    return parseMapKeys((0, http_2.parseJson)(body));
}
/**
 * 完整下发流程。
 * @param readBundledKeys UI 注入：读 rawfile 里的 mapkeys.json（同步返回文本或 undefined）
 */
async function loadMapKeys(client, kv, readBundledKeys, adminBase, now) {
    // ⓪ 缓存（12h）
    const cached = readCachedKeys(kv, now);
    if (cached !== undefined && !keysEmpty(cached.keys))
        return cached;
    // ① 包内 rawfile（部署时注入，离线也能拿到）
    const bundledText = readBundledKeys();
    if (bundledText !== undefined && bundledText.length > 0) {
        try {
            const bundled = parseMapKeys((0, http_2.parseJson)(bundledText));
            if (!keysEmpty(bundled)) {
                writeCachedKeys(kv, bundled, 'bundled', now);
                const result = { keys: bundled, source: 'bundled', adminBase: adminBase };
                return result;
            }
        }
        catch (error) {
            // 包内文件坏了就继续下一条
        }
    }
    // ② + ③ 公网 Pages 与后台端点**并发**尝试。
    //     以前串行：Pages 挂了要等满 5s 才轮到后台，再来 4s —— 最坏 9s。
    //     两个源互不依赖，并发后最坏只等 5s，正常情况 1s 内。
    const pagesPromise = fetchPagesKeys(client, 5000)
        .catch(() => (0, http_1.emptyKeys)());
    const adminPromise = fetchAdminKeys(client, adminBase, 4000)
        .catch(() => (0, http_1.emptyKeys)());
    const pages = await pagesPromise;
    if (!keysEmpty(pages)) {
        writeCachedKeys(kv, pages, 'pages', now);
        const result = { keys: pages, source: 'pages', adminBase: adminBase };
        return result;
    }
    const admin = await adminPromise;
    if (!keysEmpty(admin)) {
        writeCachedKeys(kv, admin, 'admin', now);
        const result = { keys: admin, source: 'admin', adminBase: adminBase };
        return result;
    }
    // ④ 全失败：只用免费源
    const none = (0, http_1.emptyKeys)();
    const result = { keys: none, source: 'none', adminBase: adminBase };
    return result;
}
/** 数据源状态文案（「我的 → 数据源」展示） */
function mapKeysSourceText(source) {
    if (source.indexOf('bundled') === 0)
        return '随 App 内置下发';
    if (source.indexOf('pages') === 0)
        return '公网 Pages 下发';
    if (source.indexOf('admin') === 0)
        return '后台接口下发';
    if (source === 'none')
        return '未配置（只用免费源）';
    return source;
}
/** 把 Key 掩码成「52da…f425」（绝不回显完整 Key） */
function maskKey(key) {
    if (key.length === 0)
        return '';
    if (key.length <= 8)
        return key;
    return key.substring(0, 4) + '…' + key.substring(key.length - 4);
}
/** 失败原因汇总（UI 调试用） */
function describeFetchError(error) {
    return '地图 Key 没取到：' + (0, http_1.errorText)(error);
}
