import test from 'node:test';
import assert from 'node:assert/strict';
import T from '../territory.js';

test('凸包：正方形四点 → 4 顶点，面积约等于边长平方', () => {
  const pts = [
    { lat: 32.050, lon: 118.760 },
    { lat: 32.050, lon: 118.782 },
    { lat: 32.072, lon: 118.782 },
    { lat: 32.072, lon: 118.760 }
  ];
  const t = T.territoryOf(pts);
  assert.equal(t.pointCount, 4);
  assert.equal(t.hullPointCount, 4);
  assert.ok(t.areaKm2 > 4 && t.areaKm2 < 6, `面积应在 4~6 km²，实际 ${t.areaKm2}`);
  assert.ok(t.spanM > 2800 && t.spanM < 3200, `跨度应约 3km，实际 ${t.spanM}`);
});

test('凸包：内部点被剔除（5 点 → 4 个凸包顶点）', () => {
  const pts = [
    { lat: 32.050, lon: 118.760 },
    { lat: 32.050, lon: 118.782 },
    { lat: 32.072, lon: 118.782 },
    { lat: 32.072, lon: 118.760 },
    { lat: 32.061, lon: 118.771 }
  ];
  const t = T.territoryOf(pts);
  assert.equal(t.pointCount, 5);
  assert.equal(t.hullPointCount, 4);
});

test('凸包：共线点不产生面积', () => {
  const t = T.territoryOf([
    { lat: 32.05, lon: 118.76 },
    { lat: 32.06, lon: 118.77 },
    { lat: 32.07, lon: 118.78 }
  ]);
  assert.equal(t.areaKm2, 0);
});

test('点数不足 3 → 无疆域', () => {
  for (const n of [0, 1, 2]) {
    const pts = Array.from({ length: n }, (_, i) => ({ lat: 32.05 + i * 0.001, lon: 118.76 }));
    const t = T.territoryOf(pts);
    assert.equal(t.areaKm2, 0);
    assert.equal(t.hullPointCount, 0);
  }
});

test('轨迹包围：仅点选 POI 无行走轨迹不构成领地', () => {
  const pois = [
    { lat: 32.05, lon: 118.76, name: '玄武湖' },
    { lat: 32.07, lon: 118.78, name: '鸡鸣寺' },
    { lat: 32.05, lon: 118.78, name: '中山陵' }
  ];
  const empty = T.territoryFromTracks([], pois);
  assert.equal(empty.hasTerritory, false);
  assert.equal(empty.areaKm2, 0);
});

test('轨迹包围：走一条直线往返共线不构成闭合领地', () => {
  const line = [
    { lat: 32.050, lon: 118.760, t: 1000 },
    { lat: 32.051, lon: 118.761, t: 11000 },
    { lat: 32.052, lon: 118.762, t: 21000 }
  ];
  const res = T.territoryFromTracks(line, []);
  assert.equal(res.hasTerritory, false);
  assert.equal(res.areaKm2, 0);
});

test('轨迹包围：环线行走闭合区域可构成领地，并识别海拔与水岸特征', () => {
  const loop = [
    { lat: 32.060, lon: 118.780, alt: 12, t: 0 },
    { lat: 32.060, lon: 118.802, alt: 28, t: 600000 },
    { lat: 32.082, lon: 118.802, alt: 46, t: 1200000 },
    { lat: 32.082, lon: 118.780, alt: 35, t: 1800000 },
    { lat: 32.0602, lon: 118.7802, alt: 14, t: 2400000 }
  ];
  const res = T.territoryFromTracks(loop, []);
  assert.equal(res.hasTerritory, true);
  assert.equal(res.enclosed, true);
  assert.equal(res.loopClosed, true);
  assert.ok(res.areaKm2 > 4 && res.areaKm2 < 6, `面积应在 4~6 km²，实际 ${res.areaKm2}`);
  assert.ok(res.elevationGainM >= 30, `累计爬升应 >= 30m，实际 ${res.elevationGainM}`);

  const feat = T.classifyTerritoryFeature(res, []);
  assert.equal(feat.key, 'highland');
  assert.equal(feat.label, '高地');
  assert.equal(feat.crest, 'ridge');
});

test('轨迹分段：相隔超 5 km 的两段独立步行不会强行跨城连成巨大领地', () => {
  const nj = [
    { lat: 32.060, lon: 118.780, t: 0 },
    { lat: 32.060, lon: 118.782, t: 60000 },
    { lat: 32.062, lon: 118.782, t: 120000 },
    { lat: 32.062, lon: 118.780, t: 180000 }
  ];
  const sh = [
    { lat: 31.230, lon: 121.470, t: 10000000 },
    { lat: 31.230, lon: 121.472, t: 10060000 },
    { lat: 31.232, lon: 121.472, t: 10120000 },
    { lat: 31.232, lon: 121.470, t: 10180000 }
  ];
  const res = T.territoryFromTracks(nj.concat(sh), []);
  assert.equal(res.clusterCount, 2);
  assert.ok(res.areaKm2 < 0.2, `独立两城步行面积之和应 < 0.2 km²，实际 ${res.areaKm2}`);
});

test('爵位：面积门槛逐级递增，且包含完整体系', () => {
  const ranks = T.RANKS;
  for (let i = 1; i < ranks.length; i += 1) {
    assert.ok(ranks[i].thresholdKm2 > ranks[i - 1].thresholdKm2);
  }
  const titles = ranks.map(r => r.title);
  for (const t of ['士', '男爵', '子爵', '伯爵', '侯爵', '公爵', '王']) {
    assert.ok(titles.includes(t));
  }
});

test('爵位判定与点数防作弊门槛', () => {
  assert.equal(T.rankFor(0).rank.title, '白身');
  assert.equal(T.rankFor(40, 4).rank.title, '士');
  assert.equal(T.rankFor(40, 4).capped, true);
  assert.equal(T.rankFor(40, 15).rank.title, '公爵');
  assert.equal(T.rankFor(80, 21).rank.title, '王');
});

test('视觉徽章 SVG：每种地貌输出完整矢量徽记', () => {
  for (const key of Object.keys(T.TERRITORY_FEATURES)) {
    const svg = T.emblemSVG(T.TERRITORY_FEATURES[key], T.RANKS[4], 56);
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
    assert.ok(svg.includes(T.TERRITORY_FEATURES[key].color));
  }
});

test('面积格式化', () => {
  assert.equal(T.formatArea(0), '0 m²');
  assert.equal(T.formatArea(0.005), '5000 m²');
  assert.equal(T.formatArea(0.5), '0.50 km²');
  assert.equal(T.formatArea(6), '6.0 km²');
});
