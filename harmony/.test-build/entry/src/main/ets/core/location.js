"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 步行定位质量过滤
 *
 * Rejects inaccurate and physically implausible fixes before they affect
 * navigation, arrival detection, or the locally stored walking trace.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.NavigationFixGate = exports.WalkingFixFilter = exports.DEFAULT_STALE_UI_MS = exports.MAX_DEGRADED_NAV_ACCURACY_METERS = exports.MAX_WALKING_FIX_ACCURACY_METERS = void 0;
const geo_1 = require("./geo");
exports.MAX_WALKING_FIX_ACCURACY_METERS = 50;
/** 导航进度兜底允许的最大精度半径（米）：城市楼宇间常见 55–120m，不能因此长期冻结进度 */
exports.MAX_DEGRADED_NAV_ACCURACY_METERS = 150;
exports.DEFAULT_STALE_UI_MS = 1500;
const MAX_WALKING_SPEED_METERS_PER_SECOND = 8;
const MAX_CONTINUOUS_GAP_MS = 120000;
const MIN_MOVEMENT_METERS = 2.5;
const DEGRADED_TELEPORT_METERS = 350;
class WalkingFixFilter {
    constructor() {
        this.lastPoint = undefined;
        this.lastAt = 0;
        this.jumpCandidate = undefined;
        this.jumpCandidateCount = 0;
    }
    accept(point, accuracyMeters, at) {
        if (!isFinite(point.latitude) || !isFinite(point.longitude) ||
            point.latitude < -90 || point.latitude > 90 ||
            point.longitude < -180 || point.longitude > 180 ||
            !isFinite(accuracyMeters) || accuracyMeters < 0 ||
            accuracyMeters > exports.MAX_WALKING_FIX_ACCURACY_METERS ||
            !isFinite(at) || at < this.lastAt) {
            return undefined;
        }
        if (this.lastPoint === undefined || at - this.lastAt > MAX_CONTINUOUS_GAP_MS) {
            return this.commit(point, at);
        }
        const elapsedSeconds = Math.max(0.5, (at - this.lastAt) / 1000);
        const displacement = (0, geo_1.distance)(this.lastPoint, point);
        const plausibleDistance = Math.max(20, elapsedSeconds * MAX_WALKING_SPEED_METERS_PER_SECOND + Math.min(accuracyMeters, 20));
        if (displacement > plausibleDistance) {
            if (this.jumpCandidate !== undefined &&
                (0, geo_1.distance)(this.jumpCandidate, point) <= Math.max(20, accuracyMeters)) {
                this.jumpCandidateCount += 1;
            }
            else {
                this.jumpCandidate = point;
                this.jumpCandidateCount = 1;
            }
            if (this.jumpCandidateCount < 2) {
                // 注意：绝不覆写 this.lastAt —— lastAt 必须与 lastPoint 同步，
                // 否则后续真实移动到达时 elapsedSeconds 会被压得很小，导致真实步行被误判成跳点。
                return undefined;
            }
            this.clearJumpCandidate();
            return this.commit(point, at);
        }
        this.clearJumpCandidate();
        if (displacement < MIN_MOVEMENT_METERS) {
            // 小位移抖动不推进 lastPoint，同样不覆写 lastAt，避免累积位移后被误判为瞬移
            return undefined;
        }
        const alpha = Math.max(0.45, Math.min(0.8, 30 / (accuracyMeters + 10)));
        const smoothed = {
            latitude: this.lastPoint.latitude + (point.latitude - this.lastPoint.latitude) * alpha,
            longitude: this.lastPoint.longitude + (point.longitude - this.lastPoint.longitude) * alpha
        };
        return this.commit(smoothed, at);
    }
    commit(point, at) {
        this.lastPoint = { latitude: point.latitude, longitude: point.longitude };
        this.lastAt = at;
        this.clearJumpCandidate();
        return { latitude: point.latitude, longitude: point.longitude };
    }
    clearJumpCandidate() {
        this.jumpCandidate = undefined;
        this.jumpCandidateCount = 0;
    }
}
exports.WalkingFixFilter = WalkingFixFilter;
/**
 * 导航实时交付闸门（纯逻辑，供 GeoWatcher 调用并可在 Node 单测）。
 *
 * 解决真机「导航进度长期不更新」的两类卡死：
 * 1. 高楼/林荫下定位精度常在 55–120m，直接丢弃所有 >50m 的点会让界面无限期冻结；
 * 2. 慢走或小幅抖动被 WalkingFixFilter 滤掉后，超过 staleUiMs 仍须推一次当前点保持进度刷新。
 */
