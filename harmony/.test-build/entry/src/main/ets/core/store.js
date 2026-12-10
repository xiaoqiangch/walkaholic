"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 全局编排 Store
 *
 * 对应 apple/Shared/Core/WalkaholicStore.swift，但遵循 harmony 的 core/contract.ts：
 * - UI 只通过 `getStore()` 访问；`snapshot()` 同步返回只读快照（浅拷贝数组/对象）
 * - 状态变更 → 保存到注入的 KeyValueStore（profile + surprises）
 * - 保密：到达前 snapshot / 返回值里不出现当前目的地名称（含图鉴地点库里的那一条）
 * - 埋惊喜：埋下 +30、寻到者 +80、作者 +40、未中 +10（每颗只发一次，不能找自己埋的）
 *
 * 额外导出：
 * - `initStore(kv)` / `getStore()`：UI 唯一入口（Lead 约定）
 * - `registerPlaces(places)`：UI 的真实 POI 服务找到地点后注册进来，
 *   snapshot.places 会包含它们，抽盒也可能抽到（`source = 'osm' | 'apple' | 'geo'`）
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.storeProvider = exports.WalkaholicStore = void 0;
exports.isRealPlaceSource = isRealPlaceSource;
exports.initStore = initStore;
exports.getStore = getStore;
exports.getStoreInstance = getStoreInstance;
exports.setNearbyPlaces = setNearbyPlaces;
exports.registerPlaces = registerPlaces;
exports.placeNameLeaks = placeNameLeaks;
exports.scrubPlaceHints = scrubPlaceHints;
const geo_1 = require("./geo");
const parity_1 = require("./parity");
const types_1 = require("./types");
const catalog_1 = require("./catalog");
const engine_1 = require("./engine");
const session_1 = require("./session");
const surprise_1 = require("./surprise");
const achievements_1 = require("./achievements");
const demo_1 = require("./demo");
const social_1 = require("./social");
const persistence_1 = require("./persistence");
const receipts_1 = require("./receipts");
const track_1 = require("./track");
const DAY_MS = 86400000;
/** 附近可探索惊喜的最大半径（米） */
const EXPLORE_RADIUS_METERS = 5000;
/** 演示惊喜重定位：只在「仍锚在演示点」时做一次 */
const DEMO_RELOCATION_OFFSETS_METERS = [320, 540, 760];
const DEMO_RELOCATION_BEARINGS = [24, 118, 300];
// ============================================================
// 拷贝工具（快照必须浅拷贝，避免 UI 持有内部可变引用）
// ============================================================
function cloneGeoPoint(point) {
    const copy = { latitude: point.latitude, longitude: point.longitude };
    return copy;
}
function cloneCard(card) {
    const copy = {
        id: card.id,
        placeID: card.placeID,
        serial: card.serial,
        collectedAt: card.collectedAt,
        taskDone: card.taskDone
    };
    if (card.photoName !== undefined)
        copy.photoName = card.photoName;
    if (card.photoRemotePath !== undefined)
        copy.photoRemotePath = card.photoRemotePath;
    return copy;
}
function cloneCards(cards) {
    return cards.map((card) => cloneCard(card));
}
function cloneAchievements(list) {
    return list.map((item) => {
        const copy = {
            id: item.id,
            name: item.name,
            icon: item.icon,
            detail: item.detail,
            target: item.target,
            progress: item.progress
        };
        if (item.unlockedAt !== undefined)
            copy.unlockedAt = item.unlockedAt;
        return copy;
    });
}
function cloneProfile(profile) {
    const copy = {
        name: profile.name,
        avatarEmoji: profile.avatarEmoji,
        xp: profile.xp,
        streakDays: profile.streakDays,
        cards: cloneCards(profile.cards),
        achievements: cloneAchievements(profile.achievements),
        weeklySurprise: profile.weeklySurprise,
        weeklyWindowStart: profile.weeklyWindowStart
    };
    return copy;
}
function startOfDay(timestamp) {
    const date = new Date(timestamp);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
}
/** 空的数据源状态（还没搜索过） */
function emptyDataSourceStatus() {
    const status = {
        keySource: 'none',
        amapReady: false,
        baiduReady: false,
        amapMask: '',
        baiduMask: '',
        reports: [],
        checkedAt: 0,
        curatedCount: 0
    };
    return status;
}
// ============================================================
// Store 实现
// ============================================================
class WalkaholicStore {
    /**
     * @param kv 平台 KV
     * @param testSeed **仅供单元测试**：播种演示态档案。
     *        app 运行时永远是 false —— 产品红线禁止任何虚构地点。
     */
    constructor(kv, testSeed = false) {
        /** 上次定位的时间戳（用于判断「最近定位」是否还新鲜） */
        this.lastKnownOriginAt = 0;
        this.kv = kv;
        this.selectedMoodValue = types_1.Mood.Drift;
        this.selectedDurationValue = types_1.WalkDuration.M30;
        this.selectedAreaValue = undefined;
        this.selectedScopeValue = types_1.ExploreScope.Walk;
        // 产品红线：**任何虚构 / 演示地点都不允许出现在 app 里**。
        // 因此 demoMode 永远为 false，下面也不再播种任何演示档案。
        this.demoModeValue = false;
        this.routeValue = undefined;
        this.dataSourceValue = emptyDataSourceStatus();
        this.nearbyPlacesValue = [];
        this.drawCounter = 0;
        this.surpriseCounter = 0;
        this.seedSurprisesRebased = false;
        this.sessionValue = undefined;
        this.currentPlaceValue = undefined;
        this.currentCardValue = undefined;
        this.revealSerialValue = undefined;
        this.currentPlaceValue = undefined;
        this.receiptStore = new receipts_1.SurpriseReceiptStore(kv);
        this.trackStore = new track_1.WalkTrackStore(kv);
        const now = Date.now();
        const loaded = (0, persistence_1.loadProfile)(kv);
        const demo = (0, demo_1.demoState)(now);
        if (loaded !== undefined) {
            this.profile = loaded.profile;
            this.extras = loaded.extras;
            // 契约外：恢复上次旅程（原型重启后仍能回到旅程页 / 揭晓页）
            this.sessionValue = loaded.extras.session;
            this.currentPlaceValue = loaded.extras.currentPlace;
            this.revealSerialValue = loaded.extras.revealSerial;
            this.currentCardValue = loaded.extras.currentCard;
            this.selectedScopeValue = loaded.extras.selectedScope;
            // 老存档里可能带着虚构地点的旅程（早期版本的演示态）：
            // 一旦 currentPlace 不是真实来源，就整段丢掉，绝不显示。
            // 单元测试种子（testSeed）例外，它本来就用内置地点验证契约。
            if (!testSeed && this.currentPlaceValue !== undefined &&
                !isRealPlaceSource(this.currentPlaceValue.source)) {
                this.sessionValue = undefined;
                this.currentPlaceValue = undefined;
                this.currentCardValue = undefined;
                this.revealSerialValue = undefined;
            }
        }
        else if (testSeed) {
            // 单元测试专用：播种演示档案，用来验证「演示态」下的各项契约。
            this.profile = demo.profile;
            this.extras = demo.extras;
            this.sessionValue = demo.session;
            this.currentPlaceValue = (0, catalog_1.placeByID)(demo.currentPlaceID);
            this.revealSerialValue = demo.revealSerial;
            this.selectedMoodValue = demo.selectedMood;
            this.selectedDurationValue = demo.selectedDuration;
            this.selectedAreaValue = demo.selectedArea;
            this.lastKnownOriginValue = cloneGeoPoint(demo.lastKnownOrigin);
            this.demoModeValue = true;
        }
        else {
            // 首次启动（生产）：**绝不播种任何演示/虚构内容** ——
            // 空档案、空动态、空惊喜，一切等真实定位与真实搜索填进来。
            this.profile = emptyProfileFor(now);
            this.extras = emptyExtrasFor();
            this.sessionValue = undefined;
            this.currentPlaceValue = undefined;
            this.revealSerialValue = undefined;
            this.selectedMoodValue = demo.selectedMood;
            this.selectedDurationValue = demo.selectedDuration;
            this.selectedAreaValue = demo.selectedArea;
        }
        this.knownPlaces = this.buildKnownPlaces();
        this.feed = this.buildFeed(now);
        const surprisesRaw = kv.getString(persistence_1.SURPRISES_KEY);
        if (surprisesRaw === undefined) {
            this.surprises = this.demoModeValue ? demo.surprises : [];
        }
        else {
            this.surprises = (0, persistence_1.loadSurprises)(kv);
        }
        this.refreshWeekly(now);
        (0, achievements_1.syncAchievements)(this.achievementContext(), now);
        this.persist(now);
    }
    // ---------- 初始化辅助 ----------
    /**
     * 已知地点 = **只有真实地点**（curated/amap/baidu/osm/wiki）。
     *
     * 曾经这里会先塞进 24 个内置虚构地点（PLACES），于是图鉴里永远躺着
     * 一堆「旧仓库改的书店」这类编造的地方 —— 产品红线明确禁止。
     */
    buildKnownPlaces() {
        const list = [];
        // 测试种子：把内置 catalog 也放进地点库，便于验证抽盒/图鉴逻辑
        if (this.demoModeValue) {
            for (let k = 0; k < catalog_1.PLACES.length; k += 1)
                list.push((0, catalog_1.clonePlace)(catalog_1.PLACES[k]));
        }
        for (let i = 0; i < this.extras.realPlaces.length; i += 1) {
            const realPlace = this.extras.realPlaces[i];
            let exists = false;
            for (let j = 0; j < list.length; j += 1) {
                if (list[j].id === realPlace.id) {
                    exists = true;
                    break;
                }
            }
            if (!exists)
                list.push((0, catalog_1.clonePlace)(realPlace));
        }
        return list;
    }
    buildFeed(now) {
        // 生产：只用用户自己发过的真实动态，没有就是空列表。
        // 测试种子：允许用 mockPosts 验证圈子交互。
        if (this.extras.feed.length > 0) {
            return this.extras.feed.map((post) => (0, social_1.clonePost)(post));
        }
        if (this.demoModeValue)
            return (0, social_1.mockPosts)(now);
        return [];
    }
    achievementContext() {
        const context = {
            profile: this.profile,
            feed: this.feed,
            surprises: this.surprises,
            totalKm: this.extras.totalKm
        };
        return context;
    }
    persist(now) {
        this.refreshWeekly(now);
        this.extras.feed = this.feed;
        this.extras.session = this.sessionValue === undefined
            ? undefined
            : (0, session_1.cloneSession)(this.sessionValue);
        this.extras.currentPlace = this.currentPlaceValue === undefined
            ? undefined
            : (0, catalog_1.clonePlace)(this.currentPlaceValue);
        this.extras.revealSerial = this.revealSerialValue;
        this.extras.currentCard = this.currentCardValue === undefined
            ? undefined
            : cloneCard(this.currentCardValue);
        this.extras.selectedScope = this.selectedScopeValue;
        (0, persistence_1.saveProfile)(this.kv, this.profile, this.extras);
        (0, persistence_1.saveSurprises)(this.kv, this.surprises);
    }
    // ---------- 抽盒设置 ----------
    setMood(mood) {
        this.selectedMoodValue = mood;
    }
    setDuration(duration) {
        this.selectedDurationValue = duration;
    }
    setArea(area) {
        this.selectedAreaValue = area;
    }
    /** 抽盒范围：走路去 / 远程漫游（落盘，下次打开保持） */
    setScope(scope) {
        if (this.selectedScopeValue === scope)
            return;
        this.selectedScopeValue = scope;
        this.persist(Date.now());
    }
    /** 当前抽盒范围 */
    selectedScope() {
        return this.selectedScopeValue;
    }
    // ---------- 抽盒 ----------
    startQuest(origin) {
        const now = Date.now();
        const recent = this.recentPlaceIDs(now);
        this.drawCounter += 1;
        const seed = now + this.drawCounter;
        const params = {
            catalog: this.knownPlaces,
            mood: this.selectedMoodValue,
            duration: this.selectedDurationValue,
            area: this.selectedAreaValue,
            recentPlaceIDs: recent,
            seed: seed
        };
        const drawResult = (0, engine_1.draw)(params);
        if (drawResult === undefined)
            return undefined;
        let resolvedOrigin = origin;
        if (resolvedOrigin === undefined)
            resolvedOrigin = this.lastKnownOriginValue;
        if (resolvedOrigin === undefined) {
            // 契约：都没有则用演示坐标（demoMode = true）
            resolvedOrigin = cloneGeoPoint(demo_1.DEMO_ORIGIN);
            this.demoModeValue = true;
        }
        const bearingGenerator = new engine_1.SeededGenerator(seed + 0xA5A5);
        const bearingDegrees = bearingGenerator.nextInt(360);
        const target = this.geoOffset(resolvedOrigin, drawResult.startMeters, bearingDegrees);
        const session = (0, session_1.createSession)(drawResult.place.id, now, drawResult.startMeters, target, bearingDegrees);
        this.sessionValue = session;
        this.currentPlaceValue = drawResult.place;
        this.currentCardValue = undefined;
        this.revealSerialValue = (0, engine_1.serial)(seed);
        this.persist(now);
        const maskedPlace = (0, catalog_1.maskPlaceForWalking)(drawResult.place);
        const result = { place: maskedPlace, session: (0, session_1.cloneSession)(session) };
        return result;
    }
    /**
     * 用已经找到的真实地点开始旅程（真实模式唯一入口）。
     *
     * 校验：必须有真实来源 + 真实坐标 —— 这正是「绝不虚构兜底」的闸门。
     * 返回 undefined 表示上游给了不合规的地点（调用方应显示失败面板，而不是继续走）。
     */
    startQuestWithPlace(place, origin, scope) {
        if (!isRealPlaceSource(place.source))
            return undefined;
        if (place.coordinate === undefined)
            return undefined;
        if (!isFinite(origin.latitude) || !isFinite(origin.longitude))
            return undefined;
        const now = Date.now();
        // 真实距离：当前位置 → 目的地；太近会一开盒就到达，所以下限 120 米
        let meters = (0, geo_1.distance)(origin, place.coordinate);
        if (meters < 120)
            meters = 120;
        const bearingDegrees = (0, geo_1.bearing)(origin, place.coordinate);
        // 范围：调用方没指定时按「这次抽盒选的范围」，旧调用按里程兜底
        let resolvedScope = scope === undefined ? this.selectedScopeValue : scope;
        if (scope === undefined && (0, types_1.isRoamJourney)(Math.round(meters))) {
            resolvedScope = types_1.ExploreScope.Roam;
        }
        const session = (0, session_1.createSession)(place.id, now, Math.round(meters), place.coordinate, bearingDegrees, resolvedScope);
        this.sessionValue = session;
        this.currentPlaceValue = (0, catalog_1.clonePlace)(place);
        this.currentCardValue = undefined;
        this.drawCounter += 1;
        this.revealSerialValue = (0, engine_1.serial)(now + this.drawCounter);
        this.demoModeValue = false;
        this.routeValue = undefined;
        // 抽中的那一刻就记进来：卡片要走到并拍照才产生，
        // 而「抽到 → 觉得远 → 重抽」这条路同样不该再抽到同一个地方。
        this.rememberDrawnPlace(place.id);
        this.persist(now);
        const result = {
            place: (0, catalog_1.clonePlace)(place),
            session: (0, session_1.cloneSession)(session)
        };
        return result;
    }
    /**
     * 已经抽到过、不该再抽到的地点 id。
     *
     * 两个来源合起来才完整：
     * - `profile.cards`：已经走到并收录的（用户的回忆）
     * - `extras.drawnPlaceIDs`：抽到过但没走完的（含重抽、半路放弃）
     *
     * 只取一边都会漏：只看卡片的话，重抽会反复撞同一家店。
     */
    excludedPlaceIDs() {
        const list = [];
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            list.push(this.profile.cards[i].placeID);
        }
        for (let i = 0; i < this.extras.drawnPlaceIDs.length; i += 1) {
            list.push(this.extras.drawnPlaceIDs[i]);
        }
        return list;
    }
    /** 记下「这个地点抽到过」（幂等；上限 500 条，超出丢最旧的） */
    rememberDrawnPlace(placeID) {
        if (placeID.length === 0)
            return;
        if (this.extras.drawnPlaceIDs.indexOf(placeID) >= 0)
            return;
        this.extras.drawnPlaceIDs.push(placeID);
        if (this.extras.drawnPlaceIDs.length > 500) {
            this.extras.drawnPlaceIDs.shift();
        }
    }
    /** 记录本次搜索的数据源状态（设置页 / 失败面板展示） */
    setDataSourceStatus(status) {
        this.dataSourceValue = cloneDataSourceStatus(status);
    }
    /** 当前数据源状态 */
    dataSourceStatus() {
        return cloneDataSourceStatus(this.dataSourceValue);
    }
    /** 写入附近的兴趣点（内存态，不持久化） */
    setNearbyPlaces(places) {
        const copy = [];
        for (let i = 0; i < places.length; i += 1) {
            copy.push((0, catalog_1.clonePlace)(places[i]));
        }
        this.nearbyPlacesValue = copy;
    }
    /** 设置步行路线（迷雾路径视图用；传 undefined 清除） */
    setRoute(route) {
        if (route === undefined) {
            this.routeValue = undefined;
            return;
        }
        const points = [];
        for (let i = 0; i < route.points.length; i += 1) {
            points.push([route.points[i][0], route.points[i][1]]);
        }
        this.routeValue = {
            points: points,
            distanceMeters: route.distanceMeters,
            maneuvers: route.maneuvers === undefined ? undefined : route.maneuvers.slice(),
            fetchedAt: route.fetchedAt
        };
    }
    /** 供账号同步：把运行时 extras 暴露成只读结构（克隆一份，UI 不能改内部状态） */
    rawExtras() {
        const copy = {
            totalKm: this.extras.totalKm,
            boxesOpened: this.extras.boxesOpened,
            walkArrivalTimes: this.extras.walkArrivalTimes.slice(),
            togetherCount: this.extras.togetherCount,
            feed: this.extras.feed.slice(),
            realPlaces: this.extras.realPlaces.slice(),
            consolationPaid: this.extras.consolationPaid.slice(),
            drawnPlaceIDs: this.extras.drawnPlaceIDs.slice(),
            selectedScope: this.extras.selectedScope
        };
        if (this.extras.lastWalkAt !== undefined)
            copy.lastWalkAt = this.extras.lastWalkAt;
        return copy;
    }
    /**
     * 「从账号恢复」：把云端整包写回本机（覆盖）。
     *
     * 只接受结构正确的数据；缺字段保留本机值。
     * 返回 false = 数据不可用（UI 提示「账号里还没有数据」）。
     */
    applyRemotePayload(payload) {
        const profileValue = payload['profile'];
        if (typeof profileValue !== 'object' || profileValue === null)
            return false;
        let envelope = profileValue;
        // 兼容两种信封：
        //   A) Web 版 syncPayload： { profile: { profile: {...}, surprises, settings } }
        //   B) 扁平版（本端 buildSyncPayload）：{ profile: { xp, cards, extras, ... } }
        const innerProfile = envelope['profile'];
        if (typeof innerProfile === 'object' && innerProfile !== null) {
            envelope = innerProfile;
        }
        const xp = envelope['xp'];
        if (typeof xp !== 'number' || !isFinite(xp))
            return false;
        const persisted = (0, persistence_1.profileFromJson)(JSON.stringify(envelope));
        if (persisted === undefined)
            return false;
        this.profile = persisted.profile;
        this.extras = persisted.extras;
        const rawSurprises = envelope['surprises'];
        if (Array.isArray(rawSurprises)) {
            const parsed = (0, persistence_1.surprisesFromJson)(JSON.stringify(rawSurprises));
            if (parsed !== undefined)
                this.surprises = parsed;
        }
        this.refreshWeekly(Date.now());
        (0, achievements_1.syncAchievements)(this.achievementContext(), Date.now());
        this.persist(Date.now());
        return true;
    }
    /** 当前路线 */
    currentRoute() {
        const route = this.routeValue;
        if (route === undefined)
            return undefined;
        const points = [];
        for (let i = 0; i < route.points.length; i += 1) {
            points.push([route.points[i][0], route.points[i][1]]);
        }
        const copy = {
            points: points,
            distanceMeters: route.distanceMeters,
            maneuvers: route.maneuvers === undefined ? undefined : route.maneuvers.slice(),
            fetchedAt: route.fetchedAt
        };
        return copy;
    }
    geoOffset(origin, meters, bearingDegrees) {
        // 局部引入避免顶部循环依赖（geo 是纯函数模块，这里直接调用）
        const point = (0, geo_1.offset)(origin, meters, bearingDegrees);
        return point;
    }
    recentPlaceIDs(now) {
        const recent = new Set();
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            const card = this.profile.cards[i];
            if (now - card.collectedAt < 7 * DAY_MS)
                recent.add(card.placeID);
        }
        return recent;
    }
    // ---------- 旅程 ----------
    updateLocation(distanceMeters, bearingDegrees) {
        const session = this.sessionValue;
        if (session === undefined)
            return [];
        if (session.phase !== types_1.QuestPhase.Walking &&
            session.phase !== types_1.QuestPhase.Arrived &&
            session.phase !== types_1.QuestPhase.Revealed) {
            return [];
        }
        const update = (0, session_1.updateGeo)(session, distanceMeters, bearingDegrees);
        this.sessionValue = update.session;
        this.persist(Date.now());
        return update.events;
    }
    updateGeoLocation(origin) {
        this.setLastKnownOrigin(origin);
        const session = this.sessionValue;
        if (session === undefined)
            return [];
        if (session.phase !== types_1.QuestPhase.Walking &&
            session.phase !== types_1.QuestPhase.Arrived &&
            session.phase !== types_1.QuestPhase.Revealed) {
            return [];
        }
        if (session.target === undefined)
            return [];
        const remaining = (0, geo_1.distance)(origin, session.target);
        const bearingDegrees = (0, geo_1.bearing)(origin, session.target);
        return this.updateLocation(remaining, bearingDegrees);
    }
    arriveNow() {
        const session = this.sessionValue;
        if (session === undefined || session.phase !== types_1.QuestPhase.Walking)
            return [];
        const update = (0, session_1.forceArrive)(session);
        this.sessionValue = update.session;
        this.persist(Date.now());
        return update.events;
    }
    confirmReveal() {
        const session = this.sessionValue;
        if (session === undefined)
            return;
        this.sessionValue = (0, session_1.confirmReveal)(session);
        this.persist(Date.now());
    }
    collectCurrentPlace() {
        const session = this.sessionValue;
        const place = this.currentPlaceValue;
        if (session === undefined || place === undefined)
            return undefined;
        if (session.phase !== types_1.QuestPhase.Arrived && session.phase !== types_1.QuestPhase.Revealed)
            return undefined;
        const now = Date.now();
        const serialText = this.revealSerialValue === undefined
            ? (0, engine_1.serial)(now)
            : this.revealSerialValue;
        const card = {
            id: 'card-' + serialText + '-' + String(now),
            placeID: place.id,
            serial: serialText,
            collectedAt: now,
            taskDone: false
        };
        // 同一个地方只收一次：重复收录会让「图鉴已收集」数字虚高
        let alreadyCollected = false;
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            if (this.profile.cards[i].placeID === place.id) {
                alreadyCollected = true;
                break;
            }
        }
        if (!alreadyCollected)
            this.profile.cards.push(card);
        // 收录时把这个真实地点记进目录并落盘：否则下次打开图鉴就查不到这个 id
        this.rememberPlaceInternal(place);
        this.profile.xp += 40 + (0, catalog_1.rarityXpBonus)(place.rarity);
        this.extras.boxesOpened += 1;
        this.extras.totalKm = Math.round((this.extras.totalKm + session.totalMeters / 1000) * 10) / 10;
        this.extras.walkArrivalTimes.push(now);
        if (this.extras.walkArrivalTimes.length > 100) {
            this.extras.walkArrivalTimes.shift();
        }
        this.updateStreak(now);
        this.currentCardValue = card;
        this.sessionValue = (0, session_1.markCollected)(session);
        const newAchievements = (0, achievements_1.syncAchievements)(this.achievementContext(), now);
        this.persist(now);
        const xpGained = 40 + (0, catalog_1.rarityXpBonus)(place.rarity);
        const result = {
            place: (0, catalog_1.clonePlace)(place),
            card: cloneCard(card),
            xpGained: xpGained,
            newAchievements: cloneAchievements(newAchievements)
        };
        return result;
    }
    abandonQuest() {
        this.routeValue = undefined;
        this.sessionValue = undefined;
        this.currentPlaceValue = undefined;
        this.currentCardValue = undefined;
        this.revealSerialValue = undefined;
        this.persist(Date.now());
    }
    /** 记下一个真实地点（收录 / 抽盒 / 探秘时调用），并持久化 */
    rememberPlaceInternal(place) {
        if (place.coordinate === undefined)
            return;
        let exists = false;
        for (let i = 0; i < this.knownPlaces.length; i += 1) {
            if (this.knownPlaces[i].id === place.id) {
                exists = true;
                break;
            }
        }
        if (!exists)
            this.knownPlaces.push((0, catalog_1.clonePlace)(place));
        if (place.source === 'catalog')
            return;
        let persisted = false;
        for (let i = 0; i < this.extras.realPlaces.length; i += 1) {
            if (this.extras.realPlaces[i].id === place.id) {
                persisted = true;
                break;
            }
        }
        if (!persisted)
            this.extras.realPlaces.push((0, catalog_1.clonePlace)(place));
    }
    /**
     * 清除本机数据（「清除演示数据」）。
     * 与 iOS `WalkaholicStore.reset()` 一致：卡片、成就、动态、惊喜、回执、轨迹全部清空。
     */
    reset(now) {
        const timestamp = now === undefined ? Date.now() : now;
        const emptyProfile = {
            name: '阿澈',
            avatarEmoji: '🫥',
            xp: 0,
            streakDays: 0,
            cards: [],
            achievements: [],
            weeklySurprise: 0,
            weeklyWindowStart: timestamp
        };
        const emptyExtras = {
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
        this.profile = emptyProfile;
        this.extras = emptyExtras;
        this.feed = [];
        this.surprises = [];
        this.sessionValue = undefined;
        this.currentPlaceValue = undefined;
        this.currentCardValue = undefined;
        this.revealSerialValue = undefined;
        this.routeValue = undefined;
        this.nearbyPlacesValue = [];
        this.knownPlaces = [];
        this.receiptStore.removeAll();
        this.trackStore.clear();
        this.persist(timestamp);
    }
    // ---------- 埋惊喜 / 寻惊喜 ----------
    burySurprise(params) {
        if (params.photoHash.length === 0 || params.photoUri.length === 0)
            return undefined;
        const now = Date.now();
        this.surpriseCounter += 1;
        const authorName = params.authorName.length > 0 ? params.authorName : this.profile.name;
        const authorEmoji = params.authorEmoji.length > 0
            ? params.authorEmoji
            : this.profile.avatarEmoji;
        const hints = params.hints.length > 0 ? params.hints.slice() : (0, surprise_1.makeClues)(undefined);
        const message = params.message === undefined ? '' : params.message;
        const surprise = {
            id: 'surprise-' + String(now) + '-' + String(this.surpriseCounter),
            authorName: authorName,
            authorEmoji: authorEmoji,
            location: cloneGeoPoint(params.location),
            areaWord: params.areaWord,
            hints: hints,
            photoHash: params.photoHash,
            photoUri: params.photoUri,
            buriedAt: now,
            found: false,
            message: message,
            radiusMeters: params.radiusMeters === undefined ? 60 : params.radiusMeters,
            seekerPoints: types_1.XP_SEEKER,
            authorPoints: types_1.XP_AUTHOR,
            isMine: true,
            isUploaded: false,
            isRemote: false
        };
        this.surprises.unshift(surprise);
        this.profile.xp += types_1.XP_BURY;
        (0, achievements_1.syncAchievements)(this.achievementContext(), now);
        this.persist(now);
        return (0, surprise_1.cloneSurprise)(surprise);
    }
    // ---------- 到达实拍（卡片照片） ----------
    /**
     * 把到达时拍的照片挂到卡片上。
     * 「先拍照再收进图鉴」和「先收进图鉴再补拍」都会走这里。
     */
    attachCardPhoto(placeID, photoName, remotePath) {
        let index = -1;
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            if (this.profile.cards[i].placeID === placeID) {
                index = i;
                break;
            }
        }
        if (index < 0)
            return;
        if (photoName !== undefined && photoName.length > 0) {
            this.profile.cards[index].photoName = photoName;
        }
        if (remotePath !== undefined && remotePath.length > 0) {
            this.profile.cards[index].photoRemotePath = remotePath;
        }
        this.persist(Date.now());
    }
    /**
     * 记录到达验证凭证（docs/territory.md §四「数据存储」）。
     *
     * 照片 EXIF 里的坐标 + 与目的地的实测距离。用途：
     * - 事后审计（这张卡到底是不是"真的到过"）
     * - 疆域计算（**疆域点应优先用 photoGps 而不是手机 GPS** —— 照片更难伪造）
     *
     * @returns 是否找到了这张卡
     */
    attachCardPhotoGps(placeID, photoGps, distanceMeters) {
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            if (this.profile.cards[i].placeID !== placeID)
                continue;
            const point = {
                latitude: photoGps.latitude,
                longitude: photoGps.longitude
            };
            this.profile.cards[i].photoGps = point;
            this.profile.cards[i].photoDistance = distanceMeters;
            this.persist(Date.now());
            return true;
        }
        return false;
    }
    /** 这张卡的到达验证凭证（照片 EXIF 坐标 + 距离）；没有返回 undefined */
    cardPhotoGps(placeID) {
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            const card = this.profile.cards[i];
            if (card.placeID !== placeID)
                continue;
            if (card.photoGps === undefined)
                return undefined;
            const gps = {
                location: card.photoGps,
                distanceMeters: card.photoDistance === undefined ? 0 : card.photoDistance
            };
            return gps;
        }
        return undefined;
    }
    /** 这张卡到达时拍的照片（本地文件名 / 远端路径）；都没有返回 undefined */
    cardPhoto(placeID) {
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            const card = this.profile.cards[i];
            if (card.placeID !== placeID)
                continue;
            if (card.photoName === undefined && card.photoRemotePath === undefined)
                return undefined;
            const photo = {
                local: card.photoName,
                remote: card.photoRemotePath
            };
            return photo;
        }
        return undefined;
    }
    /** 标记/取消某张卡片的小任务完成状态，并重算本周惊喜值 */
    setCardTaskDone(placeID, done) {
        const now = Date.now();
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            const card = this.profile.cards[i];
            if (card.placeID !== placeID)
                continue;
            if (card.taskDone === done)
                return true;
            card.taskDone = done;
            if (this.currentCardValue !== undefined && this.currentCardValue.placeID === placeID) {
                this.currentCardValue.taskDone = done;
            }
            this.refreshWeekly(now);
            (0, achievements_1.syncAchievements)(this.achievementContext(), now);
            this.persist(now);
            return true;
        }
        return false;
    }
    // ---------- 远端惊喜（跨用户共享） ----------
    /**
     * 服务端回来的「附近惊喜」合并进本机：
     * - 远端条目替换掉上一次的远端条目（保留本机自己埋的、和已经被找到的）
     * - 已经找到的远端惊喜不会因为服务端还在 waiting 而复活
     */
    mergeRemoteSurprises(remote) {
        const kept = [];
        for (let i = 0; i < this.surprises.length; i += 1) {
            if (this.surprises[i].isRemote !== true)
                kept.push(this.surprises[i]);
        }
        const known = new Set();
        for (let i = 0; i < kept.length; i += 1)
            known.add(kept[i].id);
        let added = false;
        for (let i = 0; i < remote.length; i += 1) {
            const incoming = remote[i];
            if (known.has(incoming.id))
                continue;
            kept.push(incoming);
            known.add(incoming.id);
            added = true;
        }
        this.surprises = kept;
        if (added)
            (0, persistence_1.saveSurprises)(this.kv, this.surprises);
    }
    /** 待上传（本机刚埋、还没成功传到服务端的） */
    pendingUploadSurprises() {
        const list = [];
        for (let i = 0; i < this.surprises.length; i += 1) {
            const item = this.surprises[i];
            if (item.isMine === true && !item.found && item.isUploaded !== true && item.isRemote !== true) {
                list.push((0, surprise_1.cloneSurprise)(item));
            }
        }
        return list;
    }
    /** 标记本机某条惊喜已上传到账号服务 */
    markSurpriseUploaded(surpriseID) {
        for (let i = 0; i < this.surprises.length; i += 1) {
            if (this.surprises[i].id === surpriseID) {
                this.surprises[i].isUploaded = true;
                (0, persistence_1.saveSurprises)(this.kv, this.surprises);
                return;
            }
        }
    }
    /** 记下寻者拍到的复刻照片（「我找到的」列表里能看到自己拍的那张） */
    setSurpriseFinderPhoto(surpriseID, uri) {
        for (let i = 0; i < this.surprises.length; i += 1) {
            if (this.surprises[i].id !== surpriseID)
                continue;
            this.surprises[i].myPhotoUri = uri;
            this.surprises[i].finderPhotoUri = uri;
            (0, persistence_1.saveSurprises)(this.kv, this.surprises);
            return;
        }
    }
    /**
     * 取某条惊喜的作者照片哈希（比对用）。
     *
     * 为什么由 store 提供而不是 UI 直接读 `surprise.photoHash`：
     * 图鉴提示与探寻页都禁止直接触碰剧透字段（照片哈希 = 答案），
     * 静态检查守着这条线；这里只返回一个用于比对的字符串，不渲染、不外流。
     */
    surprisePhotoHash(surpriseID) {
        const target = this.findSurprise(surpriseID);
        return target === undefined ? '' : target.photoHash;
    }
    /**
     * 服务端回来的「被找到」回执：更新本机记录 + 维护入口红点。
     * 返回是否出现了新的未读回执。
     */
    applyReceipts(remote) {
        if (remote.length === 0)
            return false;
        // 本机的惊喜同步成「已被找到」：作者在自己的列表里能看到寻者与时间
        let changed = false;
        for (let i = 0; i < remote.length; i += 1) {
            const receipt = remote[i];
            for (let j = 0; j < this.surprises.length; j += 1) {
                const item = this.surprises[j];
                if (item.id !== receipt.id)
                    continue;
                if (!item.found || item.finderName !== receipt.finderName) {
                    item.found = true;
                    item.finderName = receipt.finderName;
                    item.foundAt = receipt.foundAt;
                    changed = true;
                }
                break;
            }
        }
        if (changed)
            (0, persistence_1.saveSurprises)(this.kv, this.surprises);
        const merged = this.receiptStore.merge(remote);
        return merged.hasNew;
    }
    /** 用户看过了「我的惊喜」：红点熄灭 */
    markReceiptsRead(now) {
        this.receiptStore.markAllRead(now === undefined ? Date.now() : now);
    }
    /** 全部回执（按被找到时间倒序） */
    receipts() {
        return this.receiptStore.all();
    }
    /** 未读回执数（首页入口红点 / 数字用） */
    unreadReceiptCount() {
        return this.receiptStore.unreadCount();
    }
    /** 最近一条未读回执（卡片上写「被谁找到了」） */
    latestUnreadReceipt() {
        return this.receiptStore.latestUnread();
    }
    /** 走路轨迹仓库（个人城市地图 / 旅程页记录用） */
    track() {
        return this.trackStore;
    }
    compareSurprise(surpriseId, seekerHash) {
        const target = this.findSurprise(surpriseId);
        if (target === undefined)
            return undefined;
        const similarityValue = (0, surprise_1.similarity)(target.photoHash, seekerHash);
        const result = {
            similarity: similarityValue,
            passed: similarityValue >= 0.45
        };
        return result;
    }
    completeSurpriseFind(surpriseId, similarityValue) {
        const target = this.findSurprise(surpriseId);
        if (target === undefined)
            return undefined;
        // 防刷 1：同一颗只能结算一次
        if (target.found)
            return undefined;
        // 防刷 2：不能找自己埋的
        if ((0, surprise_1.isMySurprise)(target, this.profile.name))
            return undefined;
        const now = Date.now();
        const passed = similarityValue >= 0.45;
        target.similarity = similarityValue;
        let seekerXP = 0;
        let authorXP = 0;
        if (passed) {
            target.found = true;
            // 先到先得也要记录是谁找到的（作者侧回执 / 「我找到的」列表都靠它）
            target.finderName = this.profile.name;
            target.foundAt = now;
            target.finderPhotoUri = undefined;
            seekerXP = types_1.XP_SEEKER;
            authorXP = types_1.XP_AUTHOR;
            this.profile.xp += seekerXP;
            // 作者不在本机档案里（本地优先、无后端），authorXP 只体现在结算结果中。
            (0, achievements_1.syncAchievements)(this.achievementContext(), now);
        }
        else if (!this.hasConsolationPaid(surpriseId)) {
            this.extras.consolationPaid.push(surpriseId);
            seekerXP = types_1.XP_CONSOLATION;
            this.profile.xp += seekerXP;
        }
        this.persist(now);
        const returnedSurprise = passed
            ? (0, surprise_1.cloneSurprise)(target)
            : (0, surprise_1.publicSurprise)(target);
        const result = {
            surprise: returnedSurprise,
            similarity: similarityValue,
            passed: passed,
            seekerXP: seekerXP,
            authorXP: authorXP
        };
        return result;
    }
    hasConsolationPaid(surpriseId) {
        return this.extras.consolationPaid.indexOf(surpriseId) >= 0;
    }
    findSurprise(surpriseId) {
        for (let i = 0; i < this.surprises.length; i += 1) {
            if (this.surprises[i].id === surpriseId)
                return this.surprises[i];
        }
        return undefined;
    }
    /** 发布动态到圈子（本人置顶；与 iOS WalkaholicStore.share 一致） */
    share(caption, now) {
        const place = this.currentPlaceValue;
        if (place === undefined)
            return undefined;
        const timestamp = now === undefined ? Date.now() : now;
        const post = {
            id: 'post-' + String(timestamp) + '-' + String(this.drawCounter),
            authorName: this.profile.name,
            authorEmoji: this.profile.avatarEmoji,
            placeName: place.name,
            categoryEmoji: place.emoji,
            rarity: place.rarity,
            caption: caption,
            createdAt: timestamp,
            reactions: { eyes: 0, heart: 0, next: 0 },
            reacted: { eyes: false, heart: false, next: false },
            isMine: true
        };
        this.feed.unshift(post);
        this.profile.xp += 5;
        (0, achievements_1.syncAchievements)(this.achievementContext(), timestamp);
        this.persist(timestamp);
        return (0, social_1.clonePost)(post);
    }
    // ---------- 圈子 ----------
    reactToPost(postID, reaction) {
        let target = undefined;
        for (let i = 0; i < this.feed.length; i += 1) {
            if (this.feed[i].id === postID) {
                target = this.feed[i];
                break;
            }
        }
        if (target === undefined)
            return;
        if (target.reacted === undefined) {
            const initial = { eyes: false, heart: false, next: false };
            target.reacted = initial;
        }
        const reacted = target.reacted;
        const key = reaction;
        const current = target.reactions[key] === undefined ? 0 : target.reactions[key];
        if (reacted[key] === true) {
            reacted[key] = false;
            target.reactions[key] = Math.max(0, current - 1);
        }
        else {
            reacted[key] = true;
            target.reactions[key] = current + 1;
        }
        this.persist(Date.now());
    }
    regenerateTogetherCode() {
        const nextSalt = (this.extras.togetherCodeSalt !== undefined ? this.extras.togetherCodeSalt : 0) + 1;
        this.extras.togetherCodeSalt = nextSalt;
        this.persist(Date.now());
        return this.togetherCodeValue();
    }
    joinTogetherCode(code) {
        const cleaned = code.trim().toUpperCase();
        if (cleaned.length === 0) {
            this.extras.joinedTogetherCode = undefined;
            this.persist(Date.now());
            return true;
        }
        if (!/^[A-Z0-9]{4,12}$/.test(cleaned)) {
            return false;
        }
        this.extras.joinedTogetherCode = cleaned;
        this.persist(Date.now());
        return true;
    }
    /**
     * 同频码：**由本机真实数据派生**，不再返回写死的 'K7M2QX'。
     *
     * 规则：取「首次开盒时间 + 本机标识（+ 轮换盐值）」做一次稳定哈希，得到 6 位大写字母数字。
     * 还没有开过盒时返回空串（UI 显示「开一盒才有同频码」）。
     */
    togetherCodeValue() {
        if (this.extras.boxesOpened <= 0)
            return '';
        const saltSuffix = this.extras.togetherCodeSalt !== undefined && this.extras.togetherCodeSalt > 0
            ? '|' + String(this.extras.togetherCodeSalt)
            : '';
        const seedText = String(this.profile.weeklyWindowStart) + '|' + this.profile.name + '|' +
            String(this.extras.walkArrivalTimes.length) + '|' + String(this.extras.totalKm) + saltSuffix;
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let hash = 2166136261;
        for (let i = 0; i < seedText.length; i += 1) {
            hash = ((hash * 33) + seedText.charCodeAt(i)) >>> 0;
        }
        let code = '';
        for (let i = 0; i < 6; i += 1) {
            hash = ((hash * 48271) + 12345) >>> 0;
            code += alphabet.charAt(hash % alphabet.length);
        }
        return code;
    }
    // ---------- 快照 ----------
    snapshot() {
        const now = Date.now();
        this.refreshWeekly(now);
        const session = this.sessionValue;
        const place = this.currentPlaceValue;
        const walking = session !== undefined && session.phase === types_1.QuestPhase.Walking;
        const snapshotProfile = cloneProfile(this.profile);
        const places = [];
        // 保密：只在「这个地点还没被收录」时遮住名称。
        // 已经在图鉴里的地点（比如演示态正在走的 river-steps）本来就在回忆册里，
        // 它的名字不是剧透；遮掉反而会让图鉴出现空白卡。
        const destinationCollected = place === undefined
            ? false
            : this.isPlaceCollected(place.id);
        const origin = this.lastKnownOriginValue;
        for (let i = 0; i < this.knownPlaces.length; i += 1) {
            const item = this.knownPlaces[i];
            // 300 米以内的「未收录」地点不进图鉴：
            // 开门就到的地方没有探索价值（parity.md §2 的 MIN_PLACE_DISTANCE_METERS）。
            // 已经收录成卡的例外 —— 那是用户的回忆，不能因为搬家/定位变化就消失。
            if (origin !== undefined && item.coordinate !== undefined && !this.isPlaceCollected(item.id)) {
                if ((0, geo_1.distance)(origin, item.coordinate) < parity_1.MIN_PLACE_DISTANCE_METERS)
                    continue;
            }
            if (walking && place !== undefined && item.id === place.id && !destinationCollected) {
                places.push((0, catalog_1.maskPlaceForWalking)(item));
            }
            else {
                places.push((0, catalog_1.clonePlace)(item));
            }
        }
        const snapshot = {
            profile: snapshotProfile,
            places: places,
            togetherCode: this.togetherCodeValue(),
            selectedMood: this.selectedMoodValue,
            selectedDuration: this.selectedDurationValue,
            selectedScope: this.selectedScopeValue,
            explorableSurprises: this.explorableSurpriseList(),
            mySurprises: this.mySurpriseList(),
            foundSurprises: this.foundSurpriseList(),
            nearbyPlaces: this.nearbyPlaceList(),
            feed: this.snapshotFeed(walking, place, destinationCollected),
            leaderboard: (0, social_1.leaderboard)(this.profile).map((entry) => (0, social_1.cloneLeaderboardEntry)(entry)),
            demoMode: this.demoModeValue,
            dataSource: cloneDataSourceStatus(this.dataSourceValue),
            receipts: this.receiptStore.all(),
            unreadReceiptCount: this.receiptStore.unreadCount(),
            totalKm: this.extras.totalKm,
            boxesOpened: this.extras.boxesOpened
        };
        if (session !== undefined)
            snapshot.session = (0, session_1.cloneSession)(session);
        if (this.extras.joinedTogetherCode !== undefined && this.extras.joinedTogetherCode.length > 0) {
            snapshot.joinedTogetherCode = this.extras.joinedTogetherCode;
        }
        if (place !== undefined) {
            snapshot.currentPlace = walking ? (0, catalog_1.maskPlaceForWalking)(place) : (0, catalog_1.clonePlace)(place);
        }
        if (this.selectedAreaValue !== undefined)
            snapshot.selectedArea = this.selectedAreaValue;
        if (this.lastKnownOriginValue !== undefined) {
            snapshot.lastKnownOrigin = cloneGeoPoint(this.lastKnownOriginValue);
        }
        if (!walking && session !== undefined && this.revealSerialValue !== undefined) {
            snapshot.revealSerial = this.revealSerialValue;
        }
        if (this.currentCardValue !== undefined) {
            snapshot.currentCard = cloneCard(this.currentCardValue);
        }
        const route = this.currentRoute();
        if (route !== undefined)
            snapshot.route = route;
        return snapshot;
    }
    nearbyPlaceList() {
        const list = [];
        for (let i = 0; i < this.nearbyPlacesValue.length; i += 1) {
            list.push((0, catalog_1.clonePlace)(this.nearbyPlacesValue[i]));
        }
        return list;
    }
    isPlaceCollected(placeID) {
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            if (this.profile.cards[i].placeID === placeID)
                return true;
        }
        return false;
    }
    snapshotFeed(walking, place, destinationCollected) {
        const list = this.feed.map((post) => (0, social_1.clonePost)(post));
        if (!walking || place === undefined || destinationCollected)
            return list;
        // 保密：到达前，若好友动态里恰好提到当前目的地，也不能出现在快照 JSON 里
        for (let i = 0; i < list.length; i += 1) {
            if (list[i].placeName === place.name) {
                list[i].placeName = '某处';
            }
        }
        return list;
    }
    mySurpriseList() {
        const list = [];
        for (let i = 0; i < this.surprises.length; i += 1) {
            if ((0, surprise_1.isMySurprise)(this.surprises[i], this.profile.name)) {
                list.push((0, surprise_1.cloneSurprise)(this.surprises[i]));
            }
        }
        return list;
    }
    /** 我找到的别人的惊喜（已找到 + 寻者是我） */
    foundSurpriseList() {
        const list = [];
        for (let i = 0; i < this.surprises.length; i += 1) {
            const item = this.surprises[i];
            if (!item.found)
                continue;
            if ((0, surprise_1.isMySurprise)(item, this.profile.name))
                continue;
            if (item.finderName === undefined || item.finderName !== this.profile.name)
                continue;
            list.push((0, surprise_1.cloneSurprise)(item));
        }
        return list;
    }
    explorableSurpriseList() {
        const origin = this.lastKnownOriginValue === undefined
            ? demo_1.DEMO_ORIGIN
            : this.lastKnownOriginValue;
        const list = (0, surprise_1.exploreSurprises)(this.surprises, origin, this.profile.name, EXPLORE_RADIUS_METERS);
        // 先拍后看：未找到前不返回作者照片 URI
        return list.map((item) => (0, surprise_1.publicSurprise)(item));
    }
    // ---------- 定位 ----------
    /**
     * 最近一次定位（可选「多久内算新」）。
     *
     * 抽盒只需要知道「大概在哪」，两分钟内的定位完全够用 ——
     * 每次重新发起 GPS 请求在室内能拖 2–4 秒，是抽盒慢的一大来源。
     */
    freshOrigin(maxAgeMs) {
        if (this.lastKnownOriginValue === undefined)
            return undefined;
        if (maxAgeMs === undefined)
            return cloneGeoPoint(this.lastKnownOriginValue);
        const age = Date.now() - this.lastKnownOriginAt;
        if (this.lastKnownOriginAt <= 0 || age < 0 || age > maxAgeMs)
            return undefined;
        return cloneGeoPoint(this.lastKnownOriginValue);
    }
    setLastKnownOrigin(origin) {
        this.lastKnownOriginAt = Date.now();
        this.lastKnownOriginValue = cloneGeoPoint(origin);
        this.rebaseSeedSurprises(origin);
    }
    setDemoMode(demo) {
        this.demoModeValue = demo;
    }
    /** 追加真实地点到地点库（抽盒候选 + 图鉴还原 + 持久化） */
    registerPlaces(places) {
        for (let i = 0; i < places.length; i += 1) {
            const incoming = places[i];
            if (incoming.id.length === 0)
                continue;
            let exists = false;
            for (let j = 0; j < this.knownPlaces.length; j += 1) {
                if (this.knownPlaces[j].id === incoming.id) {
                    exists = true;
                    break;
                }
            }
            if (exists)
                continue;
            const copy = (0, catalog_1.clonePlace)(incoming);
            this.knownPlaces.push(copy);
            if (incoming.source !== 'catalog') {
                this.extras.realPlaces.push((0, catalog_1.clonePlace)(incoming));
            }
        }
        this.persist(Date.now());
    }
    /**
     * 真机上用户几乎不会正好在上海人民广场：
     * 首次拿到真实定位时，把「还没被人动过」的演示惊喜整体平移到用户附近，
     * 保证「320 米外有一个惊喜」在杭州 / 成都也同样成立（与苹果版一致）。
     */
    rebaseSeedSurprises(origin) {
        if (this.seedSurprisesRebased)
            return;
        this.seedSurprisesRebased = true;
        const candidates = [];
        for (let i = 0; i < this.surprises.length; i += 1) {
            const item = this.surprises[i];
            if (!item.found && !(0, surprise_1.isMySurprise)(item, this.profile.name))
                candidates.push(item);
        }
        if (candidates.length === 0)
            return;
        let allAtAnchor = true;
        for (let i = 0; i < candidates.length; i += 1) {
            if ((0, geo_1.distance)(demo_1.DEMO_ORIGIN, candidates[i].location) >= 5000) {
                allAtAnchor = false;
                break;
            }
        }
        if (!allAtAnchor)
            return;
        for (let i = 0; i < candidates.length; i += 1) {
            const meters = DEMO_RELOCATION_OFFSETS_METERS[i % DEMO_RELOCATION_OFFSETS_METERS.length];
            const bearing = DEMO_RELOCATION_BEARINGS[i % DEMO_RELOCATION_BEARINGS.length];
            candidates[i].location = (0, geo_1.offset)(origin, meters, bearing);
        }
        (0, persistence_1.saveSurprises)(this.kv, this.surprises);
    }
    // ---------- 内部：数据口径 ----------
    updateStreak(now) {
        const profile = this.profile;
        const last = this.extras.lastWalkAt;
        if (last === undefined) {
            profile.streakDays = 1;
            this.extras.lastWalkAt = now;
            return;
        }
        const gap = Math.round((startOfDay(now) - startOfDay(last)) / DAY_MS);
        if (gap === 0) {
            // 同一天，连续天数不变
        }
        else if (gap === 1) {
            profile.streakDays += 1;
        }
        else {
            profile.streakDays = 1;
        }
        this.extras.lastWalkAt = now;
    }
    /** 本周惊喜值：最近 7 个自然日每天 ×20 + 非普通卡 ×15 + 已完成小任务 ×5（苹果版口径） */
    computeWeeklySurprise(now) {
        const today = startOfDay(now);
        const countedDays = new Set();
        const arrivals = this.extras.walkArrivalTimes;
        for (let i = 0; i < arrivals.length; i += 1) {
            if (countedDays.size >= 7)
                break;
            const day = startOfDay(arrivals[i]);
            const gap = Math.round((today - day) / DAY_MS);
            if (gap < 0 || gap >= 7)
                continue;
            countedDays.add(day);
        }
        let rareCount = 0;
        let taskDoneCount = 0;
        for (let i = 0; i < this.profile.cards.length; i += 1) {
            const card = this.profile.cards[i];
            if (card.taskDone)
                taskDoneCount += 1;
            const place = (0, catalog_1.placeByID)(card.placeID);
            if (place === undefined)
                continue;
            if (place.rarity !== types_1.Rarity.Common)
                rareCount += 1;
        }
        return countedDays.size * 20 + rareCount * 15 + taskDoneCount * 5;
    }
    refreshWeekly(now) {
        this.profile.weeklySurprise = this.computeWeeklySurprise(now);
        this.profile.weeklyWindowStart = startOfDay(now) - 6 * DAY_MS;
    }
    // ---------- 调试 / 测试辅助（不属于契约，但便于校验） ----------
    /** 供测试/UI 调试：当前已解锁线索数（0…3） */
    unlockedHintCount() {
        if (this.sessionValue === undefined)
            return 0;
        return this.sessionValue.unlockedHintCount;
    }
    /** 供测试/UI 调试：某条线索是否可读 */
    hintUnlocked(index) {
        if (this.sessionValue === undefined)
            return false;
        return index < this.sessionValue.unlockedHintCount;
    }
    /** 箭头符号（真实方位角优先，演示按距离分段） */
    arrowSymbol() {
        if (this.sessionValue === undefined)
            return '↑';
        return (0, session_1.arrowSymbol)(this.sessionValue);
    }
    /** 「往北走，别急」方向文案 */
    compassCopy() {
        if (this.sessionValue === undefined)
            return '沿河往北走，别急';
        return (0, session_1.compassCopy)(this.sessionValue);
    }
    /** 下一条线索提示文案 */
    nextHintCopy() {
        if (this.sessionValue === undefined)
            return '线索已全部解锁';
        return (0, session_1.nextHintCopy)(this.sessionValue);
    }
    /** 下一条线索门槛（米）；全部解锁返回 undefined */
    nextHintThresholdMeters() {
        if (this.sessionValue === undefined)
            return undefined;
        return (0, session_1.nextHintThreshold)(this.sessionValue);
    }
    /** 旅程进度 0…1 */
    journeyProgress() {
        if (this.sessionValue === undefined)
            return 0;
        return (0, session_1.progressOf)(this.sessionValue);
    }
    /** 埋惊喜列表（调试/测试） */
    surpriseCount() {
        return this.surprises.length;
    }
}
exports.WalkaholicStore = WalkaholicStore;
/**
 * 干净档案（首次启动 / 重置时用）。
 *
 * 产品红线：不许出现任何虚构地点，所以首启**不再播种演示内容** ——
 * 空档案、空动态、空惊喜，一切等真实数据填进来。
 */
