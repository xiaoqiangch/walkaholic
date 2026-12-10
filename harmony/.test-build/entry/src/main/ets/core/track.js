"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 走路轨迹（个人城市地图的数据层）
 *
 * 移植自 apple/Shared/Core/WalkTrackStore.swift。
 *
 * 为什么要有它：卡片是「平台给的」，走过的路是「我自己留下的」。
 * 把每天的轨迹累积下来，用户就有一份别人拿不走的资产。
 *
 * 存储策略（与 iOS 一致）：
 *   - 只记「移动超过 25 米」的点（GPS 抖动不会画出毛线团），跨天总是记
 *   - 上限 12000 个点，超过就按天抽样压缩（保留每天首尾与均匀采样）
 *   - 落盘在 KeyValueStore，JSON 数组
 *
 * 纯 TypeScript：不 import 任何 @ohos.*，可在 Node 里单测。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WalkTrackStore = exports.MAX_TRACK_SEGMENT_GAP_METERS = exports.CELL_METERS = exports.MIN_SPACING_METERS = exports.MAX_TRACK_POINTS = exports.TRACK_KEY = void 0;
exports.simplifyPoints = simplifyPoints;
exports.splitTrackSegments = splitTrackSegments;
exports.fitGeoProjection = fitGeoProjection;
exports.projectGeoPoint = projectGeoPoint;
exports.trackOpacity = trackOpacity;
const geo_1 = require("./geo");
/** 轨迹存储键（与 profile / surprises 分开，互不影响） */
exports.TRACK_KEY = 'walkaholic.track.v2';
/** 轨迹点上限 */
exports.MAX_TRACK_POINTS = 12000;
/** 相邻采样点的最小间距（米）：小于它就不记 */
exports.MIN_SPACING_METERS = 25;
/** 探索格子边长（米）：用于算「走过多少块地方」 */
exports.CELL_METERS = 200;
/** Do not draw straight connectors across long gaps or GPS relocations. */
exports.MAX_TRACK_SEGMENT_GAP_METERS = 250;
const DAY_MS = 86400000;
function startOfDay(timestamp) {
    const date = new Date(timestamp);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
}
/** 轨迹仓库（内存 + KeyValueStore） */
class WalkTrackStore {
    constructor(kv) {
        this.kv = kv;
        this.points = this.load();
    }
    // ---------- 写入 ----------
    /**
     * 追加一个轨迹点；间距太近会被忽略。返回是否真的记下了。
     * 跨天总是记（用来切分「这一天走过哪」）。
     */
    append(point, at, altitude, accuracy) {
        if (!isFinite(point.latitude) || !isFinite(point.longitude))
            return false;
        const last = this.points.length === 0
            ? undefined
            : this.points[this.points.length - 1];
        if (last !== undefined) {
            const moved = (0, geo_1.distance)({ latitude: last.latitude, longitude: last.longitude }, point);
            const sameDay = startOfDay(last.time) === startOfDay(at);
            if (moved < exports.MIN_SPACING_METERS && sameDay)
                return false;
        }
        const nextPoint = {
            latitude: point.latitude,
            longitude: point.longitude,
            time: at
        };
        if (altitude !== undefined && isFinite(altitude)) {
            nextPoint.altitude = altitude;
        }
        if (accuracy !== undefined && isFinite(accuracy)) {
            nextPoint.accuracy = accuracy;
        }
        this.points.push(nextPoint);
        if (this.points.length > exports.MAX_TRACK_POINTS)
            this.compress();
        this.persist();
        return true;
    }
    clear() {
        this.points = [];
        try {
            this.kv.delete(exports.TRACK_KEY);
        }
        catch (error) {
            /* 清空失败不影响当前会话 */
        }
    }
    // ---------- 读取 ----------
    /** 按天分组（新的在前），每组内按时间升序 */
    days() {
        const buckets = new Map();
        for (let i = 0; i < this.points.length; i += 1) {
            const point = this.points[i];
            const day = startOfDay(point.time);
            const list = buckets.get(day);
            if (list === undefined) {
                buckets.set(day, [point]);
            }
            else {
                list.push(point);
            }
        }
        const result = [];
        const keys = Array.from(buckets.keys());
        for (let i = 0; i < keys.length; i += 1) {
            const list = buckets.get(keys[i]);
            list.sort((a, b) => a.time - b.time);
            result.push({ day: keys[i], points: list });
        }
        result.sort((a, b) => b.day - a.day);
        return result;
    }
    /** 最近 N 天（含今天）的轨迹 */
    recentDays(count, now) {
        const cutoff = startOfDay(now) - (count - 1) * DAY_MS;
        return this.days().filter((entry) => entry.day >= cutoff);
    }
    /** 全部原始点（只读副本） */
    allPoints() {
        return this.points.slice();
    }
    /** 格子 key：200 米一格 */
    static cellKey(point) {
        const latStep = exports.CELL_METERS / 110540;
        const cosLat = Math.cos(point.latitude * Math.PI / 180);
        const lonStep = exports.CELL_METERS / (111320 * Math.max(0.2, cosLat));
        return String(Math.floor(point.latitude / latStep)) + '_' +
            String(Math.floor(point.longitude / lonStep));
    }
    /** 统计（天数 / 里程 / 街区数 / 面积） */
    stats() {
        const cells = new Set();
        const days = new Set();
        let total = 0;
        for (let i = 0; i < this.points.length; i += 1) {
            const point = this.points[i];
            cells.add(WalkTrackStore.cellKey({ latitude: point.latitude, longitude: point.longitude }));
            days.add(startOfDay(point.time));
            if (i > 0) {
                const previous = this.points[i - 1];
                const gap = (0, geo_1.distance)({ latitude: previous.latitude, longitude: previous.longitude }, { latitude: point.latitude, longitude: point.longitude });
                // 缺失或跳点之间不计直线距离，避免把定位漂移当成步行里程。
                if (gap <= exports.MAX_TRACK_SEGMENT_GAP_METERS)
                    total += gap;
            }
        }
        const stats = {
            walkedDayCount: days.size,
            totalMeters: total,
            exploredCellCount: cells.size,
            areaSquareKm: cells.size * (exports.CELL_METERS * exports.CELL_METERS) / 1000000,
            isEmpty: this.points.length === 0
        };
        return stats;
    }
    /**
     * 包围盒（画布归一化用）；没有轨迹返回 undefined。
     * 与 iOS `boundingBox()` 同义。
     */
    boundingBox() {
        if (this.points.length === 0)
            return undefined;
        const first = this.points[0];
        let minLat = first.latitude;
        let maxLat = first.latitude;
        let minLon = first.longitude;
        let maxLon = first.longitude;
        for (let i = 1; i < this.points.length; i += 1) {
            const point = this.points[i];
            if (point.latitude < minLat)
                minLat = point.latitude;
            if (point.latitude > maxLat)
                maxLat = point.latitude;
            if (point.longitude < minLon)
                minLon = point.longitude;
            if (point.longitude > maxLon)
                maxLon = point.longitude;
        }
        const box = {
            minLat: minLat,
            maxLat: maxLat,
            minLon: minLon,
            maxLon: maxLon
        };
        return box;
    }
    // ---------- 落盘 ----------
    persist() {
        try {
            this.kv.putString(exports.TRACK_KEY, JSON.stringify(this.points));
        }
        catch (error) {
            /* 持久化失败不影响当前会话 */
        }
    }
    load() {
        const text = this.kv.getString(exports.TRACK_KEY);
        if (text === undefined || text.length === 0)
            return [];
        try {
            const parsed = JSON.parse(text);
            if (!Array.isArray(parsed))
                return [];
            const result = [];
            for (let i = 0; i < parsed.length; i += 1) {
                const item = parsed[i];
                if (typeof item !== 'object' || item === null)
                    continue;
                const record = item;
                const lat = record['latitude'];
                const lon = record['longitude'];
                const time = record['time'];
                if (typeof lat !== 'number' || typeof lon !== 'number')
                    continue;
                if (typeof time !== 'number')
                    continue;
                if (!isFinite(lat) || !isFinite(lon))
                    continue;
                const point = { latitude: lat, longitude: lon, time: time };
                const alt = record['altitude'];
                if (typeof alt === 'number' && isFinite(alt))
                    point.altitude = alt;
                const acc = record['accuracy'];
                if (typeof acc === 'number' && isFinite(acc))
                    point.accuracy = acc;
                result.push(point);
            }
            return result;
        }
        catch (error) {
            return [];
        }
    }
    /**
     * 超过上限：按天均匀抽样，保留每天首尾
     * （否则地图上的线会断成一截一截）。
     */
    compress() {
        const buckets = new Map();
        for (let i = 0; i < this.points.length; i += 1) {
            const point = this.points[i];
            const day = startOfDay(point.time);
            const list = buckets.get(day);
            if (list === undefined) {
                buckets.set(day, [point]);
            }
            else {
                list.push(point);
            }
        }
        const dayCount = Math.max(1, buckets.size);
        const keepPerDay = Math.max(40, Math.floor(exports.MAX_TRACK_POINTS / dayCount));
        const kept = [];
        const keys = Array.from(buckets.keys());
        for (let d = 0; d < keys.length; d += 1) {
            const list = buckets.get(keys[d]);
            if (list.length <= keepPerDay) {
                for (let i = 0; i < list.length; i += 1)
                    kept.push(list[i]);
                continue;
            }
            const stride = list.length / keepPerDay;
            for (let i = 0; i < keepPerDay; i += 1) {
                kept.push(list[Math.min(list.length - 1, Math.floor(i * stride))]);
            }
            const last = list[list.length - 1];
            const tail = kept[kept.length - 1];
            if (tail.latitude !== last.latitude || tail.longitude !== last.longitude)
                kept.push(last);
        }
        kept.sort((a, b) => a.time - b.time);
        this.points = kept;
    }
}
exports.WalkTrackStore = WalkTrackStore;
/**
 * 抽稀：把点等距采样到 limit 个（画布画几千个点会卡）。
 * 保留首尾，保证线不断。
 */
