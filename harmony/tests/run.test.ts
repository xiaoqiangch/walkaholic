/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — Node 单元测试
 *
 * 运行：npm test（先 tsc 编译到 .test-build，再 node .test-build/tests/run.test.js）
 *
 * 覆盖：
 * 1. 地理：Haversine / 方位角 / 偏移 / 八方向 / 箭头
 * 2. 会话：480m 起步 → 线索按 200 / 60 解锁 → 30m 到达；事件序列；强制到达 / 揭晓 / 收录
 * 3. 抽盒：同 seed 可复现、档位距离、隐藏款限制、权重分布、区域过滤、心情亲和
 * 4. dHash：64 位哈希、汉明距离、相似度单调、判定阈值与文案
 * 5. 埋/寻：埋下 +30、寻到 +80 / 作者 +40、只能结算一次、不能找自己、安慰奖只发一次
 * 6. 成就：演示态 7/10、埋 1 颗解锁 bury_1、寻到 3 个解锁 seek_3
 * 7. 保密：到达前 snapshot JSON 不含当前目的地名称；线索不含地名（含前 2 字）
 * 8. 契约：places / revealSerial / currentCard / selectedArea / reactToPost / togetherCode
 * 9. 持久化：MemoryKV 存读一致、坏 JSON 容错、snapshot 浅拷贝
 */

import assert from 'node:assert/strict';

import { alphaToHeading, ALPHA_IS_COUNTER_CLOCKWISE } from '../entry/src/main/ets/core/compass';
import {
  PHOTO_RADIUS_METERS,
  PhotoArrivalCheck,
  PhotoGpsFailure,
  PhotoGpsResult,
  base64ToBytes,
  checkPhotoArrival,
  haversineMeters,
  parseExifGps,
  parseExifGpsFromBase64,
  photoFailFullText,
  photoFailHowto,
  photoFailNeedsSettings,
  photoFailText,
  photoFailSteps,
  tooFarCopy,
  verifyPhotoAt
} from '../entry/src/main/ets/core/photo-gps';
import {
  COLLINEAR_EPS_M2,
  MIN_POINTS_FOR_TERRITORY,
  NEED_MORE_POINTS_HINT,
  TERRITORY_METRIC_LABELS,
  TERRITORY_RANKS,
  TerritoryRankResult,
  TerritoryStats,
  convexHull,
  emptyTerritory,
  fiefNameFromTrack,
  fiefTitle,
  formatTerritoryArea,
  formatTerritorySpan,
  hullToGeoPoints,
  isRealPlaceSource as isRealPlaceSourceForTerritory,
  isValidCoordinate,
  needMorePointsCopy,
  occupiedPoints,
  polygonAreaM2,
  preserveLandmarkName,
  progressCopy,
  projectMeters,
  rankByKey,
  segmentTrackPoints,
  territoryFromCards,
  territoryFromTrack,
  territoryRank,
  territoryStats,
  FiefInfo,
  TrackTerritoryStats
} from '../entry/src/main/ets/core/territory';
import {
  CARD_FOOTER_BRAND,
  CARD_HEIGHT,
  CARD_WIDTH,
  MAP_SIZE,
  MAP_TOP,
  ShareCardLayout,
  CardPoint,
  fitHullToBox,
  fitSegmentsToBox,
  formatCardDate,
  shareCardLayout
} from '../entry/src/main/ets/core/sharecard';
import {
  Area,
  BuriedSurprise,
  ExploreScope,
  ROAM_MAX_METERS,
  FeedPost,
  GeoPoint,
  Mood,
  Place,
  PlaceCard,
  Profile,
  QuestEvent,
  QuestEventType,
  QuestPhase,
  ReactionKey,
  Rarity,
  SurpriseReceipt,
  WalkDuration,
  WalkPoint
} from '../entry/src/main/ets/core/types';
import { WalkaholicStoreApi, BuryParams, DrawResult } from '../entry/src/main/ets/core/contract';
import {
  PLACES,
  leaksPlaceName,
  maskPlaceForWalking,
  placeByID,
  rarityXpBonus
} from '../entry/src/main/ets/core/catalog';
import {
  BlindBoxDrawResult,
  DrawParams,
  draw,
  placeWeight,
  serial,
  startMetersFor
} from '../entry/src/main/ets/core/engine';
import {
  SessionUpdate,
  arrowSymbol,
  compassCopy,
  confirmReveal,
  createSession,
  forceArrive,
  markCollected,
  nextHintCopy,
  updateGeo,
  updateSession
} from '../entry/src/main/ets/core/session';
import {
  computeDHash,
  demoSimilarity,
  hammingDistance,
  makeClues,
  passes,
  similarity,
  verdict
} from '../entry/src/main/ets/core/surprise';
import {
  ACHIEVEMENT_DEFINITIONS,
  achievementProgress,
  findAchievement
} from '../entry/src/main/ets/core/achievements';
import {
  DEMO_ORIGIN
} from '../entry/src/main/ets/core/demo';
import {
  MemoryKV,
  PROFILE_KEY,
  SURPRISES_KEY,
  profileFromJson,
  surprisesFromJson
} from '../entry/src/main/ets/core/persistence';
import { getStore, getStoreInstance, initStore, registerPlaces } from '../entry/src/main/ets/core/store';
import {
  DayMoment,
  momentAtHour,
  momentAffinity,
  momentBoxTitle,
  momentEmoji,
  momentLine,
  momentSymbol,
  momentTitle
} from '../entry/src/main/ets/core/moment';
import {
  MAX_TRACK_SEGMENT_GAP_METERS,
  MAX_TRACK_POINTS,
  MIN_SPACING_METERS,
  WalkTrackStore,
  fitGeoProjection,
  projectGeoPoint,
  simplifyPoints,
  splitTrackSegments,
  trackOpacity
} from '../entry/src/main/ets/core/track';
import {
  DEFAULT_STALE_UI_MS,
  MAX_DEGRADED_NAV_ACCURACY_METERS,
  MAX_WALKING_FIX_ACCURACY_METERS,
  NavigationFixGate,
  WalkingFixFilter
} from '../entry/src/main/ets/core/location';
import { RECEIPTS_KEY, SurpriseReceiptStore } from '../entry/src/main/ets/core/receipts';
import {
  claimSurprise,
  fetchMySurpriseReceipts,
  fetchNearbySurprises,
  parseRemoteSurprise,
  remotePhotoURL,
  uploadCheckInPhoto,
  uploadSurprise
} from '../entry/src/main/ets/core/surpriseRemote';
import {
  distance,
  offset,
  bearing,
  compassLabel,
  arrow,
  normalizeSignedDegrees,
  wgs84ToGcj02,
  gcj02ToWgs84,
  wgs84ToBd09,
  bd09ToWgs84,
  gcj02ToBd09,
  bd09ToGcj02
} from '../entry/src/main/ets/core/geo';
import {
  DEDUPE_METERS,
  HARD_MAX_METERS,
  LANDMARK_KEYWORD_LIMIT,
  LANDMARK_KEYWORDS,
  LANDMARK_BOOST,
  landmarkKeywordList,
  MIN_PLACE_DISTANCE_METERS,
  POI_NEVER_WORDS,
  POI_SOFT_BAD_WORDS,
  PER_CATEGORY_LIMIT,
  PoiCandidate,
  categoryMeta,
  candidateWeight,
  dedupe,
  durationMeters,
  isDullCandidate,
  pickCandidate,
  normalizePlaceIDForExclusion,
  exclusionKeys,
  isSamePlaceID,
  roamRange,
  roamSearchRadius,
  scoreWalkworthy,
  sortByDistance,
  tierParams,
  trimDiverse,
  angularGap,
  DIRECTION_TOLERANCE_DEG,
  searchFailText
} from '../entry/src/main/ets/core/parity';
import {
  baiduUrl,
  amapUrl,
  mapCategory,
  nearby,
  parseAmap,
  parseBaidu,
  parseOverpass,
  parseWiki,
  providerLabel
} from '../entry/src/main/ets/core/providers';
import {
  ADMIN_BASE_DEFAULT,
  MAPKEYS_CACHE_KEY,
  MAPKEYS_CACHE_TTL_MS,
  fetchAdminKeys,
  loadMapKeys,
  maskKey,
  parseMapKeys,
  readCachedKeys,
  writeCachedKeys
} from '../entry/src/main/ets/core/mapkeys';
import {
  ACCOUNT_BASE_DEFAULT,
  AccountConfig,
  accountErrorText,
  extractCookie,
  login,
  logout,
  me,
  normalizeBaseUrl,
  pushProfile,
  readAccountConfig,
  readDeviceID,
  register,
  writeAccountConfig
} from '../entry/src/main/ets/core/account';
import {
  HttpClient,
  HttpRequest,
  HttpResponse,
  MapKeys,
  emptyKeys
} from '../entry/src/main/ets/core/http';
import {
  curatedToCandidate,
  findRealPlace,
  isRealSource,
  parseCuratedPois,
  pickCurated,
  resetPoolCache
} from '../entry/src/main/ets/core/search';
import {
  CHEVRON_SPACING_METERS,
  FOG_AHEAD_MAX,
  FOG_BEHIND_MAX,
  FOG_FADE_METERS,
  FOG_AHEAD_MARGIN,
  FOG_HIDE_REMAINING_METERS,
  NEARBY_COPY,
  RouteLine,
  buildCumulative,
  defaultLayout,
  estimatedMinutes,
  fogGeometry,
  fogWindow,
  pointAlongPath,
  routeProgressOf,
  shouldReroute,
  REROUTE_OFF_METERS,
  REROUTE_COOLDOWN_MS,
  REROUTE_NEAR_TARGET_METERS,
  segmentBearing,
  shouldShowOffRoute
} from '../entry/src/main/ets/core/fog';
import { isRealPlaceSource } from '../entry/src/main/ets/core/store';
import {
  areaLabelFrom,
  geocodeAddress,
  parseCoordinateText,
  parseNominatim,
  parseNominatimReverse
} from '../entry/src/main/ets/core/geocode';
import {
  QuestFlowDeps,
  loadCuratedPois,
  planRoute,
  prepareQuest,
  resetCuratedCache,
  toDataSourceStatus
} from '../entry/src/main/ets/core/flow';
import {
  DISTANCE_UNKNOWN_TEXT,
  HINT_ATMOSPHERE,
  HINT_EMPTY_CTA,
  HINT_FOOTER,
  HINT_TITLE_SUFFIX,
  LOCKED_CLUE_TEXT,
  NEARBY_HINT_LIMIT,
  NearHint,
  SEEK_NO_LOCATION_TEXT,
  SURPRISE_RADIUS_METERS,
  distanceBucket,
  hintForSurprise,
  isFarBucket,
  makeNearHint,
  nearbyHintCountText,
  nearbyHints,
  seekClueState,
  seekLeadText
} from '../entry/src/main/ets/core/hints';
import { projectNearbyPlaces } from '../entry/src/main/ets/core/nearby-list';
import {
  ROUTE_CACHE_TTL_MS,
  decodePolyline6,
  fetchWalkingRoute,
  parseValhalla,
  toRoutePolyline
} from '../entry/src/main/ets/core/route';
import {
  MapPixel,
  MapViewport,
  projectToCanvas,
  worldPixel,
  worldPixelToLatLon,
  zoomViewportAtPoint
} from '../entry/src/main/ets/core/staticmap';

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const cases: TestCase[] = [];

function test(name: string, run: () => Promise<void> | void): void {
  cases.push({ name: name, run: run });
}

function geoPoint(latitude: number, longitude: number): GeoPoint {
  const point: GeoPoint = { latitude: latitude, longitude: longitude };
  return point;
}

test('个人地图：双指缩放以手指中心为焦点保持 POI 地理位置', (): void => {
  const viewport: MapViewport = new MapViewport(31.2304, 121.4737, 14);
  const width: number = 320;
  const height: number = 380;
  const focalX: number = 82;
  const focalY: number = 126;
  const center: MapPixel = worldPixel(viewport.centerLat, viewport.centerLon, viewport.zoom);
  const focal: MapPixel = worldPixelToLatLon(
    new MapPixel(center.x + focalX - width / 2, center.y + focalY - height / 2),
    viewport.zoom
  );
  const zoomed: MapViewport = zoomViewportAtPoint(viewport, 16, focalX, focalY, width, height);
  const projected: MapPixel = projectToCanvas(focal.x, focal.y, zoomed, width, height);

  assert.equal(zoomed.zoom, 16);
  assert.ok(Math.abs(projected.x - focalX) < 0.001, '焦点 POI 缩放后横向位置应稳定');
  assert.ok(Math.abs(projected.y - focalY) < 0.001, '焦点 POI 缩放后纵向位置应稳定');
  assert.equal(zoomViewportAtPoint(viewport, 99, focalX, focalY, width, height).zoom, 17);
});

/**
 * 测试用 store：显式播种演示档案（testSeed = true）。
 *
 * 生产代码里 initStore 默认**不播种任何虚构内容**；
 * 这里需要种子数据来验证「演示态」下的契约（卡片/成就/保密/惊喜）。
 */
/** 清空 search.ts 的候选池缓存（每个搜索测试前调用，避免串味） */
function clearPoolCache(): void {
  resetPoolCache();
}

async function freshStore(): Promise<WalkaholicStoreApi> {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  return getStore();
}

// ============================================================
// 1. 地理
// ============================================================

test('地理：北京 → 上海距离 ≈ 1067 km（±1%）', (): void => {
  const beijing: GeoPoint = geoPoint(39.9042, 116.4074);
  const shanghai: GeoPoint = geoPoint(31.2304, 121.4737);
  const meters: number = distance(beijing, shanghai);
  const expected: number = 1067310;
  assert.ok(meters > expected * 0.99 && meters < expected * 1.01,
    '距离应约 1067km，实际 ' + String(meters));
});

test('地理：正北偏移 100m 后距离 ≈ 100m', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const north: GeoPoint = offset(origin, 100, 0);
  const meters: number = distance(origin, north);
  assert.ok(meters > 99.5 && meters < 100.5, '实际 ' + String(meters));
  const degrees: number = bearing(origin, north);
  assert.ok(degrees < 0.5 || degrees > 359.5, '方位角应约 0，实际 ' + String(degrees));
});

test('地理：八方向文案与箭头', (): void => {
  assert.equal(compassLabel(0), '北');
  assert.equal(compassLabel(359), '北');
  assert.equal(compassLabel(90), '东');
  assert.equal(compassLabel(180), '南');
  assert.equal(compassLabel(225), '西南');
  assert.equal(compassLabel(270), '西');
  assert.equal(arrow(0), '↑');
  assert.equal(arrow(45), '↗');
  assert.equal(arrow(90), '→');
  assert.equal(arrow(135), '↘');
  assert.equal(arrow(180), '↓');
  assert.equal(arrow(225), '↙');
  assert.equal(arrow(270), '←');
  assert.equal(arrow(315), '↖');
});

// ============================================================
// 2. 会话
// ============================================================

test('会话：480m 起步 → 300m 未解锁 → 200m 第 2 条 → 50m 第 3 条 → 20m 到达', (): void => {
  const session0 = createSession('river-steps', 1000, 480);
  assert.equal(session0.unlockedHintCount, 1, '起点即第 1 条线索');
  assert.equal(session0.remainingMeters, 480);
  assert.equal(session0.phase, QuestPhase.Walking);

  const step1: SessionUpdate = updateSession(session0, 300);
  assert.equal(step1.events.length, 0, '300m 仍未解锁第 2 条（苹果版门槛 200m）');
  assert.equal(step1.session.remainingMeters, 300);

  const step2: SessionUpdate = updateSession(step1.session, 200);
  assert.equal(step2.events.length, 1);
  assert.equal(step2.events[0].type, QuestEventType.HintUnlocked);
  assert.equal(step2.events[0].index, 1);
  assert.equal(step2.session.unlockedHintCount, 2);

  const step3: SessionUpdate = updateSession(step2.session, 50);
  assert.equal(step3.events.length, 1);
  assert.equal(step3.events[0].index, 2);
  assert.equal(step3.session.unlockedHintCount, 3);

  const step4: SessionUpdate = updateSession(step3.session, 20);
  assert.equal(step4.events.length, 1);
  assert.equal(step4.events[0].type, QuestEventType.Arrived);
  assert.equal(step4.session.phase, QuestPhase.Arrived);
  assert.equal(step4.session.remainingMeters, 20);
});

test('会话：一次推进可级联解锁并到达', (): void => {
  const session0 = createSession('river-steps', 1000, 480);
  const update: SessionUpdate = updateSession(session0, 20);
  assert.equal(update.events.length, 3);
  assert.equal(update.events[0].index, 1);
  assert.equal(update.events[1].index, 2);
  assert.equal(update.events[2].type, QuestEventType.Arrived);
  assert.equal(update.session.unlockedHintCount, 3);
  assert.equal(update.session.phase, QuestPhase.Arrived);
});

test('会话：剩余距离 clamp 到 [0, total]；≤30m 才到达', (): void => {
  const session0 = createSession('river-steps', 1000, 480);
  const over: SessionUpdate = updateSession(session0, 9999);
  assert.equal(over.session.remainingMeters, 480, '不能超过总长');
  const near: SessionUpdate = updateSession(session0, 30);
  assert.equal(near.session.phase, QuestPhase.Arrived, '30m 应到达');
  const notYet: SessionUpdate = updateSession(session0, 31);
  assert.equal(notYet.session.phase, QuestPhase.Walking, '31m 尚未到达');
  const negative: SessionUpdate = updateSession(session0, -10);
  assert.equal(negative.session.remainingMeters, 0);
  assert.equal(negative.session.phase, QuestPhase.Arrived);
});

test('会话：我到了 / 揭晓 / 收录状态流转', (): void => {
  const session0 = createSession('river-steps', 1000, 480);
  const arrived: SessionUpdate = forceArrive(session0);
  assert.equal(arrived.events.length, 1);
  assert.equal(arrived.events[0].type, QuestEventType.Arrived);
  assert.equal(arrived.session.phase, QuestPhase.Arrived);
  assert.ok(arrived.session.remainingMeters <= 30);

  const revealed = confirmReveal(arrived.session);
  assert.equal(revealed.phase, QuestPhase.Revealed);
  const collected = markCollected(revealed);
  assert.equal(collected.phase, QuestPhase.Collected);
  assert.equal(forceArrive(collected).events.length, 0, '已收录后不能再到达');
});

test('会话：箭头 / 方向文案 / 线索提示', (): void => {
  const demo = createSession('river-steps', 1000, 480);
  assert.equal(arrowSymbol(demo), '↖');
  assert.equal(compassCopy(demo), '沿河往北走，别急');
  assert.equal(nextHintCopy(demo), '再走 280 米，解锁下一条线索');

  const east = createSession('river-steps', 1000, 480, geoPoint(31.2, 121.4), 90);
  assert.equal(arrowSymbol(east), '→');
  assert.equal(compassCopy(east), '往东走，别急');

  const geoUpdate: SessionUpdate = updateGeo(east, 199.6, 123);
  assert.equal(geoUpdate.session.remainingMeters, 200);
  assert.equal(geoUpdate.session.currentBearing, 123);
  assert.equal(geoUpdate.events.length, 1);
});

// ============================================================
// 3. 抽盒
// ============================================================

test('抽盒：卡片编号 seed % 9999 + 1 补 4 位', (): void => {
  assert.equal(serial(246), '0247');
  assert.equal(serial(0), '0001');
  assert.equal(serial(9998), '9999');
  assert.match(serial(123456789), /^\d{4}$/);
});

test('抽盒：同一 seed 结果可复现', (): void => {
  const params: DrawParams = {
    catalog: PLACES,
    mood: Mood.Drift,
    duration: WalkDuration.M30,
    area: undefined,
    recentPlaceIDs: new Set<string>(),
    seed: 42
  };
  const first: BlindBoxDrawResult | undefined = draw(params);
  const second: BlindBoxDrawResult | undefined = draw(params);
  assert.ok(first !== undefined && second !== undefined);
  if (first !== undefined && second !== undefined) {
    assert.equal(first.place.id, second.place.id);
    assert.equal(first.startMeters, second.startMeters);
    assert.equal(first.seed, second.seed);
  }
});

test('抽盒：档位起始距离 300 / 480 / 900', (): void => {
  assert.equal(startMetersFor(WalkDuration.M15), 300);
  assert.equal(startMetersFor(WalkDuration.M30), 480);
  assert.equal(startMetersFor(WalkDuration.M60), 900);
});

test('抽盒：隐藏款只在 60 分钟档出现', (): void => {
  let m15Hidden: number = 0;
  let m30Hidden: number = 0;
  let m60Hidden: number = 0;
  const recent: Set<string> = new Set<string>();
  for (let seed = 1; seed <= 1200; seed += 1) {
    const p15: DrawParams = {
      catalog: PLACES, mood: Mood.Lively, duration: WalkDuration.M15,
      area: undefined, recentPlaceIDs: recent, seed: seed
    };
    const p30: DrawParams = {
      catalog: PLACES, mood: Mood.Lively, duration: WalkDuration.M30,
      area: undefined, recentPlaceIDs: recent, seed: seed
    };
    const p60: DrawParams = {
      catalog: PLACES, mood: Mood.Lively, duration: WalkDuration.M60,
      area: undefined, recentPlaceIDs: recent, seed: seed
    };
    const r15: BlindBoxDrawResult | undefined = draw(p15);
    const r30: BlindBoxDrawResult | undefined = draw(p30);
    const r60: BlindBoxDrawResult | undefined = draw(p60);
    if (r15 !== undefined && r15.place.rarity === Rarity.Hidden) m15Hidden += 1;
    if (r30 !== undefined && r30.place.rarity === Rarity.Hidden) m30Hidden += 1;
    if (r60 !== undefined && r60.place.rarity === Rarity.Hidden) m60Hidden += 1;
  }
  assert.equal(m15Hidden, 0, '15 分钟档不能出现隐藏款');
  assert.equal(m30Hidden, 0, '30 分钟档不能出现隐藏款');
  assert.ok(m60Hidden > 0, '60 分钟档应偶尔出现隐藏款，实际 ' + String(m60Hidden));
});

test('抽盒：1000+ 次抽样权重分布大致符合（常见 > 稀有 > 史诗 > 隐藏）', (): void => {
  const counts: Record<string, number> = { common: 0, rare: 0, epic: 0, hidden: 0 };
  const total: number = 8000;
  const recent: Set<string> = new Set<string>();
  for (let seed = 1; seed <= total; seed += 1) {
    const params: DrawParams = {
      catalog: PLACES,
      mood: Mood.Discover,
      duration: WalkDuration.M60,
      area: undefined,
      recentPlaceIDs: recent,
      seed: seed * 7 + 3
    };
    const result: BlindBoxDrawResult | undefined = draw(params);
    if (result === undefined) continue;
    counts[result.place.rarity] += 1;
  }
  const commonRatio: number = counts.common / total;
  const rareRatio: number = counts.rare / total;
  const epicRatio: number = counts.epic / total;
  const hiddenRatio: number = counts.hidden / total;
  assert.ok(commonRatio > 0.6 && commonRatio < 0.95, '常见比例 ' + String(commonRatio));
  assert.ok(rareRatio > 0.05 && rareRatio < 0.3, '稀有比例 ' + String(rareRatio));
  assert.ok(epicRatio > 0.005 && epicRatio < 0.1, '史诗比例 ' + String(epicRatio));
  assert.ok(hiddenRatio < 0.03, '隐藏比例 ' + String(hiddenRatio));
  assert.ok(commonRatio > rareRatio && rareRatio > epicRatio && epicRatio > hiddenRatio,
    '权重顺序应为 常见 > 稀有 > 史诗 > 隐藏');
});

test('抽盒：区域过滤只返回该区域地点', (): void => {
  const recent: Set<string> = new Set<string>();
  for (let seed = 1; seed <= 120; seed += 1) {
    const params: DrawParams = {
      catalog: PLACES, mood: Mood.Drift, duration: WalkDuration.M30,
      area: Area.River, recentPlaceIDs: recent, seed: seed
    };
    const result: BlindBoxDrawResult | undefined = draw(params);
    assert.ok(result !== undefined);
    if (result !== undefined) assert.equal(result.place.area, Area.River);
  }
});

test('抽盒：候选不足时放宽「最近去过」与「区域」', (): void => {
  const target: Place | undefined = placeByID('near-store-hotdrink');
  assert.ok(target !== undefined);
  if (target === undefined) return;
  const recent: Set<string> = new Set<string>();
  recent.add(target.id);
  const onlyRecent: DrawParams = {
    catalog: [target], mood: Mood.Lively, duration: WalkDuration.M30,
    area: undefined, recentPlaceIDs: recent, seed: 1
  };
  const result: BlindBoxDrawResult | undefined = draw(onlyRecent);
  assert.ok(result !== undefined, '只有最近去过的地点时也应能抽到');
  const wrongArea: DrawParams = {
    catalog: [target], mood: Mood.Lively, duration: WalkDuration.M30,
    area: Area.River, recentPlaceIDs: new Set<string>(), seed: 1
  };
  const relaxed: BlindBoxDrawResult | undefined = draw(wrongArea);
  assert.ok(relaxed !== undefined, '区域没有候选时应放宽到不限区域');
});

test('抽盒：心情亲和权重 ×3', (): void => {
  const bench: Place | undefined = placeByID('river-bench-07');
  const store: Place | undefined = placeByID('near-store-hotdrink');
  assert.ok(bench !== undefined && store !== undefined);
  if (bench === undefined || store === undefined) return;
  assert.ok(placeWeight(bench, Mood.Drift) > placeWeight(bench, Mood.Discover),
    '长椅应更偏放空');
  assert.ok(placeWeight(store, Mood.Lively) > placeWeight(store, Mood.Drift),
    '便利店应更偏热闹');
});

// ============================================================
// 4. dHash / 照片匹配
// ============================================================

function grayPattern(seedValue: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < 72; i += 1) {
    values.push((i * 37 + seedValue * 53) % 256);
  }
  return values;
}

test('dHash：同一张图两次哈希相同，格式为 16 位十六进制', (): void => {
  const gray: number[] = grayPattern(7);
  const first: string = computeDHash(gray);
  const second: string = computeDHash(gray.slice());
  assert.equal(first, second);
  assert.match(first, /^[0-9a-f]{16}$/);
  assert.equal(first.length, 16);
});

test('dHash：相似图的汉明距离小、相似度高', (): void => {
  const gray: number[] = grayPattern(11);
  const slightlyDifferent: number[] = [];
  for (let i = 0; i < gray.length; i += 1) {
    // 整体加一点亮：dHash 比较的是相邻明暗关系，应几乎不变
    slightlyDifferent.push(Math.min(255, gray[i] + 3));
  }
  const a: string = computeDHash(gray);
  const b: string = computeDHash(slightlyDifferent);
  const bits: number = hammingDistance(a, b);
  assert.ok(bits <= 12, '相似图汉明距离应较小，实际 ' + String(bits));
  assert.ok(similarity(a, b) >= 0.6, '相似图相似度应较高');
  assert.equal(similarity(a, a), 1);
  assert.equal(passes(a, a), true);
});

test('dHash：汉明距离与相似度公式、阈值 0.45', (): void => {
  const zero: string = '0000000000000000';
  const one: string = '0000000000000001';
  const eight: string = '00000000000000ff';
  const all: string = 'ffffffffffffffff';
  assert.equal(hammingDistance(zero, zero), 0);
  assert.equal(hammingDistance(zero, one), 1);
  assert.equal(hammingDistance(zero, eight), 8);
  assert.equal(hammingDistance(zero, all), 64);
  assert.equal(hammingDistance(one, zero), 1);
  assert.equal(similarity(zero, zero), 1);
  assert.equal(similarity(zero, one), 31 / 32);
  assert.equal(similarity(zero, eight), 0.75);
  assert.equal(similarity(zero, all), 0);
  assert.ok(similarity(zero, zero) > similarity(zero, one));
  assert.ok(similarity(zero, one) > similarity(zero, eight));
  assert.ok(similarity(zero, eight) > similarity(zero, all));
  assert.equal(passes(zero, zero), true);
  assert.equal(passes(zero, eight), true, '0.75 ≥ 0.45');
  assert.equal(passes(zero, all), false);
  // 12 位差异 = 0.625；20 位差异 = 0.375 < 阈值
  assert.equal(similarity(zero, '0000000000000fff'), 0.625);
  assert.equal(similarity(zero, '00000000000fffff'), 0.375);
});

test('dHash：输入不足返回全 0；评价文案分级', (): void => {
  const empty: string = computeDHash([1, 2, 3]);
  assert.equal(empty, '0000000000000000');
  assert.equal(verdict(0.9), '几乎一模一样。你找到了 TA 的视角。');
  assert.equal(verdict(0.7), '很像。你站的位置差不多就是那个点。');
  assert.equal(verdict(0.5), '有点像。再往那边挪两步会更接近。');
  assert.equal(verdict(0.2), '画面不太一样。不过这张也有你自己的意思。');
});

test('埋惊喜：三阶线索结构（中间用作者提示）', (): void => {
  const clues: string[] = makeClues('往灯最暖的那扇窗走。');
  assert.equal(clues.length, 3);
  assert.equal(clues[1], '往灯最暖的那扇窗走。');
  assert.ok(!clues[0].includes('往灯'));
  const fallback: string[] = makeClues(undefined);
  assert.equal(fallback.length, 3);
  assert.equal(fallback[1], '找到能把眼前的画面装进取景框的位置。');
});

// ============================================================
// 5. 地点库 / 保密
// ============================================================

test('地点库：24 个内置地点、区域各 8 个、线索不含地名', (): void => {
  assert.equal(PLACES.length, 24);
  let river: number = 0;
  let oldtown: number = 0;
  let near: number = 0;
  for (let i = 0; i < PLACES.length; i += 1) {
    const place: Place = PLACES[i];
    assert.equal(place.source, 'catalog');
    assert.equal(place.hints.length, 3);
    if (place.area === Area.River) river += 1;
    if (place.area === Area.OldTown) oldtown += 1;
    if (place.area === Area.Near) near += 1;
    for (let j = 0; j < place.hints.length; j += 1) {
      assert.ok(!leaksPlaceName(place.hints[j], place.name),
        place.name + ' 的线索泄露了地名：' + place.hints[j]);
    }
  }
  assert.equal(river, 8);
  assert.equal(oldtown, 8);
  assert.equal(near, 8);
});

test('保密：到达前地点名与地址被抹掉，且不改内部对象', (): void => {
  const place: Place | undefined = placeByID('river-steps');
  assert.ok(place !== undefined);
  if (place === undefined) return;
  const masked: Place = maskPlaceForWalking(place);
  assert.equal(masked.name, '');
  assert.equal(masked.address, undefined);
  assert.equal(place.name, '旧码头边的石阶', '原对象不应被修改');
  assert.equal(masked.hints.length, 3);
  assert.equal(masked.category, place.category);
});

// ============================================================
// 6. Store：生产环境红线 —— 绝不出现虚构地点
// ============================================================

// ============================================================
// 6.1 Store：测试种子下的演示口径
// ============================================================

test('Store：getStore() 未初始化时抛错', (): void => {
  assert.throws((): void => {
    getStore();
  }, '未初始化应抛错');
});

test('红线：生产环境（testSeed=false）不播种任何虚构地点/假动态/假惊喜', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv); // 默认 testSeed = false，等同真实 app 首次启动
  const store: WalkaholicStoreApi = getStore();
  const snap = store.snapshot();

  assert.equal(snap.places.length, 0, '首次启动绝不能有内置虚构地点');
  assert.equal(snap.profile.cards.length, 0, '没有卡片');
  assert.equal(snap.profile.xp, 0, '没有演示 XP');
  assert.equal(snap.feed.length, 0, '不能有 mock 动态');
  assert.equal(snap.mySurprises.length, 0, '不能有预置惊喜');
  assert.equal(snap.explorableSurprises.length, 0, '附近不能凭空出现惊喜');
  assert.equal(snap.demoMode, false, '生产环境永远不是演示模式');
  assert.equal(snap.session, undefined, '首次启动不该有进行中的旅程');
  assert.equal(snap.currentPlace, undefined);

  // 抽盒也不能凭空空转出虚构地点（地点库为空 → 明确失败）
  const drawn: DrawResult | undefined = store.startQuest();
  assert.equal(drawn, undefined, '没有真实地点时必须明确失败，不许编造');
});

test('Store：演示态口径 4240 xp / 18 卡 / 12 天 / 305 惊喜值 / 480m', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snap = store.snapshot();
  assert.ok(!(snap instanceof Promise), 'snapshot() 必须同步返回');
  assert.equal(typeof snap, 'object');
  assert.equal(snap.profile.xp, 4240);
  assert.equal(snap.profile.cards.length, 18);
  assert.equal(snap.profile.streakDays, 12);
  assert.equal(snap.profile.weeklySurprise, 305);
  assert.equal(snap.places.length, 24);
  // 同频码由本机真实数据派生（不再是写死的 K7M2QX）
  assert.equal(snap.togetherCode.length, 6, '同频码应为 6 位');
  assert.ok(/^[A-Z0-9]{6}$/.test(snap.togetherCode), '同频码只能是大写字母数字');
  assert.equal(snap.selectedMood, Mood.Drift);
  assert.equal(snap.selectedDuration, WalkDuration.M30);
  assert.equal(snap.demoMode, true);
  assert.ok(snap.session !== undefined);
  if (snap.session !== undefined) {
    assert.equal(snap.session.remainingMeters, 480);
    assert.equal(snap.session.totalMeters, 1260);
    assert.equal(snap.session.phase, QuestPhase.Walking);
    assert.equal(snap.session.unlockedHintCount, 1);
  }
  assert.equal(snap.revealSerial, undefined, '行走中不应有揭晓编号');

  let rare: number = 0;
  let hidden: number = 0;
  for (let i = 0; i < snap.profile.cards.length; i += 1) {
    const place: Place | undefined = placeByID(snap.profile.cards[i].placeID);
    if (place === undefined) continue;
    if (place.rarity !== Rarity.Common) rare += 1;
    if (place.rarity === Rarity.Hidden) hidden += 1;
  }
  assert.equal(rare, 7);
  assert.equal(hidden, 1);

  let unlocked: number = 0;
  let buryUnlocked: boolean = false;
  for (let i = 0; i < snap.profile.achievements.length; i += 1) {
    const item = snap.profile.achievements[i];
    if (item.unlockedAt !== undefined) unlocked += 1;
    if (item.id === 'bury_1' && item.unlockedAt !== undefined) buryUnlocked = true;
  }
  assert.equal(snap.profile.achievements.length, ACHIEVEMENT_DEFINITIONS.length);
  assert.equal(unlocked, 7, '演示态应解锁 7 个成就');
  assert.equal(buryUnlocked, false, '演示态 bury_1 未解锁');
});

