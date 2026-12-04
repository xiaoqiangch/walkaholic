#!/usr/bin/env node
/**
 * 步迷 Walkaholic · HarmonyOS ArkTS 静态自检
 *
 * 本机没有 DevEco Studio / hvigor / ohpm，无法编译 .hap；这个脚本做的是
 * 「离线能验证的部分」，尽量把装 DevEco 后才暴露的低级错误提前拦掉：
 *
 *   1. 所有 .ets 里 import 的**相对路径**都存在（@kit.* / @ohos.* 等外部模块跳过）
 *   2. 没有 `any` 类型标注、没有 `console.log` 残留
 *   3. 每个 ForEach 都有第三个参数（keyGenerator）
 *   4. 带 @Entry 的 pages 都在 main_pages.json 里注册（且注册的页面文件存在）
 *   5. $string: / $color: / $media: / $profile: 引用的资源都存在
 *   6. 产品保密规则：JourneyView 不出现 currentPlace.name
 *   7. 工程契约：core/store.ts 导出 initStore / getStore
 *   8. 功能对齐：parity.md 的关键常量/入口存在（三档/硬帽/失败文案/迷雾参数）
 *   9. 反虚构兜底：真实模式下不得调用 startQuest()（内置地点抽盒）
 *  10. 附近惊喜保密：图鉴提示/探寻面板不得渲染 areaWord / hints / photoUri / 坐标
 *  13. 疆域对齐（docs/territory.md）：爵位表 8 档 + 共线容差 + 无疆域不画假多边形
 *  14. 点数门槛 + 拍照验证：minPoints 8 档 + EXIF 自解析（不用 getImageProperty）+ 失败文案
 *
 * 用法：node harmony/scripts/check-arkts.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HARMONY = path.resolve(HERE, '..');
const ETS_ROOT = path.join(HARMONY, 'entry', 'src', 'main', 'ets');
const ENTRY_MAIN = path.join(HARMONY, 'entry', 'src', 'main');
const RES_BASE = path.join(ENTRY_MAIN, 'resources', 'base');
const RES_ZH = path.join(ENTRY_MAIN, 'resources', 'zh_CN');
const APP_SCOPE = path.join(HARMONY, 'AppScope');
const MAIN_PAGES = path.join(RES_BASE, 'profile', 'main_pages.json');

const failures = [];
const passes = [];

function rel(file) {
  return path.relative(HARMONY, file);
}

function fail(section, message) {
  failures.push({ section, message });
}

function pass(section, message) {
  passes.push({ section, message });
}

function walkFiles(dir, predicate) {
  const result = [];
  if (!fs.existsSync(dir)) return result;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkFiles(full, predicate));
    } else if (!predicate || predicate(full)) {
      result.push(full);
    }
  }
  return result;
}

const etsFiles = walkFiles(ETS_ROOT, (file) => file.endsWith('.ets')).sort();
const sourceText = new Map();
for (const file of etsFiles) {
  sourceText.set(file, fs.readFileSync(file, 'utf8'));
}

// ============================================================
// 1) 相对 import 路径存在
// ============================================================

function resolveImport(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ets`,
    `${base}.ts`,
    `${base}.d.ets`,
    `${base}.d.ts`,
    path.join(base, 'index.ets'),
    path.join(base, 'index.ts'),
    `${base}.json`
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

function checkImports() {
  const externalPrefixes = ['@kit.', '@ohos.', '@huawei.', 'node:', 'fs', 'path'];
  let checked = 0;
  for (const file of etsFiles) {
    const text = sourceText.get(file);
    const importRe = /import\s+(?:type\s+)?[\s\S]*?from\s*['"]([^'"]+)['"]/g;
    const sideEffectRe = /import\s*['"]([^'"]+)['"]/g;
    const specs = new Set();
    let match;
    while ((match = importRe.exec(text)) !== null) specs.add(match[1]);
    while ((match = sideEffectRe.exec(text)) !== null) specs.add(match[1]);

    for (const spec of specs) {
      if (externalPrefixes.some((prefix) => spec === prefix || spec.startsWith(prefix))) continue;
      if (!spec.startsWith('.')) {
        fail('import 路径', `${rel(file)} → 非相对路径 import '${spec}'（ArkTS 页面/组件应使用相对路径）`);
        continue;
      }
      checked += 1;
      if (resolveImport(file, spec) === undefined) {
        fail('import 路径', `${rel(file)} → '${spec}' 解析失败（文件不存在）`);
      }
    }
  }
  pass('import 路径', `${etsFiles.length} 个 .ets，检查 ${checked} 条相对 import`);
}

// ============================================================
// 2) 禁止 any / console.log
// ============================================================

function checkStrictSyntax() {
  let anyCount = 0;
  let consoleCount = 0;
  const anyPatterns = [/:\s*any\b/, /<\s*any\s*>/, /\bas\s+any\b/, /\bany\s*\[\s*\]/];
  for (const file of etsFiles) {
    const lines = sourceText.get(file).split('\n');
    lines.forEach((line, index) => {
      for (const pattern of anyPatterns) {
        if (pattern.test(line)) {
          anyCount += 1;
          fail('ArkTS 严格模式', `${rel(file)}:${index + 1} 出现 any → ${line.trim()}`);
        }
      }
      if (/console\.log\s*\(/.test(line)) {
        consoleCount += 1;
        fail('ArkTS 严格模式', `${rel(file)}:${index + 1} 残留 console.log`);
      }
    });
  }
  if (anyCount === 0) pass('ArkTS 严格模式', '没有 any 类型标注');
  if (consoleCount === 0) pass('ArkTS 严格模式', '没有 console.log 残留');
}

// ============================================================
// 3) ForEach 必须带 keyGenerator
// ============================================================

function checkForEach() {
  let total = 0;
  for (const file of etsFiles) {
    const text = sourceText.get(file);
    const re = /ForEach\s*\(/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      total += 1;
      const open = match.index + match[0].length - 1;
      let depth = 0;
      let brace = 0;
      let bracket = 0;
      let commas = 0;
      let close = -1;
      for (let i = open; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '(') depth += 1;
        else if (ch === ')') {
          depth -= 1;
          if (depth === 0) {
            close = i;
            break;
          }
        } else if (ch === '{') brace += 1;
        else if (ch === '}') brace -= 1;
        else if (ch === '[') bracket += 1;
        else if (ch === ']') bracket -= 1;
        else if (ch === ',' && depth === 1 && brace === 0 && bracket === 0) commas += 1;
      }
      const line = text.slice(0, match.index).split('\n').length;
      if (close < 0) {
        fail('ForEach key', `${rel(file)}:${line} ForEach 括号未闭合`);
      } else if (commas < 2) {
        fail('ForEach key', `${rel(file)}:${line} ForEach 缺少第三个参数（keyGenerator）`);
      }
    }
  }
  pass('ForEach key', `检查 ${total} 个 ForEach，全部带 keyGenerator`);
}

// ============================================================
// 4) @Entry page 在 main_pages.json 注册
// ============================================================

function checkEntryPages() {
  const pagesDir = path.join(ETS_ROOT, 'pages');
  const pageFiles = walkFiles(pagesDir, (file) => file.endsWith('.ets'));
  const entryPages = [];
  for (const file of pageFiles) {
    if (/@Entry\b/.test(sourceText.get(file) || fs.readFileSync(file, 'utf8'))) {
      entryPages.push(`pages/${path.basename(file, '.ets')}`);
    }
  }
  let registered = [];
  if (!fs.existsSync(MAIN_PAGES)) {
    fail('@Entry 注册', '缺少 resources/base/profile/main_pages.json');
  } else {
    try {
      const json = JSON.parse(fs.readFileSync(MAIN_PAGES, 'utf8'));
      registered = Array.isArray(json.src) ? json.src : [];
    } catch (error) {
      fail('@Entry 注册', `main_pages.json 不是合法 JSON：${error.message}`);
    }
  }
  for (const page of entryPages) {
    if (!registered.includes(page)) {
      fail('@Entry 注册', `${page} 带 @Entry 但未在 main_pages.json 注册`);
    }
  }
  for (const page of registered) {
    const pageFile = path.join(ETS_ROOT, `${page}.ets`);
    if (!fs.existsSync(pageFile)) {
      fail('@Entry 注册', `main_pages.json 注册了 ${page}，但 ${rel(pageFile)} 不存在`);
    }
  }
  if (entryPages.length === 0) fail('@Entry 注册', 'pages/ 下没有任何 @Entry 页面');
  pass('@Entry 注册', `${entryPages.length} 个 @Entry 页面，main_pages.json 共 ${registered.length} 条`);
}

// ============================================================
// 5) 资源引用存在
// ============================================================

function readResourceNames(file, section) {
  if (!fs.existsSync(file)) return [];
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = json[section];
    if (!Array.isArray(list)) return [];
    return list.map((item) => item.name).filter((name) => typeof name === 'string');
  } catch (error) {
    fail('资源引用', `${rel(file)} 解析失败：${error.message}`);
    return [];
  }
}

function mediaNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => !name.startsWith('.'))
    .map((name) => name.replace(/\.[^.]+$/, ''));
}

function profileNames() {
  return walkFiles(path.join(RES_BASE, 'profile'), (file) => file.endsWith('.json'))
    .map((file) => path.basename(file, '.json'));
}

function checkResources() {
  const strings = new Set([
    ...readResourceNames(path.join(RES_BASE, 'element', 'string.json'), 'string'),
    ...readResourceNames(path.join(RES_ZH, 'element', 'string.json'), 'string'),
    ...readResourceNames(path.join(APP_SCOPE, 'resources', 'base', 'element', 'string.json'), 'string')
  ]);
  const colors = new Set([
    ...readResourceNames(path.join(RES_BASE, 'element', 'color.json'), 'color'),
    ...readResourceNames(path.join(RES_ZH, 'element', 'color.json'), 'color'),
    ...readResourceNames(path.join(APP_SCOPE, 'resources', 'base', 'element', 'color.json'), 'color')
  ]);
  const medias = new Set([
    ...mediaNames(path.join(RES_BASE, 'media')),
    ...mediaNames(path.join(APP_SCOPE, 'resources', 'base', 'media'))
  ]);
  const profiles = new Set(profileNames());

  const filesToScan = [
    ...etsFiles,
    ...walkFiles(ENTRY_MAIN, (file) => file.endsWith('.json5')),
    ...walkFiles(APP_SCOPE, (file) => file.endsWith('.json5'))
  ];
  const refPatterns = [
    { kind: 'string', set: strings, re: /\$string:([A-Za-z0-9_]+)/g },
    { kind: 'color', set: colors, re: /\$color:([A-Za-z0-9_]+)/g },
    { kind: 'media', set: medias, re: /\$media:([A-Za-z0-9_]+)/g },
    { kind: 'profile', set: profiles, re: /\$profile:([A-Za-z0-9_]+)/g },
    { kind: 'string', set: strings, re: /\$r\(\s*['"]app\.string\.([A-Za-z0-9_]+)['"]\s*\)/g },
    { kind: 'color', set: colors, re: /\$r\(\s*['"]app\.color\.([A-Za-z0-9_]+)['"]\s*\)/g },
    { kind: 'media', set: medias, re: /\$r\(\s*['"]app\.media\.([A-Za-z0-9_]+)['"]\s*\)/g },
    { kind: 'profile', set: profiles, re: /\$r\(\s*['"]app\.profile\.([A-Za-z0-9_]+)['"]\s*\)/g }
  ];

  let refCount = 0;
  for (const file of filesToScan) {
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of refPatterns) {
      pattern.re.lastIndex = 0;
      let match;
      while ((match = pattern.re.exec(text)) !== null) {
        refCount += 1;
        const name = match[1];
        if (!pattern.set.has(name)) {
          fail('资源引用', `${rel(file)} 引用了不存在的 $${pattern.kind}:${name}`);
        }
      }
    }
  }
  pass('资源引用', `检查 ${refCount} 处资源引用（string ${strings.size} / color ${colors.size} / media ${medias.size} / profile ${profiles.size}）`);
}

// ============================================================
// 6) 保密规则：JourneyView 不出现目的地名称
// ============================================================

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function checkSecretRule() {
  const journeyFile = path.join(ETS_ROOT, 'views', 'JourneyView.ets');
  if (!fs.existsSync(journeyFile)) {
    fail('保密规则', '缺少 views/JourneyView.ets');
    return;
  }
  const rawText = sourceText.get(journeyFile) || fs.readFileSync(journeyFile, 'utf8');
  const text = stripComments(rawText);
  const forbidden = [
    /currentPlace\s*\.\s*name/,
    /currentPlace\s*\?\.\s*name/,
    /\.currentPlace\s*\)\s*\.\s*name/,
    /place\s*\(\s*\)\s*\.\s*name/
  ];
  for (const pattern of forbidden) {
    if (pattern.test(text)) {
      fail('保密规则', `JourneyView.ets 出现目的地名称引用（${pattern}），到达前不得展示 name`);
    }
  }
  if (!text.includes('目的地保密中')) {
    fail('保密规则', 'JourneyView.ets 缺少「目的地保密中」文案');
  }
  pass('保密规则', 'JourneyView 无 currentPlace.name；保留「目的地保密中」文案');
}

// ============================================================
// 7) 工程契约：core/store.ts 导出 initStore / getStore
// ============================================================

function checkStoreContract() {
  const storeFile = path.join(ETS_ROOT, 'core', 'store.ts');
  if (!fs.existsSync(storeFile)) {
    fail('工程契约', '缺少 core/store.ts（逻辑层）');
    return;
  }
  const text = fs.readFileSync(storeFile, 'utf8');
  if (!/export\s+async\s+function\s+initStore\s*\(/.test(text) && !/export\s+function\s+initStore\s*\(/.test(text)) {
    fail('工程契约', 'core/store.ts 未导出 initStore()');
  }
  if (!/export\s+function\s+getStore\s*\(\s*\)/.test(text)) {
    fail('工程契约', 'core/store.ts 未导出 getStore()');
  }
  if (text.includes('export interface WalkaholicStoreApi') === false) {
    // 接口在 contract.ts，这里只做存在性提示
  }
  pass('工程契约', 'core/store.ts 导出 initStore() / getStore()');
}

// ============================================================
// 8) 功能对齐：parity.md 关键常量 / 入口存在
// ============================================================

function readCoreFile(name) {
  return path.join(ETS_ROOT, 'core', name);
}

function coreText(name) {
  const file = readCoreFile(name);
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8');
}

/** 读 docs 目录下的文档（用于校验三端契约文档存在） */
function readDoc(name) {
  const repoRoot = path.resolve(HARMONY, '..');
  const file = path.join(repoRoot, 'docs', name);
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8');
}

