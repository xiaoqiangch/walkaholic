"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 照片感知哈希与埋惊喜
 *
 * 移植自 apple/Shared/Core/Surprise.swift：
 * - 9×8 灰度 → 64 位 dHash（每行相邻像素比较，左 < 右 记 1）
 * - 汉明距离 → similarity = max(0, 1 - dist / 32)
 * - 判定阈值 0.45；评价文案温柔不打击
 *
 * 哈希在字符串里用 16 位十六进制表示（等价于 UInt64），方便 JSON 持久化与 ArkTS 传输。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeDHash = computeDHash;
exports.normalizeHash = normalizeHash;
exports.hammingDistance = hammingDistance;
exports.similarity = similarity;
exports.passes = passes;
exports.demoSimilarity = demoSimilarity;
exports.verdict = verdict;
exports.makeClues = makeClues;
exports.cloneSurprise = cloneSurprise;
exports.isMySurprise = isMySurprise;
exports.publicSurprise = publicSurprise;
exports.exploreSurprises = exploreSurprises;
const types_1 = require("./types");
const geo_1 = require("./geo");
/** 64 位哈希的十六进制字符数 */
const HASH_HEX_LENGTH = 16;
const EMPTY_HASH = '0000000000000000';
function hexValue(char) {
    const code = char.charCodeAt(0);
    if (code >= 48 && code <= 57)
        return code - 48; // 0-9
    if (code >= 97 && code <= 102)
        return code - 87; // a-f
    if (code >= 65 && code <= 70)
        return code - 55; // A-F
    return 0;
}
function toHexDigit(value) {
    const digits = '0123456789abcdef';
    return digits.charAt(value & 0x0F);
}
function bitCount(value) {
    let count = 0;
    let current = value;
    while (current !== 0) {
        current = current & (current - 1);
        count += 1;
    }
    return count;
}
/**
 * 计算 64 位 dHash（8 行 × 8 次比较）。
 * @param gray 灰度像素值，行优先，默认需要 9×8 = 72 个（0…255）
 * @param width 默认 9
 * @param height 默认 8
 * @returns 16 位十六进制字符串；输入不足时返回全 0（与苹果版 guard 一致）
 */
function computeDHash(gray, width = 9, height = 8) {
    const needed = width * height;
    if (gray.length < needed)
        return EMPTY_HASH;
    const nibbles = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let bitIndex = 0;
    for (let row = 0; row < height; row += 1) {
        for (let col = 0; col < width - 1; col += 1) {
            const left = gray[row * width + col];
            const right = gray[row * width + col + 1];
            if (left < right) {
                const nibbleIndex = Math.floor(bitIndex / 4);
                const bitInNibble = bitIndex % 4;
                nibbles[nibbleIndex] = nibbles[nibbleIndex] | (1 << bitInNibble);
            }
            bitIndex += 1;
        }
    }
    let result = '';
    for (let i = HASH_HEX_LENGTH - 1; i >= 0; i -= 1) {
        result += toHexDigit(nibbles[i]);
    }
    return result;
}
/** 把任意字符串规整成 16 位小写十六进制（容错） */
function normalizeHash(value) {
    if (value.length === 0)
        return EMPTY_HASH;
    let normalized = value.toLowerCase();
    if (normalized.length > HASH_HEX_LENGTH) {
        normalized = normalized.substring(0, HASH_HEX_LENGTH);
    }
    while (normalized.length < HASH_HEX_LENGTH) {
        normalized = normalized + '0';
    }
    return normalized;
}
/** 汉明距离（0 = 完全一致，64 = 完全不同） */
function hammingDistance(a, b) {
    const left = normalizeHash(a);
    const right = normalizeHash(b);
    let total = 0;
    for (let i = 0; i < HASH_HEX_LENGTH; i += 1) {
        total += bitCount(hexValue(left.charAt(i)) ^ hexValue(right.charAt(i)));
    }
    return total;
}
/** 相似度 0…1：距离越小越像（32 位差异视为完全不像） */
function similarity(a, b) {
    const distanceBits = hammingDistance(a, b);
    return Math.max(0, 1 - distanceBits / 32);
}
/** 是否达到「找到」的判定阈值 */
function passes(a, b) {
    return similarity(a, b) >= types_1.PHOTO_PASS_THRESHOLD;
}
/**
 * 演示相似度：用寻者照片哈希里的两段 6 bit 拼成 0.55…0.92。
 *
 * 为什么需要它：远端惊喜（别人埋的）本机没有作者原图，服务端也不下发照片。
 * 数值是真随图变的（重拍会变），但来源不是作者原图，所以 UI 必须标注「演示匹配」。
 * 与 iOS `PhotoLibraryService.demoSimilarity` 逐值一致。
 */
