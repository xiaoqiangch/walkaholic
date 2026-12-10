/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 疆域与爵位
 *
 * 唯一规格：docs/territory.md；Web 参考实现：prototype/web/territory.js（9 项单测）。
 * 三端（Web / iOS / HarmonyOS）的爵位表、算法、格式化必须逐字/逐值一致。
 *
 * ## 概念
 * - 每个「成功开盒」的**真实地点**（必须有真实坐标）= 一个已占领的点
 * - 这些点的**凸包面积** = 用户的「疆域」
 * - 疆域面积决定爵位（中国古代五等爵 + 扩展）
 *
 * 为什么用凸包：要的是「围起来的最大面积」。凸包 = 能包住所有点的最小凸多边形，
 * 也就是用户能围出的最大地盘。不是逐点算，是整体版图。
 *
 * **只统计真实地点**：内置演示地点没有真实坐标，不计入疆域（与「不造假」原则一致）。
 *
 * 纯函数、零 `@ohos.*` 依赖，可在 Node 里直接测。
 */

import { GeoPoint, Place } from './types';

// ============================================================
// 1. 中国古代爵位体系（docs/territory.md 表格，逐字一致）
//
// 周代五等爵：公、侯、伯、子、男（公爵最高）
// 之下设「士」，之上设「王」（加分项，需极大疆域）
// ============================================================

export interface TerritoryRank {
  key: string;
  /** 序号 0…7（越大越高） */
  order: number;
  /** 爵位名 */
  title: string;
  /** 印章字（圆形印章里那一个汉字） */
  seal: string;
  /** 门槛：平方公里 */
  thresholdKm2: number;
  /**
   * 最少探索点数（docs/territory.md §三、点数门槛）。
   *
   * 为什么需要：凸包只看面积 → 在远处 4 个角各开一个盲盒就能围出上千 km² 直接封王。
   * 加一条「最少点数」后，4 点围 1163 km² 会从「王」降到「士」。
   */
  minPoints: number;
  /** 主色（#RRGGBB） */
  color: string;
  /** 释义（一句话） */
  desc: string;
}

export const TERRITORY_RANKS: TerritoryRank[] = [
  { key: 'commoner', order: 0, title: '白身', seal: '民', thresholdKm2: 0, minPoints: 0, color: '#9CA3AF', desc: '还没有自己的疆域' },
  { key: 'shi', order: 1, title: '士', seal: '士', thresholdKm2: 0.05, minPoints: 3, color: '#64748B', desc: '初立门户，方寸之地' },
  { key: 'nan', order: 2, title: '男爵', seal: '男', thresholdKm2: 0.3, minPoints: 5, color: '#0EA5E9', desc: '一街一巷，始有封地' },
  { key: 'zi', order: 3, title: '子爵', seal: '子', thresholdKm2: 1.2, minPoints: 7, color: '#14B8A6', desc: '数坊之间，渐成版图' },
  { key: 'bo', order: 4, title: '伯爵', seal: '伯', thresholdKm2: 4, minPoints: 9, color: '#5B6CFF', desc: '半城风物，已在掌中' },
  { key: 'hou', order: 5, title: '侯爵', seal: '侯', thresholdKm2: 12, minPoints: 12, color: '#8B5CF6', desc: '纵横十余里，一方之望' },
  { key: 'gong', order: 6, title: '公爵', seal: '公', thresholdKm2: 30, minPoints: 15, color: '#F59E0B', desc: '半壁城池，位极人臣' },
  { key: 'wang', order: 7, title: '王', seal: '王', thresholdKm2: 80, minPoints: 21, color: '#EF4444', desc: '一城之主，疆域无出其右' }
];

/** 最低爵位（白身） */
export function baseRank(): TerritoryRank {
  return TERRITORY_RANKS[0];
}

/** 最高爵位（王） */
export function topRank(): TerritoryRank {
  return TERRITORY_RANKS[TERRITORY_RANKS.length - 1];
}

/** 按 key 找爵位；找不到返回白身 */
export function rankByKey(key: string): TerritoryRank {
  for (let i = 0; i < TERRITORY_RANKS.length; i += 1) {
    if (TERRITORY_RANKS[i].key === key) return TERRITORY_RANKS[i];
  }
  return baseRank();
}

// ============================================================
// 2. 几何：投影 / 凸包 / 面积
// ============================================================

/** 平面坐标（米） */
export interface PlanePoint {
  x: number;
  y: number;
}

/**
 * 叉积容差（单位 **m²**）。
 *
 * 这是本文件最关键的一个常量（Web 版踩过的坑）：
 * 严格用 `cross > 0` 判「左转」时，浮点误差会让共线的三点偶尔被判成左转，
 * 于是凸包里留下一个面积约 1e-12 m² 的退化细长三角 —— 面积还是对的，
 * 但顶点数、跨度和画出来的形状都会错。
 * `<= 0.5 m²` 以下一律视为共线并弹出，城市尺度下 0.5 m² 完全无意义，可安全忽略。
 */
export const COLLINEAR_EPS_M2: number = 0.5;

/** 地球经纬度 → 米：赤道经度 1° 的米数 */
const METERS_PER_DEGREE_LAT: number = 110540;
/** 赤道纬度 1° 的米数（乘 cos(meanLat) 得到实际值） */
const METERS_PER_DEGREE_LON_EQUATOR: number = 111320;

/**
 * 把经纬度投影到本地平面（米）。
 * 以所有点的**平均纬度**做等距圆柱近似 —— 城市尺度（几公里）足够准，
 * 且比墨卡托简单、没有极点问题。
 *
 * origin = 第一个点（与 Web 版一致），所以同一批点的投影结果可复现。
 */
export function projectMeters(points: GeoPoint[]): PlanePoint[] {
  const out: PlanePoint[] = [];
  if (points.length === 0) return out;

  let sumLat: number = 0;
  for (let i = 0; i < points.length; i += 1) sumLat += points[i].latitude;
  const meanLat: number = sumLat / points.length;
  const kx: number = Math.cos(meanLat * Math.PI / 180) * METERS_PER_DEGREE_LON_EQUATOR;
  const ky: number = METERS_PER_DEGREE_LAT;
  const origin: GeoPoint = points[0];

  for (let i = 0; i < points.length; i += 1) {
    const point: PlanePoint = {
      x: (points[i].longitude - origin.longitude) * kx,
      y: (points[i].latitude - origin.latitude) * ky
    };
    out.push(point);
  }
  return out;
}

