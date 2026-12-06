"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 地理计算
 *
 * 移植自 apple/Shared/Core/Geo.swift（Haversine 距离 / 方位角 / 按方位偏移 / 八方向 / 箭头）。
 * 全部为纯函数，不依赖 @ohos.*，可在 Node 中直接测试。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.EARTH_RADIUS_METERS = void 0;
exports.distance = distance;
exports.normalizeDegrees = normalizeDegrees;
exports.normalizeSignedDegrees = normalizeSignedDegrees;
exports.bearing = bearing;
exports.offset = offset;
exports.compassLabel = compassLabel;
exports.arrow = arrow;
exports.outOfChina = outOfChina;
exports.wgs84ToGcj02 = wgs84ToGcj02;
exports.gcj02ToWgs84 = gcj02ToWgs84;
exports.gcj02ToBd09 = gcj02ToBd09;
exports.bd09ToGcj02 = bd09ToGcj02;
exports.wgs84ToBd09 = wgs84ToBd09;
exports.bd09ToWgs84 = bd09ToWgs84;
/** 地球平均半径（米），与苹果版 GeoMath.earthRadius 一致 */
exports.EARTH_RADIUS_METERS = 6371000;
const PI = Math.PI;
const DEG_TO_RAD = PI / 180;
const RAD_TO_DEG = 180 / PI;
/** 两点间距离（米），Haversine 公式 */
function distance(from, to) {
    const lat1 = from.latitude * DEG_TO_RAD;
    const lat2 = to.latitude * DEG_TO_RAD;
    const dLat = (to.latitude - from.latitude) * DEG_TO_RAD;
    const dLon = (to.longitude - from.longitude) * DEG_TO_RAD;
    const sinLat = Math.sin(dLat / 2);
    const sinLon = Math.sin(dLon / 2);
    const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    return exports.EARTH_RADIUS_METERS * c;
}
/** 把任意角度归一化到 [0, 360) */
function normalizeDegrees(degrees) {
    const value = degrees % 360;
    return value < 0 ? value + 360 : value;
}
/**
 * 把角度归一化到 (-180, 180]。
 * 用于「旋转量」（指北针、朝向扇形）：-359° 和 +1° 是同一个朝向，
 * 但直接拿 -up 算会得到 -359，看起来像转了一整圈。
 */