function demoSimilarity(finderHash) {
    const normalized = normalizeHash(finderHash);
    let value = 0;
    for (let i = 0; i < HASH_HEX_LENGTH; i += 1) {
        value = value * 16 + hexValue(normalized.charAt(i));
    }
    // 用两个 6 bit 段混合，避免只用低位导致分布集中
    const low = (value % 64) / 63;
    const high = (Math.floor(value / 68719476736) % 64) / 63;
    const mixed = low * 0.65 + high * 0.35;
    return 0.55 + mixed * 0.37;
}
/** 判定文案（温柔，不打击人；与苹果版逐字一致） */
function verdict(value) {
    if (value >= 0.85)
        return '几乎一模一样。你找到了 TA 的视角。';
    if (value >= 0.65)
        return '很像。你站的位置差不多就是那个点。';
    if (value >= 0.45)
        return '有点像。再往那边挪两步会更接近。';
    return '画面不太一样。不过这张也有你自己的意思。';
}
/** 三阶线索：中间一条用作者提示（没有则用通用句），首尾固定，绝不暴露照片内容 */
function makeClues(hint) {
    let middle = '找到能把眼前的画面装进取景框的位置。';
    if (hint !== undefined && hint.length > 0) {
        middle = hint;
    }
    return [
        '有人在这里放下了一张照片。先走近一点。',
        middle,
        '就是这儿。抬手机，拍一张和 TA 一样的。'
    ];
}
/** 深拷贝一颗惊喜（快照/返回值用） */
function cloneSurprise(surprise) {
    const location = {
        latitude: surprise.location.latitude,
        longitude: surprise.location.longitude
    };
    const copy = {
        id: surprise.id,
        authorName: surprise.authorName,
        authorEmoji: surprise.authorEmoji,
        location: location,
        areaWord: surprise.areaWord,
        hints: surprise.hints.slice(),
        photoHash: surprise.photoHash,
        photoUri: surprise.photoUri,
        buriedAt: surprise.buriedAt,
        found: surprise.found
    };
    if (surprise.myPhotoUri !== undefined)
        copy.myPhotoUri = surprise.myPhotoUri;
    if (surprise.similarity !== undefined)
        copy.similarity = surprise.similarity;
    // 扩展字段（与 iOS BuriedSurprise 对齐）
    if (surprise.message !== undefined)
        copy.message = surprise.message;
    if (surprise.radiusMeters !== undefined)
        copy.radiusMeters = surprise.radiusMeters;
    if (surprise.seekerPoints !== undefined)
        copy.seekerPoints = surprise.seekerPoints;
    if (surprise.authorPoints !== undefined)
        copy.authorPoints = surprise.authorPoints;
    if (surprise.finderName !== undefined)
        copy.finderName = surprise.finderName;
    if (surprise.foundAt !== undefined)
        copy.foundAt = surprise.foundAt;
    if (surprise.finderPhotoUri !== undefined)
        copy.finderPhotoUri = surprise.finderPhotoUri;
    if (surprise.isMine !== undefined)
        copy.isMine = surprise.isMine;
    if (surprise.isUploaded !== undefined)
        copy.isUploaded = surprise.isUploaded;
    if (surprise.isRemote !== undefined)
        copy.isRemote = surprise.isRemote;
    return copy;
}
/**
 * 是否是我埋的。
 * 优先看 isMine 标记（改名后也认得出来），没有标记时退回作者名比较（老存档）。
 */
function isMySurprise(surprise, myName) {
    if (surprise.isMine === true)
        return true;
    return surprise.authorName === myName;
}
/**
 * 给 UI 的安全副本：**寻到之前不暴露作者照片 URI**（ADR-007 先拍后看）。
 */
function publicSurprise(surprise) {
    const copy = cloneSurprise(surprise);
    if (!copy.found) {
        copy.photoUri = '';
    }
    return copy;
}
/** 附近可探索的惊喜：未被找到、不是自己埋的，按距离升序 */
function exploreSurprises(surprises, origin, myName, withinMeters) {
    const candidates = surprises.filter((item) => {
        if (item.found)
            return false;
        if (isMySurprise(item, myName))
            return false;
        return (0, geo_1.distance)(origin, item.location) <= withinMeters;
    });
    candidates.sort((a, b) => {
        const da = (0, geo_1.distance)(origin, a.location);
        const db = (0, geo_1.distance)(origin, b.location);
        return da - db;
    });
    return candidates;
}
