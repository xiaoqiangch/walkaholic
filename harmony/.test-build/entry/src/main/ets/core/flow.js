"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 「开一个盲盒」的完整编排
 *
 * 把这条链路固定在 core 里（而不是散在 UI 里），原因：
 *   1. 「Key 下发 → 策展优先 → 三档真实搜索 → 明确失败」是产品红线，
 *      放在纯 TS 里能用 Node 测试守住，UI 只负责展示；
 *   2. 三端（Web / iOS / HarmonyOS）行为必须一致，规则只有一份。
 *
 * 流程：
 *   mapkeys（包内 → Pages → 后台 → 免费源）
 *     → curated pois.json（人工审核，优先）
 *     → 三档放宽真实搜索
 *     → 成功：返回 Place（真实来源 + 真实坐标）
 *     → 失败：返回 SearchOutcome.failReason（**绝不虚构兜底**）
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CURATED_CACHE_AT_KEY = exports.CURATED_CACHE_KEY = void 0;
exports.resetCuratedCache = resetCuratedCache;
exports.loadCuratedPois = loadCuratedPois;
exports.prepareQuest = prepareQuest;
exports.toDataSourceStatus = toDataSourceStatus;
exports.emptyStatus = emptyStatus;
exports.planRoute = planRoute;
exports.defaultAdminBase = defaultAdminBase;
exports.noKeys = noKeys;
const http_1 = require("./http");
const search_1 = require("./search");
const mapkeys_1 = require("./mapkeys");
const search_2 = require("./search");
const route_1 = require("./route");
const http_2 = require("./http");
let curatedCache = undefined;
/** 落盘缓存的 KV 键（6 小时有效期，与内存缓存一致） */
exports.CURATED_CACHE_KEY = 'walkaholic.curated.v1';
exports.CURATED_CACHE_AT_KEY = 'walkaholic.curated.at.v1';
/** 测试辅助：清掉策展缓存 */
function resetCuratedCache() {
    curatedCache = undefined;
}
/**
 * 拉取策展数据（pois.json）。失败返回空数组（静默降级，不影响自动抓取）。
 * 6 小时内复用内存缓存。
 */
async function loadCuratedPois(client, now, kv) {
    if (curatedCache !== undefined && now - curatedCache.at < 6 * 3600 * 1000) {
        return curatedCache.pois;
    }
    // 落盘缓存：内存缓存一重启就没了，而这张表 6 小时才变一次。
    // 以前每次冷启动都要重拉 github.io（国内常年超时 3.5s），抽盒就卡在这儿。
    if (kv !== undefined) {
        try {
            const raw = kv.getString(exports.CURATED_CACHE_KEY);
            if (raw !== undefined) {
                const at = Number(kv.getString(exports.CURATED_CACHE_AT_KEY));
                if (isFinite(at) && now - at >= 0 && now - at < 6 * 3600 * 1000) {
                    const cached = (0, search_1.parseCuratedPois)((0, http_2.parseJson)(raw));
                    curatedCache = { pois: cached, at: at };
                    return cached;
                }
            }
        }
        catch (error) {
            // 缓存坏了就重拉
        }
    }
    try {
        const text = await (0, http_2.requestText)(client, {
            url: search_2.CURATED_URL + '?t=' + String(Math.floor(now / 3600000)),
            method: 'GET',
            timeoutMs: search_2.CURATED_TIMEOUT_MS
        });
        const pois = (0, search_1.parseCuratedPois)((0, http_2.parseJson)(text));
        curatedCache = { pois: pois, at: now };
        if (kv !== undefined && pois.length > 0) {
            try {
                kv.putString(exports.CURATED_CACHE_KEY, text);
                kv.putString(exports.CURATED_CACHE_AT_KEY, String(now));
            }
            catch (error) {
                // 落盘失败不影响本次
            }
        }
        return pois;
    }
    catch (error) {
        curatedCache = { pois: [], at: now };
        return [];
    }
}
/**
 * 抽盒第一步：备好 Key + 策展数据 + 真实地点。
 *
 * 注意：成功时 `place.source` 一定属于 curated/amap/baidu/osm/wiki，
 * 且 `place.coordinate` 一定有值 —— 这是「绝不虚构」的最后一道闸门。
 */
