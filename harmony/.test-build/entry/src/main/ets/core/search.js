"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 真实地点搜索编排（三档放宽）
 *
 * 移植自 prototype/web/app.js 的 `searchAttempt` / `finishReal` / `failSearch`，
 * 严格按 docs/parity.md §1 + §2：
 *
 *   优先：后台策展 pois.json（人工审核过）
 *   其次：多数据源（高德/百度/OSM/维基）
 *   最后：**明确失败面板** —— 绝不虚构兜底
 *
 * 三档放宽只影响「同一批真实数据里挑哪个 / 搜索半径多大」，不改变「是否真实」。
 * 档位越高：半径更大、允许更近、商业 POI 不再被大幅降权。
 *
 * 「够真实但不够格」（软黑名单）的点会先记下，继续往更宽的档位找更好的；
 * 三档都没有更好的，才用它（绝不编造）。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CURATED_CACHE_TTL_MS = exports.CURATED_TIMEOUT_MS = exports.CURATED_URL = void 0;
exports.searchSucceeded = searchSucceeded;
exports.isRealSource = isRealSource;
exports.parseCuratedPois = parseCuratedPois;
exports.curatedToCandidate = curatedToCandidate;
exports.pickCurated = pickCurated;
exports.makeCuratedPlace = makeCuratedPlace;
exports.resetPoolCache = resetPoolCache;
exports.findRealPlace = findRealPlace;
exports.sourceReportLines = sourceReportLines;
exports.searchErrorText = searchErrorText;
const types_1 = require("./types");
const http_1 = require("./http");
const parity_1 = require("./parity");
const providers_1 = require("./providers");
const catalog_1 = require("./catalog");
const moment_1 = require("./moment");
/** 公网策展数据地址（后台导出 → GitHub Pages；与 Web/iOS 三端同源） */
exports.CURATED_URL = 'https://xiaoqiangch.github.io/walkaholic/pois.json';
exports.CURATED_TIMEOUT_MS = 1500;
/** 策展数据缓存有效期：6 小时（人工审核过的数据变化慢） */
exports.CURATED_CACHE_TTL_MS = 6 * 3600 * 1000;
/** 编译期保证 SearchOutcome 至少有一个明确状态 */
function searchSucceeded(outcome) {
    return outcome.place !== undefined;
}
/** 真实来源白名单（任何不在其中的都是 bug，必须拒绝） */
function isRealSource(source) {
    return source === 'curated' || source === 'amap' || source === 'baidu' ||
        source === 'osm' || source === 'wiki';
}
/**
 * 解析后台导出的 pois.json（纯函数）。
 * 结构：{ version, exportedAt, count, pois: [...] }
 * 容错：任何字段缺失都不崩，坐标非法的条目直接丢弃。
 */
function parseCuratedPois(json) {
    const list = [];
    const raw = json['pois'];
    if (!Array.isArray(raw))
        return list;
    for (let i = 0; i < raw.length; i += 1) {
        const item = raw[i];
        if (typeof item !== 'object' || item === null)
            continue;
        const record = item;
        const idValue = record['id'];
        const nameValue = record['name'];
        const latValue = record['lat'];
        const lonValue = record['lon'];
        if (typeof nameValue !== 'string' || nameValue.trim().length === 0)
            continue;
        if (typeof latValue !== 'number' || !isFinite(latValue))
            continue;
        if (typeof lonValue !== 'number' || !isFinite(lonValue))
            continue;
        if (Math.abs(latValue) > 90 || Math.abs(lonValue) > 180)
            continue;
        const poi = {
            id: typeof idValue === 'string' && idValue.length > 0 ? idValue : 'poi-' + String(i),
            name: nameValue.trim(),
            lat: latValue,
            lon: lonValue,
            category: typeof record['category'] === 'string' ? record['category'] : 'plaza'
        };
        if (typeof record['area'] === 'string')
            poi.area = record['area'];
        if (typeof record['address'] === 'string')
            poi.address = record['address'];
        if (typeof record['photoUrl'] === 'string')
            poi.photoUrl = record['photoUrl'];
        if (typeof record['photoCredit'] === 'string')
            poi.photoCredit = record['photoCredit'];
        if (typeof record['summary'] === 'string')
            poi.summary = record['summary'];
        if (typeof record['why'] === 'string')
            poi.why = record['why'];
        if (typeof record['task'] === 'string')
            poi.task = record['task'];
        if (typeof record['emoji'] === 'string')
            poi.emoji = record['emoji'];
        if (typeof record['rarity'] === 'string')
            poi.rarity = record['rarity'];
        const hintsValue = record['hints'];
        if (Array.isArray(hintsValue)) {
            const hints = [];
            for (let h = 0; h < hintsValue.length; h += 1) {
                if (typeof hintsValue[h] === 'string')
                    hints.push(hintsValue[h]);
            }
            if (hints.length > 0)
                poi.hints = hints;
        }
        list.push(poi);
    }
    return list;
}
/** 策展 POI → 候选点（坐标已是 WGS-84，由后台导出时保证） */
function curatedToCandidate(poi) {
    const candidate = {
        id: 'curated-' + poi.id,
        name: poi.name,
        latitude: poi.lat,
        longitude: poi.lon,
        category: poi.category.length > 0 ? poi.category : 'plaza',
        source: 'curated'
    };
    if (poi.address !== undefined)
        candidate.address = poi.address;
    if (poi.photoUrl !== undefined)
        candidate.photoUrl = poi.photoUrl;
    if (poi.photoCredit !== undefined)
        candidate.photoCredit = poi.photoCredit;
    return candidate;
}
/**
 * 策展 POI 优先：在距离窗口内按心情加权挑一个。
 * 策展点已经带 why/task/hints/图片，不需要再生成。
 */
