"use strict";
/**
 * 步迷 Walkaholic · HarmonyOS 逻辑层 — 多数据源 POI
 *
 * 移植自 prototype/web/providers.js，但去掉了 Web 专属的 JSONP：
 * 鸿蒙是原生 App，`@ohos.net.http` 直接 GET 即可拿到 JSON（无 CORS 限制）。
 *
 * 四个数据源（parity.md §1）：
 *   1. 高德  restapi.amap.com/v3/place/around（请求/返回 GCJ-02 → 转换）
 *   2. 百度  api.map.baidu.com/place/v2/search（请求/返回 BD-09 → 转换）
 *   3. OSM   Overpass（3 镜像容错，单端点 4.5s、整体 8s）
 *   4. 维基  zh.wikipedia.org geosearch（带缩略图）
 *
 * 所有对外坐标一律 WGS-84；解析函数是纯函数，方便 Node fixture 测试。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROVIDER_IDS = exports.OVERPASS_TOTAL_TIMEOUT_MS = exports.OVERPASS_ENDPOINT_TIMEOUT_MS = exports.WIKI_TIMEOUT_MS = exports.BAIDU_TIMEOUT_MS = exports.AMAP_TIMEOUT_MS = exports.BAIDU_PAGE_SIZE = exports.AMAP_MAX_PAGES = exports.AMAP_PAGE_SIZE = exports.OVERPASS_ENDPOINTS = exports.WIKI_ENDPOINT = exports.BAIDU_ENDPOINT = exports.AMAP_ENDPOINT = exports.USER_AGENT = void 0;
exports.mapCategory = mapCategory;
exports.amapUrl = amapUrl;
exports.parseAmap = parseAmap;
exports.fetchAmap = fetchAmap;
exports.baiduUrl = baiduUrl;
exports.parseBaidu = parseBaidu;
exports.fetchBaidu = fetchBaidu;
exports.overpassQuery = overpassQuery;
exports.parseOverpass = parseOverpass;
exports.fetchOSM = fetchOSM;
exports.wikiUrl = wikiUrl;
exports.parseWiki = parseWiki;
exports.fetchWiki = fetchWiki;
exports.defaultSources = defaultSources;
exports.nearby = nearby;
exports.providerLabel = providerLabel;
exports.roamNearby = roamNearby;
exports.sortCandidates = sortCandidates;
exports.moodKey = moodKey;
exports.walkMetersOf = walkMetersOf;
const types_1 = require("./types");
const geo_1 = require("./geo");
const http_1 = require("./http");
const parity_1 = require("./parity");
// ============================================================
// 端点 / 常量
// ============================================================
/**
 * 统一的 User-Agent。
 *
 * **为什么必须有**（实测踩过）：维基与 Overpass 都对「没有 UA 的请求」返回 403 / 406。
 * 浏览器会自动带 UA，所以 Web 版没暴露这个问题；鸿蒙是原生 HTTP 客户端，
 * 不设置就是空的 —— 结果免费源全挂，只剩商业源（或直接失败）。
 */
exports.USER_AGENT = 'Walkaholic-Harmony/0.7 (https://github.com/xiaoqiangch/walkaholic)';
/** 所有对外的 GET 请求都带上的默认头 */
function defaultHeaders() {
    const headers = {
        'User-Agent': exports.USER_AGENT,
        'Accept': 'application/json'
    };
    return headers;
}
exports.AMAP_ENDPOINT = 'https://restapi.amap.com/v3/place/around';
exports.BAIDU_ENDPOINT = 'https://api.map.baidu.com/place/v2/search';
exports.WIKI_ENDPOINT = 'https://zh.wikipedia.org/w/api.php';
exports.OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
];
/** 高德单页上限（offset ≤ 25）、最多翻 3 页 */
exports.AMAP_PAGE_SIZE = 25;
exports.AMAP_MAX_PAGES = 3;
/** 百度单页上限（page_size ≤ 20） */
exports.BAIDU_PAGE_SIZE = 20;
/** 单源超时 */
exports.AMAP_TIMEOUT_MS = 5000;
exports.BAIDU_TIMEOUT_MS = 5000;
exports.WIKI_TIMEOUT_MS = 2500;
exports.OVERPASS_ENDPOINT_TIMEOUT_MS = 1800;
exports.OVERPASS_TOTAL_TIMEOUT_MS = 2500;
const TAG_RULES = [
    { key: 'amenity', value: 'cafe', category: 'cafe' },
    { key: 'amenity', value: 'library', category: 'library' },
    { key: 'shop', value: 'books', category: 'bookstore' },
    { key: 'amenity', value: 'bench', category: 'bench' },
    { key: 'leisure', value: 'park', category: 'park' },
    { key: 'leisure', value: 'garden', category: 'garden' },
    { key: 'tourism', value: 'viewpoint', category: 'viewpoint' },
    { key: 'tourism', value: 'artwork', category: 'art' },
    { key: 'amenity', value: 'arts_centre', category: 'art' },
    { key: 'man_made', value: 'bridge', category: 'bridge' },
    { key: 'waterway', value: 'riverbank', category: 'river' },
    { key: 'amenity', value: 'marketplace', category: 'market' },
    { key: 'leisure', value: 'common', category: 'plaza' },
    { key: 'place', value: 'square', category: 'plaza' },
    { key: 'shop', value: 'convenience', category: 'convenience' },
    { key: 'historic', value: 'yes', category: 'historic' },
    { key: 'amenity', value: 'place_of_worship', category: 'temple' },
    { key: 'tourism', value: 'museum', category: 'museum' },
    { key: 'amenity', value: 'theatre', category: 'venue' }
];
const CATEGORY_RULES = [
    { key: 'bench', re: /长椅|长凳|座椅|条凳|bench/i },
    { key: 'bridge', re: /桥|橋|大桥|天桥|廊桥|bridge/i },
    { key: 'cafe', re: /咖啡|咖啡馆|咖啡厅|cafe|星巴克|瑞幸|manner|seesaw|m stand/i },
    { key: 'bookstore', re: /书店|書店|书城|書城|新华书店|bookstore|book shop/i },
    { key: 'library', re: /图书馆|圖書館|阅览室|library/i },
    { key: 'museum', re: /博物馆|博物館|纪念馆|紀念館|展览馆|展覽館|陈列馆|museum/i },
    { key: 'art', re: /美术馆|美術館|艺术馆|藝術館|画廊|畫廊|涂鸦|塗鴉|艺术墙|雕塑|art gallery/i },
    { key: 'park', re: /公园|公園|植物园|动物园|動物園|绿地|綠地|森林公园|park/i },
    { key: 'garden', re: /花园|花園|花圃|garden/i },
    { key: 'river', re: /河|江|湖|滨|濱|码头|碼頭|水岸|堤|river|lake|waterfront/i },
    { key: 'viewpoint', re: /观景|觀景|观景台|觀景台|天台|瞭望|塔$|电视塔|viewpoint|lookout|observation/i },
    { key: 'temple', re: /寺|庙|廟|教堂|会堂|會堂|清真|祠|道观|道觀|church|temple|cathedral|mosque/i },
    { key: 'venue', re: /音乐厅|音樂廳|剧院|劇院|剧场|劇場|戏院|戲院|大戏院|演奏厅|体育馆|體育館|体育场|體育場|影院|电影院|theatre|theater|concert|stadium/i },
    { key: 'convenience', re: /便利店|便利|超市|全家|罗森|羅森|7-11|seven-?eleven|convenience/i },
    { key: 'historic', re: /故居|旧址|舊址|会址|會址|历史建筑|歷史建築|老房子|公馆|公館|洋房|里弄|弄堂|遗址|遺址|historic/i },
    { key: 'market', re: /市集|集市|市场|市場|菜场|菜市場|夜市|market/i },
    // 注意顺序：「广场公园」「人民广场」都含「公园/广场」，
    // park 规则在 plaza 之前，所以「广场公园」正确地判成 park；
    // 「人民广场」不含「公园」，落到 plaza（广场就是广场）。
    { key: 'plaza', re: /广场|廣場|步行街|plaza|square/i }
];
/**
 * 把各家原始类别 / 名称映射到 17 类之一（兜底 plaza）。
 *
 * 匹配顺序很重要（实测踩过）：
 *   1. **先只看名称** —— 名称最可信。例：「国际饭店」应命 historic，
 *      但若把简介一起拼进去，简介里提到「人民公园」就会先命中 park，把饭店判成公园。
 *   2. 名称没线索，再看原始类别 / 简介。
 */
