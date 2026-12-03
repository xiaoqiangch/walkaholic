/**
 * 步迷 Walkaholic · HarmonyOS ArkUI 设计 token
 *
 * 严格对齐 HarmonyOS 官方设计规范（HarmonyOS NEXT 通用设计基础 · 视觉风格）：
 *   - 色彩：宇宙蓝（Brand）/ 雪域灰（背景）/ 三级文本透明度
 *   - 圆角：官方组件规格（卡片 16vp、面板 24vp、按钮全圆角胶囊）
 *   - 图标：统一走 SymbolGlyph 单色符号（见 components/WaSymbol.ets）
 *   - 字体：与系统一致的字号阶梯
 *   - 动效：官方标准曲线与时长
 *
 * 注意：本文件是 ArkTS（.ets），只放常量与纯函数；不要引入 UI 组件。
 */

import { curves } from '@kit.ArkUI';
import { Area, Rarity } from '../core/types';

// ============================================================
// 颜色 —— HarmonyOS 官方色彩体系
//
// 官方 token 对应关系（浅色模式）：
//   font_primary    90%  #E5000000  → 用 #182431（宇宙蓝调和的黑，官方正文色）
//   font_secondary  60%  #99000000  → #66182431
//   font_tertiary   40%  #66000000  → #40182431
//   font_fourth     20%  #33000000  → #33182431
//   comp_background         #FFFFFF（卡片 / 弹层）
//   sub_background          #F1F3F5（页面背景，雪域灰）
//   brand                   #0A59F7（宇宙蓝，HarmonyOS NEXT 品牌色）
//   warning / danger        #E84026 / #FA2A2D
//   confirm                 #64BB5C
//   interactive_pressed     品牌色 10% 叠加
// ============================================================

export class WAColor {
  // 文本与图标（v5「静测绘」三级文字）
  static readonly ink: string = '#14161A';
  static readonly ink2: string = '#5C626B';
  static readonly ink3: string = '#969CA5';
  static readonly ink4: string = '#C2C6CC';

  // 背景与容器（三档中性面材）
  static readonly cream: string = '#F2F3F5';   // 页面底色（纸面）
  static readonly paper: string = '#FFFFFF';   // 卡片 / 弹层
  static readonly paper2: string = '#EBEDF0';  // 凹槽 / 图标底 / 未选中 chip
  static readonly line: string = '#E4E6EA';    // 发丝描边 / 分割线
  static readonly lineSoft: string = '#EFF1F3';

  // 强调色（靛蓝，一屏最多三处）
  static readonly amber: string = '#3B4CE0';
  static readonly amberDeep: string = '#2F3DB8';
  static readonly amberSoft: string = '#EDEFFF';       // 选中底 / 强调 chip 底
  static readonly amberSoftStrong: string = '#E3E7FF';
  static readonly amberBorder: string = '#5C3B4CE0';
  static readonly tealSoft: string = '#1A0F8F7A';

  // 语义色
  static readonly ember: string = '#D64545';   // danger
  static readonly teal: string = '#0F8F7A';    // confirm
  static readonly plum: string = '#6C5CE0';    // epic
  static readonly gold: string = '#C08A2E';    // rare / 连续天数
  static readonly common: string = '#969CA5';

  // 深色舞台（揭晓页全屏）
  static readonly stage: string = '#0D0D0D';
  static readonly stageBar: string = '#1AFFFFFF';
  static readonly stageClose: string = '#14FFFFFF';
  static readonly stageCloseBorder: string = '#24FFFFFF';
  static readonly creamOnStage: string = '#E5FFFFFF';
  static readonly creamOnStageDim: string = '#66FFFFFF';

  // 兼容旧引用：牛皮纸系列统一收敛为中性容器色
  static readonly kraftTop: string = '#F2F3F5';
  static readonly kraftMid: string = '#FFFFFF';
  static readonly kraftBottom: string = '#EBEDF0';
  static readonly kraftLid: string = '#FFFFFF';
  static readonly kraftBody: string = '#FFFFFF';
  static readonly kraftLine: string = '#E4E6EA';
  static readonly kraftAmberLight: string = '#333B4CE0';

  // 阴影：官方风格极轻，用低透明度中性色
  static readonly shadow: string = '#0F14161A';
  static readonly shadowSoft: string = '#0814161A';
  static readonly shadowLift: string = '#1A14161A';
  static readonly scrim: string = '#66000000';

  // 半透明容器（浮层）
  static readonly paperTranslucent: string = '#FFFFFFFF';
  static readonly paperHalf: string = '#FFFFFFFF';
  static readonly creamTranslucent: string = '#F1F3F5';
  static readonly inkSoft: string = '#1A14161A';

  // 图标默认色（单色符号统一取这个）
  static readonly icon: string = '#14161A';
  static readonly iconOnBrand: string = '#FFFFFF';
}

// ============================================================
// 尺寸 —— 官方组件规格
// ============================================================

export class WASize {
  static readonly pagePadding: number = 16;    // 页面边距 16vp
  static readonly cardRadius: number = 20;     // 卡片圆角
  static readonly panelRadius: number = 28;    // 弹层 / 半模态圆角
  static readonly cardRadiusSm: number = 14;   // 控件 / 输入 / 列表行内块
  static readonly cardRadiusXs: number = 12;   // 图标底 / 缩略图
  static readonly chipRadius: number = 999;    // 胶囊
  static readonly primaryHeight: number = 48;  // 主按钮高度
  static readonly borderWidth: number = 1;     // 发丝描边

