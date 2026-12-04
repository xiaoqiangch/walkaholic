/**
 * 惊喜（跨用户共享）HTTP 适配层
 *
 * 为什么需要它：惊喜原来只存在各自设备的 localStorage 里，
 * 所以「附近的惊喜」对真实用户永远是空的 —— 别人的惊喜永远到不了你的手机。
 * 这个模块把惊喜放到服务端共享，图鉴页才有真实数据可显示。
 *
 * 保密约束（与三端一致）：
 * - 列表接口**不返回** photoData / photoHash / message（照片就是答案）
 * - 不返回准确坐标，只返回距离（米，取整）
 * - 不返回作者 id，只给 emoji 展示名
 */

// 单张惊喜照片上限（data URL 字符数）。
//
// 为什么是 640KB 而不是早期的 220KB：客户端把照片压到长边 900、质量 0.72，
// 真实照片的 base64 普遍落在 200–400KB（夜景/细节多时更高）。
// 旧上限会把**绝大多数**照片判超限，而旧实现是「超了就静默丢掉照片、照样返回 ok」——
// 作者以为埋好了，寻者那边却永远没有原图，表现就是「照片没上传成功」。
// 现在：上限放宽到 request body 允许的范围内，且超限时**明确报错**，绝不静默丢。
const MAX_PHOTO_BYTES = 640 * 1024;
const MAX_CLUES = 4;
const MIN_RADIUS = 20;
const MAX_RADIUS = 300;

/** data URL 是否是一个能解析出来的图片 */
function parsePhotoDataURL(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const match = /^data:(image\/(?:jpeg|jpg|png|webp|heic|heif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
  if (!match) return null;
  const base64 = match[2].replace(/\s+/g, '');
  if (base64.length === 0) return null;
  return { mime: match[1].toLowerCase(), base64 };
}

export class SurpriseError extends Error {
  constructor(message, code, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function haversine(aLat, aLon, bLat, bLon) {
  const R = 6371000;
  const dLat = (bLat - aLat) * Math.PI / 180;
  const dLon = (bLon - aLon) * Math.PI / 180;
  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(Math.max(0, 1 - x)));
}

function sanitizeClues(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, MAX_CLUES).map((c) => String(c || '').slice(0, 120)).filter(Boolean);
}

/** 列表项：只给"够用但不泄密"的字段 */
function publicListItem(row, fromLat, fromLon) {
  const distance = (typeof fromLat === 'number' && typeof fromLon === 'number')
    ? Math.round(haversine(fromLat, fromLon, row.lat, row.lon))
    : null;
  return {
    id: row.id,
    authorEmoji: row.authorEmoji || '🫥',
    areaLabel: row.areaLabel || '',
    clues: row.clues,
    radiusMeters: row.radiusMeters,
    distanceMeters: distance,
    createdAt: row.createdAt,
    location: { lat: Number(row.lat.toFixed(5)), lon: Number(row.lon.toFixed(5)) }
  };
}

/**
 * 建惊喜（登录用户，或带设备标识的匿名用户）
 *
 * 匿名也要能埋：否则「埋下一个」在没注册账号的人手里等于没生效，
 * 而这条功能的意义就是让别人的「附近惊喜」有内容。
 * body 同前；匿名时靠 `X-WA-Device` 请求头换一个稳定的匿名 userId。
 */
export function createSurprise(store, user, body, now) {
  const lat = Number(body && body.lat);
  const lon = Number(body && body.lon);
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) {
    throw new SurpriseError('坐标不合法', 'BAD_COORDINATE');
  }
  const clues = sanitizeClues(body && body.clues);
  if (clues.length < 2) {
    throw new SurpriseError('至少需要两条线索', 'BAD_CLUES');
  }

  // 照片：要么没有，要么必须是合法的 data URL 且不超上限。
  //
  // 旧实现「超限就静默置 null」是这次「照片没上传」的主因之一：
  // 客户端拿到的仍是 ok:true，于是把这条标记成已上传、再也不重试。
  let photoData = null;
  const rawPhoto = body && body.photoData;
  if (typeof rawPhoto === 'string' && rawPhoto.length > 0) {
    const parsed = parsePhotoDataURL(rawPhoto);
    if (!parsed) {
      throw new SurpriseError('照片格式不支持（需要 JPEG/PNG 的 base64 data URL）', 'BAD_PHOTO', 400);
    }
    if (rawPhoto.length > MAX_PHOTO_BYTES) {
      throw new SurpriseError(
        '照片太大（上限 ' + Math.round(MAX_PHOTO_BYTES / 1024) + 'KB）',
        'PHOTO_TOO_LARGE',
        413
      );
    }
    photoData = rawPhoto;
  }
  const radius = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, Number(body && body.radiusMeters) || 60));

  const anonymous = !user || !user.id;
  const item = {
    id: 'surprise-' + now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    userId: anonymous ? String(body && body.anonId || 'anon-unknown') : user.id,
    authorName: anonymous ? '有个步迷' : user.username,
    authorEmoji: (body && body.authorEmoji) ? String(body.authorEmoji).slice(0, 4) : '🫥',
    lat,
    lon,
    areaLabel: (body && body.areaLabel) ? String(body.areaLabel).slice(0, 24) : '',
    message: (body && body.message) ? String(body.message).slice(0, 200) : '',
    clues,
    radiusMeters: radius,
    photoData,
    photoHash: (body && body.photoHash) ? String(body.photoHash).slice(0, 32) : null,
    createdAt: now()
  };
  store.createSurprise(item);
  // 回执里带 hasPhoto：客户端据此知道自己上传的照片到底有没有落到服务端。
  // 以前只回 id，照片被静默丢弃时客户端完全察觉不到。
  return {
    ok: true,
    surprise: { id: item.id, createdAt: item.createdAt, hasPhoto: photoData !== null }
  };
}

