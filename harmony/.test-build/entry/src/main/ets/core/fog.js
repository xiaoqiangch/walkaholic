"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 迷雾路径几何（parity.md §3）
 *
 * 为什么单独抽一个纯 TS 文件：Canvas 绘制只能在真机/DevEco 里看效果，
 * 但「窗口取哪一段、每段透明度多少、箭头画在哪、指北针转多少度」这些
 * 全部是可计算的几何 —— 放在 core 里就能在 Node 里单测，UI 只负责画。
 *
 * 规格（三端一致）：
 * - 朝向：行进方向朝上（heading-up）
 * - 前方可见 min(260, 剩余-10) 米；后方可见 min(140, 已走-5) 米
 * - 两端各 46 米渐隐（按 3 米插值逐段降透明度）
 * - 已走部分冷灰蓝 #AEB8D6 / 线宽 7；前方靛蓝 #5B6CFF / 线宽 9
 * - 每 55 米一个行进箭头
 * - 「你」白底琥珀圈 + 深色三角；偏离超过定位误差门槛才画红色虚线
 * - 右下角指北针（指针按 -bearing 旋转）
 * - 路线一直显示到离终点 10 米处（不再「剩余<60m 整段隐藏」，用户反馈那样找不到地方）
 * - 绝对不画终点、不画街道名
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.REROUTE_NEAR_TARGET_METERS = exports.REROUTE_COOLDOWN_MS = exports.REROUTE_ACCURACY_FACTOR = exports.REROUTE_OFF_METERS = exports.FOG_CAPTION = exports.NEARBY_COPY = exports.OFF_ROUTE_COLOR = exports.FOG_HIDE_REMAINING_METERS = exports.OFF_ROUTE_MAX_THRESHOLD_METERS = exports.OFF_ROUTE_HYSTERESIS_METERS = exports.OFF_ROUTE_THRESHOLD_METERS = exports.CHEVRON_TAIL_MARGIN = exports.CHEVRON_FIRST_METERS = exports.CHEVRON_SPACING_METERS = exports.PATH_AHEAD_WIDTH = exports.PATH_AHEAD_COLOR = exports.PATH_BEHIND_OPACITY = exports.PATH_BEHIND_WIDTH = exports.PATH_BEHIND_COLOR = exports.FOG_STEP_METERS = exports.FOG_FADE_METERS = exports.FOG_BEHIND_MARGIN = exports.FOG_BEHIND_MAX = exports.FOG_AHEAD_MARGIN = exports.FOG_AHEAD_MAX = void 0;
exports.buildCumulative = buildCumulative;
exports.pointAlongPath = pointAlongPath;
exports.routeProgressOf = routeProgressOf;
exports.segmentBearing = segmentBearing;
exports.fogWindow = fogWindow;
exports.defaultLayout = defaultLayout;
exports.fogGeometry = fogGeometry;
exports.shouldShowOffRoute = shouldShowOffRoute;
exports.estimatedMinutes = estimatedMinutes;
exports.shouldReroute = shouldReroute;
const geo_1 = require("./geo");
// ============================================================
// 规格常量（改之前先改 docs/parity.md §3）
// ============================================================
/** 前方可见上限（米） */
exports.FOG_AHEAD_MAX = 260;
/** 前方留白：永远比剩余里程短 25 米，保证看不见终点 */
/**
 * 路线前端留多少米不画（不露终点精确位置）。
 * 原来 25 米：配合「剩余<60m 全隐藏」会导致最后 60 米完全没有方向指引。
 * 现在 10 米：走到 10 米内基本已经看得见，既不至于找不到，也不精准到「指着门牌」。
 */