/** 读 ets 目录下任意相对路径的文件（components/、views/、pages/ 都行） */
function etsText(relativePath) {
  const file = path.join(ETS_ROOT, relativePath);
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8');
}

function expectIn(section, file, text, needles) {
  let missing = 0;
  for (const needle of needles) {
    if (!text.includes(needle)) {
      fail(section, `${file} 缺少 ${needle}`);
      missing += 1;
    }
  }
  return missing;
}

function checkParity() {
  const parity = coreText('parity.ts');
  if (parity.length === 0) {
    fail('功能对齐', '缺少 core/parity.ts（parity.md §2 的唯一实现）');
    return;
  }
  let missing = expectIn('功能对齐', 'core/parity.ts', parity, [
    'LANDMARK_KEYWORDS',
    'POI_NEVER_WORDS',
    'POI_SOFT_BAD_WORDS',
    'HARD_MAX_METERS',
    'HARD_MAX_SCALE',
    'DEDUPE_METERS',
    'PER_CATEGORY_LIMIT',
    'tierParams',
    'pickCandidate',
    'trimDiverse',
    'SEARCH_FAIL_TITLE'
  ]);
  if (missing === 0) pass('功能对齐', 'core/parity.ts 含三档/硬帽/黑名单/去重/多样性/失败文案');

  const fog = coreText('fog.ts');
  if (fog.length === 0) {
    fail('功能对齐', '缺少 core/fog.ts（parity.md §3 的迷雾路径）');
    return;
  }
  const fogMissing = expectIn('功能对齐', 'core/fog.ts', fog, [
    'FOG_AHEAD_MAX: number = 260',
    'FOG_BEHIND_MAX: number = 140',
    'FOG_FADE_METERS: number = 46',
    '#AEB8D6',
    '#5B6CFF',
    'CHEVRON_SPACING_METERS: number = 55',
    'OFF_ROUTE_THRESHOLD_METERS: number = 18',
    // 整段隐藏已关闭（用户反馈：快到目的地藏路会找不到地方）
    'FOG_HIDE_REMAINING_METERS: number = 0',
    'NEARBY_COPY'
  ]);

  const providers = coreText('providers.ts');
  if (providers.length === 0) {
    fail('功能对齐', '缺少 core/providers.ts（多数据源）');
  } else {
    expectIn('功能对齐', 'core/providers.ts', providers, [
      'restapi.amap.com/v3/place/around',
      'api.map.baidu.com/place/v2/search',
      'overpass',
      'zh.wikipedia.org',
      'wgs84ToGcj02',
      'bd09ToWgs84',
      'AMAP_PAGE_SIZE: number = 25',
      'AMAP_MAX_PAGES: number = 3',
      'BAIDU_PAGE_SIZE: number = 20'
    ]);
  }

  const mapkeys = coreText('mapkeys.ts');
  if (mapkeys.length === 0) {
    fail('功能对齐', '缺少 core/mapkeys.ts（Key 下发）');
  } else {
    expectIn('功能对齐', 'core/mapkeys.ts', mapkeys, [
      'xiaoqiangch.github.io/walkaholic/mapkeys.json',
      '/api/public/mapkeys',
      'MAPKEYS_CACHE_TTL_MS'
    ]);
    if (mapkeys.includes('demo-key-1234')) {
      fail('功能对齐', 'core/mapkeys.ts 里写死了真实 Key（必须由后台下发）');
    }
  }

  const account = coreText('account.ts');
  if (account.length === 0) {
    fail('功能对齐', '缺少 core/account.ts（账号）');
  } else {
    expectIn('功能对齐', 'core/account.ts', account, [
      'https://xqlounge.top',
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/logout',
      '/api/auth/me',
      '/api/me/profile',
      '/api/me',
      'extractCookie'
    ]);
  }

  if (fogMissing === 0) pass('功能对齐', 'core/fog.ts 含前后可见/渐隐/线色/箭头/离路/隐藏常量');

  // 图鉴「附近惊喜」：文案必须与 Web v46 / iOS 逐字一致
  const hints = coreText('hints.ts');
  if (hints.length === 0) {
    fail('功能对齐', '缺少 core/hints.ts（图鉴附近惊喜提示）');
  } else {
    expectIn('功能对齐', 'core/hints.ts', hints, [
      '就在附近几步',
      '大概一两百米',
      '走过去几分钟',
      '要走一段路',
      '在比较远的地方',
      '不在附近，需要专程去',
      '位置未知',
      '那儿光线不错，适合停下来喘口气。',
      '有人在那儿等到过一次意外的好天气。',
      '那个角落平时没什么人经过。',
      '声音会变小，风会变大一点。',
      '走到那儿大概会想掏出手机拍点什么。',
      '那里有一小块能坐下来的地方。',
      '路过的人都很赶，只有你可能会停。',
      '线索要靠走近才会解锁 · 点这里开始找',
      '有人在这儿留下第一张？埋一个 →'
    ]);
  }
  pass('功能对齐', 'core/providers.ts / core/mapkeys.ts / core/account.ts 契约齐全');
}