test('Store：周榜只有本人（不再写死虚构用户）', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snap = store.snapshot();
  assert.equal(snap.leaderboard.length, 1, '红线：不许出现虚构用户/分数');
  assert.equal(snap.leaderboard[0].isMe, true);
  assert.equal(snap.leaderboard[0].score, 305);
});

test('Store：places 包含全部 24 个内置地点 + 注册的真实地点', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snap = store.snapshot();
  assert.ok(snap.places.length >= 24);
  for (let i = 0; i < PLACES.length; i += 1) {
    let found: boolean = false;
    for (let j = 0; j < snap.places.length; j += 1) {
      if (snap.places[j].id === PLACES[i].id) {
        found = true;
        break;
      }
    }
    assert.ok(found, 'places 缺少内置地点 ' + PLACES[i].id);
  }

  const realPlace: Place = {
    id: 'real-test-cafe',
    name: '测试咖啡窗口',
    area: Area.Near,
    category: '咖啡窗口',
    emoji: '☕️',
    rarity: Rarity.Common,
    why: '测试用的真实地点。\n到了才知道是哪家。',
    task: '点一杯最便宜的。',
    hints: ['风里有一点烘焙的味道。', '注意转角。', '就在前面。慢慢看。'],
    mapPoint: { x: 0.55, y: 0.4 },
    radiusMeters: 500,
    coordinate: geoPoint(31.2310, 121.4742),
    address: '测试路 1 号',
    source: 'geo'
  };
  // 注意：新规则下 300 米以内的地点不进图鉴，所以测试点放在约 600 米外
  realPlace.coordinate = geoPoint(31.2304, 121.4802);
  registerPlaces([realPlace]);
  const snap2 = store.snapshot();
  assert.ok(snap2.places.length > 24, '注册真实地点后 places 应 > 24');
  let registered: boolean = false;
  for (let i = 0; i < snap2.places.length; i += 1) {
    if (snap2.places[i].id === 'real-test-cafe') registered = true;
  }
  assert.equal(registered, true);

  // 多次抽盒应能抽到注册的真实地点（权重随机，循环上限内必然命中）
  let drawnReal: boolean = false;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const result: DrawResult | undefined = store.startQuest(DEMO_ORIGIN);
    if (result !== undefined && result.place.id === 'real-test-cafe') {
      drawnReal = true;
      break;
    }
  }
  assert.equal(drawnReal, true, '抽盒应能抽到注册的真实地点');
  const snap3 = store.snapshot();
  assert.ok(snap3.currentPlace !== undefined);
  if (snap3.currentPlace !== undefined) {
    assert.equal(snap3.currentPlace.id, 'real-test-cafe');
    assert.equal(snap3.currentPlace.name, '', '到达前真实地点名也不能泄露');
  }
});

test('Store：保密 —— 未收录目的地到达前不出现；已收录地点名保留给图鉴', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();

  // 演示态目的地 river-steps 已经在图鉴里：名称可以出现在 places（图鉴）里，
  // 但 currentPlace 必须继续遮住（旅程页不剧透）。
  const walking = store.snapshot();
  assert.ok(walking.currentPlace !== undefined);
  if (walking.currentPlace !== undefined) {
    assert.equal(walking.currentPlace.name, '');
    assert.equal(walking.currentPlace.hints.length, 3);
  }
  let catalogNameForJourney: string = '';
  for (let i = 0; i < walking.places.length; i += 1) {
    if (walking.places[i].id === 'river-steps') catalogNameForJourney = walking.places[i].name;
  }
  assert.equal(catalogNameForJourney, '旧码头边的石阶', '已收录地点在图鉴里应有名字');

  // 抽一个「还没收录」的新盲盒：到达前任何返回字符串/JSON 都不能出现目的地名
  let result: DrawResult | undefined = undefined;
  let destination: Place | undefined = undefined;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const candidate: DrawResult | undefined = store.startQuest(DEMO_ORIGIN);
    if (candidate === undefined) continue;
    let collected: boolean = false;
    const snap = store.snapshot();
    for (let i = 0; i < snap.profile.cards.length; i += 1) {
      if (snap.profile.cards[i].placeID === candidate.place.id) collected = true;
    }
    if (!collected) {
      result = candidate;
      destination = placeByID(candidate.place.id);
      break;
    }
  }
  assert.ok(result !== undefined, '应能抽到一个未收录地点');
  assert.ok(destination !== undefined);
  if (result === undefined || destination === undefined) return;

  const duringWalk = store.snapshot();
  assert.equal(duringWalk.revealSerial, undefined);
  assert.ok(JSON.stringify(duringWalk).indexOf(destination.name) < 0,
    '未收录目的地名不应出现在 snapshot JSON 里：' + destination.name);
  assert.ok(duringWalk.currentPlace !== undefined);
  if (duringWalk.currentPlace !== undefined) {
    assert.equal(duringWalk.currentPlace.name, '');
    for (let i = 0; i < duringWalk.currentPlace.hints.length; i += 1) {
      assert.ok(!leaksPlaceName(duringWalk.currentPlace.hints[i], destination.name));
    }
  }

  // 到达后（揭晓页）才允许出现名称
  store.arriveNow();
  const arrived = store.snapshot();
  assert.ok(arrived.currentPlace !== undefined);
  if (arrived.currentPlace !== undefined) {
    assert.equal(arrived.currentPlace.name, destination.name);
  }
  assert.ok(JSON.stringify(arrived).indexOf(destination.name) >= 0);
});

test('Store：selectedArea 参与抽盒过滤；revealSerial / currentCard 契约', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  store.setArea(Area.River);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const result: DrawResult | undefined = store.startQuest(DEMO_ORIGIN);
    assert.ok(result !== undefined);
    if (result === undefined) return;
    assert.equal(result.place.area, Area.River, 'setArea(River) 后应只抽河边');
  }
  const snap0 = store.snapshot();
  assert.equal(snap0.selectedArea, Area.River);

  const drawResult: DrawResult | undefined = store.startQuest(DEMO_ORIGIN);
  assert.ok(drawResult !== undefined);
  if (drawResult === undefined) return;
  assert.equal(store.snapshot().revealSerial, undefined, 'walking 时 revealSerial 必须 undefined');

  store.arriveNow();
  const arrived = store.snapshot();
  assert.ok(arrived.revealSerial !== undefined);
  if (arrived.revealSerial !== undefined) assert.match(arrived.revealSerial, /^\d{4}$/);
  assert.equal(arrived.currentCard, undefined, '收录前没有 currentCard');

  store.confirmReveal();
  const collect = store.collectCurrentPlace();
  assert.ok(collect !== undefined);
  if (collect === undefined) return;
  const place: Place | undefined = placeByID(drawResult.place.id);
  assert.ok(place !== undefined);
  if (place !== undefined) {
    assert.equal(collect.xpGained, 40 + rarityXpBonus(place.rarity));
  }
  assert.match(collect.card.serial, /^\d{4}$/);
  const collected = store.snapshot();
  assert.ok(collected.currentCard !== undefined);
  if (collected.currentCard !== undefined) {
    assert.equal(collected.currentCard.serial, collected.revealSerial);
    assert.equal(collected.currentCard.placeID, drawResult.place.id);
  }
  assert.equal(collected.session?.phase, QuestPhase.Collected);
  assert.equal(store.collectCurrentPlace(), undefined, '不能重复收录');
});

test('Store：真实定位 —— startQuest(origin) 生成目标，靠近后自动到达', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const result: DrawResult | undefined = store.startQuest(origin);
  assert.ok(result !== undefined);
  if (result === undefined) return;

  const snap0 = store.snapshot();
  assert.ok(snap0.session !== undefined);
  if (snap0.session === undefined) return;
  assert.ok(snap0.session.target !== undefined, '传了 origin 就应有真实目的地坐标');
  if (snap0.session.target === undefined) return;
  assert.equal(snap0.revealSerial, undefined);

  const near: GeoPoint = offset(snap0.session.target, 100, 0);
  const events1: QuestEvent[] = store.updateGeoLocation(near);
  const snap1 = store.snapshot();
  assert.ok(snap1.session !== undefined);
  if (snap1.session !== undefined) {
    assert.ok(snap1.session.remainingMeters >= 95 && snap1.session.remainingMeters <= 105,
      '真实剩余距离应约 100m，实际 ' + String(snap1.session.remainingMeters));
    assert.ok(snap1.session.currentBearing !== undefined);
  }
  assert.ok(events1.length >= 0);

  const veryNear: GeoPoint = offset(snap0.session.target, 20, 0);
  const events2: QuestEvent[] = store.updateGeoLocation(veryNear);
  let arrived: boolean = false;
  for (let i = 0; i < events2.length; i += 1) {
    if (events2[i].type === QuestEventType.Arrived) arrived = true;
  }
  assert.equal(arrived, true, '20m 内应触发到达');
  const arrivedSnap = store.snapshot();
  assert.equal(arrivedSnap.session?.phase, QuestPhase.Arrived);
  assert.ok(arrivedSnap.revealSerial !== undefined);
  if (arrivedSnap.revealSerial !== undefined) assert.match(arrivedSnap.revealSerial, /^\d{4}$/);
  assert.ok(arrivedSnap.lastKnownOrigin !== undefined);

  // 继续走近到 10 米内（6m）：即使已进入 Arrived 态，剩余距离也必须继续实时更新到 ≤10m，供导航页触发 10 米拍照打卡弹窗
  const withinTen: GeoPoint = offset(snap0.session.target, 6, 0);
  store.updateGeoLocation(withinTen);
  const tenSnap = store.snapshot();
  assert.ok(tenSnap.session !== undefined && tenSnap.session.remainingMeters <= 10,
    '进入 10m 范围后 remainingMeters 应继续更新到 ≤10m');
});

test('Store：reactToPost 第一次 +1、第二次取消', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snap = store.snapshot();
  assert.ok(snap.feed.length >= 5);
  const post: FeedPost = snap.feed[0];
  const postID: string = post.id;
  const before: number = post.reactions['eyes'];
  const reaction: ReactionKey = 'eyes';

  store.reactToPost(postID, reaction);
  const afterFirst = store.snapshot();
  let firstCount: number = -1;
  let firstReacted: boolean = false;
  for (let i = 0; i < afterFirst.feed.length; i += 1) {
    if (afterFirst.feed[i].id === postID) {
      firstCount = afterFirst.feed[i].reactions['eyes'];
      const reacted = afterFirst.feed[i].reacted;
      if (reacted !== undefined) firstReacted = reacted['eyes'] === true;
    }
  }
  assert.equal(firstCount, before + 1, '第一次点击应 +1');
  assert.equal(firstReacted, true);

  store.reactToPost(postID, reaction);
  const afterSecond = store.snapshot();
  let secondCount: number = -1;
  let secondReacted: boolean = true;
  for (let i = 0; i < afterSecond.feed.length; i += 1) {
    if (afterSecond.feed[i].id === postID) {
      secondCount = afterSecond.feed[i].reactions['eyes'];
      const reacted = afterSecond.feed[i].reacted;
      if (reacted !== undefined) secondReacted = reacted['eyes'] === true;
    }
  }
  assert.equal(secondCount, before, '第二次点击应取消（回到原值）');
  assert.equal(secondReacted, false);
});

// ============================================================
// 7. 埋惊喜 / 寻惊喜
// ============================================================

function buryParams(): BuryParams {
  const params: BuryParams = {
    authorName: '阿澈',
    authorEmoji: '🫥',
    location: geoPoint(31.2304, 121.4737),
    areaWord: '静安 · 街角',
    hints: makeClues('往灯最暖的那扇窗走。'),
    photoHash: '6f4b1d2a9c3e8057',
    photoUri: 'file:///sandbox/surprise.jpg'
  };
  return params;
}

test('埋惊喜：mySurprises +1、xp +30、解锁 bury_1', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const before = store.snapshot();
  const xpBefore: number = before.profile.xp;
  assert.equal(before.mySurprises.length, 0);

  const buried: BuriedSurprise | undefined = store.burySurprise(buryParams());
  assert.ok(buried !== undefined);
  if (buried === undefined) return;
  assert.equal(buried.authorName, '阿澈');
  assert.equal(buried.found, false);
  assert.equal(buried.hints.length, 3);

  const after = store.snapshot();
  assert.equal(after.mySurprises.length, 1);
  assert.equal(after.profile.xp, xpBefore + 30);
  const buryAchievement = findAchievement(after.profile, 'bury_1');
  assert.ok(buryAchievement !== undefined);
  if (buryAchievement !== undefined) {
    assert.ok(buryAchievement.unlockedAt !== undefined, 'bury_1 应解锁');
    assert.equal(buryAchievement.progress, 1);
  }
  assert.equal(store.burySurprise({
    authorName: '阿澈', authorEmoji: '🫥',
    location: geoPoint(31.2, 121.4), areaWord: '附近',
    hints: [], photoHash: '', photoUri: ''
  }), undefined, '没有照片不应允许埋');
});

test('寻惊喜：comparе/complete 双人奖励、只能结算一次、不能找自己', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const exploration = store.snapshot().explorableSurprises;
  assert.equal(exploration.length, 3, '演示预置 3 颗等待中的惊喜');
  const target: BuriedSurprise = exploration[0];
  const compare = store.compareSurprise(target.id, target.photoHash);
  assert.ok(compare !== undefined);
  if (compare !== undefined) {
    assert.equal(compare.similarity, 1);
    assert.equal(compare.passed, true);
  }
  const xpBefore: number = store.snapshot().profile.xp;
  const result = store.completeSurpriseFind(target.id, 1);
  assert.ok(result !== undefined);
  if (result === undefined) return;
  assert.equal(result.passed, true);
  assert.equal(result.seekerXP, 80);
  assert.equal(result.authorXP, 40);
  assert.equal(result.surprise.found, true);
  assert.equal(store.snapshot().profile.xp, xpBefore + 80);
  assert.equal(store.completeSurpriseFind(target.id, 1), undefined, '同一颗只能结算一次');

  const mine: BuriedSurprise | undefined = store.burySurprise(buryParams());
  assert.ok(mine !== undefined);
  if (mine !== undefined) {
    assert.equal(store.completeSurpriseFind(mine.id, 1), undefined, '不能找自己埋的惊喜');
  }
  assert.equal(store.compareSurprise('not-exist', '0000000000000000'), undefined);

  // 再找 2 个 → 共 3 个，解锁 seek_3
  const remaining = store.snapshot().explorableSurprises;
  for (let i = 0; i < 2 && i < remaining.length; i += 1) {
    const found = store.completeSurpriseFind(remaining[i].id, 0.9);
    assert.ok(found !== undefined);
    if (found !== undefined) {
      assert.equal(found.passed, true);
      assert.equal(found.seekerXP, 80);
      assert.equal(found.authorXP, 40);
    }
  }
  const achievement = findAchievement(store.snapshot().profile, 'seek_3');
  assert.ok(achievement !== undefined);
  if (achievement !== undefined) {
    assert.ok(achievement.unlockedAt !== undefined, '找到 3 个应解锁 seek_3');
    assert.equal(achievement.progress, 3);
  }
});

test('寻惊喜：未达标只发一次 +10 安慰奖，惊喜继续等待', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const target: BuriedSurprise = store.snapshot().explorableSurprises[0];
  const xpBefore: number = store.snapshot().profile.xp;
  const failed = store.completeSurpriseFind(target.id, 0.1);
  assert.ok(failed !== undefined);
  if (failed === undefined) return;
  assert.equal(failed.passed, false);
  assert.equal(failed.seekerXP, 10);
  assert.equal(failed.authorXP, 0);
  assert.equal(failed.surprise.found, false);
  assert.equal(store.snapshot().profile.xp, xpBefore + 10);
  assert.equal(failed.surprise.photoUri, '', '未找到前不应暴露作者照片 URI');

  const again = store.completeSurpriseFind(target.id, 0.1);
  assert.ok(again !== undefined);
  if (again !== undefined) {
    assert.equal(again.passed, false);
    assert.equal(again.seekerXP, 0, '安慰奖每颗只发一次');
  }
  assert.equal(store.snapshot().profile.xp, xpBefore + 10);
  // 仍未找到，仍在可探索列表里
  let stillWaiting: boolean = false;
  const list = store.snapshot().explorableSurprises;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].id === target.id) stillWaiting = true;
  }
  assert.equal(stillWaiting, true);
});

// ============================================================
// 8. 成就判定（纯函数）
// ============================================================

test('成就：定义 13 个；进度与解锁语义', (): void => {
  assert.equal(ACHIEVEMENT_DEFINITIONS.length, 13);
  const profile: Profile = {
    name: '阿澈',
    avatarEmoji: '🫥',
    xp: 0,
    streakDays: 3,
    cards: [],
    achievements: [],
    weeklySurprise: 0,
    weeklyWindowStart: 0
  };
  const card: PlaceCard = {
    id: 'card-1',
    placeID: 'river-steps',
    serial: '0001',
    collectedAt: Date.now(),
    taskDone: false
  };
  profile.cards.push(card);
  const emptyFeed: FeedPost[] = [];
  const emptySurprises: BuriedSurprise[] = [];
  const context = {
    profile: profile,
    feed: emptyFeed,
    surprises: emptySurprises,
    totalKm: 12.7
  };
  assert.equal(achievementProgress('first_box', context), 1);
  assert.equal(achievementProgress('rare_first', context), 1);
  assert.equal(achievementProgress('streak_7', context), 3);
  assert.equal(achievementProgress('km_100', context), 12);
  assert.equal(achievementProgress('bury_1', context), 0);
  assert.equal(achievementProgress('together_1', context), 0);
});

// ============================================================
// 9. 持久化 / 快照隔离
// ============================================================

test('持久化：MemoryKV 存读 profile + surprises，重启后数据仍在', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store: WalkaholicStoreApi = getStore();
  assert.equal(kv.has(PROFILE_KEY), true, '初始化应写入 profile');
  assert.equal(kv.has(SURPRISES_KEY), true, '初始化应写入 surprises');

  const before = store.snapshot();
  const buried: BuriedSurprise | undefined = store.burySurprise(buryParams());
  assert.ok(buried !== undefined);
  const xpAfterBury: number = store.snapshot().profile.xp;
  assert.equal(xpAfterBury, before.profile.xp + 30);

  await initStore(kv, true); // 模拟 App 重启（测试种子）
  const reloaded: WalkaholicStoreApi = getStore();
  const after = reloaded.snapshot();
  assert.equal(after.profile.xp, xpAfterBury);
  assert.equal(after.profile.cards.length, 18);
  assert.equal(after.mySurprises.length, 1);
  assert.equal(after.profile.weeklySurprise, 305);
  // 契约外：原型重启后仍能回到旅程页（session 随 extras 恢复）
  assert.ok(after.session !== undefined, '重启后应恢复进行中的旅程');
  if (after.session !== undefined) {
    assert.equal(after.session.placeID, 'river-steps');
    assert.equal(after.session.remainingMeters, 480);
  }
});

test('持久化：坏 JSON 容错，不抛异常', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const buried: BuriedSurprise | undefined = getStore().burySurprise(buryParams());
  assert.ok(buried !== undefined);
  kv.putString(PROFILE_KEY, '{这不是合法 JSON');
  await initStore(kv, true);
  const store: WalkaholicStoreApi = getStore();
  const snap = store.snapshot();
  assert.equal(typeof snap, 'object');
  assert.equal(snap.profile.cards.length, 18, '坏档案应回退到演示态');
  assert.equal(snap.mySurprises.length, 1, '惊喜单独持久化，不应丢失');
});

test('保密：到达前 why / task / hints / address 都不能暴露地点特征', async () => {
  await initStore(new MemoryKV(), true);
  const store = getStore();
  store.abandonQuest();
  const draw = store.startQuest({ latitude: 31.2304, longitude: 121.4737 });
  const walking = store.snapshot();
  assert.ok(walking.currentPlace, 'walking 时应有 currentPlace');
  assert.strictEqual(walking.currentPlace!.name, '', 'name 必须为空');
  assert.strictEqual(walking.currentPlace!.why, '', 'why 必须为空（会描述地点特征）');
  assert.strictEqual(walking.currentPlace!.task, '', 'task 必须为空');
  assert.strictEqual(walking.currentPlace!.address, undefined, 'address 必须为空');
  const walkingJSON = JSON.stringify(walking.currentPlace);
  assert.ok(!walkingJSON.includes('花店开在菜场后门'), 'why 原文不得出现');
  // places 里同 id 的那条：只有在「该地点尚未被收录」时才必须遮
  // （已收录的地点在回忆册里本来就看得到，不算剧透 —— 与 store 的注释一致）
  const alreadyCollected = walking.profile.cards.some(
    (card) => card.placeID === walking.currentPlace!.id
  );
  const inPlaces = walking.places.filter((p) => p.id === walking.currentPlace!.id);
  for (const p of inPlaces) {
    if (alreadyCollected) {
      assert.ok(p.name.length > 0, '已收录地点在图鉴里应保留名称');
    } else {
      assert.strictEqual(p.why, '', '图鉴地点库里的在途地点 why 也要遮');
      assert.strictEqual(p.name, '', '图鉴地点库里的在途地点 name 也要遮');
    }
  }
  // 到达后应恢复
  const target = walking.session!.target!;
  store.updateGeoLocation({
    latitude: target.latitude + 0.00005,
    longitude: target.longitude + 0.00005,
  });
  const arrived = store.snapshot();
  assert.strictEqual(arrived.session!.phase, QuestPhase.Arrived);
  assert.ok(arrived.currentPlace!.name.length > 0, '到达后地点名必须恢复');
  assert.ok(arrived.currentPlace!.why.length > 0, '到达后 why 必须恢复');
  assert.ok(draw !== undefined);
});

test('快照：返回对象是浅拷贝，改快照不影响内部状态', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snap = store.snapshot();
  const originalEyes: number = snap.feed[0].reactions['eyes'];
  const originalHintCount: number = snap.places[0].hints.length;
  const originalCards: number = snap.profile.cards.length;

  const fakeCard: PlaceCard = {
    id: 'hacked',
    placeID: 'river-steps',
    serial: '9999',
    collectedAt: 0,
    taskDone: false
  };
  snap.profile.cards.push(fakeCard);
  snap.profile.achievements[0].progress = 999;
  snap.feed[0].reactions['eyes'] = 999;
  snap.places[0].hints.push('泄露');
  snap.explorableSurprises[0].photoUri = 'leaked.jpg';
  if (snap.session !== undefined) snap.session.remainingMeters = 1;
  if (snap.currentPlace !== undefined) snap.currentPlace.name = '被改了';

  const next = store.snapshot();
  assert.equal(next.profile.cards.length, originalCards, 'cards 数组应是新的一份');
  assert.notEqual(next.profile.achievements[0].progress, 999);
  assert.equal(next.feed[0].reactions['eyes'], originalEyes);
  assert.equal(next.places[0].hints.length, originalHintCount);
  assert.notEqual(next.explorableSurprises[0].photoUri, 'leaked.jpg');
  if (next.session !== undefined) assert.equal(next.session.remainingMeters, 480);
  if (next.currentPlace !== undefined) assert.notEqual(next.currentPlace.name, '被改了');
});

// ============================================================
// 10. 坐标系转换（parity：高德 GCJ-02 / 百度 BD-09）
// ============================================================

test('坐标：WGS-84 → GCJ-02 偏移约 100~700 米，逆算误差 < 3 米', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const gcj: GeoPoint = wgs84ToGcj02(origin.latitude, origin.longitude);
  const shifted: number = distance(origin, gcj);
  assert.ok(shifted > 80 && shifted < 800, '国内 GCJ 偏移应在百米量级，实测 ' + shifted.toFixed(1));
  const back: GeoPoint = gcj02ToWgs84(gcj.latitude, gcj.longitude);
  const error: number = distance(origin, back);
  assert.ok(error < 3, 'GCJ 逆算误差应 < 3 米，实测 ' + error.toFixed(2));
});

test('坐标：BD-09 往返误差 < 3 米；境外不做偏移', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const bd: GeoPoint = wgs84ToBd09(origin.latitude, origin.longitude);
  const back: GeoPoint = bd09ToWgs84(bd.latitude, bd.longitude);
  assert.ok(distance(origin, back) < 3, 'BD-09 往返误差应 < 3 米');
  const viaGcj: GeoPoint = gcj02ToBd09(...([wgs84ToGcj02(origin.latitude, origin.longitude).latitude,
    wgs84ToGcj02(origin.latitude, origin.longitude).longitude] as [number, number]));
  assert.ok(distance(bd, viaGcj) < 2, 'WGS→BD 应等于 WGS→GCJ→BD');
  const backGcj: GeoPoint = bd09ToGcj02(bd.latitude, bd.longitude);
  assert.ok(distance(backGcj, wgs84ToGcj02(origin.latitude, origin.longitude)) < 2);

  const london: GeoPoint = geoPoint(51.5074, -0.1278);
  const untouched: GeoPoint = wgs84ToGcj02(london.latitude, london.longitude);
  assert.equal(untouched.latitude, london.latitude, '境外不做 GCJ 偏移');
});

// ============================================================
// 11. 三档放宽 / 距离硬帽 / 质量门槛（parity §2）
// ============================================================

test('选点：时长米数 240 / 480 / 960', (): void => {
  assert.equal(durationMeters(WalkDuration.M15), 240);
  assert.equal(durationMeters(WalkDuration.M30), 480);
  assert.equal(durationMeters(WalkDuration.M60), 960);
});

test('选点：三档最小/最大距离严格按 parity 公式', (): void => {
  const t0 = tierParams(0, WalkDuration.M30);
  assert.equal(t0.relax, 0);
  assert.equal(t0.minDistance, Math.max(168, 480 * 0.35), '档 1 最小 = max(168, 0.35×480)');
  assert.equal(t0.maxDistance, 480 * 1.7, '档 1 最大 = 1.7×480');
  assert.equal(t0.radiusScale, 1);

  const t1 = tierParams(1, WalkDuration.M30);
  assert.equal(t1.minDistance, Math.max(120, 480 * 0.25));
  assert.equal(t1.maxDistance, 480 * 2.2);
  assert.equal(t1.radiusScale, 1.8);

  const t2 = tierParams(2, WalkDuration.M30);
  assert.equal(t2.minDistance, Math.max(86, 480 * 0.18));
  assert.equal(t2.maxDistance, 480 * 2.7);
  assert.equal(t2.radiusScale, 3.2);
});

test('选点：距离硬帽 min(3500, 3.4×时长米) 任何档都不得突破', (): void => {
  // 硬帽是天花板：每档 maxDistance = min(硬帽, 倍数×时长米)，永远不超
  for (let relax = 0; relax <= 2; relax += 1) {
    const durations: WalkDuration[] = [WalkDuration.M15, WalkDuration.M30, WalkDuration.M60];
    for (let d = 0; d < durations.length; d += 1) {
      const meters: number = durationMeters(durations[d]);
      const hardMax: number = Math.min(HARD_MAX_METERS, meters * 3.4);
      const params = tierParams(relax, durations[d]);
      assert.ok(params.maxDistance <= hardMax + 0.001,
        'relax=' + String(relax) + ' 时长=' + String(meters) + ' 不得超过硬帽 ' + String(hardMax));
      assert.ok(params.maxDistance <= HARD_MAX_METERS, '永不超过 3500m');
      assert.ok(params.minDistance < params.maxDistance, '最小距离必须小于最大距离');
    }
  }
  // 15 分钟档的硬帽真正生效（2.7×240=648 < 3.4×240=816，所以档 2 由 2.7 决定）
  assert.equal(tierParams(2, WalkDuration.M15).maxDistance, 240 * 2.7);
  // 档位越宽 max 越大（单调）
  const a = tierParams(0, WalkDuration.M60).maxDistance;
  const b = tierParams(1, WalkDuration.M60).maxDistance;
  const c = tierParams(2, WalkDuration.M60).maxDistance;
  assert.ok(a < b && b < c);
});

test('选点：硬排除（公厕/加油站/停车场）与软降权（便利店/快递）', (): void => {
  assert.equal(scoreWalkworthy('人民公园').ok, true);
  assert.equal(scoreWalkworthy('人民公园').penalty, 1);
  assert.equal(scoreWalkworthy('公共厕所').ok, false);
  assert.equal(scoreWalkworthy('中石化加油站').ok, false);
  assert.equal(scoreWalkworthy('地下停车场入口').ok, false);
  assert.equal(scoreWalkworthy('A座').ok, true, '带中文的仍算地点');
  assert.equal(scoreWalkworthy('3-2-101').ok, false, '纯编号不算地点');
  assert.equal(scoreWalkworthy('菜鸟驿站').ok, true);
  assert.ok(scoreWalkworthy('菜鸟驿站').penalty < 0.3, '软降权不淘汰，但权重 ×0.22');
  assert.ok(POI_NEVER_WORDS.test('装修中'));
  assert.ok(POI_SOFT_BAD_WORDS.test('便利店'));
  assert.equal(isDullCandidate({
    id: 'x', name: '丰巢快递柜', latitude: 31.2, longitude: 121.4, category: 'convenience', source: 'osm'
  }), true);
});

test('选点：类别权重（公园 1.7 / 便利店 0，relax 拉平）', (): void => {
  const park: PoiCandidate = { id: 'p', name: '静安公园', latitude: 31.2, longitude: 121.4, category: 'park', source: 'osm' };
  const shop: PoiCandidate = { id: 'c', name: '全家便利店', latitude: 31.2, longitude: 121.4, category: 'convenience', source: 'osm' };
  assert.equal(categoryMeta('park').distinctive, 1.7);
  assert.equal(categoryMeta('convenience').distinctive, 0);
  const parkW = candidateWeight(park, Mood.Drift, 0);
  const shopW = candidateWeight(shop, Mood.Drift, 0);
  assert.ok(parkW > shopW * 3, '公园权重应远高于便利店');

  // relax=2 时非良好类别被拉平（0.85 而不是 0.35）
  const parkW2 = candidateWeight(park, Mood.Drift, 2);
  const shopW2 = candidateWeight(shop, Mood.Drift, 2);
  assert.ok(shopW2 / parkW2 > shopW / parkW, '放宽档应缩小类别差距');
});

test('选点：去重 30m（同名 / 近邻合并，保留有图的那条）', (): void => {
  const a: PoiCandidate = { id: '1', name: '星巴克', latitude: 31.2304, longitude: 121.4737, category: 'cafe', source: 'amap' };
  const b: PoiCandidate = { id: '2', name: '星巴克', latitude: 31.2304, longitude: 121.4737, category: 'cafe', source: 'osm', photoUrl: 'http://x/y.jpg' };
  const c: PoiCandidate = { id: '3', name: '静安公园', latitude: 31.2314, longitude: 121.4737, category: 'park', source: 'osm' };
  const out = dedupe([a, b, c], DEDUPE_METERS);
  assert.equal(out.length, 2, '同名合并');
  const merged = out.filter((item) => item.name === '星巴克')[0];
  assert.equal(merged.photoUrl, 'http://x/y.jpg', '应保留有图的那条');
  assert.equal(merged.source, 'osm', '质量更高的（有图）应留下');

  // 距离 < 30m 不同名也算重复
  const d: PoiCandidate = { id: '4', name: 'Manner', latitude: 31.2304, longitude: 121.4738, category: 'cafe', source: 'osm' };
  const e: PoiCandidate = { id: '5', name: 'Manner Coffee', latitude: 31.2304, longitude: 121.47385, category: 'cafe', source: 'osm' };
  assert.equal(dedupe([d, e], DEDUPE_METERS).length, 1, '30m 内合并');
});

test('选点：按距离排序 + 类别多样性（每类最多 5）', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const list: PoiCandidate[] = [];
  for (let i = 0; i < 10; i += 1) {
    list.push({
      id: 'cafe-' + String(i), name: '咖啡店 ' + String(i),
      latitude: 31.2304 + i * 0.0002, longitude: 121.4737, category: 'cafe', source: 'osm'
    });
  }
  list.push({ id: 'park-1', name: '公园', latitude: 31.2354, longitude: 121.4737, category: 'park', source: 'osm' });
  const sorted = sortByDistance(list, origin, 5000);
  assert.equal(sorted.length, 11);
  assert.ok((sorted[0].distance ?? 0) < (sorted[10].distance ?? 0), '应按距离升序');

  const trimmed = trimDiverse(sorted, 6);
  assert.equal(trimmed.length, 6);
  const cafeCount = trimmed.filter((item) => item.category === 'cafe').length;
  assert.ok(cafeCount <= PER_CATEGORY_LIMIT, '每类最多 5 个');
  assert.equal(trimmed.filter((item) => item.category === 'park').length, 1, '稍远的公园不应被挤掉');
});

test('选点：择优取前 40%（至少 3 个）做加权随机', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const list: PoiCandidate[] = [
    { id: 'a', name: '静安公园', latitude: 31.2354, longitude: 121.4737, category: 'park', source: 'osm', distance: 500 },
    { id: 'b', name: '小馄饨摊', latitude: 31.2355, longitude: 121.4737, category: 'plaza', source: 'amap', distance: 520 },
    { id: 'c', name: '社区图书馆', latitude: 31.2356, longitude: 121.4737, category: 'library', source: 'wiki', distance: 540 },
    { id: 'd', name: '菜鸟驿站', latitude: 31.2357, longitude: 121.4737, category: 'convenience', source: 'osm', distance: 560 }
  ];
  const picked = pickCandidate(list, {
    origin: origin, mood: Mood.Drift, relax: 0, minDistance: 168, maxDistance: 816, random: 0.01
  });
  assert.ok(picked !== undefined);
  if (picked !== undefined) {
    assert.notEqual(picked.candidate.id, 'd', '软黑名单点不该被优先抽中');
  }
  // 距离窗口外全部淘汰 → undefined（调用方继续下一档）
  assert.equal(pickCandidate(list, {
    origin: origin, mood: Mood.Drift, relax: 0, minDistance: 900, maxDistance: 1200, random: 0.5
  }), undefined);
});

test('选点：地标命中的候选权重更高（名胜/美食压过楼下小店）', (): void => {
  const shop: PoiCandidate = {
    id: 'shop', name: '某某便利店', latitude: 31.2354, longitude: 121.4737,
    category: 'convenience', source: 'osm', distance: 500
  };
  const landmark: PoiCandidate = {
    id: 'lmark', name: '静安公园', latitude: 31.2354, longitude: 121.4737,
    category: 'park', source: 'osm', distance: 520, landmark: true
  };
  const plainPark: PoiCandidate = {
    id: 'park', name: '静安公园', latitude: 31.2354, longitude: 121.4737,
    category: 'park', source: 'osm', distance: 520
  };
  const boosted: number = candidateWeight(landmark, Mood.Drift, 0);
  const plain: number = candidateWeight(plainPark, Mood.Drift, 0);
  assert.ok(boosted > plain, '地标命中应有额外加权');
  assert.ok(Math.abs(boosted / plain - LANDMARK_BOOST) < 0.001, '加权倍数 = LANDMARK_BOOST');
  assert.ok(boosted > candidateWeight(shop, Mood.Drift, 0) * 3, '地标远高于软黑名单店铺');
});

