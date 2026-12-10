/* 步谜 · 领地封号与特征视觉形象（纯函数，三端共用契约）
 *
 * 规则：
 * 1) 封号格式统一为「{特征或地标}-{爵位}」，如「高地-伯爵」「玄武湖-公爵」「水岸-子爵」。
 * 2) 特征前缀优先从真实行走轨迹几何/海拔与沿途地标特征推演：
 *    - 若轨迹具备明显海拔起伏（≥25m 爬升或高地山岭特征），或轨迹无著名地标时，
 *      直接以地貌特征冠名（「高地」「水岸」「林麓」「古坊」「长街」「原野」）。
 *    - 若轨迹包围区内有著名自然/人文地标（如「玄武湖」「紫金山」「秦淮河」），
 *      保留其完整地标称谓，如「玄武湖-公爵」。
 *    - 王/公级跨城无单一著名地标时，可使用治所城市古称/大区古称（「金陵-王」「江东-公爵」）。
 * 3) 绝不编造虚构地名：泛词（人民公园、3号楼）与过泛都市通名自动过滤。
 */
(function (root) {
  'use strict';

  var T_MOD = (typeof module !== 'undefined' && module.exports)
    ? require('./territory.js')
    : (root && root.BW_TERRITORY ? root.BW_TERRITORY : {});

  var CITY_ALIASES = {
    '南京': ['金陵', '建康', '应天'],
    '北京': ['燕京', '北平', '幽州'],
    '上海': ['申城', '华亭'],
    '杭州': ['临安', '钱塘'],
    '西安': ['长安', '京兆'],
    '洛阳': ['洛邑', '东都'],
    '开封': ['汴梁', '东京'],
    '苏州': ['姑苏', '吴门'],
    '成都': ['锦官', '蓉城'],
    '广州': ['番禺', '羊城'],
    '武汉': ['江城', '江夏'],
    '扬州': ['广陵', '江都'],
    '绍兴': ['会稽', '越州'],
    '福州': ['三山', '榕城'],
    '济南': ['历下', '齐州'],
    '青岛': ['胶澳', '琴岛'],
    '厦门': ['鹭岛', '思明'],
    '长沙': ['潭州', '星城'],
    '南昌': ['洪州', '豫章'],
    '合肥': ['庐州', '庐阳'],
    '太原': ['并州', '晋阳'],
    '郑州': ['圃田', '荥阳'],
    '沈阳': ['盛京', '奉天'],
    '重庆': ['渝州', '巴县'],
    '保定': ['上谷', '保阳'],
    '徐州': ['彭城', '涿鹿'],
    '镇江': ['京口', '润州'],
    '常州': ['毗陵', '晋陵'],
    '无锡': ['梁溪', '金匮'],
    '宁波': ['明州', '鄞县'],
    '温州': ['永嘉', '瓯越'],
    '桂林': ['始安', '静江'],
    '昆明': ['拓东', '鄯阐'],
    '贵阳': ['筑城', '贵筑'],
    '兰州': ['金城', '皋兰'],
    '银川': ['兴庆', '灵州'],
    '西宁': ['湟中', '青唐'],
    '乌鲁木齐': ['迪化', '轮台'],
    '拉萨': ['逻些', '惹萨'],
    '石家庄': ['真定', '常山'],
    '天津': ['直沽', '津门']
  };

  var CITY_PROVINCE = {
    '南京': '江苏', '苏州': '江苏', '无锡': '江苏', '常州': '江苏', '镇江': '江苏',
    '扬州': '江苏', '徐州': '江苏', '南通': '江苏', '盐城': '江苏', '泰州': '江苏',
    '杭州': '浙江', '宁波': '浙江', '温州': '浙江', '绍兴': '浙江', '嘉兴': '浙江',
    '金华': '浙江', '台州': '浙江', '湖州': '浙江',
    '上海': '上海', '北京': '北京', '天津': '天津', '重庆': '重庆',
    '广州': '广东', '深圳': '广东', '珠海': '广东', '佛山': '广东', '东莞': '广东',
    '西安': '陕西', '太原': '山西', '石家庄': '河北', '济南': '山东', '青岛': '山东',
    '郑州': '河南', '洛阳': '河南', '开封': '河南', '武汉': '湖北', '长沙': '湖南',
    '成都': '四川', '昆明': '云南', '贵阳': '贵州', '南宁': '广西', '桂林': '广西',
    '福州': '福建', '厦门': '福建', '泉州': '福建', '南昌': '江西', '合肥': '安徽',
    '沈阳': '辽宁', '大连': '辽宁', '长春': '吉林', '哈尔滨': '黑龙江',
    '兰州': '甘肃', '西宁': '青海', '银川': '宁夏', '乌鲁木齐': '新疆', '拉萨': '西藏',
    '呼和浩特': '内蒙古', '海口': '海南'
  };

  var REGION_NAMES = {
    '山东': '胶东', '江苏': '江东', '浙江': '会稽', '广东': '岭南',
    '广西': '岭南', '福建': '闽海', '湖南': '湘中', '湖北': '荆楚',
    '四川': '巴蜀', '陕西': '关中', '山西': '河东', '河北': '燕赵',
    '河南': '中原', '安徽': '江淮', '江西': '豫章', '云南': '南中',
    '贵州': '黔中', '甘肃': '陇右', '辽宁': '辽东', '吉林': '松漠',
    '黑龙江': '黑水', '内蒙古': '漠南', '新疆': '西域', '宁夏': '朔方',
    '青海': '河湟', '西藏': '吐蕃', '海南': '琼崖'
  };

  var ADMIN_PREFIXES = [
    '内蒙古自治区', '广西壮族自治区', '宁夏回族自治区', '新疆维吾尔自治区', '西藏自治区',
    '北京市', '上海市', '天津市', '重庆市',
    '南京', '北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '西安', '苏州',
    '天津', '重庆', '长沙', '郑州', '青岛', '济南', '沈阳', '大连', '厦门', '福州',
    '合肥', '南昌', '太原', '兰州', '昆明', '贵阳', '南宁', '海口', '银川', '西宁',
    '乌鲁木齐', '拉萨', '呼和浩特', '石家庄', '哈尔滨', '长春', '无锡', '常州', '镇江',
    '扬州', '徐州', '温州', '绍兴', '嘉兴', '金华', '台州', '珠海', '佛山', '东莞',
    '鼓楼区', '玄武区', '秦淮区', '建邺区', '栖霞区', '雨花台区', '江宁区', '浦口区',
    '六合区', '溧水区', '高淳区', '静安区', '黄浦区', '徐汇区', '长宁区', '普陀区',
    '虹口区', '杨浦区', '闵行区', '宝山区', '嘉定区', '浦东新区', '金山区', '松江区',
    '青浦区', '奉贤区', '崇明区', '东城区', '西城区', '朝阳区', '丰台区', '石景山区',
    '海淀区', '门头沟区', '房山区', '通州区', '顺义区', '昌平区', '大兴区', '怀柔区',
    '鼓楼', '玄武', '秦淮', '建邺', '栖霞', '雨花台', '江宁', '浦口', '静安', '黄浦',
    '徐汇', '长宁', '普陀', '虹口', '杨浦', '闵行', '宝山', '嘉定', '浦东', '金山',
    '松江', '青浦', '奉贤', '崇明', '东城', '西城', '朝阳', '丰台', '石景山', '海淀',
    '门头沟', '房山', '通州', '顺义', '昌平', '大兴', '怀柔'
  ];

  var GENERIC_SUFFIXES = [
    '国家级自然保护区', '省级文物保护单位', '全国重点文物保护单位', '历史文化街区',
    '生活文化中心', '商业综合体', '文化艺术中心', '体育文化公园',
    '步行街', '商业街', '小吃街', '美食街',
    '博物院', '博物馆', '纪念馆', '美术馆', '图书馆', '展览馆', '文化馆', '艺术馆',
    '研究院', '大剧院', '剧院', '音乐厅', '电影院', '体育馆', '体育场',
    '大厦', '大楼', '广场', '公园', '花园', '游园', '植物园', '动物园',
    '故居', '旧址', '会址', '遗址', '遗迹', '纪念地',
    '大学', '学院', '学校', '中学', '小学', '校区',
    '寺', '庙', '宫', '观', '庵', '祠', '堂', '教堂',
    '塔', '楼', '阁', '亭', '台', '桥', '闸', '码头', '渡口',
    '街', '路', '道', '巷', '里', '弄', '坊', '胡同', '大道',
    '园', '馆', '站', '城', '区', '镇', '村', '山', '湖', '河', '江',
    '中心', '总店', '分店', '旗舰店', '专卖店',
    '旧址纪念馆', '纪念堂', '旅游景区', '风景区', '旅游区', '公馆区', '公馆',
    '书店', '书吧', '咖啡馆', '咖啡店', '茶馆', '茶舍', '酒吧', '酒馆',
    '餐厅', '饭店', '饭馆', '客栈', '旅社', '民宿', '食堂', '面馆',
    '陵', '寝', '墓', '坛', '关', '门', '渡', '苑', '圃',
    '榭', '轩', '斋', '居', '庐', '舍', '屋', '宅', '府', '第', '墅',
    '溪', '涧', '泉', '井', '潭', '池', '塘', '湾', '浦', '洲', '屿', '崖', '峪', '岗', '岭', '峰'
  ];

  var GENERIC_STEMS = [
    '人民', '博物', '文化', '艺术', '商业', '中心', '体育', '休闲', '生活', '购物',
    '国际', '世纪', '现代', '中央', '城市', '市民', '群众', '工人', '劳动', '青年',
    '少年', '儿童', '妇幼', '老年', '第一', '第二', '第三', '大', '小', '新', '老',
    '东', '西', '南', '北', '中', '上', '下', '前', '后', '左', '右',
    '小区', '社区', '街道', '路口', '车站', '医院', '学校', '超市', '商场', '酒店',
    '高地', '水岸', '林麓', '古坊', '长街', '原野'
  ];

  var LANDMARK_TAIL_RE = /(湖|山|峰|岭|江|河|溪|湾|洲|潭|泉|岛|园|林|寺|庙|陵|塔|坊|巷|门|台|桥|阁)$/;

  function longestPrefixMatch(text, list) {
    var best = null;
    for (var i = 0; i < list.length; i += 1) {
      var token = list[i];
      if (text.length > token.length && text.indexOf(token) === 0) {
        if (!best || token.length > best.length) best = token;
      }
    }
    return best;
  }

  function longestSuffixMatch(text, list) {
    var best = null;
    for (var i = 0; i < list.length; i += 1) {
      var token = list[i];
      if (text.length > token.length && text.slice(-token.length) === token) {
        if (!best || token.length > best.length) best = token;
      }
    }
    return best;
  }

  var LANDMARK_WRAPPER_SUFFIXES = [
    '风景名胜区', '旅游风景区', '森林公园', '湿地公园', '生态公园', '文化公园', '历史文化街区',
    '风景区', '旅游区', '旅游景区', '景区', '公园'
  ];

  function cleanLandmarkBase(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';
    var name = rawName.trim();
    if (!name) return '';
    name = name.replace(/[（(【\[].*?[）)】\]]/g, '').trim();
    name = name.split(/[·•]/)[0].trim();
    name = name.split(/[-—–]/)[0].trim();

    var wrap = longestSuffixMatch(name, LANDMARK_WRAPPER_SUFFIXES);
    if (wrap && name.length - wrap.length >= 2) {
      var unwrapped = name.slice(0, name.length - wrap.length);
      if (LANDMARK_TAIL_RE.test(unwrapped)) {
        name = unwrapped;
      }
    }

    var prefix = longestPrefixMatch(name, ADMIN_PREFIXES);
    if (prefix && name.length - prefix.length >= 2) {
      var stripped = name.slice(prefix.length);
      var explicitAdmin = /[省市区县]$/.test(prefix) || isCityName(prefix);
      if (explicitAdmin && (stripped.length >= 3 || !LANDMARK_TAIL_RE.test(name))) {
        name = stripped;
      }
    }
    return name;
  }

  /** 保留天然/人文完整地标名（如「玄武湖」「紫金山」「幕府山」「夫子庙」） */
  function preserveLandmarkName(rawName) {
    var base = cleanLandmarkBase(rawName);
    if (!base || /^[0-9A-Za-z]/.test(base)) return '';
    if (base.length >= 2 && base.length <= 4 && LANDMARK_TAIL_RE.test(base)) {
      var stem = base.slice(0, base.length - 1);
      if (GENERIC_STEMS.indexOf(base) < 0 && GENERIC_STEMS.indexOf(stem) < 0 && !isCityName(base)) {
        return base;
      }
    }
    return '';
  }

  function properNameOf(rawName) {
    if (!rawName || typeof rawName !== 'string') return '';
    var name = rawName.trim();
    if (!name) return '';
    name = name.replace(/[（(【\[].*?[）)】\]]/g, '').trim();
    name = name.split(/[·•]/)[0].trim();

    var suffix = longestSuffixMatch(name, GENERIC_SUFFIXES);
    if (suffix) {
      var trimmed = name.slice(0, name.length - suffix.length);
      if (trimmed.length >= 2) name = trimmed;
    }

    var prefix = longestPrefixMatch(name, ADMIN_PREFIXES);
    if (prefix && name.length - prefix.length >= 2) {
      name = name.slice(prefix.length);
    }

    name = name.split(/[-—–]/)[0].trim();
    if (/^[0-9A-Za-z]/.test(name)) return '';
    if (name.length < 2) return '';
    if (name.length > 4) name = name.slice(0, 2);
    if (GENERIC_STEMS.indexOf(name) >= 0) return '';
    return name;
  }

  function isCityName(name) {
    return Object.prototype.hasOwnProperty.call(CITY_ALIASES, name);
  }

  function cityOf(text) {
    if (!text) return '';
    for (var city in CITY_ALIASES) {
      if (!Object.prototype.hasOwnProperty.call(CITY_ALIASES, city)) continue;
      if (String(text).indexOf(city) >= 0) return city;
    }
    return '';
  }

  function ancientNameOf(cityName) {
    var list = CITY_ALIASES[cityName];
    return list && list.length ? list[0] : '';
  }

  function regionNameOf(pointsText) {
    var text = String(pointsText || '');
    for (var region in REGION_NAMES) {
      if (!Object.prototype.hasOwnProperty.call(REGION_NAMES, region)) continue;
      if (text.indexOf(region) >= 0) return REGION_NAMES[region];
    }
    for (var city in CITY_PROVINCE) {
      if (!Object.prototype.hasOwnProperty.call(CITY_PROVINCE, city)) continue;
      if (text.indexOf(city) >= 0) {
        var province = CITY_PROVINCE[city];
        if (Object.prototype.hasOwnProperty.call(REGION_NAMES, province)) return REGION_NAMES[province];
      }
    }
    return '';
  }

  var RANK_SUFFIX = {
    commoner: '',
    shi: '士',
    nan: '男',
    zi: '子',
    bo: '伯',
    hou: '侯',
    gong: '公',
    wang: '王'
  };

  /**
   * 领地封号与视觉形象计算：
   * @returns {{
   *   title: string,
   *   fief: string,
   *   rankTitle: string,
   *   featureKey: string,
   *   featureLabel: string,
   *   crest: string,
   *   motif: string,
   *   visual: object,
   *   basis: string,
   *   cities: string[]
   * }}
   */
  function fiefNameOf(points, rankInfo, stats) {
    var list = (points || []).filter(function (p) {
      return p && typeof p.lat === 'number' && typeof p.lon === 'number';
    });
    var st = stats || {};
    var rankTitle = (rankInfo && rankInfo.title) || '白身';
    var rankKey = (rankInfo && rankInfo.key) || 'commoner';
    var featuresMap = T_MOD.TERRITORY_FEATURES || {
      plain: { key: 'plain', label: '原野', crest: 'compass', motif: '测绘四象', color: '#3B4CE0', accentBg: '#EBEDF0' }
    };
    var feature = typeof T_MOD.classifyTerritoryFeature === 'function'
      ? T_MOD.classifyTerritoryFeature(st, list)
      : featuresMap.plain;

    var visual = {
      featureKey: feature.key,
      featureLabel: feature.label,
      crest: feature.crest,
      motif: feature.motif,
      color: feature.color,
      accentBg: feature.accentBg,
      rankOrder: (rankInfo && typeof rankInfo.order === 'number') ? rankInfo.order : 0,
      rankSeal: (rankInfo && rankInfo.seal) || '民'
    };

    if (rankKey === 'commoner' || !RANK_SUFFIX[rankKey] || st.hasTerritory === false) {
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

    var texts = list.map(function (p) {
      return [p.name || '', p.address || ''].join(' ');
    });
    var cityTally = {};
    var cities = [];
    texts.forEach(function (t) {
      var c = cityOf(t);
      if (!c) return;
      cityTally[c] = (cityTally[c] || 0) + 1;
      if (cities.indexOf(c) < 0) cities.push(c);
    });
    var seat = '';
    var seatCount = -1;
    cities.forEach(function (c) {
      if (cityTally[c] > seatCount) { seat = c; seatCount = cityTally[c]; }
    });

    // 收集沿途完整地标候选（玄武湖 / 紫金山 / 秦淮河）及精简专名
    var landmarkCounts = {};
    var landmarks = [];
    list.forEach(function (p) {
      var full = preserveLandmarkName(p.name);
      var proper = full || properNameOf(p.name);
      if (!proper || isCityName(proper)) return;
      landmarkCounts[proper] = (landmarkCounts[proper] || 0) + 1;
      landmarks.push({ label: proper, isFullLandmark: !!full, source: p.name });
    });
    landmarks.sort(function (a, b) {
      if (landmarkCounts[b.label] !== landmarkCounts[a.label]) {
        return landmarkCounts[b.label] - landmarkCounts[a.label];
      }
      if (a.isFullLandmark !== b.isFullLandmark) return a.isFullLandmark ? -1 : 1;
      return b.label.length - a.label.length;
    });
    var topLandmark = landmarks.length ? landmarks[0] : null;

    var chosenPrefix = '';
    var basis = '';

    // 高地海拔特征显著且无明确名山前缀，或无特定地标时，优先以地形特征命名（「高地-伯爵」）
    var strongElevation = (st.elevationGainM >= 25) || (st.elevationSpanM >= 35) || (st.elevationMaxM >= 80);
    if (strongElevation && (!topLandmark || !/(山|峰|岭)$/.test(topLandmark.label))) {
      chosenPrefix = feature.label;
      basis = '轨迹爬升 ' + (st.elevationGainM || st.elevationSpanM || 0) + 'm · ' + feature.label + '特征';
    } else if (topLandmark && topLandmark.isFullLandmark) {
      chosenPrefix = topLandmark.label;
      basis = '轨迹合围地标「' + topLandmark.source + '」 · ' + feature.label + '特征';
    } else if (rankKey === 'wang' || (rankKey === 'gong' && !topLandmark)) {
      if (cities.length > 1) {
        var seatProvince = CITY_PROVINCE[seat] || '';
        var region = seatProvince && Object.prototype.hasOwnProperty.call(REGION_NAMES, seatProvince)
          ? REGION_NAMES[seatProvince]
          : '';
        if (region) {
          chosenPrefix = region;
          basis = '跨 ' + cities.length + ' 城治所「' + seat + '」 · 大区「' + region + '」';
        }
      }
      if (!chosenPrefix && cities.length >= 1) {
        var ancient = ancientNameOf(cities[0]);
        chosenPrefix = ancient || cities[0];
        basis = ancient ? (cities[0] + '古称「' + ancient + '」') : ('位于「' + cities[0] + '」');
      }
    } else if (topLandmark) {
      chosenPrefix = topLandmark.label;
      basis = '取自合围地点「' + topLandmark.source + '」 · ' + feature.label + '特征';
    }

    if (!chosenPrefix) {
      chosenPrefix = feature.label;
      basis = st.loopClosed
        ? ('闭合步行环线 · ' + feature.label + '地貌')
        : ('步行轨迹合围 · ' + feature.label + '地貌');
    }

    return {
      title: chosenPrefix + '-' + rankTitle,
      fief: chosenPrefix,
      rankTitle: rankTitle,
      featureKey: feature.key,
      featureLabel: feature.label,
      crest: feature.crest,
      motif: feature.motif,
      visual: visual,
      basis: basis,
      cities: cities
    };
  }

  var api = {
    CITY_ALIASES: CITY_ALIASES,
    REGION_NAMES: REGION_NAMES,
    RANK_SUFFIX: RANK_SUFFIX,
    properNameOf: properNameOf,
    preserveLandmarkName: preserveLandmarkName,
    cityOf: cityOf,
    ancientNameOf: ancientNameOf,
    regionNameOf: regionNameOf,
    fiefNameOf: fiefNameOf
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BW_FIEF = api;
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