// ============================================================
// 9) 反虚构兜底：真实模式不得调用 startQuest()
// ============================================================

function checkNoFakeFallback() {
  const setupFile = path.join(ETS_ROOT, 'views', 'SetupSheet.ets');
  if (!fs.existsSync(setupFile)) {
    fail('反虚构兜底', '缺少 views/SetupSheet.ets');
    return;
  }
  const rawText = fs.readFileSync(setupFile, 'utf8');
  const text = stripComments(rawText);

  // 红线 1：抽盒页**永远不许**调用 startQuest()（内置虚构地点抽盒）。
  if (/startQuest\s*\(/.test(text)) {
    fail('反虚构兜底',
      'SetupSheet.ets 调用了 startQuest()（内置地点抽盒）。产品红线：app 里不允许任何虚构地点。');
  }

  // 红线 2：不得出现「演示模式 / 虚构地点」入口（只看代码，注释里说明红线是允许的）
  const demoWords = ['演示模式', '虚构地点', '内置地点', 'startDemoExplicitly'];
  for (const word of demoWords) {
    if (text.includes(word)) {
      fail('反虚构兜底', 'SetupSheet.ets 代码里出现「' + word + '」——产品红线禁止任何虚构地点入口');
    }
  }

  // 真实入口必须存在
  if (!text.includes('startQuestWithPlace')) {
    fail('反虚构兜底', 'SetupSheet.ets 没有调用 startQuestWithPlace()（真实模式必须用它）');
  }
  if (!text.includes('prepareQuest')) {
    fail('反虚构兜底', 'SetupSheet.ets 没有调用 prepareQuest()（三档真实搜索入口）');
  }
  if (!text.includes('WaSearchFailedPanel')) {
    fail('反虚构兜底', 'SetupSheet.ets 没有失败面板（找不到真实地点必须明确告知）');
  }
  if (!text.includes('WaLocationBlockedPanel')) {
    fail('反虚构兜底', 'SetupSheet.ets 没有定位受阻面板');
  }

  // 红线 3：整个 UI 层不许出现虚构地点入口 / 假朋友
  const uiFiles = walkFiles(ETS_ROOT, (file) => file.endsWith('.ets'));
  for (const file of uiFiles) {
    const body = stripComments(fs.readFileSync(file, 'utf8'));
    for (const word of ['演示模式', '虚构地点']) {
      if (body.replace(/['"][^'"]*['"]/g, '').includes(word)) {
        fail('反虚构兜底', rel(file) + ' 出现「' + word + '」——红线禁止');
      }
    }
    if (/new FriendInfo\(/.test(body)) {
      fail('反虚构兜底', rel(file) + ' 出现了写死的「朋友」列表（虚构社交内容）');
    }
  }

  // 红线 4：core 里不许残留写死的虚构同频码 / 假排行榜
  const social = coreText('social.ts');
  if (social.includes("'K7M2QX'") && !social.includes('export const DEMO_TOGETHER_CODE')) {
    fail('反虚构兜底', 'core/social.ts 仍写死同频码');
  }
  if (/score:\s*5[0-9][0-9]/.test(social)) {
    fail('反虚构兜底', 'core/social.ts 的排行榜里仍有写死的虚构分数');
  }

  pass('反虚构兜底', '无虚构地点 / 无演示入口 / 无假朋友；真实入口齐全');
}

// ============================================================
// 10) 附近惊喜保密：UI 不得直接渲染惊喜的剧透字段
// ============================================================

/**
 * `core/hints.ts` 产出的 NearHint 只允许 id / emoji / distanceText / atmosphere /
 * distanceMeters。UI 若绕过它、直接读 BuriedSurprise 的 areaWord / hints / photoUri
 * / location，图鉴的「隐晦提示」就变成剧透了。
 *
 * 这条检查守着 `views/CardsView.ets`（图鉴提示区）与 `components/SeekPanel.ets`（探寻页）。
 */
function checkSurpriseSecrecy() {
  const targets = [
    path.join(ETS_ROOT, 'views', 'CardsView.ets'),
    path.join(ETS_ROOT, 'components', 'SeekPanel.ets')
  ];
  const forbidden = [
    { re: /\.areaWord\b/, label: 'areaWord（区域名会缩小范围）' },
    { re: /\.photoUri\b/, label: 'photoUri（作者照片 = 答案）' },
    { re: /\.photoHash\b/, label: 'photoHash（照片哈希也属答案）' },
    { re: /\.authorName\b/, label: 'authorName（谁埋的，寻到后才知道）' }
  ];

  let problems = 0;
  for (const file of targets) {
    if (!fs.existsSync(file)) {
      fail('附近惊喜保密', `缺少 ${rel(file)}`);
      problems += 1;
      continue;
    }
    const raw = fs.readFileSync(file, 'utf8');
    // 注释里提到这些字段名是允许的（说明文档），只看代码
    const code = stripComments(raw);
    for (const rule of forbidden) {
      if (rule.re.test(code)) {
        fail('附近惊喜保密', `${rel(file)} 直接读取了 ${rule.label}`);
        problems += 1;
      }
    }
    // 图鉴提示区必须走 core/hints.ts，而不是自己拼文案
    if (file.endsWith('CardsView.ets')) {
      if (!code.includes('nearbyHints(')) {
        fail('附近惊喜保密', 'CardsView.ets 没有调用 core/hints.nearbyHints()');
        problems += 1;
      }
      if (!code.includes('NearHint')) {
        fail('附近惊喜保密', 'CardsView.ets 没有使用 NearHint 类型');
        problems += 1;
      }
    }
    // 探寻页必须用 seekClueState 判定解锁（不能自己写解锁逻辑）
    if (file.endsWith('SeekPanel.ets')) {
      if (!code.includes('seekClueState(')) {
        fail('附近惊喜保密', 'SeekPanel.ets 没有调用 core/hints.seekClueState()');
        problems += 1;
      }
    }
  }

  // core/hints.ts 本身不得把剧透字段塞进 NearHint
  const hintsFile = path.join(ETS_ROOT, 'core', 'hints.ts');
  if (!fs.existsSync(hintsFile)) {
    fail('附近惊喜保密', '缺少 core/hints.ts');
    return;
  }
  const hintsText = fs.readFileSync(hintsFile, 'utf8');
  // NearHint 接口只允许 5 个字段
  const ifaceMatch = hintsText.match(/export interface NearHint \{([\s\S]*?)\n\}/);
  if (ifaceMatch === null) {
    fail('附近惊喜保密', 'core/hints.ts 里找不到 NearHint 接口');
    problems += 1;
  } else {
    const body = ifaceMatch[1];
    const badFields = ['areaWord', 'areaLabel', 'message', 'photoUri', 'photoHash', 'photoName', 'location', 'authorName'];
    for (const field of badFields) {
      if (new RegExp('\\b' + field + '\\s*[?:]').test(body)) {
        fail('附近惊喜保密', `NearHint 接口里出现了剧透字段 ${field}`);
        problems += 1;
      }
    }
  }

  if (problems === 0) {
    pass('附近惊喜保密', '图鉴提示与探寻页只读 NearHint / seekClueState，无剧透字段');
  }
}

// ============================================================
// 11) 布局陷阱：build() 根是 Column 时不得直接子级放全高背景
// ============================================================

/**
 * 为什么拦它：`Column({space:0}) { Column().height('100%'); Scroll(){...} }`
 * 会让背景列把 Scroll 整个挤出屏幕 —— 表现就是「点开之后一片空白」。
 * （鸿蒙探寻面板「附近的惊喜」点开空白，就是这条）
 * 正确写法：根用 `Stack({alignContent: Alignment.TopStart})`。
 */
function checkBlankScreenPattern() {
  let scanned = 0;
  for (const file of etsFiles) {
    const text = stripComments(sourceText.get(file));
    const match = text.match(/\n  build\(\) \{\n([\s\S]*)\n  \}\n/);
    if (match === null) continue;
    scanned += 1;
    const lines = match[1].split('\n');
    if (!lines[0].trim().startsWith('Column')) continue;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].trim() !== 'Column()') continue;
      const tail = lines.slice(i + 1, i + 4).join('\n');
      if (tail.includes("height('100%')")) {
        fail('布局陷阱',
          `${rel(file)} 的 build() 根是 Column，却有全高背景 Column 直接子级 → 内容会被挤出屏幕（空白页）；请把根改成 Stack`);
        break;
      }
    }
  }
  pass('布局陷阱', `检查 ${scanned} 个 build()，无「Column 里塞全高背景」写法`);
}

