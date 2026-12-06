"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 移植版 —— 核心数据契约
 *
 * 这是「逻辑层」与「UI 层」之间唯一的契约文件。
 * 逻辑层（core/*.ts）只依赖这里定义的类型；UI 层只调用 store.ts 的公开 API。
 *
 * 移植来源：apple/Shared/Core/Models.swift（字段一一对应，勿擅自改名）
 *
 * ArkTS 约束（写实现时注意）：
 * - 不使用 any / unknown 泛滥；参数与返回值显式标注类型
 * - 不使用结构类型隐式匹配传入对象字面量（ArkTS 要求显式接口）
 * - 不使用 Function 类型做属性；回调用明确的函数签名
 * - 不使用解构赋值中的默认值嵌套、不使用 as 断言绕过类型
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.XP_CONSOLATION = exports.XP_AUTHOR = exports.XP_SEEKER = exports.XP_BURY = exports.PHOTO_PASS_THRESHOLD = exports.HINT_THRESHOLDS = exports.ARRIVE_THRESHOLD_METERS = exports.QuestEventType = exports.QuestPhase = exports.Area = exports.WalkDuration = exports.DRIVE_RESUME_METERS = exports.PARKING_TOLERANCE_METERS = exports.PARKING_RADIUS_METERS = exports.ROAM_MAX_METERS = exports.ROAM_MIN_METERS = exports.ExploreScope = exports.Mood = exports.Rarity = void 0;
exports.isRoamJourney = isRoamJourney;
// ============================================================
// 基础枚举
// ============================================================
/** 稀有度：常见 / 稀有 / 史诗 / 隐藏 */
var Rarity;
(function (Rarity) {
    Rarity["Common"] = "common";
    Rarity["Rare"] = "rare";
    Rarity["Epic"] = "epic";
    Rarity["Hidden"] = "hidden";
})(Rarity || (exports.Rarity = Rarity = {}));
/** 心情：放空 / 发现 / 热闹 */
var Mood;
(function (Mood) {
    Mood["Drift"] = "drift";
    Mood["Discover"] = "discover";
    Mood["Lively"] = "lively";
})(Mood || (exports.Mood = Mood = {}));
/**
 * 抽盒范围：走路去，还是先开车到附近再走（对应 iOS ExploreScope）
 *
 * 「远程漫游」解决的问题：城市里真正有意思的地方往往不在你楼下。
 * 但直接抽 20 公里外的点，用户没法走过去 ——
 * 所以漫游模式的规则是：**先开车到目的地 1 公里内停车，剩下的路才开始步行探索**。
 */
var ExploreScope;
(function (ExploreScope) {
    ExploreScope["Walk"] = "walk";
    ExploreScope["Roam"] = "roam";
})(ExploreScope || (exports.ExploreScope = ExploreScope = {}));
/** 远程漫游下限（米）：低于它就不该用漫游 */
exports.ROAM_MIN_METERS = 10000;
/** 远程漫游上限（米）：再远就不适合一日往返 */
exports.ROAM_MAX_METERS = 20000;
/** 停车圈（米）：进入这个半径才开始步行探索，也是线索开始解锁的地方 */
exports.PARKING_RADIUS_METERS = 1000;
/** 手动「已停车」的容忍半径（米）：停车场 GPS 常飘，给到 2.2 公里 */
exports.PARKING_TOLERANCE_METERS = 2200;
/** 反过来：手动标记后又把车开走，离开这个半径就自动退回开车段 */
exports.DRIVE_RESUME_METERS = 3500;
/** 抽到的总里程是否属于「需要先开车」的漫游旅程（旧数据兜底用） */
function isRoamJourney(totalMeters) {
    return totalMeters >= exports.ROAM_MIN_METERS * 0.6;
}
/** 时长：15 / 30 / 60 分钟 */
var WalkDuration;
(function (WalkDuration) {
    WalkDuration[WalkDuration["M15"] = 15] = "M15";
    WalkDuration[WalkDuration["M30"] = 30] = "M30";
    WalkDuration[WalkDuration["M60"] = 60] = "M60";
})(WalkDuration || (exports.WalkDuration = WalkDuration = {}));
/** 区域：附近 / 河边 / 老城区 */
var Area;
(function (Area) {
    Area["Near"] = "near";
    Area["River"] = "river";
    Area["OldTown"] = "oldtown";
})(Area || (exports.Area = Area = {}));
/** 旅程阶段 */
var QuestPhase;
(function (QuestPhase) {
    QuestPhase["Idle"] = "idle";
    QuestPhase["Walking"] = "walking";
    QuestPhase["Arrived"] = "arrived";
    QuestPhase["Revealed"] = "revealed";
    QuestPhase["Collected"] = "collected";
})(QuestPhase || (exports.QuestPhase = QuestPhase = {}));
// ============================================================
// 旅程会话
// ============================================================
/** 旅程事件：定位推进产生，UI 据此播放线索解锁 / 到达 / 揭晓 */
var QuestEventType;
(function (QuestEventType) {
    QuestEventType["HintUnlocked"] = "hintUnlocked";
    QuestEventType["Arrived"] = "arrived";
    QuestEventType["Revealed"] = "revealed";
})(QuestEventType || (exports.QuestEventType = QuestEventType = {}));
// ============================================================
// 常量（与苹果版保持一致，改之前先看 docs/status.md 的演示口径）
// ============================================================
exports.ARRIVE_THRESHOLD_METERS = 30;
exports.HINT_THRESHOLDS = [400, 200, 60];
/** 照片复刻判定阈值：相似度 >= 0.45 算找到 */
exports.PHOTO_PASS_THRESHOLD = 0.45;
/** 埋下一颗惊喜立即获得的探索值 */
exports.XP_BURY = 30;
/** 寻到者奖励 */
exports.XP_SEEKER = 80;
/** 作者奖励 */
exports.XP_AUTHOR = 40;
/** 没找到的安慰奖（每次惊喜只发一次） */
exports.XP_CONSOLATION = 10;
