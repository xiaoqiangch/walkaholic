"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 圈子 / 排行榜
 *
 * 移植自 apple/Shared/Core/SocialFeed.swift（MVP 无后端，全部本地 mock）。
 * 反应键使用契约里的 eyes / heart / next（对应羡慕 / 一起 / 下次带我）。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEMO_TOGETHER_CODE = void 0;
exports.makeTogetherCode = makeTogetherCode;
exports.mockPosts = mockPosts;
exports.demoMinePosts = demoMinePosts;
exports.feedWithMine = feedWithMine;
exports.leaderboard = leaderboard;
exports.clonePost = clonePost;
exports.cloneLeaderboardEntry = cloneLeaderboardEntry;
const types_1 = require("./types");
const engine_1 = require("./engine");
/** 演示用同频码（design-system §7 / Web 原型一致） */
exports.DEMO_TOGETHER_CODE = 'K7M2QX';
const TOGETHER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** 生成 6 位同频码（去掉易混字符），同 seed 可复现 */
function makeTogetherCode(seed) {
    const generator = new engine_1.SeededGenerator(seed);
    let code = '';
    for (let i = 0; i < 6; i += 1) {
        const index = generator.nextInt(TOGETHER_ALPHABET.length);
        code += TOGETHER_ALPHABET.charAt(index);
    }
    return code;
}
function reactions(eyes, heart, next) {
    const value = {
        eyes: eyes,
        heart: heart,
        next: next
    };
    return value;
}
function emptyReacted() {
    const value = {
        eyes: false,
        heart: false,
        next: false
    };
    return value;
}
function mockPost(id, authorName, authorEmoji, placeName, categoryEmoji, rarity, caption, createdAt, eyes, heart, next) {
    const post = {
        id: id,
        authorName: authorName,
        authorEmoji: authorEmoji,
        placeName: placeName,
        categoryEmoji: categoryEmoji,
        rarity: rarity,
        caption: caption,
        createdAt: createdAt,
        reactions: reactions(eyes, heart, next),
        reacted: emptyReacted(),
        isMine: false
    };
    return post;
}
/** 好友动态（相对时间；4 条 mock） */
function mockPosts(now) {
    return [
        mockPost('mock-1', '小满', '🐱', '旧仓库改的书店', '📚', types_1.Rarity.Rare, '本来只想路过，结果在里面坐了一个小时。', now - 12 * 60 * 1000, 12, 3, 5),
        mockPost('mock-2', '阿岛', '🎧', '桥洞下的小块涂鸦墙', '🎨', types_1.Rarity.Epic, '桥洞里回声很大，我对着墙说了句「你好」，它回了我三遍。', now - 48 * 60 * 1000, 21, 6, 9),
        mockPost('mock-3', '77', '🌙', '24 小时自助洗衣店', '🧺', types_1.Rarity.Hidden, '凌晨两点，洗衣机转起来像宇宙飞船。', now - 3 * 3600 * 1000, 31, 2, 14),
        mockPost('mock-4', '老陈', '🍜', '小馄饨摊的第三张塑料凳', '🥟', types_1.Rarity.Rare, '第三张凳子真的会晃。老板说那是他故意的。', now - 6 * 3600 * 1000, 8, 4, 2)
    ];
}
function minePost(id, authorName, placeName, categoryEmoji, rarity, caption, createdAt, eyes, heart, next) {
    const post = {
        id: id,
        authorName: authorName,
        authorEmoji: '🫥',
        placeName: placeName,
        categoryEmoji: categoryEmoji,
        rarity: rarity,
        caption: caption,
        createdAt: createdAt,
        reactions: reactions(eyes, heart, next),
        reacted: emptyReacted(),
        isMine: true
    };
    return post;
}
/** 本人演示动态（DemoData.madePosts，2 条） */
function demoMinePosts(now, authorName) {
    return [
        minePost('mine-1', authorName, '旧仓库改的书店', '📚', types_1.Rarity.Rare, '本来只想路过，结果在里面坐了一个小时。', now - 26 * 60 * 1000, 9, 2, 4),
        minePost('mine-2', authorName, '河边的第七张长椅', '🪑', types_1.Rarity.Common, '坐了一会儿，什么也没想。', now - 2 * 86400 * 1000, 4, 1, 0)
    ];
}
/** 圈子动态：本人发布置顶 + 好友 mock */
function feedWithMine(mine, now) {
    return mine.concat(mockPosts(now));
}
/** 周榜（含本人；老陈 285，保证 305 分时本人第 4 —— 与 design-system §7 一致） */
/**
 * 周榜：**只有本人**。
 *
 * 之前这里写死了小满 / 阿岛 / 77 / 老陈 四个虚构用户的分数 ——
 * 属于「虚构内容」，产品红线禁止。真实好友榜要等账号服务提供，届时再填。
 */
function leaderboard(profile) {
    const me = {
        id: 'me',
        name: profile.name,
        emoji: profile.avatarEmoji,
        score: profile.weeklySurprise,
        isMe: true
    };
    return [me];
}
/** 深拷贝一条动态（快照用，避免 UI 改内部对象） */
function clonePost(post) {
    const reactionCopy = {};
    const keys = Object.keys(post.reactions);
    for (let i = 0; i < keys.length; i += 1) {
        reactionCopy[keys[i]] = post.reactions[keys[i]];
    }
    const reactedCopy = {};
    if (post.reacted !== undefined) {
        const reactedKeys = Object.keys(post.reacted);
        for (let i = 0; i < reactedKeys.length; i += 1) {
            reactedCopy[reactedKeys[i]] = post.reacted[reactedKeys[i]];
        }
    }
    const copy = {
        id: post.id,
        authorName: post.authorName,
        authorEmoji: post.authorEmoji,
        placeName: post.placeName,
        categoryEmoji: post.categoryEmoji,
        rarity: post.rarity,
        caption: post.caption,
        createdAt: post.createdAt,
        reactions: reactionCopy,
        reacted: reactedCopy,
        isMine: post.isMine
    };
    return copy;
}
/** 深拷贝排行榜条目 */
function cloneLeaderboardEntry(entry) {
    const copy = {
        id: entry.id,
        name: entry.name,
        emoji: entry.emoji,
        score: entry.score,
        isMe: entry.isMe
    };
    return copy;
}
