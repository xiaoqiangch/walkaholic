"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 埋惊喜回执（「被找到」）
 *
 * 移植自 apple/Shared/Core/SurpriseReceipt.swift。
 *
 * 埋惊喜是「给予」，但之前给完就断了：别人找到你的照片，你永远不知道。
 * 这一层把「被找到」变成一条回执，并在入口上点一个红点 ——
 * 成本最低的社交闭环：不用聊天、不用关注，只要有人走过你留照片的地方。
 *
 * 数据来源：GET /api/surprises/mine（登录用户或匿名设备标识都能查自己的）。
 * 服务端只回状态，不回照片正文。
 *
 * 纯 TypeScript：不 import 任何 @ohos.*，可在 Node 里单测。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SurpriseReceiptStore = exports.RECEIPTS_KEY = void 0;
exports.decodeReceipts = decodeReceipts;
/** 回执存档键（单独一个，不跟 profile 混在一起） */
exports.RECEIPTS_KEY = 'walkaholic.surprise.receipts.v1';
function cloneReceipt(receipt) {
    const copy = {
        id: receipt.id,
        areaLabel: receipt.areaLabel,
        finderName: receipt.finderName,
        foundAt: receipt.foundAt
    };
    if (receipt.readAt !== undefined)
        copy.readAt = receipt.readAt;
    return copy;
}
/** 解码一条回执（容错：缺字段用安全默认值） */
function decodeReceipt(value) {
    if (typeof value !== 'object' || value === null)
        return undefined;
    const record = value;
    const id = record['id'];
    if (typeof id !== 'string' || id.length === 0)
        return undefined;
    const receipt = {
        id: id,
        areaLabel: typeof record['areaLabel'] === 'string' ? record['areaLabel'] : '',
        finderName: typeof record['finderName'] === 'string' ? record['finderName'] : '有人',
        foundAt: typeof record['foundAt'] === 'number' ? record['foundAt'] : Date.now()
    };
    const readAt = record['readAt'];
    if (typeof readAt === 'number')
        receipt.readAt = readAt;
    return receipt;
}
/** 解码回执数组（服务端 / 本地存档共用） */
function decodeReceipts(value) {
    if (!Array.isArray(value))
        return [];
    const list = [];
    for (let i = 0; i < value.length; i += 1) {
        const receipt = decodeReceipt(value[i]);
        if (receipt !== undefined)
            list.push(receipt);
    }
    list.sort((a, b) => b.foundAt - a.foundAt);
    return list;
}
/** 回执仓库 */
class SurpriseReceiptStore {
    constructor(kv) {
        this.kv = kv;
        this.list = this.load();
    }
    /** 全部回执（按被找到时间倒序） */
    all() {
        return this.list.map((item) => cloneReceipt(item));
    }
    /** 未读数量（首页入口红点 / 数字用） */
    unreadCount() {
        let count = 0;
        for (let i = 0; i < this.list.length; i += 1) {
            if (this.list[i].readAt === undefined)
                count += 1;
        }
        return count;
    }
    /** 最近一条未读（卡片上写「被谁找到了」） */
    latestUnread() {
        for (let i = 0; i < this.list.length; i += 1) {
            if (this.list[i].readAt === undefined)
                return cloneReceipt(this.list[i]);
        }
        return undefined;
    }
    /**
     * 合并服务端回执：新条目插入，已有条目只更新寻者与时间，保留本地已读状态。
     * 返回是否有「新的未读」——有才值得点红点。
     */
    merge(remote) {
        if (remote.length === 0) {
            const merged = { list: this.all(), hasNew: false };
            return merged;
        }
        const index = new Map();
        for (let i = 0; i < this.list.length; i += 1) {
            index.set(this.list[i].id, this.list[i]);
        }
        let hasNew = false;
        for (let i = 0; i < remote.length; i += 1) {
            const incoming = remote[i];
            const existing = index.get(incoming.id);
            if (existing !== undefined) {
                existing.areaLabel = incoming.areaLabel;
                existing.finderName = incoming.finderName;
                existing.foundAt = incoming.foundAt;
            }
            else {
                index.set(incoming.id, cloneReceipt(incoming));
                hasNew = true;
            }
        }
        const next = Array.from(index.values());
        next.sort((a, b) => b.foundAt - a.foundAt);
        this.list = next;
        this.persist();
        const result = { list: this.all(), hasNew: hasNew };
        return result;
    }
    /** 全部标记已读（红点熄灭） */
    markAllRead(now) {
        let changed = false;
        for (let i = 0; i < this.list.length; i += 1) {
            if (this.list[i].readAt === undefined) {
                this.list[i].readAt = now;
                changed = true;
            }
        }
        if (changed)
            this.persist();
    }
    removeAll() {
        this.list = [];
        try {
            this.kv.delete(exports.RECEIPTS_KEY);
        }
        catch (error) {
            /* 清空失败不影响当前会话 */
        }
    }
    persist() {
        try {
            this.kv.putString(exports.RECEIPTS_KEY, JSON.stringify(this.list));
        }
        catch (error) {
            /* 持久化失败不影响当前会话 */
        }
    }
    load() {
        const text = this.kv.getString(exports.RECEIPTS_KEY);
        if (text === undefined || text.length === 0)
            return [];
        try {
            return decodeReceipts(JSON.parse(text));
        }
        catch (error) {
            return [];
        }
    }
}
exports.SurpriseReceiptStore = SurpriseReceiptStore;