function mapCategory(raw, name) {
    const trimmedName = name === undefined ? '' : name;
    if (trimmedName.length > 0) {
        for (let i = 0; i < CATEGORY_RULES.length; i += 1) {
            if (CATEGORY_RULES[i].re.test(trimmedName))
                return CATEGORY_RULES[i].key;
        }
    }
    const rawText = raw === undefined ? '' : raw;
    if (rawText.length > 0) {
        for (let i = 0; i < CATEGORY_RULES.length; i += 1) {
            if (CATEGORY_RULES[i].re.test(rawText))
                return CATEGORY_RULES[i].key;
        }
    }
    return 'plaza';
}
// ============================================================
// 小工具
// ============================================================
function readString(record, key) {
    const value = record[key];
    if (typeof value === 'string')
        return value;
    // 高德 / 百度的 status 有时是数字（1 / 0），统一按文本处理
    if (typeof value === 'number' && isFinite(value))
        return String(value);
    return '';
}
function readNumber(record, key) {
    const value = record[key];
    if (typeof value === 'number' && isFinite(value))
        return value;
    if (typeof value === 'string' && value.length > 0) {
        const parsed = Number(value);
        if (isFinite(parsed))
            return parsed;
    }
    return NaN;
}
function readArray(record, key) {
    const value = record[key];
    return Array.isArray(value) ? value : [];
}
function readRecord(record, key) {
    const value = record[key];
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return undefined;
    return value;
}
function trimmedOrEmpty(value) {
    return value.replace(/\s+/g, ' ').trim();
}
function clampNumber(value, min, max) {
    if (!isFinite(value))
        return min;
    if (value < min)
        return min;
    if (value > max)
        return max;
    return value;
}
// ============================================================
// 高德
// ============================================================
/** 构造高德周边搜索 URL（WGS-84 入参，内部转 GCJ-02） */
function amapUrl(latitude, longitude, radiusMeters, limit, page, keywords, key) {
    const gcj = (0, geo_1.wgs84ToGcj02)(latitude, longitude);
    const offset = clampNumber(Math.round(limit), 1, exports.AMAP_PAGE_SIZE);
    let url = exports.AMAP_ENDPOINT +
        '?key=' + encodeURIComponent(key) +
        '&location=' + gcj.longitude.toFixed(6) + ',' + gcj.latitude.toFixed(6) +
        '&radius=' + String(Math.round(radiusMeters)) +
        '&offset=' + String(offset) +
        '&page=' + String(page > 0 ? page : 1) +
        '&extensions=all';
    if (keywords.length > 0) {
        url += '&keywords=' + encodeURIComponent(keywords);
    }
    return url;
}
/**
 * 解析高德周边搜索响应（纯函数，fixture 可测）。
 * - `location` 是 GCJ-02「lon,lat」→ 转 WGS-84
 * - `type` 形如「餐饮服务;咖啡厅;…」→ 取最后一段做类别
 * - 返回坐标一律 WGS-84
 */
