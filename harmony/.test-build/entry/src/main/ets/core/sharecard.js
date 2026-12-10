"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 疆域身份卡（分享卡）布局
 *
 * 分享卡是一张 720×960 的图片（docs/territory.md §展示要求 3）：
 * 爵位色带 / 印章 / 爵位名 / 释义 / 疆域形状 / 三项数据 / 页脚。
 *
 * 为什么把布局抽到 core：
 *   Canvas 画出来的东西只能在真机上看，但「每块该放在哪、字是什么」全是纯计算。
 *   放 core 里就能用 Node 断言：不出界、不重叠、文案与 Web 逐字一致、无疆域时不画假多边形。
 *   UI（components/TerritoryShareCard.ets）只负责把这份 layout 画到 Canvas 上。
 *
 * 纯函数、零 `@ohos.*` 依赖。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CARD_FOOTER_BRAND = exports.CARD_EMPTY_TERRITORY_TEXT = exports.CARD_TEXT_TERTIARY = exports.CARD_TEXT_SECONDARY = exports.CARD_TEXT_PRIMARY = exports.CARD_BG_BOTTOM = exports.CARD_BG_TOP = exports.FOOTER_Y = exports.STAT_ROW_Y = exports.MAP_PADDING = exports.MAP_SIZE = exports.MAP_TOP = exports.DESC_Y = exports.TITLE_Y = exports.SEAL_RADIUS = exports.SEAL_CENTER_Y = exports.SEAL_CENTER_X = exports.BAND_HEIGHT = exports.CARD_HEIGHT = exports.CARD_WIDTH = void 0;
exports.fitHullToBox = fitHullToBox;
exports.fitSegmentsToBox = fitSegmentsToBox;
exports.formatCardDate = formatCardDate;
exports.shareCardLayout = shareCardLayout;
const territory_1 = require("./territory");
// ============================================================
// 画布尺寸（Web renderTerritoryCard 同款 720×960）
// ============================================================
/** 逻辑尺寸（vp）；实际导出时 ×scale 渲染 */
exports.CARD_WIDTH = 720;
exports.CARD_HEIGHT = 960;
/** 顶部爵位色带高度 */
exports.BAND_HEIGHT = 10;
/** 印章圆心与半径 */
exports.SEAL_CENTER_X = exports.CARD_WIDTH / 2;
exports.SEAL_CENTER_Y = 150;
exports.SEAL_RADIUS = 62;
/** 标题 / 释义基线 */
exports.TITLE_Y = 268;
exports.DESC_Y = 305;
/** 疆域图形区域（正方形） */
exports.MAP_TOP = 350;
exports.MAP_SIZE = 340;
/** 图形区域内留白（顶点小圆不被裁掉） */
exports.MAP_PADDING = 24;
/** 数据行基线 */
exports.STAT_ROW_Y = exports.MAP_TOP + exports.MAP_SIZE + 40;
/** 页脚基线 */
exports.FOOTER_Y = exports.CARD_HEIGHT - 56;
/** 卡片背景（v5 静测绘浅灰纸底 + 纯白画纸） */
exports.CARD_BG_TOP = '#F2F3F5';
exports.CARD_BG_BOTTOM = '#FFFFFF';
/** 文字色（卡内固定浅色背景，v5 炭黑墨色） */
exports.CARD_TEXT_PRIMARY = '#14161A';
exports.CARD_TEXT_SECONDARY = '#5C626B';
exports.CARD_TEXT_TERTIARY = '#8E94A0';
/**
 * 把平面米坐标的凸包「装进」一个方框，并翻转 Y 轴。
 *
 * 做法与 Web `renderTerritoryCard` 一致：取包围盒 → 等比缩放 → 居中 → `y` 取反。
 * 返回值都是画布坐标（可以直接 `moveTo/lineTo`）。
 */