/** 三点叉积（m²；>0 = 左转） */
function cross(o: PlanePoint, a: PlanePoint, b: PlanePoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Andrew 单调链求凸包，返回**逆时针**点序。
 *
 * 共线容差见 `COLLINEAR_EPS_M2`：`cross <= EPS` 一律当作「不是左转」并弹出。
 */
export function convexHull(flatPoints: PlanePoint[]): PlanePoint[] {
  const sorted: PlanePoint[] = flatPoints.slice();
  sorted.sort((a: PlanePoint, b: PlanePoint): number => {
    if (a.x === b.x) return a.y - b.y;
    return a.x - b.x;
  });

  // 去重（排序后相邻比较即可）
  const uniq: PlanePoint[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i === 0) {
      uniq.push(sorted[i]);
      continue;
    }
    const last: PlanePoint = uniq[uniq.length - 1];
    if (sorted[i].x !== last.x || sorted[i].y !== last.y) uniq.push(sorted[i]);
  }
  if (uniq.length <= 2) return uniq;

  const lower: PlanePoint[] = [];
  for (let i = 0; i < uniq.length; i += 1) {
    while (lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], uniq[i]) <= COLLINEAR_EPS_M2) {
      lower.pop();
    }
    lower.push(uniq[i]);
  }

  const upper: PlanePoint[] = [];
  for (let i = uniq.length - 1; i >= 0; i -= 1) {
    while (upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], uniq[i]) <= COLLINEAR_EPS_M2) {
      upper.pop();
    }
    upper.push(uniq[i]);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** 鞋带公式求多边形面积（平方米）；顶点 < 3 → 0 */