exports.FOG_AHEAD_MARGIN = 10;
/** 后方可见上限（米） */
exports.FOG_BEHIND_MAX = 140;
/** 后方留白 */
exports.FOG_BEHIND_MARGIN = 5;
/** 两端渐隐过渡长度（米） */
exports.FOG_FADE_METERS = 46;
/** 插值步长（米） */
exports.FOG_STEP_METERS = 3;
/** 已走部分颜色 / 线宽 / 不透明度 */
exports.PATH_BEHIND_COLOR = '#99A0A6';
exports.PATH_BEHIND_WIDTH = 7;
exports.PATH_BEHIND_OPACITY = 0.55;
/** 前方部分颜色 / 线宽 */
exports.PATH_AHEAD_COLOR = '#0A59F7';
exports.PATH_AHEAD_WIDTH = 9;
/** 行进箭头间距（米） */
exports.CHEVRON_SPACING_METERS = 55;
/** 第一个箭头的位置（米，避免压在「你」的箭头上） */
exports.CHEVRON_FIRST_METERS = 40;
/** 最后一个箭头与窗口末端的留白（米） */
exports.CHEVRON_TAIL_MARGIN = 10;
/** 偏离路径多少米算「走偏了」 */
exports.OFF_ROUTE_THRESHOLD_METERS = 18;
/** 偏离路径提示的上升阈值（带滞回，避免来回闪） */
exports.OFF_ROUTE_HYSTERESIS_METERS = 4;
/** GPS uncertainty may widen the off-route threshold, but never beyond 45m. */
exports.OFF_ROUTE_MAX_THRESHOLD_METERS = 45;
/**
 * 剩余多少米时整段隐藏。
 *
 * **已关闭（= 0）**。用户明确反馈：定位本身不准，快到目的地时把路线整段藏掉，
 * 人站在附近也还是找不到地方 —— 保密不值得用「找不到」来换。
 * 现在路线一直画到离终点 FOG_AHEAD_MARGIN 米处，方向感不断。
 */
exports.FOG_HIDE_REMAINING_METERS = 0;
/** 偏离提示文案 */
exports.OFF_ROUTE_COLOR = '#FA2A2D';
/** 「剩余 < 60m」时的替代文案 */
exports.NEARBY_COPY = '就在附近 · 抬头看看周围';
/** 路径视图默认说明文案 */
exports.FOG_CAPTION = '迷雾模式 · 只看见前后一段';
/** 构建累计距离表；点数 < 2 返回 undefined */
function buildCumulative(line) {
    const points = line.points;
    if (points === undefined || points.length < 2)
        return undefined;
    const cum = [0];
    for (let i = 0; i < points.length - 1; i += 1) {
        const from = { latitude: points[i][1], longitude: points[i][0] };
        const to = { latitude: points[i + 1][1], longitude: points[i + 1][0] };
        cum.push(cum[cum.length - 1] + (0, geo_1.distance)(from, to));
    }
    const result = {
        points: points,
        cum: cum,
        total: cum[cum.length - 1]
    };
    return result;
}
/** 沿路径取第 sMeters 米处的坐标；s 越界自动夹到 [0, total] */
function pointAlongPath(cumulative, sMeters) {
    const cum = cumulative.cum;
    const points = cumulative.points;
    if (sMeters <= 0) {
        const head = { latitude: points[0][1], longitude: points[0][0] };
        return head;
    }
    for (let i = 0; i < cum.length - 1; i += 1) {
        if (sMeters <= cum[i + 1]) {
            const segment = cum[i + 1] - cum[i];
            const ratio = segment > 0 ? (sMeters - cum[i]) / segment : 0;
            const point = {
                latitude: points[i][1] + (points[i + 1][1] - points[i][1]) * ratio,
                longitude: points[i][0] + (points[i + 1][0] - points[i][0]) * ratio
            };
            return point;
        }
    }
    const last = points.length - 1;
    const tail = { latitude: points[last][1], longitude: points[last][0] };
    return tail;
}
/**
 * 把当前位置投影到路径折线上。
 * 返回 undefined = 路径无效或坐标非法。
 */
