"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 持久化
 *
 * - 只依赖 contract.KeyValueStore；HarmonyOS 端由 UI 层注入 `@ohos.data.preferences` 的实现
 *   （本文件**不 import 任何 @ohos.***，因此在 Node 里可以直接测试）。
 * - 内存实现 `MemoryKV` 供 Node 测试 / 预览使用。
 * - Profile 存 `walkaholic.profile.v1`；埋惊喜存 `walkaholic.surprises.v1`。
 * - Profile 契约里没有累计里程 / 到达时间 / 动态等运行时字段，
 *   为了成就（km_100）与「本周惊喜值」口径稳定，这里把运行时数据放进同一份 JSON 的 `extras` 字段。
 * - 反序列化全部做 try/catch 容错：坏数据 → 返回 undefined / 空数组，绝不抛给 UI。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemoryKV = exports.SURPRISES_KEY = exports.PROFILE_KEY = void 0;
exports.loadProfile = loadProfile;
exports.saveProfile = saveProfile;
exports.profileFromJson = profileFromJson;
exports.surprisesFromJson = surprisesFromJson;
exports.loadSurprises = loadSurprises;
exports.saveSurprises = saveSurprises;
exports.clearAll = clearAll;
const types_1 = require("./types");
exports.PROFILE_KEY = 'walkaholic.profile.v1';
exports.SURPRISES_KEY = 'walkaholic.surprises.v1';
const SCHEMA_VERSION = 1;
// ============================================================
// KeyValueStore 内存实现（Node 测试 / 纯预览）
// ============================================================
class MemoryKV {
    constructor() {
        this.values = new Map();
    }
    getString(key) {
        return this.values.get(key);
    }
    putString(key, value) {
        this.values.set(key, value);
    }
    delete(key) {
        this.values.delete(key);
    }
    /** 测试辅助：直接读原始 JSON */
    readRaw(key) {
        return this.values.get(key);
    }
    /** 测试辅助：是否存过某个 key */
    has(key) {
        return this.values.has(key);
    }
}
exports.MemoryKV = MemoryKV;
// ============================================================
// 解码工具（唯一的类型断言边界：JSON → Record）
// ============================================================
function isRecord(value) {
    if (typeof value !== 'object' || value === null)
        return false;
    return !Array.isArray(value);
}
function toRecord(value) {
    if (isRecord(value))
        return value;
    return undefined;
}
function readString(record, key, fallback) {
    const value = record[key];
    return typeof value === 'string' ? value : fallback;
}
function readNumber(record, key, fallback) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    return fallback;
}
function readBoolean(record, key, fallback) {
    const value = record[key];
    return typeof value === 'boolean' ? value : fallback;
}
function readArray(record, key) {
    const value = record[key];
    if (Array.isArray(value))
        return value;
    return [];
}
function readStringArray(record, key) {
    const values = readArray(record, key);
    const result = [];
    for (let i = 0; i < values.length; i += 1) {
        const item = values[i];
        if (typeof item === 'string')
            result.push(item);
    }
    return result;
}
function readNumberArray(record, key) {
    const values = readArray(record, key);
    const result = [];
    for (let i = 0; i < values.length; i += 1) {
        const item = values[i];
        if (typeof item === 'number')
            result.push(item);
    }
    return result;
}
function readRarity(value, fallback) {
    switch (value) {
        case 'common': return types_1.Rarity.Common;
        case 'rare': return types_1.Rarity.Rare;
        case 'epic': return types_1.Rarity.Epic;
        case 'hidden': return types_1.Rarity.Hidden;
        default: return fallback;
    }
}
function readArea(value, fallback) {
    switch (value) {
        case 'near': return types_1.Area.Near;
        case 'river': return types_1.Area.River;
        case 'oldtown': return types_1.Area.OldTown;
        default: return fallback;
    }
}
function readPlaceType(value) {
    return value === 'userSurprise' ? 'userSurprise' : 'poi';
}
function decodeGeoPoint(record) {
    const latitude = record['latitude'];
    const longitude = record['longitude'];
    if (typeof latitude !== 'number' || typeof longitude !== 'number')
        return undefined;
    const point = { latitude: latitude, longitude: longitude };
    return point;
}
function decodeMapPoint(record) {
    const point = {
        x: readNumber(record, 'x', 0.5),
        y: readNumber(record, 'y', 0.5)
    };
    return point;
}
function decodeCard(value) {
    const record = toRecord(value);
    if (record === undefined)
        return undefined;
    const placeID = record['placeID'];
    if (typeof placeID !== 'string' || placeID.length === 0)
        return undefined;
    const card = {
        id: readString(record, 'id', 'card-' + placeID),
        placeID: placeID,
        serial: readString(record, 'serial', '0000'),
        collectedAt: readNumber(record, 'collectedAt', 0),
        taskDone: readBoolean(record, 'taskDone', false)
    };
    const photoName = record['photoName'];
    if (typeof photoName === 'string' && photoName.length > 0)
        card.photoName = photoName;
    const photoRemotePath = record['photoRemotePath'];
    if (typeof photoRemotePath === 'string' && photoRemotePath.length > 0) {
        card.photoRemotePath = photoRemotePath;
    }
    // 到达验证凭证（docs/territory.md §四）：照片 EXIF 坐标 + 实测距离
    const photoGpsRecord = toRecord(record['photoGps']);
    if (photoGpsRecord !== undefined) {
        const photoGps = decodeGeoPoint(photoGpsRecord);
        if (photoGps !== undefined)
            card.photoGps = photoGps;
    }
    const photoDistance = record['photoDistance'];
    if (typeof photoDistance === 'number' && isFinite(photoDistance)) {
        card.photoDistance = photoDistance;
    }
    return card;
}
function decodeCards(record) {
    const values = readArray(record, 'cards');
    const cards = [];
    for (let i = 0; i < values.length; i += 1) {
        const card = decodeCard(values[i]);
        if (card !== undefined)
            cards.push(card);
    }
    return cards;
}
function decodeAchievement(value) {
    const record = toRecord(value);
    if (record === undefined)
        return undefined;
    const id = record['id'];
    if (typeof id !== 'string' || id.length === 0)
        return undefined;
    const achievement = {
        id: id,
        name: readString(record, 'name', id),
        icon: readString(record, 'icon', '🏅'),
        detail: readString(record, 'detail', ''),
        target: readNumber(record, 'target', 1),
        progress: readNumber(record, 'progress', 0)
    };
    const unlockedAt = record['unlockedAt'];
    if (typeof unlockedAt === 'number')
        achievement.unlockedAt = unlockedAt;
    return achievement;
}
function decodeAchievements(record) {
    const values = readArray(record, 'achievements');
    const achievements = [];
    for (let i = 0; i < values.length; i += 1) {
        const achievement = decodeAchievement(values[i]);
        if (achievement !== undefined)
            achievements.push(achievement);
    }
    return achievements;
}
function decodeReactions(record) {
    const reactions = { eyes: 0, heart: 0, next: 0 };
    const source = toRecord(record['reactions']);
    if (source !== undefined) {
        const keys = Object.keys(source);
        for (let i = 0; i < keys.length; i += 1) {
            const value = source[keys[i]];
            if (typeof value === 'number')
                reactions[keys[i]] = value;
        }
    }
    return reactions;
}
function decodeReacted(record) {
    const reacted = { eyes: false, heart: false, next: false };
    const source = toRecord(record['reacted']);
    if (source !== undefined) {
        const keys = Object.keys(source);
        for (let i = 0; i < keys.length; i += 1) {
            const value = source[keys[i]];
            if (typeof value === 'boolean')
                reacted[keys[i]] = value;
        }
    }
    return reacted;
}
function decodePost(value) {
    const record = toRecord(value);
    if (record === undefined)
        return undefined;
    const id = record['id'];
    if (typeof id !== 'string' || id.length === 0)
        return undefined;
    const post = {
        id: id,
        authorName: readString(record, 'authorName', ''),
        authorEmoji: readString(record, 'authorEmoji', '🙂'),
        placeName: readString(record, 'placeName', ''),
        categoryEmoji: readString(record, 'categoryEmoji', '📍'),
        rarity: readRarity(readString(record, 'rarity', 'common'), types_1.Rarity.Common),
        caption: readString(record, 'caption', ''),
        createdAt: readNumber(record, 'createdAt', 0),
        reactions: decodeReactions(record),
        reacted: decodeReacted(record),
        isMine: readBoolean(record, 'isMine', false)
    };
    return post;
}
function decodeFeed(record, key) {
    const values = readArray(record, key);
    const posts = [];
    for (let i = 0; i < values.length; i += 1) {
        const post = decodePost(values[i]);
        if (post !== undefined)
            posts.push(post);
    }
    return posts;
}
function decodePlace(value) {
    const record = toRecord(value);
    if (record === undefined)
        return undefined;
    const id = record['id'];
    const name = record['name'];
    if (typeof id !== 'string' || id.length === 0)
        return undefined;
    if (typeof name !== 'string')
        return undefined;
    const mapRecord = toRecord(record['mapPoint']);
    const place = {
        id: id,
        type: readPlaceType(record['type']),
        name: name,
        area: readArea(readString(record, 'area', 'near'), types_1.Area.Near),
        category: readString(record, 'category', '街角'),
        emoji: readString(record, 'emoji', '📍'),
        rarity: readRarity(readString(record, 'rarity', 'common'), types_1.Rarity.Common),
        why: readString(record, 'why', ''),
        task: readString(record, 'task', ''),
        hints: readStringArray(record, 'hints'),
        mapPoint: mapRecord === undefined ? { x: 0.5, y: 0.5 } : decodeMapPoint(mapRecord),
        radiusMeters: readNumber(record, 'radiusMeters', 800),
        source: readString(record, 'source', 'geo')
    };
    const coordinateRecord = toRecord(record['coordinate']);
    if (coordinateRecord !== undefined) {
        const coordinate = decodeGeoPoint(coordinateRecord);
        if (coordinate !== undefined)
            place.coordinate = coordinate;
    }
    const address = record['address'];
    if (typeof address === 'string')
        place.address = address;
    return place;
}
function decodePlaces(record, key) {
    const values = readArray(record, key);
    const places = [];
    for (let i = 0; i < values.length; i += 1) {
        const place = decodePlace(values[i]);
        if (place !== undefined)
            places.push(place);
    }
    return places;
}
function decodeProfile(record) {
    const profile = {
        name: readString(record, 'name', '阿澈'),
        avatarEmoji: readString(record, 'avatarEmoji', '🫥'),
        xp: readNumber(record, 'xp', 0),
        streakDays: readNumber(record, 'streakDays', 0),
        cards: decodeCards(record),
        achievements: decodeAchievements(record),
        weeklySurprise: readNumber(record, 'weeklySurprise', 0),
        weeklyWindowStart: readNumber(record, 'weeklyWindowStart', 0)
    };
    return profile;
}
function decodeScope(value) {
    return value === 'roam' ? types_1.ExploreScope.Roam : types_1.ExploreScope.Walk;
}
function decodeSession(value) {
    const record = toRecord(value);
    if (record === undefined)
        return undefined;
    const placeID = record['placeID'];
    if (typeof placeID !== 'string' || placeID.length === 0)
        return undefined;
    const phaseText = readString(record, 'phase', 'walking');
    let phase = types_1.QuestPhase.Walking;
    if (phaseText === 'idle')
        phase = types_1.QuestPhase.Idle;
    else if (phaseText === 'arrived')
        phase = types_1.QuestPhase.Arrived;
    else if (phaseText === 'revealed')
        phase = types_1.QuestPhase.Revealed;
    else if (phaseText === 'collected')
        phase = types_1.QuestPhase.Collected;
    const totalMeters = readNumber(record, 'totalMeters', 0);
    const session = {
        id: readString(record, 'id', 'quest-' + placeID),
        placeID: placeID,
        startedAt: readNumber(record, 'startedAt', 0),
        totalMeters: totalMeters,
        remainingMeters: readNumber(record, 'remainingMeters', 0),
        phase: phase,
        unlockedHintCount: readNumber(record, 'unlockedHintCount', 1),
        // 老存档没有 scope：按里程兜底推断（与苹果版 ExploreScope.isRoamJourney 一致）
        scope: decodeScope(readString(record, 'scope', (0, types_1.isRoamJourney)(totalMeters) ? 'roam' : 'walk'))
    };
    const targetRecord = toRecord(record['target']);
    if (targetRecord !== undefined) {
        const target = decodeGeoPoint(targetRecord);
        if (target !== undefined)
            session.target = target;
    }
    const currentBearing = record['currentBearing'];
    if (typeof currentBearing === 'number')
        session.currentBearing = currentBearing;
    return session;
}
function decodeExtras(record) {
    const extrasRecord = toRecord(record['extras']);
    if (extrasRecord === undefined) {
        const empty = {
            totalKm: 0,
            boxesOpened: 0,
            walkArrivalTimes: [],
            togetherCount: 0,
            feed: [],
            realPlaces: [],
            consolationPaid: [],
            drawnPlaceIDs: [],
            selectedScope: types_1.ExploreScope.Walk
        };
        return empty;
    }
    const extras = {
        totalKm: readNumber(extrasRecord, 'totalKm', 0),
        boxesOpened: readNumber(extrasRecord, 'boxesOpened', 0),
        walkArrivalTimes: readNumberArray(extrasRecord, 'walkArrivalTimes'),
        togetherCount: readNumber(extrasRecord, 'togetherCount', 0),
        feed: decodeFeed(extrasRecord, 'feed'),
        realPlaces: decodePlaces(extrasRecord, 'realPlaces'),
        consolationPaid: readStringArray(extrasRecord, 'consolationPaid'),
        drawnPlaceIDs: readStringArray(extrasRecord, 'drawnPlaceIDs'),
        selectedScope: decodeScope(readString(extrasRecord, 'selectedScope', 'walk'))
    };
    const lastWalkAt = extrasRecord['lastWalkAt'];
    if (typeof lastWalkAt === 'number')
        extras.lastWalkAt = lastWalkAt;
    const session = decodeSession(extrasRecord['session']);
    if (session !== undefined)
        extras.session = session;
    const currentPlaceRecord = toRecord(extrasRecord['currentPlace']);
    if (currentPlaceRecord !== undefined) {
        const currentPlace = decodePlace(currentPlaceRecord);
        if (currentPlace !== undefined)
            extras.currentPlace = currentPlace;
    }
    const revealSerial = extrasRecord['revealSerial'];
    if (typeof revealSerial === 'string')
        extras.revealSerial = revealSerial;
    const currentCard = decodeCard(extrasRecord['currentCard']);
    if (currentCard !== undefined)
        extras.currentCard = currentCard;
    const togetherCodeSalt = extrasRecord['togetherCodeSalt'];
    if (typeof togetherCodeSalt === 'number' && isFinite(togetherCodeSalt)) {
        extras.togetherCodeSalt = togetherCodeSalt;
    }
    const joinedTogetherCode = extrasRecord['joinedTogetherCode'];
    if (typeof joinedTogetherCode === 'string' && joinedTogetherCode.length > 0) {
        extras.joinedTogetherCode = joinedTogetherCode;
    }
    return extras;
}
// ============================================================
// 对外 API
// ============================================================
/** 读取 profile + extras；没有存档或数据损坏返回 undefined */
function loadProfile(kv) {
    const text = kv.getString(exports.PROFILE_KEY);
    if (text === undefined || text.length === 0)
        return undefined;
    try {
        const parsed = JSON.parse(text);
        const root = toRecord(parsed);
        if (root === undefined)
            return undefined;
        const loaded = {
            profile: decodeProfile(root),
            extras: decodeExtras(root)
        };
        return loaded;
    }
    catch (error) {
        return undefined;
    }
}
function serializableExtras(extras) {
    const copy = {
        totalKm: extras.totalKm,
        boxesOpened: extras.boxesOpened,
        walkArrivalTimes: extras.walkArrivalTimes.slice(),
        togetherCount: extras.togetherCount,
        feed: extras.feed,
        realPlaces: extras.realPlaces,
        consolationPaid: extras.consolationPaid.slice(),
        drawnPlaceIDs: extras.drawnPlaceIDs.slice(),
        selectedScope: extras.selectedScope
    };
    if (extras.lastWalkAt !== undefined)
        copy.lastWalkAt = extras.lastWalkAt;
    if (extras.session !== undefined)
        copy.session = extras.session;
    if (extras.currentPlace !== undefined)
        copy.currentPlace = extras.currentPlace;
    if (extras.revealSerial !== undefined)
        copy.revealSerial = extras.revealSerial;
    if (extras.currentCard !== undefined)
        copy.currentCard = extras.currentCard;
    if (extras.togetherCodeSalt !== undefined)
        copy.togetherCodeSalt = extras.togetherCodeSalt;
    if (extras.joinedTogetherCode !== undefined && extras.joinedTogetherCode.length > 0) {
        copy.joinedTogetherCode = extras.joinedTogetherCode;
    }
    return copy;
}
/** 保存 profile + extras（JSON；写失败静默忽略，不打断 UI） */
function saveProfile(kv, profile, extras) {
    try {
        const root = {
            version: SCHEMA_VERSION,
            name: profile.name,
            avatarEmoji: profile.avatarEmoji,
            xp: profile.xp,
            streakDays: profile.streakDays,
            cards: profile.cards,
            achievements: profile.achievements,
            weeklySurprise: profile.weeklySurprise,
            weeklyWindowStart: profile.weeklyWindowStart,
            extras: serializableExtras(extras)
        };
        kv.putString(exports.PROFILE_KEY, JSON.stringify(root));
    }
    catch (error) {
        /* 持久化失败不影响当前会话 */
    }
}
function decodeSurprise(value) {
    const record = toRecord(value);
    if (record === undefined)
        return undefined;
    const id = record['id'];
    const authorName = record['authorName'];
    if (typeof id !== 'string' || id.length === 0)
        return undefined;
    if (typeof authorName !== 'string')
        return undefined;
    const locationRecord = toRecord(record['location']);
    if (locationRecord === undefined)
        return undefined;
    const location = decodeGeoPoint(locationRecord);
    if (location === undefined)
        return undefined;
    const surprise = {
        id: id,
        authorName: authorName,
        authorEmoji: readString(record, 'authorEmoji', '🙂'),
        location: location,
        areaWord: readString(record, 'areaWord', '附近 · 街角'),
        hints: readStringArray(record, 'hints'),
        photoHash: readString(record, 'photoHash', '0000000000000000'),
        photoUri: readString(record, 'photoUri', ''),
        buriedAt: readNumber(record, 'buriedAt', 0),
        found: readBoolean(record, 'found', false)
    };
    const myPhotoUri = record['myPhotoUri'];
    if (typeof myPhotoUri === 'string')
        surprise.myPhotoUri = myPhotoUri;
    const similarity = record['similarity'];
    if (typeof similarity === 'number')
        surprise.similarity = similarity;
    if (typeof record['message'] === 'string')
        surprise.message = record['message'];
    if (typeof record['radiusMeters'] === 'number')
        surprise.radiusMeters = record['radiusMeters'];
    if (typeof record['seekerPoints'] === 'number')
        surprise.seekerPoints = record['seekerPoints'];
    if (typeof record['authorPoints'] === 'number')
        surprise.authorPoints = record['authorPoints'];
    if (typeof record['finderName'] === 'string')
        surprise.finderName = record['finderName'];
    if (typeof record['foundAt'] === 'number')
        surprise.foundAt = record['foundAt'];
    if (typeof record['finderPhotoUri'] === 'string') {
        surprise.finderPhotoUri = record['finderPhotoUri'];
    }
    if (typeof record['isMine'] === 'boolean')
        surprise.isMine = record['isMine'];
    if (typeof record['isUploaded'] === 'boolean')
        surprise.isUploaded = record['isUploaded'];
    if (typeof record['isRemote'] === 'boolean')
        surprise.isRemote = record['isRemote'];
    return surprise;
}
/**
 * 从「账号同步的整包」里解析 profile + extras（纯函数，不走 KeyValueStore）。
 * 账号服务存的是 Web 版 syncPayload 结构；鸿蒙这边把 extras 也一起存了，
 * 所以从云端恢复的能力与本地存档完全一致。
 */