function fitHullToBox(hull, boxX, boxY, boxW, boxH) {
    const out = [];
    if (hull.length < 3 || boxW <= 0 || boxH <= 0)
        return out;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < hull.length; i += 1) {
        if (hull[i].x < minX)
            minX = hull[i].x;
        if (hull[i].x > maxX)
            maxX = hull[i].x;
        if (hull[i].y < minY)
            minY = hull[i].y;
        if (hull[i].y > maxY)
            maxY = hull[i].y;
    }
    // 退化（共线）时给 1 米兜底，避免除零
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min(boxW / spanX, boxH / spanY);
    const centerX = boxX + boxW / 2;
    const centerY = boxY + boxH / 2;
    const hullCenterX = (minX + maxX) / 2;
    const hullCenterY = (minY + maxY) / 2;
    for (let i = 0; i < hull.length; i += 1) {
        const point = {
            x: centerX + (hull[i].x - hullCenterX) * scale,
            // 翻转：数学 y 向上，画布 y 向下
            y: centerY - (hull[i].y - hullCenterY) * scale
        };
        out.push(point);
    }
    return out;
}
/** 按 hull 同一坐标系把轨迹分段映射进分享卡图形方框 */
function fitSegmentsToBox(segments, hull, boxX, boxY, boxW, boxH) {
    if (segments.length === 0 || hull.length < 3 || boxW <= 0 || boxH <= 0)
        return [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < hull.length; i += 1) {
        if (hull[i].x < minX)
            minX = hull[i].x;
        if (hull[i].x > maxX)
            maxX = hull[i].x;
        if (hull[i].y < minY)
            minY = hull[i].y;
        if (hull[i].y > maxY)
            maxY = hull[i].y;
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min(boxW / spanX, boxH / spanY);
    const centerX = boxX + boxW / 2;
    const centerY = boxY + boxH / 2;
    const hullCenterX = (minX + maxX) / 2;
    const hullCenterY = (minY + maxY) / 2;
    const out = [];
    for (let s = 0; s < segments.length; s += 1) {
        const seg = segments[s];
        if (seg.length < 2)
            continue;
        const mapped = [];
        for (let i = 0; i < seg.length; i += 1) {
            mapped.push({
                x: centerX + (seg[i].x - hullCenterX) * scale,
                y: centerY - (seg[i].y - hullCenterY) * scale
            });
        }
        out.push(mapped);
    }
    return out;
}
/** 无疆域时卡片上写什么（与 Web `再开 3 个盲盒即可围出疆域` 同义） */
exports.CARD_EMPTY_TERRITORY_TEXT = '再开 3 个盲盒即可围出疆域';
/** 页脚品牌名（与 docs「步谜 StepRiddle」一致；本工程品牌已改为 步迷 Walkaholic） */
exports.CARD_FOOTER_BRAND = '步迷 Walkaholic';
/** 页脚日期格式：2026-11-20 */
function formatCardDate(timestampMs) {
    const date = new Date(timestampMs);
    const month = date.getMonth() + 1 < 10
        ? '0' + String(date.getMonth() + 1)
        : String(date.getMonth() + 1);
    const day = date.getDate() < 10 ? '0' + String(date.getDate()) : String(date.getDate());
    return String(date.getFullYear()) + '-' + month + '-' + day;
}
/**
 * 生成整张分享卡的布局。
 *
 * @param stats 疆域统计（hull 为空 → 不画多边形）
 * @param rankResult 爵位 + 进度
 * @param nowMs 当前时间（页脚日期）
 */
function shareCardLayout(stats, rankResult, nowMs, fief, trackSegmentsFlat) {
    const rank = rankResult.rank;
    const boxX = exports.CARD_WIDTH / 2 - exports.MAP_SIZE / 2 + exports.MAP_PADDING;
    const boxY = exports.MAP_TOP + exports.MAP_PADDING;
    const boxSize = exports.MAP_SIZE - exports.MAP_PADDING * 2;
    const polygon = fitHullToBox(stats.hull, boxX, boxY, boxSize, boxSize);
    const mappedSegments = trackSegmentsFlat !== undefined
        ? fitSegmentsToBox(trackSegmentsFlat, stats.hull, boxX, boxY, boxSize, boxSize)
        : [];
    const accentColor = fief !== undefined && fief.fief.length > 0
        ? fief.visual.color
        : rank.color;
    const stats3 = [
        {
            value: (0, territory_1.formatTerritoryArea)(stats.areaKm2),
            label: '疆域面积',
            x: exports.CARD_WIDTH * 0.5 / 3,
            y: exports.STAT_ROW_Y,
            labelY: exports.STAT_ROW_Y + 34
        },
        {
            value: String(stats.pointCount),
            label: '占领地点',
            x: exports.CARD_WIDTH * 1.5 / 3,
            y: exports.STAT_ROW_Y,
            labelY: exports.STAT_ROW_Y + 34
        },
        {
            value: (0, territory_1.formatTerritorySpan)(stats.spanM),
            label: '最长跨度',
            x: exports.CARD_WIDTH * 2.5 / 3,
            y: exports.STAT_ROW_Y,
            labelY: exports.STAT_ROW_Y + 34
        }
    ];
    const layout = {
        width: exports.CARD_WIDTH,
        height: exports.CARD_HEIGHT,
        color: accentColor,
        seal: rank.seal,
        sealX: exports.SEAL_CENTER_X,
        sealY: exports.SEAL_CENTER_Y,
        sealRadius: exports.SEAL_RADIUS,
        title: fief !== undefined && fief.title.length > 0 ? fief.title : rank.title,
        titleY: exports.TITLE_Y,
        desc: fief !== undefined && fief.fief.length > 0 ? fief.basis : rank.desc,
        descY: exports.DESC_Y,
        polygon: polygon,
        emptyTerritoryText: exports.CARD_EMPTY_TERRITORY_TEXT,
        emptyTerritoryY: exports.MAP_TOP + exports.MAP_SIZE / 2,
        stats: stats3,
        footer: exports.CARD_FOOTER_BRAND + ' · ' + formatCardDate(nowMs),
        footerY: exports.FOOTER_Y
    };
    if (fief !== undefined) {
        layout.crest = fief.crest;
        layout.motif = fief.motif;
        layout.featureLabel = fief.featureLabel;
        layout.featureColor = fief.visual.color;
        layout.featureBg = fief.visual.accentBg;
        layout.rankOrder = fief.visual.rankOrder;
        layout.basis = fief.basis;
    }
    if (mappedSegments.length > 0) {
        layout.trackSegments = mappedSegments;
    }
    return layout;
}