  // 控件高度
  static readonly buttonHeight: number = 40;
  static readonly buttonHeightLg: number = 48;
  static readonly iconSize: number = 24;       // 官方图标标准尺寸 24vp
  static readonly iconSizeSm: number = 20;
  static readonly touchTarget: number = 40;    // 最小点击区

  // 折叠屏断点
  static readonly wideBreakpoint: number = 600;
  static readonly shortHeightBreakpoint: number = 720;
  static readonly contentMaxWidth: number = 620;
}

// ============================================================
// 字号 —— 与 HarmonyOS 系统字号阶梯一致
// ============================================================

export class WAFont {
  static readonly pageTitle: number = 30;   // 页面主标题（「今天，想去哪儿？」）
  static readonly display: number = 36;
  static readonly digits: number = 40;
  static readonly hero: number = 24;
  static readonly title: number = 20;
  static readonly titleMd: number = 18;
  static readonly titleSm: number = 16;
  static readonly body: number = 16;      // 官方正文 16vp
  static readonly bodySm: number = 14;    // 官方次要正文 14vp
  static readonly caption: number = 12;
  static readonly captionSm: number = 12;
  static readonly micro: number = 10;
  static readonly microSm: number = 10;
}

// ============================================================
// 动效 —— 官方标准曲线（fastOutSlowIn / friction）
// ============================================================

export const WA_EASE = curves.cubicBezierCurve(0.2, 0, 0.2, 1);
export const WA_DUR_QUICK: number = 150;
export const WA_DUR_REGULAR: number = 250;
export const WA_DUR_SLOW: number = 350;
export const WA_DUR_OPEN_BOX: number = 600;

// ============================================================
// 稀有度 / 区域
// ============================================================

export function rarityLabel(rarity: Rarity): string {
  switch (rarity) {
    case Rarity.Common:
      return '常见';
    case Rarity.Rare:
      return '稀有';
    case Rarity.Epic:
      return '史诗';
    case Rarity.Hidden:
      return '隐藏';
    default:
      return '常见';
  }
}

export function rarityColor(rarity: Rarity): string {
  switch (rarity) {
    case Rarity.Common:
      return WAColor.common;
    case Rarity.Rare:
      return '#C08A2E';
    case Rarity.Epic:
      return '#6C5CE0';
    case Rarity.Hidden:
      return '#D64545';
    default:
      return WAColor.common;
  }
}

export function raritySoft(rarity: Rarity): string {
  switch (rarity) {
    case Rarity.Common:
      return '#0D969CA5';
    case Rarity.Rare:
      return '#1AC08A2E';
    case Rarity.Epic:
      return '#1A6C5CE0';
    case Rarity.Hidden:
      return '#1AD64545';
    default:
      return '#0D969CA5';
  }
}

export function rarityBorder(rarity: Rarity): string {
  switch (rarity) {
    case Rarity.Common:
      return '#33E4E6EA';
    case Rarity.Rare:
      return '#33C08A2E';
    case Rarity.Epic:
      return '#336C5CE0';
    case Rarity.Hidden:
      return '#33D64545';
    default:
      return '#33E4E6EA';
  }
}

/** 设置页 / 筛选 chip 用的「河边」 */
export function areaLabel(area: Area): string {
  switch (area) {
    case Area.Near:
      return '附近';
    case Area.River:
      return '河边';
    case Area.OldTown:
      return '老城区';
    default:
      return '附近';
  }
}

/** 揭晓页小字用的「河岸」 */
export function areaWord(area: Area): string {
  switch (area) {
    case Area.Near:
      return '附近';
    case Area.River:
      return '河岸';
    case Area.OldTown:
      return '老城区';
    default:
      return '附近';
  }
}

/** 旅程方向副文案（web D.WALK_COPY） */
export function walkCopy(area: Area): string {
  switch (area) {
    case Area.River:
      return '沿河往北走，别急';
    case Area.OldTown:
      return '往巷子深处走，别急';
    case Area.Near:
      return '跟着最近的灯走，别急';
    default:
      return '顺着灯走，别急';
  }
}

// ============================================================
// 等级
// ============================================================

export const LEVEL_NAMES: string[] = [
  '出门新手',
  '街角观察员',
  '城市漫游者',
  '惊喜收藏家',
  '迷雾探险家',
  '黄昏猎人',
  '夜路诗人',
  '步迷大师',
  '城市传说',
  '盲盒之神'
];

export class LevelInfo {
  level: number = 1;
  name: string = LEVEL_NAMES[0];
  into: number = 0;
  progress: number = 0;
}

export function levelInfo(xp: number): LevelInfo {
  const info = new LevelInfo();
  const safeXP: number = Math.max(0, xp);
  const level: number = Math.floor(safeXP / 800) + 1;
  info.level = level;
  const nameIndex: number = Math.min(level - 1, LEVEL_NAMES.length - 1);
  info.name = LEVEL_NAMES[nameIndex];
  info.into = safeXP - (level - 1) * 800;
  info.progress = Math.min(1, info.into / 800);
  return info;
}