function routeProgressOf(line, here) {
    const cumulative = buildCumulative(line);
    if (cumulative === undefined)
        return undefined;
    return routeProgressOnCumulative(cumulative, here);
}
function routeProgressOnCumulative(cumulative, here) {
    if (!isFinite(here.latitude) || !isFinite(here.longitude))
        return undefined;
    const points = cumulative.points;
    const cum = cumulative.cum;
    // 本城市尺度下用平面近似（米），足够精确且算得快
    const kx = Math.cos(here.latitude * Math.PI / 180) * 111320;
    const ky = 110540;
    const px = here.longitude * kx;
    const py = here.latitude * ky;
    let bestDistance = Infinity;
    let bestIndex = 0;
    let bestRatio = 0;
    let bestWalked = 0;
    let bestLateral = 0;
    let bestBearing = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
        const ax = points[i][0];
        const ay = points[i][1];
        const bx = points[i + 1][0];
        const by = points[i + 1][1];
        const axm = ax * kx;
        const aym = ay * ky;
        const bxm = bx * kx;
        const bym = by * ky;
        const vx = bxm - axm;
        const vy = bym - aym;
        const lengthSquared = vx * vx + vy * vy;
        let ratio = 0;
        if (lengthSquared > 0) {
            ratio = ((px - axm) * vx + (py - aym) * vy) / lengthSquared;
        }
        if (ratio < 0)
            ratio = 0;
        if (ratio > 1)
            ratio = 1;
        const cx = axm + vx * ratio;
        const cy = aym + vy * ratio;
        const dx = px - cx;
        const dy = py - cy;
        const planar = Math.sqrt(dx * dx + dy * dy);
        if (planar < bestDistance) {
            bestDistance = planar;
            bestIndex = i;
            bestRatio = ratio;
            bestWalked = cum[i] + (cum[i + 1] - cum[i]) * ratio;
            // 该段行进朝向
            const bearingDegrees = segmentBearing(ay, ax, by, bx);
            bestBearing = bearingDegrees;
            // 横向偏移：相对行进方向，右正左负
            const rad = bearingDegrees * Math.PI / 180;
            const east = dx;
            const north = dy;
            // 行进方向单位向量（东, 北）
            const dirEast = Math.sin(rad);
            const dirNorth = Math.cos(rad);
            // 右方向 = 行进方向顺时针 90°
            const rightEast = Math.cos(rad);
            const rightNorth = -Math.sin(rad);
            bestLateral = east * rightEast + north * rightNorth;
            // 让 dirEast / dirNorth 参与计算，避免未来被误删（纵向偏差用于地面吸附）
            const along = east * dirEast + north * dirNorth;
            if (!isFinite(along))
                bestLateral = 0;
        }
    }
    const segmentStart = {
        latitude: points[bestIndex][1],
        longitude: points[bestIndex][0]
    };
    const segmentEnd = {
        latitude: points[bestIndex + 1][1],
        longitude: points[bestIndex + 1][0]
    };
    const snapped = {
        latitude: segmentStart.latitude + (segmentEnd.latitude - segmentStart.latitude) * bestRatio,
        longitude: segmentStart.longitude + (segmentEnd.longitude - segmentStart.longitude) * bestRatio
    };
    const progress = {
        walked: bestWalked,
        offRoute: bestDistance,
        total: cumulative.total,
        snapped: snapped,
        bearing: bestBearing,
        lateral: bestLateral
    };
    return progress;
}
/** 两点间的行进朝向（度，0 = 正北，顺时针） */
function segmentBearing(fromLat, fromLon, toLat, toLon) {
    const lat1 = fromLat * Math.PI / 180;
    const lat2 = toLat * Math.PI / 180;
    const dLon = (toLon - fromLon) * Math.PI / 180;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    const degrees = Math.atan2(y, x) * 180 / Math.PI;
    return (degrees + 360) % 360;
}
/**
 * 按规格计算迷雾窗口。
 * 前方 = min(260, 剩余-10)；后方 = min(140, 已走-5)。
 * 负数夹到 0（刚出发时后方为 0）。
 */
function fogWindow(walked, total) {
    const safeTotal = total > 0 ? total : 0;
    const safeWalked = Math.max(0, Math.min(walked, safeTotal));
    const remaining = Math.max(0, safeTotal - safeWalked);
    let ahead = Math.min(exports.FOG_AHEAD_MAX, remaining - exports.FOG_AHEAD_MARGIN);
    if (ahead < 0)
        ahead = 0;
    let behind = Math.min(exports.FOG_BEHIND_MAX, safeWalked - exports.FOG_BEHIND_MARGIN);
    if (behind < 0)
        behind = 0;
    const window = {
        ahead: ahead,
        behind: behind,
        startS: Math.max(0, safeWalked - behind),
        endS: Math.min(safeTotal, safeWalked + ahead),
        fade: exports.FOG_FADE_METERS,
        step: exports.FOG_STEP_METERS,
        remaining: remaining,
        // FOG_HIDE_REMAINING_METERS 已置 0（关闭整段隐藏），这里的比较自然永远为 false
        hidden: exports.FOG_HIDE_REMAINING_METERS > 0 && remaining < exports.FOG_HIDE_REMAINING_METERS
    };
    return window;
}
/**
 * 默认布局：**「你」在画面偏下（72%）**，和主流步行导航一致。
 *
 * 早期把它放在正中，后来放到 86%：前者让前方没多少余量、后者把用户挤到下边缘。
 * 72% 是折中：前方留出 68% 的屏高看路，脚下还留 28% 显示走过来的路，
 * 手指按住底部按钮也不会挡住「我在哪」。
 */
