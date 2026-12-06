"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 步行定位质量过滤
 *
 * Rejects inaccurate and physically implausible fixes before they affect
 * navigation, arrival detection, or the locally stored walking trace.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WalkingFixFilter = exports.MAX_WALKING_FIX_ACCURACY_METERS = void 0;
const geo_1 = require("./geo");
exports.MAX_WALKING_FIX_ACCURACY_METERS = 50;
const MAX_WALKING_SPEED_METERS_PER_SECOND = 8;
const MAX_CONTINUOUS_GAP_MS = 120000;
const MIN_MOVEMENT_METERS = 3;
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
                this.lastAt = at;
                return undefined;
            }
            this.clearJumpCandidate();
            return this.commit(point, at);
        }
        this.clearJumpCandidate();
        if (displacement < MIN_MOVEMENT_METERS) {
            this.lastAt = at;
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