function parseAmap(json) {
    const out = [];
    if (readString(json, 'status') !== '1')
        return out;
    const pois = readArray(json, 'pois');
    for (let i = 0; i < pois.length; i += 1) {
        const raw = pois[i];
        if (typeof raw !== 'object' || raw === null)
            continue;
        const poi = raw;
        const name = trimmedOrEmpty(readString(poi, 'name'));
        if (name.length === 0)
            continue;
        const locationText = readString(poi, 'location');
        const parts = locationText.split(',');
        if (parts.length < 2)
            continue;
        const gcjLon = Number(parts[0]);
        const gcjLat = Number(parts[1]);
        if (!isFinite(gcjLat) || !isFinite(gcjLon))
            continue;
        const wgs = (0, geo_1.gcj02ToWgs84)(gcjLat, gcjLon);
        let typeText = readString(poi, 'type');
        const typeParts = typeText.split(';');
        const lastType = typeParts.length > 0 ? typeParts[typeParts.length - 1] : typeText;
        // photos[]: [{ title, url }]
        let photoUrl = '';
        const photos = readArray(poi, 'photos');
        if (photos.length > 0) {
            const first = photos[0];
            if (typeof first === 'object' && first !== null) {
                photoUrl = readString(first, 'url');
            }
        }
        let address = trimmedOrEmpty(readString(poi, 'address'));
        if (address.length === 0) {
            const city = trimmedOrEmpty(readString(poi, 'cityname'));
            const district = trimmedOrEmpty(readString(poi, 'adname'));
            const pieces = [];
            if (city.length > 0)
                pieces.push(city);
            if (district.length > 0)
                pieces.push(district);
            address = pieces.join(' · ');
        }
        const idText = trimmedOrEmpty(readString(poi, 'id'));
        const candidate = {
            id: 'amap-' + (idText.length > 0 ? idText : (gcjLat.toFixed(6) + '_' + gcjLon.toFixed(6))),
            name: name,
            latitude: wgs.latitude,
            longitude: wgs.longitude,
            category: mapCategory(lastType, name),
            source: 'amap'
        };
        if (address.length > 0)
            candidate.address = address;
        if (photoUrl.length > 0) {
            candidate.photoUrl = photoUrl;
            candidate.photoCredit = '高德地图';
        }
        out.push(candidate);
    }
    return out;
}
/** 单个地标关键字查询（失败返回空数组，不抛错 —— 普通搜索还会兜着） */
async function fetchAmapKeyword(client, latitude, longitude, radiusMeters, keyword, key) {
    try {
        const body = await (0, http_1.requestText)(client, {
            url: amapUrl(latitude, longitude, radiusMeters, exports.AMAP_PAGE_SIZE, 1, keyword, key),
            method: 'GET',
            headers: defaultHeaders(),
            timeoutMs: exports.AMAP_TIMEOUT_MS
        });
        const json = (0, http_1.parseJson)(body);
        if (readString(json, 'status') !== '1')
            return [];
        return parseAmap(json);
    }
    catch (error) {
        return [];
    }
}
/** 高德：keywords 一次 + 普通页最多 3 页 */
async function fetchAmap(client, latitude, longitude, radiusMeters, limit, key, lightweight) {
    const collected = [];
    const isLightweight = lightweight === true;
    // ① 地标关键字查询（风景名胜/博物馆/美食街…）——先拿到「值得走」的点
    //
    // 注意两个实测坑：
    //   a) parity.md 里关键字用 `|` 分隔，那是**规格写法**；把整串丢给高德会返回 count=0（静默空）。
    //      所以必须拆成单个词逐个查。
    //   b) 高德有 QPS 上限，短时间连发会返回 CUQPS_HAS_EXCEEDED_THE_LIMIT。
    //      所以只查前几个词，且任何一个失败都直接放弃（普通搜索还兜着）。
    //   远程漫游每次要撒 4 个点 × 多个源，代价更高，所以再收到 1 个词。
    //
    // 性能：这几个词**并发**发出去。以前是串行 await，3 个词 × 8s 超时
    // 最坏能拖 24 秒 —— 抽盒「转很久」的主因之一。
    // 性能关键：关键字批与翻页批**一次性并发**发出，
    // 而不是「先等关键字回来、再发翻页」。旧写法是两轮 await，
    // 最坏 2 × 8s = 16s；合并后只有一轮，最坏 8s（而且通常是 1–2s）。
    const keywords = (0, parity_1.landmarkKeywordList)();
    const wanted = isLightweight ? 1 : parity_1.LANDMARK_KEYWORD_LIMIT;
    const keywordCount = Math.min(keywords.length, wanted);
    const pageSize = clampNumber(Math.round(limit), 1, exports.AMAP_PAGE_SIZE);
    let pages = Math.ceil(limit / pageSize);
    if (pages < 1)
        pages = 1;
    if (pages > exports.AMAP_MAX_PAGES)
        pages = exports.AMAP_MAX_PAGES;
    const batches = [];
    const batchIsKeyword = [];
    for (let k = 0; k < keywordCount; k += 1) {
        batches.push(fetchAmapKeyword(client, latitude, longitude, radiusMeters, keywords[k], key));
        batchIsKeyword.push(true);
    }
    for (let page = 1; page <= pages; page += 1) {
        batches.push(fetchAmapPage(client, latitude, longitude, radiusMeters, pageSize, page, key));
        batchIsKeyword.push(false);
    }
    const groups = await Promise.all(batches);
    let firstError = '';
    for (let b = 0; b < groups.length; b += 1) {
        const list = groups[b];
        if (list.length === 0 && !batchIsKeyword[b] && firstError.length === 0) {
            firstError = '高德请求失败：未返回结果';
        }
        for (let i = 0; i < list.length; i += 1) {
            // 打上「地标查询命中」标记：抽盒时加权（名胜/美食街优先于楼下小店）
            if (batchIsKeyword[b])
                list[i].landmark = true;
            collected.push(list[i]);
        }
    }
    if (collected.length === 0) {
        throw new Error(firstError.length > 0 ? firstError : '高德没有返回结果');
    }
    return collected;
}
/** 取高德的某一普通页（失败返回空数组） */
async function fetchAmapPage(client, latitude, longitude, radiusMeters, pageSize, page, key) {
    try {
        const body = await (0, http_1.requestText)(client, {
            url: amapUrl(latitude, longitude, radiusMeters, pageSize, page, '', key),
            method: 'GET',
            headers: defaultHeaders(),
            timeoutMs: exports.AMAP_TIMEOUT_MS
        });
        const json = (0, http_1.parseJson)(body);
        if (readString(json, 'status') !== '1')
            return [];
        return parseAmap(json);
    }
    catch (error) {
        return [];
    }
}
// ============================================================
// 百度
// ============================================================
/** 构造百度圆形区域检索 URL（WGS-84 入参，内部转 BD-09） */
function baiduUrl(latitude, longitude, radiusMeters, limit, key, keywords) {
    const bd = (0, geo_1.wgs84ToBd09)(latitude, longitude);
    const pageSize = clampNumber(Math.round(limit), 1, exports.BAIDU_PAGE_SIZE);
    const query = keywords.length > 0 ? keywords : '生活服务';
    return exports.BAIDU_ENDPOINT +
        '?query=' + encodeURIComponent(query) +
        '&location=' + bd.latitude.toFixed(6) + ',' + bd.longitude.toFixed(6) +
        '&radius=' + String(Math.round(radiusMeters)) +
        '&output=json&ak=' + encodeURIComponent(key) +
        '&scope=2&page_size=' + String(pageSize) +
        '&page_num=1';
}
/**
 * 解析百度圆形区域检索响应（纯函数）。
 * `location` 是 BD-09 `{lat,lng}` → 转 WGS-84。
 */
