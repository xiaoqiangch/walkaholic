"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 演示数据
 *
 * 口径与 Web / iOS 完全一致（design-system §7、DemoData.swift）：
 * xp 4240（Lv.6 黄昏猎人，240/800）、连续 12 天、18 张卡（稀有 7 / 隐藏 1）、
 * 本周惊喜值 305、42.6 km、18 盒、正在走第 3 个盲盒（旧码头边的石阶，剩 480m / 共 1260m）。
 *
 * 说明：为了「本周惊喜值 = 305」在任何时刻打开都稳定，12 次到达覆盖最近 7 个自然日
 * （每天 1 次，含 06:12 与 22:40 各一次），与 DemoData.swift 的修正版一致。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEMO_COLLECTED_PLACE_IDS = exports.DEMO_JOURNEY_PLACE_ID = exports.DEMO_REVEAL_SERIAL = exports.DEMO_ORIGIN = void 0;
exports.demoCards = demoCards;
exports.demoArrivalTimes = demoArrivalTimes;
exports.demoProfile = demoProfile;
exports.demoFeed = demoFeed;
exports.demoExtras = demoExtras;
exports.demoSession = demoSession;
exports.demoSurprises = demoSurprises;
exports.demoState = demoState;
exports.demoPlace = demoPlace;
exports.demoPlaces = demoPlaces;
const types_1 = require("./types");
const catalog_1 = require("./catalog");
const surprise_1 = require("./surprise");
const social_1 = require("./social");
const geo_1 = require("./geo");
/** 演示坐标：上海人民广场（模拟器/无定位时用） */
exports.DEMO_ORIGIN = { latitude: 31.2304, longitude: 121.4737 };
/** 演示态里「正在走」的盲盒编号（design-system §5.4） */
exports.DEMO_REVEAL_SERIAL = '0247';
/** 演示态正在走的地点 */
exports.DEMO_JOURNEY_PLACE_ID = 'river-steps';
/** DemoData.collectedPlaceIDs：18 张已收集 */
exports.DEMO_COLLECTED_PLACE_IDS = [
    // 常见 11
    'river-bench-07', 'river-boardwalk', 'river-carwash',
    'near-store-hotdrink', 'near-swing', 'near-basketball', 'near-library-steps',
    'near-flower-cart', 'old-flower-shop', 'old-chess', 'old-tailor-eave',
    // 稀有 4
    'river-steps', 'river-kites', 'river-bookstore', 'old-watch-repair',
    // 史诗 2
    'river-graffiti', 'old-records',
    // 隐藏 1
    'near-laundromat'
];
const DAY_MS = 86400000;
function pad4(value) {
    let text = String(value);
    while (text.length < 4)
        text = '0' + text;
    return text;
}
/** 本地时间：今天零点往前 daysAgo 天的 hour:minute */
function localDaysAgoAt(now, daysAgo, hour, minute) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - daysAgo);
    date.setHours(hour, minute, 0, 0);
    return date.getTime();
}
/** 演示卡片：18 张，日期取 index + 3 天前（design-system §5.1「已是 3 天前」） */
function demoCards(now) {
    const cards = [];
    for (let index = 0; index < exports.DEMO_COLLECTED_PLACE_IDS.length; index += 1) {
        const placeID = exports.DEMO_COLLECTED_PLACE_IDS[index];
        if ((0, catalog_1.placeByID)(placeID) === undefined)
            continue;
        let hour = 19;
        let minute = 12;
        if (index === 5) {
            hour = 6; // 清晨：解锁 early_bird
        }
        else if (index === 8) {
            hour = 22; // 深夜：解锁 night_owl
            minute = 40;
        }
        const collectedAt = localDaysAgoAt(now, index + 3, hour, minute);
        const card = {
            id: 'demo-card-' + placeID,
            placeID: placeID,
            serial: pad4(101 + (index * 37) % 9000),
            collectedAt: collectedAt,
            taskDone: index % 3 !== 0
        };
        cards.push(card);
    }
    return cards;
}
/** 12 次到达：最近 7 个自然日每天 1 次，含清晨与深夜各一次 */
function demoArrivalTimes(now) {
    const arrivals = [];
    for (let day = 0; day < 12; day += 1) {
        let hour = 19;
        let minute = 12;
        if (day === 5) {
            hour = 6;
        }
        else if (day === 8) {
            hour = 22;
            minute = 40;
        }
        let timestamp = localDaysAgoAt(now, day, hour, minute);
        if (timestamp > now)
            timestamp = now - 60 * 1000;
        arrivals.push(timestamp);
    }
    return arrivals;
}
/** 演示档案（18 张卡 / 12 天 / 4240 xp / 305 周惊喜值） */
function demoProfile(now) {
    const cards = demoCards(now);
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const profile = {
        name: '阿澈',
        avatarEmoji: '🫥',
        xp: 4240,
        streakDays: 12,
        cards: cards,
        achievements: [],
        weeklySurprise: 305,
        weeklyWindowStart: startOfToday.getTime() - 6 * DAY_MS
    };
    return profile;
}
/** 演示动态：本人 2 条置顶 + 好友 4 条 */
function demoFeed(now) {
    return (0, social_1.demoMinePosts)(now, '阿澈').concat((0, social_1.mockPosts)(now));
}
/** 演示运行时数据（里程 / 到达 / 动态） */
function demoExtras(now) {
    const arrivals = demoArrivalTimes(now);
    const extras = {
        totalKm: 42.6,
        boxesOpened: 18,
        walkArrivalTimes: arrivals,
        togetherCount: 0,
        lastWalkAt: arrivals[0],
        feed: demoFeed(now),
        realPlaces: [],
        consolationPaid: [],
        // 演示数据不启用抽盒去重（demoMode 恒为 false，这里只为满足类型）
        drawnPlaceIDs: [],
        selectedScope: types_1.ExploreScope.Walk
    };
    return extras;
}
/** 演示中的「正在走」旅程：总 1260m，已走 780m，剩余 480m，第 1 条线索已解锁 */
function demoSession(now) {
    const session = {
        id: 'demo-quest-3',
        placeID: exports.DEMO_JOURNEY_PLACE_ID,
        startedAt: now - (12 * 60 + 34) * 1000,
        totalMeters: 1260,
        remainingMeters: 480,
        phase: types_1.QuestPhase.Walking,
        unlockedHintCount: 1,
        scope: types_1.ExploreScope.Walk
    };
    return session;
}
function demoSurprise(id, authorName, authorEmoji, anchor, meters, bearing, areaWord, hint, photoHash, photoUri, buriedAt) {
    const location = (0, geo_1.offset)(anchor, meters, bearing);
    const surprise = {
        id: id,
        authorName: authorName,
        authorEmoji: authorEmoji,
        location: location,
        areaWord: areaWord,
        hints: (0, surprise_1.makeClues)(hint),
        photoHash: photoHash,
        photoUri: photoUri,
        buriedAt: buriedAt,
        found: false
    };
    return surprise;
}
/**
 * 预置的「别人埋的惊喜」：
 * 3 条等待中被找到（320m / 540m / 760m，按方位散开）+ 1 条已被别人找到（社区感）。
 */