// ============================================================
// 12) 本轮对齐 iOS：时段 / 漫游 / 轨迹 / 回执 / 到达照片 / 我的惊喜
// ============================================================

/**
 * 这些是「鸿蒙追平 iOS」的关键能力，任何一条被删掉都要能被静态检查拦住：
 * 逻辑层在 core/ 里有真实实现，UI 层有入口，常量为三端同值。
 */
function checkIosParity() {
  const moment = coreText('moment.ts');
  if (moment.length === 0) {
    fail('iOS 对齐', '缺少 core/moment.ts（环境性盲盒的时段）');
  } else {
    expectIn('iOS 对齐', 'core/moment.ts', moment, [
      'export function momentBoxTitle',
      'export function momentLine',
      'export function momentAffinity',
      '城市刚醒，去有晨雾和早摊的地方走走。',
      '天要暗下来，往有水和有光的地方走。',
      '夜里的城市只剩灯，去灯最好看的地方。'
    ]);
  }

  const track = coreText('track.ts');
  if (track.length === 0) {
    fail('iOS 对齐', '缺少 core/track.ts（个人城市地图的数据层）');
  } else {
    expectIn('iOS 对齐', 'core/track.ts', track, [
      'MIN_SPACING_METERS: number = 25',
      'CELL_METERS: number = 200',
      'MAX_TRACK_POINTS: number = 12000',
      'simplifyPoints',
      'trackOpacity'
    ]);
  }

  const receipts = coreText('receipts.ts');
  if (receipts.length === 0) {
    fail('iOS 对齐', '缺少 core/receipts.ts（埋惊喜被找到的回执）');
  } else {
    expectIn('iOS 对齐', 'core/receipts.ts', receipts, [
      'walkaholic.surprise.receipts.v1',
      'merge(',
      'markAllRead('
    ]);
  }

  const remote = coreText('surpriseRemote.ts');
  if (remote.length === 0) {
    fail('iOS 对齐', '缺少 core/surpriseRemote.ts（惊喜跨用户共享 + 到达照片）');
  } else {
    expectIn('iOS 对齐', 'core/surpriseRemote.ts', remote, [
      '/api/surprises/mine',
      "'/api/surprises'",
      '/api/photos',
      'X-WA-Device',
      'claimSurprise'
    ]);
  }

  // UI 入口：我的城市 / 我的惊喜 / 到达实拍 / 漫游开车段
  const profile = path.join(ETS_ROOT, 'views', 'ProfileView.ets');
  const profileText = fs.existsSync(profile) ? fs.readFileSync(profile, 'utf8') : '';
  if (!profileText.includes('onOpenCityMap') || !profileText.includes('onOpenMySurprises')) {
    fail('iOS 对齐', 'ProfileView 缺少「个人城市地图」/「我的惊喜」入口');
  }
  const cityMap = path.join(ETS_ROOT, 'views', 'CityMapView.ets');
  if (!fs.existsSync(cityMap)) {
    fail('iOS 对齐', '缺少 views/CityMapView.ets（个人城市地图）');
  }
  const surprises = path.join(ETS_ROOT, 'components', 'SurprisesPanel.ets');
  if (!fs.existsSync(surprises)) {
    fail('iOS 对齐', '缺少 components/SurprisesPanel.ets（我的惊喜）');
  }
  const reveal = path.join(ETS_ROOT, 'views', 'RevealView.ets');
  const revealText = fs.existsSync(reveal) ? fs.readFileSync(reveal, 'utf8') : '';
  if (!revealText.includes('checkInPhotoSection') || !revealText.includes('uploadCheckInPhoto')) {
    fail('iOS 对齐', 'RevealView 缺少到达实拍（拍一张 / 从相册选 / 上传账号）');
  }
  const journey = path.join(ETS_ROOT, 'views', 'JourneyView.ets');
  const journeyText = fs.existsSync(journey) ? fs.readFileSync(journey, 'utf8') : '';
  if (!journeyText.includes('driveSection') || !journeyText.includes('markParked')) {
    fail('iOS 对齐', 'JourneyView 缺少远程漫游的开车段（开车段不给线索 + 已停车）');
  }
  const setup = path.join(ETS_ROOT, 'views', 'SetupSheet.ets');
  const setupText = fs.existsSync(setup) ? fs.readFileSync(setup, 'utf8') : '';
  if (!setupText.includes('ExploreScope.Roam') || !setupText.includes('momentSection')) {
    fail('iOS 对齐', 'SetupSheet 缺少「怎么去：走路去 / 远程漫游」或时段卡');
  }
  if (setupText.includes('momentSection') && setupText.includes('scopeSection')) {
    pass('iOS 对齐', '时段 / 漫游 / 轨迹 / 回执 / 到达照片 / 我的惊喜 入口齐全');
  }
}

