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
 * `@kit.SensorServiceKit` (`@ohos.sensor`) 的 `SensorId.ORIENTATION` 上报 `alpha`
 * （方位角 / azimuth），底层由加速度计 + 磁力计构造旋转矩阵 R（设备系 → 世界 ENU 系），
 * 通过 `SensorAlgorithm::GetDirection` 计算 `atan2(R[1], R[4])`（4×4 矩阵为 `R[5]`）：
 *   - `R[1]` = 设备顶边 (+Y) 在世界正东 (+East) 上的投影
 *   - `R[4]` = 设备顶边 (+Y) 在世界正北 (+North) 上的投影
 * 因此与 Android `SensorManager.getOrientation` / 华为鸿蒙指南针文档完全一致：
 *   **0 = 正北，顺时针递增（90 = 正东，180 = 正南，270 = 正西）**。
 *
 * 历史教训：此前误把 `atan2(R[1], R[5])` 当成了 W3C Web 的逆时针定义，
 * 把 `ALPHA_IS_COUNTER_CLOCKWISE` 设为 true 并做 `360 - alpha`，导致真机在
 * 跟随模式下朝东被算成朝西（270°）、朝西被算成朝东（90°），箭头与路径方向
 * 颠倒 180° 且转身时地图反着旋转。
 *
 * 本 App 内部（DirectionDial、JourneyView、FogPath）同样统一用顺时针方位角
 * （0 = 正北，东 = 90，南 = 180，西 = 270），所以直接归一化到 [0, 360) 即可。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALPHA_IS_COUNTER_CLOCKWISE = void 0;
exports.alphaToHeading = alphaToHeading;
/** alpha 是否逆时针为正（HarmonyOS SensorId.ORIENTATION 为顺时针方位角，故为 false） */
exports.ALPHA_IS_COUNTER_CLOCKWISE = false;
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