function defaultLayout(width, height) {
    const layout = {
        width: width,
        height: height,
        centerX: width / 2,
        centerY: height * 0.72,
        aheadPixels: height * 0.68,
        behindPixels: height * 0.28
    };
    return layout;
}
/**
 * 计算整块迷雾路径的绘制数据（UI 只负责把 segments/chevrons 画到 Canvas）。
 *
 * @param line 步行路线
 * @param here 当前位置（WGS-84）
 * @param layout 画布布局
 */
/**
 * @param upBearing 地图「朝上」的方向（设备罗盘）。不传则用路线行进方向（旧行为）。
 */
function fogGeometry(line, here, layout, upBearing, deviceHeading, locationAccuracyMeters) {
    const empty = {
        segments: [],
        chevrons: [],
        userX: layout.centerX,
        userY: layout.centerY,
        compassRotation: 0,
        userRotation: 0,
        caption: exports.FOG_CAPTION,
        hidden: false,
        remaining: 0,
        offRoute: 0,
        aheadMeters: 0
    };
    const cumulative = buildCumulative(line);
    if (cumulative === undefined) {
        empty.caption = '正在规划路径…';
        return empty;
    }
    const total = line.distanceMeters !== undefined && line.distanceMeters > 0
        ? line.distanceMeters
        : cumulative.total;
    const progress = routeProgressOnCumulative(cumulative, here);
    if (progress === undefined) {
        empty.caption = '正在规划路径…';
        return empty;
    }
    const up = upBearing !== undefined ? upBearing : progress.bearing;
    const userRotation = deviceHeading !== undefined && deviceHeading >= 0
        ? deviceHeading - up
        : 0;
    const window = fogWindow(progress.walked, total);
    empty.remaining = Math.round(window.remaining);
    empty.offRoute = Math.round(progress.offRoute);
    empty.aheadMeters = window.ahead;
    empty.compassRotation = (0, geo_1.normalizeSignedDegrees)(-up);
    empty.userRotation = (0, geo_1.normalizeSignedDegrees)(userRotation);
    // 「你」永远钉在 layout 的锚点（默认 72% 高）：地图跟着人动，而不是人在地图上跑。
    // 只有「剩余 < 60m 隐藏」和「正在规划」这两种情况才用 layout 默认值。
    empty.userX = layout.centerX;
    empty.userY = layout.centerY;
    // 保密：接近终点整段隐藏
    if (window.hidden) {
        empty.hidden = true;
        empty.caption = exports.NEARBY_COPY;
        empty.segments = [];
        empty.chevrons = [];
        empty.userX = layout.centerX;
        empty.userY = layout.centerY;
        return empty;
    }
    // 画布坐标换算：以「当前用户位置 here」为原点，朝上方向 = 设备朝向（跟随模式）或正北/路线方向。
    // 注意：绝不能用路线坐标系里的 progress.lateral 去扣减画布 x —— 一旦人转身（up ≠ progress.bearing），
    // 路线坐标系与屏幕坐标系不再平行，横向偏移会跑反甚至上下错位。直接相对 here 投影可保证任意朝向下
    // 路线、箭头与偏离虚线严格绕「你」刚体旋转。
    const bearingRad = up * Math.PI / 180;
    const sinB = Math.sin(bearingRad);
    const cosB = Math.cos(bearingRad);
    const kx = Math.cos(here.latitude * Math.PI / 180) * 111320;
    const ky = 110540;
    const aheadMeters = Math.max(window.ahead, 1);
    const scaleY = layout.aheadPixels / aheadMeters;
    const local = [];
    for (let s = window.startS; s <= window.endS + 0.001; s += window.step) {
        const at = pointAlongPath(cumulative, s);
        const east = (at.longitude - here.longitude) * kx;
        const north = (at.latitude - here.latitude) * ky;
        const along = east * sinB + north * cosB;
        const lateral = east * cosB - north * sinB;
        local.push({ s: s, along: along, lateral: lateral });
    }
    if (local.length >= 2) {
        // 统一比例尺：横向不做「压缩到刚好放得下」的适配。
        // 那样会把一条 200 米的路压成画布中间一指宽 —— 真导航地图是让路伸出屏幕边缘的。
        const scale = scaleY;
        const toScreen = (along, lateral) => {
            const point = {
                x: layout.centerX + lateral * scale,
                y: layout.centerY - along * scale
            };
            return point;
        };
        // ---------- 线段（两端渐隐） ----------
        const segments = [];
        for (let i = 0; i < local.length - 1; i += 1) {
            const a = local[i];
            const b = local[i + 1];
            const from = toScreen(a.along, a.lateral);
            const to = toScreen(b.along, b.lateral);
            const da = Math.min(a.s - window.startS, window.endS - a.s);
            const db = Math.min(b.s - window.startS, window.endS - b.s);
            const edge = Math.min(da, db);
            let opacity = edge / window.fade;
            if (opacity > 1)
                opacity = 1;
            if (opacity < 0)
                opacity = 0;
            if (opacity <= 0.02)
                continue;
            const isBehind = a.s < progress.walked;
            // 两端各延 0.9px，避免 butt 端点留下细缝
            const dx = to.x - from.x;
            const dy = to.y - from.y;
            const length = Math.sqrt(dx * dx + dy * dy);
            const ux = length > 0 ? dx / length : 0;
            const uy = length > 0 ? dy / length : 0;
            const segment = {
                x1: from.x - ux * 0.9,
                y1: from.y - uy * 0.9,
                x2: to.x + ux * 0.9,
                y2: to.y + uy * 0.9,
                behind: isBehind,
                opacity: isBehind ? opacity * exports.PATH_BEHIND_OPACITY : opacity,
                color: isBehind ? exports.PATH_BEHIND_COLOR : exports.PATH_AHEAD_COLOR,
                width: isBehind ? exports.PATH_BEHIND_WIDTH : exports.PATH_AHEAD_WIDTH
            };
            segments.push(segment);
        }
        empty.segments = segments;
        // ---------- 行进箭头（每 55 米） ----------
        const chevrons = [];
        const aheadLimit = window.ahead - exports.CHEVRON_TAIL_MARGIN;
        for (let offset = exports.CHEVRON_FIRST_METERS; offset <= aheadLimit; offset += exports.CHEVRON_SPACING_METERS) {
            const s = progress.walked + offset;
            if (s > window.endS)
                continue;
            const at = pointAlongPath(cumulative, s);
            const before = pointAlongPath(cumulative, Math.max(0, s - 4));
            const after = pointAlongPath(cumulative, Math.min(total, s + 4));
            const east = (at.longitude - here.longitude) * kx;
            const north = (at.latitude - here.latitude) * ky;
            const screen = toScreen(east * sinB + north * cosB, east * cosB - north * sinB);
            // 该处的行进朝向（相对「画布上方」）
            const localBearing = segmentBearing(before.latitude, before.longitude, after.latitude, after.longitude);
            const angle = (0, geo_1.normalizeSignedDegrees)(localBearing - up);
            let opacity = (window.ahead - offset) / window.fade;
            if (opacity > 1)
                opacity = 1;
            if (opacity < 0)
                opacity = 0;
            const chevron = {
                x: screen.x,
                y: screen.y,
                angle: angle,
                opacity: opacity
            };
            chevrons.push(chevron);
        }
        empty.chevrons = chevrons;
        // ---------- 「你」的位置：钉在画布正中 ----------
        empty.userX = layout.centerX;
        empty.userY = layout.centerY;
        // ---------- 偏离路径：从吸附点画虚线到「你」 ----------
        const deviated = Math.abs(progress.offRoute) >
            offRouteThreshold(locationAccuracyMeters);
        if (deviated) {
            const snappedEast = (progress.snapped.longitude - here.longitude) * kx;
            const snappedNorth = (progress.snapped.latitude - here.latitude) * ky;
            const snappedScreen = toScreen(snappedEast * sinB + snappedNorth * cosB, snappedEast * cosB - snappedNorth * sinB);
            const deviation = {
                x: empty.userX,
                y: empty.userY
            };
            if (Math.abs(snappedScreen.x - deviation.x) > 0.5 ||
                Math.abs(snappedScreen.y - deviation.y) > 0.5) {
                empty.deviateTo = snappedScreen;
            }
        }
        empty.caption = deviated
            ? '你离路径约 ' + String(Math.round(progress.offRoute)) + ' 米 · 前方 ' +
                String(Math.round(window.remaining)) + ' 米'
            : exports.FOG_CAPTION;
    }
    else {
        empty.caption = '正在规划路径…';
    }
    return empty;
}
/** 是否应该画「偏离路径」提示（带滞回，避免 GPS 抖动来回闪） */
function shouldShowOffRoute(offRoute, previousVisible, locationAccuracyMeters) {
    const threshold = offRouteThreshold(locationAccuracyMeters);
    if (previousVisible) {
        return offRoute > threshold - exports.OFF_ROUTE_HYSTERESIS_METERS;
    }
    return offRoute > threshold;
}
function offRouteThreshold(locationAccuracyMeters) {
    if (locationAccuracyMeters === undefined || !isFinite(locationAccuracyMeters) ||
        locationAccuracyMeters <= 0) {
        return exports.OFF_ROUTE_THRESHOLD_METERS;
    }
    return Math.max(exports.OFF_ROUTE_THRESHOLD_METERS, Math.min(exports.OFF_ROUTE_MAX_THRESHOLD_METERS, locationAccuracyMeters * 1.5));
}
/** 剩余时间估算：按 75 米/分钟 */
function estimatedMinutes(remainingMeters) {
    const minutes = Math.round(remainingMeters / 75);
    return minutes < 1 ? 1 : minutes;
}
// ============================================================
// 动态重新规划路线（偏航自动重算）
// ============================================================
/**
 * 偏离路线超过这个距离才算「走岔了」（米）。
 * 与 iOS JourneyView.loadRouteIfNeeded 的 max(45, accuracy*1.5) 保持一致。
 */