function emptyProfileFor(now) {
    const profile = {
        name: '阿澈',
        avatarEmoji: '🫥',
        xp: 0,
        streakDays: 0,
        cards: [],
        achievements: [],
        weeklySurprise: 0,
        weeklyWindowStart: now
    };
    return profile;
}
function emptyExtrasFor() {
    const extras = {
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
    return extras;
}
/** 真实来源白名单：任何不在其中的都必须被拒绝（绝不虚构兜底） */
function isRealPlaceSource(source) {
    return source === 'curated' || source === 'amap' || source === 'baidu' ||
        source === 'osm' || source === 'wiki';
}
function cloneDataSourceStatus(status) {
    const reports = [];
    for (let i = 0; i < status.reports.length; i += 1) {
        const report = status.reports[i];
        const copy = {
            id: report.id,
            label: report.label,
            ok: report.ok,
            count: report.count,
            error: report.error
        };
        reports.push(copy);
    }
    const copy = {
        keySource: status.keySource,
        amapReady: status.amapReady,
        baiduReady: status.baiduReady,
        amapMask: status.amapMask,
        baiduMask: status.baiduMask,
        reports: reports,
        checkedAt: status.checkedAt,
        curatedCount: status.curatedCount
    };
    return copy;
}
// ============================================================
// 单例：UI 在 EntryAbility / Index 启动时调用 initStore(kv) 一次
// ============================================================
let singleton = undefined;
/**
 * 幂等初始化单例：
 * - 有存档 → 读回 profile + surprises
 * - 无存档 → 预置演示态（与 iOS `WalkaholicStore.demo()` 一致的 demo 开关）
 */
async function initStore(kv, testSeed = false) {
    singleton = new WalkaholicStore(kv, testSeed);
}
/** UI 唯一的状态访问入口；未初始化时抛错，便于尽早发现启动顺序问题 */
function getStore() {
    if (singleton === undefined) {
        throw new Error('WalkaholicStore 未初始化：请先在 EntryAbility / Index 启动时调用 initStore(kv)');
    }
    return singleton;
}
/** 当前 store 实例（需要调试辅助方法时用；常规 UI 请用 getStore()） */
function getStoreInstance() {
    if (singleton === undefined) {
        throw new Error('WalkaholicStore 未初始化：请先在 EntryAbility / Index 启动时调用 initStore(kv)');
    }
    return singleton;
}
/**
 * 注册真实 POI（UI 的 MapKit/OSM 等价服务拿到地点后调用）：
 * - 追加进地点库（图鉴可还原、抽盒可抽到）
 * - 持久化到 extras.realPlaces，重启后仍在
 */
function setNearbyPlaces(places) {
    if (singleton === undefined) {
        throw new Error('WalkaholicStore 未初始化：请先调用 initStore(kv)');
    }
    singleton.setNearbyPlaces(places);
}
function registerPlaces(places) {
    if (singleton === undefined) {
        throw new Error('WalkaholicStore 未初始化：请先调用 initStore(kv)');
    }
    singleton.registerPlaces(places);
}
/** 契约入口（StoreProvider）：方便 UI 以依赖注入方式使用 */
exports.storeProvider = {
    getStore: getStore
};
/** 判断文案是否泄露地点名（测试/UI 自检用） */
function placeNameLeaks(text, placeName) {
    return (0, catalog_1.leaksPlaceName)(text, placeName);
}
/** 清洗线索（真实地点生成兜底用） */
function scrubPlaceHints(hints, placeName) {
    return (0, catalog_1.scrubHints)(hints, placeName);
}