// ============================================================
// 12. 数据源解析（fixture，不依赖网络）
// ============================================================

function amapFixture(): Record<string, unknown> {
  return {
    status: '1',
    info: 'OK',
    pois: [
      {
        id: 'B0001', name: '静安公园', type: '风景名胜;公园;公园',
        location: '121.473700,31.230400', address: '南京西路 1649 号',
        cityname: '上海市', adname: '静安区',
        photos: [{ title: '公园', url: 'http://store.is.autonavi.com/x.jpg' }]
      },
      { id: 'B0002', name: '公共厕所', type: '公共设施;公共厕所', location: '121.474,31.231', address: '' },
      { id: 'B0003', name: '', type: '餐饮服务;咖啡厅', location: '121.474,31.231', address: '' }
    ]
  };
}

function baiduFixture(): Record<string, unknown> {
  // 百度返回的是 BD-09，所以 fixture 里的坐标必须先按 BD-09 生成，
  // 否则解析出来的 WGS 坐标会偏一公里（这正是坐标系转换要解决的问题）
  const bd = wgs84ToBd09(31.2304, 121.4737);
  const bd2 = wgs84ToBd09(31.231, 121.474);
  return {
    status: 0,
    message: 'ok',
    results: [
      {
        uid: 'uuid-1', name: 'Manner Coffee', address: '静安嘉里中心',
        location: { lat: bd.latitude, lng: bd.longitude },
        detail_info: { tag: '咖啡厅', image_url: 'https://img.baidu.com/x.jpg' }
      },
      {
        uid: 'uuid-2', name: '某某停车场', address: '',
        location: { lat: bd2.latitude, lng: bd2.longitude }, detail_info: { tag: '' }
      }
    ]
  };
}

test('数据源：高德解析（GCJ→WGS、类别取最后一段、照片、地址回退）', (): void => {
  const list = parseAmap(amapFixture());
  assert.equal(list.length, 2, '无名的 POI 应被丢弃');
  const park = list[0];
  assert.equal(park.name, '静安公园');
  assert.equal(park.category, 'park', 'type 取最后一段「公园」');
  assert.equal(park.source, 'amap');
  assert.equal(park.photoUrl, 'http://store.is.autonavi.com/x.jpg');
  assert.equal(park.photoCredit, '高德地图');
  assert.equal(park.address, '南京西路 1649 号');
  // 坐标已从 GCJ-02 转回 WGS-84（拍回去应该在 200 米左右，不会 0）
  const backToGcj = wgs84ToGcj02(park.latitude, park.longitude);
  assert.ok(distance(geoPoint(31.2304, 121.4737), backToGcj) < 5, 'GCJ 往返应回到原位');
  assert.ok(list[1].name === '公共厕所', '解析阶段不淘汰（由 scoreWalkworthy 负责）');

  // status != 1 直接空
  assert.equal(parseAmap({ status: '0', pois: [] }).length, 0);
});

test('数据源：百度解析（BD→WGS、detail_info.tag、image_url）', (): void => {
  const list = parseBaidu(baiduFixture());
  assert.equal(list.length, 2);
  const cafe = list[0];
  assert.equal(cafe.name, 'Manner Coffee');
  assert.equal(cafe.category, 'cafe');
  assert.equal(cafe.source, 'baidu');
  assert.equal(cafe.photoUrl, 'https://img.baidu.com/x.jpg');
  assert.equal(cafe.photoCredit, '百度地图');
  assert.equal(cafe.address, '静安嘉里中心');
  assert.ok(distance(geoPoint(31.2304, 121.4737), geoPoint(cafe.latitude, cafe.longitude)) < 5,
    'BD-09 往返应回到原位');
  assert.equal(parseBaidu({ status: 1, results: [] }).length, 0);
});

test('数据源：URL 构造带坐标系转换与分页上限', (): void => {
  const amapLink = amapUrl(31.2304, 121.4737, 1200, 25, 2, '公园', 'test-key-1234');
  assert.ok(amapLink.indexOf('key=test-key-1234') >= 0);
  assert.ok(amapLink.indexOf('offset=25') >= 0, '高德 offset 上限 25');
  assert.ok(amapLink.indexOf('page=2') >= 0);
  assert.ok(amapLink.indexOf('extensions=all') >= 0);
  assert.ok(amapLink.indexOf(encodeURIComponent('公园')) >= 0);
  // 高德 location 是 GCJ-02 的 lon,lat，不等于入参
  assert.ok(amapLink.indexOf('location=121.473700,31.230400') < 0, '必须转换过坐标');
  // offset 超上限被夹住
  assert.ok(amapUrl(31.2, 121.4, 500, 99, 1, '', 'k').indexOf('offset=25') >= 0);

  const baiduLink = baiduUrl(31.2304, 121.4737, 1200, 20, 'test-ak', '');
  assert.ok(baiduLink.indexOf('ak=test-ak') >= 0);
  assert.ok(baiduLink.indexOf('scope=2') >= 0);
  assert.ok(baiduLink.indexOf('page_size=20') >= 0);
  assert.ok(baiduLink.indexOf('query=' + encodeURIComponent('生活服务')) >= 0);
  assert.ok(baiduUrl(31.2, 121.4, 500, 99, 'k', '').indexOf('page_size=20') >= 0);
});

test('数据源：OSM / 维基解析与过滤', (): void => {
  const overpass = parseOverpass({
    elements: [
      { type: 'node', id: 1, lat: 31.23, lon: 121.47, tags: { name: '静安公园', leisure: 'park' } },
      { type: 'node', id: 2, lat: 31.23, lon: 121.47, tags: { name: '无名店', amenity: 'toilets' } },
      { type: 'node', id: 3, lat: 31.23, lon: 121.47, tags: { amenity: 'cafe' } }
    ]
  });
  assert.equal(overpass.length, 1, '只收白名单标签 + 有名 + 有坐标');
  assert.equal(overpass[0].category, 'park');
  assert.equal(overpass[0].source, 'osm');

  const wiki = parseWiki({
    query: {
      pages: {
        '1': {
          pageid: 1, title: '静安寺', extract: '上海著名寺庙',
          coordinates: [{ lat: 31.2235, lon: 121.4454 }],
          thumbnail: { source: 'https://upload.wikimedia.org/x.jpg' }
        },
        '2': {
          pageid: 2, title: '静安区',
          coordinates: [{ lat: 31.22, lon: 121.44 }],
          thumbnail: { source: 'https://upload.wikimedia.org/y.jpg' }
        },
        '3': {
          pageid: 3, title: '静安寺站',
          coordinates: [{ lat: 31.22, lon: 121.44 }],
          thumbnail: { source: 'https://upload.wikimedia.org/z.jpg' }
        },
        '4': {
          pageid: 4, title: '某某大世界 (上海市)',
          coordinates: [{ lat: 31.23, lon: 121.47 }],
          thumbnail: { source: 'https://upload.wikimedia.org/w.jpg' }
        }
      }
    }
  });
  assert.equal(wiki.length, 2, '行政区 / 地铁站应被过滤');
  const temple = wiki[0];
  assert.equal(temple.name, '静安寺');
  assert.equal(temple.source, 'wiki');
  assert.equal(temple.category, 'temple');
  assert.equal(wiki[1].name, '某某大世界', '括号消歧义后缀应去掉');
});

test('数据源：类别映射（17 类，名称优先于原始类别）', (): void => {
  assert.equal(mapCategory('', '静安公园'), 'park');
  assert.equal(mapCategory('餐饮服务;咖啡厅', ''), 'cafe');
  assert.equal(mapCategory('', '某某图书馆'), 'library');
  assert.equal(mapCategory('', '完全没线索的名字'), 'plaza');
  // 名称优先：原始类别说「中餐厅」，但名称里有「寺」→ 按名称判 temple
  assert.equal(mapCategory('餐饮服务;中餐厅', '静安寺'), 'temple');
  assert.equal(mapCategory('风景名胜;公园', '人民广场'), 'plaza', '人民广场是广场，不是公园');
  assert.equal(mapCategory('', '广场公园'), 'park', '「广场公园」应判 park（park 规则在前）');
  assert.equal(providerLabel('amap'), '高德地图');
  assert.equal(providerLabel('unknown'), 'unknown');
});

test('数据源：去重时不同名 POI 不能互相借类别（实测踩过的坑）', (): void => {
  // 保留的那条是「无类别（落 plaza）」的餐厅，隔壁 30m 是寺庙：
  // 合并时**不能**把寺庙的类别借给它，否则会出现「鲜得来 → 寺庙」（实测踩过）
  const restaurant: PoiCandidate = {
    id: 'a', name: '鲜得来(云南路店)', latitude: 31.2304, longitude: 121.4737,
    category: 'plaza', source: 'amap', address: '云南路', photoUrl: 'https://img.amap.com/x.jpg'
  };
  const temple: PoiCandidate = {
    id: 'b', name: '云南路道观', latitude: 31.2304, longitude: 121.4738,
    category: 'temple', source: 'osm'
  };
  const merged = dedupe([restaurant, temple], 30);
  assert.equal(merged.length, 1, '30m 内应合并');
  assert.equal(merged[0].name, '鲜得来(云南路店)', '质量更高的（有图）应留下');
  assert.equal(merged[0].category, 'plaza', '不同名 → 不借类别，保持自己的 plaza');

  // 同名（同一家店的两个来源）→ 可以互补类别
  const noCategory: PoiCandidate = {
    id: 'c', name: '静安寺', latitude: 31.2235, longitude: 121.4454, category: 'plaza', source: 'amap'
  };
  const withCategory: PoiCandidate = {
    id: 'd', name: '静安寺', latitude: 31.2235, longitude: 121.4454, category: 'temple', source: 'wiki'
  };
  const sameName = dedupe([noCategory, withCategory], 30);
  assert.equal(sameName.length, 1);
  assert.equal(sameName[0].category, 'temple', '同名互补：拿到更具体的类别');
});

test('数据源：地标关键字必须拆成单个词（整串会让高德返回 count=0）', (): void => {
  assert.ok(LANDMARK_KEYWORDS.indexOf('|') >= 0, '规格原文用 | 分隔');
  const words = landmarkKeywordList();
  assert.equal(words.length, 21);
  assert.equal(words[0], '风景名胜', '名胜优先（大众关注度最高）');
  assert.ok(words.indexOf('美食街') >= 0, '美食是盲盒的主要目标类型之一');
  assert.ok(words.indexOf('老字号') >= 0, '经典老店');
  assert.ok(words.indexOf('美术馆') >= 0, '文化艺术');
  for (let i = 0; i < words.length; i += 1) {
    assert.ok(words[i].indexOf('|') < 0, '拆出来的词不能再带分隔符');
  }
  assert.ok(LANDMARK_KEYWORD_LIMIT >= 1 && LANDMARK_KEYWORD_LIMIT <= 5, 'QPS 有限，只查少数几个');
});

// ============================================================
// 13. 数据源编排（FakeHttp）
// ============================================================

class FakeHttp implements HttpClient {
  private handler: (request: HttpRequest) => HttpResponse;
  requests: HttpRequest[] = [];

  constructor(handler: (request: HttpRequest) => HttpResponse) {
    this.handler = handler;
  }

  async request(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    return this.handler(request);
  }
}

function jsonResponse(payload: unknown): HttpResponse {
  const response: HttpResponse = { status: 200, body: JSON.stringify(payload) };
  return response;
}

test('编排：无 Key 时只跑 OSM + 维基，高德/百度标记未配置', async (): Promise<void> => {
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [{ type: 'node', id: 9, lat: 31.2354, lon: 121.4737, tags: { name: '静安公园', leisure: 'park' } }]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const keys: MapKeys = emptyKeys();
  const result = await nearby(client, keys, {
    latitude: 31.2304, longitude: 121.4737, radiusMeters: 1200, limit: 30
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].name, '静安公园');
  const amapReport = result.reports.filter((item) => item.id === 'amap')[0];
  assert.ok(amapReport !== undefined);
  assert.equal(amapReport.ok, false);
  assert.equal(amapReport.error, '未配置 Key');
  assert.equal(result.reports.length, 4, '四个源都要有报告（失败面板逐条展示）');
  const osmReport = result.reports.filter((item) => item.id === 'osm')[0];
  assert.equal(osmReport.ok, true);
  const baiduReport = result.reports.filter((item) => item.id === 'baidu')[0];
  assert.equal(baiduReport.error, '未配置 Key');
});

test('编排：单源失败不影响其他源（手写 allSettled）', async (): Promise<void> => {
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('restapi.amap.com') >= 0) {
      return { status: 500, body: 'boom' };
    }
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [{ type: 'node', id: 1, lat: 31.2354, lon: 121.4737, tags: { name: '静安公园', leisure: 'park' } }]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const keys: MapKeys = emptyKeys();
  keys.amap = 'test-key-1234';
  const result = await nearby(client, keys, {
    latitude: 31.2304, longitude: 121.4737, radiusMeters: 1200, limit: 30
  });
  assert.equal(result.candidates.length, 1, 'OSM 仍然给出结果');
  const amapReport = result.reports.filter((item) => item.id === 'amap')[0];
  assert.equal(amapReport.ok, false);
  assert.ok(amapReport.error.length > 0, '失败原因要记下来给面板用');
});

test('编排：多源去重 + 按距离排序 + 类别多样性', async (): Promise<void> => {
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('restapi.amap.com') >= 0) {
      return jsonResponse({
        status: '1',
        pois: [
          { id: 'a1', name: '静安公园', type: '风景名胜;公园', location: '121.4737,31.2354', address: '南京西路' },
          { id: 'a2', name: '便利店', type: '购物;便利店', location: '121.4737,31.2305', address: '' }
        ]
      });
    }
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [
          // 与高德同一个公园（30m 内）→ 应合并
          { type: 'node', id: 1, lat: 31.2354, lon: 121.4737, tags: { name: '静安公园', leisure: 'park' } },
          { type: 'node', id: 2, lat: 31.2344, lon: 121.4737, tags: { name: '静安寺', amenity: 'place_of_worship' } }
        ]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const keys: MapKeys = emptyKeys();
  keys.amap = 'test-key-1234';
  const result = await nearby(client, keys, {
    latitude: 31.2304, longitude: 121.4737, radiusMeters: 1200, limit: 30
  });
  const names = result.candidates.map((item) => item.name);
  assert.equal(names.filter((name) => name === '静安公园').length, 1, '跨源同名应合并');
  const distances = result.candidates.map((item) => item.distance ?? 0);
  for (let i = 1; i < distances.length; i += 1) {
    assert.ok(distances[i - 1] <= distances[i], '结果必须按距离升序');
  }
});

// ============================================================
// 14. 三档搜索编排（core/search.ts）：绝不虚构兜底
// ============================================================

test('搜索：找到真实地点 → 返回 place，source 真实', async (): Promise<void> => {
  clearPoolCache();
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [
          { type: 'node', id: 1, lat: 31.2344, lon: 121.4737, tags: { name: '静安公园', leisure: 'park' } },
          { type: 'node', id: 2, lat: 31.2334, lon: 121.4737, tags: { name: '社区图书馆', amenity: 'library' } }
        ]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const outcome = await findRealPlace(
    client, emptyKeys(), [], origin, Mood.Drift, WalkDuration.M30, 0.3, 40
  );
  assert.ok(outcome.place !== undefined, '应该找到真实地点');
  if (outcome.place === undefined) return;
  assert.ok(isRealSource(outcome.place.source), '来源必须是真实的');
  assert.ok(outcome.place.coordinate !== undefined, '必须有真实坐标');
  assert.equal(outcome.failReason, '');
});

test('搜索：全源无结果 → 明确失败，绝不用内置虚构地点', async (): Promise<void> => {
  clearPoolCache();
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) return jsonResponse({ elements: [] });
    return jsonResponse({ query: { pages: {} } });
  });
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const outcome = await findRealPlace(
    client, emptyKeys(), [], origin, Mood.Drift, WalkDuration.M30, 0.3, 40
  );
  assert.equal(outcome.place, undefined, '找不到就必须失败');
  assert.ok(outcome.failReason === 'no-real-place' || outcome.failReason === 'network');
  const reportLines = outcome.reports.length;
  assert.ok(reportLines >= 1, '失败面板要能逐条列出每个源的原因');
});

test('搜索：三档放宽 —— 档 1 太远的点，档 2 能接受', async (): Promise<void> => {
  clearPoolCache();
  // 只在约 900 米处有一个图书馆：档 1 上限 816m 拒绝，档 2 上限 1056m 接受
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [{ type: 'node', id: 1, lat: 31.23851, lon: 121.4737, tags: { name: '社区图书馆', amenity: 'library' } }]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const outcome = await findRealPlace(
    client, emptyKeys(), [], origin, Mood.Drift, WalkDuration.M30, 0.3, 40
  );
  assert.ok(outcome.place !== undefined, '放宽档应该接受 900m 的点');
  assert.ok(outcome.tier >= 1, '第 1 档上限不够，至少要到第 2 档');
});

test('搜索：300 米以内的点一律不出（哪怕三档都放宽）', async (): Promise<void> => {
  clearPoolCache();
  // 130 米处的图书馆：所有档位都被 MIN_PLACE_DISTANCE_METERS 挡住
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [{ type: 'node', id: 1, lat: 31.23157, lon: 121.4737, tags: { name: '社区图书馆', amenity: 'library' } }]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const outcome = await findRealPlace(
    client, emptyKeys(), [], origin, Mood.Drift, WalkDuration.M30, 0.3, 40
  );
  assert.equal(outcome.place, undefined, '130m 太近，宁可失败也不给');
});

test('搜索：只有软黑名单地点时，最后仍用它（不编造，不失败）', async (): Promise<void> => {
  clearPoolCache();
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) {
      return jsonResponse({
        elements: [{ type: 'node', id: 1, lat: 31.2344, lon: 121.4737, tags: { name: '菜鸟驿站', amenity: 'cafe' } }]
      });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const outcome = await findRealPlace(
    client, emptyKeys(), [], origin, Mood.Drift, WalkDuration.M30, 0.3, 40
  );
  assert.ok(outcome.place !== undefined, '真实但普通的地点最终仍可用');
  if (outcome.place !== undefined) {
    assert.equal(outcome.place.name, '菜鸟驿站');
    assert.equal(outcome.place.source, 'osm');
  }
});

test('搜索：策展数据优先于多数据源', async (): Promise<void> => {
  clearPoolCache();
  const client = new FakeHttp((): HttpResponse => jsonResponse({ elements: [] }));
  const curated = [{
    id: 'c1', name: '编辑精选的咖啡馆', lat: 31.2344, lon: 121.4737, category: 'cafe',
    why: '编辑写的理由', task: '编辑写的小任务', hints: ['一', '二', '三']
  }];
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const outcome = await findRealPlace(
    client, emptyKeys(), curated, origin, Mood.Drift, WalkDuration.M30, 0.3, 40
  );
  assert.ok(outcome.place !== undefined);
  if (outcome.place !== undefined) {
    assert.equal(outcome.source, 'curated');
    assert.equal(outcome.place.name, '编辑精选的咖啡馆');
    assert.equal(outcome.place.why, '编辑写的理由', '后台策展文案应覆盖模板');
    assert.equal(outcome.place.source, 'curated');
  }
  assert.equal(curatedToCandidate(curated[0]).id, 'curated-c1');
  assert.ok(pickCurated(curated, origin, Mood.Drift, 0, 100, 900, 0.3) !== undefined);
  assert.equal(pickCurated([], origin, Mood.Drift, 0, 100, 900, 0.3), undefined);
});

// ============================================================
// 15. 地图 Key 下发（后台统一下发，不写死）
// ============================================================

test('MapKeys：解析 {keys:{amap,baidu}} 与扁平结构', (): void => {
  const nested = parseMapKeys({ keys: { amap: ' testkey1234 ', baidu: '' }, version: '1' });
  assert.equal(nested.amap, 'testkey1234');
  assert.equal(nested.baidu, '');
  const flat = parseMapKeys({ amap: 'a', baidu: 'b' });
  assert.equal(flat.amap, 'a');
  assert.equal(flat.baidu, 'b');
  assert.equal(parseMapKeys({}).amap, '');
  assert.equal(maskKey('testkey1234abcd'), 'test…abcd');
  assert.equal(maskKey(''), '');
});

test('MapKeys：缓存 12 小时内有效，过期失效', (): void => {
  const kv: MemoryKV = new MemoryKV();
  const now: number = 1700000000000;
  writeCachedKeys(kv, { amap: 'k1', baidu: '' }, 'pages', now);
  const hit = readCachedKeys(kv, now + 3600 * 1000);
  assert.ok(hit !== undefined);
  if (hit !== undefined) {
    assert.equal(hit.keys.amap, 'k1');
    assert.equal(hit.source, 'cache:pages');
  }
  assert.equal(readCachedKeys(kv, now + MAPKEYS_CACHE_TTL_MS + 1), undefined, '超过 12h 应失效');
  assert.equal(kv.has(MAPKEYS_CACHE_KEY), true);
});

test('MapKeys：按 包内 → 公网 → 后台 → 免费源 的顺序降级', async (): Promise<void> => {
  // ① 包内文件有 Key → 直接用它，不发请求
  const client = new FakeHttp((): HttpResponse => jsonResponse({}));
  const kv: MemoryKV = new MemoryKV();
  const now: number = 1700000000000;
  const bundled = await loadMapKeys(
    client, kv,
    (): string | undefined => '{"keys":{"amap":"bundled-key","baidu":""}}',
    ADMIN_BASE_DEFAULT, now
  );
  assert.equal(bundled.source, 'bundled');
  assert.equal(bundled.keys.amap, 'bundled-key');
  assert.equal(client.requests.length, 0, '包内有 Key 就不该发请求');

  // ② 包内没有 → 公网 Pages 成功
  const kv2: MemoryKV = new MemoryKV();
  const client2 = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('xiaoqiangch.github.io') >= 0) {
      return jsonResponse({ keys: { amap: 'pages-key', baidu: '' } });
    }
    return { status: 404, body: '{}' };
  });
  const pages = await loadMapKeys(client2, kv2, (): string | undefined => undefined, ADMIN_BASE_DEFAULT, now);
  assert.equal(pages.source, 'pages');
  assert.equal(pages.keys.amap, 'pages-key');

  // ③ 公网失败 → 后台端点
  const kv3: MemoryKV = new MemoryKV();
  const client3 = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('/api/public/mapkeys') >= 0) {
      return jsonResponse({ ok: true, keys: { amap: 'admin-key', baidu: '' } });
    }
    return { status: 500, body: '{}' };
  });
  const admin = await loadMapKeys(client3, kv3, (): string | undefined => undefined, 'http://192.168.1.5:8802', now);
  assert.equal(admin.source, 'admin');
  assert.equal(admin.keys.amap, 'admin-key');
  assert.equal(admin.adminBase, 'http://192.168.1.5:8802');

  // ④ 全失败 → 空 Key（只跑 OSM + 维基）
  const kv4: MemoryKV = new MemoryKV();
  const client4 = new FakeHttp((): HttpResponse => ({ status: 500, body: '{}' }));
  const none = await loadMapKeys(client4, kv4, (): string | undefined => undefined, ADMIN_BASE_DEFAULT, now);
  assert.equal(none.source, 'none');
  assert.equal(none.keys.amap, '');
  assert.equal(none.keys.baidu, '');
});

test('MapKeys：环境返回的 Key 不写死、不进代码（fetchAdminKeys 走注入的 client）', async (): Promise<void> => {
  const client = new FakeHttp((): HttpResponse => jsonResponse({ ok: true, keys: { amap: 'from-server', baidu: '' } }));
  const keys = await fetchAdminKeys(client, 'http://127.0.0.1:8802/', 1000);
  assert.equal(keys.amap, 'from-server');
  assert.ok(client.requests[0].url === 'http://127.0.0.1:8802/api/public/mapkeys');
});

// ============================================================
// 16. 账号（Cookie 手动管理）
// ============================================================

test('账号：从 set-cookie 抠出 wa_uid（大小写/多 Cookie 容错）', (): void => {
  assert.equal(
    extractCookie({ 'set-cookie': 'wa_uid=abc123; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000' }),
    'wa_uid=abc123'
  );
  assert.equal(extractCookie({ 'Set-Cookie': 'foo=1; Path=/, wa_uid=xyz; HttpOnly' }), 'wa_uid=xyz');
  assert.equal(extractCookie({ 'set-cookie': 'other=1' }), '');
  assert.equal(extractCookie(undefined), '');
});

test('账号：注册成功写 Cookie 与用户名；失败给人类可读原因', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  const client = new FakeHttp((): HttpResponse => ({
    status: 200,
    body: JSON.stringify({ ok: true, user: { id: 'u1', username: '阿澈', createdAt: 1 } }),
    headers: { 'set-cookie': 'wa_uid=tok1; HttpOnly; Path=/' }
  }));
  const result = await register(client, kv, ACCOUNT_BASE_DEFAULT, '阿澈澈', 'secret123');
  assert.equal(result.ok, true);
  if (result.value !== undefined) assert.equal(result.value.username, '阿澈');
  const config = readAccountConfig(kv);
  assert.equal(config.user !== undefined, true);
  assert.equal(config.cookie, 'wa_uid=tok1');
  assert.equal(config.baseUrl, 'https://xqlounge.top');

  const bad = new FakeHttp((): HttpResponse => ({
    status: 401,
    body: JSON.stringify({ error: '用户名或密码不对', code: 'BAD_CREDENTIALS' })
  }));
  const failed = await login(bad, new MemoryKV(), 'http://127.0.0.1:8803', '阿澈澈', 'wrong1');
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'BAD_CREDENTIALS');
  assert.equal(failed.error, '用户名或密码不对');
});

test('账号：本地前置校验（用户名 3–24 / 密码 ≥6），不发请求', async (): Promise<void> => {
  const client = new FakeHttp((): HttpResponse => jsonResponse({ ok: true }));
  const shortName = await login(client, new MemoryKV(), ACCOUNT_BASE_DEFAULT, 'ab', 'secret123');
  assert.equal(shortName.ok, false);
  assert.equal(shortName.code, 'BAD_REQUEST');
  const shortPass = await login(client, new MemoryKV(), ACCOUNT_BASE_DEFAULT, '阿澈澈', '123');
  assert.equal(shortPass.ok, false);
  assert.equal(client.requests.length, 0, '本地校验失败不该发请求');
});

test('账号：同步带 Cookie、超 240KB 拒绝；退出清本地', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  const config: AccountConfig = {
    baseUrl: 'http://127.0.0.1:8803',
    user: { id: 'u1', username: '阿澈', createdAt: 1 },
    cookie: 'wa_uid=tok1'
  };
  writeAccountConfig(kv, config);

  const client = new FakeHttp((): HttpResponse => jsonResponse({ ok: true, savedAt: 123, bytes: 10 }));
  const pushed = await pushProfile(client, config, { app: 'walkaholic', profile: { xp: 1 } });
  assert.equal(pushed.ok, true);
  assert.equal(client.requests[0].headers !== undefined, true);
  if (client.requests[0].headers !== undefined) {
    assert.equal(client.requests[0].headers['Cookie'], 'wa_uid=tok1');
  }

  const huge: Record<string, unknown> = { blob: 'x'.repeat(250 * 1024) };
  const rejected = await pushProfile(client, config, huge);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'BAD_REQUEST');

  const loggedOut = await logout(client, kv, config);
  assert.equal(loggedOut.ok, true);
  assert.equal(readAccountConfig(kv).user, undefined, '退出后本地应清掉用户');
});

test('账号：/me 返回 401 时自动清掉过期会话', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  const config: AccountConfig = {
    baseUrl: 'http://127.0.0.1:8803',
    user: { id: 'u1', username: '阿澈', createdAt: 1 },
    cookie: 'wa_uid=expired'
  };
  writeAccountConfig(kv, config);
  const client = new FakeHttp((): HttpResponse => ({
    status: 401,
    body: JSON.stringify({ error: '未登录', code: 'UNAUTHENTICATED' })
  }));
  const result = await me(client, kv, config);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'UNAUTHENTICATED');
  assert.equal(readAccountConfig(kv).user, undefined);
  assert.equal(readAccountConfig(kv).cookie, undefined);
});

test('账号：/me 恢复整包数据（profile + surprises）', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  const config: AccountConfig = {
    baseUrl: 'http://127.0.0.1:8803',
    user: { id: 'u1', username: '阿澈', createdAt: 1 },
    cookie: 'wa_uid=tok1'
  };
  const client = new FakeHttp((): HttpResponse => jsonResponse({
    user: { id: 'u1', username: '阿澈', createdAt: 1 },
    profile: { app: 'walkaholic', savedAt: 99, profile: { xp: 4240 }, surprises: [{ id: 's1' }] }
  }));
  const result = await me(client, kv, config);
  assert.equal(result.ok, true);
  if (result.value !== undefined) {
    assert.equal(result.value.savedAt, 99);
    assert.ok(result.value.profile !== undefined);
    assert.equal(result.value.surprises !== undefined ? result.value.surprises.length : 0, 1);
  }
});

test('账号：错误码文案 + 地址规范化', (): void => {
  assert.equal(accountErrorText('USERNAME_TAKEN', 'x'), '这个用户名已被注册');
  assert.equal(accountErrorText('TOO_MANY_ATTEMPTS', 'x'), '尝试次数太多，10 分钟后再试');
  assert.equal(accountErrorText('UNKNOWN', '兜底'), '兜底');
  assert.equal(normalizeBaseUrl('  http://127.0.0.1:8803/  '), 'http://127.0.0.1:8803');
  assert.equal(normalizeBaseUrl(''), ACCOUNT_BASE_DEFAULT);
  assert.equal(ACCOUNT_BASE_DEFAULT, 'https://xqlounge.top');
});

// ============================================================
// 17. 迷雾路径几何（parity §3）
// ============================================================

/** 正北方向 300 米、10 个点的竖直路线（便于手算） */
function straightRoute(): RouteLine {
  const points: number[][] = [];
  const originLat: number = 31.2304;
  for (let i = 0; i <= 10; i += 1) {
    points.push([121.4737, originLat + i * 0.00027]);
  }
  const line: RouteLine = { points: points, distanceMeters: 300 };
  return line;
}

test('迷雾：累计距离表与沿线取点', (): void => {
  const line = straightRoute();
  const cumulative = buildCumulative(line);
  assert.ok(cumulative !== undefined);
  if (cumulative === undefined) return;
  assert.ok(Math.abs(cumulative.total - 300) < 6, '总长应约 300 米');
  const head = pointAlongPath(cumulative, 0);
  assert.ok(Math.abs(head.latitude - 31.2304) < 0.00001, '起点应等于第一个点');
  const mid = pointAlongPath(cumulative, cumulative.total / 2);
  assert.ok(Math.abs(mid.latitude - (31.2304 + 0.00135)) < 0.0002, '中点应在中间');
  const tail = pointAlongPath(cumulative, 99999);
  assert.ok(Math.abs(tail.latitude - (31.2304 + 0.0027)) < 0.00001, '越界夹到终点');
});

test('迷雾：窗口参数 min(260, 剩余-10) / min(140, 已走-5) / 不再按距离隐藏', (): void => {
  const w = fogWindow(100, 300);
  assert.equal(w.remaining, 200);
  assert.equal(w.ahead, Math.min(FOG_AHEAD_MAX, 200 - FOG_AHEAD_MARGIN));
  assert.equal(w.behind, Math.min(FOG_BEHIND_MAX, 100 - 5));
  assert.equal(w.startS, 100 - w.behind);
  assert.equal(w.endS, 100 + w.ahead);
  assert.equal(w.fade, FOG_FADE_METERS);
  assert.equal(w.hidden, false);

  // 前方封顶 260（剩余很大时）/ 后方封顶 140（已走很远时）
  const far = fogWindow(500, 1000);
  assert.equal(far.ahead, FOG_AHEAD_MAX, '前方上限 260');
  assert.equal(far.behind, FOG_BEHIND_MAX, '后方上限 140');

  // 刚出发：后方为 0
  const start = fogWindow(0, 300);
  assert.equal(start.behind, 0, '刚出发后方不显示');

  // 整段隐藏已关闭（用户反馈：快到目的地藏掉路线就找不到地方）
  assert.equal(FOG_HIDE_REMAINING_METERS, 0, '整段隐藏必须关闭');
  const near = fogWindow(290, 300);
  assert.equal(near.remaining, 10);
  assert.equal(near.hidden, false, '剩余 10m 也不能隐藏路线');
  assert.equal(fogWindow(241, 300).hidden, false, '剩余 59 不隐藏');
  assert.equal(fogWindow(299, 300).hidden, false, '剩余 1 也不隐藏');
});

test('迷雾：沿线投影（walked / offRoute / bearing / lateral）', (): void => {
  const line = straightRoute();
  const cumulative = buildCumulative(line)!;
  const at100 = pointAlongPath(cumulative, 100);
  // 在路径上 → 偏离 0
  const onPath = routeProgressOf(line, at100);
  assert.ok(onPath !== undefined);
  if (onPath !== undefined) {
    assert.ok(Math.abs(onPath.walked - 100) < 8, '沿路径里程应约 100，实测 ' + onPath.walked.toFixed(1));
    assert.ok(onPath.offRoute < 1, '在路径上偏离应接近 0');
    assert.ok(Math.abs(onPath.bearing) < 1, '正北路线朝向应约 0°');
  }
  // 往东偏 30 米 → offRoute ≈ 30，lateral 为正（右手边）
  const shifted: GeoPoint = geoPoint(at100.latitude, at100.longitude + 0.00032);
  const offPath = routeProgressOf(line, shifted);
  assert.ok(offPath !== undefined);
  if (offPath !== undefined) {
    assert.ok(Math.abs(offPath.offRoute - 30) < 6, '偏离应约 30 米，实测 ' + offPath.offRoute.toFixed(1));
    assert.ok(offPath.lateral > 20, '向东偏 → 横向为正');
  }
});