exports.REROUTE_OFF_METERS = 45;
/** GPS 精度差时把阈值放大：精度 30m 时间距要 45m 以上，避免一直「以为你走错了」 */
exports.REROUTE_ACCURACY_FACTOR = 1.5;
/** 两次重规划的最小间隔（毫秒）。与 iOS 的 12s 对齐，避免站在路口犹豫时疯狂打接口 */
exports.REROUTE_COOLDOWN_MS = 12000;
/** 距离目的地这么近就不再重规划（最后几十米重算没意义，还会让剩余距离跳动） */
exports.REROUTE_NEAR_TARGET_METERS = 60;
/**
 * 该不该重新规划路线？
 *
 * 真实场景：用户走到路口没按导航拐，或者抄近路、绕开施工 ——
 * 旧版只会显示「你离路径约 X 米」，路线永远指回原来的路，越走越离谱。
 *
 * 判定顺序（任一不满足就不重算）：
 *   1. 有路线、不在重算中、没暂停
 *   2. 还没到目的地附近
 *   3. 确实偏离够远
 *   4. 距上次重算够久（冷却）
 */
function shouldReroute(input) {
    if (!input.hasRoute)
        return false;
    if (input.pending)
        return false;
    if (input.paused)
        return false;
    if (!isFinite(input.offRoute) || input.offRoute < 0)
        return false;
    if (input.remainingMeters <= exports.REROUTE_NEAR_TARGET_METERS)
        return false;
    const accuracy = isFinite(input.accuracyMeters) && input.accuracyMeters > 0 ? input.accuracyMeters : 0;
    const threshold = Math.max(exports.REROUTE_OFF_METERS, accuracy * exports.REROUTE_ACCURACY_FACTOR);
    if (input.offRoute < threshold)
        return false;
    if (input.msSinceLastPlan < exports.REROUTE_COOLDOWN_MS)
        return false;
    return true;
}
