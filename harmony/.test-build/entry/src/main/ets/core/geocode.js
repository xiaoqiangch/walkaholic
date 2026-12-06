"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 地址 → 坐标（GPS 不可用时的出口）
 *
 * 移植自 prototype/web/geo.js 的 geocodeAddress：
 *   1. 输入直接是坐标（31.23,121.47）→ 直接用
 *   2. Nominatim（OpenStreetMap，免费、无需 Key）→ 拿第一条
 *   3. Photon（komoot，免费）兜底
 * 都失败返回 undefined，由 UI 提示「换个位置再试试」。
 *
 * 用途：定位被拒 / 室内无信号时，用户仍能走一个**真实**地点（parity.md §2 的
 * 「换个位置」按钮）。绝不用这个能力去生成虚构地点。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GEOCODE_TIMEOUT_MS = exports.PHOTON_ENDPOINT = exports.GEO_HEADERS = exports.NOMINATIM_ENDPOINT = void 0;
exports.parseCoordinateText = parseCoordinateText;
exports.parseNominatim = parseNominatim;
exports.parsePhoton = parsePhoton;
exports.geocodeAddress = geocodeAddress;
exports.geocodeErrorText = geocodeErrorText;
exports.parseNominatimReverse = parseNominatimReverse;
exports.reverseGeocode = reverseGeocode;
exports.areaLabelFrom = areaLabelFrom;
const http_1 = require("./http");
exports.NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
/**
 * Nominatim / Photon 都要求带 User-Agent（否则 403）。
 * 原生 HTTP 客户端不会自动加，必须显式设置。
 */
exports.GEO_HEADERS = {
    'User-Agent': 'Walkaholic-Harmony/0.7 (https://github.com/xiaoqiangch/walkaholic)',
    'Accept': 'application/json'
};
exports.PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';
exports.GEOCODE_TIMEOUT_MS = 6000;
/** 尝试解析「31.2304,121.4737」这类直接坐标 */
function parseCoordinateText(text) {
    const trimmed = text.trim();
    const match = trimmed.match(/^(-?\d{1,2}\.\d+)\s*[,，\s]\s*(-?\d{1,3}\.\d+)$/);
    if (match === null)
        return undefined;
    const latitude = parseFloat(match[1]);
    const longitude = parseFloat(match[2]);
    if (!isFinite(latitude) || !isFinite(longitude))
        return undefined;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
        return undefined;
    const point = { latitude: latitude, longitude: longitude };
    return point;
}
function readString(record, key) {
    const value = record[key];
    return typeof value === 'string' ? value : '';
}
/** 解析 Nominatim 搜索结果（纯函数） */
function parseNominatim(json) {
    if (!Array.isArray(json) || json.length === 0)
        return undefined;
    const first = json[0];
    if (typeof first !== 'object' || first === null)
        return undefined;
    const record = first;
    const lat = parseFloat(readString(record, 'lat'));
    const lon = parseFloat(readString(record, 'lon'));
    if (!isFinite(lat) || !isFinite(lon))
        return undefined;
    const label = readString(record, 'display_name');
    const result = {
        location: { latitude: lat, longitude: lon },
        label: label.length > 0 ? label : '这个位置',
        source: 'nominatim'
    };
    return result;
}
/** 解析 Photon 搜索结果（纯函数） */
function parsePhoton(json) {
    const features = json['features'];
    if (!Array.isArray(features) || features.length === 0)
        return undefined;
    const first = features[0];
    if (typeof first !== 'object' || first === null)
        return undefined;
    const feature = first;
    const geometry = feature['geometry'];
    if (typeof geometry !== 'object' || geometry === null)
        return undefined;
    const coordinates = geometry['coordinates'];
    if (!Array.isArray(coordinates) || coordinates.length < 2)
        return undefined;
    const lon = typeof coordinates[0] === 'number' ? coordinates[0] : NaN;
    const lat = typeof coordinates[1] === 'number' ? coordinates[1] : NaN;
    if (!isFinite(lat) || !isFinite(lon))
        return undefined;
    const propertiesValue = feature['properties'];
    const pieces = [];
    if (typeof propertiesValue === 'object' && propertiesValue !== null) {
        const properties = propertiesValue;
        const name = readString(properties, 'name');
        const street = readString(properties, 'street');
        const district = readString(properties, 'district');
        const city = readString(properties, 'city');
        if (name.length > 0)
            pieces.push(name);
        if (street.length > 0)
            pieces.push(street);
        if (district.length > 0)
            pieces.push(district);
        if (city.length > 0)
            pieces.push(city);
    }
    const result = {
        location: { latitude: lat, longitude: lon },
        label: pieces.length > 0 ? pieces.join(' · ') : '这个位置',
        source: 'photon'
    };
    return result;
}
/**
 * 地址 → 坐标。失败返回 undefined（UI 提示用户再试）。
 * @param rawQuery 用户输入（地址或「lat,lon」）
 */