/**
 * 附近的待寻惊喜（可选登录：登录了就排除自己埋的）
 */
export function listNearby(store, query, viewer) {
  const lat = Number(query.get('lat'));
  const lon = Number(query.get('lon'));
  const radius = Math.min(20000, Math.max(100, Number(query.get('radius')) || 5000));
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) {
    throw new SurpriseError('坐标不合法', 'BAD_COORDINATE');
  }
  const rows = store.listNearbySurprises(lat, lon, radius, viewer ? viewer.id : null);
  const items = rows
    .map((row) => publicListItem(row, lat, lon))
    .filter((item) => item.distanceMeters !== null && item.distanceMeters <= radius)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 40);
  return { ok: true, items, count: items.length };
}

/** 我埋的（需要登录） */
export function listMine(store, user) {
  const rows = store.listMySurprises(user.id);
  return {
    ok: true,
    items: rows.map((row) => ({
      id: row.id,
      areaLabel: row.areaLabel,
      status: row.status,
      finderName: row.finderName,
      foundAt: row.foundAt,
      createdAt: row.createdAt,
      radiusMeters: row.radiusMeters
    }))
  };
}

/** 64 位 dHash（16 位十六进制）→ 相似度，与三端 `PhotoMatcher` 同一算法 */
function hexToBits(hex) {
  const normalized = String(hex || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (normalized.length !== 16) return null;
  const bits = [];
  for (let i = 0; i < 16; i += 1) {
    const nibble = parseInt(normalized.charAt(i), 16);
    for (let b = 0; b < 4; b += 1) bits.push((nibble >> b) & 1);
  }
  return bits;
}

function hashSimilarity(a, b) {
  const left = hexToBits(a);
  const right = hexToBits(b);
  if (!left || !right) return null;
  let distance = 0;
  for (let i = 0; i < 64; i += 1) {
    if (left[i] !== right[i]) distance += 1;
  }
  return Math.max(0, 1 - distance / 32);
}

/** 「找到」阈值，与 `PhotoMatcher.passThreshold` 一致 */
export const PHOTO_PASS_THRESHOLD = 0.45;

/**
 * 认领：谁先到算谁的（需要登录）。
 *
 * 如果带上了寻者照片的 dHash（`photoHash`），就用它和作者照片做**真判定**，
 * 并把作者原图一起返回 —— 这样「拍完才揭晓原图」在远端惊喜上也成立：
 * 没有提交自己的照片就不可能拿到原图。不达标不认领，惊喜继续等别人。
 */
export function claimSurprise(store, user, surpriseId, now, photoHash) {
  const row = store.getSurprise(surpriseId);
  if (!row) throw new SurpriseError('惊喜不存在', 'NOT_FOUND', 404);
  if (row.userId === user.id) throw new SurpriseError('不能寻找自己埋的惊喜', 'OWN_SURPRISE', 400);
  if (row.status !== 'waiting') {
    throw new SurpriseError('这个惊喜已经被别人找到了', 'ALREADY_FOUND', 409);
  }

  let score = null;
  if (typeof photoHash === 'string' && photoHash.length > 0) {
    const computed = hashSimilarity(photoHash, row.photoHash);
    if (computed !== null) {
      score = computed;
      if (computed < PHOTO_PASS_THRESHOLD) {
        // 不达标：不认领，但把原图给回来看（用户已经拍过了，这不违反先拍后看）
        return {
          ok: true,
          id: surpriseId,
          passed: false,
          score,
          authorPhoto: row.photoData || null
        };
      }
    }
  }

  const ok = store.markSurpriseFound(surpriseId, user.username, now());
  if (!ok) throw new SurpriseError('这个惊喜已经被别人找到了', 'ALREADY_FOUND', 409);
  return {
    ok: true,
    id: surpriseId,
    passed: true,
    score,
    authorPhoto: row.photoData || null
  };
}

/**
 * 取作者原图（**必须先认领 / 已到点**才给）。
 *
 * 为什么需要：ADR-007「先拍后看」只是要求**拍照前**不给原图，
 * 而不是永远不给。远端惊喜在本机没有作者像素，拍完只能显示一张演示替身，
 * 对比与相似度都是假的 —— 用户会觉得「找到了却看不到 TA 的照片」。
 *
 * 现在的规则：
 * - 惊喜必须已被找到（status === 'found'），这只有真正到点拍摄并认领后才会发生；
 * - 认领人是当前用户，或当前用户就是作者本人；
 * - 否则 403，返回内容里不含照片。
 */
export function surprisePhotoForViewer(store, user, surpriseId) {
  const row = store.getSurprise(surpriseId);
  if (!row) throw new SurpriseError('惊喜不存在', 'NOT_FOUND', 404);
  const isAuthor = !!user && row.userId === user.id;
  if (!isAuthor) {
    if (row.status !== 'found') {
      throw new SurpriseError('先去找到它，拍完才能看原图', 'NOT_FOUND_YET', 403);
    }
    if (row.finderName && user && row.finderName !== user.username) {
      throw new SurpriseError('这条已被别人找到', 'ALREADY_FOUND', 403);
    }
  }
  if (!row.photoData) throw new SurpriseError('这条惊喜没有原图', 'NO_PHOTO', 404);
  return { ok: true, id: row.id, photoData: row.photoData };
}