test('迷雾：几何数据（已走/前方颜色、箭头间距、两端渐隐、指北针）', (): void => {
  const line = straightRoute();
  const cumulative = buildCumulative(line)!;
  const here = pointAlongPath(cumulative, 100);
  const layout = defaultLayout(320, 196);
  const geometry = fogGeometry(line, here, layout);

  assert.equal(geometry.hidden, false);
  assert.ok(geometry.segments.length > 10, '应该画出一批线段');
  assert.equal(geometry.caption, '迷雾模式 · 只看见前后一段');

  const behind = geometry.segments.filter((segment) => segment.behind);
  const ahead = geometry.segments.filter((segment) => !segment.behind);
  assert.ok(behind.length > 0, '应该有已走部分');
  assert.ok(ahead.length > 0, '应该有前方部分');
  for (let i = 0; i < behind.length; i += 1) {
    assert.equal(behind[i].color, '#99A0A6');
    assert.equal(behind[i].width, 7);
    assert.ok(behind[i].opacity <= 0.55 + 0.001, '已走部分不透明度 ≤ 0.55');
  }
  for (let i = 0; i < ahead.length; i += 1) {
    assert.equal(ahead[i].color, '#0A59F7');
    assert.equal(ahead[i].width, 9);
  }
  // 两端渐隐：窗口最边上一条应明显更透明
  const first = geometry.segments[0];
  assert.ok(first.opacity < 0.5, '窗口起点应渐隐');

  // 箭头：至少 1 个，间距 55 米（正北直线上 y 间隔 = 55 * scaleY）
  assert.ok(geometry.chevrons.length >= 1);
  assert.ok(geometry.chevrons.length <= Math.floor(geometry.remaining / CHEVRON_SPACING_METERS) + 1);
  // 指北针：正北路线 → 旋转 0
  assert.ok(Math.abs(geometry.compassRotation) < 1);
  // 「你」钉在 72% 的锚点上（不是正中、也不是贴底）
  assert.equal(geometry.userX, layout.centerX);
  assert.equal(geometry.userY, layout.centerY);
  assert.equal(layout.centerY, 196 * 0.72, '默认布局把「你」放在偏下 72%');
  assert.equal(layout.aheadPixels, 196 * 0.68, '前方留 68% 屏高');
  assert.equal(layout.behindPixels, 196 * 0.28, '后方留 28% 屏高');
});

test('迷雾：「你」始终钉在固定位置，左右偏移时是地图在动', (): void => {
  const line = straightRoute();
  const cumulative = buildCumulative(line)!;
  const at100 = pointAlongPath(cumulative, 100);
  const layout = defaultLayout(320, 196);

  // 严格在路线上
  const onPath = fogGeometry(line, at100, layout);
  assert.equal(onPath.userX, layout.centerX);
  assert.equal(onPath.userY, layout.centerY);

  // 向东偏 30 米：人仍钉在锚点上，是路径整体西移
  const shifted: GeoPoint = geoPoint(at100.latitude, at100.longitude + 0.00032);
  const offPath = fogGeometry(line, shifted, layout);
  assert.equal(offPath.userX, layout.centerX, '偏移时「你」也必须钉在锚点');
  assert.equal(offPath.userY, layout.centerY);
  // 路径相对画布中心应整体左移（东偏 → 路面在人左边）
  let minX: number = Infinity;
  for (let i = 0; i < offPath.segments.length; i += 1) {
    if (offPath.segments[i].x1 < minX) minX = offPath.segments[i].x1;
  }
  assert.ok(minX < layout.centerX - 10, '路径应整体偏到左侧，实测最左 ' + minX.toFixed(1));
});

test('迷雾：剩余 20m 时仍然画路线（不再整段隐藏）', (): void => {
  const line = straightRoute();
  const cumulative = buildCumulative(line)!;
  const here = pointAlongPath(cumulative, cumulative.total - 20);
  const geometry = fogGeometry(line, here, defaultLayout(320, 196));
  assert.equal(geometry.hidden, false, '不该隐藏：藏了人在附近也找不到');
  assert.ok(geometry.segments.length > 0, '剩余 20m 必须还画得出路径');
});

test('迷雾：路线一直画到离终点 10m 处（不再是 25m）', (): void => {
  assert.equal(FOG_AHEAD_MARGIN, 10, '前端留白应与实现一致');
  const line = straightRoute();
  const cumulative = buildCumulative(line)!;
  // 剩余 30m：可见前方应是 30-10=20m，而不是 30-25=5m
  const here = pointAlongPath(cumulative, cumulative.total - 30);
  const geometry = fogGeometry(line, here, defaultLayout(320, 196));
  assert.ok(geometry.aheadMeters >= 18 && geometry.aheadMeters <= 22,
    '剩余 30m 时前方可见约 20m，实测 ' + geometry.aheadMeters.toFixed(1));
});

test('迷雾：偏离 > 18m 才提示，且带滞回', (): void => {
  assert.equal(shouldShowOffRoute(10, false), false);
  assert.equal(shouldShowOffRoute(20, false), true);
  assert.equal(shouldShowOffRoute(20, true), true);
  assert.equal(shouldShowOffRoute(15, true), true, '滞回：已显示时 15m 仍显示');
  assert.equal(shouldShowOffRoute(13, true), false, '滞回：13m 才收起');
  assert.equal(shouldShowOffRoute(24, false, 20), false, '精度 20m 时不因常见漂移误报');
  assert.equal(shouldShowOffRoute(31, false, 20), true, '明显偏离仍提示');
  assert.equal(shouldShowOffRoute(27, true, 20), true, '精度门槛也应保留滞回');
  assert.equal(shouldShowOffRoute(25, true, 20), false, '回到精度门槛内后收起');
  const line: RouteLine = straightRoute();
  const onRoute: GeoPoint = pointAlongPath(buildCumulative(line)!, 100);
  const noisyFix: GeoPoint = offset(onRoute, 24, 90);
  const noisyGeometry = fogGeometry(line, noisyFix, defaultLayout(320, 196), undefined, undefined, 20);
  assert.equal(noisyGeometry.deviateTo, undefined, '定位误差范围内不画红色虚线');
  assert.equal(estimatedMinutes(150), 2);
  assert.equal(estimatedMinutes(10), 1, '至少 1 分钟');
});

test('迷雾：指北针旋转 = -bearing（东向路线 → -90°）', (): void => {
  // 正东 200 米
  const points: number[][] = [];
  for (let i = 0; i <= 5; i += 1) {
    points.push([121.4737 + i * 0.00038, 31.2304]);
  }
  const line: RouteLine = { points: points, distanceMeters: 200 };
  assert.ok(Math.abs(segmentBearing(31.2304, 121.4737, 31.2304, 121.4756) - 90) < 1, '正东应 90°');
  const geometry = fogGeometry(line, geoPoint(31.2304, 121.4737), defaultLayout(320, 196));
  assert.ok(Math.abs(geometry.compassRotation + 90) < 1,
    '指北针应转 -bearing（东向 = -90°），实测 ' + geometry.compassRotation.toFixed(1));
});

test('迷雾：旋转量归一化到 (-180, 180]，不出现 -360°', (): void => {
  assert.equal(normalizeSignedDegrees(0), 0);
  assert.equal(normalizeSignedDegrees(-0.4), -0.4);
  assert.equal(normalizeSignedDegrees(-359.99).toFixed(2), '0.01', '-359.99° 其实是 +0.01°，不是转一整圈');
  assert.equal(normalizeSignedDegrees(359.99).toFixed(2), '-0.01');
  assert.equal(normalizeSignedDegrees(180), 180);
  assert.equal(normalizeSignedDegrees(-180), 180, '(-180, 180] 的边界归到 +180');
  assert.equal(normalizeSignedDegrees(270), -90);
  assert.equal(normalizeSignedDegrees(-540), 180);
});

// ============================================================
// 18. Store：真实地点入口 / 路线 / 数据源状态
// ============================================================

test('Store：startQuestWithPlace 只接受真实来源 + 真实坐标', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);

  const catalogPlace: Place = placeByID('river-steps')!;
  assert.equal(store.startQuestWithPlace(catalogPlace, origin), undefined, '内置虚构地点必须被拒绝');

  const realPlace: Place = {
    id: 'real-test-1', name: '静安公园', area: Area.Near, category: '公园', emoji: '🌳',
    rarity: Rarity.Common, why: '为什么', task: '小任务', hints: ['一', '二', '三'],
    mapPoint: { x: 0.5, y: 0.5 }, radiusMeters: 1000,
    coordinate: geoPoint(31.2344, 121.4737), source: 'osm'
  };
  const result = store.startQuestWithPlace(realPlace, origin);
  assert.ok(result !== undefined, '真实地点应该能开始旅程');
  if (result === undefined) return;
  assert.equal(result.session.target !== undefined, true);
  assert.equal(store.snapshot().demoMode, false);
  assert.ok(result.session.totalMeters >= 120, '真实距离下限 120m');

  const walkSnapshot = store.snapshot();
  assert.equal(walkSnapshot.currentPlace!.name, '', '到达前仍然保密');
  assert.equal(isRealPlaceSource('curated'), true);
  assert.equal(isRealPlaceSource('catalog'), false);
});

test('Store：路线存取 + 数据源状态快照（浅拷贝）', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  assert.equal(store.currentRoute(), undefined);

  store.setRoute({
    points: [[121.4737, 31.2304], [121.4737, 31.2324]],
    distanceMeters: 222,
    fetchedAt: 123
  });
  const route = store.currentRoute();
  assert.ok(route !== undefined);
  if (route !== undefined) {
    assert.equal(route.points.length, 2);
    assert.equal(route.distanceMeters, 222);
  }
  assert.ok(store.snapshot().route !== undefined);

  store.setDataSourceStatus({
    keySource: 'pages', amapReady: true, baiduReady: false,
    amapMask: '52da…f425', baiduMask: '',
    reports: [], checkedAt: 456, curatedCount: 13
  });
  const status = store.dataSourceStatus();
  assert.equal(status.keySource, 'pages');
  assert.equal(status.amapReady, true);
  const snap = store.snapshot();
  assert.ok(snap.dataSource !== undefined);
  if (snap.dataSource !== undefined) {
    assert.equal(snap.dataSource.amapMask, '52da…f425');
  }
  store.setRoute(undefined);
  assert.equal(store.currentRoute(), undefined);
});

test('策展：解析 pois.json（字段裁剪 / 非法坐标丢弃 / 缺字段容错）', (): void => {
  const parsed = parseCuratedPois({
    version: 1,
    count: 3,
    pois: [
      {
        id: 'poi-1', name: '上海音乐厅', lat: 31.22888889, lon: 121.47333333,
        category: 'venue', emoji: '🎻', rarity: 'epic', area: 'oldtown',
        photoUrl: 'https://thumb.wikimedia.org/x.jpg', photoCredit: 'Wikimedia Commons',
        why: '编辑写的 why', task: '编辑写的 task', hints: ['一', '二', '三']
      },
      { id: 'poi-2', name: '坏坐标', lat: 999, lon: 121.4, category: 'park' },
      { id: 'poi-3', name: '', lat: 31.2, lon: 121.4, category: 'park' },
      { name: '缺 id 也能解析', lat: 31.23, lon: 121.47, category: 'cafe' }
    ]
  });
  assert.equal(parsed.length, 2, '非法坐标 / 空名应丢弃');
  assert.equal(parsed[0].name, '上海音乐厅');
  assert.equal(parsed[0].category, 'venue');
  assert.equal(parsed[0].why, '编辑写的 why');
  assert.equal(parsed[0].task, '编辑写的 task');
  assert.equal(parsed[0].hints !== undefined ? parsed[0].hints.length : 0, 3);
  assert.ok(parsed[1].id.length > 0, '缺 id 应自动补');
  assert.equal(parseCuratedPois({}).length, 0);
  assert.equal(parseCuratedPois({ pois: 'not-array' }).length, 0);
});

test('抽盒编排：Key 下发 + 策展优先 + 真实地点（成功路径）', async (): Promise<void> => {
  resetCuratedCache();
  const pois = {
    pois: [{
      id: 'c1', name: '上海音乐厅', lat: 31.2360, lon: 121.4737, category: 'venue',
      why: '编辑的理由', task: '编辑的任务', hints: ['一', '二', '三']
    }]
  };
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('xiaoqiangch.github.io/walkaholic/pois.json') >= 0) return jsonResponse(pois);
    if (request.url.indexOf('mapkeys.json') >= 0) {
      return jsonResponse({ keys: { amap: 'test-key-1234', baidu: '' } });
    }
    return jsonResponse({ query: { pages: {} } });
  });
  const deps: QuestFlowDeps = {
    http: client,
    kv: new MemoryKV(),
    readBundledKeys: (): string | undefined => undefined,
    adminBase: 'http://127.0.0.1:8802',
    now: (): number => 1700000000000
  };
  clearPoolCache();
  const result = await prepareQuest(deps, {
    origin: geoPoint(31.2304, 121.4737),
    mood: Mood.Drift,
    duration: WalkDuration.M30
  }, 0.2);
  assert.equal(result.failReason, '', '应该成功');
  assert.ok(result.place !== undefined);
  if (result.place !== undefined) {
    assert.equal(result.place.name, '上海音乐厅');
    assert.equal(result.place.source, 'curated');
    assert.equal(result.place.coordinate !== undefined, true);
  }
  assert.equal(result.curatedCount, 1);
  assert.equal(result.keySource, 'pages');
  assert.equal(result.keys.amap, 'test-key-1234');

  const status = toDataSourceStatus(result.keySource, result.keys, result.reports, 1, result.curatedCount);
  assert.equal(status.curatedCount, 1);
  assert.equal(status.amapReady, true);
  assert.equal(status.baiduReady, false);
  assert.equal(status.amapMask, 'test…1234');
});

test('抽盒编排：没有真实地点时返回 failReason（绝不虚构）', async (): Promise<void> => {
  resetCuratedCache();
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('overpass') >= 0) return jsonResponse({ elements: [] });
    if (request.url.indexOf('pois.json') >= 0) return { status: 404, body: '{}' };
    if (request.url.indexOf('mapkeys.json') >= 0) return { status: 404, body: '{}' };
    return jsonResponse({ query: { pages: {} } });
  });
  const deps: QuestFlowDeps = {
    http: client,
    kv: new MemoryKV(),
    readBundledKeys: (): string | undefined => undefined,
    adminBase: 'http://127.0.0.1:8802',
    now: (): number => 1700000000000
  };
  clearPoolCache();
  const result = await prepareQuest(deps, {
    origin: geoPoint(31.2304, 121.4737),
    mood: Mood.Drift,
    duration: WalkDuration.M30
  }, 0.2);
  assert.equal(result.place, undefined, '找不到就必须失败，不能给内置地点');
  assert.ok(result.failReason === 'no-real-place' || result.failReason === 'network');
  assert.ok(result.reports.length >= 1, '失败面板需要逐条原因');
  assert.equal(result.curatedCount, 0);
  assert.equal(result.keySource, 'none');
});

test('抽盒编排：策展缓存 6 小时内不重复拉取', async (): Promise<void> => {
  resetCuratedCache();
  let curatedCalls: number = 0;
  const client = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('pois.json') >= 0) {
      curatedCalls += 1;
      return jsonResponse({ pois: [] });
    }
    return jsonResponse({});
  });
  const now: number = 1700000000000;
  await loadCuratedPois(client, now);
  await loadCuratedPois(client, now + 1000);
  assert.equal(curatedCalls, 1, '6 小时内应命中缓存');
  await loadCuratedPois(client, now + 6 * 3600 * 1000 + 1);
  assert.equal(curatedCalls, 2, '过期后重新拉取');

  // 拉取失败 → 空数组且不抛错
  resetCuratedCache();
  const failing = new FakeHttp((): HttpResponse => ({ status: 500, body: '' }));
  assert.equal((await loadCuratedPois(failing, now)).length, 0);
});

test('抽盒编排：路线规划失败返回 undefined（UI 降级为直线距离）', async (): Promise<void> => {
  const ok = new FakeHttp((): HttpResponse => ({ status: 500, body: '' }));
  const deps: QuestFlowDeps = {
    http: ok,
    kv: new MemoryKV(),
    readBundledKeys: (): string | undefined => undefined,
    adminBase: 'http://127.0.0.1:8802',
    now: (): number => 1700000000000
  };
  const route = await planRoute(deps, geoPoint(31.2304, 121.4737), geoPoint(31.2344, 121.4737));
  assert.equal(route, undefined);
});

test('保密：照片/署名/简介也必须在到达前抹掉（到了才给看）', async (): Promise<void> => {
  const realPlace: Place = {
    id: 'real-photo-test', name: '静安公园', area: Area.Near, category: '公园', emoji: '🌳',
    rarity: Rarity.Common, why: '为什么', task: '小任务', hints: ['一', '二', '三'],
    mapPoint: { x: 0.5, y: 0.5 }, radiusMeters: 1000,
    coordinate: geoPoint(31.2344, 121.4737), source: 'wiki',
    photoUrl: 'https://upload.wikimedia.org/x.jpg',
    photoCredit: 'Wikimedia Commons',
    summary: '一段简介'
  };
  const masked = maskPlaceForWalking(realPlace);
  assert.equal(masked.name, '');
  assert.equal(masked.photoUrl, undefined, '照片是剧透，必须抹掉');
  assert.equal(masked.photoCredit, undefined);
  assert.equal(masked.summary, '');
  // 原对象不受影响（mask 是深拷贝）
  assert.equal(realPlace.photoUrl, 'https://upload.wikimedia.org/x.jpg');

  const store = await freshStore();
  const started = store.startQuestWithPlace(realPlace, geoPoint(31.2304, 121.4737));
  assert.ok(started !== undefined);
  const walking = store.snapshot();
  assert.equal(walking.currentPlace!.photoUrl, undefined, 'walking 时快照里不能有照片');
  assert.ok(!JSON.stringify(walking.currentPlace).includes('wikimedia'), '快照 JSON 不得含图片域名');
});

test('账号恢复：profileFromJson / surprisesFromJson 能解回本地存档结构', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  // 先做点改动，让数据不是初始演示态
  store.setDuration(WalkDuration.M60);
  store.startQuest();
  const buried: BuriedSurprise | undefined = store.burySurprise(buryParams());
  assert.ok(buried !== undefined);
  const before = store.snapshot();
  const xpBefore: number = before.profile.xp;

  // 模拟「同步到账号」的信封（结构 = 本地存档根）
  const envelope: Record<string, unknown> = {
    version: 1,
    name: before.profile.name,
    avatarEmoji: before.profile.avatarEmoji,
    xp: xpBefore,
    streakDays: before.profile.streakDays,
    weeklySurprise: before.profile.weeklySurprise,
    weeklyWindowStart: before.profile.weeklyWindowStart,
    cards: before.profile.cards,
    achievements: before.profile.achievements,
    extras: {
      totalKm: 12.5,
      boxesOpened: 3,
      walkArrivalTimes: [1700000000000],
      togetherCount: 0,
      feed: [],
      realPlaces: [],
      consolationPaid: []
    },
    surprises: before.mySurprises
  };
  const loaded = profileFromJson(JSON.stringify(envelope));
  assert.ok(loaded !== undefined, '应能解析账号信封');
  if (loaded === undefined) return;
  assert.equal(loaded.profile.xp, xpBefore);
  assert.equal(loaded.profile.name, before.profile.name);
  assert.equal(loaded.profile.cards.length, before.profile.cards.length);
  assert.equal(loaded.extras.totalKm, 12.5);
  assert.equal(loaded.extras.boxesOpened, 3);

  const parsedSurprises = surprisesFromJson(JSON.stringify(envelope['surprises']));
  assert.ok(parsedSurprises !== undefined);
  if (parsedSurprises !== undefined) {
    assert.equal(parsedSurprises.length, 1);
    assert.equal(parsedSurprises[0].authorName, '阿澈');
  }

  // 坏数据必须拒绝，不崩
  assert.equal(profileFromJson('{坏 JSON'), undefined);
  assert.equal(surprisesFromJson('not-json'), undefined);
  assert.equal(surprisesFromJson('{}'), undefined);
  // 空对象会被补成默认值（不死锁、不抛错）—— 只要 xp 缺省为 0
  const blank = profileFromJson('{}');
  assert.ok(blank !== undefined);
  if (blank !== undefined) assert.equal(blank.profile.xp, 0);
});

test('旧版地点 JSON 缺少 type 时按 poi 恢复且保留独立 source', (): void => {
  const legacyPlace: Place = { ...PLACES[0], source: 'baidu' };
  delete legacyPlace.type;
  const loaded = profileFromJson(JSON.stringify({
    extras: {
      realPlaces: [legacyPlace]
    }
  }));
  assert.ok(loaded !== undefined);
  if (loaded === undefined) return;
  assert.equal(loaded.extras.realPlaces.length, 1);
  assert.equal(loaded.extras.realPlaces[0].type, 'poi');
  assert.equal(loaded.extras.realPlaces[0].source, 'baidu');
});

test('账号恢复：applyRemotePayload 覆盖本机（缺字段保留原值）', async (): Promise<void> => {
  // 需要直接拿 instance 的接口
  await initStore(new MemoryKV());
  const store: WalkaholicStoreApi = getStore();
  const instance = getStoreInstance();
  const before = store.snapshot();

  const envelope: Record<string, unknown> = {
    version: 1,
    name: '云端阿澈',
    avatarEmoji: '🫥',
    xp: before.profile.xp + 500,
    streakDays: 20,
    weeklySurprise: 0,
    weeklyWindowStart: 0,
    cards: before.profile.cards,
    achievements: before.profile.achievements,
    extras: { totalKm: 0, boxesOpened: 0, walkArrivalTimes: [], togetherCount: 0, feed: [], realPlaces: [], consolationPaid: [] }
  };
  const applied = instance.applyRemotePayload({ profile: envelope });
  assert.equal(applied, true);
  const after = store.snapshot();
  assert.equal(after.profile.name, '云端阿澈');
  assert.equal(after.profile.xp, before.profile.xp + 500);
  assert.equal(after.profile.streakDays, 20);

  // 结构不对 → false，且不改本机
  const xpNow: number = store.snapshot().profile.xp;
  assert.equal(instance.applyRemotePayload({}), false);
  assert.equal(instance.applyRemotePayload({ profile: { nothing: true } }), false);
  assert.equal(store.snapshot().profile.xp, xpNow, '失败时本机数据不能变');
});

test('常量：地标关键字与 parity 一致', (): void => {
  assert.equal(
    LANDMARK_KEYWORDS,
    '风景名胜|公园|博物馆|展览馆|美术馆|广场|图书馆|书店|古镇|寺|教堂|体育馆|' +
    '美食街|夜市|老字号|小吃街|步行街|文化馆|剧院|音乐厅|观景台'
  );
  assert.equal(DEDUPE_METERS, 30);
  assert.equal(PER_CATEGORY_LIMIT, 5);
  assert.equal(MIN_PLACE_DISTANCE_METERS, 300, '抽盒不接受 300 米以内的点');
});

// ============================================================
// 19. 地址 → 坐标（定位不可用时的真实地点出口）
// ============================================================

test('地理编码：直接输入坐标（含中文逗号）优先，不发请求', async (): Promise<void> => {
  assert.equal(parseCoordinateText('31.2304,121.4737') !== undefined, true);
  assert.equal(parseCoordinateText('31.2304，121.4737') !== undefined, true);
  assert.equal(parseCoordinateText('上海静安寺'), undefined);
  assert.equal(parseCoordinateText('91.0,200.0'), undefined, '越界坐标应拒绝');
  const client = new FakeHttp((): HttpResponse => jsonResponse([]));
  const hit = await geocodeAddress(client, ' 31.2304 , 121.4737 ');
  assert.ok(hit !== undefined);
  if (hit !== undefined) {
    assert.equal(hit.source, 'manual');
    assert.ok(Math.abs(hit.location.latitude - 31.2304) < 0.0001);
  }
  assert.equal(client.requests.length, 0, '直接坐标不该发请求');
});

test('地理编码：Nominatim 优先，失败回落 Photon', async (): Promise<void> => {
  const nominatim = new FakeHttp((): HttpResponse => jsonResponse([
    { lat: '31.2235', lon: '121.4454', display_name: '静安寺, 静安区, 上海市' }
  ]));
  const first = await geocodeAddress(nominatim, '静安寺');
  assert.ok(first !== undefined);
  if (first !== undefined) {
    assert.equal(first.source, 'nominatim');
    assert.equal(first.label, '静安寺, 静安区, 上海市');
  }

  const fallback = new FakeHttp((request: HttpRequest): HttpResponse => {
    if (request.url.indexOf('nominatim') >= 0) throw new Error('timeout');
    return jsonResponse({
      features: [{
        geometry: { coordinates: [121.4454, 31.2235] },
        properties: { name: '静安寺', city: '上海' }
      }]
    });
  });
  const second = await geocodeAddress(fallback, '静安寺');
  assert.ok(second !== undefined);
  if (second !== undefined) {
    assert.equal(second.source, 'photon');
    assert.ok(second.label.indexOf('静安寺') >= 0);
  }
});

test('地理编码：两边都失败返回 undefined（UI 提示再试，不编造）', async (): Promise<void> => {
  const client = new FakeHttp((): HttpResponse => ({ status: 500, body: '' }));
  assert.equal(await geocodeAddress(client, '不存在的地方'), undefined);
  assert.equal(await geocodeAddress(client, '  '), undefined);
});

test('反查：坐标 → 「区 · 街道」', (): void => {
  const parsed = parseNominatimReverse({
    address: { city_district: '静安区', road: '南京西路' },
    display_name: '南京西路, 静安区, 上海市'
  });
  assert.equal(parsed.area, '静安区');
  assert.equal(parsed.road, '南京西路');
  assert.equal(areaLabelFrom(parsed), '静安区 · 南京西路');
  assert.equal(areaLabelFrom(undefined), '');
  assert.equal(parseNominatim(undefined), undefined);
  assert.equal(parseNominatim([]), undefined);
});

// ============================================================
// 20. 步行路线（Valhalla）：折线解码 / 转向
// ============================================================

/** 手搓一个 polyline6：把 [lon, lat] 编码成 Valhalla 格式 */
function encodePolyline6(points: number[][]): string {
  let output: string = '';
  let lastLat: number = 0;
  let lastLon: number = 0;
  const encodeValue = (value: number): string => {
    let v: number = value < 0 ? ~(value << 1) : (value << 1);
    let out: string = '';
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
    return out;
  };
  for (let i = 0; i < points.length; i += 1) {
    const lon = Math.round(points[i][0] * 1e6);
    const lat = Math.round(points[i][1] * 1e6);
    output += encodeValue(lat - lastLat);
    output += encodeValue(lon - lastLon);
    lastLat = lat;
    lastLon = lon;
  }
  return output;
}

test('路线：polyline6 编解码往返一致', (): void => {
  const points: number[][] = [[121.4737, 31.2304], [121.4737, 31.2324], [121.4767, 31.2324]];
  const encoded: string = encodePolyline6(points);
  const decoded: number[][] = decodePolyline6(encoded);
  assert.equal(decoded.length, points.length);
  for (let i = 0; i < points.length; i += 1) {
    assert.ok(Math.abs(decoded[i][0] - points[i][0]) < 0.000001, '经度应还原');
    assert.ok(Math.abs(decoded[i][1] - points[i][1]) < 0.000001, '纬度应还原');
  }
  assert.equal(decodePolyline6('').length, 0);
});

test('路线：解析 Valhalla（距离 / 转向序列 / 累计里程）', (): void => {
  const points: number[][] = [[121.4737, 31.2304], [121.4737, 31.2344]];
  const json: Record<string, unknown> = {
    trip: {
      legs: [{
        shape: encodePolyline6(points),
        summary: { length: 0.48, time: 380 },
        maneuvers: [
          { type: 1, length: 0.3 },
          { type: 15, length: 0.18 },
          { type: 4, length: 0 }
        ]
      }]
    }
  };
  const route = parseValhalla(json);
  assert.ok(route !== undefined);
  if (route === undefined) return;
  assert.equal(route.distanceMeters, 480);
  assert.equal(route.points.length, 2);
  assert.equal(route.maneuvers.length, 3);
  assert.equal(route.maneuvers[0].direction, 'start');
  assert.equal(route.maneuvers[1].direction, 'left');
  assert.equal(route.maneuvers[1].label, '左拐');
  assert.equal(route.maneuvers[1].cumulative, 300, '第二个转向在 300m 处');
  assert.equal(route.maneuvers[2].direction, 'arrive');
  assert.equal(parseValhalla({}), undefined);
  assert.equal(parseValhalla({ trip: { legs: [] } }), undefined);
});

test('迷雾路径：传 upBearing 时地图随朝向旋转（转身地图跟着转）', () => {
  // 一条正北方向 200m 的直线路线
  const line = {
    points: [[118.78, 32.06], [118.78, 32.0618]] as number[][],
    distanceMeters: 200
  };
  const here = { latitude: 32.06, longitude: 118.78 };
  const layout = defaultLayout(320, 196);

  const northUp = fogGeometry(line, here, layout);
  const eastUp = fogGeometry(line, here, layout, 90);

  // 路线朝北（bearing≈0）：朝上时路径竖直；朝向改为东（90°）后应旋转 90°
  assert.ok(Math.abs(northUp.compassRotation) < 5, '无罗盘时按路线方向（≈0°）');
  assert.ok(Math.abs(eastUp.compassRotation + 90) < 5, '朝向 90° 时指北针转 -90°');
  assert.notEqual(northUp.segments.length, 0);
  assert.notEqual(eastUp.segments.length, 0);
  // 屏幕坐标应明显不同（旋转生效）：取同一段的中点比较
  const a = northUp.segments[Math.floor(northUp.segments.length / 2)];
  const b = eastUp.segments[Math.floor(eastUp.segments.length / 2)];
  const samePoint: boolean = Math.abs(a.x1 - b.x1) < 0.5 && Math.abs(a.y1 - b.y1) < 0.5;
  assert.equal(samePoint, false, '几何应随朝向旋转');

  // 北朝上（upBearing=0）时，画布上方=正北；行进箭头角度应等于路线方向，而不是 0
  const northFixed = fogGeometry(line, here, layout, 0);
  assert.equal(Math.abs(northFixed.compassRotation) < 0.001, true, '北朝上时指北针指北');
  const firstChevron = northFixed.chevrons[0];
  assert.ok(firstChevron !== undefined, '应有行进箭头');
  assert.ok(Math.abs(firstChevron.angle) < 10, '正北向路线在北朝上时箭头朝上');

  // 跟随朝向且设备朝东（90°）时，「你」的箭头应为 0°（屏幕上方）
  const followEast = fogGeometry(line, here, layout, 90, 90);
  assert.equal(Math.round(followEast.userRotation), 0, '跟随模式箭头恒朝上');
  const northEast = fogGeometry(line, here, layout, 0, 90);
  assert.equal(Math.round(northEast.userRotation), 90, '北朝上模式箭头按朝向旋转');
});

test('罗盘：朝向 0/90/270 时，正北路点应分别位于前方/左侧/右侧（左转不能变右转）', () => {
  // 正北方向 100m 处的路点
  const line = {
    points: [[118.78, 32.06], [118.78, 32.0609]] as number[][],
    distanceMeters: 100
  };
  const here = { latitude: 32.06, longitude: 118.78 };
  const layout = defaultLayout(320, 196);

  // 用 upBearing 模拟「人朝向」
  const faceNorth = fogGeometry(line, here, layout, 0, 0);
  const faceEast = fogGeometry(line, here, layout, 90, 90);
  const faceWest = fogGeometry(line, here, layout, 270, 270);

  // 指北针：朝北不转，朝东 -90°，朝西 +90
  assert.ok(Math.abs(faceNorth.compassRotation) < 1, '朝北时指北针不转');
  assert.ok(Math.abs(faceEast.compassRotation + 90) < 1, '朝东时指北针 -90°');
  assert.ok(Math.abs(faceWest.compassRotation - 90) < 1, '朝西时指北针 +90°');

  // 「你」的箭头：跟随模式下恒为 0（屏幕上方 = 朝向）
  assert.ok(Math.abs(faceNorth.userRotation) < 1, '朝北箭头朝上');
  assert.ok(Math.abs(faceEast.userRotation) < 1, '朝东箭头仍朝上（跟随模式）');
  assert.ok(Math.abs(faceWest.userRotation) < 1, '朝西箭头仍朝上（跟随模式）');

  // 关键：朝东时，正北的路点应当画在屏幕**左侧**（x 偏小）
  const aheadNorth = faceNorth.chevrons[0];
  const aheadEast = faceEast.chevrons[0];
  assert.ok(aheadNorth !== undefined && aheadEast !== undefined, '应有点位');
  assert.ok(aheadEast.x < aheadNorth.x - 20, '朝东时正北点应在左侧（不能跑到右边）');
});

test('定位：小位移被过滤器丢弃时，也不能让界面长时间冻结（STALE_UI_MS 内必须推一次）', () => {
  // 复刻 Location.deliverFix 的交付策略
  const STALE_UI_MS = 2500;
  const filter = new WalkingFixFilter();
  const delivered: number[] = [];
  let lastDeliveredAt = 0;

  const push = (lat: number, lon: number, at: number) => {
    const point = { latitude: lat, longitude: lon };
    const filtered = filter.accept(point, 8, at);
    if (filtered !== undefined) {
      lastDeliveredAt = at;
      delivered.push(at);
      return;
    }
    if (at - lastDeliveredAt >= STALE_UI_MS) {
      lastDeliveredAt = at;
      delivered.push(at);
    }
  };

  // 站在原地，GPS 抖动 1 米（位移 < 3m，会被过滤器丢弃）
  const base = 32.06;
  for (let i = 0; i <= 40; i += 1) {
    const jitter = (i % 2 === 0) ? 0.000009 : 0; // ≈1m
    push(base + jitter, 118.78, i * 500);
  }
  // 20 秒内必须至少有 5 次真实交付（每 2.5s 一次），不能一次都没有
  assert.ok(delivered.length >= 5, `应至少推送 5 次，实际 ${delivered.length}`);
  // 相邻交付间隔不得超过 STALE_UI_MS + 一个采样周期
  for (let i = 1; i < delivered.length; i += 1) {
    assert.ok(delivered[i] - delivered[i - 1] <= STALE_UI_MS + 500, '交付间隔过大 = 界面冻结');
  }
});

test('罗盘换算：HarmonyOS ORIENTATION alpha 为顺时针方位角（0=北，90=东，180=南，270=西）', () => {
  // 测的是 core/compass.ts 的真实实现：HarmonyOS SensorId.ORIENTATION 的 alpha
  // 来自 SensorAlgorithm::GetDirection = atan2(R[1], R[4])，与 Android 一致为顺时针方位角。
  assert.equal(alphaToHeading(0), 0, 'alpha 0 = 正北');
  assert.equal(alphaToHeading(90), 90, 'alpha 90 = 设备朝东（方位角 90）');
  assert.equal(alphaToHeading(180), 180, 'alpha 180 = 设备朝南');
  assert.equal(alphaToHeading(270), 270, 'alpha 270 = 设备朝西（方位角 270）');
  assert.equal(alphaToHeading(-90), 270, '负角 -90 归一化为正西 270');
  assert.equal(alphaToHeading(360), 0, '360 归一到 0');
  assert.equal(alphaToHeading(450), 90, '450 归一到 90');
  // 无效输入返回 -1（调用方据此判「没有朝向」）
  assert.equal(alphaToHeading(NaN), -1);
  assert.equal(alphaToHeading(Infinity), -1);
});

test('罗盘换算：抽成纯函数后，默认约定必须与真机顺时针方位角一致', () => {
  assert.equal(ALPHA_IS_COUNTER_CLOCKWISE, false, 'HarmonyOS ORIENTATION alpha 为顺时针方位角');
});