async function geocodeAddress(client, rawQuery) {
    const query = rawQuery.trim();
    if (query.length === 0)
        return undefined;
    const manual = parseCoordinateText(query);
    if (manual !== undefined) {
        const result = {
            location: manual,
            label: '你输入的位置',
            source: 'manual'
        };
        return result;
    }
    const nominatimUrl = exports.NOMINATIM_ENDPOINT +
        '?format=jsonv2&limit=1&accept-language=zh-CN&q=' + encodeURIComponent(query);
    try {
        const text = await (0, http_1.requestText)(client, {
            url: nominatimUrl,
            method: 'GET',
            headers: exports.GEO_HEADERS,
            timeoutMs: exports.GEOCODE_TIMEOUT_MS
        });
        const parsed = parseNominatim(parseJsonArray(text));
        if (parsed !== undefined)
            return parsed;
    }
    catch (error) {
        // 继续 Photon
    }
    try {
        const text = await (0, http_1.requestText)(client, {
            url: exports.PHOTON_ENDPOINT + '?limit=1&lang=zh&q=' + encodeURIComponent(query),
            method: 'GET',
            headers: exports.GEO_HEADERS,
            timeoutMs: exports.GEOCODE_TIMEOUT_MS
        });
        return parsePhoton((0, http_1.parseJson)(text));
    }
    catch (error) {
        return undefined;
    }
}
/** Nominatim 返回数组，http.ts 的 parseJson 只接受对象，这里单独解析 */
function parseJsonArray(text) {
    try {
        return JSON.parse(text);
    }
    catch (error) {
        return undefined;
    }
}
/** 反查失败提示 */
function geocodeErrorText(error) {
    return '没查到这个地方（可以试试「31.23,121.47」这样的坐标）：' + (0, http_1.errorText)(error);
}
function parseNominatimReverse(json) {
    const addressValue = json['address'];
    let area = '';
    let road = '';
    if (typeof addressValue === 'object' && addressValue !== null) {
        const address = addressValue;
        const candidates = ['city_district', 'district', 'suburb', 'city', 'town', 'county'];
        for (let i = 0; i < candidates.length; i += 1) {
            const value = readString(address, candidates[i]);
            if (value.length > 0) {
                area = value;
                break;
            }
        }
        const roadCandidates = ['road', 'pedestrian', 'neighbourhood', 'quarter'];
        for (let i = 0; i < roadCandidates.length; i += 1) {
            const value = readString(address, roadCandidates[i]);
            if (value.length > 0) {
                road = value;
                break;
            }
        }
    }
    const result = {
        area: area,
        road: road,
        display: readString(json, 'display_name')
    };
    return result;
}
async function reverseGeocode(client, location) {
    const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2' +
        '&lat=' + String(location.latitude) + '&lon=' + String(location.longitude) +
        '&accept-language=zh&zoom=16';
    try {
        const text = await (0, http_1.requestText)(client, {
            url: url,
            method: 'GET',
            headers: exports.GEO_HEADERS,
            timeoutMs: exports.GEOCODE_TIMEOUT_MS
        });
        return parseNominatimReverse((0, http_1.parseJson)(text));
    }
    catch (error) {
        return undefined;
    }
}
/** 「区 · 街道」拼接（与 Web 版一致） */
function areaLabelFrom(reverse) {
    if (reverse === undefined)
        return '';
    const pieces = [];
    if (reverse.area.length > 0)
        pieces.push(reverse.area);
    if (reverse.road.length > 0)
        pieces.push(reverse.road);
    return pieces.join(' · ');
}