function pickCurated(curated, origin, mood, relax, minDistance, maxDistance, random, direction, excludedPlaceIDs, area) {
    const excluded = (0, parity_1.exclusionKeys)(excludedPlaceIDs);
    const candidates = [];
    for (let i = 0; i < curated.length; i += 1) {
        const poi = curated[i];
        if (!isFinite(poi.lat) || !isFinite(poi.lon))
            continue;
        if (poi.name.trim().length === 0)
            continue;
        // 已经去过的不再抽（这里必须自己过滤：下面 pickCandidate 拿到的是
        // 候选 id `curated-xxx`，而卡片里存的是 `xxx`，不先归一化就永远排除不掉）
        if (excluded.has(poi.id) || excluded.has('curated-' + poi.id) || excluded.has('real-' + poi.id))
            continue;
        candidates.push(curatedToCandidate(poi));
    }
    if (candidates.length === 0)
        return undefined;
    const picked = (0, parity_1.pickCandidate)(candidates, {
        origin: origin,
        mood: mood,
        relax: relax,
        minDistance: minDistance,
        maxDistance: maxDistance,
        random: random,
        direction: direction,
        area: area
    });
    if (picked === undefined)
        return undefined;
    // 找回原始策展对象（保留 why/task/hints 等扩展字段）
    const targetID = picked.candidate.id;
    for (let i = 0; i < curated.length; i += 1) {
        if ('curated-' + curated[i].id === targetID)
            return curated[i];
    }
    return undefined;
}
/** 策展 POI → Place（用后台写的文案，缺字段回退到类别模板） */
function makeCuratedPlace(poi, origin, mood, startMeters) {
    const category = poi.category.length > 0 ? poi.category : 'plaza';
    const base = (0, catalog_1.makeRealPlace)({
        id: poi.id,
        name: poi.name,
        coordinate: { latitude: poi.lat, longitude: poi.lon },
        category: (0, catalog_1.realCategoryFromKey)(category),
        source: 'curated',
        address: poi.address
    }, origin, mood, new Date().getHours(), startMeters);
    // 后台策展数据优先级最高：人工写的 why / task / hints 覆盖模板
    if (poi.why !== undefined && poi.why.length > 0)
        base.why = poi.why;
    if (poi.task !== undefined && poi.task.length > 0)
        base.task = poi.task;
    if (poi.hints !== undefined && poi.hints.length >= 3) {
        base.hints = [poi.hints[0], poi.hints[1], poi.hints[2]];
    }
    if (poi.emoji !== undefined && poi.emoji.length > 0)
        base.emoji = poi.emoji;
    if (poi.photoUrl !== undefined)
        base.photoUrl = poi.photoUrl;
    if (poi.photoCredit !== undefined)
        base.photoCredit = poi.photoCredit;
    if (poi.summary !== undefined)
        base.summary = poi.summary;
    base.source = 'curated';
    if (poi.address !== undefined && poi.address.length > 0)
        base.address = poi.address;
    return base;
}
// ============================================================
// 候选池短时缓存
// ============================================================
/**
 * 同一个人在同一位置连摇几次是很常见的（抽到不喜欢就再抽）。
 * 每次重打一遍 4 个数据源、十几个请求纯属浪费 —— 缓存 90 秒。
 *
 * 键用「位置四舍五入到 ~50 米 + 半径 + 数据源签名」，
 * 所以走了几步、换了半径都会自然失效，不会给过期的地点。
 */