test('跟随模式端到端：朝东走东向路线时路径与箭头必须朝上，不能颠倒 180°', () => {
  // 正东方向 200m 路线
  const eastLine = {
    points: [[118.78, 32.06], [118.78212, 32.06]] as number[][],
    distanceMeters: 200
  };
  const here = { latitude: 32.06, longitude: 118.78 };
  const layout = defaultLayout(320, 196);
  // 设备面朝正东 → 传感器 alpha = 90° → heading = 90°
  const heading = alphaToHeading(90);
  const geom = fogGeometry(eastLine, here, layout, heading, heading);
  assert.ok(geom.chevrons.length >= 1, '应有前方行进箭头');
  assert.ok(geom.chevrons[0].y < layout.centerY - 15, '朝东走东向路线时前方路径必须画在屏幕上方');
  assert.ok(Math.abs(geom.chevrons[0].angle) < 5, '行进箭头应指向上方（0°），不能颠倒 180°');
  assert.ok(Math.abs(geom.compassRotation + 90) < 2, '朝东时指北针指向屏幕左侧（-90°）');

  // 偏离路径时转身 180°：人在正北向路线东侧 30m，面朝正南（180°）时路径应在人的右侧
  const northLine = {
    points: [[118.78, 32.06], [118.78, 32.062]] as number[][],
    distanceMeters: 220
  };
  const offEast = { latitude: 32.0608, longitude: 118.78032 };
  const facingSouth = fogGeometry(northLine, offEast, layout, 180, 180, 10);
  assert.ok(facingSouth.deviateTo !== undefined, '偏离 30m 应给出偏离吸附点');
  if (facingSouth.deviateTo !== undefined) {
    assert.ok(
      facingSouth.deviateTo.x > layout.centerX + 10,
      '在路线东侧且面朝正南时，路线位于右侧（x 应大于 centerX），不能镜像到左边'
    );
  }
});

test('定位交付闸门：小抖动不误杀后续真实步行，且降级精度(55-120m)可兜底推进导航进度', () => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);

  // 1) WalkingFixFilter：多次 <2.5m 抖动不得覆写 lastAt，10 秒后真实走 25m 应立刻通过
  const filter = new WalkingFixFilter();
  assert.ok(filter.accept(origin, 10, 0) !== undefined);
  for (let sec = 1; sec <= 9; sec += 1) {
    const jitter = offset(origin, 1.2, 90);
    assert.equal(filter.accept(jitter, 10, sec * 1000), undefined);
  }
  const walked25m = offset(origin, 25, 0);
  assert.ok(
    filter.accept(walked25m, 10, 10000) !== undefined,
    '10 秒内真实走 25m 不应因为中间有抖动而被误判成跳点'
  );

  // 2) NavigationFixGate：城市楼宇间持续 85m 精度时，超过 STALE_UI_MS 必须推进导航进度
  assert.equal(MAX_DEGRADED_NAV_ACCURACY_METERS, 150);
  const gate = new NavigationFixGate();
  const p0 = gate.accept(origin, 12, 1000, DEFAULT_STALE_UI_MS);
  assert.ok(p0 !== undefined, '首个高精度点立刻交付');

  // 500ms 后来了个 85m 精度点：高精度刚更新过，不抢占
  const pDegradedEarly = gate.accept(offset(origin, 18, 0), 85, 1500, DEFAULT_STALE_UI_MS);
  assert.equal(pDegradedEarly, undefined, '高精度新鲜时不应用降级点抢占');

  // 2000ms 后（>= STALE_UI_MS）仍只有 85m 精度点：必须放行推进导航进度
  const pDegradedFallback = gate.accept(offset(origin, 30, 0), 85, 3000, DEFAULT_STALE_UI_MS);
  assert.ok(pDegradedFallback !== undefined, '高精度停滞超过 STALE_UI_MS 后应由降级精度点推进进度');
  if (pDegradedFallback !== undefined) {
    assert.ok(distance(origin, pDegradedFallback) > 10, '降级兜底点应向前推进位置');
  }

  // 超粗定位（>150m，例如 600m 基站）仍然拦截
  assert.equal(gate.accept(offset(origin, 50, 0), 600, 8000, DEFAULT_STALE_UI_MS), undefined);
});

test('路线：取路线带 10 分钟缓存；失败返回 undefined（不阻塞）', async (): Promise<void> => {
  const points: number[][] = [[121.4737, 31.2304], [121.4737, 31.2344]];
  let calls: number = 0;
  const client = new FakeHttp((): HttpResponse => {
    calls += 1;
    return jsonResponse({
      trip: {
        legs: [{
          shape: encodePolyline6(points),
          summary: { length: 0.48 },
          maneuvers: [{ type: 1, length: 0.48 }, { type: 4, length: 0 }]
        }]
      }
    });
  });
  const from: GeoPoint = geoPoint(31.2304, 121.4737);
  const to: GeoPoint = geoPoint(31.2344, 121.4737);
  const now: number = 1700000000000;
  const first = await fetchWalkingRoute(client, from, to, now);
  assert.ok(first !== undefined);
  const second = await fetchWalkingRoute(client, from, to, now + 1000);
  assert.ok(second !== undefined);
  assert.equal(calls, 1, '10 分钟内应命中缓存');
  await fetchWalkingRoute(client, from, to, now + ROUTE_CACHE_TTL_MS + 1);
  assert.equal(calls, 2, '过期后应重新请求');

  const failing = new FakeHttp((): HttpResponse => ({ status: 500, body: '' }));
  const failed = await fetchWalkingRoute(failing, geoPoint(30, 120), geoPoint(30.01, 120.01), now);
  assert.equal(failed, undefined, '路线失败应返回 undefined 让 UI 降级');

  if (first !== undefined) {
    const polyline = toRoutePolyline(first, now);
    assert.equal(polyline.distanceMeters, first.distanceMeters);
    assert.equal(polyline.fetchedAt, now);
    assert.deepEqual(polyline.maneuvers, first.maneuvers, '路线快照应保留逐步导航指令');
  }
});

// ============================================================
// 21. 图鉴「附近惊喜」隐晦提示（对齐 Web v46 / iOS）
// ============================================================

/** 造一颗可完全控制的惊喜（每个字段都填成「可识别的剧透值」） */
function spoilerSurprise(overrides: Partial<BuriedSurprise> = {}): BuriedSurprise {
  const base: BuriedSurprise = {
    id: 'surprise-spoiler-001',
    authorName: '小满',
    authorEmoji: '🐱',
    location: geoPoint(31.2344, 121.4737),
    areaWord: '静安 · 街角咖啡店后门',
    hints: ['往灯最暖的那扇窗走。', '找一块回声很大的地方。', '台阶有点滑。慢一点。'],
    photoHash: '6f4b1d2a9c3e8057',
    photoUri: 'file:///sandbox/secret-photo.jpg',
    buriedAt: 1700000000000,
    found: false
  };
  if (Object.keys(overrides).length === 0) return base;
  const merged: BuriedSurprise = {
    id: overrides.id === undefined ? base.id : overrides.id,
    authorName: overrides.authorName === undefined ? base.authorName : overrides.authorName,
    authorEmoji: overrides.authorEmoji === undefined ? base.authorEmoji : overrides.authorEmoji,
    location: overrides.location === undefined ? base.location : overrides.location,
    areaWord: overrides.areaWord === undefined ? base.areaWord : overrides.areaWord,
    hints: overrides.hints === undefined ? base.hints : overrides.hints,
    photoHash: overrides.photoHash === undefined ? base.photoHash : overrides.photoHash,
    photoUri: overrides.photoUri === undefined ? base.photoUri : overrides.photoUri,
    buriedAt: overrides.buriedAt === undefined ? base.buriedAt : overrides.buriedAt,
    found: overrides.found === undefined ? base.found : overrides.found
  };
  return merged;
}

test('提示：距离分档逐字对齐 Web v46（7 档 + 未知）', (): void => {
  assert.equal(DISTANCE_UNKNOWN_TEXT, '位置未知');
  assert.equal(distanceBucket(undefined), '位置未知');
  assert.equal(distanceBucket(NaN), '位置未知');
  assert.equal(distanceBucket(Infinity), '位置未知');
  assert.equal(distanceBucket(0), '就在附近几步');
  assert.equal(distanceBucket(120), '就在附近几步', '≤120 边界');
  assert.equal(distanceBucket(121), '大概一两百米');
  assert.equal(distanceBucket(350), '大概一两百米', '≤350 边界');
  assert.equal(distanceBucket(351), '走过去几分钟');
  assert.equal(distanceBucket(800), '走过去几分钟', '≤800 边界');
  assert.equal(distanceBucket(801), '要走一段路');
  assert.equal(distanceBucket(2000), '要走一段路', '≤2000 边界');
  assert.equal(distanceBucket(2001), '在比较远的地方');
  assert.equal(distanceBucket(8000), '在比较远的地方', '≤8000 边界');
  assert.equal(distanceBucket(8001), '不在附近，需要专程去');
  // isFarBucket 与分档一致（>800 算远）
  assert.equal(isFarBucket(800), false);
  assert.equal(isFarBucket(801), true);
  assert.equal(isFarBucket(undefined), true);
});

test('提示：氛围池 7 条逐字对齐，且按 id 稳定选择', (): void => {
  assert.equal(HINT_ATMOSPHERE.length, 7);
  assert.deepEqual(HINT_ATMOSPHERE, [
    '那儿光线不错，适合停下来喘口气。',
    '有人在那儿等到过一次意外的好天气。',
    '那个角落平时没什么人经过。',
    '声音会变小，风会变大一点。',
    '走到那儿大概会想掏出手机拍点什么。',
    '那里有一小块能坐下来的地方。',
    '路过的人都很赶，只有你可能会停。'
  ]);
  // 同一个 id 永远同一句（刷新不会变）
  const a = hintForSurprise('surprise-abc', 0);
  const b = hintForSurprise('surprise-abc', 0);
  assert.equal(a, b);
  // 结果一定来自池子
  for (let i = 0; i < 30; i += 1) {
    const picked = hintForSurprise('surprise-' + String(i), i % 3);
    assert.ok(HINT_ATMOSPHERE.indexOf(picked) >= 0, '必须来自氛围池');
  }
  // 相邻几条尽量不同（同屏不重复）
  const set = new Set<string>();
  set.add(hintForSurprise('s-1', 0));
  set.add(hintForSurprise('s-2', 1));
  set.add(hintForSurprise('s-3', 2));
  assert.ok(set.size >= 2, '同屏 3 条不应全一样');
  // 空 id 也不炸
  assert.ok(HINT_ATMOSPHERE.indexOf(hintForSurprise('', 0)) >= 0);
});

test('保密（铁律）：NearHint 里绝不能出现区域/消息/照片/坐标/作者名', (): void => {
  const surprise = spoilerSurprise();
  const hint: NearHint = makeNearHint(surprise, 0, 480);

  // 1) 结构上就不该有这些字段
  const record: Record<string, unknown> = hint as unknown as Record<string, unknown>;
  const forbiddenFields: string[] = [
    'areaWord', 'areaLabel', 'message', 'hints', 'photoUri', 'photoHash',
    'photoName', 'location', 'latitude', 'longitude', 'authorName'
  ];
  for (const field of forbiddenFields) {
    assert.equal(record[field], undefined, 'NearHint 不得包含字段 ' + field);
  }

  // 2) 序列化后不得出现任何剧透内容
  const json: string = JSON.stringify(hint);
  const spoilers: string[] = [
    surprise.areaWord,              // 「静安 · 街角咖啡店后门」
    '静安',
    '咖啡店',
    '后门',
    surprise.photoUri,              // file:///sandbox/secret-photo.jpg
    surprise.photoHash,
    'secret-photo',
    surprise.authorName,            // 「小满」
    surprise.hints[0],
    surprise.hints[1],
    surprise.hints[2],
    '灯最暖',
    '回声',
    String(surprise.location.latitude),
    String(surprise.location.longitude),
    '31.2344',
    '121.4737'
  ];
  for (const text of spoilers) {
    assert.equal(json.indexOf(text) < 0, true, 'NearHint 泄露了「' + text + '」：' + json);
  }

  // 3) 只允许：id / emoji / 分档文案 / 氛围句 / 取整距离
  const keys: string[] = Object.keys(hint);
  assert.equal(keys.length, 5, 'NearHint 只应有 5 个字段，实际：' + keys.join(','));
  assert.ok(keys.indexOf('id') >= 0);
  assert.ok(keys.indexOf('emoji') >= 0);
  assert.ok(keys.indexOf('distanceText') >= 0);
  assert.ok(keys.indexOf('atmosphere') >= 0);
  assert.ok(keys.indexOf('distanceMeters') >= 0);

  // 4) 距离只进 distanceMeters（取整），不进文案
  assert.equal(hint.distanceMeters, 480);
  assert.equal(hint.distanceText, '走过去几分钟');
  assert.equal(hint.distanceText.indexOf('480'), -1, '分档文案不能含精确数字');
  assert.equal(hint.emoji, '🐱', '作者 emoji 是唯一允许的社交信息');
});

test('保密（铁律）：nearbyHints 整体输出也不含任何剧透', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const list: BuriedSurprise[] = [
    spoilerSurprise({ id: 'sp-near', authorName: '小满', areaWord: '静安 · 街角咖啡店后门' }),
    spoilerSurprise({ id: 'sp-mid', authorName: '阿岛', areaWord: '河岸 · 桥洞下第三块石阶' }),
    spoilerSurprise({ id: 'sp-far', authorName: '77', areaWord: '老城区 · 洗衣店门口' }),
    spoilerSurprise({ id: 'sp-veryfar', authorName: '老陈', areaWord: '附近 · 广场最东侧' })
  ];
  const hints: NearHint[] = nearbyHints(list, origin, '阿澈', 3);
  const json: string = JSON.stringify(hints);

  for (const surprise of list) {
    assert.equal(json.indexOf(surprise.areaWord) < 0, true, '不得出现区域名 ' + surprise.areaWord);
    assert.equal(json.indexOf(surprise.photoUri) < 0, true, '不得出现照片 URI');
    assert.equal(json.indexOf(surprise.photoHash) < 0, true, '不得出现照片哈希');
    assert.equal(json.indexOf(surprise.authorName) < 0, true, '不得出现作者名 ' + surprise.authorName);
    for (const hintText of surprise.hints) {
      assert.equal(json.indexOf(hintText) < 0, true, '不得出现作者线索「' + hintText + '」');
    }
    assert.equal(json.indexOf(String(surprise.location.latitude)) < 0, true, '不得出现坐标');
  }
  assert.equal(json.indexOf('静安') < 0, true, '不得出现「静安」');
  assert.equal(json.indexOf('桥洞') < 0, true, '不得出现「桥洞」');
  assert.equal(json.indexOf('石阶') < 0, true, '不得出现「石阶」');
  assert.equal(json.indexOf('洗衣店') < 0, true, '不得出现「洗衣店」');
});

test('统一附近点投影：按距离合并地图 POI 与安全用户惊喜', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const poiNear: Place = {
    ...PLACES[0],
    id: 'legacy-map-poi',
    source: 'amap',
    coordinate: geoPoint(31.2308, 121.4737)
  };
  delete poiNear.type;
  const poiFar: Place = {
    ...PLACES[1],
    id: 'osm-map-poi',
    source: 'osm',
    coordinate: geoPoint(31.2326, 121.4737),
    type: 'poi'
  };
  const surprise: BuriedSurprise = spoilerSurprise({
    id: 'uploaded-surprise',
    location: geoPoint(31.2312, 121.4737)
  });
  const hint: NearHint = makeNearHint(surprise, 0, 89);
  const projected = projectNearbyPlaces([poiFar, poiNear], [hint], origin);

  assert.deepEqual(projected.map((item) => item.id), [
    'legacy-map-poi',
    'uploaded-surprise',
    'osm-map-poi'
  ]);
  assert.equal(projected[0].type, 'poi');
  assert.equal(projected[0].source, 'amap');
  assert.equal(projected[1].type, 'userSurprise');
  assert.equal(projected[1].source, 'userUpload');
  assert.equal(projected[2].source, 'osm');

  const safeSurpriseProjection: string = JSON.stringify(projected[1]);
  assert.equal(safeSurpriseProjection.includes(surprise.photoUri), false);
  assert.equal(safeSurpriseProjection.includes(surprise.photoHash), false);
  assert.equal(safeSurpriseProjection.includes(surprise.areaWord), false);
  assert.equal(safeSurpriseProjection.includes(surprise.hints[0]), false);
  assert.equal(safeSurpriseProjection.includes(String(surprise.location.latitude)), false);
});

test('提示列表：按距离升序、排除已找到与自己埋的、最多 3 条', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  // 纬度每 +0.001 ≈ 111 米
  const near: BuriedSurprise = spoilerSurprise({ id: 'a-near', location: geoPoint(31.2312, 121.4737) });   // ~89m
  const mid: BuriedSurprise = spoilerSurprise({ id: 'b-mid', location: geoPoint(31.2321, 121.4737) });     // ~189m
  const far: BuriedSurprise = spoilerSurprise({ id: 'c-far', location: geoPoint(31.2330, 121.4737) });     // ~289m
  const found: BuriedSurprise = spoilerSurprise({ id: 'd-found', location: geoPoint(31.2305, 121.4737), found: true });
  const mine: BuriedSurprise = spoilerSurprise({ id: 'e-mine', location: geoPoint(31.2306, 121.4737), authorName: '阿澈' });

  const hints: NearHint[] = nearbyHints([far, found, mine, near, mid], origin, '阿澈');
  assert.equal(hints.length, 3, '最多 3 条');
  assert.deepEqual(hints.map((h: NearHint): string => h.id), ['a-near', 'b-mid', 'c-far'],
    '应按距离升序，且排除已找到 / 自己埋的');

  // limit 可调
  assert.equal(nearbyHints([near, mid, far], origin, '阿澈', 2).length, 2);
  assert.equal(nearbyHints([near, mid, far], origin, '阿澈', 10).length, 3);
  assert.equal(nearbyHints([], origin, '阿澈').length, 0);
  assert.equal(NEARBY_HINT_LIMIT, 3);

  // 分档与真实距离一致
  assert.equal(hints[0].distanceText, '就在附近几步');
  assert.equal(hints[1].distanceText, '大概一两百米');
  assert.equal(hints[2].distanceText, '大概一两百米');
});

test('提示列表：没有定位时仍显示，文案为「位置未知」且排最后', (): void => {
  const withDist: BuriedSurprise = spoilerSurprise({ id: 'a', location: geoPoint(31.2312, 121.4737) });
  const list: BuriedSurprise[] = [withDist, spoilerSurprise({ id: 'b' }), spoilerSurprise({ id: 'c' })];

  const noLocation: NearHint[] = nearbyHints(list, undefined, '阿澈');
  assert.equal(noLocation.length, 3, '没定位也要提示（不是隐藏）');
  for (const hint of noLocation) {
    assert.equal(hint.distanceText, '位置未知');
    assert.equal(hint.distanceMeters, undefined, '没定位就不该有距离数字');
  }

  // 有定位时：有距离的排前面，且能正常分档
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const withLocation: NearHint[] = nearbyHints(list, origin, '阿澈');
  assert.equal(withLocation.length, 3);
  assert.equal(withLocation[0].distanceText, '就在附近几步', '≈89m 应该是最近的一档');
  assert.ok(withLocation[0].distanceMeters !== undefined);
  // 其余两颗（同一位置 31.2344）也应有距离
  for (let i = 0; i < withLocation.length; i += 1) {
    assert.notEqual(withLocation[i].distanceText, DISTANCE_UNKNOWN_TEXT);
  }
});

test('提示列表：计数文案与空状态 CTA（三端逐字一致）', (): void => {
  assert.equal(nearbyHintCountText(0), '这一带暂时没有');
  assert.equal(nearbyHintCountText(1), '1 个还没被找到');
  assert.equal(nearbyHintCountText(3), '3 个还没被找到');
  assert.equal(HINT_EMPTY_CTA, '有人在这儿留下第一张？埋一个 →');
  assert.equal(HINT_TITLE_SUFFIX, '有人留下一张照片');
  assert.equal(HINT_FOOTER, '线索要靠走近才会解锁 · 点这里开始找');
});

test('提示列表：Store 快照里就是可用的输入（三颗演示惊喜）', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snapshot = store.snapshot();
  assert.equal(snapshot.explorableSurprises.length, 3, '演示预置 3 颗待寻');
  const hints: NearHint[] = nearbyHints(
    snapshot.explorableSurprises,
    snapshot.lastKnownOrigin,
    snapshot.profile.name
  );
  assert.equal(hints.length, 3);
  for (const hint of hints) {
    assert.ok(hint.id.length > 0);
    assert.ok(hint.atmosphere.length > 0);
    assert.ok(hint.distanceText.length > 0);
  }
});

// ============================================================
// 22. 探寻页：三阶线索按距离解锁
// ============================================================

test('探寻：距离分三档解锁（起点 1 条 / 3×半径 2 条 / 半径内 3 条）', (): void => {
  const surprise: BuriedSurprise = spoilerSurprise({
    location: geoPoint(31.2304, 121.4737),
    hints: ['第一条', '第二条', '第三条']
  });

  // 1) 很近（≤60m）→ 全解锁 + 可拍
  const atDoor = seekClueState(surprise, geoPoint(31.2304, 121.4737 + 0.0002), false);
  assert.equal(atDoor.unlockedCount, 3);
  assert.equal(atDoor.inRange, true);
  assert.deepEqual(atDoor.lines, ['第一条', '第二条', '第三条']);
  assert.equal(atDoor.distanceText, '就在附近几步');

  // 2) 中距离（≤180m，>60m）→ 2 条
  const nearbyish = seekClueState(surprise, geoPoint(31.2313, 121.4737), false);
  assert.equal(nearbyish.unlockedCount, 2, '≈100m 应解锁 2 条');
  assert.equal(nearbyish.inRange, false);
  assert.equal(nearbyish.lines[2], LOCKED_CLUE_TEXT);
  assert.equal(nearbyish.lines[0], '第一条');

  // 3) 远（>180m）→ 只有第 1 条
  const farAway = seekClueState(surprise, geoPoint(31.2400, 121.4737), false);
  assert.equal(farAway.unlockedCount, 1, '≈1km 只剩第 1 条');
  assert.equal(farAway.lines[1], LOCKED_CLUE_TEXT);
  assert.equal(farAway.lines[2], LOCKED_CLUE_TEXT);
  assert.equal(farAway.inRange, false);
});

test('探寻：没定位时只解锁第 1 条，并明确说明（不假装解锁）', (): void => {
  const surprise: BuriedSurprise = spoilerSurprise({ hints: makeClues('叶子的反面比正面浅。') });
  const state = seekClueState(surprise, undefined, false);
  assert.equal(state.unlockedCount, 1);
  assert.equal(state.inRange, false);
  assert.equal(state.distanceMeters, undefined);
  assert.equal(state.distanceText, DISTANCE_UNKNOWN_TEXT);
  assert.equal(state.lines[1], LOCKED_CLUE_TEXT);
  assert.equal(state.lines[2], LOCKED_CLUE_TEXT);

  const lead: string = seekLeadText(state);
  assert.equal(lead, SEEK_NO_LOCATION_TEXT);
  assert.equal(SEEK_NO_LOCATION_TEXT, '拿不到定位，线索暂时解锁不了');
});

test('探寻：点「当作到了（演示）」全解锁，但必须标记 demoArrived', (): void => {
  const surprise: BuriedSurprise = spoilerSurprise({ hints: ['甲', '乙', '丙'] });
  const state = seekClueState(surprise, undefined, true);
  assert.equal(state.unlockedCount, 3);
  assert.equal(state.inRange, true);
  assert.equal(state.demoArrived, true, 'UI 必须能区分「真到了」和「演示」');
  assert.equal(seekLeadText(state), '演示：已当作你走到了这里。');
});

test('探寻：线索未解锁时不得泄露作者提示内容（只给占位文案）', (): void => {
  // 用真实的 makeClues() 结构：clue[0] 通用、clue[1] 作者提示、clue[2] 通用
  const authorHint: string = '往灯最暖的那扇窗走。';
  const clues: string[] = makeClues(authorHint);
  assert.equal(clues[0], '有人在这里放下了一张照片。先走近一点。', '第 1 条必须是通用句');
  assert.equal(clues[1], authorHint, '作者提示在第 2 条');
  const surprise: BuriedSurprise = spoilerSurprise({
    location: geoPoint(31.2304, 121.4737),
    hints: clues
  });
  const farAway = seekClueState(surprise, geoPoint(31.2400, 121.4737), false);
  const json: string = JSON.stringify(farAway);
  assert.equal(farAway.unlockedCount, 1, '1km 外只解锁第 1 条');
  assert.equal(json.indexOf('灯最暖') < 0, true, '作者提示（第 2 条）不得出现');
  assert.equal(json.indexOf('回声') < 0, true, '未解锁线索不得出现');
  assert.equal(json.indexOf('台阶') < 0, true, '未解锁线索不得出现');
  // 也不得出现区域名 / 照片
  assert.equal(json.indexOf(surprise.areaWord) < 0, true, '不得出现区域名');
  assert.equal(json.indexOf(surprise.photoUri) < 0, true, '不得出现照片 URI');
  assert.equal(json.indexOf(surprise.photoHash) < 0, true, '不得出现照片哈希');
  assert.equal(json.indexOf(String(surprise.location.latitude)) < 0, true, '不得出现坐标');
  // 保留的第 1 条是通用句，本身不含任何作者信息
  assert.equal(farAway.lines[0], clues[0]);
  assert.equal(farAway.lines[1], LOCKED_CLUE_TEXT);

  // 到达后才给全部线索（含作者提示）
  const atDoor = seekClueState(surprise, geoPoint(31.2304, 121.4737), false);
  assert.equal(atDoor.lines[1], authorHint);
  assert.equal(atDoor.lines[2], clues[2]);
});

test('探寻：半径可覆写（默认 60m，与苹果版一致）', (): void => {
  assert.equal(SURPRISE_RADIUS_METERS, 60);
  const surprise: BuriedSurprise = spoilerSurprise({ location: geoPoint(31.2304, 121.4737) });
  // 100 米：默认半径(60)下未到；半径 200 时算到了
  const far100 = geoPoint(31.2313, 121.4737);
  assert.equal(seekClueState(surprise, far100, false).inRange, false);
  assert.equal(seekClueState(surprise, far100, false, 200).inRange, true);
  assert.equal(seekClueState(surprise, far100, false, 200).unlockedCount, 3);
  // 非法半径回退默认
  assert.equal(seekClueState(surprise, far100, false, 0).inRange, false);
  assert.equal(seekClueState(surprise, far100, false, -5).inRange, false);
});

test('探寻：下一步文案（到了 / 还差多少米）', (): void => {
  const surprise: BuriedSurprise = spoilerSurprise({ location: geoPoint(31.2304, 121.4737) });
  const atDoor = seekClueState(surprise, geoPoint(31.2304, 121.4737), false);
  assert.equal(seekLeadText(atDoor), '你到了。抬手机，找到 TA 的角度。');

  const about150 = seekClueState(surprise, geoPoint(31.23175, 121.4737), false);
  assert.ok(about150.distanceMeters !== undefined);
  if (about150.distanceMeters !== undefined) {
    const gap = Math.round(about150.distanceMeters - SURPRISE_RADIUS_METERS);
    assert.equal(seekLeadText(about150), '再走近 ' + String(gap) + ' 米。');
  }
});

test('探寻（不变量）：makeClues 的第 1 条永远是通用句，作者提示只在第 2 条', (): void => {
  // 这条不变量是「起点即解锁第 1 条」安全的前提：
  // 如果哪天有人把作者提示挪到 index 0，1km 外就会直接看到答案。
  const generic: string = '有人在这里放下了一张照片。先走近一点。';
  const withHint: string[] = makeClues('往灯最暖的那扇窗走。');
  assert.equal(withHint.length, 3);
  assert.equal(withHint[0], generic, '第 1 条必须是通用句');
  assert.equal(withHint[1], '往灯最暖的那扇窗走。', '作者提示必须在第 2 条');
  assert.ok(withHint[2].length > 0);

  const noHint: string[] = makeClues(undefined);
  assert.equal(noHint[0], generic);
  assert.ok(noHint[1].length > 0, '没有作者提示也要有通用第 2 条');
  assert.equal(noHint[1].indexOf('灯最暖'), -1);

  const emptyHint: string[] = makeClues('');
  assert.equal(emptyHint[0], generic);
  assert.equal(emptyHint[1], '找到能把眼前的画面装进取景框的位置。');

  // 无论哪种，第 1 条都不含地名/照片信息
  for (const clues of [withHint, noHint, emptyHint]) {
    assert.equal(clues[0].indexOf('灯'), -1);
    assert.equal(clues[0].indexOf('窗'), -1);
  }
});

test('常量：探寻页文案与 Web v46 一致', (): void => {
  assert.equal(LOCKED_CLUE_TEXT, '再走近一点…');
  assert.equal(SEEK_NO_LOCATION_TEXT, '拿不到定位，线索暂时解锁不了');
  assert.equal(seekLeadText(seekClueState(spoilerSurprise(), undefined, false)), SEEK_NO_LOCATION_TEXT);
});

// ============================================================
// 新增（对齐 iOS 本轮）：时段 / 漫游 / 轨迹 / 回执 / 到达照片
// ============================================================

test('时段：小时 → 6 个档位、文案与图标对齐 iOS DayMoment', (): void => {
  assert.equal(momentAtHour(5), DayMoment.Dawn);
  assert.equal(momentAtHour(7), DayMoment.Dawn);
  assert.equal(momentAtHour(8), DayMoment.Morning);
  assert.equal(momentAtHour(11), DayMoment.Noon);
  assert.equal(momentAtHour(14), DayMoment.Afternoon);
  assert.equal(momentAtHour(17), DayMoment.Dusk);
  assert.equal(momentAtHour(20), DayMoment.Night);
  assert.equal(momentAtHour(3), DayMoment.Night);

  assert.equal(momentTitle(DayMoment.Dusk), '黄昏');
  assert.equal(momentBoxTitle(DayMoment.Dusk), '黄昏的盲盒');
  assert.equal(momentLine(DayMoment.Dusk), '天要暗下来，往有水和有光的地方走。');
  assert.equal(momentLine(DayMoment.Night), '夜里的城市只剩灯，去灯最好看的地方。');
  assert.equal(momentSymbol(DayMoment.Night), 'star_fill');
  assert.equal(momentEmoji(DayMoment.Night), '🌙');
  assert.equal(momentEmoji(DayMoment.Dawn), '🌅');
});

test('时段：权重偏置 黄昏偏水边 / 夜里避开公园（不硬排除）', (): void => {
  assert.equal(momentAffinity(DayMoment.Dusk, 'river'), 1.45);
  assert.equal(momentAffinity(DayMoment.Dusk, 'museum'), 0.45);
  assert.equal(momentAffinity(DayMoment.Night, 'park'), 0.45);
  assert.equal(momentAffinity(DayMoment.Night, 'viewpoint'), 1.45);
  assert.equal(momentAffinity(DayMoment.Morning, 'temple'), 1);
  // 时段偏好必须参与候选权重（否则「环境性盲盒」就是一句空话）
  const park: PoiCandidate = {
    id: 'p', name: '人民公园', latitude: 31.23, longitude: 121.47, category: 'park', source: 'osm'
  };
  const night: number = candidateWeight(park, Mood.Drift, 0, DayMoment.Night);
  const dusk: number = candidateWeight(park, Mood.Drift, 0, DayMoment.Dusk);
  assert.ok(night < dusk, '夜里的公园应比黄昏轻，实际 ' + String(night) + ' vs ' + String(dusk));
});

test('漫游：环带下限固定 10 公里，上限封顶 20 公里', (): void => {
  assert.equal(roamRange(0)[0], 10000);
  assert.equal(roamRange(0)[1], 16000);
  assert.equal(roamRange(1)[1], 18000);
  assert.equal(roamRange(2)[1], 20000);
  // 任何档位都不得低于 10 公里（否则就变成「能走过去却按开车流程」）
  assert.equal(roamRange(9)[0], 10000);
  // 任何档位都不得高于 20 公里（再远单程开车一小时，抽到也不会去）
  for (let relax = 0; relax <= 5; relax += 1) {
    assert.ok(roamRange(relax)[1] <= 20000, '上限必须 ≤ 20000');
    assert.ok(roamSearchRadius(relax) <= 20000, '搜索半径也不得超过 20 公里');
  }
  assert.ok(roamSearchRadius(0) >= 12000);
  assert.equal(ROAM_MAX_METERS, 20000, '会话层的漫游上限同步收紧');
});

test('漫游：会话 scope 落盘并可恢复；老存档按里程兜底', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  store.setScope(ExploreScope.Roam);
  assert.equal(store.snapshot().selectedScope, ExploreScope.Roam);

  const place: Place = {
    id: 'real-roam-1', name: '远处的地标', area: Area.Near, category: '公园', emoji: '🌳',
    rarity: Rarity.Rare, why: '', task: '', hints: [], mapPoint: { x: 0.5, y: 0.5 },
    radiusMeters: 1200, coordinate: { latitude: 31.30, longitude: 121.60 }, source: 'osm'
  };
  const started = store.startQuestWithPlace(
    place, { latitude: 31.2304, longitude: 121.4737 }, ExploreScope.Roam
  );
  assert.ok(started !== undefined);
  assert.equal(store.snapshot().session?.scope, ExploreScope.Roam);

  // 重启：session / selectedScope 都从存档恢复
  await initStore(kv, true);
  const rebooted = getStore();
  assert.equal(rebooted.snapshot().session?.scope, ExploreScope.Roam);
  assert.equal(rebooted.snapshot().selectedScope, ExploreScope.Roam);
});

test('轨迹：25 米内去抖、跨天必记、里程与格子统计', (): void => {
  const kv: MemoryKV = new MemoryKV();
  const track = new WalkTrackStore(kv);
  const base: GeoPoint = { latitude: 31.2304, longitude: 121.4737 };
  const day1: number = new Date(2026, 10, 10, 9, 0, 0).getTime();

  assert.equal(track.append(base, day1), true);
  // 10 米内同一天：不记（GPS 抖动不画毛线团）
  assert.equal(track.append({ latitude: 31.23045, longitude: 121.4737 }, day1 + 1000), false);
  // 40 米：记
  assert.equal(track.append(offset(base, 40, 90), day1 + 2000), true);
  // 跨天：即使很近也记（用来切分「这一天走过哪」）
  assert.equal(track.append(offset(base, 5, 90), day1 + 86400000), true);

  const stats = track.stats();
  assert.equal(stats.walkedDayCount, 2);
  // 40m + (40-5)m = 75m（GPS 抖动点没有计入）
  assert.ok(stats.totalMeters > 70 && stats.totalMeters < 80, '实际 ' + String(stats.totalMeters));
  assert.ok(stats.exploredCellCount >= 1);
  assert.equal(track.days().length, 2);

  // 落盘：重建后仍在
  const reloaded = new WalkTrackStore(kv);
  assert.equal(reloaded.allPoints().length, 3);
  reloaded.clear();
  assert.equal(reloaded.stats().isEmpty, true);
});

