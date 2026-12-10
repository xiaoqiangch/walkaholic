import test from 'node:test';
import assert from 'node:assert/strict';
import F from '../fief.js';

const RANK = {
  commoner: { key: 'commoner', order: 0, title: '白身', seal: '民' },
  shi:      { key: 'shi',      order: 1, title: '士',   seal: '士' },
  nan:      { key: 'nan',      order: 2, title: '男爵', seal: '男' },
  zi:       { key: 'zi',       order: 3, title: '子爵', seal: '子' },
  bo:       { key: 'bo',       order: 4, title: '伯爵', seal: '伯' },
  hou:      { key: 'hou',      order: 5, title: '侯爵', seal: '侯' },
  gong:     { key: 'gong',     order: 6, title: '公爵', seal: '公' },
  wang:     { key: 'wang',     order: 7, title: '王',   seal: '王' }
};

test('典型示例：海拔爬升领地 → 高地-伯爵，玄武湖大疆域 → 玄武湖-公爵', () => {
  const highlandStats = { hasTerritory: true, spanM: 2800, elevationGainM: 42, elevationSpanM: 48, shapeRatio: 1.4 };
  const h = F.fiefNameOf([], RANK.bo, highlandStats);
  assert.equal(h.title, '高地-伯爵');
  assert.equal(h.featureKey, 'highland');
  assert.equal(h.crest, 'ridge');

  const lakeStats = { hasTerritory: true, spanM: 7500, elevationGainM: 4, shapeRatio: 1.3 };
  const g = F.fiefNameOf([{ lat: 32.07, lon: 118.79, name: '玄武湖' }], RANK.gong, lakeStats);
  assert.equal(g.title, '玄武湖-公爵');
  assert.equal(g.featureKey, 'waterfront');
  assert.equal(g.crest, 'wave');
});

test('多类型地貌与几何命名：{特征}-{爵位}', () => {
  const flatStats = { hasTerritory: true, spanM: 1200, elevationGainM: 3, shapeRatio: 1.2 };
  assert.equal(F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '某街公园' }], RANK.nan, flatStats).featureKey, 'grove');
  assert.equal(F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '鸡鸣寺' }], RANK.hou, flatStats).title, '鸡鸣寺-侯爵');
  assert.equal(F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '秦淮河' }], RANK.zi, flatStats).title, '秦淮河-子爵');

  const streetStats = { hasTerritory: true, spanM: 900, elevationGainM: 2, shapeRatio: 3.4 };
  const c = F.fiefNameOf([], RANK.bo, streetStats);
  assert.equal(c.title, '长街-伯爵');
  assert.equal(c.crest, 'grid');
});

test('无围成疆域或白身 → 仅显示白身，不强制立封', () => {
  const none = F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '玄武湖' }], RANK.bo, { hasTerritory: false });
  assert.equal(none.title, '白身');
  assert.equal(none.fief, '');
  const commoner = F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '玄武湖' }], RANK.commoner, { hasTerritory: true });
  assert.equal(commoner.title, '白身');
});

test('泛词与编号地名不进入采邑名（退回真实地貌特征名）', () => {
  const flatStats = { hasTerritory: true, spanM: 1200, elevationGainM: 3, shapeRatio: 1.2 };
  const bldg = F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '3号楼' }], RANK.bo, flatStats);
  assert.equal(bldg.title, '原野-伯爵');
  assert.ok(!bldg.title.includes('3号楼'));
});

test('王级无特定地标时按城市古称或大区古称封王', () => {
  const flatStats = { hasTerritory: true, spanM: 12000, elevationGainM: 5, shapeRatio: 1.5 };
  const w1 = F.fiefNameOf([{ lat: 32.06, lon: 118.77, name: '南京博物院' }], RANK.wang, flatStats);
  assert.equal(w1.title, '金陵-王');
  const w2 = F.fiefNameOf([
    { lat: 32.06, lon: 118.77, name: '南京新街口广场' },
    { lat: 31.30, lon: 120.60, name: '苏州观前街' }
  ], RANK.wang, flatStats);
  assert.equal(w2.title, '江东-王');
});

test('保留地标名与清洗专名规则正常', () => {
  assert.equal(F.preserveLandmarkName('南京玄武湖'), '玄武湖');
  assert.equal(F.preserveLandmarkName('玄武湖'), '玄武湖');
  assert.equal(F.properNameOf('南京幕府山'), '幕府');
  assert.equal(F.properNameOf('紫峰·绿地中心'), '紫峰');
  assert.equal(F.ancientNameOf('杭州'), '临安');
  assert.equal(F.regionNameOf('四川省某地'), '巴蜀');
});