class NavigationFixGate {
    constructor() {
        this.filter = new WalkingFixFilter();
        this.lastDeliveredAt = 0;
        this.lastDeliveredPoint = undefined;
        this.degradedCandidate = undefined;
    }
    lastDeliveryTime() {
        return this.lastDeliveredAt;
    }
    accept(point, accuracyMeters, at, staleUiMs = exports.DEFAULT_STALE_UI_MS) {
        if (!isFinite(point.latitude) || !isFinite(point.longitude) ||
            point.latitude < -90 || point.latitude > 90 ||
            point.longitude < -180 || point.longitude > 180 ||
            !isFinite(accuracyMeters) || accuracyMeters < 0 ||
            !isFinite(at)) {
            return undefined;
        }
        // 1. 精确路径（≤ 50m）：优先走 WalkingFixFilter 平滑 + 抗跳点
        if (accuracyMeters <= exports.MAX_WALKING_FIX_ACCURACY_METERS) {
            this.degradedCandidate = undefined;
            const filtered = this.filter.accept(point, accuracyMeters, at);
            if (filtered !== undefined) {
                return this.deliver(filtered, at);
            }
            // 被过滤器因小位移丢弃：超过 staleUiMs 时仍推一次，避免界面长时间不动
            if (this.lastDeliveredAt === 0 || at - this.lastDeliveredAt >= staleUiMs) {
                if (this.lastDeliveredPoint !== undefined) {
                    const elapsedSec = Math.max(0.5, (at - this.lastDeliveredAt) / 1000);
                    const jumpLimit = Math.max(80, elapsedSec * 12 + accuracyMeters);
                    if ((0, geo_1.distance)(this.lastDeliveredPoint, point) > jumpLimit) {
                        return undefined;
                    }
                }
                return this.deliver(point, at);
            }
            return undefined;
        }
        // 2. 降级精度兜底（50m < accuracy ≤ 150m）：
        //    有新鲜高精度流时不抢占；超过 staleUiMs 没收到高精度点时，允许推进导航进度
        if (accuracyMeters <= exports.MAX_DEGRADED_NAV_ACCURACY_METERS) {
            if (this.lastDeliveredAt > 0 && at - this.lastDeliveredAt < staleUiMs) {
                return undefined;
            }
            if (this.lastDeliveredPoint !== undefined) {
                const moved = (0, geo_1.distance)(this.lastDeliveredPoint, point);
                const elapsedSec = Math.max(0.5, (at - this.lastDeliveredAt) / 1000);
                const maxJump = Math.max(DEGRADED_TELEPORT_METERS, elapsedSec * 12 + accuracyMeters);
                if (moved > maxJump) {
                    if (this.degradedCandidate !== undefined &&
                        (0, geo_1.distance)(this.degradedCandidate, point) <= Math.max(60, accuracyMeters)) {
                        this.degradedCandidate = undefined;
                        return this.deliver(point, at);
                    }
                    this.degradedCandidate = { latitude: point.latitude, longitude: point.longitude };
                    return undefined;
                }
                this.degradedCandidate = undefined;
                if (moved >= 3 && moved <= 120) {
                    const blended = {
                        latitude: this.lastDeliveredPoint.latitude + (point.latitude - this.lastDeliveredPoint.latitude) * 0.55,
                        longitude: this.lastDeliveredPoint.longitude + (point.longitude - this.lastDeliveredPoint.longitude) * 0.55
                    };
                    return this.deliver(blended, at);
                }
            }
            this.degradedCandidate = undefined;
            return this.deliver(point, at);
        }
        return undefined;
    }
    deliver(point, at) {
        const copy = { latitude: point.latitude, longitude: point.longitude };
        this.lastDeliveredPoint = copy;
        this.lastDeliveredAt = at;
        return { latitude: copy.latitude, longitude: copy.longitude };
    }
}
exports.NavigationFixGate = NavigationFixGate;