function simplifyPoints(points, limit) {
    if (points.length <= limit)
        return points.slice();
    if (limit <= 1)
        return points.slice(0, 1);
    const step = points.length / limit;
    const out = [];
    for (let i = 0; i < limit; i += 1) {
        const point = points[Math.min(points.length - 1, Math.floor(i * step))];
        out.push({ latitude: point.latitude, longitude: point.longitude });
    }
    const last = points[points.length - 1];
    const tail = out[out.length - 1];
    if (tail.latitude !== last.latitude || tail.longitude !== last.longitude)
        out.push(last);
    return out;
}
/** Split a trace where a straight connector would misrepresent a missing path. */
function splitTrackSegments(points, maxGapMeters = exports.MAX_TRACK_SEGMENT_GAP_METERS) {
    const segments = [];
    let segment = [];
    for (let i = 0; i < points.length; i += 1) {
        const point = points[i];
        const previous = segment.length === 0 ? undefined : segment[segment.length - 1];
        if (previous !== undefined && (0, geo_1.distance)(previous, point) > maxGapMeters) {
            if (segment.length > 0)
                segments.push(segment);
            segment = [];
        }
        segment.push(point);
    }
    if (segment.length > 0)
        segments.push(segment);
    return segments;
}
/** Fit a local equirectangular projection while preserving real-world aspect ratio. */
function fitGeoProjection(points, width, height, padding = 18, minimumSpanMeters = 1200) {
    if (points.length === 0 || width <= padding * 2 || height <= padding * 2)
        return undefined;
    const first = points[0];
    if (!isFinite(first.latitude) || !isFinite(first.longitude))
        return undefined;
    let minLat = first.latitude;
    let maxLat = first.latitude;
    let minLon = first.longitude;
    let maxLon = first.longitude;
    for (let i = 1; i < points.length; i += 1) {
        const point = points[i];
        if (!isFinite(point.latitude) || !isFinite(point.longitude))
            continue;
        minLat = Math.min(minLat, point.latitude);
        maxLat = Math.max(maxLat, point.latitude);
        minLon = Math.min(minLon, point.longitude);
        maxLon = Math.max(maxLon, point.longitude);
    }
    const centerLatitude = (minLat + maxLat) / 2;
    const centerLongitude = (minLon + maxLon) / 2;
    const metersPerLongitude = 111320 * Math.max(0.2, Math.cos(centerLatitude * Math.PI / 180));
    const minX = (minLon - centerLongitude) * metersPerLongitude;
    const maxX = (maxLon - centerLongitude) * metersPerLongitude;
    const minY = (minLat - centerLatitude) * 110540;
    const maxY = (maxLat - centerLatitude) * 110540;
    const spanX = Math.max(minimumSpanMeters, (maxX - minX) * 1.35);
    const spanY = Math.max(minimumSpanMeters, (maxY - minY) * 1.35);
    const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
    return {
        centerLatitude: centerLatitude,
        centerLongitude: centerLongitude,
        scale: scale,
        offsetX: width / 2 - (minX + maxX) / 2 * scale,
        offsetY: height / 2 + (minY + maxY) / 2 * scale
    };
}
/** Project a WGS-84 coordinate into the fitted city-map canvas. */
function projectGeoPoint(point, projection) {
    const metersPerLongitude = 111320 * Math.max(0.2, Math.cos(projection.centerLatitude * Math.PI / 180));
    return {
        x: projection.offsetX +
            (point.longitude - projection.centerLongitude) * metersPerLongitude * projection.scale,
        y: projection.offsetY -
            (point.latitude - projection.centerLatitude) * 110540 * projection.scale
    };
}
/** 越新的轨迹越亮；最多衰减到 0.22，保证旧轨迹还看得见（与 iOS CityMapView 一致） */
function trackOpacity(rank) {
    const value = 0.9 - rank * 0.06;
    return value < 0.22 ? 0.22 : value;
}
