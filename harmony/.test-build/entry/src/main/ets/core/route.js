"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 步行路线（Valhalla）
 *
 * 移植自 prototype/web/geo.js 的 fetchRoute / decodePolyline6 / routeProgress。
 * 用途：迷雾路径视图需要「沿路线的折线」，而不是直线。
 *
 * 端点：https://valhalla1.openstreetmap.de/route（公开、无需 Key）
 * 失败返回 undefined，由 UI 退回「只显示直线距离 + 方向」。
 *
 * 注意：Valhalla 即使传 shape_format: geojson 也可能返回 polyline6 字符串，
 * 所以这里自己解码，并对两种格式都做兼容。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DIRECTION_LABELS = exports.MANEUVER_DIRECTIONS = exports.ROUTE_CACHE_TTL_MS = exports.ROUTE_TIMEOUT_MS = exports.ROUTE_ENDPOINT = void 0;
exports.decodePolyline6 = decodePolyline6;
exports.parseValhalla = parseValhalla;
exports.fetchWalkingRoute = fetchWalkingRoute;
exports.toRoutePolyline = toRoutePolyline;
exports.routeErrorText = routeErrorText;
const http_1 = require("./http");
exports.ROUTE_ENDPOINT = 'https://valhalla1.openstreetmap.de/route';
exports.ROUTE_TIMEOUT_MS = 6000;
/** 路线缓存有效期：10 分钟 */
exports.ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
/** Valhalla maneuver.type → 简化转向语义（与 Web 版一致） */
exports.MANEUVER_DIRECTIONS = {
    '1': 'start', '2': 'start', '3': 'start',
    '4': 'arrive', '5': 'arrive', '6': 'arrive',
    '7': 'straight', '8': 'straight',
    '9': 'slight-right', '10': 'right', '11': 'sharp-right',
    '12': 'uturn', '13': 'uturn',
    '14': 'sharp-left', '15': 'left', '16': 'slight-left',
    '18': 'right', '19': 'left',
    '20': 'right', '21': 'left',
    '22': 'straight', '23': 'slight-right', '24': 'slight-left',
    '25': 'straight', '26': 'roundabout', '27': 'roundabout',
    '37': 'straight', '38': 'straight', '39': 'straight', '40': 'straight'
};
/** 方向 → 中文（「30 米后左拐」） */
exports.DIRECTION_LABELS = {
    start: '出发',
    straight: '直行',
    'slight-right': '向右前方',
    right: '右拐',
    'sharp-right': '向右大拐',
    'slight-left': '向左前方',
    left: '左拐',
    'sharp-left': '向左大拐',
    uturn: '掉头',
    roundabout: '走环岛',
    arrive: '到达'
};
/** polyline6 解码 → [lon, lat] 数组 */
function decodePolyline6(encoded) {
    const points = [];
    if (encoded.length === 0)
        return points;
    let index = 0;
    let lat = 0;
    let lon = 0;
    const length = encoded.length;
    while (index < length) {
        let shift = 0;
        let result = 0;
        let byte = 0;
        do {
            byte = encoded.charCodeAt(index) - 63;
            index += 1;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20 && index < length);
        lat += (result & 1) ? ~(result >> 1) : (result >> 1);
        shift = 0;
        result = 0;
        byte = 0;
        do {
            byte = encoded.charCodeAt(index) - 63;
            index += 1;
            result |= (byte & 0x1f) << shift;
            shift += 5;
        } while (byte >= 0x20 && index < length);
        lon += (result & 1) ? ~(result >> 1) : (result >> 1);
        points.push([lon / 1e6, lat / 1e6]);
    }
    return points;
}
function readNumber(record, key) {
    const value = record[key];
    if (typeof value === 'number' && isFinite(value))
        return value;
    return NaN;
}
function readString(record, key) {
    const value = record[key];
    return typeof value === 'string' ? value : '';
}
/** 解析 Valhalla 响应（纯函数，fixture 可测） */
function parseValhalla(json) {
    const trip = json['trip'];
    if (typeof trip !== 'object' || trip === null)
        return undefined;
    const legs = trip['legs'];
    if (!Array.isArray(legs) || legs.length === 0)
        return undefined;
    const first = legs[0];
    if (typeof first !== 'object' || first === null)
        return undefined;
    const leg = first;
    const maneuversRaw = leg['maneuvers'];
    if (!Array.isArray(maneuversRaw) || maneuversRaw.length === 0)
        return undefined;
    const points = decodePolyline6(readString(leg, 'shape'));
    const maneuvers = [];
    let cumulative = 0;
    for (let i = 0; i < maneuversRaw.length; i += 1) {
        const raw = maneuversRaw[i];
        if (typeof raw !== 'object' || raw === null)
            continue;
        const maneuver = raw;
        const typeValue = maneuver['type'];
        const typeText = typeof typeValue === 'number' ? String(typeValue) : readString(maneuver, 'type');
        const direction = exports.MANEUVER_DIRECTIONS[typeText] === undefined
            ? 'straight'
            : exports.MANEUVER_DIRECTIONS[typeText];
        const kilometers = readNumber(maneuver, 'length');
        const meters = isFinite(kilometers) ? Math.max(0, Math.round(kilometers * 1000)) : 0;
        const label = exports.DIRECTION_LABELS[direction] === undefined ? '直行' : exports.DIRECTION_LABELS[direction];
        maneuvers.push({
            direction: direction,
            label: label,
            distance: meters,
            cumulative: cumulative
        });
        cumulative += meters;
    }
    const summaryValue = leg['summary'];
    let totalMeters = cumulative;
    if (typeof summaryValue === 'object' && summaryValue !== null) {
        const summary = summaryValue;
        const length = readNumber(summary, 'length');
        if (isFinite(length) && length > 0)
            totalMeters = Math.round(length * 1000);
    }
    const route = {
        distanceMeters: totalMeters,
        maneuvers: maneuvers,
        points: points
    };
    return route;
}
const routeCache = new Map();
function cacheKey(from, to) {
    return from.latitude.toFixed(3) + ',' + from.longitude.toFixed(3) + '->' +
        to.latitude.toFixed(4) + ',' + to.longitude.toFixed(4);
}
/**
 * 取一条步行路线（带 10 分钟缓存）。
 * 失败返回 undefined（调用方退回直线距离 + 方向，不阻塞用户）。
 */