const POOL_CACHE_TTL_MS = 90 * 1000;
let poolCache = new Map();
/** 测试辅助：清空候选池缓存 */
function resetPoolCache() {
    poolCache = new Map();
}
function poolCacheKey(origin, radius, keys) {
    const lat = origin.latitude.toFixed(4);
    const lon = origin.longitude.toFixed(4);
    return lat + ',' + lon + '@' + String(Math.round(radius)) + '/' + keys.amap + '|' + keys.baidu;
}
/** 远程漫游时撒点用的可复现随机数（8 个 0…1） */
function roamRandom(seed) {
    const values = [];
    let state = Math.max(1, Math.floor(seed) % 2147483647);
    for (let i = 0; i < 8; i += 1) {
        state = (state * 1103515245 + 12345) % 2147483648;
        values.push(state / 2147483648);
    }
    return values;
}
/**
 * 跑一档：策展优先 → 多数据源 → 挑一个。
 */
function pickFromPool(pool, reports, curated, origin, mood, duration, relax, random, options, params) {
    const startMeters = walkMeters(duration);
    const moment = options.moment === undefined ? (0, moment_1.currentMoment)() : options.moment;
    const excluded = options.excludedPlaceIDs === undefined ? [] : options.excludedPlaceIDs;
    // 走路去：档位最近距离之上再套一层 300 米硬下限（太近的点没有「抽到」的价值）
    const minDistance = Math.max(parity_1.MIN_PLACE_DISTANCE_METERS, params.minDistance);
    const maxDistance = params.maxDistance;
    // ① 策展数据优先（人工审核过的最可靠；纯本地，不发请求）
    const curatedPick = pickCurated(curated, origin, mood, relax, minDistance, maxDistance, random, options.direction, excluded, options.area);
    if (curatedPick !== undefined) {
        const attempt = {
            place: makeCuratedPlace(curatedPick, origin, mood, startMeters),
            poolSize: curated.length,
            reports: [],
            source: 'curated'
        };
        return attempt;
    }
    const picked = (0, parity_1.pickCandidate)(pool, {
        origin: origin,
        mood: mood,
        relax: relax,
        minDistance: minDistance,
        maxDistance: maxDistance,
        random: random,
        excludedIDs: excluded,
        moment: moment,
        direction: options.direction,
        area: options.area
    });
    if (picked === undefined) {
        const empty = {
            poolSize: pool.length,
            reports: reports,
            source: ''
        };
        return empty;
    }
    const candidate = picked.candidate;
    const coordinate = {
        latitude: candidate.latitude,
        longitude: candidate.longitude
    };
    const place = (0, catalog_1.makeRealPlace)({
        id: candidate.id,
        name: candidate.name,
        coordinate: coordinate,
        category: (0, catalog_1.realCategoryFromKey)(candidate.category),
        source: candidate.source,
        address: candidate.address
    }, origin, mood, new Date().getHours(), startMeters);
    if (candidate.address !== undefined)
        place.address = candidate.address;
    if (candidate.photoUrl !== undefined)
        place.photoUrl = candidate.photoUrl;
    if (candidate.photoCredit !== undefined)
        place.photoCredit = candidate.photoCredit;
    const attempt = {
        place: place,
        poolSize: pool.length,
        reports: reports,
        source: candidate.source
    };
    if ((0, parity_1.isDullCandidate)(candidate))
        attempt.dull = place;
    return attempt;
}
/** 远程漫游：撒点取候选（每档环带不同，必须单独请求） */
async function attemptRoamTier(client, keys, curated, origin, mood, duration, relax, random, options) {
    const roam = (0, parity_1.roamRange)(relax);
    const params = {
        relax: relax,
        radiusScale: 1,
        minDistance: roam[0],
        maxDistance: roam[1],
        radius: roam[1]
    };
    const roamResult = await (0, providers_1.roamNearby)(client, keys, origin, relax, 9000, roamRandom(Math.floor(random * 1000000)));
    return pickFromPool(roamResult.candidates, roamResult.reports, curated, origin, mood, duration, relax, random, options, params);
}
/** 旧签名保留：单档（内部先取候选再挑）——给漫游与测试用 */
async function attemptTier(client, keys, curated, origin, mood, duration, relax, random, limit, options, paramsOverride) {
    const params = paramsOverride === undefined ? (0, parity_1.tierParams)(relax, duration) : paramsOverride;
    const startMeters = walkMeters(duration);
    const scope = options.scope === undefined ? types_1.ExploreScope.Walk : options.scope;
    const moment = options.moment === undefined ? (0, moment_1.currentMoment)() : options.moment;
    const excluded = options.excludedPlaceIDs === undefined ? [] : options.excludedPlaceIDs;
    // 漫游的距离窗口来自环带，不来自时长
    const roam = (0, parity_1.roamRange)(relax);
    // 走路去：档位最近距离之上再套一层 300 米硬下限（太近的点没有「抽到」的价值）
    const minDistance = scope === types_1.ExploreScope.Roam
        ? roam[0]
        : Math.max(parity_1.MIN_PLACE_DISTANCE_METERS, params.minDistance);
    const maxDistance = scope === types_1.ExploreScope.Roam ? roam[1] : params.maxDistance;
    // ① 策展数据优先（人工审核过的最可靠）
    const curatedPick = pickCurated(curated, origin, mood, relax, minDistance, maxDistance, random, options.direction, excluded);
    if (curatedPick !== undefined) {
        const attempt = {
            place: makeCuratedPlace(curatedPick, origin, mood, startMeters),
            poolSize: curated.length,
            reports: [],
            source: 'curated'
        };
        return attempt;
    }
    // ② 多数据源：**只发一次请求**（用最宽档的半径），拿回一个大候选池
    let candidates;
    let reports;
    if (scope === types_1.ExploreScope.Roam) {
        const roamResult = await (0, providers_1.roamNearby)(client, keys, origin, relax, 9000, roamRandom(Math.floor(random * 1000000)));
        candidates = roamResult.candidates;
        reports = roamResult.reports;
    }
    else {
        const result = await (0, providers_1.nearby)(client, keys, {
            latitude: origin.latitude,
            longitude: origin.longitude,
            radiusMeters: params.radius,
            limit: limit
        });
        candidates = result.candidates;
        reports = result.reports;
    }
    return pickFromPool(candidates, reports, curated, origin, mood, duration, relax, random, options, params);
}
/** 时长 → 步行米数（与 parity 一致） */
function walkMeters(duration) {
    if (duration === types_1.WalkDuration.M15)
        return 240;
    if (duration === types_1.WalkDuration.M60)
        return 960;
    return 480;
}
/**
 * 主入口：三档放宽地找一个真实地点。
 * @param random 可复现随机数 0…1（测试传固定值）
 * @param options 漫游 / 时段 / 排除已探索 / 候选上限
 */