function profileFromJson(text) {
    try {
        const parsed = JSON.parse(text);
        const root = toRecord(parsed);
        if (root === undefined)
            return undefined;
        const loaded = {
            profile: decodeProfile(root),
            extras: decodeExtras(root)
        };
        return loaded;
    }
    catch (error) {
        return undefined;
    }
}
/** 从 JSON 数组解析埋惊喜（账号恢复用） */
function surprisesFromJson(text) {
    try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed))
            return undefined;
        const result = [];
        for (let i = 0; i < parsed.length; i += 1) {
            const surprise = decodeSurprise(parsed[i]);
            if (surprise !== undefined)
                result.push(surprise);
        }
        return result;
    }
    catch (error) {
        return undefined;
    }
}
/** 读取埋惊喜；没有存档或损坏返回 [] */
function loadSurprises(kv) {
    const text = kv.getString(exports.SURPRISES_KEY);
    if (text === undefined || text.length === 0)
        return [];
    try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed))
            return [];
        const result = [];
        for (let i = 0; i < parsed.length; i += 1) {
            const surprise = decodeSurprise(parsed[i]);
            if (surprise !== undefined)
                result.push(surprise);
        }
        return result;
    }
    catch (error) {
        return [];
    }
}
/** 保存埋惊喜（JSON；写失败静默忽略） */
function saveSurprises(kv, surprises) {
    try {
        kv.putString(exports.SURPRISES_KEY, JSON.stringify(surprises));
    }
    catch (error) {
        /* 持久化失败不影响当前会话 */
    }
}
/** 清空所有本地数据（「清除演示数据」） */
function clearAll(kv) {
    try {
        kv.delete(exports.PROFILE_KEY);
        kv.delete(exports.SURPRISES_KEY);
    }
    catch (error) {
        /* ignore */
    }
}