test('轨迹：抽稀保留首尾，亮度按新旧衰减到 0.22 下限', (): void => {
  const points: GeoPoint[] = [];
  for (let i = 0; i < 100; i += 1) {
    points.push({ latitude: 31.23 + i * 0.0001, longitude: 121.47 });
  }
  const simplified: GeoPoint[] = simplifyPoints(points, 10);
  assert.ok(simplified.length <= 11);
  assert.equal(simplified[0].latitude, points[0].latitude);
  assert.equal(simplified[simplified.length - 1].latitude, points[points.length - 1].latitude);
  assert.equal(trackOpacity(0), 0.9);
  assert.equal(trackOpacity(100), 0.22);
});

test('轨迹：长距离 GPS 跳跃拆成独立线段，不画虚假连接线', (): void => {
  const start: GeoPoint = geoPoint(31.2304, 121.4737);
  const points = [
    { ...start, time: 1000 },
    { ...offset(start, 80, 90), time: 2000 },
    { ...offset(start, 900, 90), time: 3000 },
    { ...offset(start, 980, 90), time: 4000 }
  ];
  assert.equal(MAX_TRACK_SEGMENT_GAP_METERS, 250);
  const segments = splitTrackSegments(points);
  assert.equal(segments.length, 2);
  assert.deepEqual(segments.map((segment) => segment.length), [2, 2]);

  const kv: MemoryKV = new MemoryKV();
  const track: WalkTrackStore = new WalkTrackStore(kv);
  track.append(start, 1000);
  track.append(offset(start, 500, 90), 2000);
  assert.equal(track.stats().totalMeters, 0, '断轨的直线距离不计入步行里程');
});

test('个人地图：本地投影保持经纬方向的真实比例', (): void => {
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  const east: GeoPoint = offset(origin, 100, 90);
  const north: GeoPoint = offset(origin, 100, 0);
  const projection = fitGeoProjection([origin, east, north], 320, 380);
  assert.ok(projection !== undefined);
  if (projection === undefined) return;
  const originPixel = projectGeoPoint(origin, projection);
  const eastPixel = projectGeoPoint(east, projection);
  const northPixel = projectGeoPoint(north, projection);
  const eastPixels: number = Math.abs(eastPixel.x - originPixel.x);
  const northPixels: number = Math.abs(northPixel.y - originPixel.y);
  assert.ok(Math.abs(eastPixels - northPixels) / Math.max(eastPixels, northPixels) < 0.03);
  assert.ok(eastPixel.x > originPixel.x);
  assert.ok(northPixel.y < originPixel.y);
});

test('定位：丢弃低精度与单次跳点，稳定后快速恢复并平滑更新', (): void => {
  const filter: WalkingFixFilter = new WalkingFixFilter();
  const origin: GeoPoint = geoPoint(31.2304, 121.4737);
  assert.equal(MAX_WALKING_FIX_ACCURACY_METERS, 50);
  assert.equal(filter.accept(origin, 65, 1000), undefined, '低精度定位不进入导航');
  assert.deepEqual(filter.accept(origin, 8, 2000), origin);
  assert.equal(filter.accept(offset(origin, 1200, 90), 8, 3000), undefined, '单次跳点被拒绝');
  const recovered: GeoPoint | undefined =
    filter.accept(offset(origin, 1202, 90), 8, 4000);
  assert.ok(recovered !== undefined, '连续一致的新定位用于恢复');
  if (recovered !== undefined) {
    assert.ok(distance(origin, recovered) > 1100, '恢复后不能永久卡在旧位置');
  }

  const smoothingFilter: WalkingFixFilter = new WalkingFixFilter();
  smoothingFilter.accept(origin, 5, 1000);
  const measured: GeoPoint = offset(origin, 10, 90);
  const smoothed: GeoPoint | undefined = smoothingFilter.accept(measured, 5, 3000);
  assert.ok(smoothed !== undefined);
  if (smoothed !== undefined) {
    const smoothedMeters: number = distance(origin, smoothed);
    assert.ok(smoothedMeters > 7 && smoothedMeters < 10, '平滑要降噪但不明显拖慢位置响应');
  }
});

test('回执：合并保留本地已读、新条目才算 hasNew、标记已读后清零', (): void => {
  const kv: MemoryKV = new MemoryKV();
  const store = new SurpriseReceiptStore(kv);
  const now: number = Date.now();
  const first: SurpriseReceipt = {
    id: 's1', areaLabel: '鼓楼 · 巷口', finderName: '小满', foundAt: now - 1000
  };
  const merged = store.merge([first]);
  assert.equal(merged.hasNew, true);
  assert.equal(store.unreadCount(), 1);
  assert.equal(store.latestUnread()?.id, 's1');

  // 同一条再来一次：不重复插、不算新
  const again = store.merge([first]);
  assert.equal(again.hasNew, false);
  assert.equal(again.list.length, 1);

  // 标记已读：红点熄灭
  store.markAllRead(now);
  assert.equal(store.unreadCount(), 0);

  // 已有条目只更新寻者，不改已读状态
  const updated: SurpriseReceipt = {
    id: 's1', areaLabel: '鼓楼 · 巷口', finderName: '阿岛', foundAt: now
  };
  const after = store.merge([updated]);
  assert.equal(after.list[0].finderName, '阿岛');
  assert.equal(after.list[0].readAt, now);
  assert.equal(store.unreadCount(), 0);

  // 落盘
  const reloaded = new SurpriseReceiptStore(kv);
  assert.equal(reloaded.all().length, 1);
});

test('回执：Store 收到回执后把本机惊喜标成「被找到」，入口有未读数', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  const buriedValue: BuriedSurprise | undefined = store.burySurprise(buryParams());
  if (buriedValue === undefined) throw new Error('埋惊喜失败');
  const buried: BuriedSurprise = buriedValue;
  const now: number = Date.now();
  const isNew = store.applyReceipts([{
    id: buried.id, areaLabel: '附近', finderName: '小满', foundAt: now
  }]);
  assert.equal(isNew, true);
  const snapshot = store.snapshot();
  assert.equal(snapshot.unreadReceiptCount, 1);
  assert.equal(snapshot.receipts.length, 1);
  const mine = snapshot.mySurprises.filter((item: BuriedSurprise): boolean => item.id === buried.id);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].found, true);
  assert.equal(mine[0].finderName, '小满');

  store.markReceiptsRead(now);
  assert.equal(store.snapshot().unreadReceiptCount, 0);
});

test('到达照片：挂到卡片上、可重拍覆盖、随存档与技术无关地读回', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  const place: Place = {
    id: 'real-photo-1', name: '某处', area: Area.Near, category: '广场', emoji: '⛲️',
    rarity: Rarity.Common, why: '', task: '', hints: [], mapPoint: { x: 0.5, y: 0.5 },
    radiusMeters: 800, coordinate: { latitude: 31.231, longitude: 121.474 }, source: 'osm'
  };
  store.startQuestWithPlace(place, { latitude: 31.23, longitude: 121.47 });
  store.arriveNow();
  const collected = store.collectCurrentPlace();
  assert.ok(collected !== undefined, '到达到后应能收录');

  store.attachCardPhoto(place.id, '/sandbox/photo-1.jpg');
  const firstPhoto = store.cardPhoto(place.id);
  if (firstPhoto === undefined) throw new Error('照片没挂上');
  assert.equal(firstPhoto.local, '/sandbox/photo-1.jpg');

  // 重拍 + 上传：远端路径也写进卡片
  store.attachCardPhoto(place.id, '/sandbox/photo-2.jpg', '/api/photos/' + place.id);
  const secondPhoto = store.cardPhoto(place.id);
  if (secondPhoto === undefined) throw new Error('照片没挂上');
  assert.equal(secondPhoto.local, '/sandbox/photo-2.jpg');
  assert.equal(secondPhoto.remote, '/api/photos/' + place.id);

  // 重启后仍在
  await initStore(kv, true);
  const reloaded = getStore().cardPhoto(place.id);
  if (reloaded === undefined) throw new Error('重启后照片丢了');
  assert.equal(reloaded.remote, '/api/photos/' + place.id);
});

test('远端惊喜：只接受服务端给的字段（不含照片/正文），带设备标识与 Cookie', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  let seenHeader: Record<string, string> = {};
  let seenUrl: string = '';
  const client: HttpClient = {
    request: async (request: HttpRequest): Promise<HttpResponse> => {
      seenHeader = request.headers === undefined ? {} : request.headers;
      seenUrl = request.url;
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          items: [{
            id: 'remote-1',
            authorEmoji: '🐱',
            areaLabel: '静安 · 街角',
            clues: ['a', 'b', 'c'],
            location: { lat: 31.232, lon: 121.474 },
            radiusMeters: 60,
            createdAt: 1763000000000,
            photoData: 'data:image/jpeg;base64,xxx',
            message: '不该出现在列表里'
          }]
        }),
        headers: {}
      };
    }
  };
  const config: AccountConfig = { baseUrl: 'https://xqlounge.top', cookie: 'wa_uid=abc' };
  const result = await fetchNearbySurprises(
    client, config, kv, { latitude: 31.2304, longitude: 121.4737 }, 5000
  );
  assert.equal(result.ok, true);
  assert.equal(result.surprises.length, 1);
  const remote: BuriedSurprise = result.surprises[0];
  assert.equal(remote.isRemote, true);
  assert.equal(remote.photoUri, '');
  assert.equal(remote.message, undefined, '列表接口不返回正文');
  assert.equal(remote.hints.length, 3);
  assert.ok(seenUrl.indexOf('/api/surprises?lat=') >= 0);
  assert.equal(seenHeader['X-WA-Device'] !== undefined, true);
  assert.equal(seenHeader['Cookie'], 'wa_uid=abc');

  // 设备标识稳定（同一 KV 每次一样，且不含个人信息）
  const device: string = readDeviceID(kv);
  assert.equal(readDeviceID(kv), device);
  assert.equal(device.length, 32);
});

test('回执接口：只把 status=found 转成回执，其余（waiting）忽略', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  const client: HttpClient = {
    request: async (request: HttpRequest): Promise<HttpResponse> => {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          items: [
            { id: 'a', status: 'found', finderName: '小满', foundAt: 1763000000000, areaLabel: '鼓楼' },
            { id: 'b', status: 'waiting', finderName: '', foundAt: 0, areaLabel: '鼓楼' }
          ]
        }),
        headers: {}
      };
    }
  };
  const receipts = await fetchMySurpriseReceipts(client, { baseUrl: 'https://xqlounge.top' }, kv);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].id, 'a');
  assert.equal(receipts[0].finderName, '小满');
});

test('清除数据：reset 后卡片/成就/惊喜/回执/轨迹全部清空', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  store.burySurprise(buryParams());
  const before = store.snapshot();
  assert.ok(before.mySurprises.length > 0);
  store.reset(Date.now());
  const after = store.snapshot();
  assert.equal(after.profile.cards.length, 0);
  assert.equal(after.mySurprises.length, 0);
  assert.equal(after.unreadReceiptCount, 0);
  assert.equal(after.profile.xp, 0);
});

test('埋惊喜：一句话与半径落盘，isMine 标记让改名后仍认得自己埋的', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  const params: BuryParams = buryParams();
  params.message = '这张是我在等一杯咖啡时拍的。';
  params.radiusMeters = 60;
  const buried: BuriedSurprise | undefined = store.burySurprise(params);
  if (buried === undefined) throw new Error('埋惊喜失败');
  assert.equal(buried.message, '这张是我在等一杯咖啡时拍的。');
  assert.equal(buried.radiusMeters, 60);
  assert.equal(buried.isMine, true);
  assert.equal(buried.isUploaded, false);

  // 重启后仍在（含扩展字段）
  await initStore(kv, true);
  const reloaded = getStore().snapshot().mySurprises;
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].message, '这张是我在等一杯咖啡时拍的。');
  assert.equal(reloaded[0].isMine, true);
});

test('寻惊喜：先拍后看 —— 本机有作者哈希走真实比对，远端没有则走演示相似度', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  const buried: BuriedSurprise | undefined = store.burySurprise(buryParams());
  if (buried === undefined) throw new Error('埋惊喜失败');
  // 本机埋的：store 能给出作者哈希（UI 不直接读剧透字段）
  const hash: string = store.surprisePhotoHash(buried.id);
  assert.equal(hash, '6f4b1d2a9c3e8057');
  // 同一张图比对 = 1.0
  const same = similarity(hash, '6f4b1d2a9c3e8057');
  assert.ok(same > 0.99);

  // 远端惊喜：没有作者原图/哈希 → 演示相似度在 0.55…0.92
  const demo: number = demoSimilarity('a1c07f3e5b2d9944');
  assert.ok(demo >= 0.55 && demo <= 0.92, '实际 ' + String(demo));
  assert.ok(demoSimilarity('a1c07f3e5b2d9944') === demo, '同一张图结果稳定');
  assert.equal(demoSimilarity('a1c07f3e5b2d9944') === demoSimilarity('0000000000000001'), false);
});

test('寻惊喜：达标结算后可从「我找到的」看到，并记下复刻照片', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store = getStore();
  // 演示数据里有别人埋的惊喜（river 一带 320/540/760m）
  const target: BuriedSurprise = store.snapshot().explorableSurprises[0];
  const result = store.completeSurpriseFind(target.id, 0.9);
  if (result === undefined) throw new Error('结算失败');
  assert.equal(result.passed, true);
  store.setSurpriseFinderPhoto(target.id, '/sandbox/finder.jpg');
  const found = store.snapshot().foundSurprises;
  assert.equal(found.length, 1);
  assert.equal(found[0].id, target.id);
  assert.equal(found[0].finderPhotoUri, '/sandbox/finder.jpg');
});

// ============================================================
// 23. 疆域与爵位（docs/territory.md，对齐 Web territory.js）
// ============================================================

/** 造一个约 1km × 1km 的正方形（4 个角） */
function squareKm(): GeoPoint[] {
  const points: GeoPoint[] = [
    geoPoint(31.2304, 121.4737),
    geoPoint(31.2304, 121.4845),
    geoPoint(31.2394, 121.4845),
    geoPoint(31.2394, 121.4737)
  ];
  return points;
}

test('疆域：爵位表 8 档，文案与色值逐字/逐值对齐 docs', (): void => {
  assert.equal(TERRITORY_RANKS.length, 8);
  const expected: string[][] = [
    ['commoner', '民', '白身', '0', '#9CA3AF', '还没有自己的疆域'],
    ['shi', '士', '士', '0.05', '#64748B', '初立门户，方寸之地'],
    ['nan', '男', '男爵', '0.3', '#0EA5E9', '一街一巷，始有封地'],
    ['zi', '子', '子爵', '1.2', '#14B8A6', '数坊之间，渐成版图'],
    ['bo', '伯', '伯爵', '4', '#5B6CFF', '半城风物，已在掌中'],
    ['hou', '侯', '侯爵', '12', '#8B5CF6', '纵横十余里，一方之望'],
    ['gong', '公', '公爵', '30', '#F59E0B', '半壁城池，位极人臣'],
    ['wang', '王', '王', '80', '#EF4444', '一城之主，疆域无出其右']
  ];
  for (let i = 0; i < expected.length; i += 1) {
    const rank = TERRITORY_RANKS[i];
    assert.equal(rank.key, expected[i][0], '第 ' + String(i) + ' 档 key');
    assert.equal(rank.seal, expected[i][1], rank.key + ' 印章');
    assert.equal(rank.title, expected[i][2], rank.key + ' 名称');
    assert.equal(String(rank.thresholdKm2), expected[i][3], rank.key + ' 门槛');
    assert.equal(rank.color, expected[i][4], rank.key + ' 色值');
    assert.equal(rank.desc, expected[i][5], rank.key + ' 释义');
    assert.equal(rank.order, i, rank.key + ' 序号');
  }
  // 门槛严格递增
  for (let i = 1; i < TERRITORY_RANKS.length; i += 1) {
    assert.ok(TERRITORY_RANKS[i].thresholdKm2 > TERRITORY_RANKS[i - 1].thresholdKm2,
      '门槛必须严格递增：' + TERRITORY_RANKS[i].key);
  }
  assert.equal(rankByKey('zi').title, '子爵');
  assert.equal(rankByKey('不存在').title, '白身', '未知 key 回退白身');
});

test('疆域：共线容差常量 0.5 m²（Web 踩过的浮点坑）', (): void => {
  assert.equal(COLLINEAR_EPS_M2, 0.5);
});

test('疆域：正方形凸包面积 ≈ 1 km²（4 个顶点，内部点被剔除）', (): void => {
  const points: GeoPoint[] = squareKm();
  // 中心点（应被凸包剔除）
  points.push(geoPoint(31.2349, 121.4791));
  // 边上一点（应被剔除）
  points.push(geoPoint(31.2304, 121.4791));

  const stats: TerritoryStats = territoryStats(points);
  assert.equal(stats.pointCount, 6, '合法点都计入 pointCount');
  assert.equal(stats.hullPointCount, 4, '内部点 + 边上点都应被凸包剔除');
  // 约 1.02 km²（1.03km × 1.0km，等距圆柱近似）
  assert.ok(Math.abs(stats.areaKm2 - 1.0) < 0.06, '面积应约 1 km²，实测 ' + stats.areaKm2.toFixed(4));
  assert.ok(stats.spanM > 1300 && stats.spanM < 1550, '跨度约 1.4 km，实测 ' + stats.spanM.toFixed(0));
  assert.equal(stats.hull.length, 4);
});

test('疆域：共线点不产生面积（容差生效，不出现退化细三角）', (): void => {
  // 三个严格共线的点
  const collinear: GeoPoint[] = [
    geoPoint(31.2304, 121.4737),
    geoPoint(31.2304, 121.4837),
    geoPoint(31.2304, 121.4937)
  ];
  const stats: TerritoryStats = territoryStats(collinear);
  assert.equal(stats.areaM2, 0, '共线面积必须为 0');
  assert.equal(stats.areaKm2, 0);
  assert.ok(stats.hullPointCount <= 2, '共线时凸包只剩 2 个端点，实测 ' + String(stats.hullPointCount));

  // 注意容差作用在**叉积**上（叉积 = 2 × 三角形面积），
  // 所以能保留的最小三角形面积约 0.25 m² —— 这是 Web prototype/web/territory.js 的原样行为。
  //
  // 退化三角：底边 0.857 米、高 0.09 米 → 叉积 ≈ 0.077 m² ≤ 0.5 → 应被吃成共线
  const degenerate: GeoPoint[] = [
    geoPoint(31.2304, 121.4737),
    geoPoint(31.2304, 121.4737090),   // 东移约 0.857 米
    geoPoint(31.2304008, 121.4737)    // 北移约 0.088 米（叉积 ≈ 0.076 m²）
  ];
  const degenerateStats: TerritoryStats = territoryStats(degenerate);
  assert.ok(degenerateStats.hullPointCount <= 2,
    '退化三角应被容差吃成共线，实测 hull=' + String(degenerateStats.hullPointCount));
  assert.equal(degenerateStats.areaM2, 0, '退化三角面积必须为 0，实测 ' + degenerateStats.areaM2.toFixed(4));

  // 同样底边，高 0.6 米 → 叉积 ≈ 0.514 m² > 0.5 → 刚好越过容差，面积保留（≈ 0.257 m²）
  const tiny: GeoPoint[] = [
    geoPoint(31.2304, 121.4737),
    geoPoint(31.2304, 121.4737090),
    geoPoint(31.2304053, 121.4737)    // 北移约 0.586 米
  ];
  const tinyStats: TerritoryStats = territoryStats(tiny);
  assert.ok(tinyStats.areaM2 > 0.15 && tinyStats.areaM2 < 0.5,
    '刚好越过容差的三角应保留面积，实测 ' + tinyStats.areaM2.toFixed(4));

  // 真正有面积的三角：底边 951 米、高 30 米 → 面积 ≈ 14300 m²，必须完整保留
  const real: GeoPoint[] = [
    geoPoint(31.2304, 121.4737),
    geoPoint(31.2304, 121.4837),
    geoPoint(31.23067, 121.4737)
  ];
  const realStats: TerritoryStats = territoryStats(real);
  assert.ok(realStats.areaM2 > 10000, '真三角形面积必须保留，实测 ' + realStats.areaM2.toFixed(1));
});

test('疆域：点数 < 3 → 面积 0、无凸包', (): void => {
  assert.equal(territoryStats([]).areaM2, 0);
  assert.equal(territoryStats([]).hullPointCount, 0);
  assert.equal(territoryStats([geoPoint(31.23, 121.47)]).areaM2, 0);
  assert.equal(territoryStats([geoPoint(31.23, 121.47)]).pointCount, 1);

  const two: GeoPoint[] = [geoPoint(31.23, 121.47), geoPoint(31.24, 121.48)];
  const twoStats: TerritoryStats = territoryStats(two);
  assert.equal(twoStats.pointCount, 2);
  assert.equal(twoStats.areaM2, 0);
  assert.equal(twoStats.hullPointCount, 0, '两点不构成面积');
  assert.equal(twoStats.spanM, 0, '点数 < 3 时跨度为 0（与 Web 一致）');
});

test('疆域：非法坐标被过滤', (): void => {
  const dirty: GeoPoint[] = [
    geoPoint(31.2304, 121.4737),
    geoPoint(31.2304, 121.4845),
    geoPoint(31.2394, 121.4845),
    geoPoint(NaN, 121.4737),
    geoPoint(31.23, Infinity),
    geoPoint(91, 121.47),      // 纬度越界
    geoPoint(31.23, 181)       // 经度越界
  ];
  const stats: TerritoryStats = territoryStats(dirty);
  assert.equal(stats.pointCount, 3, '只有 3 个合法点（NaN / Infinity / 越界全被丢弃）');
  assert.ok(stats.areaKm2 > 0.4, '3 个合法点构成直角三角形，应有面积，实测 ' + stats.areaKm2.toFixed(3));

  assert.equal(isValidCoordinate(undefined), false);
  assert.equal(isValidCoordinate(geoPoint(0, 0)), true);
  assert.equal(isValidCoordinate(geoPoint(NaN, 0)), false);
  assert.equal(isValidCoordinate(geoPoint(91, 0)), false);
  assert.equal(isValidCoordinate(geoPoint(0, -181)), false);

  // 全是非法坐标 → 无疆域
  const allBad: GeoPoint[] = [geoPoint(NaN, NaN), geoPoint(95, 0), geoPoint(0, 200)];
  assert.equal(territoryStats(allBad).pointCount, 0);
  assert.equal(territoryStats(allBad).areaM2, 0);
});

test('疆域：爵位边界值（0 / 0.05 / 0.3 / 1.2 / 4 / 12 / 30 / 80）', (): void => {
  // 门槛处刚好晋级（>= 判定）
  assert.equal(territoryRank(0).rank.key, 'commoner');
  assert.equal(territoryRank(0.049).rank.key, 'commoner');
  assert.equal(territoryRank(0.05).rank.key, 'shi', '刚好 0.05 → 士');
  assert.equal(territoryRank(0.3).rank.key, 'nan');
  assert.equal(territoryRank(1.2).rank.key, 'zi');
  assert.equal(territoryRank(4).rank.key, 'bo');
  assert.equal(territoryRank(12).rank.key, 'hou');
  assert.equal(territoryRank(30).rank.key, 'gong');
  assert.equal(territoryRank(80).rank.key, 'wang');
  assert.equal(territoryRank(9999).rank.key, 'wang', '超过最高档仍是王');
  // 负数 / NaN → 白身
  assert.equal(territoryRank(-1).rank.key, 'commoner');
  assert.equal(territoryRank(NaN).rank.key, 'commoner');
});

test('疆域：进度与「再扩 X 晋 Y」', (): void => {
  // 0.3 到 1.2 之间：0.75 → progress = (0.75-0.3)/(1.2-0.3) = 0.5
  const mid: TerritoryRankResult = territoryRank(0.75);
  assert.equal(mid.rank.key, 'nan');
  assert.equal(mid.next === undefined ? '' : mid.next.key, 'zi');
  assert.ok(Math.abs(mid.progress - 0.5) < 0.001, '进度应 0.5，实测 ' + mid.progress.toFixed(4));
  assert.ok(Math.abs(mid.toNextKm2 - 0.45) < 0.001, '还差 0.45，实测 ' + mid.toNextKm2.toFixed(4));
  assert.equal(progressCopy(mid), '再扩 0.45 km² 晋 子爵');

  // 最高档：progress=1，next undefined，toNext=0
  const top: TerritoryRankResult = territoryRank(100);
  assert.equal(top.rank.key, 'wang');
  assert.equal(top.next, undefined);
  assert.equal(top.progress, 1);
  assert.equal(top.toNextKm2, 0);
  assert.equal(progressCopy(top), '已是最高爵位');

  // 白身：0 → progress 0，还差 0.05
  const zero: TerritoryRankResult = territoryRank(0);
  assert.equal(zero.progress, 0);
  assert.ok(Math.abs(zero.toNextKm2 - 0.05) < 1e-9);
  // 0.05 km² ≥ 0.01 km² → 走 km² 分支（2 位小数），不是 m²
  assert.equal(progressCopy(zero), '再扩 0.05 km² 晋 士');

  // areaKm2 会被夹到 0（负数）
  assert.equal(territoryRank(-5).areaKm2, 0);
});

test('疆域：面积格式化四档', (): void => {
  assert.equal(formatTerritoryArea(0), '0 m²');
  assert.equal(formatTerritoryArea(-1), '0 m²');
  assert.equal(formatTerritoryArea(NaN), '0 m²');
  // < 0.01 km² → 平方米
  assert.equal(formatTerritoryArea(0.0000123), '12 m²');
  assert.equal(formatTerritoryArea(0.009), '9000 m²');
  // 0.01 ≤ a < 1 → 2 位小数
  assert.equal(formatTerritoryArea(0.0123), '0.01 km²');
  assert.equal(formatTerritoryArea(0.5), '0.50 km²');
  // 1 ≤ a < 100 → 1 位小数
  assert.equal(formatTerritoryArea(1.0227), '1.0 km²');
  assert.equal(formatTerritoryArea(99.9), '99.9 km²');
  // ≥ 100 → 取整
  assert.equal(formatTerritoryArea(100), '100 km²');
  assert.equal(formatTerritoryArea(123.6), '124 km²');
  // 跨度
  assert.equal(formatTerritorySpan(0), '0 m');
  assert.equal(formatTerritorySpan(999), '999 m');
  assert.equal(formatTerritorySpan(1431), '1.4 km');
});

test('疆域：封号 / 点数不足文案 / 数据行标签', (): void => {
  assert.equal(fiefTitle(TERRITORY_RANKS[3]), '子爵');
  assert.equal(fiefTitle(TERRITORY_RANKS[3], '金陵'), '金陵 · 子爵');
  assert.equal(fiefTitle(TERRITORY_RANKS[3], ''), '子爵');

  assert.equal(MIN_POINTS_FOR_TERRITORY, 3);
  assert.equal(needMorePointsCopy(0), '再开 3 个盲盒就能围出你的第一块疆域');
  assert.equal(needMorePointsCopy(1), '再开 2 个盲盒就能围出你的第一块疆域');
  assert.equal(needMorePointsCopy(2), '再开 1 个盲盒就能围出你的第一块疆域');
  assert.equal(NEED_MORE_POINTS_HINT, '至少 3 个真实地点才能围成一片地');
  assert.deepEqual(TERRITORY_METRIC_LABELS, ['疆域面积', '占领地点', '最长跨度']);
});

test('疆域：投影以平均纬度为基准（城市尺度误差极小）', (): void => {
  const points: GeoPoint[] = squareKm();
  const flat = projectMeters(points);
  assert.equal(flat.length, 4);
  assert.equal(flat[0].x, 0, 'origin 是第一个点，x=0');
  assert.equal(flat[0].y, 0, 'origin 是第一个点，y=0');
  // 第二点同纬度往东 → x>0, y≈0
  assert.ok(flat[1].x > 1000 && flat[1].x < 1100, '东移约 1.03km，实测 ' + flat[1].x.toFixed(0));
  assert.ok(Math.abs(flat[1].y) < 0.001);
  // 第三点在北 → y>0
  assert.ok(flat[2].y > 990 && flat[2].y < 1010, '北移约 1.0km，实测 ' + flat[2].y.toFixed(0));
  // 单位：米（不是度）
  assert.ok(flat[3].x < 1, '第四点经度与 origin 相同 → x≈0');
});

test('疆域：凸包逆时针且首尾不重复', (): void => {
  const flat = projectMeters(squareKm());
  const hull = convexHull(flat);
  assert.equal(hull.length, 4, '正方形 4 个顶点');
  // 逆时针：连续三点叉积 > 0
  for (let i = 0; i < hull.length; i += 1) {
    const o = hull[i];
    const a = hull[(i + 1) % hull.length];
    const b = hull[(i + 2) % hull.length];
    const cross = (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    assert.ok(cross > 0, '第 ' + String(i) + ' 个顶点应左转（逆时针），实测 ' + cross.toFixed(2));
  }
  assert.equal(hull[0].x === hull[hull.length - 1].x && hull[0].y === hull[hull.length - 1].y, false,
    '首尾不应重复');
  assert.equal(polygonAreaM2([]), 0);
  assert.equal(polygonAreaM2(hull), polygonAreaM2(hull), '纯函数可重复调用');
});

test('疆域：只统计真实来源 + 有坐标的地点（内置演示地点被排除）', (): void => {
  assert.equal(isRealPlaceSourceForTerritory('curated'), true);
  assert.equal(isRealPlaceSourceForTerritory('osm'), true);
  assert.equal(isRealPlaceSourceForTerritory('wikipedia'), true);
  assert.equal(isRealPlaceSourceForTerritory('amap'), true);
  assert.equal(isRealPlaceSourceForTerritory('baidu'), true);
  assert.equal(isRealPlaceSourceForTerritory('wiki'), true);
  assert.equal(isRealPlaceSourceForTerritory('catalog'), false, '内置演示地点不计入疆域');
  assert.equal(isRealPlaceSourceForTerritory('manual'), false);
  assert.equal(isRealPlaceSourceForTerritory(''), false);

  const places: Place[] = [
    {
      id: 'real-1', name: '静安公园', area: Area.Near, category: '公园', emoji: '🌳',
      rarity: Rarity.Common, why: '', task: '', hints: ['一', '二', '三'],
      mapPoint: { x: 0.5, y: 0.5 }, radiusMeters: 1000,
      coordinate: geoPoint(31.2304, 121.4737), source: 'osm'
    },
    {
      id: 'real-2', name: '人民广场', area: Area.Near, category: '广场', emoji: '⛲️',
      rarity: Rarity.Common, why: '', task: '', hints: ['一', '二', '三'],
      mapPoint: { x: 0.5, y: 0.5 }, radiusMeters: 1000,
      coordinate: geoPoint(31.2304, 121.4845), source: 'amap'
    },
    {
      id: 'real-3', name: '上海博物馆', area: Area.OldTown, category: '博物馆', emoji: '🖼️',
      rarity: Rarity.Rare, why: '', task: '', hints: ['一', '二', '三'],
      mapPoint: { x: 0.5, y: 0.5 }, radiusMeters: 1000,
      coordinate: geoPoint(31.2394, 121.4845), source: 'wiki'
    },
    {
      id: 'demo-1', name: '旧码头边的石阶', area: Area.River, category: '石阶', emoji: '🪜',
      rarity: Rarity.Rare, why: '', task: '', hints: ['一', '二', '三'],
      mapPoint: { x: 0.2, y: 0.4 }, radiusMeters: 1200, source: 'catalog'
    }
  ];

  const points: GeoPoint[] = occupiedPoints(
    ['real-1', 'real-2', 'real-3', 'demo-1'], places
  );
  assert.equal(points.length, 3, '只取 3 个真实来源的点（demo-1 无坐标被排除）');

  const stats: TerritoryStats = territoryFromCards(
    ['real-1', 'real-2', 'real-3', 'demo-1'], places
  );
  assert.equal(stats.pointCount, 3);
  assert.ok(stats.areaKm2 > 0.4, '三点应围出面积');
  assert.equal(territoryFromCards(['demo-1'], places).areaM2, 0, '只有演示地点 → 无疆域');
  assert.equal(territoryFromCards([], places).areaM2, 0);
});

test('疆域：真实来源白名单比 store 更宽（含 wikipedia 历史别名）', async (): Promise<void> => {
  // 两个白名单是分开维护的：store 只放行 wiki，territory 额外放行 wikipedia。
  // 这里显式断言差异，避免以后有人「统一」它们时悄悄丢历史数据。
  const { isRealPlaceSource: storeWhitelist } = await import('../entry/src/main/ets/core/store');
  assert.equal(storeWhitelist('wikipedia'), false, 'store 白名单不含 wikipedia');
  assert.equal(isRealPlaceSourceForTerritory('wikipedia'), true, '疆域白名单含 wikipedia');
  // 其余六个来源两边一致
  const common: string[] = ['curated', 'osm', 'amap', 'baidu', 'wiki'];
  for (const source of common) {
    assert.equal(storeWhitelist(source), true, source + ' 两边都应放行');
    assert.equal(isRealPlaceSourceForTerritory(source), true, source + ' 庭域应放行');
  }
  assert.equal(storeWhitelist('catalog'), false);
  assert.equal(isRealPlaceSourceForTerritory('catalog'), false);
});

test('疆域：凸包顶点能还原成经纬度（地图叠加用，往返误差 < 1 米）', (): void => {
  const points: GeoPoint[] = squareKm();
  const stats: TerritoryStats = territoryStats(points);
  const back: GeoPoint[] = hullToGeoPoints(stats.hull, points);
  assert.equal(back.length, stats.hullPointCount, '顶点数一致');

  // 每个还原点都应匹配某个原始点（同一批点，误差在米级）
  for (let i = 0; i < back.length; i += 1) {
    let bestMeters: number = Infinity;
    for (let j = 0; j < points.length; j += 1) {
      const dLat: number = (back[i].latitude - points[j].latitude) * 110540;
      const dLon: number = (back[i].longitude - points[j].longitude) * 111320 *
        Math.cos(31.2304 * Math.PI / 180);
      const d: number = Math.sqrt(dLat * dLat + dLon * dLon);
      if (d < bestMeters) bestMeters = d;
    }
    assert.ok(bestMeters < 1, '还原误差应 < 1 米，实测 ' + bestMeters.toFixed(3));
  }

  // 空输入
  assert.equal(hullToGeoPoints([], points).length, 0);
  assert.equal(hullToGeoPoints(stats.hull, []).length, 0);
});

test('疆域：Store 快照里内置演示地点全覆盖 → 默认无疆域（不造假）', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snapshot = store.snapshot();
  const placeIDs: string[] = snapshot.profile.cards.map((card: PlaceCard): string => card.placeID);
  assert.ok(placeIDs.length > 0, '演示态有已收集卡片');

  const stats: TerritoryStats = territoryFromCards(placeIDs, snapshot.places);
  // 演示卡片全是内置地点（source = catalog，无坐标）→ 疆域为 0
  assert.equal(stats.areaM2, 0, '演示地点不该围出疆域');
  assert.equal(stats.hullPointCount, 0);
  assert.equal(territoryRank(0).rank.key, 'commoner');
  assert.equal(emptyTerritory(0).areaKm2, 0);
});