function normalizeSignedDegrees(degrees) {
    let value = degrees % 360;
    if (value > 180)
        value -= 360;
    if (value <= -180)
        value += 360;
    return value;
}
/** 从 origin 指向 target 的方位角（度）。0 = 正北，90 = 正东 */
function bearing(from, to) {
    const lat1 = from.latitude * DEG_TO_RAD;
    const lat2 = to.latitude * DEG_TO_RAD;
    const dLon = (to.longitude - from.longitude) * DEG_TO_RAD;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return normalizeDegrees(Math.atan2(y, x) * RAD_TO_DEG);
}
/** 从 origin 出发、沿 bearingDegrees 走 meters 米后的坐标 */
function offset(from, meters, bearingDegrees) {
    const angular = meters / exports.EARTH_RADIUS_METERS;
    const rad = bearingDegrees * DEG_TO_RAD;
    const lat1 = from.latitude * DEG_TO_RAD;
    const lon1 = from.longitude * DEG_TO_RAD;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(rad));
    const lon2 = lon1 + Math.atan2(Math.sin(rad) * Math.sin(angular) * Math.cos(lat1), Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2));
    const result = {
        latitude: lat2 * RAD_TO_DEG,
        longitude: lon2 * RAD_TO_DEG
    };
    return result;
}
/** 方位角 → 八方向文字（用于「往北走」这类文案） */
function compassLabel(degrees) {
    const normalized = normalizeDegrees(degrees);
    if (normalized >= 337.5 || normalized < 22.5)
        return '北';
    if (normalized < 67.5)
        return '东北';
    if (normalized < 112.5)
        return '东';
    if (normalized < 157.5)
        return '东南';
    if (normalized < 202.5)
        return '南';
    if (normalized < 247.5)
        return '西南';
    if (normalized < 292.5)
        return '西';
    return '西北';
}
/** 方位角 → 箭头（绝对方向兜底；相对手机朝向的旋转由 UI 处理） */
function arrow(degrees) {
    const normalized = normalizeDegrees(degrees);
    if (normalized >= 337.5 || normalized < 22.5)
        return '↑';
    if (normalized < 67.5)
        return '↗';
    if (normalized < 112.5)
        return '→';
    if (normalized < 157.5)
        return '↘';
    if (normalized < 202.5)
        return '↓';
    if (normalized < 247.5)
        return '↙';
    if (normalized < 292.5)
        return '←';
    return '↖';
}
// ============================================================
// 坐标系转换（WGS-84 / GCJ-02 / BD-09）
//
// 为什么必须有：高德只吃 GCJ-02、百度只吃 BD-09，而 GPS / OSM / 维基是 WGS-84。
// 直接混用会偏 300–500 米，30 米到达判定直接失效。
// 算法为业界通用实现（GCJ-02 逆算用 3 次迭代），误差 1–3 米。
// 与 prototype/web/providers.js 同名函数逐行一致。
// ============================================================
const GCJ_A = 6378245.0;
const GCJ_EE = 0.00669342162296594323;
/** 粗略判断是否在中国境外（境外不做 GCJ 偏移） */
function outOfChina(latitude, longitude) {
    if (longitude < 72.004 || longitude > 137.8347)
        return true;
    if (latitude < 0.8293 || latitude > 55.8271)
        return true;
    return false;
}
function transformLat(x, y) {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
    ret += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
    return ret;
}
function transformLon(x, y) {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
    ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
    return ret;
}
/** WGS-84 → GCJ-02（发给高德前必须转） */
function wgs84ToGcj02(latitude, longitude) {
    if (outOfChina(latitude, longitude)) {
        return { latitude: latitude, longitude: longitude };
    }
    let dLat = transformLat(longitude - 105.0, latitude - 35.0);
    let dLon = transformLon(longitude - 105.0, latitude - 35.0);
    const radLat = latitude / 180.0 * PI;
    let magic = Math.sin(radLat);
    magic = 1 - GCJ_EE * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic) * PI);
    dLon = (dLon * 180.0) / (GCJ_A / sqrtMagic * Math.cos(radLat) * PI);
    return { latitude: latitude + dLat, longitude: longitude + dLon };
}
/** GCJ-02 → WGS-84（高德返回坐标必须转回来） */
function gcj02ToWgs84(latitude, longitude) {
    if (outOfChina(latitude, longitude)) {
        return { latitude: latitude, longitude: longitude };
    }
    let wgsLat = latitude;
    let wgsLon = longitude;
    for (let i = 0; i < 3; i += 1) {
        const forward = wgs84ToGcj02(wgsLat, wgsLon);
        wgsLat += latitude - forward.latitude;
        wgsLon += longitude - forward.longitude;
    }
    return { latitude: wgsLat, longitude: wgsLon };
}
/** GCJ-02 → BD-09 */
function gcj02ToBd09(latitude, longitude) {
    const x = longitude;
    const y = latitude;
    const z = Math.sqrt(x * x + y * y) + 0.00002 * Math.sin(y * PI * 3000.0 / 180.0);
    const theta = Math.atan2(y, x) + 0.000003 * Math.cos(x * PI * 3000.0 / 180.0);
    return { latitude: z * Math.sin(theta) + 0.006, longitude: z * Math.cos(theta) + 0.0065 };
}
/** BD-09 → GCJ-02 */
function bd09ToGcj02(latitude, longitude) {
    const x = longitude - 0.0065;
    const y = latitude - 0.006;
    const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * PI * 3000.0 / 180.0);
    const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * PI * 3000.0 / 180.0);
    return { latitude: z * Math.sin(theta), longitude: z * Math.cos(theta) };
}
/** WGS-84 → BD-09（发给百度前必须转） */
function wgs84ToBd09(latitude, longitude) {
    const gcj = wgs84ToGcj02(latitude, longitude);
    return gcj02ToBd09(gcj.latitude, gcj.longitude);
}
/** BD-09 → WGS-84（百度返回坐标必须转回来） */
function bd09ToWgs84(latitude, longitude) {
    const gcj = bd09ToGcj02(latitude, longitude);
    return gcj02ToWgs84(gcj.latitude, gcj.longitude);
}