function parseBaidu(json) {
    const out = [];
    if (readString(json, 'status') !== '0')
        return out;
    const results = readArray(json, 'results');
    for (let i = 0; i < results.length; i += 1) {
        const raw = results[i];
        if (typeof raw !== 'object' || raw === null)
            continue;
        const poi = raw;
        const name = trimmedOrEmpty(readString(poi, 'name'));
        if (name.length === 0)
            continue;
        const location = readRecord(poi, 'location');
        if (location === undefined)
            continue;
        const bdLat = readNumber(location, 'lat');
        const bdLng = readNumber(location, 'lng');
        if (!isFinite(bdLat) || !isFinite(bdLng))
            continue;
        const wgs = (0, geo_1.bd09ToWgs84)(bdLat, bdLng);
        const detail = readRecord(poi, 'detail_info');
        let tag = '';
        let image = '';
        if (detail !== undefined) {
            tag = readString(detail, 'tag');
            image = trimmedOrEmpty(readString(detail, 'image_url'));
        }
        const address = trimmedOrEmpty(readString(poi, 'address'));
        const uid = trimmedOrEmpty(readString(poi, 'uid'));
        const candidate = {
            id: 'baidu-' + (uid.length > 0 ? uid : (bdLat.toFixed(6) + '_' + bdLng.toFixed(6))),
            name: name,
            latitude: wgs.latitude,
            longitude: wgs.longitude,
            category: mapCategory(tag, name),
            source: 'baidu'
        };
        if (address.length > 0)
            candidate.address = address;
        if (image.length > 0) {
            candidate.photoUrl = image;
            candidate.photoCredit = '百度地图';
        }
        out.push(candidate);
    }
    return out;
}
/** 单个百度的地标关键字查询（失败返回空数组） */
async function fetchBaiduKeyword(client, latitude, longitude, radiusMeters, key, keyword) {
    try {
        const body = await (0, http_1.requestText)(client, {
            url: baiduUrl(latitude, longitude, radiusMeters, exports.BAIDU_PAGE_SIZE, key, keyword),
            method: 'GET',
            headers: defaultHeaders(),
            timeoutMs: exports.BAIDU_TIMEOUT_MS
        });
        const json = (0, http_1.parseJson)(body);
        if (readString(json, 'status') !== '0')
            return [];
        return parseBaidu(json);
    }
    catch (error) {
        return [];
    }
}
async function fetchBaidu(client, latitude, longitude, radiusMeters, limit, key) {
    const collected = [];
    let firstError = '';
    // 关键字批与生活服务查询**一次性并发**（旧写法是两轮 await，最坏 16s）
    const keywords = (0, parity_1.landmarkKeywordList)();
    const keywordCount = Math.min(keywords.length, parity_1.LANDMARK_KEYWORD_LIMIT);
    const batches = [];
    const batchIsKeyword = [];
    for (let k = 0; k < keywordCount; k += 1) {
        batches.push(fetchBaiduKeyword(client, latitude, longitude, radiusMeters, key, keywords[k]));
        batchIsKeyword.push(true);
    }
    batches.push(fetchBaiduKeyword(client, latitude, longitude, radiusMeters, key, ''));
    batchIsKeyword.push(false);
    const groups = await Promise.all(batches);
    for (let b = 0; b < groups.length; b += 1) {
        const list = groups[b];
        for (let i = 0; i < list.length; i += 1) {
            if (batchIsKeyword[b])
                list[i].landmark = true;
            collected.push(list[i]);
        }
    }
    if (collected.length === 0)
        firstError = '百度没有返回结果';
    if (collected.length === 0) {
        throw new Error(firstError.length > 0 ? firstError : '百度没有返回结果');
    }
    return collected;
}
// ============================================================
// OSM Overpass
// ============================================================
/** 构造 Overpass QL（node 白名单 + around + 120 条上限） */
function overpassQuery(latitude, longitude, radiusMeters) {
    const clauses = [];
    for (let i = 0; i < TAG_RULES.length; i += 1) {
        const rule = TAG_RULES[i];
        clauses.push('node["' + rule.key + '"="' + rule.value + '"](around:' +
            String(Math.round(radiusMeters)) + ',' + String(latitude) + ',' + String(longitude) + ');');
    }
    return '[out:json][timeout:15];(' + clauses.join('') + ');out body 120;';
}
/** 解析 Overpass JSON（纯函数；无图） */
function parseOverpass(json) {
    const out = [];
    const elements = readArray(json, 'elements');
    const seen = [];
    for (let i = 0; i < elements.length; i += 1) {
        const raw = elements[i];
        if (typeof raw !== 'object' || raw === null)
            continue;
        const element = raw;
        const tags = readRecord(element, 'tags');
        if (tags === undefined)
            continue;
        const name = trimmedOrEmpty(readString(tags, 'name'));
        if (name.length === 0)
            continue;
        const lat = readNumber(element, 'lat');
        const lon = readNumber(element, 'lon');
        if (!isFinite(lat) || !isFinite(lon))
            continue;
        let category = '';
        for (let j = 0; j < TAG_RULES.length; j += 1) {
            if (readString(tags, TAG_RULES[j].key) === TAG_RULES[j].value) {
                category = TAG_RULES[j].category;
                break;
            }
        }
        if (category.length === 0)
            continue;
        const elementType = readString(element, 'type');
        const elementID = element['id'];
        const idText = typeof elementID === 'number' ? String(elementID) : readString(element, 'id');
        const id = 'osm-' + elementType + '-' + idText;
        if (seen.indexOf(id) >= 0)
            continue;
        seen.push(id);
        const addressPieces = [];
        const street = readString(tags, 'addr:street');
        const district = readString(tags, 'addr:district');
        const suburb = readString(tags, 'addr:suburb');
        if (street.length > 0)
            addressPieces.push(street);
        if (district.length > 0)
            addressPieces.push(district);
        if (suburb.length > 0)
            addressPieces.push(suburb);
        const candidate = {
            id: id,
            name: name,
            latitude: lat,
            longitude: lon,
            category: category,
            source: 'osm'
        };
        if (addressPieces.length > 0)
            candidate.address = addressPieces.join(' · ');
        out.push(candidate);
    }
    return out;
}
/** OSM：3 个镜像依次尝试，单端点 4.5s */
async function fetchOSM(client, latitude, longitude, radiusMeters) {
    const form = 'data=' + encodeURIComponent(overpassQuery(latitude, longitude, radiusMeters));
    // 三个镜像**并发竞速**：谁先给出非空结果就用谁。
    // 串行重试时，前两个镜像各挂 4.5s，第三个还没发出就已经过去 9 秒 ——
    // 这是「抽盒转很久」的第三个原因。
    let settled = 0;
    let lastError = 'Overpass 所有端点都失败';
    const attempted = [];
    for (let i = 0; i < exports.OVERPASS_ENDPOINTS.length; i += 1) {
        attempted.push(fetchOneOverpass(client, exports.OVERPASS_ENDPOINTS[i], form));
    }
    return new Promise((resolve, reject) => {
        for (let i = 0; i < attempted.length; i += 1) {
            attempted[i].then((list) => {
                settled += 1;
                if (list.length > 0) {
                    resolve(list);
                    return;
                }
                if (settled >= attempted.length)
                    reject(new Error(lastError));
            }).catch((error) => {
                settled += 1;
                lastError = 'Overpass 请求失败：' + (0, http_1.errorText)(error);
                if (settled >= attempted.length)
                    reject(new Error(lastError));
            });
        }
    });
}
/** 请求单个 Overpass 镜像（空结果返回空数组，网络错误抛出） */
async function fetchOneOverpass(client, endpoint, form) {
    const body = await (0, http_1.requestText)(client, {
        url: endpoint,
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': exports.USER_AGENT,
            'Accept': 'application/json'
        },
        body: form,
        timeoutMs: exports.OVERPASS_ENDPOINT_TIMEOUT_MS
    });
    return parseOverpass((0, http_1.parseJson)(body));
}
// ============================================================
// 中文维基 geosearch
// ============================================================
/** 构造维基 geosearch URL（要求带缩略图 + 简介） */
function wikiUrl(latitude, longitude, radiusMeters, limit) {
    const radius = clampNumber(Math.round(radiusMeters), 100, 10000);
    const count = clampNumber(Math.round(limit), 1, 20);
    return exports.WIKI_ENDPOINT +
        '?action=query&format=json&origin=*' +
        '&generator=geosearch' +
        '&ggscoord=' + String(latitude) + '%7C' + String(longitude) +
        '&ggsradius=' + String(radius) +
        '&ggslimit=' + String(count) +
        '&prop=pageimages%7Ccoordinates%7Cextracts' +
        '&piprop=thumbnail&pithumbsize=800' +
        '&exintro=1&explaintext=1&exchars=120';
}
const CITY_BLACKLIST = [
    '中国', '上海', '北京', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '重庆', '天津', '苏州'
];
/**
 * 维基的类别判定：**只信标题**，不信简介。
 *
 * 实测踩过：条目「国际饭店」的简介里提到「面对人民公园」，
 * 把简介一起拼进去就会被判成 park —— 一个饭店变成公园。
 * 标题没有线索时落到 plaza（安全兜底），比错判成公园好。
 */