// ============================================================
// 13) 疆域对齐（docs/territory.md）
// ============================================================

/**
 * 疆域是三端统一契约，文案与算法必须逐字/逐值一致。这里守住四件事：
 *   A. core/territory.ts 存在且含 8 档爵位文案、共线容差 0.5 m²、真实来源白名单
 *   B. 图鉴页/我的页/城市页都有疆域入口或疆域卡
 *   C. 无疆域时不许画假多边形（UI 必须走 hull.length >= 3 的判断）
 *   D. 分享卡布局来自 core/sharecard.ts（不要在 UI 里另写一套坐标）
 */
function checkTerritory() {
  const territory = coreText('territory.ts');
  if (territory.length === 0) {
    fail('疆域对齐', '缺少 core/territory.ts（docs/territory.md 的唯一实现）');
  } else {
    // A. 8 档爵位（逐字）
    expectIn('疆域对齐', 'core/territory.ts', territory, [
      "key: 'commoner'", "title: '白身'", "seal: '民'", "desc: '还没有自己的疆域'",
      "key: 'shi'", "title: '士'", "seal: '士'", "desc: '初立门户，方寸之地'",
      "key: 'nan'", "title: '男爵'", "seal: '男'", "desc: '一街一巷，始有封地'",
      "key: 'zi'", "title: '子爵'", "seal: '子'", "desc: '数坊之间，渐成版图'",
      "key: 'bo'", "title: '伯爵'", "seal: '伯'", "desc: '半城风物，已在掌中'",
      "key: 'hou'", "title: '侯爵'", "seal: '侯'", "desc: '纵横十余里，一方之望'",
      "key: 'gong'", "title: '公爵'", "seal: '公'", "desc: '半壁城池，位极人臣'",
      "key: 'wang'", "title: '王'", "seal: '王'", "desc: '一城之主，疆域无出其右'",
      // 点数门槛（docs §三）：防「四个角」刷面积
      'minPoints: 0', 'minPoints: 3', 'minPoints: 5', 'minPoints: 7',
      'minPoints: 9', 'minPoints: 12', 'minPoints: 15', 'minPoints: 21',
      'blockedBy', 'pointsNeeded', 'capped',
      // 算法关键常量
      'COLLINEAR_EPS_M2: number = 0.5',
      '111320',
      '110540',
      'export function territoryStats',
      'export function territoryRank',
      'export function formatTerritoryArea',
      'export function hullToGeoPoints',
      'export function occupiedPoints',
      // 真实来源白名单
      "source === 'curated'",
      "source === 'osm'",
      "source === 'amap'",
      "source === 'baidu'",
      // 展示文案
      '再开 ',
      '至少 3 个真实地点才能围成一片地',
      '已是最高爵位'
    ]);
  }

  // B. UI 入口：我的页疆域卡 + 城市页 + 分享卡
  const profileFile = path.join(ETS_ROOT, 'views', 'ProfileView.ets');
  const profileText = fs.existsSync(profileFile) ? stripComments(fs.readFileSync(profileFile, 'utf8')) : '';
  if (!profileText.includes('territoryCard()')) {
    fail('疆域对齐', 'ProfileView.ets 缺少疆域爵位卡（territoryCard）');
  }
  if (!profileText.includes('onShareTerritory')) {
    fail('疆域对齐', 'ProfileView.ets 缺少「分享」入口（onShareTerritory）');
  }
  if (!profileText.includes('territoryFromCards') && !profileText.includes('territoryRank')) {
    fail('疆域对齐', 'ProfileView.ets 没有调用 core/territory.ts 的计算');
  }

  const cityFile = path.join(ETS_ROOT, 'views', 'CityMapView.ets');
  const cityText = fs.existsSync(cityFile) ? stripComments(fs.readFileSync(cityFile, 'utf8')) : '';
  if (cityText.length === 0) {
    fail('疆域对齐', '缺少 views/CityMapView.ets（个人城市地图页）');
  } else {
    // C. 无疆域不画假多边形：**绘制那一层**必须自己带 >= 3 判断
    //    （不能只依赖别处的状态变量 —— 那容易在重构时被绕过）
    if (!/hullPixels\.length\s*>=\s*3/.test(cityText)) {
      fail('疆域对齐',
        'CityMapView.ets 缺「hullPixels.length >= 3 才画多边形」的判断（可能画出假疆域）');
    }
    // 同一文件里必须有 fill + stroke 两步（只填不描边或反之都不算完整疆域）
    if (!/rankColor\s*\+\s*['"]33['"]/.test(cityText)) {
      fail('疆域对齐', 'CityMapView.ets 缺少爵位色 20% 填充');
    }
    if (!/ctx\.stroke\(\)/.test(cityText)) {
      fail('疆域对齐', 'CityMapView.ets 缺少多边形描边 stroke()');
    }
    if (!cityText.includes('territoryHullPixels')) {
      fail('疆域对齐', 'CityMapView.ets 缺少疆域多边形绘制（territoryHullPixels）');
    }
    // 描边 2.5 / 填充 20%
    if (!cityText.includes('lineWidth = 2.5')) {
      fail('疆域对齐', 'CityMapView.ets 缺少 2.5 描边');
    }
  }

  // D. 分享卡：布局必须来自 core/sharecard.ts
  const shareFile = path.join(ETS_ROOT, 'components', 'TerritoryShareCard.ets');
  const shareText = fs.existsSync(shareFile) ? stripComments(fs.readFileSync(shareFile, 'utf8')) : '';
  if (shareText.length === 0) {
    fail('疆域对齐', '缺少 components/TerritoryShareCard.ets（疆域分享卡）');
  } else {
    if (!shareText.includes('shareCardLayout(')) {
      fail('疆域对齐', 'TerritoryShareCard.ets 没有用 core/sharecard.ts 的 shareCardLayout()');
    }
    if (!shareText.includes('layout.polygon.length >= 3') &&
        !shareText.includes('polygon.length >= 3')) {
      fail('疆域对齐', 'TerritoryShareCard.ets 没有「polygon >= 3 才画」的判断（会画假多边形）');
    }
  }

  const shareCore = coreText('sharecard.ts');
  if (shareCore.length === 0) {
    fail('疆域对齐', '缺少 core/sharecard.ts（分享卡布局）');
  } else {
    expectIn('疆域对齐', 'core/sharecard.ts', shareCore, [
      'CARD_WIDTH: number = 720',
      'CARD_HEIGHT: number = 960',
      'export function shareCardLayout',
      'export function fitHullToBox'
    ]);
  }

  // 入口注册：Index 必须能打开城市页与分享卡
  const indexFile = path.join(ETS_ROOT, 'pages', 'Index.ets');
  const indexText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : '';
  if (!indexText.includes('OVERLAY_CITYMAP')) {
    fail('疆域对齐', 'Index.ets 没有注册「我的城市」覆盖层（OVERLAY_CITYMAP）');
  }
  if (!indexText.includes('OVERLAY_TERRITORY_CARD')) {
    fail('疆域对齐', 'Index.ets 没有注册疆域分享卡覆盖层（OVERLAY_TERRITORY_CARD）');
  }
  if (!indexText.includes('openTerritoryCard')) {
    fail('疆域对齐', 'Index.ets 缺少 openTerritoryCard()');
  }

  pass('疆域对齐', '爵位 8 档文案 / 共线容差 0.5 m² / 无疆域不画假多边形 / 分享卡布局集中在 core');
}

// ============================================================
// 14) 点数门槛 + 拍照 EXIF 验证（docs/territory.md §三 §四）
// ============================================================

/**
 * 守两件事：
 *   A. 点数门槛真的接进了判定与 UI（capped 时要有文案，不能静默降级）
 *   B. EXIF 必须**自己解析**（鸿蒙 getImageProperty 部分机型不可靠），
 *      且失败文案逐字对齐 docs §四 表格（不能只说"失败"）
 */
function checkPhotoGpsGuard() {
  const photoGps = coreText('photo-gps.ts');
  if (photoGps.length === 0) {
    fail('拍照验证', '缺少 core/photo-gps.ts（EXIF GPS 自解析）');
  } else {
    expectIn('拍照验证', 'core/photo-gps.ts', photoGps, [
      // 自解析 JPEG APP1，不依赖 getImageProperty
      "sig === 'Exif'",
      "reader.u16(off + 2, false)",
      // 两种字节序
      "byteOrder === 'II'",
      "byteOrder === 'MM'",
      'magic !== 42',
      // 半径 120m
      'PHOTO_RADIUS_METERS: number = 120',
      // 南纬 / 西经负号
      "latRef === 'S'",
      "lonRef === 'W'",
      // 坐标合法性
      'Math.abs(lat) > 90',
      'Math.abs(lon) > 180',
      // 失败文案（docs §四 表格，逐字）
      '这张照片没有位置信息',
      '相机没有开启「位置信息」',
      '照片的位置数据不完整',
      'PNG 照片不保存位置信息',
      '拍摄地点离目的地太远',
      '照片信息损坏',
      // 具体操作指引（不能只说"失败"）
      '请用手机自带相机 App 拍一张新照片',
      '设置 → 应用 → 相机 → 打开「记录位置信息」',
      '请用相机拍 JPEG 照片',
      // 演示地点跳过验证
      'demoSkip'
    ]);
    // 禁止在 core/ 里依赖鸿蒙 API（必须能在 Node 里单测）
    // 只扫代码（注释里说明「为什么不用这些 API」是必要的，不能误伤）
    const photoGpsCode = stripComments(photoGps);
    const photoGpsImports = photoGpsCode.match(/^\s*import\s[^;]*from\s+['"]/gm) || [];
    for (const line of photoGpsImports) {
      if (line.indexOf('@ohos') >= 0 || line.indexOf('@kit.') >= 0) {
        fail('拍照验证', 'core/photo-gps.ts 不得依赖 @ohos./@kit.*（必须纯 TS 可单测）');
        break;
      }
    }
    // 禁止用不可靠的 getImageProperty（注释里可以提，代码里不行）
    if (photoGpsCode.indexOf('getImageProperty') >= 0) {
      fail('拍照验证', 'core/photo-gps.ts 不得使用 getImageProperty（部分机型只给字符串、不稳定）');
    }
  }

  // UI 接入：收集流程必须真的调用验证，不能是 no-op
  const revealFile = path.join(ETS_ROOT, 'views', 'RevealView.ets');
  const revealText = fs.existsSync(revealFile) ? stripComments(fs.readFileSync(revealFile, 'utf8')) : '';
  if (revealText.length === 0) {
    fail('拍照验证', '缺少 views/RevealView.ets');
  } else {
    if (revealText.indexOf('checkPhotoArrival(') < 0) {
      fail('拍照验证', 'RevealView.ets 没有调用 checkPhotoArrival()（到达验证未接入）');
    }
    if (revealText.indexOf('attachCardPhotoGps(') < 0) {
      fail('拍照验证', 'RevealView.ets 没有记录验证凭证 attachCardPhotoGps()');
    }
    if (revealText.indexOf('verifiedArrival') < 0) {
      fail('拍照验证', 'RevealView.ets 没有 verifiedArrival 状态（无法阻止未验证收录）');
    }
    if (revealText.indexOf('readPhotoAsBase64(') < 0) {
      fail('拍照验证', 'RevealView.ets 没有读原图字节（EXIF 必须从原图读）');
    }
    // 必须真的在「拍完照」和「收录」两个时刻挂上去，光有函数定义不算
    if (revealText.indexOf('this.verifyArrivalPhoto(') < 0) {
      fail('拍照验证', 'RevealView.ets 拍完照后没有调用 this.verifyArrivalPhoto()（验证没接上）');
    }
    if (revealText.indexOf('attachGpsIfVerified(') < 0) {
      fail('拍照验证', 'RevealView.ets 收录时没有补挂验证凭证 attachGpsIfVerified()');
    }
    // 收录必须被验证门禁拦住（未验证不能收）
    if (!/requiresPhotoVerification\(\)\s*&&\s*!this\.verifiedArrival/.test(revealText)) {
      fail('拍照验证', 'RevealView.ets 收录没有被「未验证则拦截」的条件挡住');
    }
  }

  // 「这样拍一张」不能还是 no-op：SeekPanel 必须真的走相机 + 验证
  const seekFile = path.join(ETS_ROOT, 'components', 'SeekPanel.ets');
  const seekText = fs.existsSync(seekFile) ? stripComments(fs.readFileSync(seekFile, 'utf8')) : '';
  if (seekText.length > 0) {
    if (seekText.indexOf('takeAndAdoptPhoto(') < 0 && seekText.indexOf('pickAndAdoptPhoto(') < 0) {
      fail('拍照验证', 'SeekPanel.ets 的「这样拍一张」没有真正取图（不能是 no-op）');
    }
    if (seekText.indexOf('checkPhotoArrival(') < 0) {
      fail('拍照验证', 'SeekPanel.ets 没有做照片 GPS 验证');
    }
  }

  // 点数门槛 UI 文案：capped 必须给出解释
  const territory = coreText('territory.ts');
  if (territory.indexOf('边界够了，但只有 ') < 0) {
    fail('拍照验证', 'core/territory.ts 缺少 capped 解释文案（docs §三 UI 要求）');
  }
  if (territory.indexOf('个点才能晋 ') < 0) {
    fail('拍照验证', 'core/territory.ts 缺少「再探索 M 个点才能晋 X」文案');
  }

  pass('拍照验证', '点数门槛已接入判定与文案 / EXIF 自解析（II+MM）/ 失败文案逐字对齐 docs / 收集流程真实验证');
}

// ============================================================
// 15) 首页方向罗盘（四向探索 + 中心埋盒）
// ============================================================

/**
 * 首页从「一个开盒按钮」改成「方向罗盘」。守四件事：
 *   A. 组件存在且四向方位角齐全（0/90/180/270）
 *   B. 中心按钮文案是「在此埋下」而不是「开一个盲盒」
 *   C. 方向能一路传到引擎（HomeView → Index → SetupSheet → prepareQuest）
 *   D. 引擎侧真的有方向扇区过滤，且扇区空时回退全向（不能因方向没货而失败）
 */
function checkDirectionDial() {
  const dial = etsText('components/DirectionDial.ets');
  if (dial.length === 0) {
    fail('方向罗盘', '缺少 components/DirectionDial.ets（首页主交互）');
  } else {
    expectIn('方向罗盘', 'components/DirectionDial.ets', dial, [
      "bearing: 0", "bearing: 90", "bearing: 180", "bearing: 270",
      "label: '北'", "label: '东'", "label: '南'", "label: '西'",
      // 中心按钮（不是原来的「开一个盲盒」）
      "'在此埋下'",
      'onExploreDirection',
      'onBuryHere',
      'onResume',
      // 进行中的旅程要能继续，避免误触开新盒
      'hasActiveSession'
    ]);
  }

  // B0. 方位按钮里不许出现方向箭头，也不许再有额外的正北三角
  //     原因：按钮内容会被反旋保持文字正着，箭头也会跟着反旋 →
  //     永远指向屏幕上方，与按钮所在方位自相矛盾（用户反馈「箭头让人混淆」）
  if (dial.includes("arrowFor(") || dial.includes("'↑'") || dial.includes("'→'")) {
    fail('方向罗盘', 'DirectionDial 的方位按钮里出现了箭头 —— 箭头会被反旋，与按钮方位矛盾');
  }
  if (dial.includes("Text('▲')")) {
    fail('方向罗盘', 'DirectionDial 又画了正北三角 —— 方位字已在真实方位上，重复标注会让人混淆');
  }

  // B. 首页主卡必须用罗盘，且不再有单按钮
  const home = etsText('views/HomeView.ets');
  if (home.length === 0) {
    fail('方向罗盘', '缺少 views/HomeView.ets');
  } else {
    expectIn('方向罗盘', 'views/HomeView.ets', home, ['DirectionDial({', 'onExploreDirection', 'onBuryHere']);
    if (home.includes("title: '开一个盲盒'")) {
      fail('方向罗盘', 'HomeView 里仍有旧的「开一个盲盒」单按钮（应已换成 DirectionDial）');
    }
  }

  // C. 方向要一路传到引擎
  const index = etsText('pages/Index.ets');
  const setup = etsText('views/SetupSheet.ets');
  if (!index.includes('openSetupWithDirection')) {
    fail('方向罗盘', 'pages/Index.ets 缺少 openSetupWithDirection（罗盘点击没接到设置页）');
  }
  // 注意：不能叫 direction —— ArkUI CustomComponent 已有同名内置属性，会编译报错
  if (!setup.includes('@Prop exploreBearing')) {
    fail('方向罗盘', 'views/SetupSheet.ets 缺少 @Prop exploreBearing');
  }
  if (setup.includes('@Prop direction:')) {
    fail('方向罗盘', 'views/SetupSheet.ets 用了 @Prop direction（与 ArkUI 内置属性冲突，编译会失败）');
  }
  if (!setup.includes('direction: this.exploreBearing >= 0')) {
    fail('方向罗盘', 'views/SetupSheet.ets 没把 exploreBearing 传给 prepareQuest');
  }

  // C1. 朝向换算必须在 core/compass.ts 里（纯函数可单测），组件不许自己内联公式
  const loc = etsText('components/Location.ets');
  if (!loc.includes('alphaToHeading')) {
    fail('方向罗盘', 'Location.ets 没走 alphaToHeading —— 内联换算改错了没人能测出来');
  }
  // 只抓代码形态（注释里说明公式是允许的）
  if (loc.includes('((360 - alpha)') || loc.includes('(360 - alpha) % 360) + 360')) {
    fail('方向罗盘', 'Location.ets 里又出现了内联的 360 - alpha 代码，换算必须集中在 core/compass.ts');
  }
  const compassCore = coreText('compass.ts');
  expectIn('方向罗盘', 'core/compass.ts', compassCore, [
    'export function alphaToHeading',
    'ALPHA_IS_COUNTER_CLOCKWISE'
  ]);

  // C2. 罗盘绑定传感器：手机转动时方向盘要跟着转
  if (!home.includes('CompassWatcher')) {
    fail('方向罗盘', 'HomeView 没接入 CompassWatcher（方向盘不会跟手机转）');
  }
  if (!home.includes('heading: this.compassHeading')) {
    fail('方向罗盘', 'HomeView 没把 compassHeading 传给 DirectionDial');
  }
  // 旋转走 helper（避免 ArkTS 的 arkts-no-polymorphic-unops）
  if (!dial.includes('rotorAngle()') || !dial.includes('return 0 - h;')) {
    fail('方向罗盘', 'DirectionDial 缺少按朝向反向旋转的旋转层');
  }
  if (!dial.includes('counterAngle()')) {
    fail('方向罗盘', 'DirectionDial 的四向按钮没有反向旋转（文字会倒）');
  }
  // @Prop heading 必须存在（之前漏了，真编译才暴露）
  if (!dial.includes('@Prop heading: number')) {
    fail('方向罗盘', 'DirectionDial 缺少 @Prop heading（罗盘不会跟随手机）');
  }

  // C3. 首页下方要有「最近探索」和统计，不能是空白
  if (!home.includes('this.recentSection()')) {
    fail('方向罗盘', 'HomeView 没调用 recentSection（首页下方会是空白）');
  }
  if (!home.includes("'最近探索'")) {
    fail('方向罗盘', 'HomeView 最近探索区块缺少标题文案');
  }
  if (!home.includes('this.statsRow()')) {
    fail('方向罗盘', 'HomeView 缺少统计行');
  }

  // D. 引擎侧的方向过滤 + 回退
  const parity = coreText('parity.ts');
  expectIn('方向罗盘', 'core/parity.ts', parity, [
    'direction?: number',
    'DIRECTION_TOLERANCE_DEG',
    'export function angularGap',
    'poolInDirection',
    // 关键：扇区空必须回退全向，否则某些方向会一直抽不出盒子
    'narrowed.length > 0'
  ]);
  const search = coreText('search.ts');
  expectIn('方向罗盘', 'core/search.ts', search, ['direction?: number', 'direction: options.direction']);
  const flow = coreText('flow.ts');
  expectIn('方向罗盘', 'core/flow.ts', flow, ['direction?: number', 'direction: input.direction']);
}

// ============================================================
// 16) 登录方式平台正确性（鸿蒙不该出现 Apple 登录）
// ============================================================

/**
 * 用户明确反馈：「鸿蒙版本里面怎么会出现了什么 Apple ID 登录…你应该是用华为的 ID 进行登录」
 *
 * 守三件事：
 *   A. 鸿蒙 UI 里不许出现「通过 Apple 登录」这类 iOS 专属入口
 *   B. 必须有华为账号登录入口，且走 AccountKit
 *   C. 服务端要有 huawei provider（客户端才不会永远显示「不可用」）
 */
function checkLoginPlatform() {
  const panel = etsText('components/AccountPanel.ets');
  if (panel.length === 0) {
    fail('登录平台', '缺少 components/AccountPanel.ets');
    return;
  }
  // A. 禁止 Apple/微信 出现在鸿蒙登录主入口
  if (panel.includes("'通过 Apple 登录'")) {
    fail('登录平台', 'AccountPanel 仍显示「通过 Apple 登录」—— 鸿蒙端不该有 Apple 登录');
  }
  if (panel.includes("oauthRow('微信登录'")) {
    fail('登录平台', 'AccountPanel 仍显示「微信登录」入口（未接入，属于假按钮）');
  }
  // B. 必须有华为账号入口
  expectIn('登录平台', 'components/AccountPanel.ets', panel, [
    "'华为账号登录'",
    'signInWithHuawei',
    'requestHuaweiAuthCode'
  ]);
  const huaweiId = etsText('components/HuaweiSignIn.ts');
  if (huaweiId.length === 0) {
    fail('登录平台', '缺少 components/HuaweiSignIn.ts（华为账号登录实现）');
  } else {
    expectIn('登录平台', 'components/HuaweiSignIn.ts', huaweiId, [
      "@kit.AccountKit",
      'HuaweiIDProvider',
      'createLoginWithHuaweiIDRequest',
      'AuthenticationController',
      'authorizationCode'
    ]);
  }
  // 服务端要认 huawei 登录方式
  const accountCore = etsText('core/account.ts');
  expectIn('登录平台', 'core/account.ts', accountCore, [
    'huawei: ProviderAvailability',
    '/api/auth/huawei',
    'loginWithHuawei'
  ]);
}

// ============================================================
// 17) 偏航自动重规划（导航要有动态规划能力）
// ============================================================

/**
 * 用户反馈：「导航地图在启动步行的时候没有动态规划的能力，
 *            用户如果偏移的时候它不会动态的调整路线」
 *
 * 守四件事：
 *   A. core/fog.ts 有可测试的判定函数（阈值 / 冷却 / 各种防护）
 *   B. JourneyView 每次定位都会判一次
 *   C. Index 真的用**当前位置**重算（不是抽盒起点）
 *   D. 重算结果要写回 store，否则 UI 看不到新路线
 */
function checkReroute() {
  const fog = coreText('fog.ts');
  expectIn('偏航重规划', 'core/fog.ts', fog, [
    'REROUTE_OFF_METERS',
    'REROUTE_COOLDOWN_MS',
    'REROUTE_NEAR_TARGET_METERS',
    'export function shouldReroute'
  ]);

  const journey = etsText('views/JourneyView.ets');
  expectIn('偏航重规划', 'views/JourneyView.ets', journey, [
    'maybeReroute',
    'shouldReroute({',
    'this.onReroute(here)',
    'onReroute: (from: GeoPoint) => void'
  ]);
  // 每次定位都要判：onGeoPoint 里必须调用
  if (!journey.includes('this.handleEvents(events);\n    this.maybeReroute(point);')) {
    fail('偏航重规划', 'JourneyView.onGeoPoint 没有在每次定位后调用 maybeReroute');
  }

  // 路线必须一直显示到接近终点（用户反馈：藏了人在附近也找不到地方）
  const fogCore = coreText('fog.ts');
  if (!fogCore.includes('FOG_HIDE_REMAINING_METERS: number = 0')) {
    fail('偏航重规划', 'core/fog.ts 又打开了「剩余<60m 整段隐藏」—— 用户在目的地附近会找不到地方');
  }
  if (!fogCore.includes('FOG_AHEAD_MARGIN: number = 10')) {
    fail('偏航重规划', 'core/fog.ts 的 FOG_AHEAD_MARGIN 不是 10（路线前端留白过大，最后一段没指引）');
  }

  const index = etsText('pages/Index.ets');
  expectIn('偏航重规划', 'pages/Index.ets', index, [
    'rerouteFrom',
    'onReroute: (from: GeoPoint) => {',
    'planRoute(deps, from, session.target)',
    'getStore().setRoute(route)'
  ]);
  // 必须从当前位置重算，不能用 lastKnownOrigin
  if (index.includes('planRoute(deps, snapshot.lastKnownOrigin')) {
    fail('偏航重规划', 'Index 用抽盒起点重算路线 —— 那算出来还是原来那条路');
  }
  // 三端契约要有文档记录
  const navDoc = readDoc('navigation.md');
  expectIn('偏航重规划', 'docs/navigation.md', navDoc, [
    '偏航自动重规划',
    'max(45',
    '12 s'
  ]);
}

// ============================================================
// 输出
// ============================================================

const sections = [
  ['import 路径', checkImports],
  ['ArkTS 严格模式', checkStrictSyntax],
  ['ForEach key', checkForEach],
  ['@Entry 注册', checkEntryPages],
  ['资源引用', checkResources],
  ['保密规则', checkSecretRule],
  ['工程契约', checkStoreContract],
  ['功能对齐', checkParity],
  ['反虚构兜底', checkNoFakeFallback],
  ['附近惊喜保密', checkSurpriseSecrecy],
  ['布局陷阱', checkBlankScreenPattern],
  ['iOS 对齐', checkIosParity],
  ['疆域对齐', checkTerritory],
  ['拍照验证', checkPhotoGpsGuard],
  ['方向罗盘', checkDirectionDial],
  ['登录平台', checkLoginPlatform],
  ['偏航重规划', checkReroute]
];

console.log('═══ 步迷 Walkaholic · HarmonyOS ArkTS 静态自检 ═══');
console.log(`工程：${HARMONY}`);
console.log(`扫描 ${etsFiles.length} 个 .ets 文件\n`);

for (const [name, run] of sections) {
  const before = failures.length;
  try {
    run();
  } catch (error) {
    fail(name, `检查器异常：${error.stack || error.message}`);
  }
  const newFailures = failures.slice(before);
  if (newFailures.length === 0) {
    console.log(`✅ ${name}`);
  } else {
    console.log(`❌ ${name}（${newFailures.length} 个问题）`);
    for (const item of newFailures) {
      console.log(`   · ${item.message}`);
    }
  }
}

console.log('');
const sectionPasses = new Map();
for (const item of passes) {
  sectionPasses.set(item.section, (sectionPasses.get(item.section) || 0) + 1);
}
for (const [section, detail] of sectionPasses) {
  console.log(`   ${section}：${detail}`);
}

console.log('');
if (failures.length === 0) {
  console.log(`✅ 全部通过：${etsFiles.length} 个 .ets 文件，0 error`);
  process.exit(0);
} else {
  console.log(`❌ 静态检查失败：${failures.length} 个问题`);
  process.exit(1);
}