// ============================================================
// 24. 疆域分享卡布局（core/sharecard.ts）
// ============================================================

test('分享卡：720×960，印章/标题/数据/页脚都在画布内', (): void => {
  const pts: GeoPoint[] = squareKm();
  const stats: TerritoryStats = territoryStats(pts);
  const rank = territoryRank(stats.areaKm2);
  const layout: ShareCardLayout = shareCardLayout(stats, rank, 1763000000000);

  assert.equal(layout.width, CARD_WIDTH);
  assert.equal(layout.height, CARD_HEIGHT);
  assert.equal(CARD_WIDTH, 720);
  assert.equal(CARD_HEIGHT, 960);

  // 印章圆完整在画布内
  assert.ok(layout.sealX - layout.sealRadius >= 0);
  assert.ok(layout.sealY - layout.sealRadius >= 0);
  assert.ok(layout.sealX + layout.sealRadius <= layout.width);
  assert.ok(layout.sealY + layout.sealRadius <= layout.height);

  // 文案与爵位一致
  assert.equal(layout.seal, rank.rank.seal);
  assert.equal(layout.title, rank.rank.title);
  assert.equal(layout.desc, rank.rank.desc);
  assert.equal(layout.color, rank.rank.color);

  // 所有元素纵向有序（色带 → 印章 → 标题 → 释义 → 图形 → 数据 → 页脚）
  assert.ok(layout.sealY < layout.titleY);
  assert.ok(layout.titleY < layout.descY);
  assert.ok(layout.descY < MAP_TOP);
  assert.ok(MAP_TOP + MAP_SIZE < layout.stats[0].y);
  assert.ok(layout.stats[0].y < layout.footerY);
  assert.ok(layout.footerY <= CARD_HEIGHT);
});

test('分享卡：三项数据文案取自 formatTerritoryArea / 跨度，三等分居中', (): void => {
  const pts: GeoPoint[] = squareKm();
  const stats: TerritoryStats = territoryStats(pts);
  const layout: ShareCardLayout = shareCardLayout(stats, territoryRank(stats.areaKm2), 0);

  assert.equal(layout.stats.length, 3);
  assert.deepEqual(layout.stats.map((c) => c.label), ['疆域面积', '占领地点', '最长跨度']);
  assert.equal(layout.stats[0].value, formatTerritoryArea(stats.areaKm2));
  assert.equal(layout.stats[1].value, String(stats.pointCount));
  assert.equal(layout.stats[2].value, formatTerritorySpan(stats.spanM));

  // 三等分中心
  assert.ok(Math.abs(layout.stats[0].x - CARD_WIDTH / 6) < 0.01);
  assert.ok(Math.abs(layout.stats[1].x - CARD_WIDTH / 2) < 0.01);
  assert.ok(Math.abs(layout.stats[2].x - CARD_WIDTH * 5 / 6) < 0.01);
  // 数值与标签都在画布内
  for (const cell of layout.stats) {
    assert.ok(cell.y > 0 && cell.y < CARD_HEIGHT);
    assert.ok(cell.labelY > cell.y && cell.labelY < CARD_HEIGHT);
  }
});

test('分享卡：有疆域时多边形顶点全落在图形区域内', (): void => {
  const pts: GeoPoint[] = squareKm();
  const stats: TerritoryStats = territoryStats(pts);
  const layout: ShareCardLayout = shareCardLayout(stats, territoryRank(stats.areaKm2), 0);

  assert.ok(layout.polygon.length >= 3, '有疆域就应该有 >= 3 个顶点');
  assert.equal(layout.polygon.length, stats.hullPointCount);

  const boxLeft: number = CARD_WIDTH / 2 - MAP_SIZE / 2;
  for (const point of layout.polygon) {
    assert.ok(point.x >= boxLeft && point.x <= boxLeft + MAP_SIZE,
      '顶点 x 应在图形区域内，实测 ' + point.x.toFixed(1));
    assert.ok(point.y >= MAP_TOP && point.y <= MAP_TOP + MAP_SIZE,
      '顶点 y 应在图形区域内，实测 ' + point.y.toFixed(1));
  }
});

test('分享卡：无疆域 → polygon 为空，绝不画假多边形', (): void => {
  // 2 个点（不足 3）
  const two: GeoPoint[] = [geoPoint(31.2304, 121.4737), geoPoint(31.2344, 121.4737)];
  const stats: TerritoryStats = territoryStats(two);
  const layout: ShareCardLayout = shareCardLayout(stats, territoryRank(0), 0);

  assert.equal(layout.polygon.length, 0, '无疆域时 polygon 必须为空');
  assert.ok(layout.emptyTerritoryText.length > 0, '要有替代文案');
  assert.equal(layout.emptyTerritoryText, '再开 3 个盲盒即可围出疆域');
  // 爵位是白身
  assert.equal(layout.title, '白身');
});

test('分享卡：fitHullToBox 等比缩放 + Y 轴翻转', (): void => {
  // 手工构造一个 200×100 的矩形（米），塞进 100×100 的方框
  const hull: CardPoint[] = [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
    { x: 200, y: 100 },
    { x: 0, y: 100 }
  ];
  const fitted: CardPoint[] = fitHullToBox(hull, 0, 0, 100, 100);
  assert.equal(fitted.length, 4);
  // 等比：宽度维（200）先撞界 → scale = 0.5，所以 x 跨度 100、y 跨度 50
  let minX: number = Infinity;
  let maxX: number = -Infinity;
  let minY: number = Infinity;
  let maxY: number = -Infinity;
  for (const p of fitted) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  assert.ok(Math.abs((maxX - minX) - 100) < 0.01, 'x 跨度应 100，实测 ' + (maxX - minX).toFixed(2));
  assert.ok(Math.abs((maxY - minY) - 50) < 0.01, 'y 跨度应 50（等比），实测 ' + (maxY - minY).toFixed(2));
  // 居中：包围盒中心 = 方框中心 (50,50)
  assert.ok(Math.abs((minX + maxX) / 2 - 50) < 0.01);
  assert.ok(Math.abs((minY + maxY) / 2 - 50) < 0.01);

  // Y 轴翻转：数学 y 较大的点（上方），画布 y 较小
  const original0 = hull[0];   // (0,0)
  const original2 = hull[2];   // (200,100) —— y 更大
  const fitted0 = fitted[0];
  const fitted2 = fitted[2];
  assert.ok(Math.abs(original2.y - original0.y) > Math.abs(original0.y - original0.y));
  assert.ok(fitted2.y < fitted0.y, 'Math y 更大的点画布 y 应更小（翻转）');
});

test('分享卡：fitHullToBox 边界（顶点不足 / 零尺寸 / 退化共线）', (): void => {
  assert.equal(fitHullToBox([], 0, 0, 100, 100).length, 0);
  assert.equal(fitHullToBox([{ x: 0, y: 0 }, { x: 10, y: 0 }], 0, 0, 100, 100).length, 0);
  assert.equal(fitHullToBox([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], 0, 0, 0, 100).length, 0,
    '零尺寸方框应返回空');
  // 退化共线（所有点一条线）：span 被兜底为 1，不崩、不除零
  const collinear: CardPoint[] = [
    { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }
  ];
  const fitted: CardPoint[] = fitHullToBox(collinear, 0, 0, 100, 100);
  assert.equal(fitted.length, 3, '共线也照常返回顶点（是否画由 polygon<3 判断）');
  for (const p of fitted) {
    assert.ok(isFinite(p.x) && isFinite(p.y), '不能出现 NaN');
  }
});

test('疆域：与 Web territory.js 的爵位表/门槛/色值逐值一致（三端契约）', (): void => {
  // Web 端的 RANKS（prototype/web/territory.js）是权威参考：
  // 这里把它的 8 档硬编码进来逐值比对，任何一端悄悄改门槛都会被这条测试拦住。
  interface WebRank {
    key: string;
    title: string;
    seal: string;
    thresholdKm2: number;
    color: string;
    desc: string;
  }
  const webRanks: WebRank[] = [
    { key: 'commoner', title: '白身', seal: '民', thresholdKm2: 0, color: '#9CA3AF', desc: '还没有自己的疆域' },
    { key: 'shi', title: '士', seal: '士', thresholdKm2: 0.05, color: '#64748B', desc: '初立门户，方寸之地' },
    { key: 'nan', title: '男爵', seal: '男', thresholdKm2: 0.3, color: '#0EA5E9', desc: '一街一巷，始有封地' },
    { key: 'zi', title: '子爵', seal: '子', thresholdKm2: 1.2, color: '#14B8A6', desc: '数坊之间，渐成版图' },
    { key: 'bo', title: '伯爵', seal: '伯', thresholdKm2: 4, color: '#5B6CFF', desc: '半城风物，已在掌中' },
    { key: 'hou', title: '侯爵', seal: '侯', thresholdKm2: 12, color: '#8B5CF6', desc: '纵横十余里，一方之望' },
    { key: 'gong', title: '公爵', seal: '公', thresholdKm2: 30, color: '#F59E0B', desc: '半壁城池，位极人臣' },
    { key: 'wang', title: '王', seal: '王', thresholdKm2: 80, color: '#EF4444', desc: '一城之主，疆域无出其右' }
  ];
  assert.equal(TERRITORY_RANKS.length, webRanks.length);
  for (let i = 0; i < webRanks.length; i += 1) {
    const mine = TERRITORY_RANKS[i];
    const theirs = webRanks[i];
    assert.equal(mine.key, theirs.key, '第 ' + String(i) + ' 档 key 必须与 Web 一致');
    assert.equal(mine.title, theirs.title, mine.key + ' 名称');
    assert.equal(mine.seal, theirs.seal, mine.key + ' 印章');
    assert.equal(mine.thresholdKm2, theirs.thresholdKm2, mine.key + ' 门槛');
    assert.equal(mine.color, theirs.color, mine.key + ' 色值');
    assert.equal(mine.desc, theirs.desc, mine.key + ' 释义');
  }
});

test('分享卡：页脚品牌与日期格式', (): void => {
  assert.equal(CARD_FOOTER_BRAND, '步迷 Walkaholic');
  assert.equal(formatCardDate(new Date(2026, 10, 20, 15, 7, 32).getTime()), '2026-11-20');
  assert.equal(formatCardDate(new Date(2026, 0, 5).getTime()), '2026-01-05', '个位数月/日补零');

  const stats: TerritoryStats = territoryStats(squareKm());
  const layout: ShareCardLayout = shareCardLayout(stats, territoryRank(stats.areaKm2), new Date(2026, 10, 20).getTime());
  assert.equal(layout.footer, '步迷 Walkaholic · 2026-11-20');
});

// ============================================================
// 25. 点数门槛（docs/territory.md §三）
// ============================================================

test('点数门槛：8 档 minPoints 逐值对齐 docs，且严格单调递增', (): void => {
  const expected: number[] = [0, 3, 5, 7, 9, 12, 15, 21];
  assert.equal(TERRITORY_RANKS.length, expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(TERRITORY_RANKS[i].minPoints, expected[i],
      TERRITORY_RANKS[i].key + ' 的 minPoints 应为 ' + String(expected[i]));
  }
  // 单调递增（不允许后一档比前一档要求更少点数）
  for (let i = 1; i < TERRITORY_RANKS.length; i += 1) {
    assert.ok(TERRITORY_RANKS[i].minPoints > TERRITORY_RANKS[i - 1].minPoints,
      TERRITORY_RANKS[i].key + ' 的 minPoints 必须严格大于前一档');
  }
  // 与面积门槛同步单调
  for (let i = 1; i < TERRITORY_RANKS.length; i += 1) {
    assert.ok(TERRITORY_RANKS[i].thresholdKm2 > TERRITORY_RANKS[i - 1].thresholdKm2);
  }
});

test('点数门槛：4 点围 1163 km² → 士（docs 的招牌例子）', (): void => {
  const result = territoryRank(1163, 4);
  assert.equal(result.rank.key, 'shi', '4 个点只能到士');
  assert.equal(result.capped, true, '应被点数卡住');
  assert.equal(result.blockedBy === undefined ? '' : result.blockedBy.key, 'wang',
    '面积本来够王，被点数卡在士');
  // next 指向被卡的那一档（提示用户还差多少点）
  assert.equal(result.next === undefined ? '' : result.next.key, 'wang');
  assert.equal(result.pointsNeeded, 21 - 4, '还差 17 个点');
  assert.equal(result.toNextKm2, 0, '被点数卡住时不再提示面积');

  // 文案
  assert.equal(progressCopy(result),
    '边界够了，但只有 4 个探索点 · 再探索 17 个点才能晋 王');

  // 点数够了就是王
  const uncapped = territoryRank(1163, 21);
  assert.equal(uncapped.rank.key, 'wang');
  assert.equal(uncapped.capped, false);
  assert.equal(uncapped.blockedBy, undefined);
});

test('点数门槛：不传 pointCount → 完全保持旧行为（只按面积）', (): void => {
  // 同一组面积，传与不传的 rank 必须一致（不传时不被点数打回）
  const areas: number[] = [0, 0.05, 0.3, 1.2, 4, 12, 30, 80, 1163];
  const expectedKeys: string[] = ['commoner', 'shi', 'nan', 'zi', 'bo', 'hou', 'gong', 'wang', 'wang'];
  for (let i = 0; i < areas.length; i += 1) {
    const without = territoryRank(areas[i]);
    assert.equal(without.rank.key, expectedKeys[i], '不传点数时 rank 应按面积');
    assert.equal(without.capped, false, '不传点数不该 capped');
    assert.equal(without.blockedBy, undefined);
    assert.equal(without.pointCount, undefined, '不传时 pointCount 应为 undefined');
    assert.equal(without.pointsNeeded, 0);
  }
  // 但传了很少的点数就会被卡
  const capped = territoryRank(1163, 2);
  assert.equal(capped.rank.key, 'commoner', '2 个点连士都不到');
  assert.equal(capped.capped, true);
});

test('点数门槛：各档边界值（面积够 + 点数刚好/差 1）', (): void => {
  // 每档：点数刚好等于 minPoints 时应达到该档
  for (let i = 1; i < TERRITORY_RANKS.length; i += 1) {
    const rank = TERRITORY_RANKS[i];
    const atEdge = territoryRank(rank.thresholdKm2, rank.minPoints);
    assert.equal(atEdge.rank.order >= rank.order, true,
      rank.key + '：点数刚好够时应至少达到该档，实测 ' + atEdge.rank.key);
  }
  // 王：面积够 + 20 点（差 1）→ 公爵
  const wangMinus1 = territoryRank(100, 20);
  assert.equal(wangMinus1.rank.key, 'gong', '20 个点只能到公爵');
  assert.equal(wangMinus1.capped, true);
  assert.equal(wangMinus1.pointsNeeded, 1);
  // 王：面积够 + 21 点 → 王
  assert.equal(territoryRank(100, 21).rank.key, 'wang');

  // 公爵：14 点 → 侯爵（差 1）
  assert.equal(territoryRank(50, 14).rank.key, 'hou');
  assert.equal(territoryRank(50, 14).pointsNeeded, 1);
  assert.equal(territoryRank(50, 15).rank.key, 'gong');

  // 伯爵：8 点 → 子爵
  assert.equal(territoryRank(10, 8).rank.key, 'zi');
  assert.equal(territoryRank(10, 9).rank.key, 'bo');
});

test('点数门槛：capped 时进度按点数算，uncapped 按面积算', (): void => {
  // capped：current=士(min3) next=王(min21)，4 点 → (4-3)/(21-3) ≈ 0.0556
  const capped = territoryRank(1163, 4);
  assert.ok(Math.abs(capped.progress - (4 - 3) / (21 - 3)) < 1e-9,
    'capped 进度按点数算，实测 ' + capped.progress.toFixed(6));
  // 刚好在 current 的点数门槛上 → progress 0
  const atMin = territoryRank(1163, 3);
  assert.equal(atMin.rank.key, 'shi');
  assert.ok(Math.abs(atMin.progress) < 1e-9);

  // uncapped：0.06 km² / 3 点 → 士，面积进度 (0.06-0.05)/(0.3-0.05)
  const uncapped = territoryRank(0.06, 3);
  assert.equal(uncapped.rank.key, 'shi');
  assert.equal(uncapped.capped, false);
  assert.ok(Math.abs(uncapped.progress - (0.06 - 0.05) / (0.3 - 0.05)) < 1e-9);
  assert.ok(Math.abs(uncapped.toNextKm2 - 0.24) < 1e-9);
});

test('点数门槛：uncapped 文案带「还需 N 个探索点」', (): void => {
  const result = territoryRank(0.06, 3);
  assert.equal(progressCopy(result), '再扩 0.24 km² 晋 男爵（还需 2 个探索点）');
  // 点数已足够的 uncapped 不带后缀
  const enough = territoryRank(0.06, 10);
  assert.equal(progressCopy(enough), '再扩 0.24 km² 晋 男爵');
  // 最高档
  assert.equal(progressCopy(territoryRank(100, 30)), '已是最高爵位');
});

test('点数门槛：异常输入（NaN / 负数 / 小数）安全', (): void => {
  // pointCount = NaN → 视为未传（保持旧行为）
  assert.equal(territoryRank(1163, NaN).capped, false);
  assert.equal(territoryRank(1163, NaN).rank.key, 'wang');
  // 负数点数 → 夹到 0
  assert.equal(territoryRank(1163, -5).rank.key, 'commoner');
  assert.equal(territoryRank(1163, -5).pointCount, 0);
  // 小数点数 → 不崩，按数值比较
  assert.equal(territoryRank(1163, 3.5).rank.key, 'shi');
  // 面积为 NaN → 0
  assert.equal(territoryRank(NaN, 0).rank.key, 'commoner');
});

// ============================================================
// 26. 拍照 EXIF GPS（docs/territory.md §四）
// ============================================================

/** 极简 Buffer 写入工具（不依赖 node:Buffer，纯 number[] + DataView） */
interface ByteBuilder {
  bytes: number[];
}

function newBuilder(): ByteBuilder {
  const builder: ByteBuilder = { bytes: [] };
  return builder;
}

function pushU8(builder: ByteBuilder, value: number): void {
  builder.bytes.push(value & 0xFF);
}

function pushBytes(builder: ByteBuilder, values: number[]): void {
  for (let i = 0; i < values.length; i += 1) pushU8(builder, values[i]);
}

function pushAscii(builder: ByteBuilder, text: string): void {
  for (let i = 0; i < text.length; i += 1) pushU8(builder, text.charCodeAt(i));
}

function pushU16(builder: ByteBuilder, value: number, little: boolean): void {
  if (little) {
    pushU8(builder, value & 0xFF);
    pushU8(builder, (value >> 8) & 0xFF);
  } else {
    pushU8(builder, (value >> 8) & 0xFF);
    pushU8(builder, value & 0xFF);
  }
}

function pushU32(builder: ByteBuilder, value: number, little: boolean): void {
  const b0: number = value & 0xFF;
  const b1: number = (value >> 8) & 0xFF;
  const b2: number = (value >> 16) & 0xFF;
  const b3: number = Math.floor(value / 16777216) & 0xFF;
  if (little) {
    pushBytes(builder, [b0, b1, b2, b3]);
  } else {
    pushBytes(builder, [b3, b2, b1, b0]);
  }
}

/** 把十进制度编码成 EXIF 的 3 个 rational（度/分/秒，分母 1/1/10000） */
function pushDms(builder: ByteBuilder, value: number, little: boolean): void {
  const abs: number = Math.abs(value);
  const deg: number = Math.floor(abs);
  const minFloat: number = (abs - deg) * 60;
  const min: number = Math.floor(minFloat);
  const sec: number = (minFloat - min) * 60;
  pushU32(builder, deg, little); pushU32(builder, 1, little);
  pushU32(builder, min, little); pushU32(builder, 1, little);
  pushU32(builder, Math.round(sec * 10000), little); pushU32(builder, 10000, little);
}

/**
 * 构造一张带 EXIF GPS 的最小 JPEG。
 * 结构与 prototype/web/tests/exif.test.mjs 的 buildExif 等价（可交叉验证）。
 */
function buildExifJpeg(lat: number, lon: number, bigEndian: boolean, withGpsTag: boolean): Uint8Array {
  const little: boolean = !bigEndian;
  const tiff: ByteBuilder = newBuilder();
  pushAscii(tiff, little ? 'II' : 'MM');
  pushU16(tiff, 42, little);
  const TIFF_HDR: number = 8;
  const IFD0_SIZE: number = 2 + 12 * 1 + 4;
  const GPS_IFD_OFF: number = TIFF_HDR + IFD0_SIZE;
  const GPS_IFD_SIZE: number = 2 + 12 * 4 + 4;
  const DATA_OFF: number = GPS_IFD_OFF + GPS_IFD_SIZE;

  if (!withGpsTag) {
    // 相机没开位置信息：IFD0 条目数 = 0，没有 GPSInfo 指针
    pushU32(tiff, TIFF_HDR, little);
    pushU16(tiff, 0, little);
    pushU32(tiff, 0, little);
  } else {
    pushU32(tiff, TIFF_HDR, little);
    // IFD0：1 条 entry = GPSInfoIFDPointer(0x8825) → GPS IFD
    pushU16(tiff, 1, little);
    pushU16(tiff, 0x8825, little);
    pushU16(tiff, 4, little);       // type LONG
    pushU32(tiff, 1, little);       // count
    pushU32(tiff, GPS_IFD_OFF, little);
    pushU32(tiff, 0, little);       // next IFD = 0

    // GPS IFD：4 条 entry（纬度Ref / 纬度 / 经度Ref / 经度）
    pushU16(tiff, 4, little);
    // 0x0001 GPSLatitudeRef：ASCII 2 字节，inline（值在前 2 字节）
    pushU16(tiff, 0x0001, little);
    pushU16(tiff, 2, little);
    pushU32(tiff, 2, little);
    pushBytes(tiff, [lat >= 0 ? 0x4E : 0x53, 0, 0, 0]);   // 'N' / 'S'
    // 0x0002 GPSLatitude：3 个 rational = 24 字节 → 偏移
    pushU16(tiff, 0x0002, little);
    pushU16(tiff, 5, little);
    pushU32(tiff, 3, little);
    pushU32(tiff, DATA_OFF, little);
    // 0x0003 GPSLongitudeRef
    pushU16(tiff, 0x0003, little);
    pushU16(tiff, 2, little);
    pushU32(tiff, 2, little);
    pushBytes(tiff, [lon >= 0 ? 0x45 : 0x57, 0, 0, 0]);   // 'E' / 'W'
    // 0x0004 GPSLongitude
    pushU16(tiff, 0x0004, little);
    pushU16(tiff, 5, little);
    pushU32(tiff, 3, little);
    pushU32(tiff, DATA_OFF + 24, little);
    pushU32(tiff, 0, little);       // next IFD = 0
    // 数据区：纬度 DMS + 经度 DMS
    pushDms(tiff, lat, little);
    pushDms(tiff, lon, little);
  }

  const app1Body: ByteBuilder = newBuilder();
  pushAscii(app1Body, 'Exif');
  pushBytes(app1Body, [0, 0]);
  pushBytes(app1Body, tiff.bytes);

  const jpeg: ByteBuilder = newBuilder();
  pushBytes(jpeg, [0xFF, 0xD8]);                    // SOI
  pushBytes(jpeg, [0xFF, 0xE1]);                    // APP1
  pushU16(jpeg, app1Body.bytes.length + 2, false);  // 段长（大端，含自身 2 字节）
  pushBytes(jpeg, app1Body.bytes);
  pushBytes(jpeg, [0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9]);  // SOS + EOI
  return new Uint8Array(jpeg.bytes);
}

/** 无 EXIF 的 JPEG（只有 COM 段） */
function buildNoExifJpeg(): Uint8Array {
  const jpeg: ByteBuilder = newBuilder();
  pushBytes(jpeg, [0xFF, 0xD8]);
  pushBytes(jpeg, [0xFF, 0xFE, 0x00, 0xB4]);
  for (let i = 0; i < 178; i += 1) pushU8(jpeg, 0);
  pushBytes(jpeg, [0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9]);
  return new Uint8Array(jpeg.bytes);
}

test('EXIF：小端（II）JPEG 的 GPS 正确解析', (): void => {
  const bytes: Uint8Array = buildExifJpeg(32.05975, 118.77135, false, true);
  const result: PhotoGpsResult = parseExifGps(bytes);
  assert.equal(result.ok, true, result.detail);
  assert.ok(result.lat !== undefined && Math.abs(result.lat - 32.05975) < 0.0001,
    'lat=' + String(result.lat));
  assert.ok(result.lon !== undefined && Math.abs(result.lon - 118.77135) < 0.0001,
    'lon=' + String(result.lon));
});

test('EXIF：大端（MM / Motorola）JPEG 的 GPS 正确解析', (): void => {
  const bytes: Uint8Array = buildExifJpeg(39.9042, 116.4074, true, true);
  const result: PhotoGpsResult = parseExifGps(bytes);
  assert.equal(result.ok, true, result.detail);
  assert.ok(result.lat !== undefined && Math.abs(result.lat - 39.9042) < 0.0001);
  assert.ok(result.lon !== undefined && Math.abs(result.lon - 116.4074) < 0.0001);
});

test('EXIF：南纬 + 西经取负号', (): void => {
  const bytes: Uint8Array = buildExifJpeg(-33.8688, -151.2093, false, true);
  const result: PhotoGpsResult = parseExifGps(bytes);
  assert.equal(result.ok, true, result.detail);
  assert.ok(result.lat !== undefined && result.lat < 0, '南半球应为负');
  assert.ok(result.lon !== undefined && result.lon < 0, '西经应为负');
  assert.ok(result.lat !== undefined && Math.abs(result.lat + 33.8688) < 0.0001);
  assert.ok(result.lon !== undefined && Math.abs(result.lon + 151.2093) < 0.0001);
});

test('EXIF：有 EXIF 但无 GPS 标签 → noGpsTag（提示去开相机定位）', (): void => {
  const bytes: Uint8Array = buildExifJpeg(32, 118, false, false);
  const result: PhotoGpsResult = parseExifGps(bytes);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'noGpsTag');
  // 必须给出具体操作路径，不能只说"失败"
  const howto: string = photoFailHowto('noGpsTag');
  assert.ok(howto.indexOf('位置信息') >= 0, '应告诉用户去开启位置信息');
  assert.ok(howto.indexOf('设置') >= 0, '应给出设置路径');
  assert.equal(photoFailNeedsSettings('noGpsTag'), true);
});

test('EXIF：无 EXIF 段 → noExif', (): void => {
  const result: PhotoGpsResult = parseExifGps(buildNoExifJpeg());
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'noExif');
  assert.equal(photoFailNeedsSettings('noExif'), true);
});

test('EXIF：PNG → pngNoExif（明确说明 PNG 不存位置）', (): void => {
  const png: Uint8Array = new Uint8Array(64);
  png[0] = 0x89;
  png[1] = 0x50;
  png[2] = 0x4E;
  png[3] = 0x47;
  const result: PhotoGpsResult = parseExifGps(png);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'pngNoExif');
  assert.ok(photoFailHowto('pngNoExif').indexOf('JPEG') >= 0);
});

test('EXIF：空 / 极小文件 → notImage', (): void => {
  assert.equal(parseExifGps(new Uint8Array(0)).reason, 'notImage');
  assert.equal(parseExifGps(new Uint8Array(4)).reason, 'notImage');
  assert.equal(parseExifGpsFromBase64('').reason, 'noData');
  assert.equal(parseExifGpsFromBase64('abc').reason, 'noData');
});

test('EXIF：损坏的字节序标识 → brokenExif', (): void => {
  const good: Uint8Array = buildExifJpeg(32, 118, false, true);
  // 找到 TIFF 头（"II"）并把前两字节改成 "XX"
  const copy: Uint8Array = new Uint8Array(good.length);
  for (let i = 0; i < good.length; i += 1) copy[i] = good[i];
  for (let i = 0; i + 1 < copy.length; i += 1) {
    if (copy[i] === 0x49 && copy[i + 1] === 0x49) {
      copy[i] = 0x58;
      copy[i + 1] = 0x58;
      break;
    }
  }
  const result: PhotoGpsResult = parseExifGps(copy);
  assert.equal(result.ok, false);
  assert.ok(result.reason === 'brokenExif' || result.reason === 'noExif',
    '实际 ' + String(result.reason));
});

test('EXIF：base64 路径与原始字节路径结果一致（含 data URL 前缀）', (): void => {
  const bytes: Uint8Array = buildExifJpeg(31.2304, 121.4737, false, true);
  // 手写 base64 编码（避免依赖 Buffer）
  const alphabet: string = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let base64: string = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0: number = bytes[i];
    const b1: number = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2: number = i + 2 < bytes.length ? bytes[i + 2] : 0;
    base64 += alphabet.charAt(b0 >> 2);
    base64 += alphabet.charAt(((b0 & 0x03) << 4) | (b1 >> 4));
    base64 += i + 1 < bytes.length ? alphabet.charAt(((b1 & 0x0F) << 2) | (b2 >> 6)) : '=';
    base64 += i + 2 < bytes.length ? alphabet.charAt(b2 & 0x3F) : '=';
  }

  const viaBytes: PhotoGpsResult = parseExifGps(bytes);
  const viaBase64: PhotoGpsResult = parseExifGpsFromBase64(base64);
  assert.equal(viaBase64.ok, true, viaBase64.detail);
  assert.equal(viaBase64.lat, viaBytes.lat);
  assert.equal(viaBase64.lon, viaBytes.lon);
  assert.ok(viaBase64.lat !== undefined && Math.abs(viaBase64.lat - 31.2304) < 0.0001);

  // data URL 前缀也要能处理
  const dataUrl: string = 'data:image/jpeg;base64,' + base64;
  const viaDataUrl: PhotoGpsResult = parseExifGpsFromBase64(dataUrl);
  assert.equal(viaDataUrl.ok, true);
  assert.equal(viaDataUrl.lat, viaBytes.lat);

  // base64ToBytes 解码长度正确
  const decoded: Uint8Array = base64ToBytes(base64);
  assert.equal(decoded.length, bytes.length, 'base64 解码后字节数应一致');
});

test('EXIF：失败文案齐全（10 种 reason 都有标题 + 操作指引）', (): void => {
  const reasons: PhotoGpsFailure[] = [
    'noExif', 'noGpsTag', 'incompleteGps', 'invalidGps', 'notImage',
    'brokenExif', 'pngNoExif', 'tooFar', 'noData', 'unreadableGps'
  ];
  const seen: string[] = [];
  for (let i = 0; i < reasons.length; i += 1) {
    const reason: PhotoGpsFailure = reasons[i];
    const title: string = photoFailText(reason);
    const howto: string = photoFailHowto(reason);
    assert.ok(title.length > 0, reason + ' 缺少标题文案');
    assert.ok(howto.length > 0, reason + ' 缺少操作指引');
    assert.ok(title.indexOf('。') < 0, reason + ' 标题不该带句号');
    seen.push(title);
  }
  // 标题互不相同（不能所有失败都显示同一句）
  const unique: Set<string> = new Set<string>(seen);
  assert.equal(unique.size, reasons.length, '每个 reason 的标题应互不相同');

  // 逐字核对 docs §四 表格
  assert.equal(photoFailText('noExif'), '这张照片没有位置信息');
  assert.equal(photoFailText('noGpsTag'), '相机没有开启「位置信息」');
  assert.equal(photoFailText('pngNoExif'), 'PNG 照片不保存位置信息');
  assert.equal(photoFailText('tooFar'), '拍摄地点离目的地太远');
  assert.equal(photoFailText('incompleteGps'), '照片的位置数据不完整');
  assert.equal(photoFailText('brokenExif'), '照片信息损坏');

  // 完整文案 = 标题 + 句号 + 指引
  assert.equal(photoFailFullText('noExif'),
    '这张照片没有位置信息。请用手机自带相机 App 拍一张新照片（不要用截图，也不要转发聊天软件里的图）');
});

test('到达验证：120m 内通过、超出拒绝、边界值', (): void => {
  assert.equal(PHOTO_RADIUS_METERS, 120);
  const target: GeoPoint = geoPoint(32.0597, 118.7713);

  // 约 50m
  const near = verifyPhotoAt(target, { lat: 32.06015, lon: 118.7713 });
  assert.equal(near.ok, true);
  assert.ok((near.distanceMeters ?? 999) < 120);

  // 约 330m
  const far = verifyPhotoAt(target, { lat: 32.0627, lon: 118.7713 });
  assert.equal(far.ok, false);
  assert.equal(far.reason, 'tooFar');
  assert.ok((far.distanceMeters ?? 0) > 300);

  // 边界：约 111m 通过 / 约 133m 拒绝
  assert.equal(verifyPhotoAt(target, { lat: 32.0597 + 0.00100, lon: 118.7713 }).ok, true);
  assert.equal(verifyPhotoAt(target, { lat: 32.0597 + 0.00120, lon: 118.7713 }).ok, false);

  // 自定义半径
  const far300 = { lat: 32.0627, lon: 118.7713 };
  assert.equal(verifyPhotoAt(target, far300, 500).ok, true);
  assert.equal(verifyPhotoAt(target, far300, 120).ok, false);

  // 同一点
  assert.equal(verifyPhotoAt(target, { lat: target.latitude, lon: target.longitude }).ok, true);
});

test('到达验证：haversine 与缺数据', (): void => {
  // 南京 → 北京约 900km
  const d: number = haversineMeters(32.0597, 118.7713, 39.9042, 116.4074);
  assert.ok(d > 890000 && d < 920000, '实测 ' + Math.round(d) + 'm');
  // 同一点为 0
  assert.ok(haversineMeters(32.06, 118.77, 32.06, 118.77) < 0.001);
  // 缺数据
  assert.equal(verifyPhotoAt(geoPoint(NaN, 0), { lat: 32, lon: 118 }).reason, 'noData');
  assert.equal(verifyPhotoAt(geoPoint(32, 118), { lat: NaN, lon: 118 }).reason, 'noData');
});

test('到达验证：tooFar 文案带实测距离与 120m 要求', (): void => {
  const text: string = tooFarCopy(330);
  assert.equal(text, '照片拍摄点离目的地 330 米，需要在 120 米内拍摄。走近一点再拍一张。');
  assert.ok(tooFarCopy(330, 500).indexOf('500 米内') >= 0);
});