function categoryFromWikiTitle(title) {
    for (let i = 0; i < CATEGORY_RULES.length; i += 1) {
        if (CATEGORY_RULES[i].re.test(title))
            return CATEGORY_RULES[i].key;
    }
    return 'plaza';
}
/** 解析维基 geosearch（纯函数；行政区/城市/地铁站/道路会被过滤） */
function parseWiki(json) {
    const out = [];
    const query = readRecord(json, 'query');
    if (query === undefined)
        return out;
    const pagesValue = query['pages'];
    const pages = [];
    if (Array.isArray(pagesValue)) {
        for (let i = 0; i < pagesValue.length; i += 1) {
            const item = pagesValue[i];
            if (typeof item === 'object' && item !== null)
                pages.push(item);
        }
    }
    else if (typeof pagesValue === 'object' && pagesValue !== null) {
        const map = pagesValue;
        const keys = Object.keys(map);
        for (let i = 0; i < keys.length; i += 1) {
            const item = map[keys[i]];
            if (typeof item === 'object' && item !== null)
                pages.push(item);
        }
    }
    for (let i = 0; i < pages.length; i += 1) {
        const page = pages[i];
        const title = readString(page, 'title');
        if (title.length === 0)
            continue;
        // coordinates[0].lat / lon
        const coordinates = readArray(page, 'coordinates');
        if (coordinates.length === 0)
            continue;
        const first = coordinates[0];
        if (typeof first !== 'object' || first === null)
            continue;
        const coordinate = first;
        const lat = readNumber(coordinate, 'lat');
        const lon = readNumber(coordinate, 'lon');
        if (!isFinite(lat) || !isFinite(lon))
            continue;
        // thumbnail.source
        const thumbnail = readRecord(page, 'thumbnail');
        const photo = thumbnail === undefined ? '' : readString(thumbnail, 'source');
        if (photo.length === 0)
            continue;
        const isWikimedia = photo.indexOf('thumb.wikimedia.org') >= 0 || photo.indexOf('upload.wikimedia.org') >= 0;
        if (!isWikimedia)
            continue;
        // 过滤行政区 / 城市 / 地铁站 / 道路
        if (/[省市县区镇]$/.test(title))
            continue;
        if (CITY_BLACKLIST.indexOf(title) >= 0)
            continue;
        if (/站$|站 \(|号线|铁路|高速公路|立交|隧道|大桥工程/.test(title))
            continue;
        const displayName = title.replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim();
        if (displayName.length === 0)
            continue;
        const pageID = page['pageid'];
        const idText = typeof pageID === 'number' ? String(pageID) : title;
        out.push({
            id: 'wiki-' + idText,
            name: displayName,
            latitude: lat,
            longitude: lon,
            category: categoryFromWikiTitle(displayName),
            photoUrl: photo,
            photoCredit: 'Wikimedia Commons',
            source: 'wiki'
        });
    }
    return out;
}
async function fetchWiki(client, latitude, longitude, radiusMeters, limit) {
    const body = await (0, http_1.requestText)(client, {
        url: wikiUrl(latitude, longitude, radiusMeters, limit),
        method: 'GET',
        headers: defaultHeaders(),
        timeoutMs: exports.WIKI_TIMEOUT_MS
    });
    return parseWiki((0, http_1.parseJson)(body));
}
/** 默认启用的数据源：有 Key 才加高德/百度 */
function defaultSources(keys) {
    const list = [];
    if (keys.amap.length > 0)
        list.push('amap');
    if (keys.baidu.length > 0)
        list.push('baidu');
    list.push('osm');
    list.push('wiki');
    return list;
}
function normalizeSources(input, keys) {
    const allowed = ['amap', 'baidu', 'osm', 'wiki'];
    if (input === undefined || input.length === 0)
        return defaultSources(keys);
    const out = [];
    for (let i = 0; i < input.length; i += 1) {
        const id = input[i].trim().toLowerCase();
        if (allowed.indexOf(id) < 0)
            continue;
        if (out.indexOf(id) >= 0)
            continue;
        out.push(id);
    }
    return out.length > 0 ? out : defaultSources(keys);
}
/**
 * 并发拉取多个源 → 去重 30m → 按距离排序 → 类别多样性截断。
 * 单源失败不影响其他源（手写 allSettled 语义）。
 */
async function nearby(client, keys, options) {
    const sources = normalizeSources(options.sources, keys);
    const reports = [];
    const tasks = [];
    const slots = [];
    // 失败面板要能逐条列出「每个源」的原因，所以 4 个源都建报告；
    // 没被本次启用的源标「未配置 Key / 本次未启用」，便于用户判断下一步。
    const selectedIds = [];
    for (let i = 0; i < exports.PROVIDER_IDS.length; i += 1) {
        const id = exports.PROVIDER_IDS[i];
        const selected = sources.indexOf(id) >= 0;
        const report = {
            id: id,
            label: providerLabel(id),
            ok: false,
            count: 0,
            error: ''
        };
        if (!selected) {
            report.error = (id === 'amap' && keys.amap.length === 0) ||
                (id === 'baidu' && keys.baidu.length === 0)
                ? '未配置 Key'
                : '本次未启用';
        }
        reports.push(report);
        if (selected)
            selectedIds.push(id);
    }
    // 所有源**同时开跑**（不要一个接一个发请求）
    const taskMap = new Map();
    for (let i = 0; i < selectedIds.length; i += 1) {
        taskMap.set(selectedIds[i], fetchProvider(client, selectedIds[i], keys, options));
    }
    // 关键：**先等快的商业源，够用就不再等慢的免费源**。
    // 实测高德 0.2 秒返回、OSM 镜像常要 1.8 秒超时、维基 2.5 秒 ——
    // 以前一律等最慢的，抽盒就白拖两三秒。
    const FAST_ORDER = ['amap', 'baidu', 'wiki', 'osm'];
    const ENOUGH_CANDIDATES = 8;
    const results = [];
    let mergedCount = 0;
    for (let i = 0; i < FAST_ORDER.length; i += 1) {
        const id = FAST_ORDER[i];
        const task = taskMap.get(id);
        if (task === undefined)
            continue;
        const reportIndex = reportIndexOf(reports, id);
        if (reportIndex >= 0 && mergedCount >= ENOUGH_CANDIDATES) {
            // 已经有足够候选：不阻塞，剩下的源放弃等待（面板里说明原因）
            reports[reportIndex].error = '候选已足够，未等待';
            continue;
        }
        try {
            const list = await task;
            results.push(list);
            mergedCount += list.length;
            if (reportIndex >= 0) {
                reports[reportIndex].ok = list.length > 0;
                reports[reportIndex].count = list.length;
                if (list.length === 0)
                    reports[reportIndex].error = '没有返回结果';
            }
        }
        catch (error) {
            results.push([]);
            if (reportIndex >= 0)
                reports[reportIndex].error = (0, http_1.errorText)(error);
        }
    }
    const merged = [];
    for (let i = 0; i < results.length; i += 1) {
        const list = results[i];
        for (let j = 0; j < list.length; j += 1)
            merged.push(list[j]);
    }
    const deduped = (0, parity_1.dedupe)(merged, parity_1.DEDUPE_METERS);
    const sorted = sortCandidates(deduped, options.latitude, options.longitude, options.radiusMeters);
    const limited = (0, parity_1.trimDiverse)(sorted, options.limit);
    const result = { candidates: limited, reports: reports };
    return result;
}
/**
 * 查一个漫游采样点：高德（轻量，只查 1 个地标词）+ 百度 + 维基。
 * 三源并发，单源失败不影响其他源。
 *
 * 维基 geosearch 单次上限 10 公里 —— 采样点本身就在 10 公里外，
 * 以小半径绕采样点查，等效于查到了远程的地标（还带实景照片）。
 */
async function fetchRoamCenter(client, keys, center) {
    const outcome = {
        candidates: [],
        amapCount: 0,
        baiduCount: 0,
        wikiCount: 0,
        error: ''
    };
    const tasks = [];
    if (keys.amap.length > 0) {
        tasks.push(fetchAmap(client, center.latitude, center.longitude, 3200, 20, keys.amap, true)
            .then((list) => {
            outcome.amapCount = list.length;
            for (let i = 0; i < list.length; i += 1)
                outcome.candidates.push(list[i]);
        })
            .catch((error) => {
            if (outcome.error.length === 0)
                outcome.error = (0, http_1.errorText)(error);
        }));
    }
    if (keys.baidu.length > 0) {
        tasks.push(fetchBaidu(client, center.latitude, center.longitude, 3200, 20, keys.baidu)
            .then((list) => {
            outcome.baiduCount = list.length;
            for (let i = 0; i < list.length; i += 1)
                outcome.candidates.push(list[i]);
        })
            .catch((error) => {
            if (outcome.error.length === 0)
                outcome.error = (0, http_1.errorText)(error);
        }));
    }
    tasks.push(fetchWiki(client, center.latitude, center.longitude, 3200, 12)
        .then((list) => {
        outcome.wikiCount = list.length;
        for (let i = 0; i < list.length; i += 1)
            outcome.candidates.push(list[i]);
    })
        .catch((error) => {
        if (outcome.error.length === 0)
            outcome.error = (0, http_1.errorText)(error);
    }));
    await Promise.all(tasks);
    return outcome;
}
/** 在 reports 里按 id 找到下标（找不到返回 -1） */
function reportIndexOf(reports, id) {
    for (let i = 0; i < reports.length; i += 1) {
        if (reports[i].id === id)
            return i;
    }
    return -1;
}
/** 数据源 ID → 中文标签 */
function providerLabel(id) {
    const label = http_1.PROVIDER_LABELS[id];
    return label === undefined ? id : label;
}
// ============================================================
// 远程漫游（环带撒点）
// ============================================================
/**
 * 远程漫游取点：在 10–20 公里的环带上撒 4 个采样点，
 * 每个点用约 3.2 公里的半径查一次（高德/百度/维基）。
 *
 * 为什么不是直接查「半径 20 公里」：高德 around 半径上限 50000，但大半径返回的
 * 全是城市地标类 POI，稀释严重且很慢。环带撒点等效于「查到了远程的地标」，
 * 还能顺便带出实景照片（维基 geosearch）。
 *
 * 为什么封顶 20 公里：再远单程开车就接近一小时，抽到也不会去（见 parity.roamRange）。
 *
 * OSM 不参与：Overpass 不支持这么大的半径，失败面板里如实标注。
 */
async function roamNearby(client, keys, origin, relax, deadlineMs, random) {
    const range = (0, parity_1.roamRange)(relax);
    const low = Math.max(range[0] + 1000, 11000);
    const high = Math.max(low + 800, range[1] - 1200);
    const centers = [];
    for (let index = 0; index < 4; index += 1) {
        const jitter = random.length > index ? random[index] : 0.5;
        const bearing = index * 90 + (jitter * 60 - 30);
        const ratio = random.length > index + 4 ? random[index + 4] : 0.5;
        const meters = low + (high - low) * ratio;
        centers.push((0, geo_1.offset)(origin, meters, (bearing + 360) % 360));
    }
    const reports = [];
    const merged = [];
    let amapTotal = 0;
    let baiduTotal = 0;
    let wikiTotal = 0;
    let lastError = '';
    if (keys.amap.length === 0) {
        reports.push({ id: 'amap', label: providerLabel('amap'), ok: false, count: 0, error: '未配置 Key' });
    }
    if (keys.baidu.length === 0) {
        reports.push({ id: 'baidu', label: providerLabel('baidu'), ok: false, count: 0, error: '未配置 Key' });
    }
    // 4 个采样点**并发**查：串行时 4 点 × 3 源 × 最多 8s，最坏能拖到好几十秒
    // （这是「抽盒转很久」在漫游模式下最严重的一处）。
    const centerTasks = [];
    for (let c = 0; c < centers.length; c += 1) {
        centerTasks.push(fetchRoamCenter(client, keys, centers[c]));
    }
    const centerResults = await Promise.all(centerTasks);
    for (let c = 0; c < centerResults.length; c += 1) {
        const outcome = centerResults[c];
        amapTotal += outcome.amapCount;
        baiduTotal += outcome.baiduCount;
        wikiTotal += outcome.wikiCount;
        if (outcome.error.length > 0 && lastError.length === 0)
            lastError = outcome.error;
        for (let i = 0; i < outcome.candidates.length; i += 1)
            merged.push(outcome.candidates[i]);
    }
    if (keys.amap.length > 0) {
        reports.push({
            id: 'amap', label: providerLabel('amap'), ok: amapTotal > 0, count: amapTotal,
            error: amapTotal > 0 ? '' : (lastError.length > 0 ? lastError : '环带内没搜到地点')
        });
    }
    if (keys.baidu.length > 0) {
        reports.push({
            id: 'baidu', label: providerLabel('baidu'), ok: baiduTotal > 0, count: baiduTotal,
            error: baiduTotal > 0 ? '' : '环带内没搜到地点'
        });
    }
    reports.push({
        id: 'osm', label: providerLabel('osm'), ok: false, count: 0,
        error: '远程漫游不支持（半径过大）'
    });
    reports.push({
        id: 'wiki', label: providerLabel('wiki'), ok: wikiTotal > 0, count: wikiTotal,
        error: wikiTotal > 0 ? '' : '环带内没查到地标词条'
    });
    const deduped = (0, parity_1.dedupe)(merged, 120);
    // 只留真正落在漫游环带里的（采样点 3 公里范围可能有一部分掉到环带外）
    const inBand = [];
    for (let i = 0; i < deduped.length; i += 1) {
        const meters = distanceMeters(origin, deduped[i]);
        if (meters >= range[0] && meters <= range[1])
            inBand.push(deduped[i]);
    }
    inBand.sort((a, b) => {
        return distanceMeters(origin, a) - distanceMeters(origin, b);
    });
    const limited = inBand.length > 40 ? inBand.slice(0, 40) : inBand;
    reports.sort((a, b) => {
        return sourceOrder(a.id) - sourceOrder(b.id);
    });
    const result = { candidates: limited, reports: reports };
    return result;
}
function sourceOrder(id) {
    if (id === 'amap')
        return 0;
    if (id === 'baidu')
        return 1;
    if (id === 'osm')
        return 2;
    if (id === 'wiki')
        return 3;
    return 9;
}
async function fetchProvider(client, id, keys, options) {
    // keywords 由各 fetch 内部使用（高德/百度各自带地标关键字查询），这里不再单独取
    if (id === 'amap') {
        return fetchAmap(client, options.latitude, options.longitude, options.radiusMeters, options.limit, keys.amap);
    }
    if (id === 'baidu') {
        return fetchBaidu(client, options.latitude, options.longitude, options.radiusMeters, options.limit, keys.baidu);
    }
    if (id === 'osm') {
        return fetchOSM(client, options.latitude, options.longitude, options.radiusMeters);
    }
    if (id === 'wiki') {
        return fetchWiki(client, options.latitude, options.longitude, options.radiusMeters, options.limit);
    }
    throw new Error('未知数据源：' + id);
}
/** 计算距离并排序（不截断；radius ≤ 0 表示不过滤） */
function sortCandidates(candidates, latitude, longitude, radiusMeters) {
    const origin = { latitude: latitude, longitude: longitude };
    const out = [];
    for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i];
        const copy = {
            id: candidate.id,
            name: candidate.name,
            latitude: candidate.latitude,
            longitude: candidate.longitude,
            category: candidate.category,
            source: candidate.source
        };
        if (candidate.address !== undefined)
            copy.address = candidate.address;
        if (candidate.photoUrl !== undefined)
            copy.photoUrl = candidate.photoUrl;
        if (candidate.photoCredit !== undefined)
            copy.photoCredit = candidate.photoCredit;
        if (candidate.landmark === true)
            copy.landmark = true;
        copy.distance = Math.round(distanceMeters(origin, candidate) * 10) / 10;
        out.push(copy);
    }
    out.sort((a, b) => {
        const left = a.distance === undefined ? 0 : a.distance;
        const right = b.distance === undefined ? 0 : b.distance;
        return left - right;
    });
    if (radiusMeters <= 0)
        return out;
    const limit = radiusMeters * 1.1;
    const filtered = [];
    for (let i = 0; i < out.length; i += 1) {
        const sampled = out[i].distance;
        const value = sampled === undefined ? 0 : sampled;
        if (value <= limit)
            filtered.push(out[i]);
    }
    return filtered;
}
function distanceMeters(origin, candidate) {
    const target = { latitude: candidate.latitude, longitude: candidate.longitude };
    // 复用 parity 里的 Haversine（避免重复实现）
    const parityOrigin = { latitude: origin.latitude, longitude: origin.longitude };
    return geoDistance(parityOrigin, target);
}
function geoDistance(from, to) {
    const R = 6371000;
    const lat1 = from.latitude * Math.PI / 180;
    const lat2 = to.latitude * Math.PI / 180;
    const dLat = (to.latitude - from.latitude) * Math.PI / 180;
    const dLon = (to.longitude - from.longitude) * Math.PI / 180;
    const x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(Math.max(0, 1 - x)));
}
/** 空 Mood 提示（避免未使用 import 告警；也用于 UI 文案映射） */
function moodKey(mood) {
    return mood;
}
/** 时长的步行米数（转发给 parity，保持单一来源） */
function walkMetersOf(duration) {
    if (duration === types_1.WalkDuration.M15)
        return 240;
    if (duration === types_1.WalkDuration.M60)
        return 960;
    return 480;
}
/** 数据源 ID 常量（UI 展示用） */
exports.PROVIDER_IDS = ['amap', 'baidu', 'osm', 'wiki'];
