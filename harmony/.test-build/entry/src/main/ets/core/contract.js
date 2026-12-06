"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS — UI 层与逻辑层的调用契约
 *
 * UI 只允许通过 `getStore()` 拿到唯一的 store 实例，并调用这里声明的方法。
 * 实现文件：core/store.ts（由逻辑层负责）。本文件只有类型声明，不含实现。
 *
 * 数据流（单向）：
 *   UI 交互 → store 方法 → 修改内部状态 → 返回结果
 *   UI 在页面 onPageShow / 交互后调用 store.snapshot() 读取最新状态重绘
 *
 * 这样和苹果版 `@Observable WalkaholicStore` 的语义一致：
 * 每次操作后 UI 重新读 snapshot，不做双向绑定。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.Rarity = exports.QuestPhase = void 0;
const types_1 = require("./types");
Object.defineProperty(exports, "QuestPhase", { enumerable: true, get: function () { return types_1.QuestPhase; } });
Object.defineProperty(exports, "Rarity", { enumerable: true, get: function () { return types_1.Rarity; } });