test('到达验证：演示地点无坐标 → 跳过验证（不判用户失败）', (): void => {
  const check: PhotoArrivalCheck = checkPhotoArrival(undefined, '');
  assert.equal(check.ok, true, '演示地点不该让用户失败');
  assert.equal(check.demoSkip, true);
  assert.ok(check.title.indexOf('演示') >= 0);
});

test('到达验证：完整链路（真照片坐标 → 通过 / 太远 → 失败）', (): void => {
  const target: GeoPoint = geoPoint(32.0597, 118.7713);
  const targetPhoto: Uint8Array = buildExifJpeg(32.0598, 118.7714, false, true);
  const farPhoto: Uint8Array = buildExifJpeg(32.0627, 118.7713, false, true);

  // 先转 base64（与 UI 层拿到的一样）
  const alphabet: string = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function toBase64(bytes: Uint8Array): string {
    let out: string = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0: number = bytes[i];
      const b1: number = i + 1 < bytes.length ? bytes[i + 1] : 0;
      const b2: number = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += alphabet.charAt(b0 >> 2);
      out += alphabet.charAt(((b0 & 0x03) << 4) | (b1 >> 4));
      out += i + 1 < bytes.length ? alphabet.charAt(((b1 & 0x0F) << 2) | (b2 >> 6)) : '=';
      out += i + 2 < bytes.length ? alphabet.charAt(b2 & 0x3F) : '=';
    }
    return out;
  }

  const near: PhotoArrivalCheck = checkPhotoArrival(target, toBase64(targetPhoto));
  assert.equal(near.ok, true, near.title);
  assert.equal(near.demoSkip, false);
  assert.ok(near.photoGps !== undefined);
  assert.ok((near.distanceMeters ?? 999) < 120);

  const tooFar: PhotoArrivalCheck = checkPhotoArrival(target, toBase64(farPhoto));
  assert.equal(tooFar.ok, false);
  assert.equal(tooFar.reason, 'tooFar');
  assert.ok((tooFar.distanceMeters ?? 0) > 300);
  assert.ok(tooFar.howto.indexOf('走近一点') >= 0);

  // 没有 GPS 的照片：给出 noGpsTag 指引
  const noGps: PhotoArrivalCheck = checkPhotoArrival(
    target, toBase64(buildExifJpeg(32.06, 118.77, false, false))
  );
  assert.equal(noGps.ok, false);
  assert.equal(noGps.reason, 'noGpsTag');
  assert.equal(noGps.source, 'photo', '没有兜底坐标时来源应是 photo（表示照片路径失败）');
  assert.ok(noGps.howto.indexOf('记录位置信息') >= 0 || noGps.howto.indexOf('位置信息') >= 0);
});

test('到达验证：鸿蒙相机不写 GPS 时用设备定位兜底，且标注来源为 device', (): void => {
  // CameraPicker 的隐私规格决定它拍的照片永远不带 GPS（华为 FAQ faqs-camera-58）。
  // 这条路径只能用拍照瞬间的设备定位兜底，但必须让 UI 分得清凭据来源。
  const alphabet: string = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function toBase64(bytes: Uint8Array): string {
    let out: string = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0: number = bytes[i];
      const b1: number = i + 1 < bytes.length ? bytes[i + 1] : 0;
      const b2: number = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += alphabet.charAt(b0 >> 2);
      out += alphabet.charAt(((b0 & 0x03) << 4) | (b1 >> 4));
      out += i + 1 < bytes.length ? alphabet.charAt(((b1 & 0x0F) << 2) | (b2 >> 6)) : '=';
      out += i + 2 < bytes.length ? alphabet.charAt(b2 & 0x3F) : '=';
    }
    return out;
  }

  const target: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const noGpsPhoto: string = toBase64(buildExifJpeg(0, 0, false, false));

  const viaDevice: PhotoArrivalCheck = checkPhotoArrival(
    target, noGpsPhoto, 120, { lat: 32.0602, lon: 118.7705 }
  );
  assert.equal(viaDevice.ok, true, viaDevice.title);
  assert.equal(viaDevice.demoSkip, false);
  assert.equal(viaDevice.source, 'device', '照片无 GPS 时应标注来源为设备定位');
  assert.ok(viaDevice.howto.indexOf('设备定位') >= 0, '文案必须说明是设备定位，不能冒充照片坐标');
  assert.ok((viaDevice.distanceMeters ?? 999) < 120);

  // 设备定位太远 → 仍然要拒绝，不能因为「有兜底」就放行
  const farDevice: PhotoArrivalCheck = checkPhotoArrival(
    target, noGpsPhoto, 120, { lat: 32.20, lon: 118.90 }
  );
  assert.equal(farDevice.ok, false);
  assert.equal(farDevice.reason, 'tooFar');
  assert.equal(farDevice.source, 'device');

  // 照片自己带 GPS 时，设备定位必须被忽略（照片坐标更可信）
  const photoWins: PhotoArrivalCheck = checkPhotoArrival(
    target, toBase64(buildExifJpeg(32.0602, 118.7705, false, true)), 120,
    { lat: 30.0, lon: 120.0 }
  );
  assert.equal(photoWins.source, 'photo', '照片有 GPS 时来源必须是 photo');
  assert.ok(photoWins.ok, '不能被错误的兜底坐标带偏');
});

// ============================================================
// 27. 到达验证凭证的持久化 + store 接口
// ============================================================

test('到达验证：photoGps / photoDistance 能存能读（重启后仍在）', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store: WalkaholicStoreApi = getStore();
  const card = store.snapshot().profile.cards[0];

  // 记录前：没有凭证
  assert.equal(store.cardPhotoGps(card.placeID), undefined);

  const ok: boolean = store.attachCardPhotoGps(card.placeID, geoPoint(32.0597, 118.7713), 42.5);
  assert.equal(ok, true);
  const before = store.cardPhotoGps(card.placeID);
  assert.ok(before !== undefined);

  // 模拟 App 重启
  await initStore(kv, true);
  const reloaded: WalkaholicStoreApi = getStore();
  const after = reloaded.cardPhotoGps(card.placeID);
  if (after === undefined) throw new Error('photoGps 应随卡片持久化');
  assert.ok(Math.abs(after.location.latitude - 32.0597) < 1e-9);
  assert.ok(Math.abs(after.location.longitude - 118.7713) < 1e-9);
  assert.equal(after.distanceMeters, 42.5);
});

test('到达验证：store 记录 photoGps 后，疆域可用它（凭证可审计）', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const snapshot = store.snapshot();
  const card = snapshot.profile.cards[0];
  const recorded: boolean = store.attachCardPhotoGps(card.placeID, geoPoint(32.0597, 118.7713), 33.2);
  assert.equal(recorded, true, '卡片存在时应记录成功');

  const gps = store.cardPhotoGps(card.placeID);
  if (gps === undefined) throw new Error('应能读回验证凭证');
  assert.ok(Math.abs(gps.location.latitude - 32.0597) < 1e-9);
  assert.ok(Math.abs(gps.location.longitude - 118.7713) < 1e-9);
  assert.equal(gps.distanceMeters, 33.2);

  // 不存在的卡片：返回 false，不崩
  assert.equal(store.attachCardPhotoGps('不存在的地点', geoPoint(0, 0), 0), false);
  assert.equal(store.cardPhotoGps('不存在的地点'), undefined);
});

test('到达验证：没有 photoGps 的卡片，cardPhotoGps 返回 undefined', async (): Promise<void> => {
  const store: WalkaholicStoreApi = await freshStore();
  const card = store.snapshot().profile.cards[0];
  assert.equal(store.cardPhotoGps(card.placeID), undefined);
});

test('区域偏好：选河边或老城区时加权对应类别，且不淘汰兜底地点', (): void => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const p1: GeoPoint = offset(origin, 800, 90);
  const p2: GeoPoint = offset(origin, 800, 120);
  const riverSpot: PoiCandidate = {
    id: 'osm-river-1', name: '秦淮河步道', latitude: p1.latitude, longitude: p1.longitude,
    category: 'river', source: 'osm'
  };
  const plazaSpot: PoiCandidate = {
    id: 'osm-plaza-1', name: '人民小广场', latitude: p2.latitude, longitude: p2.longitude,
    category: 'plaza', source: 'osm'
  };
  const wNear: number = candidateWeight(riverSpot, Mood.Drift, 0, undefined, Area.Near);
  const wRiver: number = candidateWeight(riverSpot, Mood.Drift, 0, undefined, Area.River);
  assert.ok(wRiver > wNear, '选河边时河岸类别权重应高于附近/不限');

  // 只有一个不匹配区域的地点时，仍能抽出（不淘汰）
  const fallback = pickCandidate([plazaSpot], {
    origin: origin, mood: Mood.Drift, relax: 0,
    minDistance: 100, maxDistance: 3000, random: 0.5, area: Area.River
  });
  assert.ok(fallback !== undefined, '区域只是偏好加权，不应淘汰唯一候选');
  if (fallback !== undefined) assert.equal(fallback.candidate.id, 'osm-plaza-1');
});

test('卡片小任务：setCardTaskDone 持久化并刷新本周惊喜值', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store: WalkaholicStoreApi = getStore();
  const card = store.snapshot().profile.cards[0];
  const beforeScore: number = store.snapshot().profile.weeklySurprise;
  const wasDone: boolean = card.taskDone === true;

  const updated: boolean = store.setCardTaskDone(card.placeID, !wasDone);
  assert.equal(updated, true);
  const afterScore: number = store.snapshot().profile.weeklySurprise;
  assert.equal(afterScore - beforeScore, wasDone ? -5 : 5, '完成/取消小任务应反映在每周惊喜值（±5）');

  // 重启恢复后仍保留
  await initStore(kv, true);
  const reloadedCard = getStore().snapshot().profile.cards[0];
  assert.equal(reloadedCard.taskDone, !wasDone, '重启后小任务完成状态应保留');
  assert.equal(getStore().setCardTaskDone('non-existent-place', true), false);
});

test('失败文案：网络失败提示不再提及演示模式', (): void => {
  const text: string = searchFailText('network');
  assert.equal(text.indexOf('演示模式'), -1);
});

// ============================================================
// 轨迹围合领地 + 趣味爵位命名 + 纹章 / 同频码
// ============================================================

test('轨迹领地：共线点或无轨迹不能围出领地，闭合环路才可占领', (): void => {
  const emptyStats: TrackTerritoryStats = territoryFromTrack([], []);
  assert.equal(emptyStats.hasTerritory, false);
  assert.equal(emptyStats.areaM2, 0);

  // 直线往返共 3 点几乎无面积 → 不能占领
  const base: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const p2: GeoPoint = offset(base, 120, 90);
  const p3: GeoPoint = offset(base, 240, 90);
  const lineTrack: WalkPoint[] = [
    { latitude: base.latitude, longitude: base.longitude, time: 1000, accuracy: 8 },
    { latitude: p2.latitude, longitude: p2.longitude, time: 20000, accuracy: 8 },
    { latitude: p3.latitude, longitude: p3.longitude, time: 40000, accuracy: 8 }
  ];
  const lineStats: TrackTerritoryStats = territoryFromTrack(lineTrack, []);
  assert.equal(lineStats.hasTerritory, false, '共线步行轨迹面积应不足阈值');

  // 闭合矩形步行轨迹（约 150m × 150m = 22500m²）→ 构成领地，并过滤粗精度噪点
  const c1: GeoPoint = base;
  const c2: GeoPoint = offset(base, 150, 90);
  const c3: GeoPoint = offset(c2, 150, 0);
  const c4: GeoPoint = offset(base, 150, 0);
  const loopTrack: WalkPoint[] = [
    { latitude: c1.latitude, longitude: c1.longitude, time: 1000, altitude: 12, accuracy: 8 },
    { latitude: c2.latitude, longitude: c2.longitude, time: 60000, altitude: 16, accuracy: 10 },
    { latitude: 39.9, longitude: 116.4, time: 90000, accuracy: 250 }, // accuracy > 120m 应过滤
    { latitude: c3.latitude, longitude: c3.longitude, time: 120000, altitude: 45, accuracy: 9 },
    { latitude: c4.latitude, longitude: c4.longitude, time: 180000, altitude: 22, accuracy: 11 }
  ];
  const loopStats: TrackTerritoryStats = territoryFromTrack(loopTrack, []);
  assert.equal(loopStats.hasTerritory, true);
  assert.ok(loopStats.areaM2 > 18000 && loopStats.areaM2 < 26000, '实际围合面积应在 22500m² 附近');
  assert.ok(loopStats.elevationGainM >= 25, '爬升应包含 +33m');
  assert.ok(loopStats.exploredCells >= 1, '至少点亮 1 个 200m 探索格');
});

test('轨迹分段：长跳跃或超速漂移自动分段，不画飞线', (): void => {
  const a: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const b: GeoPoint = offset(a, 100, 90);
  const far: GeoPoint = offset(a, 4000, 90); // > 2500m 跳跃
  const segs: WalkPoint[][] = segmentTrackPoints([
    { latitude: a.latitude, longitude: a.longitude, time: 1000 },
    { latitude: b.latitude, longitude: b.longitude, time: 50000 },
    { latitude: far.latitude, longitude: far.longitude, time: 60000 }
  ]);
  assert.equal(segs.length, 2, '超过 2500m 跳跃应断开为两段轨迹');
});

test('趣味爵位命名：按爬升高度、围合地标与面积生成「特征/地标-爵位」', (): void => {
  const base: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const mkLoop = (sideM: number, altMax: number): WalkPoint[] => {
    const c1: GeoPoint = base;
    const c2: GeoPoint = offset(base, sideM, 90);
    const c3: GeoPoint = offset(c2, sideM, 0);
    const c4: GeoPoint = offset(base, sideM, 0);
    const corners: GeoPoint[] = [c1, c2, c3, c4];
    const pts: WalkPoint[] = [];
    const stepsPerEdge: number = Math.max(1, Math.ceil(sideM / 1500));
    let t: number = 1000;
    for (let e = 0; e < corners.length; e += 1) {
      const a: GeoPoint = corners[e];
      const b: GeoPoint = corners[(e + 1) % corners.length];
      for (let s = 0; s < stepsPerEdge; s += 1) {
        const f: number = s / stepsPerEdge;
        const alt: number = e === 2 && s === 0 ? altMax : 12 + s;
        pts.push({
          latitude: a.latitude + (b.latitude - a.latitude) * f,
          longitude: a.longitude + (b.longitude - a.longitude) * f,
          time: t,
          altitude: alt,
          accuracy: 8
        });
        t += 600000;
      }
    }
    return pts;
  };

  // 无领地 → 白身
  const emptyStats: TrackTerritoryStats = territoryFromTrack([], []);
  const emptyRank = territoryRank(emptyStats.areaKm2, emptyStats.pointCount);
  const nobody: FiefInfo = fiefNameFromTrack([], [], emptyRank.rank, emptyStats);
  assert.equal(nobody.title, '白身');
  assert.equal(nobody.featureKey, 'plain');

  // ~4.20 km² (2050m × 2050m) + 爬升 >= 25m → 高地-伯爵
  const highTrack: WalkPoint[] = mkLoop(2050, 52);
  const highStats: TrackTerritoryStats = territoryFromTrack(highTrack, []);
  const highRank = territoryRank(highStats.areaKm2);
  assert.equal(highRank.rank.title, '伯爵');
  const earlFief: FiefInfo = fiefNameFromTrack(highTrack, [], highRank.rank, highStats);
  assert.equal(earlFief.featureKey, 'highland');
  assert.equal(earlFief.title, '高地-伯爵');

  // ~31.36 km² (5600m × 5600m) + 围合地标 玄武湖 → 玄武湖-公爵
  const bigTrack: WalkPoint[] = mkLoop(5600, 14);
  const centerGeo: GeoPoint = offset(base, 500, 90);
  const xuanwuPlace: Place = {
    id: 'real-osm-xwl',
    name: '玄武湖公园',
    area: Area.River,
    category: 'lake',
    emoji: '🌊',
    rarity: Rarity.Hidden,
    why: '城市中心湖泊',
    task: '沿着堤岸走一段',
    hints: [],
    mapPoint: { x: 0.5, y: 0.5 },
    radiusMeters: 40,
    coordinate: { latitude: centerGeo.latitude, longitude: centerGeo.longitude },
    address: '玄武区',
    source: 'osm'
  };
  const bigStats: TrackTerritoryStats = territoryFromTrack(bigTrack, [xuanwuPlace]);
  const bigRank = territoryRank(bigStats.areaKm2);
  assert.equal(bigRank.rank.title, '公爵');
  const dukeFief: FiefInfo = fiefNameFromTrack(bigTrack, [xuanwuPlace], bigRank.rank, bigStats);
  assert.equal(preserveLandmarkName('玄武湖公园'), '玄武湖');
  assert.equal(dukeFief.title, '玄武湖-公爵');
  assert.equal(dukeFief.featureKey, 'waterfront');

  // 分享卡布局透传纹章名与轨迹线
  const layout: ShareCardLayout = shareCardLayout(
    bigStats,
    bigRank,
    1777593600000,
    dukeFief,
    bigStats.trackSegmentsFlat
  );
  assert.equal(layout.title, '玄武湖-公爵');
  assert.equal(layout.crest, 'wave');
  assert.ok(layout.trackSegments !== undefined && layout.trackSegments.length === 1);
  assert.equal(fitSegmentsToBox(bigStats.trackSegmentsFlat, bigStats.hull, 0, 0, 292, 292).length, 1);
});

test('同频暗号：支持刷新暗号与加入/退出好友同频代码并持久化', async (): Promise<void> => {
  const kv: MemoryKV = new MemoryKV();
  await initStore(kv, true);
  const store: WalkaholicStoreApi = getStore();
  const initialCode: string = store.snapshot().togetherCode;
  assert.ok(initialCode.length >= 6);

  const nextCode: string = store.regenerateTogetherCode();
  assert.notEqual(nextCode, initialCode, '换一个应生成新同频暗号');
  assert.equal(store.snapshot().togetherCode, nextCode);

  assert.equal(store.joinTogetherCode('  ab9921  '), true);
  assert.equal(store.snapshot().joinedTogetherCode, 'AB9921');
  assert.equal(store.joinTogetherCode('!@#'), false, '非法暗号应拒绝');

  await initStore(kv, true);
  assert.equal(getStore().snapshot().togetherCode, nextCode, '新暗号应在重启后保留');
  assert.equal(getStore().snapshot().joinedTogetherCode, 'AB9921', '加入的好友暗号应在重启后保留');

  assert.equal(getStore().joinTogetherCode(''), true);
  assert.equal(getStore().snapshot().joinedTogetherCode, undefined);
});

// ============================================================
// Runner
// ============================================================

async function main(): Promise<void> {
  let failures: number = 0;
  for (let i = 0; i < cases.length; i += 1) {
    const item: TestCase = cases[i];
    try {
      await item.run();
      console.log('PASS · ' + item.name);
    } catch (error) {
      failures += 1;
      let message: string = '';
      if (error instanceof Error) message = error.message;
      else message = String(error);
      console.log('FAIL · ' + item.name + ' — ' + message);
    }
  }
  console.log('');
  console.log('测试结果：' + String(cases.length - failures) + '/' + String(cases.length) + ' 通过');
  if (failures > 0) {
    console.log('存在失败用例');
    process.exitCode = 1;
  } else {
    console.log('全部通过');
  }
}

main().catch((error: unknown): void => {
  let message: string = '';
  if (error instanceof Error) message = error.message;
  else message = String(error);
  console.log('测试运行器异常：' + message);
  process.exitCode = 1;
});

test('拍照验证：HEIC/HEIF 明确识别为格式问题（不能误报「相机没开定位」）', () => {
  const brands: string[] = ['heic', 'heix', 'hevc', 'mif1', 'avif'];
  for (const brand of brands) {
    const bytes: Uint8Array = new Uint8Array(64);
    // ISO BMFF: [4字节 size]['f','t','y','p'][brand]
    bytes[3] = 24;
    const ftyp: string = 'ftyp';
    for (let i = 0; i < 4; i += 1) bytes[4 + i] = ftyp.charCodeAt(i);
    for (let i = 0; i < 4; i += 1) bytes[8 + i] = brand.charCodeAt(i);
    const r: PhotoGpsResult = parseExifGps(bytes);
    assert.equal(r.ok, false, brand + ' 不应解析成功');
    assert.equal(r.reason, 'heicUnsupported', brand + ' 应识别为 HEIC');
    assert.ok(photoFailText(r.reason as PhotoGpsFailure).includes('HEIF'),
      brand + ' 标题应说明是 HEIF 格式');
    assert.ok(photoFailHowto(r.reason as PhotoGpsFailure).includes('JPEG'),
      brand + ' 指引应告诉用户切到 JPEG');
  }
});

test('拍照验证：失败提示必须是可分步照做的（不能只说「没有位置信息」）', () => {
  const reasons: PhotoGpsFailure[] = ['noExif', 'noGpsTag', 'pngNoExif', 'heicUnsupported',
    'tooFar', 'incompleteGps', 'invalidGps', 'notImage', 'brokenExif', 'noData'];
  for (const r of reasons) {
    const steps: string[] = photoFailSteps(r);
    assert.ok(steps.length >= 2, r + ' 必须至少给 2 步可操作指引，实际 ' + String(steps.length));
    const joined: string = steps.join(' ');
    assert.ok(/设置|打开|走近|拍|选|换|确认|走到/.test(joined),
      r + ' 的指引必须包含具体动作，实际：' + joined);
    assert.ok(joined.length > photoFailText(r).length + 8,
      r + ' 的指引不能只是重复标题');
  }
});

test('拍照验证：iPhone 关键场景的指引要对', () => {
  const noExif: string = photoFailSteps('noExif').join(' ');
  assert.ok(noExif.includes('截图'), '无 EXIF 必须提醒别用截图');
  assert.ok(noExif.includes('相机'), '无 EXIF 必须提醒用相机');
  const noGps: string = photoFailSteps('noGpsTag').join(' ');
  assert.ok(noGps.includes('位置信息') || noGps.includes('定位'),
    '相机没开定位必须提到位置信息/定位设置项');
});

test('方向偏好：只在所选方向的扇区里挑，绝不跨方向', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  // 东边 800m、西边 800m、南边 800m、北边 800m 各放一个候选
  const mk = (id: string, bearingDeg: number): PoiCandidate => {
    const p: GeoPoint = offset(origin, 800, bearingDeg);
    return { id: id, name: '某某公园', latitude: p.latitude, longitude: p.longitude } as PoiCandidate;
  };
  const candidates: PoiCandidate[] = [
    mk('east', 90), mk('west', 270), mk('south', 180), mk('north', 0)
  ];
  // 向「东」探索 → 100 次都不该挑到西/南/北
  let eastHits: number = 0;
  for (let i = 0; i < 100; i += 1) {
    const picked = pickCandidate(candidates, {
      origin: origin, mood: 'relax' as Mood, relax: 0,
      minDistance: 100, maxDistance: 3000,
      random: (i + 1) / 101, direction: 90
    });
    assert.ok(picked !== undefined, '应向东挑到候选');
    if (picked === undefined) return;
    assert.equal(picked.candidate.id, 'east', '向东探索不能挑到 ' + picked.candidate.id);
    eastHits += 1;
  }
  assert.equal(eastHits, 100);
});

test('方向偏好：扇区内没有候选时回退全向（不因方向没货而失败）', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  // 只有东边有候选，但用户要求「北」
  const p: GeoPoint = offset(origin, 800, 90);
  const candidates: PoiCandidate[] = [
    { id: 'east', name: '某某公园', latitude: p.latitude, longitude: p.longitude } as PoiCandidate
  ];
  const picked = pickCandidate(candidates, {
    origin: origin, mood: 'relax' as Mood, relax: 0,
    minDistance: 100, maxDistance: 3000, random: 0.5, direction: 0
  });
  assert.ok(picked !== undefined, '北向没货时应回退到东边，而不是报失败');
  if (picked === undefined) return;
  assert.equal(picked.candidate.id, 'east');
});

test('方向偏好：不传 direction 时行为与旧版一致（全向）', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const mk = (id: string, bearingDeg: number): PoiCandidate => {
    const p: GeoPoint = offset(origin, 800, bearingDeg);
    return { id: id, name: '某某公园', latitude: p.latitude, longitude: p.longitude } as PoiCandidate;
  };
  const candidates: PoiCandidate[] = [mk('north', 0), mk('south', 180), mk('east', 90), mk('west', 270)];
  const seen: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    const picked = pickCandidate(candidates, {
      origin: origin, mood: 'relax' as Mood, relax: 0,
      minDistance: 100, maxDistance: 3000, random: (i + 1) / 61
    });
    if (picked !== undefined) seen.push(picked.candidate.id);
  }
  const unique: string[] = [];
  for (let i = 0; i < seen.length; i += 1) if (unique.indexOf(seen[i]) < 0) unique.push(seen[i]);
  assert.ok(unique.length >= 2, '全向时应该能挑到多个方向，实际只有 ' + unique.join(','));
});

test('方向偏好：四个方向各自只命中自己扇区', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const mk = (id: string, bearingDeg: number): PoiCandidate => {
    const p: GeoPoint = offset(origin, 800, bearingDeg);
    return { id: id, name: '某某公园', latitude: p.latitude, longitude: p.longitude } as PoiCandidate;
  };
  const candidates: PoiCandidate[] = [mk('north', 0), mk('east', 90), mk('south', 180), mk('west', 270)];
  const expect: string[] = ['north', 'east', 'south', 'west'];
  const bearings: number[] = [0, 90, 180, 270];
  for (let d = 0; d < 4; d += 1) {
    for (let i = 0; i < 20; i += 1) {
      const picked = pickCandidate(candidates, {
        origin: origin, mood: 'relax' as Mood, relax: 0,
        minDistance: 100, maxDistance: 3000,
        random: (i + 1) / 21, direction: bearings[d]
      });
      assert.ok(picked !== undefined);
      if (picked === undefined) continue;
      assert.equal(picked.candidate.id, expect[d],
        '方向 ' + String(bearings[d]) + '° 不该挑到 ' + picked.candidate.id);
    }
  }
});

test('方向偏好：angularGap 计算正确（含跨 0° 边界）', () => {
  assert.equal(angularGap(0, 0), 0);
  assert.equal(angularGap(10, 350), 20, '跨 0° 边界应是 20 不是 340');
  assert.equal(angularGap(350, 10), 20);
  assert.equal(angularGap(0, 180), 180);
  assert.equal(angularGap(90, 270), 180);
  assert.equal(angularGap(45, 90), 45);
});

// ============================================================
// 动态重新规划路线（偏航自动重算）
// ============================================================

test('偏航重规划：正常在路上走时不该重算', () => {
  assert.equal(shouldReroute({
    offRoute: 5,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), false);
});

test('偏航重规划：偏离超过阈值且冷却结束 → 要重算', () => {
  assert.equal(shouldReroute({
    offRoute: REROUTE_OFF_METERS + 10,
    accuracyMeters: 0,
    msSinceLastPlan: REROUTE_COOLDOWN_MS + 1,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), true);
});

test('偏航重规划：冷却期内的第二次偏航不重算（防打爆接口）', () => {
  assert.equal(shouldReroute({
    offRoute: 200,
    accuracyMeters: 0,
    msSinceLastPlan: 3000,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), false);
});

test('偏航重规划：上一次还在算的时候不并发', () => {
  assert.equal(shouldReroute({
    offRoute: 200,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: true,
    pending: true,
    remainingMeters: 800,
    paused: false
  }), false);
});

test('偏航重规划：快到目的地就不重算了（剩余距离会乱跳）', () => {
  assert.equal(shouldReroute({
    offRoute: 200,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: true,
    pending: false,
    remainingMeters: REROUTE_NEAR_TARGET_METERS - 10,
    paused: false
  }), false);
});

test('偏航重规划：暂停中不重算（用户坐着休息）', () => {
  assert.equal(shouldReroute({
    offRoute: 200,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: true
  }), false);
});

test('偏航重规划：手上没有路线时不该重算（先规划才有得重算）', () => {
  assert.equal(shouldReroute({
    offRoute: 200,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: false,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), false);
});

test('偏航重规划：offRoute 非法值不触发', () => {
  assert.equal(shouldReroute({
    offRoute: NaN,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), false);
  assert.equal(shouldReroute({
    offRoute: -1,
    accuracyMeters: 0,
    msSinceLastPlan: 60000,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), false);
});

test('偏航重规划：恰好等于阈值才触发（边界）', () => {
  assert.equal(shouldReroute({
    offRoute: REROUTE_OFF_METERS,
    accuracyMeters: 0,
    msSinceLastPlan: REROUTE_COOLDOWN_MS,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  }), true);
});

test('偏航重规划：GPS 精度差时阈值自动放大（精度 40m → 需偏离 60m）', () => {
  const base = {
    msSinceLastPlan: REROUTE_COOLDOWN_MS + 1,
    hasRoute: true,
    pending: false,
    remainingMeters: 800,
    paused: false
  };
  // 精度 40m × 1.5 = 60m，偏离 50m 还不够
  assert.equal(shouldReroute(Object.assign({}, base, { offRoute: 50, accuracyMeters: 40 })), false);
  // 偏离 61m 才触发
  assert.equal(shouldReroute(Object.assign({}, base, { offRoute: 61, accuracyMeters: 40 })), true);
  // 精度好（5m）时 46m 就触发
  assert.equal(shouldReroute(Object.assign({}, base, { offRoute: 46, accuracyMeters: 5 })), true);
});

test('偏航重规划：与 iOS 阈值对齐（45m / 12s）', () => {
  assert.equal(REROUTE_OFF_METERS, 45, '阈值应与 iOS max(45, accuracy*1.5) 一致');
  assert.equal(REROUTE_COOLDOWN_MS, 12000, '冷却应与 iOS 的 12s 一致');
});

// ============================================================
// 抽盒去重：卡片 id 与候选 id 的写法不一致
// ============================================================

test('去重归一化：real- / curated- 前缀都剥掉', () => {
  assert.equal(normalizePlaceIDForExclusion('curated-poi-12'), 'poi-12');
  assert.equal(normalizePlaceIDForExclusion('real-amap-B0FFH'), 'amap-B0FFH');
  assert.equal(normalizePlaceIDForExclusion('real-curated-poi-12'), 'poi-12');
  assert.equal(normalizePlaceIDForExclusion('poi-12'), 'poi-12');
  assert.equal(normalizePlaceIDForExclusion('amap-B0FFH'), 'amap-B0FFH');
  assert.equal(normalizePlaceIDForExclusion(''), '');
});

test('去重归一化：同一地点的不同写法要判为相同', () => {
  // 卡片里存的是 poi-12（makeCuratedPlace 用原始 poi.id），候选池里是 curated-poi-12
  assert.equal(isSamePlaceID('poi-12', 'curated-poi-12'), true);
  // 真实点：卡片存 real-amap-xxx，候选池是 amap-xxx
  assert.equal(isSamePlaceID('real-amap-xxx', 'amap-xxx'), true);
  // 不同地点不能误判
  assert.equal(isSamePlaceID('poi-12', 'poi-13'), false);
  assert.equal(isSamePlaceID('amap-A', 'amap-B'), false);
  assert.equal(isSamePlaceID('poi-12', 'amap-poi-12'), false);
});

test('去重排除表：每条 id 铺成「原样 + 归一化」两种写法', () => {
  const keys: Set<string> = exclusionKeys(['poi-12', 'real-amap-B0FF']);
  assert.ok(keys.has('poi-12'));
  assert.ok(keys.has('real-amap-B0FF'));
  // 归一化结果也要在里面 —— 候选侧再 normalize 一次就能对上
  assert.ok(keys.has('amap-B0FF'), '归一化写法要铺进去');
  assert.equal(exclusionKeys(undefined).size, 0);
});

test('去重：候选 id 归一化后能与排除表里的卡片 id 对上', () => {
  // buildPool 的判定是 has(candidate.id) || has(normalize(candidate.id))，
  // 所以这里验证「候选侧归一化」这一半能对上。
  const keys: Set<string> = exclusionKeys(['poi-12']);
  assert.equal(keys.has('curated-poi-12'), false, '原始 curated id 不在表里（正常）');
  assert.equal(keys.has(normalizePlaceIDForExclusion('curated-poi-12')), true,
    '归一化后必须命中，否则排除表形同虚设');
});

test('去重：策展候选不会和已收录卡片重复抽中（真实 bug 回归）', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const spot: GeoPoint = offset(origin, 800, 90);
  const candidates: PoiCandidate[] = [
    // 候选池里的写法
    { id: 'curated-poi-12', name: '某某公园', latitude: spot.latitude, longitude: spot.longitude } as PoiCandidate
  ];
  // 卡片里存的写法：poi-12
  const picked = pickCandidate(candidates, {
    origin: origin, mood: 'relax' as Mood, relax: 0,
    minDistance: 100, maxDistance: 3000,
    random: 0.5, excludedIDs: ['poi-12']
  });
  assert.equal(picked, undefined, '已收录的策展点不该再被抽中');
});

test('去重：重抽同一处（未收录、只在 drawnPlaceIDs 里）也要排除', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const spot: GeoPoint = offset(origin, 800, 90);
  const candidates: PoiCandidate[] = [
    { id: 'amap-B0FFH', name: '某某公园', latitude: spot.latitude, longitude: spot.longitude } as PoiCandidate
  ];
  // 抽到过但没走完：卡片里没有，只在 drawnPlaceIDs 里存 real-amap-B0FFH
  const picked = pickCandidate(candidates, {
    origin: origin, mood: 'relax' as Mood, relax: 0,
    minDistance: 100, maxDistance: 3000,
    random: 0.5, excludedIDs: ['real-amap-B0FFH']
  });
  assert.equal(picked, undefined, '抽到过没走完的地点也不该重抽');
});

test('去重：排除表不影响未去过的地点', () => {
  const origin: GeoPoint = { latitude: 32.06, longitude: 118.77 };
  const a: GeoPoint = offset(origin, 800, 90);
  const b: GeoPoint = offset(origin, 900, 180);
  const candidates: PoiCandidate[] = [
    { id: 'amap-AAA', name: '某某公园', latitude: a.latitude, longitude: a.longitude } as PoiCandidate,
    { id: 'amap-BBB', name: '某某书店', latitude: b.latitude, longitude: b.longitude } as PoiCandidate
  ];
  const picked = pickCandidate(candidates, {
    origin: origin, mood: 'relax' as Mood, relax: 0,
    minDistance: 100, maxDistance: 3000,
    random: 0.5, excludedIDs: ['amap-AAA']
  });
  assert.ok(picked !== undefined, '还有一个没去过的，应该抽得出来');
  if (picked === undefined) return;
  assert.equal(picked.candidate.id, 'amap-BBB');
});