async function findRealPlace(client, keys, curated, origin, mood, duration, random, limit, options) {
    const activeOptions = options === undefined ? {} : options;
    if (!isFinite(origin.latitude) || !isFinite(origin.longitude)) {
        const invalid = {
            tier: 0,
            poolSize: 0,
            reports: [],
            source: '',
            failReason: 'no-origin'
        };
        return invalid;
    }
    const roam = activeOptions.scope === types_1.ExploreScope.Roam;
    // ============================================================
    // 性能：**整个抽盒过程只发一次网络请求**
    //
    // 旧实现是「三档放宽」各查一次 + 「自动扩范围」再查三次，最坏 6 轮请求，
    // 每轮还要打 4 个数据源、并发翻页/查关键字 —— 这就是「抽个盲盒要等半天」的根因。
    //
    // 现在做法：用**最宽的那一档半径**查一次，拿到一个足够大的候选池，
    // 然后三档 / 扩范围全部在内存里按距离窗口筛（纯计算，微秒级）。
    // 档位越多、半径越大，本地筛的优势越明显。
    // ============================================================
    // 1) 先取候选池
    let pool = [];
    let reports = [];
    let networkFailed = false;
    try {
        if (roam) {
            const roamResult = await (0, providers_1.roamNearby)(client, keys, origin, 1, 9000, roamRandom(Math.floor(random * 1000000)));
            pool = roamResult.candidates;
            reports = roamResult.reports;
        }
        else {
            const widest = (0, parity_1.expandParams)(parity_1.EXPAND_MAX_STEPS, duration);
            const cacheKey = poolCacheKey(origin, widest.radius, keys);
            const cached = poolCache.get(cacheKey);
            if (cached !== undefined && Date.now() - cached.at < POOL_CACHE_TTL_MS) {
                // 90 秒内同一位置：直接用上次的候选池，连摇几次几乎零等待
                pool = cached.pool;
                reports = cached.reports;
            }
            else {
                const result = await (0, providers_1.nearby)(client, keys, {
                    latitude: origin.latitude,
                    longitude: origin.longitude,
                    radiusMeters: widest.radius,
                    limit: Math.max(limit, 60)
                });
                pool = result.candidates;
                reports = result.reports;
                if (pool.length > 0) {
                    poolCache.set(cacheKey, { at: Date.now(), pool: pool, reports: reports });
                }
            }
        }
    }
    catch (error) {
        networkFailed = true;
    }
    const poolSize = pool.length;
    // 2) 三档放宽：全部本地
    const tierCount = roam ? 2 : 3;
    let dullFallback = undefined;
    for (let tier = 0; tier < tierCount; tier += 1) {
        const params = roam
            ? (0, parity_1.expandParams)(tier, duration)
            : (0, parity_1.tierParams)(tier, duration);
        const attempt = pickFromPool(pool, reports, curated, origin, mood, duration, tier, random, activeOptions, params);
        if (attempt.place !== undefined) {
            if (attempt.dull === undefined) {
                const success = {
                    place: attempt.place,
                    tier: tier,
                    poolSize: attempt.poolSize,
                    reports: attempt.reports,
                    source: attempt.source,
                    failReason: ''
                };
                return success;
            }
            if (dullFallback === undefined)
                dullFallback = attempt.place;
        }
    }
    // 3) 自动扩范围：同一个池子，只放宽距离窗（不再发请求）
    //    顺序放在 dullFallback 之前 —— 近处只有便利店、1 公里外有博物馆时，应该给博物馆。
    if (!roam) {
        for (let step = 1; step <= parity_1.EXPAND_MAX_STEPS; step += 1) {
            const expanded = (0, parity_1.expandParams)(step, duration);
            const attempt = pickFromPool(pool, reports, curated, origin, mood, duration, 2, random, activeOptions, expanded);
            if (attempt.place !== undefined) {
                const success = {
                    place: attempt.place,
                    tier: 2,
                    poolSize: attempt.poolSize,
                    reports: attempt.reports,
                    source: attempt.source,
                    failReason: ''
                };
                return success;
            }
        }
    }
    // 4) 扩范围也没找到 → 退回「真实但不够格」的地点（绝不编造）
    if (dullFallback !== undefined) {
        const fallback = {
            place: dullFallback,
            tier: tierCount - 1,
            poolSize: poolSize,
            reports: reports,
            source: dullFallback.source,
            failReason: ''
        };
        return fallback;
    }
    const failed = {
        tier: tierCount - 1,
        poolSize: poolSize,
        reports: reports,
        source: '',
        failReason: networkFailed && poolSize === 0 ? 'network' : 'no-real-place'
    };
    return failed;
}
/** 失败面板的「每个源失败原因」列表文案 */
function sourceReportLines(reports) {
    const lines = [];
    for (let i = 0; i < reports.length; i += 1) {
        const report = reports[i];
        if (report.ok) {
            lines.push(report.label + '：找到 ' + String(report.count) + ' 个');
        }
        else {
            const reason = report.error.length > 0 ? report.error : '没返回结果';
            lines.push(report.label + '：' + reason);
        }
    }
    return lines;
}
/** 搜索异常的统一包装（UI 层 catch 用） */
function searchErrorText(error) {
    return '找真实地点时出错：' + (0, http_1.errorText)(error);
}