export function polygonAreaM2(hull: PlanePoint[]): number {
  if (hull.length < 3) return 0;
  let sum: number = 0;
  for (let i = 0; i < hull.length; i += 1) {
    const a: PlanePoint = hull[i];
    const b: PlanePoint = hull[(i + 1) % hull.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** 平面两点距离 */
function planeDistance(a: PlanePoint, b: PlanePoint): number {
  const dx: number = a.x - b.x;
  const dy: number = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

// ============================================================
// 3. 疆域计算
// ============================================================

export interface TerritoryStats {
  /** 合法真实点总数（去重前） */
  pointCount: number;
  /** 凸包顶点（米，相对第一个点） */
  hull: PlanePoint[];
  hullPointCount: number;
  areaM2: number;
  areaKm2: number;
  /** 最长跨度：凸包顶点两两最大距离（米） */
  spanM: number;
}

/** 空疆域（点数不足 / 无坐标） */
export function emptyTerritory(pointCount: number): TerritoryStats {
  const stats: TerritoryStats = {
    pointCount: pointCount,
    hull: [],
    hullPointCount: 0,
    areaM2: 0,
    areaKm2: 0,
    spanM: 0
  };
  return stats;
}

/** 坐标是否合法（有限 / 范围内） */
export function isValidCoordinate(point: GeoPoint | undefined): boolean {
  if (point === undefined) return false;
  if (!isFinite(point.latitude) || !isFinite(point.longitude)) return false;
  if (Math.abs(point.latitude) > 90) return false;
  if (Math.abs(point.longitude) > 180) return false;
  return true;
}

/**
 * 由已占领的真实坐标点计算疆域。
 *
 * 规则（docs/territory.md §算法）：
 * 1. 过滤非法坐标
 * 2. 点数 < 3 → 面积 0、凸包为空
 * 3. 等距圆柱投影 → 凸包（共线容差 0.5 m²）→ 鞋带公式
 * 4. 跨度为凸包顶点两两最大距离
 */
export function territoryStats(points: GeoPoint[]): TerritoryStats {
  const valid: GeoPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (isValidCoordinate(points[i])) valid.push(points[i]);
  }
  if (valid.length < 3) return emptyTerritory(valid.length);

  const flat: PlanePoint[] = projectMeters(valid);
  const hull: PlanePoint[] = convexHull(flat);
  const areaM2: number = polygonAreaM2(hull);

  let spanM: number = 0;
  for (let i = 0; i < hull.length; i += 1) {
    for (let j = i + 1; j < hull.length; j += 1) {
      const d: number = planeDistance(hull[i], hull[j]);
      if (d > spanM) spanM = d;
    }
  }

  const stats: TerritoryStats = {
    pointCount: valid.length,
    hull: hull,
    hullPointCount: hull.length,
    areaM2: areaM2,
    areaKm2: areaM2 / 1000000,
    spanM: spanM
  };
  return stats;
}

// ============================================================
// 4. 爵位判定 + 进度
// ============================================================

export interface TerritoryRankResult {
  rank: TerritoryRank;
  /**
   * 目标档：
   * - 被点数卡住时 = 被卡住的那一档（提示「再探索 M 个点」）
   * - 否则 = 面积上的下一档（提示「再扩 X km²」）
   * - 最高档且没被卡 = undefined
   */
  next?: TerritoryRank;
  /** 0…1：被点数卡住时按点数算，否则按面积算 */
  progress: number;
  /** 距下一档还差多少 km²（最高档 / 被点数卡住时为 0） */
  toNextKm2: number;
  /** 归一化后的面积（负数/NaN 夹到 0） */
  areaKm2: number;
  /** 传入的探索点数；未传时 undefined（保持旧行为） */
  pointCount?: number;
  /** 面积够格但因为点数不够被降到的档（= areaRank）；没被卡为 undefined */
  blockedBy?: TerritoryRank;
  /** 是否因为探索点太少被降级 */
  capped: boolean;
  /** 距下一档还差多少个探索点（不传点数时为 0） */
  pointsNeeded: number;
}

/**
 * 面积（+ 可选点数）→ 爵位 + 进度。
 *
 * 判定逻辑（docs/territory.md §三，三端一致）：
 * ```
 * areaRank  = 面积够格的最高一档
 * current   = 从 areaRank 往下找第一个「点数也够」的档
 * blockedBy = areaRank（若 areaRank.order > current.order）
 * capped    = blockedBy !== undefined
 * next      = capped ? blockedBy : current 的下一档
 * progress  = capped ? 按点数算 : 按面积算
 * ```
 *
 * **不传 `pointCount` 时完全保持旧行为**（只按面积判定，capped=false）。
 * 老调用方（测试/分享卡历史版本）不传参数也不会被点数门槛打回。
 */
export function territoryRank(areaKm2: number, pointCount?: number): TerritoryRankResult {
  let area: number = 0;
  if (typeof areaKm2 === 'number' && isFinite(areaKm2)) {
    area = Math.max(0, areaKm2);
  }
  // 点数：只有真的传了有效数字才参与判定（null/undefined/NaN 都算「未传」）
  let points: number | undefined = undefined;
  if (pointCount !== undefined && pointCount !== null && isFinite(pointCount)) {
    points = Math.max(0, pointCount);
  }

  // ① 面积够格的最高一档
  let areaRank: TerritoryRank = TERRITORY_RANKS[0];
  for (let i = 0; i < TERRITORY_RANKS.length; i += 1) {
    if (area >= TERRITORY_RANKS[i].thresholdKm2) areaRank = TERRITORY_RANKS[i];
  }

  // ② 扣点数门槛：从面积档往下找第一个「点数也够」的档
  let current: TerritoryRank = TERRITORY_RANKS[0];
  if (points === undefined) {
    current = areaRank;
  } else {
    const safePoints: number = points;
    for (let k = areaRank.order; k >= 0; k -= 1) {
      if (safePoints >= TERRITORY_RANKS[k].minPoints) {
        current = TERRITORY_RANKS[k];
        break;
      }
    }
  }

  // ③ 目标档 + 进度
  const blockedBy: TerritoryRank | undefined = areaRank.order > current.order ? areaRank : undefined;
  const capped: boolean = blockedBy !== undefined;
  let next: TerritoryRank | undefined = undefined;
  if (blockedBy !== undefined) {
    next = blockedBy;
  } else if (current.order + 1 < TERRITORY_RANKS.length) {
    next = TERRITORY_RANKS[current.order + 1];
  }

  let progress: number = 1;
  let toNextKm2: number = 0;
  let pointsNeeded: number = 0;
  if (next !== undefined) {
    if (blockedBy !== undefined && points !== undefined) {
      // 被点数卡住：进度按点数算
      const span: number = Math.max(1, next.minPoints - current.minPoints);
      progress = Math.min(1, Math.max(0, (points - current.minPoints) / span));
      pointsNeeded = Math.max(0, next.minPoints - points);
      toNextKm2 = 0;
    } else {
      const spanKm: number = next.thresholdKm2 - current.thresholdKm2;
      progress = spanKm > 0
        ? Math.min(1, Math.max(0, (area - current.thresholdKm2) / spanKm))
        : 1;
      toNextKm2 = Math.max(0, next.thresholdKm2 - area);
      pointsNeeded = points === undefined ? 0 : Math.max(0, next.minPoints - points);
    }
  }

  const result: TerritoryRankResult = {
    rank: current,
    progress: progress,
    toNextKm2: toNextKm2,
    areaKm2: area,
    capped: capped,
    pointsNeeded: pointsNeeded
  };
  if (next !== undefined) result.next = next;
  if (points !== undefined) result.pointCount = points;
  if (blockedBy !== undefined) result.blockedBy = blockedBy;
  return result;
}

// ============================================================
// 5. 格式化
// ============================================================

/**
 * 面积格式化（docs/territory.md §面积格式化）：
 * - `0` → `0 m²`
 * - `< 0.01 km²` → `{round(area*1e6)} m²`
 * - `< 100 km²` → `{area < 1 ? 2 位 : 1 位小数} km²`
 * - 其他 → `{round(area)} km²`
 */
export function formatTerritoryArea(areaKm2: number): string {
  let a: number = 0;
  if (typeof areaKm2 === 'number' && isFinite(areaKm2)) a = areaKm2;
  if (a <= 0) return '0 m²';
  if (a < 0.01) return String(Math.round(a * 1000000)) + ' m²';
  if (a < 100) return a.toFixed(a < 1 ? 2 : 1) + ' km²';
  return String(Math.round(a)) + ' km²';
}

/** 跨度格式化：`< 1000m` 用米，否则一位小数公里 */
export function formatTerritorySpan(spanM: number): string {
  let m: number = 0;
  if (typeof spanM === 'number' && isFinite(spanM)) m = Math.max(0, spanM);
  if (m < 1000) return String(Math.round(m)) + ' m';
  return (m / 1000).toFixed(1) + ' km';
}

/** 封号：给爵位加地名前缀，例如「金陵 · 子爵」；没地名就用爵位名 */
export function fiefTitle(rank: TerritoryRank, placeName?: string): string {
  if (placeName === undefined || placeName.length === 0) return rank.title;
  return placeName + ' · ' + rank.title;
}

/**
 * 进度文案：
 * - 有下一档 → `再扩 {toNext} 晋 {下一档爵位名}`
 * - 已最高 → `已是最高爵位`
 */
export function progressCopy(result: TerritoryRankResult): string {
  if (result.next === undefined) return '已是最高爵位';
  if (result.capped) {
    // 被点数卡住（docs §三「UI 要求」）
    const count: number = result.pointCount === undefined ? 0 : result.pointCount;
    return '边界够了，但只有 ' + String(count) + ' 个探索点 · 再探索 ' +
      String(result.pointsNeeded) + ' 个点才能晋 ' + result.next.title;
  }
  // 没被卡：面积路线 + 顺带提示还差几个点
  let text: string = '再扩 ' + formatTerritoryArea(result.toNextKm2) + ' 晋 ' + result.next.title;
  if (result.pointCount !== undefined && result.pointsNeeded > 0) {
    text += '（还需 ' + String(result.pointsNeeded) + ' 个探索点）';
  }
  return text;
}

/** 点数不足时的引导文案（docs「展示要求 1」） */
export const MIN_POINTS_FOR_TERRITORY: number = 3;

export function needMorePointsCopy(pointCount: number): string {
  const remaining: number = MIN_POINTS_FOR_TERRITORY - pointCount;
  const n: number = remaining < 1 ? 1 : remaining;
  return '再开 ' + String(n) + ' 个盲盒就能围出你的第一块疆域';
}

/** 不足 3 点时的副文案 */
export const NEED_MORE_POINTS_HINT: string = '至少 3 个真实地点才能围成一片地';

/** 数据行标签（三端一致） */
export const TERRITORY_METRIC_LABELS: string[] = ['疆域面积', '占领地点', '最长跨度'];

// ============================================================
// 6. 从「已收录卡片 + 地点库」提取真实坐标点
// ============================================================

/**
 * 真实来源白名单（docs/territory.md §概念）。
 *
 * 比 `core/store.ts` 的 `isRealPlaceSource` **多一个 `wikipedia`**：
 * 老版本语料里维基来源曾写作 `wikipedia`，store 那边的白名单只放行 `wiki`。
 * 疆域统计走这个更宽的白名单 —— 宁可多算一个真实地点，也不能少算用户的地盘。
 */
export function isRealPlaceSource(source: string): boolean {
  return source === 'curated' || source === 'osm' || source === 'wikipedia' ||
    source === 'amap' || source === 'baidu' || source === 'wiki';
}

/**
 * 从卡片 + 地点库提取「已占领的真实坐标」。
 *
 * **只统计真实来源且有坐标的地点**：内置演示地点（source = 'catalog'）没有坐标，
 * 自然被排除 —— 这正是「不造假」原则的体现。
 *
 * @param placeIDs 已收录卡片的 placeID（按收集时间顺序无所谓）
 * @param places 地点库（用于把 placeID 还原成 Place）
 */
export function occupiedPoints(placeIDs: string[], places: Place[]): GeoPoint[] {
  const out: GeoPoint[] = [];
  for (let i = 0; i < placeIDs.length; i += 1) {
    const placeID: string = placeIDs[i];
    for (let j = 0; j < places.length; j += 1) {
      const place: Place = places[j];
      if (place.id !== placeID) continue;
      if (place.coordinate === undefined) break;
      if (!isRealPlaceSource(place.source)) break;
      if (!isValidCoordinate(place.coordinate)) break;
      const point: GeoPoint = {
        latitude: place.coordinate.latitude,
        longitude: place.coordinate.longitude
      };
      out.push(point);
      break;
    }
  }
  return out;
}

/**
 * 凸包顶点（平面米）→ 经纬度：`projectMeters` 的逆运算。
 *
 * 为什么需要：个人地图要在**真实底图**上叠加疆域多边形。
 * 底图是高德（GCJ-02），地图上的地点圆点走的是「WGS → GCJ → 画布像素」。
 * 凸包点只有平面米坐标，必须先还原成 WGS 经纬度，再走同一套投影，
 * 多边形才能和圆点、路网严丝合缝对齐（否则会整体偏移几百米）。
 *
 * @param hull convexHull 的返回值（相对 origin 的米）
 * @param sourcePoints 同一批原始经纬度点（用它们的第一个点 + 平均纬度反算）
 */
export function hullToGeoPoints(hull: PlanePoint[], sourcePoints: GeoPoint[]): GeoPoint[] {
  const out: GeoPoint[] = [];
  if (hull.length === 0 || sourcePoints.length === 0) return out;

  let sumLat: number = 0;
  for (let i = 0; i < sourcePoints.length; i += 1) sumLat += sourcePoints[i].latitude;
  const meanLat: number = sumLat / sourcePoints.length;
  const kx: number = Math.cos(meanLat * Math.PI / 180) * METERS_PER_DEGREE_LON_EQUATOR;
  const ky: number = METERS_PER_DEGREE_LAT;
  const origin: GeoPoint = sourcePoints[0];

  for (let i = 0; i < hull.length; i += 1) {
    const point: GeoPoint = {
      latitude: origin.latitude + hull[i].y / ky,
      longitude: origin.longitude + hull[i].x / kx
    };
    out.push(point);
  }
  return out;
}

/** 卡片级别的紧凑入口：placeIDs + places → 完整疆域统计 */
export function territoryFromCards(placeIDs: string[], places: Place[]): TerritoryStats {
  return territoryStats(occupiedPoints(placeIDs, places));
}

// ============================================================
// 7. 行走轨迹包围领地 · 地形特征与「特征/地标-爵位」封号
// ============================================================

import { WalkPoint } from './types';

export interface TerritoryFeature {
  key: string;
  label: string;
  crest: string;
  motif: string;
  color: string;
  accentBg: string;
}

export interface TerritoryFeatureVisual {
  featureKey: string;
  featureLabel: string;
  crest: string;
  motif: string;
  color: string;
  accentBg: string;
  rankOrder: number;
  rankSeal: string;
}

export interface TrackTerritoryStats extends TerritoryStats {
  hasTerritory: boolean;
  enclosed: boolean;
  trackPointCount: number;
  exploredCells: number;
  poiCount: number;
  trackSegmentsFlat: PlanePoint[][];
  poiPointsFlat: PlanePoint[];
  shapeRatio: number;
  walkedKm: number;
  segmentCount: number;
  clusterCount: number;
  loopClosed: boolean;
  enclosedPois: Place[];
  hullGeo: GeoPoint[];
  elevationMinM: number;
  elevationMaxM: number;
  elevationSpanM: number;
  elevationGainM: number;
  hasElevation: boolean;
}

export interface ElevationSummary {
  hasElevation: boolean;
  elevationMinM: number;
  elevationMaxM: number;
  elevationSpanM: number;
  elevationGainM: number;
}

export interface FiefInfo {
  title: string;
  fief: string;
  rankTitle: string;
  featureKey: string;
  featureLabel: string;
  crest: string;
  motif: string;
  visual: TerritoryFeatureVisual;
  basis: string;
  cities: string[];
}

export const TERRITORY_FEATURE_LIST: TerritoryFeature[] = [
  { key: 'highland', label: '高地', crest: 'ridge', motif: '等高脊线', color: '#3B4CE0', accentBg: '#EBEEF9' },
  { key: 'waterfront', label: '水岸', crest: 'wave', motif: '双弧水纹', color: '#0F8F7A', accentBg: '#E6F4F1' },
  { key: 'grove', label: '林麓', crest: 'leaf', motif: '疏林叶脉', color: '#1F7A5C', accentBg: '#EAF4EF' },
  { key: 'heritage', label: '古坊', crest: 'arch', motif: '飞檐罗盘', color: '#B47B2B', accentBg: '#F7F1E6' },
  { key: 'corridor', label: '长街', crest: 'grid', motif: '经纬长街', color: '#C24D3A', accentBg: '#F9ECE9' },
  { key: 'plain', label: '原野', crest: 'compass', motif: '测绘四象', color: '#3B4CE0', accentBg: '#EBEDF0' }
];

export function territoryFeatureByKey(key: string): TerritoryFeature {
  for (let i = 0; i < TERRITORY_FEATURE_LIST.length; i += 1) {
    if (TERRITORY_FEATURE_LIST[i].key === key) return TERRITORY_FEATURE_LIST[i];
  }
  return TERRITORY_FEATURE_LIST[TERRITORY_FEATURE_LIST.length - 1];
}

function haversineMetersBetween(a: GeoPoint, b: GeoPoint): number {
  const earthRadiusM: number = 6371000;
  const toRad: number = Math.PI / 180;
  const dLat: number = (b.latitude - a.latitude) * toRad;
  const dLon: number = (b.longitude - a.longitude) * toRad;
  const lat1: number = a.latitude * toRad;
  const lat2: number = b.latitude * toRad;
  const s1: number = Math.sin(dLat / 2);
  const s2: number = Math.sin(dLon / 2);
  const h: number = s1 * s1 + Math.cos(lat1) * Math.cos(lat2) * s2 * s2;
  return 2 * earthRadiusM * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function projectMetersWithOrigin(points: GeoPoint[], originPoint?: GeoPoint): PlanePoint[] {
  const out: PlanePoint[] = [];
  if (points.length === 0) return out;
  let sumLat: number = 0;
  for (let i = 0; i < points.length; i += 1) sumLat += points[i].latitude;
  const meanLat: number = sumLat / points.length;
  const kx: number = Math.cos(meanLat * Math.PI / 180) * METERS_PER_DEGREE_LON_EQUATOR;
  const ky: number = METERS_PER_DEGREE_LAT;
  const origin: GeoPoint = originPoint !== undefined ? originPoint : points[0];
  for (let i = 0; i < points.length; i += 1) {
    out.push({
      x: (points[i].longitude - origin.longitude) * kx,
      y: (points[i].latitude - origin.latitude) * ky
    });
  }
  return out;
}

interface HullGeom {
  spanM: number;
  widthM: number;
  shapeRatio: number;
}

function hullSpanAndRatio(hull: PlanePoint[]): HullGeom {
  if (hull.length < 2) return { spanM: 0, widthM: 0, shapeRatio: 1 };
  let spanM: number = 0;
  let pA: PlanePoint = hull[0];
  let pB: PlanePoint = hull[0];
  for (let i = 0; i < hull.length; i += 1) {
    for (let j = i + 1; j < hull.length; j += 1) {
      const d: number = planeDistance(hull[i], hull[j]);
      if (d > spanM) {
        spanM = d;
        pA = hull[i];
        pB = hull[j];
      }
    }
  }
  if (spanM <= 0) return { spanM: 0, widthM: 0, shapeRatio: 1 };
  const ux: number = (pB.x - pA.x) / spanM;
  const uy: number = (pB.y - pA.y) / spanM;
  let minOrtho: number = Infinity;
  let maxOrtho: number = -Infinity;
  for (let k = 0; k < hull.length; k += 1) {
    const ortho: number = -(hull[k].x - pA.x) * uy + (hull[k].y - pA.y) * ux;
    if (ortho < minOrtho) minOrtho = ortho;
    if (ortho > maxOrtho) maxOrtho = ortho;
  }
  const widthM: number = Math.max(1, maxOrtho - minOrtho);
  return {
    spanM: spanM,
    widthM: widthM,
    shapeRatio: spanM / widthM
  };
}

/** 过滤粗定位噪点，并按距离/速度/时间间隔把轨迹切分成连续步行段 */
export function segmentTrackPoints(trackPoints: WalkPoint[], maxGapM: number = 2500): WalkPoint[][] {
  const valid: WalkPoint[] = [];
  for (let i = 0; i < trackPoints.length; i += 1) {
    const p: WalkPoint = trackPoints[i];
    if (!isValidCoordinate({ latitude: p.latitude, longitude: p.longitude })) continue;
    if (p.accuracy !== undefined && isFinite(p.accuracy) && p.accuracy > 120) continue;
    valid.push(p);
  }
  if (valid.length === 0) return [];

  const segments: WalkPoint[][] = [];
  let current: WalkPoint[] = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const prev: WalkPoint = current[current.length - 1];
    const next: WalkPoint = valid[i];
    const dist: number = haversineMetersBetween(
      { latitude: prev.latitude, longitude: prev.longitude },
      { latitude: next.latitude, longitude: next.longitude }
    );
    const dtSec: number = prev.time > 0 && next.time > 0
      ? Math.max(0, (next.time - prev.time) / 1000)
      : -1;
    const tooFast: boolean = dtSec >= 2 && dist > 120 && (dist / dtSec) > 12;
    const timeBreak: boolean = dtSec > 1800;
    if (dist > maxGapM || tooFast || timeBreak) {
      if (current.length > 0) segments.push(current);
      current = [next];
    } else {
      current.push(next);
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

export function elevationStatsFromTrack(trackPoints: WalkPoint[]): ElevationSummary {
  const alts: number[] = [];
  for (let i = 0; i < trackPoints.length; i += 1) {
    const raw: number | undefined = trackPoints[i].altitude;
    if (raw !== undefined && isFinite(raw) && raw > -200 && raw < 9000) {
      alts.push(raw);
    }
  }
  if (alts.length === 0) {
    return {
      hasElevation: false,
      elevationMinM: 0,
      elevationMaxM: 0,
      elevationSpanM: 0,
      elevationGainM: 0
    };
  }
  let minM: number = alts[0];
  let maxM: number = alts[0];
  let gainM: number = 0;
  for (let i = 1; i < alts.length; i += 1) {
    if (alts[i] < minM) minM = alts[i];
    if (alts[i] > maxM) maxM = alts[i];
    const delta: number = alts[i] - alts[i - 1];
    if (delta >= 2 && delta <= 80) gainM += delta;
  }
  return {
    hasElevation: true,
    elevationMinM: Math.round(minM),
    elevationMaxM: Math.round(maxM),
    elevationSpanM: Math.round(maxM - minM),
    elevationGainM: Math.round(gainM)
  };
}

function exploredCellCountFromFlat(
  flatTrack: PlanePoint[],
  flatPois: PlanePoint[],
  cellSizeM: number = 200
): number {
  const seen: Set<string> = new Set<string>();
  for (let i = 0; i < flatTrack.length; i += 1) {
    const key: string = String(Math.floor(flatTrack[i].x / cellSizeM)) + ':' +
      String(Math.floor(flatTrack[i].y / cellSizeM));
    seen.add(key);
  }
  for (let i = 0; i < flatPois.length; i += 1) {
    const key: string = String(Math.floor(flatPois[i].x / cellSizeM)) + ':' +
      String(Math.floor(flatPois[i].y / cellSizeM));
    seen.add(key);
  }
  return seen.size;
}

interface TrackCluster {
  anchor: WalkPoint;
  segments: WalkPoint[][];
}

function clusterTrackSegments(segments: WalkPoint[][], clusterGapM: number = 5000): TrackCluster[] {
  const clusters: TrackCluster[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg: WalkPoint[] = segments[i];
    const mid: WalkPoint = seg[Math.floor(seg.length / 2)];
    let target: TrackCluster | undefined = undefined;
    for (let c = 0; c < clusters.length; c += 1) {
      const anchor: WalkPoint = clusters[c].anchor;
      const dist: number = haversineMetersBetween(
        { latitude: anchor.latitude, longitude: anchor.longitude },
        { latitude: mid.latitude, longitude: mid.longitude }
      );
      if (dist <= clusterGapM) {
        target = clusters[c];
        break;
      }
    }
    if (target === undefined) {
      clusters.push({ anchor: mid, segments: [seg] });
    } else {
      target.segments.push(seg);
    }
  }
  return clusters;
}

interface PrimaryClusterSummary {
  origin: GeoPoint;
  trackPts: GeoPoint[];
  segments: WalkPoint[][];
  hull: PlanePoint[];
  hullGeo: GeoPoint[];
  areaM2: number;
  spanM: number;
  shapeRatio: number;
  flatPois: PlanePoint[];
}

/** 根据真实行走轨迹包围范围计算领地（>= 3 个非共线轨迹点且包围面积 >= 50 m²） */
export function territoryFromTrack(trackPoints: WalkPoint[], pois: Place[] = []): TrackTerritoryStats {
  const segments: WalkPoint[][] = segmentTrackPoints(trackPoints);
  const allTrack: WalkPoint[] = [];
  let walkedM: number = 0;
  let loopClosed: boolean = false;

  for (let i = 0; i < segments.length; i += 1) {
    const seg: WalkPoint[] = segments[i];
    let segLen: number = 0;
    const segGeo: GeoPoint[] = [];
    for (let p = 0; p < seg.length; p += 1) {
      allTrack.push(seg[p]);
      segGeo.push({ latitude: seg[p].latitude, longitude: seg[p].longitude });
      if (p > 0) {
        segLen += haversineMetersBetween(
          { latitude: seg[p - 1].latitude, longitude: seg[p - 1].longitude },
          { latitude: seg[p].latitude, longitude: seg[p].longitude }
        );
      }
    }
    walkedM += segLen;
    if (seg.length >= 3 && segLen >= 200) {
      const closeDist: number = haversineMetersBetween(segGeo[0], segGeo[segGeo.length - 1]);
      const segFlat: PlanePoint[] = projectMeters(segGeo);
      const segSpan: number = hullSpanAndRatio(convexHull(segFlat)).spanM;
      if (closeDist <= Math.max(120, segSpan * 0.28)) loopClosed = true;
    }
  }

  const elev: ElevationSummary = elevationStatsFromTrack(allTrack);
  const validPois: Place[] = [];
  for (let i = 0; i < pois.length; i += 1) {
    const poi: Place = pois[i];
    if (poi.coordinate !== undefined && isValidCoordinate(poi.coordinate) && isRealPlaceSource(poi.source)) {
      validPois.push(poi);
    }
  }

  if (allTrack.length < 3) {
    return {
      hasTerritory: false,
      enclosed: false,
      pointCount: 0,
      trackPointCount: allTrack.length,
      exploredCells: 0,
      poiCount: 0,
      hull: [],
      hullPointCount: 0,
      hullGeo: [],
      trackSegmentsFlat: [],
      poiPointsFlat: [],
      areaM2: 0,
      areaKm2: 0,
      spanM: 0,
      shapeRatio: 1,
      walkedKm: Math.round((walkedM / 1000) * 100) / 100,
      segmentCount: segments.length,
      clusterCount: 0,
      loopClosed: false,
      enclosedPois: [],
      elevationMinM: elev.elevationMinM,
      elevationMaxM: elev.elevationMaxM,
      elevationSpanM: elev.elevationSpanM,
      elevationGainM: elev.elevationGainM,
      hasElevation: elev.hasElevation
    };
  }

  const clusters: TrackCluster[] = clusterTrackSegments(segments, 5000);
  let totalAreaM2: number = 0;
  let totalCells: number = 0;
  let primary: PrimaryClusterSummary | undefined = undefined;

  for (let c = 0; c < clusters.length; c += 1) {
    const cGeo: GeoPoint[] = [];
    for (let s = 0; s < clusters[c].segments.length; s += 1) {
      const seg: WalkPoint[] = clusters[c].segments[s];
      for (let p = 0; p < seg.length; p += 1) {
        cGeo.push({ latitude: seg[p].latitude, longitude: seg[p].longitude });
      }
    }
    const origin: GeoPoint = cGeo[0];
    const flatPts: PlanePoint[] = projectMetersWithOrigin(cGeo, origin);
    const hull: PlanePoint[] = convexHull(flatPts);
    const areaM2: number = polygonAreaM2(hull);
    const geom: HullGeom = hullSpanAndRatio(hull);

    const nearPoiGeo: GeoPoint[] = [];
    for (let k = 0; k < validPois.length; k += 1) {
      const coord: GeoPoint | undefined = validPois[k].coordinate;
      if (coord === undefined) continue;
      let minD: number = Infinity;
      for (let q = 0; q < cGeo.length; q += 1) {
        const d: number = haversineMetersBetween(cGeo[q], coord);
        if (d < minD) minD = d;
        if (minD <= 350) break;
      }
      if (minD <= 350) nearPoiGeo.push(coord);
    }
    const flatPois: PlanePoint[] = projectMetersWithOrigin(nearPoiGeo, origin);
    const cells: number = exploredCellCountFromFlat(flatPts, flatPois, 200);

    if (areaM2 >= 50) totalAreaM2 += areaM2;
    totalCells += cells;

    if (primary === undefined || areaM2 > primary.areaM2 ||
      (areaM2 === primary.areaM2 && cGeo.length > primary.trackPts.length)) {
      primary = {
        origin: origin,
        trackPts: cGeo,
        segments: clusters[c].segments,
        hull: hull,
        hullGeo: hullToGeoPoints(hull, cGeo),
        areaM2: areaM2,
        spanM: geom.spanM,
        shapeRatio: geom.shapeRatio,
        flatPois: flatPois
      };
    }
  }

  const enclosed: boolean = totalAreaM2 >= 50 && primary !== undefined && primary.hull.length >= 3;
  const trackSegmentsFlat: PlanePoint[][] = [];
  if (primary !== undefined) {
    for (let i = 0; i < primary.segments.length; i += 1) {
      const segPts: GeoPoint[] = [];
      for (let p = 0; p < primary.segments[i].length; p += 1) {
        segPts.push({
          latitude: primary.segments[i][p].latitude,
          longitude: primary.segments[i][p].longitude
        });
      }
      trackSegmentsFlat.push(projectMetersWithOrigin(segPts, primary.origin));
    }
  }

  const enclosedPois: Place[] = [];
  for (let i = 0; i < validPois.length; i += 1) {
    const coord: GeoPoint | undefined = validPois[i].coordinate;
    if (coord === undefined) continue;
    for (let t = 0; t < allTrack.length; t += 1) {
      const tp: GeoPoint = { latitude: allTrack[t].latitude, longitude: allTrack[t].longitude };
      if (haversineMetersBetween(coord, tp) <= 400) {
        enclosedPois.push(validPois[i]);
        break;
      }
    }
  }

  const pointCount: number = enclosed
    ? Math.max(allTrack.length >= 3 ? totalCells : 0, enclosedPois.length)
    : 0;

  return {
    hasTerritory: enclosed,
    enclosed: enclosed,
    pointCount: pointCount,
    trackPointCount: allTrack.length,
    exploredCells: totalCells,
    poiCount: enclosedPois.length,
    hull: enclosed && primary !== undefined ? primary.hull : [],
    hullPointCount: enclosed && primary !== undefined ? primary.hull.length : 0,
    hullGeo: enclosed && primary !== undefined ? primary.hullGeo : [],
    trackSegmentsFlat: trackSegmentsFlat,
    poiPointsFlat: primary !== undefined ? primary.flatPois : [],
    areaM2: enclosed ? totalAreaM2 : 0,
    areaKm2: enclosed ? totalAreaM2 / 1000000 : 0,
    spanM: primary !== undefined ? primary.spanM : 0,
    shapeRatio: primary !== undefined ? primary.shapeRatio : 1,
    walkedKm: Math.round((walkedM / 1000) * 100) / 100,
    segmentCount: segments.length,
    clusterCount: clusters.length,
    loopClosed: loopClosed,
    enclosedPois: enclosedPois,
    elevationMinM: elev.elevationMinM,
    elevationMaxM: elev.elevationMaxM,
    elevationSpanM: elev.elevationSpanM,
    elevationGainM: elev.elevationGainM,
    hasElevation: elev.hasElevation
  };
}

function containsAnyKeyword(text: string, keywords: string[]): boolean {
  const lower: string = text.toLowerCase();
  for (let i = 0; i < keywords.length; i += 1) {
    if (lower.indexOf(keywords[i]) >= 0) return true;
  }
  return false;
}

/** 基于轨迹起伏/形态 + 合围真实地点识别领地特征与视觉纹章 */
export function classifyTerritoryFeature(
  stats: TrackTerritoryStats,
  pois: Place[] = []
): TerritoryFeature {
  const parts: string[] = [];
  for (let i = 0; i < pois.length; i += 1) {
    const p: Place = pois[i];
    parts.push(p.name + ' ' + p.category + ' ' + (p.address !== undefined ? p.address : ''));
  }
  const combined: string = parts.join(' ');

  const highlandByElev: boolean = stats.elevationGainM >= 25 || stats.elevationSpanM >= 35 || stats.elevationMaxM >= 80;
  const highlandByName: boolean = containsAnyKeyword(combined, [
    '山', '峰', '岭', '坡', '顶', '麓', '高地', '台地', 'cliff', 'peak', 'mountain', 'hill', 'viewpoint'
  ]);
  if (highlandByElev || highlandByName) return territoryFeatureByKey('highland');

  const waterByName: boolean = containsAnyKeyword(combined, [
    '湖', '江', '河', '溪', '湾', '潭', '浦', '洲', '码头', '堤', '海', '桥',
    'lake', 'river', 'water', 'canal', 'bay', 'bridge'
  ]);
  if (waterByName) return territoryFeatureByKey('waterfront');

  const groveByName: boolean = containsAnyKeyword(combined, [
    '公园', '植物园', '森林', '林', '森', '园', '竹', '花', '绿地', '湿',
    'park', 'garden', 'forest', 'woods', 'botanic'
  ]);
  if (groveByName) return territoryFeatureByKey('grove');

  const heritageByName: boolean = containsAnyKeyword(combined, [
    '寺', '庙', '巷', '弄', '坊', '博物', '美术', '图书', '书店', '遗址', '故居', '纪念', '古', '祠', '塔',
    'museum', 'historic', 'temple', 'library', 'bookstore', 'art', 'gallery'
  ]);
  if (heritageByName) return territoryFeatureByKey('heritage');

  const corridorByGeom: boolean = stats.shapeRatio >= 2.8 && stats.spanM >= 450;
  const corridorByName: boolean = containsAnyKeyword(combined, [
    '街', '路', '市集', '广场', '大道', 'market', 'plaza', 'street', 'avenue'
  ]);
  if (corridorByGeom || corridorByName) return territoryFeatureByKey('corridor');

  return territoryFeatureByKey('plain');
}

const FIEF_CITY_ALIASES: Map<string, string> = new Map<string, string>([
  ['南京', '金陵'], ['北京', '燕京'], ['上海', '申城'], ['杭州', '临安'],
  ['西安', '长安'], ['洛阳', '洛邑'], ['开封', '汴梁'], ['苏州', '姑苏'],
  ['成都', '锦官'], ['广州', '番禺'], ['武汉', '江城'], ['扬州', '广陵'],
  ['绍兴', '会稽'], ['福州', '三山'], ['济南', '历下'], ['青岛', '胶澳'],
  ['厦门', '鹭岛'], ['长沙', '潭州'], ['南昌', '洪州'], ['合肥', '庐州'],
  ['太原', '并州'], ['郑州', '圃田'], ['沈阳', '盛京'], ['重庆', '渝州'],
  ['徐州', '彭城'], ['镇江', '京口'], ['常州', '毗陵'], ['无锡', '梁溪'],
  ['宁波', '明州'], ['温州', '永嘉'], ['桂林', '始安'], ['昆明', '拓东'],
  ['贵阳', '筑城'], ['兰州', '金城'], ['石家庄', '真定'], ['天津', '直沽']
]);

const FIEF_CITY_PROVINCE: Map<string, string> = new Map<string, string>([
  ['南京', '江苏'], ['苏州', '江苏'], ['无锡', '江苏'], ['常州', '江苏'], ['镇江', '江苏'], ['扬州', '江苏'],
  ['杭州', '浙江'], ['宁波', '浙江'], ['温州', '浙江'], ['绍兴', '浙江'],
  ['广州', '广东'], ['深圳', '广东'], ['成都', '四川'], ['西安', '陕西'], ['武汉', '湖北'], ['长沙', '湖南'],
  ['济南', '山东'], ['青岛', '山东'], ['福州', '福建'], ['厦门', '福建'], ['合肥', '安徽'], ['南昌', '江西']
]);

const FIEF_REGION_NAMES: Map<string, string> = new Map<string, string>([
  ['江苏', '江东'], ['浙江', '会稽'], ['广东', '岭南'], ['四川', '巴蜀'],
  ['陕西', '关中'], ['湖北', '荆楚'], ['湖南', '湘中'], ['山东', '胶东'],
  ['福建', '闽海'], ['安徽', '江淮'], ['江西', '豫章']
]);

const FIEF_ADMIN_PREFIXES: string[] = [
  '鼓楼区', '玄武区', '秦淮区', '建邺区', '栖霞区', '雨花台区', '江宁区', '浦口区',
  '静安区', '黄浦区', '徐汇区', '长宁区', '普陀区', '虹口区', '杨浦区', '东城区', '西城区', '朝阳区', '海淀区',
  '南京', '北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '西安', '苏州', '天津', '重庆',
  '鼓楼', '玄武', '秦淮', '建邺', '静安', '黄浦', '徐汇', '长宁', '朝阳', '海淀'
];

const FIEF_GENERIC_SUFFIXES: string[] = [
  '博物院', '博物馆', '纪念馆', '美术馆', '图书馆', '体育场', '体育馆',
  '广场', '公园', '花园', '植物园', '故居', '遗址', '书店', '书吧', '咖啡馆',
  '步行街', '商业街', '大道', '大厦', '大楼', '中心', '大街', '街道'
];

const FIEF_GENERIC_STEMS: string[] = [
  '人民', '博物', '文化', '艺术', '商业', '中心', '体育', '休闲', '生活', '购物',
  '国际', '世纪', '现代', '中央', '城市', '市民', '第一', '第二', '小区', '社区',
  '高地', '水岸', '林麓', '古坊', '长街', '原野'
];

const LANDMARK_TAILS: string[] = [
  '湖', '山', '峰', '岭', '江', '河', '溪', '湾', '洲', '潭', '泉', '岛',
  '园', '林', '寺', '庙', '陵', '塔', '坊', '巷', '门', '台', '桥', '阁'
];

function stripParen(raw: string): string {
  let out: string = '';
  let depth: number = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch: string = raw.charAt(i);
    if (ch === '（' || ch === '(' || ch === '【' || ch === '[') {
      depth += 1;
      continue;
    }
    if (ch === '）' || ch === ')' || ch === '】' || ch === ']') {
      if (depth > 0) depth -= 1;
      continue;
    }
    if (depth === 0) out += ch;
  }
  const splitDot: string = out.split('·')[0].split('•')[0];
  return splitDot.split('-')[0].split('—')[0].trim();
}

function startsWithAsciiAlphaNum(text: string): boolean {
  if (text.length === 0) return false;
  const code: number = text.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function endsWithLandmarkTail(text: string): boolean {
  if (text.length === 0) return false;
  const tail: string = text.charAt(text.length - 1);
  return LANDMARK_TAILS.indexOf(tail) >= 0;
}

function stripLongestPrefix(text: string, prefixes: string[]): string {
  let best: string = '';
  for (let i = 0; i < prefixes.length; i += 1) {
    const token: string = prefixes[i];
    if (text.length > token.length && text.indexOf(token) === 0 && token.length > best.length) {
      best = token;
    }
  }
  if (best.length > 0 && text.length - best.length >= 2) {
    const stripped: string = text.slice(best.length);
    if (stripped.length >= 3 || !endsWithLandmarkTail(text)) return stripped;
  }
  return text;
}

const FIEF_EXPLICIT_ADMIN_PREFIXES: string[] = [
  '鼓楼区', '玄武区', '秦淮区', '建邺区', '栖霞区', '雨花台区', '江宁区', '浦口区',
  '静安区', '黄浦区', '徐汇区', '长宁区', '普陀区', '虹口区', '杨浦区', '东城区', '西城区', '朝阳区', '海淀区',
  '南京', '北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '西安', '苏州', '天津', '重庆'
];

const LANDMARK_WRAPPER_SUFFIXES: string[] = [
  '风景名胜区', '旅游风景区', '森林公园', '湿地公园', '生态公园', '文化公园',
  '风景区', '旅游区', '旅游景区', '景区', '公园'
];

function stripLongestSuffix(text: string, suffixes: string[]): string {
  let best: string = '';
  for (let i = 0; i < suffixes.length; i += 1) {
    const token: string = suffixes[i];
    if (text.length > token.length && text.slice(text.length - token.length) === token && token.length > best.length) {
      best = token;
    }
  }
  return best;
}

export function preserveLandmarkName(rawName: string): string {
  let unwrapped: string = stripParen(rawName);
  const wrap: string = stripLongestSuffix(unwrapped, LANDMARK_WRAPPER_SUFFIXES);
  if (wrap.length > 0 && unwrapped.length - wrap.length >= 2) {
    const candidate: string = unwrapped.slice(0, unwrapped.length - wrap.length);
    if (endsWithLandmarkTail(candidate)) unwrapped = candidate;
  }
  const base: string = stripLongestPrefix(unwrapped, FIEF_EXPLICIT_ADMIN_PREFIXES);
  if (base.length < 2 || base.length > 4 || startsWithAsciiAlphaNum(base)) return '';
  if (!endsWithLandmarkTail(base)) return '';
  const stem: string = base.slice(0, base.length - 1);
  if (FIEF_GENERIC_STEMS.indexOf(base) >= 0 || FIEF_GENERIC_STEMS.indexOf(stem) >= 0) return '';
  if (FIEF_CITY_ALIASES.has(base)) return '';
  return base;
}

export function properNameOf(rawName: string): string {
  let name: string = stripParen(rawName);
  if (name.length === 0) return '';
  let bestSuffix: string = '';
  for (let i = 0; i < FIEF_GENERIC_SUFFIXES.length; i += 1) {
    const token: string = FIEF_GENERIC_SUFFIXES[i];
    if (name.length > token.length && name.slice(name.length - token.length) === token) {
      if (token.length > bestSuffix.length) bestSuffix = token;
    }
  }
  if (bestSuffix.length > 0 && name.length - bestSuffix.length >= 2) {
    name = name.slice(0, name.length - bestSuffix.length);
  }
  name = stripLongestPrefix(name, FIEF_ADMIN_PREFIXES);
  if (startsWithAsciiAlphaNum(name) || name.length < 2) return '';
  if (name.length > 4) name = name.slice(0, 2);
  if (FIEF_GENERIC_STEMS.indexOf(name) >= 0) return '';
  return name;
}

/**
 * 领地封号与视觉形象计算：「{特征或地标}-{爵位}」（如 高地-伯爵 / 玄武湖-公爵）
 */
export function fiefNameFromTrack(
  trackPoints: WalkPoint[],
  pois: Place[],
  rankInfo: TerritoryRank,
  stats: TrackTerritoryStats
): FiefInfo {
  const feature: TerritoryFeature = classifyTerritoryFeature(stats, pois);
  const visual: TerritoryFeatureVisual = {
    featureKey: feature.key,
    featureLabel: feature.label,
    crest: feature.crest,
    motif: feature.motif,
    color: feature.color,
    accentBg: feature.accentBg,
    rankOrder: rankInfo.order,
    rankSeal: rankInfo.seal
  };

  if (rankInfo.key === 'commoner' || !stats.hasTerritory || trackPoints.length < 3) {
    return {
      title: '白身',
      fief: '',
      rankTitle: '白身',
      featureKey: feature.key,
      featureLabel: feature.label,
      crest: feature.crest,
      motif: feature.motif,
      visual: {
        featureKey: feature.key,
        featureLabel: feature.label,
        crest: feature.crest,
        motif: feature.motif,
        color: feature.color,
        accentBg: feature.accentBg,
        rankOrder: 0,
        rankSeal: '民'
      },
      basis: '沿着步行轨迹走出一片闭合范围即可立封',
      cities: []
    };
  }

  const cities: string[] = [];
  const cityKeys: string[] = Array.from(FIEF_CITY_ALIASES.keys());
  for (let i = 0; i < pois.length; i += 1) {
    const txt: string = pois[i].name + ' ' + (pois[i].address !== undefined ? pois[i].address as string : '');
    for (let k = 0; k < cityKeys.length; k += 1) {
      if (txt.indexOf(cityKeys[k]) >= 0 && cities.indexOf(cityKeys[k]) < 0) {
        cities.push(cityKeys[k]);
      }
    }
  }

  interface LandmarkCandidate {
    label: string;
    isFull: boolean;
    source: string;
    count: number;
  }
  const candidates: Map<string, LandmarkCandidate> = new Map<string, LandmarkCandidate>();
  for (let i = 0; i < pois.length; i += 1) {
    const full: string = preserveLandmarkName(pois[i].name);
    const label: string = full.length > 0 ? full : properNameOf(pois[i].name);
    if (label.length === 0 || FIEF_CITY_ALIASES.has(label)) continue;
    const prev: LandmarkCandidate | undefined = candidates.get(label);
    if (prev !== undefined) {
      prev.count += 1;
    } else {
      candidates.set(label, { label: label, isFull: full.length > 0, source: pois[i].name, count: 1 });
    }
  }

  const list: LandmarkCandidate[] = Array.from(candidates.values());
  list.sort((a: LandmarkCandidate, b: LandmarkCandidate): number => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.isFull !== b.isFull) return a.isFull ? -1 : 1;
    return b.label.length - a.label.length;
  });
  const topLandmark: LandmarkCandidate | undefined = list.length > 0 ? list[0] : undefined;

  let chosenPrefix: string = '';
  let basis: string = '';
  const strongElevation: boolean = stats.elevationGainM >= 25 || stats.elevationSpanM >= 35 || stats.elevationMaxM >= 80;

  if (strongElevation && (topLandmark === undefined ||
    (topLandmark.label.charAt(topLandmark.label.length - 1) !== '山' &&
      topLandmark.label.charAt(topLandmark.label.length - 1) !== '峰' &&
      topLandmark.label.charAt(topLandmark.label.length - 1) !== '岭'))) {
    chosenPrefix = feature.label;
    basis = '轨迹爬升 ' + String(stats.elevationGainM > 0 ? stats.elevationGainM : stats.elevationSpanM) +
      'm · ' + feature.label + '特征';
  } else if (topLandmark !== undefined && topLandmark.isFull) {
    chosenPrefix = topLandmark.label;
    basis = '轨迹合围地标「' + topLandmark.source + '」 · ' + feature.label + '特征';
  } else if (rankInfo.key === 'wang' || (rankInfo.key === 'gong' && topLandmark === undefined)) {
    if (cities.length > 1) {
      const province: string | undefined = FIEF_CITY_PROVINCE.get(cities[0]);
      const region: string | undefined = province !== undefined ? FIEF_REGION_NAMES.get(province) : undefined;
      if (region !== undefined) {
        chosenPrefix = region;
        basis = '跨 ' + String(cities.length) + ' 城治所「' + cities[0] + '」 · 大区「' + region + '」';
      }
    }
    if (chosenPrefix.length === 0 && cities.length >= 1) {
      const ancient: string | undefined = FIEF_CITY_ALIASES.get(cities[0]);
      chosenPrefix = ancient !== undefined ? ancient : cities[0];
      basis = ancient !== undefined ? (cities[0] + '古称「' + ancient + '」') : ('位于「' + cities[0] + '」');
    }
  } else if (topLandmark !== undefined) {
    chosenPrefix = topLandmark.label;
    basis = '取自合围地点「' + topLandmark.source + '」 · ' + feature.label + '特征';
  }

  if (chosenPrefix.length === 0) {
    chosenPrefix = feature.label;
    basis = stats.loopClosed
      ? ('闭合步行环线 · ' + feature.label + '地貌')
      : ('步行轨迹合围 · ' + feature.label + '地貌');
  }

  return {
    title: chosenPrefix + '-' + rankInfo.title,
    fief: chosenPrefix,
    rankTitle: rankInfo.title,
    featureKey: feature.key,
    featureLabel: feature.label,
    crest: feature.crest,
    motif: feature.motif,
    visual: visual,
    basis: basis,
    cities: cities
  };
}