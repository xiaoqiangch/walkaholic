"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 旅程会话状态机
 *
 * 移植自 apple/Shared/Core/QuestSession.swift：
 * - 起点即第 1 条线索（store 创建会话时 unlockedHintCount = 1）
 * - 剩余 ≤ 200m 解锁第 2 条；≤ 60m 解锁第 3 条；≤ 30m 到达
 * - 「我到了」立即到达；播放完揭晓动画后 confirmReveal；收录后 markCollected
 * - 箭头优先真实方位角，否则按剩余距离分段兜底
 *
 * 注意：HARMONY.md §5 的表格把阈值写成「第 2 条 400m / 第 3 条 200m」，
 * 那是 hintThresholds 数组的字面值；苹果版实际从并发起点即第 1 条，
 * 因此第 2 条的真实门槛是 200m、第 3 条是 60m。这里以苹果版实现为准。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.cloneSession = cloneSession;
exports.createSession = createSession;
exports.nextHintThreshold = nextHintThreshold;
exports.progressOf = progressOf;
exports.updateSession = updateSession;
exports.updateGeo = updateGeo;
exports.forceArrive = forceArrive;
exports.confirmReveal = confirmReveal;
exports.markCollected = markCollected;
exports.distanceArrow = distanceArrow;
exports.arrowSymbol = arrowSymbol;
exports.compassCopy = compassCopy;
exports.nextHintCopy = nextHintCopy;
exports.isHintUnlocked = isHintUnlocked;
const types_1 = require("./types");
const geo_1 = require("./geo");
/** 克隆会话（快照/更新用，避免 UI 改内部可变对象） */
function cloneSession(session) {
    const copy = {
        id: session.id,
        placeID: session.placeID,
        startedAt: session.startedAt,
        totalMeters: session.totalMeters,
        remainingMeters: session.remainingMeters,
        phase: session.phase,
        unlockedHintCount: session.unlockedHintCount,
        scope: session.scope === undefined ? types_1.ExploreScope.Walk : session.scope
    };
    if (session.target !== undefined) {
        const target = { latitude: session.target.latitude, longitude: session.target.longitude };
        copy.target = target;
    }
    if (session.currentBearing !== undefined) {
        copy.currentBearing = session.currentBearing;
    }
    return copy;
}
/** 创建一次新旅程（起点即解锁第 1 条线索） */
function createSession(placeID, startedAt, totalMeters, target, currentBearing, scope) {
    const session = {
        id: 'quest-' + String(startedAt) + '-' + placeID,
        placeID: placeID,
        startedAt: startedAt,
        totalMeters: totalMeters,
        remainingMeters: totalMeters,
        phase: types_1.QuestPhase.Walking,
        unlockedHintCount: 1,
        scope: scope === undefined ? types_1.ExploreScope.Walk : scope
    };
    if (target !== undefined) {
        const point = { latitude: target.latitude, longitude: target.longitude };
        session.target = point;
    }
    if (currentBearing !== undefined) {
        session.currentBearing = currentBearing;
    }
    return session;
}
/** 下一条线索的门槛；已全部解锁返回 undefined */
function nextHintThreshold(session) {
    if (session.unlockedHintCount >= types_1.HINT_THRESHOLDS.length)
        return undefined;
    return types_1.HINT_THRESHOLDS[session.unlockedHintCount];
}
/** 进度 0…1（已走 / 总长） */
function progressOf(session) {
    if (session.totalMeters <= 0)
        return 0;
    const value = 1 - session.remainingMeters / session.totalMeters;
    if (value < 0)
        return 0;
    if (value > 1)
        return 1;
    return value;
}
/**
 * 用剩余距离推进旅程。
 * 规则（与苹果版一致）：clamp 到 [0, total]，逐条解锁线索，≤30 触发到达。
 */