async function prepareQuest(deps, input, random) {
    const nowValue = deps.now();
    // ① 地图 Key 与策展数据**并发**拉取。
    //    以前是串行：Key 最多等 5s（Pages 超时）+ 4s（后台超时），
    //    再等策展 3.5s —— 光准备工作就能吃掉十几秒。两者互不依赖，必须并行。
    const keysPromise = (0, mapkeys_1.loadMapKeys)(deps.http, deps.kv, deps.readBundledKeys, deps.adminBase, nowValue);
    const curatedPromise = loadCuratedPois(deps.http, nowValue, deps.kv);
    const keyResult = await keysPromise;
    // 策展数据只是「锦上添花」：请求本身已限制在短超时内（见 search.CURATED_TIMEOUT_MS），
    // 拿不到就用空表继续搜，绝不把一次抽盒拖成「等一张可选表」。
    const curated = await curatedPromise;
    // ③ 三档真实搜索（没有初始档位时从 0 开始）
    const startTier = input.startTier === undefined ? 0 : input.startTier;
    const findOptions = {
        scope: input.scope,
        excludedPlaceIDs: input.excludedPlaceIDs,
        moment: input.moment,
        direction: input.direction,
        area: input.area
    };
    let outcome;
    if (startTier >= 1) {
        // 「扩大范围再找」：直接用最宽档重试一次
        outcome = await (0, search_1.findRealPlace)(deps.http, keyResult.keys, curated, input.origin, input.mood, input.duration, random, 60, findOptions);
    }
    else {
        outcome = await (0, search_1.findRealPlace)(deps.http, keyResult.keys, curated, input.origin, input.mood, input.duration, random, 40, findOptions);
    }
    const result = {
        failReason: outcome.failReason,
        reports: outcome.reports,
        tier: outcome.tier,
        poolSize: outcome.poolSize,
        curatedCount: curated.length,
        keys: keyResult.keys,
        keySource: keyResult.source
    };
    if (outcome.place !== undefined)
        result.place = outcome.place;
    return result;
}
/** 把 Key 下发结果转成 UI 展示用的数据源状态 */
function toDataSourceStatus(keySource, keys, reports, now, curatedCount) {
    const status = {
        keySource: keySource,
        amapReady: keys.amap.length > 0,
        baiduReady: keys.baidu.length > 0,
        amapMask: (0, mapkeys_1.maskKey)(keys.amap),
        baiduMask: (0, mapkeys_1.maskKey)(keys.baidu),
        reports: reports,
        checkedAt: now,
        curatedCount: curatedCount
    };
    return status;
}
/** 空的数据源状态 */
function emptyStatus(now) {
    const status = {
        keySource: 'none',
        amapReady: false,
        baiduReady: false,
        amapMask: '',
        baiduMask: '',
        reports: [],
        checkedAt: now,
        curatedCount: 0
    };
    return status;
}
/**
 * 规划步行路线（迷雾路径用）。失败返回 undefined，UI 退回「直线距离 + 方向」。
 */
async function planRoute(deps, from, to) {
    const route = await (0, route_1.fetchWalkingRoute)(deps.http, from, to, deps.now());
    if (route === undefined)
        return undefined;
    return (0, route_1.toRoutePolyline)(route, deps.now());
}
/** 默认依赖里的后台地址（与 mapkeys 保持一致） */
function defaultAdminBase() {
    return mapkeys_1.ADMIN_BASE_DEFAULT;
}
/** 空 Key（测试/降级用） */
function noKeys() {
    return (0, http_1.emptyKeys)();
}
