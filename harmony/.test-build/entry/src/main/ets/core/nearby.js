"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 附近兴趣点发现
 *
 * 用途：图鉴「附近的兴趣点」区块。把多数据源 POI 列表转成 Place，
 * 供 UI 展示「未知用 ? + 类别 + 距离」并支持点击开始探索。
 *
 * 产品红线（与 parity.md 一致）：
 *   1. 只用真实数据源（amap/baidu/osm/wiki），**绝不虚构**；
 *   2. 名称在到达前不得出现在 UI 上 —— 由 UI 用 maskPlaceForWalking 的语义处理，
 *      本模块只负责「提供脏数据之外的合法 Place」；
 *   3. 坐标必须真实可用，否则不进列表。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.NEARBY_SCAN_LIMIT = exports.NEARBY_SCAN_RADIUS = void 0;
exports.discoverNearbyPlaces = discoverNearbyPlaces;
const types_1 = require("./types");
const catalog_1 = require("./catalog");
const providers_1 = require("./providers");
const mapkeys_1 = require("./mapkeys");
const parity_1 = require("./parity");
const geo_1 = require("./geo");
/** 默认扫描半径（米）与条数上限 */
exports.NEARBY_SCAN_RADIUS = 1800;
exports.NEARBY_SCAN_LIMIT = 24;
/**
 * 检索附近的真实兴趣点，转成 Place 列表。
 *
 * 失败时返回 failed = true 且 places 为空 —— 调用方必须显式展示失败，
 * 不允许用演示地点填充（这就是「绝不虚构兜底」）。
 */
async function discoverNearbyPlaces(deps, origin, options) {
    const nowValue = deps.now();
    const radius = options?.radiusMeters === undefined
        ? exports.NEARBY_SCAN_RADIUS
        : options.radiusMeters;
    const limit = options?.limit === undefined ? exports.NEARBY_SCAN_LIMIT : options.limit;
    const mood = options?.mood === undefined ? types_1.Mood.Drift : options.mood;
    const duration = options?.duration === undefined
        ? types_1.WalkDuration.M30
        : options.duration;
    const empty = {
        places: [],
        reports: [],
        keySource: 'none',
        failed: true
    };
    if (!isFinite(origin.latitude) || !isFinite(origin.longitude)) {
        return empty;
    }
    // ① 地图 Key（包内 → Pages → 后台 → 免费源）
    let keys = undefined;
    let keySource = 'none';
    try {
        const keyResult = await (0, mapkeys_1.loadMapKeys)(deps.http, deps.kv, deps.readBundledKeys, deps.adminBase, nowValue);
        keys = keyResult.keys;
        keySource = keyResult.source;
    }
    catch (err) {
        // Key 全失败也别放弃：osm / wiki 是免 Key 源，还能给出真实地点
        return empty;
    }
    if (keys === undefined) {
        return empty;
    }
    // ② 多源并发检索
    let candidates = [];
    let reports = [];
    try {
        const result = await (0, providers_1.nearby)(deps.http, keys, {
            latitude: origin.latitude,
            longitude: origin.longitude,
            radiusMeters: radius,
            limit: limit
        });
        candidates = result.candidates;
        reports = result.reports;
    }
    catch (err) {
        const failed = {
            places: [],
            reports: reports,
            keySource: keySource,
            failed: true
        };
        return failed;
    }
    // ③ 候选 → Place（只接受有真实坐标的）
    const startMeters = (0, catalog_1.durationStartMeters)(duration);
    const places = [];
    for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i];
        if (!isFinite(candidate.latitude) || !isFinite(candidate.longitude)) {
            continue;
        }
        if (candidate.name === undefined || candidate.name.length === 0) {
            continue;
        }
        // 300 米以内的点不进「附近的兴趣点」：开门就到的地方没有探索价值
        // （与抽盒的 MIN_PLACE_DISTANCE_METERS 同一口径，见 parity.md §2）
        if ((0, geo_1.distance)(origin, {
            latitude: candidate.latitude,
            longitude: candidate.longitude
        }) < parity_1.MIN_PLACE_DISTANCE_METERS) {
            continue;
        }
        try {
            const place = (0, catalog_1.makeRealPlace)({
                id: candidate.id,
                name: candidate.name,
                coordinate: {
                    latitude: candidate.latitude,
                    longitude: candidate.longitude
                },
                category: (0, catalog_1.realCategoryFromKey)(candidate.category),
                source: candidate.source,
                address: candidate.address
            }, origin, mood, new Date(nowValue).getHours(), startMeters);
            if (candidate.photoUrl !== undefined)
                place.photoUrl = candidate.photoUrl;
            if (candidate.photoCredit !== undefined)
                place.photoCredit = candidate.photoCredit;
            places.push(place);
        }
        catch (err) {
            // 单条转换失败不影响其余
        }
    }
    const outcome = {
        places: places,
        reports: reports,
        keySource: keySource,
        failed: places.length === 0
    };
    return outcome;
}