function demoSurprises(now, origin) {
    const anchor = origin === undefined ? exports.DEMO_ORIGIN : origin;
    const list = [
        demoSurprise('demo-surprise-1', '小满', '🐱', anchor, 320, 24, '静安 · 街角', '往灯最暖的那扇窗走。', '6f4b1d2a9c3e8057', 'surprise-seed-1.jpg', now - 3 * DAY_MS),
        demoSurprise('demo-surprise-2', '阿岛', '🎧', anchor, 540, 118, '河岸 · 桥洞', '找一块回声很大的地方。', 'a1c07f3e5b2d9944', 'surprise-seed-2.jpg', now - 5 * DAY_MS),
        demoSurprise('demo-surprise-3', '77', '🌙', anchor, 760, 300, '附近 · 街口', '找一块很亮的玻璃，里面在转。', '19e8b4d7f6a02c53', 'surprise-seed-3.jpg', now - 8 * DAY_MS),
        {
            id: 'demo-surprise-4',
            authorName: '老陈',
            authorEmoji: '🍜',
            location: (0, geo_1.offset)(anchor, 210, 200),
            areaWord: '老城区 · 街口',
            hints: (0, surprise_1.makeClues)('闻，有热汤的味道。'),
            photoHash: 'c5d2a9f01b6e8374',
            photoUri: 'surprise-seed-4.jpg',
            buriedAt: now - 11 * DAY_MS,
            found: true,
            myPhotoUri: 'surprise-found-1.jpg',
            similarity: 0.78
        }
    ];
    return list;
}
/** 生成完整演示态 */
function demoState(now) {
    const state = {
        profile: demoProfile(now),
        extras: demoExtras(now),
        surprises: demoSurprises(now),
        session: demoSession(now),
        currentPlaceID: exports.DEMO_JOURNEY_PLACE_ID,
        lastKnownOrigin: exports.DEMO_ORIGIN,
        revealSerial: exports.DEMO_REVEAL_SERIAL,
        selectedMood: types_1.Mood.Drift,
        selectedDuration: types_1.WalkDuration.M30,
        selectedArea: undefined
    };
    return state;
}
/** 让演示地点的名称可从 id 还原（图鉴 / 揭晓用） */
function demoPlace(placeID) {
    return (0, catalog_1.placeByID)(placeID);
}
/** 全部内置地点（图鉴用） */
function demoPlaces() {
    return catalog_1.PLACES.slice();
}