async function fetchWalkingRoute(client, from, to, now) {
    if (!isFinite(from.latitude) || !isFinite(to.latitude))
        return undefined;
    const key = cacheKey(from, to);
    const cached = routeCache.get(key);
    if (cached !== undefined && now - cached.at < exports.ROUTE_CACHE_TTL_MS) {
        return cached.route;
    }
    const body = {
        locations: [
            { lat: from.latitude, lon: from.longitude },
            { lat: to.latitude, lon: to.longitude }
        ],
        costing: 'pedestrian',
        units: 'kilometers',
        shape_format: 'polyline6'
    };
    try {
        const text = await (0, http_1.requestText)(client, {
            url: exports.ROUTE_ENDPOINT,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'Walkaholic-Harmony/0.7 (https://github.com/xiaoqiangch/walkaholic)',
                'Accept': 'application/json'
            },
            body: JSON.stringify(body),
            timeoutMs: exports.ROUTE_TIMEOUT_MS
        });
        const route = parseValhalla((0, http_1.parseJson)(text));
        if (route === undefined)
            return undefined;
        routeCache.set(key, { route: route, at: now });
        return route;
    }
    catch (error) {
        return undefined;
    }
}
/** 转成契约里的 RoutePolyline（store.setRoute 用） */
function toRoutePolyline(route, now) {
    const polyline = {
        points: route.points,
        distanceMeters: route.distanceMeters,
        maneuvers: route.maneuvers,
        fetchedAt: now
    };
    return polyline;
}
/** 路线失败时给用户看的说明 */
function routeErrorText(error) {
    return '没规划到步行路线（只显示直线距离）：' + (0, http_1.errorText)(error);
}
