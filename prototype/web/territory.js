/* 步谜 · 行走轨迹疆域与爵位（纯函数，三端共用契约）
 *
 * 核心规则：
 * 1) 只有真实的「行走轨迹」围成的闭合区域才能构成领地（不少于 3 个非共线轨迹点，面积 ≥ 50 m²）。
 *    单次打卡或演示地点不直接算疆域；真实已探索地点可提供地标与特征线索。
 * 2) 轨迹按断点分段（相邻点间距 > 250 m 或速度异常 > 12 m/s 视为非连续步行，防止瞬移刷面积）；
 *    相距 > 5 km 的孤立步行片区各自求凸包，再合并面积与探索格数（200m 网格）。
 * 3) 根据轨迹海拔起伏、几何形态与沿途特征，匹配 6 种地貌视觉形象（高地/水岸/林麓/古坊/长街/原野）。
 */
(function (root) {
  'use strict';

  var RANKS = [
    { key: 'commoner', order: 0, title: '白身', seal: '民', thresholdKm2: 0,    minPoints: 0,  color: '#6E7480', desc: '沿着步行轨迹走出一片闭合区域即可立封' },
    { key: 'shi',      order: 1, title: '士',   seal: '士', thresholdKm2: 0.05, minPoints: 3,  color: '#5C6473', desc: '初立封疆，方寸之步成域' },
    { key: 'nan',      order: 2, title: '男爵', seal: '男', thresholdKm2: 0.3,  minPoints: 5,  color: '#0F8F7A', desc: '一街一巷，始成闭合版图' },
    { key: 'zi',       order: 3, title: '子爵', seal: '子', thresholdKm2: 1.2,  minPoints: 7,  color: '#1F7A5C', desc: '数坊相连，步履渐成格局' },
    { key: 'bo',       order: 4, title: '伯爵', seal: '伯', thresholdKm2: 4,    minPoints: 9,  color: '#3B4CE0', desc: '一方水土，已在足下收拢' },
    { key: 'hou',      order: 5, title: '侯爵', seal: '侯', thresholdKm2: 12,   minPoints: 12, color: '#6A4CE0', desc: '纵横十余里，一方之望' },
    { key: 'gong',     order: 6, title: '公爵', seal: '公', thresholdKm2: 30,   minPoints: 15, color: '#B47B2B', desc: '半壁城池，山河入图' },
    { key: 'wang',     order: 7, title: '王',   seal: '王', thresholdKm2: 80,   minPoints: 21, color: '#D64545', desc: '一城之主，疆域无出其右' }
  ];

  var TERRITORY_FEATURES = {
    highland: {
      key: 'highland',
      label: '高地',
      crest: 'ridge',
      motif: '等高脊线',
      color: '#3B4CE0',
      accentBg: '#EBEEF9'
    },
    waterfront: {
      key: 'waterfront',
      label: '水岸',
      crest: 'wave',
      motif: '双弧水纹',
      color: '#0F8F7A',
      accentBg: '#E6F4F1'
    },
    grove: {
      key: 'grove',
      label: '林麓',
      crest: 'leaf',
      motif: '疏林叶脉',
      color: '#1F7A5C',
      accentBg: '#EAF4EF'
    },
    heritage: {
      key: 'heritage',
      label: '古坊',
      crest: 'arch',
      motif: '飞檐罗盘',
      color: '#B47B2B',
      accentBg: '#F7F1E6'
    },
    corridor: {
      key: 'corridor',
      label: '长街',
      crest: 'grid',
      motif: '经纬长街',
      color: '#C24D3A',
      accentBg: '#F9ECE9'
    },
    plain: {
      key: 'plain',
      label: '原野',
      crest: 'compass',
      motif: '测绘四象',
      color: '#3B4CE0',
      accentBg: '#EBEDF0'
    }
  };

  /* ============================================================
     1. 投影、距离与凸包几何
     ============================================================ */

  function isValidCoord(p) {
    return !!(p && typeof p.lat === 'number' && typeof p.lon === 'number' &&
      isFinite(p.lat) && isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
  }

  function haversineMeters(a, b) {
    var R = 6371000;
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLon = (b.lon - a.lon) * toRad;
    var lat1 = a.lat * toRad;
    var lat2 = b.lat * toRad;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(lat1) * Math.cos(lat2) * s2 * s2;
    return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  }

  function projectMeters(points, originPoint) {
    var list = points || [];
    if (!list.length) return [];
    var sumLat = 0;
    for (var i = 0; i < list.length; i += 1) sumLat += list[i].lat;
    var meanLat = sumLat / list.length;
    var kx = Math.cos(meanLat * Math.PI / 180) * 111320;
    var ky = 110540;
    var origin = originPoint || list[0];
    return list.map(function (p) {
      return { x: (p.lon - origin.lon) * kx, y: (p.lat - origin.lat) * ky };
    });
  }

  function convexHull(flatPoints) {
    var pts = (flatPoints || []).slice().sort(function (a, b) {
      if (a.x === b.x) return a.y - b.y;
      return a.x - b.x;
    });
    var uniq = [];
    for (var i = 0; i < pts.length; i += 1) {
      if (i === 0 || pts[i].x !== pts[i - 1].x || pts[i].y !== pts[i - 1].y) uniq.push(pts[i]);
    }
    if (uniq.length <= 2) return uniq;

    var COLLINEAR_EPS = 0.5;
    function cross(o, a, b) {
      return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    }
    function turnLeft(o, a, b) {
      return cross(o, a, b) > COLLINEAR_EPS;
    }
    var lower = [];
    for (var j = 0; j < uniq.length; j += 1) {
      while (lower.length >= 2 && !turnLeft(lower[lower.length - 2], lower[lower.length - 1], uniq[j])) lower.pop();
      lower.push(uniq[j]);
    }
    var upper = [];
    for (var k = uniq.length - 1; k >= 0; k -= 1) {
      while (upper.length >= 2 && !turnLeft(upper[upper.length - 2], upper[upper.length - 1], uniq[k])) upper.pop();
      upper.push(uniq[k]);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function polygonAreaM2(hull) {
    if (!hull || hull.length < 3) return 0;
    var sum = 0;
    for (var i = 0; i < hull.length; i += 1) {
      var a = hull[i];
      var b = hull[(i + 1) % hull.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  }

  function hullSpanAndRatio(hull) {
    if (!hull || hull.length < 2) return { spanM: 0, widthM: 0, shapeRatio: 1 };
    var spanM = 0;
    var pA = hull[0];
    var pB = hull[0];
    for (var i = 0; i < hull.length; i += 1) {
      for (var j = i + 1; j < hull.length; j += 1) {
        var dx = hull[i].x - hull[j].x;
        var dy = hull[i].y - hull[j].y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > spanM) {
          spanM = d;
          pA = hull[i];
          pB = hull[j];
        }
      }
    }
    if (spanM <= 0) return { spanM: 0, widthM: 0, shapeRatio: 1 };
    var ux = (pB.x - pA.x) / spanM;
    var uy = (pB.y - pA.y) / spanM;
    var minOrtho = Infinity;
    var maxOrtho = -Infinity;
    for (var k = 0; k < hull.length; k += 1) {
      var ortho = -(hull[k].x - pA.x) * uy + (hull[k].y - pA.y) * ux;
      if (ortho < minOrtho) minOrtho = ortho;
      if (ortho > maxOrtho) maxOrtho = ortho;
    }
    var widthM = Math.max(1, maxOrtho - minOrtho);
    return {
      spanM: spanM,
      widthM: widthM,
      shapeRatio: spanM / widthM
    };
  }

  /** 旧契约保留：由点集计算凸包疆域 */
  function territoryOf(points) {
    var valid = (points || []).filter(isValidCoord);
    if (valid.length < 3) {
      return {
        pointCount: valid.length,
        hull: [],
        hullPointCount: 0,
        areaM2: 0,
        areaKm2: 0,
        spanM: 0,
        shapeRatio: 1
      };
    }
    var flat = projectMeters(valid);
    var hull = convexHull(flat);
    var areaM2 = polygonAreaM2(hull);
    var geom = hullSpanAndRatio(hull);
    return {
      pointCount: valid.length,
      hull: hull,
      hullPointCount: hull.length,
      areaM2: areaM2,
      areaKm2: areaM2 / 1000000,
      spanM: geom.spanM,
      shapeRatio: geom.shapeRatio
    };
  }

  /* ============================================================
     2. 行走轨迹分段、海拔与包围疆域
     ============================================================ */

  /**
   * 将轨迹切分为连续步行片段，过滤瞬移/高空/粗定位噪点
   */
  function segmentTrack(trackPoints, maxGapM) {
    var gapLimit = typeof maxGapM === 'number' && maxGapM > 0 ? maxGapM : 2500;
    var valid = (trackPoints || []).filter(function (p) {
      if (!isValidCoord(p)) return false;
      if (typeof p.accuracy === 'number' && isFinite(p.accuracy) && p.accuracy > 120) return false;
      return true;
    });
    if (!valid.length) return [];

    var segments = [];
    var current = [valid[0]];
    for (var i = 1; i < valid.length; i += 1) {
      var prev = current[current.length - 1];
      var next = valid[i];
      var dist = haversineMeters(prev, next);
      var tPrev = typeof prev.t === 'number' ? prev.t : (typeof prev.timestamp === 'number' ? prev.timestamp : null);
      var tNext = typeof next.t === 'number' ? next.t : (typeof next.timestamp === 'number' ? next.timestamp : null);
      var dtSec = (tPrev !== null && tNext !== null) ? Math.max(0, (tNext - tPrev) / 1000) : null;
      var tooFast = (dtSec !== null && dtSec >= 2 && dist > 120 && (dist / dtSec) > 12);
      var timeBreak = (dtSec !== null && dtSec > 1800);
      if (dist > gapLimit || tooFast || timeBreak) {
        if (current.length) segments.push(current);
        current = [next];
      } else {
        current.push(next);
      }
    }
    if (current.length) segments.push(current);
    return segments;
  }

  function elevationStats(trackPoints) {
    var alts = [];
    var points = trackPoints || [];
    for (var i = 0; i < points.length; i += 1) {
      var raw = typeof points[i].alt === 'number' ? points[i].alt : points[i].altitude;
      if (typeof raw === 'number' && isFinite(raw) && raw > -200 && raw < 9000) {
        alts.push(raw);
      }
    }
    if (!alts.length) {
      return {
        hasElevation: false,
        elevationMinM: 0,
        elevationMaxM: 0,
        elevationSpanM: 0,
        elevationGainM: 0
      };
    }
    var minM = alts[0];
    var maxM = alts[0];
    var gainM = 0;
    for (var k = 1; k < alts.length; k += 1) {
      if (alts[k] < minM) minM = alts[k];
      if (alts[k] > maxM) maxM = alts[k];
      var delta = alts[k] - alts[k - 1];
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

  function exploredCellCount(flatTrackPoints, flatPoiPoints, cellSizeM) {
    var size = cellSizeM || 200;
    var seen = {};
    var count = 0;
    var all = (flatTrackPoints || []).concat(flatPoiPoints || []);
    for (var i = 0; i < all.length; i += 1) {
      var key = Math.floor(all[i].x / size) + ':' + Math.floor(all[i].y / size);
      if (!seen[key]) {
        seen[key] = true;
        count += 1;
      }
    }
    return count;
  }

  function segmentLengthM(seg) {
    var len = 0;
    for (var i = 1; i < seg.length; i += 1) {
      len += haversineMeters(seg[i - 1], seg[i]);
    }
    return len;
  }

  /** 将离散步行片段按空间邻近度聚类（相距 ≤ 5 km 归为同城连片疆域） */
  function clusterSegments(segments, clusterGapM) {
    var limit = clusterGapM || 5000;
    var clusters = [];
    for (var i = 0; i < segments.length; i += 1) {
      var seg = segments[i];
      var mid = seg[Math.floor(seg.length / 2)];
      var target = null;
      for (var c = 0; c < clusters.length; c += 1) {
        var anchor = clusters[c].anchor;
        if (haversineMeters(anchor, mid) <= limit) {
          target = clusters[c];
          break;
        }
      }
      if (!target) {
        clusters.push({ anchor: mid, segments: [seg] });
      } else {
        target.segments.push(seg);
      }
    }
    return clusters;
  }

  /**
   * 核心入口：根据用户行走轨迹包围的范围构建领地
   * @param {Array<{lat:number, lon:number, alt?:number, altitude?:number, t?:number}>} trackPoints 行走轨迹
   * @param {Array<{lat:number, lon:number, name?:string, address?:string, category?:string, tags?:object}>} pois 已探索真实地点（可选，用于标注地标与特征）
   */
  function territoryFromTracks(trackPoints, pois) {
    var segments = segmentTrack(trackPoints);
    var allTrack = [];
    var walkedM = 0;
    var loopClosed = false;

    for (var i = 0; i < segments.length; i += 1) {
      var seg = segments[i];
      var segLen = segmentLengthM(seg);
      walkedM += segLen;
      for (var p = 0; p < seg.length; p += 1) allTrack.push(seg[p]);
      if (seg.length >= 3 && segLen >= 200) {
        var closeDist = haversineMeters(seg[0], seg[seg.length - 1]);
        var segFlat = projectMeters(seg);
        var segSpan = hullSpanAndRatio(convexHull(segFlat)).spanM;
        if (closeDist <= Math.max(120, segSpan * 0.28)) loopClosed = true;
      }
    }

    var elev = elevationStats(allTrack);
    var validPois = (pois || []).filter(isValidCoord);

    if (allTrack.length < 3) {
      return {
        hasTerritory: false,
        enclosed: false,
        pointCount: allTrack.length,
        trackPointCount: allTrack.length,
        exploredCells: 0,
        poiCount: validPois.length,
        hull: [],
        hullPointCount: 0,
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

    var clusters = clusterSegments(segments, 5000);
    var totalAreaM2 = 0;
    var totalCells = 0;
    var primary = null;

    for (var c = 0; c < clusters.length; c += 1) {
      var cPts = [];
      for (var s = 0; s < clusters[c].segments.length; s += 1) {
        cPts = cPts.concat(clusters[c].segments[s]);
      }
      var origin = cPts[0];
      var flatPts = projectMeters(cPts, origin);
      var hull = convexHull(flatPts);
      var areaM2 = polygonAreaM2(hull);
      var geom = hullSpanAndRatio(hull);

      var nearPois = [];
      for (var k = 0; k < validPois.length; k += 1) {
        var poi = validPois[k];
        var minD = Infinity;
        for (var q = 0; q < cPts.length; q += 1) {
          var d = haversineMeters(cPts[q], poi);
          if (d < minD) minD = d;
          if (minD <= 350) break;
        }
        if (minD <= 350) nearPois.push(poi);
      }
      var flatPois = projectMeters(nearPois, origin);
      var cells = exploredCellCount(flatPts, flatPois, 200);

      if (areaM2 >= 50) totalAreaM2 += areaM2;
      totalCells += cells;

      if (!primary || areaM2 > primary.areaM2 || (areaM2 === primary.areaM2 && cPts.length > primary.trackPts.length)) {
        primary = {
          origin: origin,
          trackPts: cPts,
          segments: clusters[c].segments,
          hull: hull,
          areaM2: areaM2,
          spanM: geom.spanM,
          shapeRatio: geom.shapeRatio,
          nearPois: nearPois,
          flatPois: flatPois
        };
      }
    }

    var enclosed = totalAreaM2 >= 50 && primary && primary.hull.length >= 3;
    var trackSegmentsFlat = primary
      ? primary.segments.map(function (segItem) {
          return projectMeters(segItem, primary.origin);
        })
      : [];

    var enclosedPois = [];
    for (var ep = 0; ep < validPois.length; ep += 1) {
      var vp = validPois[ep];
      for (var tp = 0; tp < allTrack.length; tp += 1) {
        if (haversineMeters(vp, allTrack[tp]) <= 400) {
          enclosedPois.push(vp);
          break;
        }
      }
    }

    return {
      hasTerritory: enclosed,
      enclosed: enclosed,
      pointCount: enclosed ? Math.max(allTrack.length >= 3 ? totalCells : 0, enclosedPois.length) : 0,
      trackPointCount: allTrack.length,
      exploredCells: totalCells,
      poiCount: enclosedPois.length,
      hull: enclosed ? primary.hull : [],
      hullPointCount: enclosed ? primary.hull.length : 0,
      trackSegmentsFlat: trackSegmentsFlat,
      poiPointsFlat: primary ? primary.flatPois : [],
      areaM2: enclosed ? totalAreaM2 : 0,
      areaKm2: enclosed ? totalAreaM2 / 1000000 : 0,
      spanM: primary ? primary.spanM : 0,
      shapeRatio: primary ? primary.shapeRatio : 1,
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

  /* ============================================================
     3. 领地特征识别与视觉纹章
     ============================================================ */

  function classifyTerritoryFeature(stats, pois) {
    var st = stats || {};
    var list = pois || [];
    var text = list.map(function (p) {
      return [p.name || '', p.category || '', p.address || '', p.note || ''].join(' ');
    }).join(' ');

    var highlandByElev = (st.elevationGainM >= 25) || (st.elevationSpanM >= 35) || (st.elevationMaxM >= 80);
    var highlandByName = /(山|峰|岭|坡|顶|麓|高地|台地|cliff|peak|mountain|hill|viewpoint)/i.test(text);
    var waterByName = /(湖|江|河|溪|湾|潭|浦|洲|码头|堤|海|桥|lake|river|water|canal|bay|bridge)/i.test(text);
    var groveByName = /(公园|植物园|森林|林|森|园|竹|花|绿地|湿|park|garden|forest|woods|botanic)/i.test(text);
    var heritageByName = /(寺|庙|巷|弄|坊|博物|美术|图书|书店|遗址|故居|纪念|古|祠|塔|museum|historic|temple|library|bookstore|art|gallery)/i.test(text);
    var corridorByGeom = (st.shapeRatio >= 2.8 && st.spanM >= 450);
    var corridorByName = /(街|路|市集|广场|大道|market|plaza|street|avenue)/i.test(text);

    if (highlandByElev || highlandByName) return TERRITORY_FEATURES.highland;
    if (waterByName) return TERRITORY_FEATURES.waterfront;
    if (groveByName) return TERRITORY_FEATURES.grove;
    if (heritageByName) return TERRITORY_FEATURES.heritage;
    if (corridorByGeom || corridorByName) return TERRITORY_FEATURES.corridor;
    return TERRITORY_FEATURES.plain;
  }

  /**
   * 爵位 + 地貌视觉徽章 SVG（极简测绘徽记，无多余装饰）
   */
  function emblemSVG(visualOrFeature, rankInfo, size) {
    var f = visualOrFeature && visualOrFeature.crest
      ? visualOrFeature
      : (TERRITORY_FEATURES[visualOrFeature] || TERRITORY_FEATURES.plain);
    var r = rankInfo || RANKS[0];
    var order = typeof r.order === 'number' ? r.order : 0;
    var s = size || 56;
    var stroke = f.color || r.color || '#3B4CE0';
    var bg = f.accentBg || '#EBEDF0';

    var glyph = '';
    if (f.crest === 'ridge') {
      glyph =
        '<path d="M10 38L20 22l7 10 8-14 11 20z" fill="none" stroke="' + stroke + '" stroke-width="2.1" stroke-linejoin="round"/>' +
        '<path d="M14 42h28" stroke="' + stroke + '" stroke-width="1.5" stroke-linecap="round" opacity="0.5"/>';
    } else if (f.crest === 'wave') {
      glyph =
        '<path d="M11 25c4-3.5 8-3.5 12 0s8 3.5 12 0 7-3.5 10 0" fill="none" stroke="' + stroke + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M11 33c4-3.5 8-3.5 12 0s8 3.5 12 0 7-3.5 10 0" fill="none" stroke="' + stroke + '" stroke-width="2.2" stroke-linecap="round" opacity="0.72"/>' +
        '<circle cx="28" cy="17" r="2.2" fill="' + stroke + '"/>';
    } else if (f.crest === 'leaf') {
      glyph =
        '<path d="M18 39c0-13 9-21 21-22-1 12-9 21-21 22z" fill="none" stroke="' + stroke + '" stroke-width="2.1" stroke-linejoin="round"/>' +
        '<path d="M18 39L32 24" stroke="' + stroke + '" stroke-width="1.7" stroke-linecap="round"/>';
    } else if (f.crest === 'arch') {
      glyph =
        '<path d="M13 24c6-3 24-3 30 0" fill="none" stroke="' + stroke + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M17 24v15M39 24v15M13 39h30" stroke="' + stroke + '" stroke-width="2" stroke-linecap="round"/>' +
        '<path d="M23 39v-7a5 5 0 0 1 10 0v7" fill="none" stroke="' + stroke + '" stroke-width="1.8"/>';
    } else if (f.crest === 'grid') {
      glyph =
        '<path d="M14 21h28M14 35h28M22 15v26M34 15v26" stroke="' + stroke + '" stroke-width="1.9" stroke-linecap="round"/>' +
        '<circle cx="28" cy="28" r="2.8" fill="' + stroke + '"/>';
    } else {
      glyph =
        '<circle cx="28" cy="28" r="12" fill="none" stroke="' + stroke + '" stroke-width="1.8" opacity="0.65"/>' +
        '<path d="M28 13v30M13 28h30" stroke="' + stroke + '" stroke-width="1.4" opacity="0.45"/>' +
        '<polygon points="28,18 32,28 28,38 24,28" fill="' + stroke + '"/>';
    }

    // 顶部星点代表爵位等阶（1..7 档）
    var pips = '';
    var pipCount = Math.min(5, Math.max(0, order));
    if (pipCount > 0) {
      var gap = 5.5;
      var startX = 28 - ((pipCount - 1) * gap) / 2;
      for (var i = 0; i < pipCount; i += 1) {
        pips += '<circle cx="' + (startX + i * gap).toFixed(1) + '" cy="9.5" r="1.6" fill="' + stroke + '"/>';
      }
    }

    var outerRing = order >= 4
      ? '<rect x="3" y="3" width="50" height="50" rx="13" fill="none" stroke="' + stroke + '" stroke-width="1.2" opacity="0.35"/>'
      : '';

    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 56 56" fill="none" aria-hidden="true">' +
      '<rect x="5" y="5" width="46" height="46" rx="11" fill="' + bg + '" stroke="' + stroke + '" stroke-width="1.6"/>' +
      outerRing +
      pips +
      glyph +
      '</svg>';
  }

  /* ============================================================
     4. 爵位判定 + 进度
     ============================================================ */

  function rankFor(areaKm2, pointCount) {
    var area = typeof areaKm2 === 'number' && isFinite(areaKm2) ? Math.max(0, areaKm2) : 0;
    var points = typeof pointCount === 'number' && isFinite(pointCount) ? Math.max(0, pointCount) : null;

    var areaRank = RANKS[0];
    for (var i = 0; i < RANKS.length; i += 1) {
      if (area >= RANKS[i].thresholdKm2) areaRank = RANKS[i];
    }

    var current = RANKS[0];
    if (points === null) {
      current = areaRank;
    } else {
      for (var k = areaRank.order; k >= 0; k -= 1) {
        if (points >= RANKS[k].minPoints) { current = RANKS[k]; break; }
      }
    }

    var blockedBy = (areaRank.order > current.order) ? areaRank : null;
    var next = null;
    if (blockedBy) {
      next = blockedBy;
    } else if (current.order + 1 < RANKS.length) {
      next = RANKS[current.order + 1];
    }

    var progress = 1;
    var toNextKm2 = 0;
    var pointsNeeded = 0;
    if (next) {
      if (blockedBy) {
        var span = Math.max(1, next.minPoints - current.minPoints);
        progress = Math.min(1, Math.max(0, (points - current.minPoints) / span));
        pointsNeeded = Math.max(0, next.minPoints - points);
        toNextKm2 = 0;
      } else {
        var spanKm = next.thresholdKm2 - current.thresholdKm2;
        progress = spanKm > 0 ? Math.min(1, Math.max(0, (area - current.thresholdKm2) / spanKm)) : 1;
        toNextKm2 = Math.max(0, next.thresholdKm2 - area);
        pointsNeeded = points !== null ? Math.max(0, next.minPoints - points) : 0;
      }
    }

    return {
      rank: current,
      next: next,
      progress: progress,
      toNextKm2: toNextKm2,
      areaKm2: area,
      pointCount: points,
      blockedBy: blockedBy,
      pointsNeeded: pointsNeeded,
      capped: !!blockedBy
    };
  }

  function formatArea(areaKm2) {
    var a = typeof areaKm2 === 'number' && isFinite(areaKm2) ? areaKm2 : 0;
    if (a <= 0) return '0 m²';
    if (a < 0.01) return Math.round(a * 1000000) + ' m²';
    if (a < 100) return a.toFixed(a < 1 ? 2 : 1) + ' km²';
    return Math.round(a) + ' km²';
  }

  function fiefTitle(rank, placeName) {
    if (!placeName) return rank.title;
    return placeName + '-' + rank.title;
  }

  var api = {
    RANKS: RANKS,
    TERRITORY_FEATURES: TERRITORY_FEATURES,
    territoryOf: territoryOf,
    territoryFromTracks: territoryFromTracks,
    segmentTrack: segmentTrack,
    elevationStats: elevationStats,
    exploredCellCount: exploredCellCount,
    classifyTerritoryFeature: classifyTerritoryFeature,
    emblemSVG: emblemSVG,
    convexHull: convexHull,
    polygonAreaM2: polygonAreaM2,
    projectMeters: projectMeters,
    haversineMeters: haversineMeters,
    rankFor: rankFor,
    formatArea: formatArea,
    fiefTitle: fiefTitle
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BW_TERRITORY = api;
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
