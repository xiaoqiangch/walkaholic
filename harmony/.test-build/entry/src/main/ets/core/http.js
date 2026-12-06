"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — HTTP 抽象
 *
 * 为什么需要它：`core/` 全部是纯 TypeScript（不 import 任何 `@ohos.*`），
 * 才能在 Node 里跑单测。真实网络请求由 UI 层注入：
 *
 *   - HarmonyOS：`components/HttpClient.ets` 用 `@ohos.net.http` 实现
 *   - Node 测试：`tests/` 里的 FakeHttp 直接返回 fixture
 *
 * 与 Web 版的关键差异：鸿蒙是原生 App，**没有 CORS 限制**，
 * 所以高德 / 百度直接 GET JSON 即可，不需要 Web 版的 JSONP 那套 script 注入。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROVIDER_LABELS = void 0;
exports.emptyKeys = emptyKeys;
exports.errorText = errorText;
exports.requestText = requestText;
exports.parseJson = parseJson;
/** 空 Key（只用 OSM + 维基） */
function emptyKeys() {
    const keys = { amap: '', baidu: '' };
    return keys;
}
exports.PROVIDER_LABELS = {
    amap: '高德地图',
    baidu: '百度地图',
    osm: 'OpenStreetMap',
    wiki: '中文维基百科'
};
/** 把异常整理成一句人话（失败面板要展示） */
function errorText(error) {
    if (error === undefined || error === null)
        return '未知错误';
    if (typeof error === 'string')
        return error;
    if (typeof error === 'object') {
        const record = error;
        const message = record['message'];
        if (typeof message === 'string' && message.length > 0)
            return message;
    }
    return '未知错误';
}
/** 带超时的请求包装：超时由实现方（HttpClient）负责，这里只做错误归一 */
async function requestText(client, request) {
    const response = await client.request(request);
    if (response.status < 200 || response.status >= 300) {
        throw new Error('HTTP ' + String(response.status));
    }
    return response.body;
}
/** 安全的 JSON 解析：失败抛带语境的错误 */
function parseJson(text) {
    let value = undefined;
    try {
        value = JSON.parse(text);
    }
    catch (error) {
        throw new Error('返回内容不是 JSON');
    }
    if (typeof value !== 'object' || value === null) {
        throw new Error('返回内容不是 JSON 对象');
    }
    return value;
}
