"use strict";
/**
 * 传感器朝向 → 罗盘方位角的换算（纯函数，可单测）
 *
 * 为什么单独抽出来
 * ----------------
 * 这个符号约定已经被改错过两次（`db33bb7` 把 360-alpha 去掉，之后又改回来），
 * 每次都是「猜」—— 而猜错的后果是整个首页罗盘镜像反着转，用户看到的方位全错。
 * 抽成纯函数 + 单测，至少能让「改的时候知不知道自己在改什么」变成硬约束。
 *
 * 约定说明
 * --------
 * `@ohos.sensor` 的 ORIENTATION 上报 `alpha`，SDK 文档原文：
 *   "Rotation angle of the device around the z-axis, that is, the yaw angle, in degrees."
 *
 * 设备坐标系里 +Z 指向屏幕外（朝向用户）。按右手定则，绕 +Z 的正向旋转
 * 从屏外看是**逆时针** —— 也就是手机朝东时 alpha ≈ 270，朝西时 ≈ 90。
 *
 * 但本 App 内部（DirectionDial 的 -heading 旋转层、JourneyView 的 heading-up、
 * FogPath 的用户朝向扇形）统一用**罗盘方位角**：
 *   0 = 正北，顺时针递增（东 = 90，南 = 180，西 = 270）
 *
 * 所以必须换算：heading = (360 - alpha) % 360
 *
 * ⚠️ 这一条仍需真机确认：不同 ROM 的驱动实现对 alpha 的符号处理偶有差异。
 * 如果真机上「转手机时罗盘反向转」，把下面的 `ALPHA_IS_COUNTER_CLOCKWISE`
 * 改成 false 即可（等价于 heading = alpha），不要直接改公式。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALPHA_IS_COUNTER_CLOCKWISE = void 0;
exports.alphaToHeading = alphaToHeading;
/** alpha 是否逆时针为正（按 SDK 文档的 yaw 定义，默认 true） */
exports.ALPHA_IS_COUNTER_CLOCKWISE = true;
/**
 * 把传感器 alpha 换成罗盘方位角（0=正北，顺时针）。
 * 非有限值返回 -1（调用方据此判断「没有有效朝向」）。
 */
function alphaToHeading(alpha) {
    if (typeof alpha !== 'number' || !isFinite(alpha))
        return -1;
    const normalized = ((alpha % 360) + 360) % 360;
    if (exports.ALPHA_IS_COUNTER_CLOCKWISE) {
        return ((360 - normalized) % 360 + 360) % 360;
    }
    return normalized;
}
