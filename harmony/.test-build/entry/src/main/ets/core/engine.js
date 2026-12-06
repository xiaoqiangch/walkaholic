"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 抽盒引擎
 *
 * 移植自 apple/Shared/Core/BlindBoxEngine.swift：
 * - SplitMix64 种子随机（用 hi/lo 两个 32 位整数模拟 UInt64，避免 ArkTS 不支持 BigInt）
 * - 抽盒权重：常见 70 / 稀有 22 / 史诗 6 / 隐藏 2；隐藏款只在 60 分钟档
 * - 候选逐步放宽：区域 + 避开最近 → 区域 → 不限区域
 * - 心情亲和：命中类别的权重 ×3
 * - 起始距离：15 分钟 300m / 30 分钟 480m / 60 分钟 900m
 * - 卡片编号：seed % 9999 + 1，补足 4 位
 *
 * 说明：RNG 的 64 位状态与 SplitMix64 常量与苹果版一致；
 * 边界采样用「拒绝采样」保证均匀（苹果版用 Swift stdlib 的 Int.random，二者不会逐位相同，
 * 但同一个 seed 在本实现里完全可复现）。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SeededGenerator = void 0;
exports.moodAffinityFor = moodAffinityFor;
exports.placeWeight = placeWeight;
exports.draw = draw;
exports.startMetersFor = startMetersFor;
exports.serial = serial;
exports.weightOf = weightOf;
const types_1 = require("./types");
const catalog_1 = require("./catalog");
const GOLDEN_HI = 0x9E3779B9;
const GOLDEN_LO = 0x7F4A7C15;
const MIX1_HI = 0xBF58476D;
const MIX1_LO = 0x1CE4E5B9;
const MIX2_HI = 0x94D049BB;
const MIX2_LO = 0x133111EB;
function add64(a, b) {
    const loSum = (a.lo >>> 0) + (b.lo >>> 0);
    const lo = loSum >>> 0;
    const carry = loSum >= 4294967296 ? 1 : 0;
    const hi = ((a.hi >>> 0) + (b.hi >>> 0) + carry) >>> 0;
    const result = { hi: hi, lo: lo };
    return result;
}
/** 64 位乘法 mod 2^64（16 位分肢，避免浮点精度问题） */
function mul64(x, y) {
    const x0 = x.lo & 0xFFFF;
    const x1 = (x.lo >>> 16) & 0xFFFF;
    const x2 = x.hi & 0xFFFF;
    const x3 = (x.hi >>> 16) & 0xFFFF;
    const y0 = y.lo & 0xFFFF;
    const y1 = (y.lo >>> 16) & 0xFFFF;
    const y2 = y.hi & 0xFFFF;
    const y3 = (y.hi >>> 16) & 0xFFFF;
    const p0 = x0 * y0;
    const p1 = x0 * y1 + x1 * y0;
    const p2 = x0 * y2 + x1 * y1 + x2 * y0;
    const p3 = x0 * y3 + x1 * y2 + x2 * y1 + x3 * y0;
    const r0 = p0 & 0xFFFF;
    let carry = Math.floor(p0 / 65536);
    let acc = p1 + carry;
    const r1 = acc & 0xFFFF;
    carry = Math.floor(acc / 65536);
    acc = p2 + carry;
    const r2 = acc & 0xFFFF;
    carry = Math.floor(acc / 65536);
    acc = p3 + carry;
    const r3 = acc & 0xFFFF;
    const result = {
        hi: ((r3 << 16) | r2) >>> 0,
        lo: ((r1 << 16) | r0) >>> 0
    };
    return result;
}
function xor64(a, b) {
    const result = {
        hi: (a.hi ^ b.hi) >>> 0,
        lo: (a.lo ^ b.lo) >>> 0
    };
    return result;
}
/** 无符号 64 位右移（仅用于 0…31 位） */
function shr64(x, bits) {
    if (bits <= 0) {
        const same = { hi: x.hi >>> 0, lo: x.lo >>> 0 };
        return same;
    }
    const hi = x.hi >>> bits;
    const lo = ((x.lo >>> bits) | (x.hi << (32 - bits))) >>> 0;
    const result = { hi: hi >>> 0, lo: lo };
    return result;
}
/** 种子 → 64 位状态（与 Swift SeededGenerator.init 一致：seed &+ 常量） */
function seedState(seed) {
    const safe = Math.max(0, Math.floor(seed)) % 9007199254740992;
    const hi = Math.floor(safe / 4294967296) >>> 0;
    const lo = safe >>> 0;
    const raw = { hi: hi, lo: lo };
    const golden = { hi: GOLDEN_HI, lo: GOLDEN_LO };
    return add64(raw, golden);
}
/** 可复现的 SplitMix64 随机数发生器 */
class SeededGenerator {
    constructor(seed) {
        const state = seedState(seed);
        this.stateHi = state.hi;
        this.stateLo = state.lo;
    }
    /** 返回 64 位随机数的低 32 位 */
    nextUint32() {
        const golden = { hi: GOLDEN_HI, lo: GOLDEN_LO };
        const current = { hi: this.stateHi, lo: this.stateLo };
        const nextState = add64(current, golden);
        this.stateHi = nextState.hi;
        this.stateLo = nextState.lo;
        let z = nextState;
        z = xor64(z, shr64(z, 30));
        const mix1 = { hi: MIX1_HI, lo: MIX1_LO };
        z = mul64(z, mix1);
        z = xor64(z, shr64(z, 27));
        const mix2 = { hi: MIX2_HI, lo: MIX2_LO };
        z = mul64(z, mix2);
        z = xor64(z, shr64(z, 31));
        return z.lo >>> 0;
    }
    /** 均匀整数 [0, bound)；拒绝采样避免取模偏差 */
    nextInt(bound) {
        if (bound <= 0)
            return 0;
        const limit = Math.floor(4294967296 / bound) * bound;
        let value = this.nextUint32();
        while (value >= limit) {
            value = this.nextUint32();
        }
        return value % bound;
    }
}
exports.SeededGenerator = SeededGenerator;
// ============================================================
// 心情亲和（BlindBoxEngine.moodAffinity 逐条镜像）
// ============================================================
const MOOD_AFFINITY = new Map();
MOOD_AFFINITY.set('长椅', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('石阶', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('栈道', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('棋盘', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('秋千', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('台阶', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('书店', [types_1.Mood.Drift, types_1.Mood.Discover]);
MOOD_AFFINITY.set('涂鸦墙', [types_1.Mood.Discover]);
MOOD_AFFINITY.set('灯塔', [types_1.Mood.Discover]);
MOOD_AFFINITY.set('唱片店', [types_1.Mood.Drift, types_1.Mood.Discover]);
MOOD_AFFINITY.set('修表摊', [types_1.Mood.Discover]);
MOOD_AFFINITY.set('阳台', [types_1.Mood.Discover]);
MOOD_AFFINITY.set('邮筒', [types_1.Mood.Discover]);
MOOD_AFFINITY.set('水塔', [types_1.Mood.Discover]);
MOOD_AFFINITY.set('咖啡窗口', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('风筝', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('洗车房', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('便利店', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('篮球场', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('三轮车', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('花店', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('馄饨摊', [types_1.Mood.Lively]);
MOOD_AFFINITY.set('裁缝铺', [types_1.Mood.Drift]);
MOOD_AFFINITY.set('洗衣店', [types_1.Mood.Lively]);
/** 该类地点是否被这个心情偏好 */
function moodAffinityFor(category, mood) {
    const moods = MOOD_AFFINITY.get(category);
    if (moods === undefined)
        return false;
    return moods.indexOf(mood) >= 0;
}
/** 单个地点的抽中权重：稀有度基础权重 ×（心情命中 ? 3 : 1） */
function placeWeight(place, mood) {
    const base = Math.max(1, (0, catalog_1.rarityWeight)(place.rarity));
    return moodAffinityFor(place.category, mood) ? base * 3 : base;
}
function eligible(catalog, duration, area, excludeRecent, recentPlaceIDs) {
    return catalog.filter((place) => {
        if (!(0, catalog_1.rarityAvailableIn)(place.rarity, duration))
            return false;
        if (place.radiusMeters > (0, catalog_1.durationRadiusMeters)(duration))
            return false;
        if (area !== undefined && place.area !== area)
            return false;
        if (excludeRecent && recentPlaceIDs.has(place.id))
            return false;
        return true;
    });
}
/**
 * 按心情 / 时长 / 区域抽一个盲盒。候选不足时依次放宽：
 * 区域 + 避开最近 → 区域（允许最近）→ 不限区域。
 */
function draw(params) {
    let candidates = eligible(params.catalog, params.duration, params.area, true, params.recentPlaceIDs);
    if (candidates.length === 0) {
        candidates = eligible(params.catalog, params.duration, params.area, false, params.recentPlaceIDs);
    }
    if (candidates.length === 0) {
        candidates = eligible(params.catalog, params.duration, undefined, false, params.recentPlaceIDs);
    }
    if (candidates.length === 0)
        return undefined;
    const generator = new SeededGenerator(params.seed);
    const weights = candidates.map((place) => placeWeight(place, params.mood));
    let total = 0;
    for (let i = 0; i < weights.length; i += 1) {
        total += weights[i];
    }
    const ticket = generator.nextInt(Math.max(1, total));
    let running = 0;
    let picked = candidates[candidates.length - 1];
    for (let i = 0; i < candidates.length; i += 1) {
        running += weights[i];
        if (ticket < running) {
            picked = candidates[i];
            break;
        }
    }
    const result = {
        place: picked,
        startMeters: (0, catalog_1.durationStartMeters)(params.duration),
        seed: params.seed
    };
    return result;
}
/** 起始距离（米）：15 → 300 / 30 → 480 / 60 → 900 */
function startMetersFor(duration) {
    return (0, catalog_1.durationStartMeters)(duration);
}
/** 卡片编号：4 位数字字符串，如 seed 246 → "0247"（BlindBoxEngine.serial） */
function serial(seed) {
    const safe = Math.max(0, Math.floor(seed));
    const number = (safe % 9999) + 1;
    let text = String(number);
    while (text.length < 4) {
        text = '0' + text;
    }
    return text;
}
/** 稀有度权重表（导出给测试/UI 展示用，避免直接依赖 catalog 的 switch） */
function weightOf(rarity) {
    return (0, catalog_1.rarityWeight)(rarity);
}