function updateSession(session, newRemainingMeters) {
    const events = [];
    const next = cloneSession(session);
    if (next.phase !== types_1.QuestPhase.Walking &&
        next.phase !== types_1.QuestPhase.Arrived &&
        next.phase !== types_1.QuestPhase.Revealed) {
        const unchanged = { session: next, events: events };
        return unchanged;
    }
    let remaining = newRemainingMeters;
    if (remaining < 0)
        remaining = 0;
    if (remaining > next.totalMeters)
        remaining = next.totalMeters;
    next.remainingMeters = remaining;
    while (next.unlockedHintCount < types_1.HINT_THRESHOLDS.length) {
        const threshold = types_1.HINT_THRESHOLDS[next.unlockedHintCount];
        if (remaining > threshold)
            break;
        next.unlockedHintCount += 1;
        const event = {
            type: types_1.QuestEventType.HintUnlocked,
            index: next.unlockedHintCount - 1
        };
        events.push(event);
    }
    if (remaining <= types_1.ARRIVE_THRESHOLD_METERS && next.phase === types_1.QuestPhase.Walking) {
        next.phase = types_1.QuestPhase.Arrived;
        const event = { type: types_1.QuestEventType.Arrived };
        events.push(event);
    }
    const result = { session: next, events: events };
    return result;
}
/** 真实 GPS：传「当前位置 → 目的地」的距离与方位角 */
function updateGeo(session, distanceMeters, bearingDegrees) {
    let rounded = Math.round(distanceMeters);
    if (rounded < 0)
        rounded = 0;
    const base = cloneSession(session);
    if (bearingDegrees !== undefined) {
        base.currentBearing = bearingDegrees;
    }
    return updateSession(base, rounded);
}
/** 「我到了」：立即进入到达态（剩余距离夹到到达阈值以内） */
function forceArrive(session) {
    const events = [];
    const next = cloneSession(session);
    if (next.phase !== types_1.QuestPhase.Walking) {
        const unchanged = { session: next, events: events };
        return unchanged;
    }
    next.phase = types_1.QuestPhase.Arrived;
    if (next.remainingMeters > types_1.ARRIVE_THRESHOLD_METERS) {
        next.remainingMeters = types_1.ARRIVE_THRESHOLD_METERS;
    }
    const event = { type: types_1.QuestEventType.Arrived };
    events.push(event);
    const result = { session: next, events: events };
    return result;
}
/** 播放完揭晓动画：Arrived → Revealed */
function confirmReveal(session) {
    const next = cloneSession(session);
    if (next.phase === types_1.QuestPhase.Arrived) {
        next.phase = types_1.QuestPhase.Revealed;
    }
    return next;
}
/** 卡片已收录：Revealed / Arrived → Collected */
function markCollected(session) {
    const next = cloneSession(session);
    if (next.phase === types_1.QuestPhase.Revealed || next.phase === types_1.QuestPhase.Arrived) {
        next.phase = types_1.QuestPhase.Collected;
    }
    return next;
}
/** 演示用距离分段箭头（苹果版 QuestSession.bearing） */
function distanceArrow(remainingMeters) {
    if (remainingMeters >= 361)
        return '↖';
    if (remainingMeters >= 241)
        return '↑';
    if (remainingMeters >= 121)
        return '↗';
    return '→';
}
/** 箭头：优先真实方位角，没有定位时退回距离分段 */
function arrowSymbol(session) {
    if (session.currentBearing !== undefined) {
        return (0, geo_1.arrow)(session.currentBearing);
    }
    return distanceArrow(session.remainingMeters);
}
/** 「往北走，别急」；演示态无方位角时用固定的河岸文案（与苹果版一致） */
function compassCopy(session) {
    if (session.currentBearing === undefined)
        return '沿河往北走，别急';
    return '往' + (0, geo_1.compassLabel)(session.currentBearing) + '走，别急';
}
/** 下一条线索的提示文案 */
function nextHintCopy(session) {
    const threshold = nextHintThreshold(session);
    if (threshold === undefined)
        return '线索已全部解锁';
    const gap = Math.max(0, session.remainingMeters - threshold);
    return '再走 ' + String(gap) + ' 米，解锁下一条线索';
}
/** 该线索是否已解锁 */
function isHintUnlocked(session, index) {
    return index < session.unlockedHintCount;
}
