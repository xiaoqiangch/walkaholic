/**
 * 方向罗盘（首页主交互）
 *
 * 为什么要有它
 * ------------
 * 原来首页只有一个「开一个盲盒」按钮 —— 用户没有表达意图的机会。
 * 但真实散步场景里，人往往**已经决定往哪走**（去地铁站、回家、顺路买东西）。
 * 所以改成罗盘：点「东」就向东边探索，方向和用户的真实去向一致，
 * 盲盒不再打断行程，而是**顺着行程长出来**。
 *
 * 交互
 * ----
 * - 上下左右四个方向键 → 朝该方向探索（引擎侧 direction 扇区过滤）
 * - 正中间「在此埋下」→ 在当前位置埋一个盲盒（原 bury 流程）
 * - 有进行中的旅程时，罗盘整体变成「继续」入口，避免误触开新盒
 *
 * 设计
 * ----
 * - 同心圆轨道（外圈虚线 + 内圈浅底），营造「罗盘」而非「按钮组」
 * - 四向按钮用方位字（北/东/南/西）+ 箭头，字号比正文小，靠位置表意
 * - 中心按钮用品牌色实心，视觉权重最高
 */
import { WASize, WAFont, WAColor, WA_DUR_QUICK, WA_EASE } from '../theme/Theme';

/** 四个方向：方位角沿用地理惯例（0=北，顺时针） */
export interface DialDirection {
  bearing: number;
  label: string;
}

const DIRECTIONS: DialDirection[] = [
  { bearing: 0, label: '北' },
  { bearing: 90, label: '东' },
  { bearing: 180, label: '南' },
  { bearing: 270, label: '西' }
];

const DIAL_TICKS: number[] = [
  0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165,
  180, 195, 210, 225, 240, 255, 270, 285, 300, 315, 330, 345
];

@Component
export struct DirectionDial {
  /** 罗盘直径；首页按可用宽度给 */
  @Prop dialSize: number = 236;
  /**
   * 手机朝向（度，0=正北，顺时针）。>=0 时整个罗盘跟着手机转，
   * 让「北」始终指向真实北方。负值 = 罗盘不可用（静止朝北）。
   */
  @Prop heading: number = -1;
  /** 罗盘不可用时的提示 */
  @Prop headingUnavailable: boolean = false;
  /** 有进行中的旅程时，中心变成「继续」 */
  @Prop hasActiveSession: boolean = false;
  /** 中心按钮副标题（旅程剩余米数等） */
  @Prop sessionCaption: string = '';

  onExploreDirection: (bearing: number) => void = () => {
  };
  onBuryHere: () => void = () => {
  };
  onResume: () => void = () => {
  };

  @State private pressedBearing: number = -1;
  @State private centerPressed: boolean = false;

  private dirButtonSize(): number {
    return Math.max(46, Math.round(this.dialSize * 0.215));
  }

  private centerSize(): number {
    return Math.max(74, Math.round(this.dialSize * 0.335));
  }

  /** 按钮文字的反向旋转角：父级转了 -heading，这里补回 +heading */
  private counterAngle(): number {
    const h: number = this.heading;
    if (h < 0) return 0;
    return h;
  }

  /** 旋转层角度：-heading（让北指向真实北） */
  private rotorAngle(): number {
    const h: number = this.heading;
    if (h < 0) return 0;
    return 0 - h;
  }

  /** 方向按钮的轨道半径 */
  private orbitRadius(): number {
    return (this.dialSize - this.dirButtonSize()) / 2 - 2;
  }

  /**
   * 单个方位按钮。
   *
   * ⚠️ 这里**不能**画箭头。
   * 罗盘的旋转层用 -heading 把「北」摆到真实北方的位置上，
   * 按钮内容再用 +heading 反旋保持文字正着 —— 箭头也在反旋的内容里，
   * 于是它永远指向屏幕上方，与按钮自己所在的方位自相矛盾：
   * 手机朝东南时「北」按钮在左下角，箭头却还朝上，用户会以为北在上。
   *
   * 方位字 + 它在圆周上的位置就是罗盘的全部语义：
   * 「北」在左下角 → 北就在左下角。不再额外画正北三角 ——
   * 那等于同一件事标两遍，用户反而要猜「到底哪个才算数」。
   */
  @Builder
  directionButton(dir: DialDirection) {
    Column({ space: 0 }) {
      Text(dir.label)
        .fontSize(WAFont.titleSm)
        .fontWeight(FontWeight.Bold)
        .fontColor(dir.bearing === 0 ? WAColor.amber : WAColor.ink)
    }
    .width(this.dirButtonSize())
    .height(this.dirButtonSize())
    .justifyContent(FlexAlign.Center)
    .borderRadius(this.dirButtonSize() / 2)
    .backgroundColor(this.pressedBearing === dir.bearing ? WAColor.amberSoft : WAColor.paper)
    .border({
      width: dir.bearing === 0 || this.pressedBearing === dir.bearing ? 1.5 : 1,
      color: dir.bearing === 0 || this.pressedBearing === dir.bearing
        ? WAColor.amberBorder
        : WAColor.line
    })
    .shadow({ radius: 10, color: WAColor.shadowSoft, offsetX: 0, offsetY: 3 })
    // 反向旋转抵消父级旋转：按钮「位置」跟着罗盘转到真实方位，但文字始终正着
    .rotate({ angle: this.counterAngle() })
    .scale({ x: this.pressedBearing === dir.bearing ? 0.91 : 1, y: this.pressedBearing === dir.bearing ? 0.91 : 1 })
    .animation({ duration: WA_DUR_QUICK, curve: WA_EASE })
    .onClick(() => {
      this.onExploreDirection(dir.bearing);
    })
    .onTouch((event: TouchEvent) => {
      if (event.type === TouchType.Down) this.pressedBearing = dir.bearing;
      if (event.type === TouchType.Up || event.type === TouchType.Cancel) this.pressedBearing = -1;
    })
    .accessibilityText('向' + this.fullLabel(dir.bearing) + '探索')
  }

  private fullLabel(bearing: number): string {
    if (bearing === 0) return '北';
    if (bearing === 90) return '东';
    if (bearing === 180) return '南';
    return '西';
  }

  @Builder
  centerButton() {
    Column({ space: 2 }) {
      Text(this.hasActiveSession ? '继续' : '在此埋下')
        .fontSize(this.hasActiveSession ? WAFont.titleSm : WAFont.bodySm)
        .fontWeight(FontWeight.Medium)
        .fontColor(WAColor.paper)
      if (this.hasActiveSession && this.sessionCaption.length > 0) {
        Text(this.sessionCaption)
          .fontSize(WAFont.microSm)
          .fontColor(WAColor.paper)
          .opacity(0.82)
      } else if (!this.hasActiveSession) {
        Text('埋一个盲盒')
          .fontSize(WAFont.microSm)
          .fontColor(WAColor.paper)
          .opacity(0.82)
      }
    }
    .width(this.centerSize())
    .height(this.centerSize())
    .justifyContent(FlexAlign.Center)
    .borderRadius(this.centerSize() / 2)
    .backgroundColor(this.hasActiveSession ? WAColor.teal : WAColor.amberDeep)
    // 内圈高光：让中心按钮看起来是「凸起的实体」，而不是一块色块
    .border({ width: 3, color: this.hasActiveSession ? '#33FFFFFF' : '#26FFFFFF' })
    .shadow({ radius: 14, color: WAColor.shadowLift, offsetX: 0, offsetY: 4 })
    .scale({ x: this.centerPressed ? 0.94 : 1, y: this.centerPressed ? 0.94 : 1 })
    .animation({ duration: WA_DUR_QUICK, curve: WA_EASE })
    .onClick(() => {
      if (this.hasActiveSession) {
        this.onResume();
      } else {
        this.onBuryHere();
      }
    })
    .onTouch((event: TouchEvent) => {
      if (event.type === TouchType.Down) this.centerPressed = true;
      if (event.type === TouchType.Up || event.type === TouchType.Cancel) this.centerPressed = false;
    })
    .accessibilityText(this.hasActiveSession ? '继续上次的旅程' : '在当前位置埋一个盲盒')
  }

  /** 罗盘刻度：24 格精密分度（四正靛蓝 9vp / 四隅 6vp / 细分 4vp） */
  @Builder
  tick(angleDeg: number, isCardinal: boolean) {
    Column()
      .width(isCardinal ? 2 : 1.5)
      .height(isCardinal ? 9 : (angleDeg % 45 === 0 ? 6 : 4))
      .borderRadius(1)
      .backgroundColor(isCardinal ? WAColor.amber : (angleDeg % 45 === 0 ? WAColor.ink3 : WAColor.line))
      .position({
        x: this.dialSize / 2 - (isCardinal ? 1 : 0.75) + Math.sin((angleDeg * Math.PI) / 180) *
          (this.dialSize / 2 - (isCardinal ? 5 : 3.5)),
        y: this.dialSize / 2 - (isCardinal ? 9 : (angleDeg % 45 === 0 ? 6 : 4)) / 2 -
          Math.cos((angleDeg * Math.PI) / 180) * (this.dialSize / 2 - (isCardinal ? 5 : 3.5))
      })
      .rotate({ angle: angleDeg })
  }

  /** 罗盘主体：环 + 刻度 + 四向按钮（这一层跟着手机朝向旋转） */
  @Builder
  rotatingDial() {
    Stack({ alignContent: Alignment.Center }) {
      // ⓪ 罗盘精密刻度（24 格分度）
      ForEach(DIAL_TICKS, (deg: number) => {
        this.tick(deg, deg % 90 === 0)
      }, (deg: number) => 'tick' + String(deg))

      // ① 外圈细虚线轨道
      Circle()
        .width(this.dialSize)
        .height(this.dialSize)
        .fill(Color.Transparent)
        .stroke(WAColor.line)
        .strokeWidth(1)
        .strokeDashArray([3, 5])

      // ② 中圈定位实线环
      Circle()
        .width(this.dialSize * 0.81)
        .height(this.dialSize * 0.81)
        .fill(Color.Transparent)
        .stroke(WAColor.lineSoft)
        .strokeWidth(1)

      // ③ 内圈浅灰测绘凹槽（让中间按钮浮起来）
      Circle()
        .width(this.dialSize * 0.58)
        .height(this.dialSize * 0.58)
        .fill(WAColor.paper2)
        .stroke(WAColor.line)
        .strokeWidth(1)

      // ③ 四个方向键（@Builder 不能直接挂 .position，包一层 Stack 再定位）
      ForEach(DIRECTIONS, (dir: DialDirection) => {
        Stack({ alignContent: Alignment.Center }) {
          this.directionButton(dir)
        }
        .width(this.dirButtonSize())
        .height(this.dirButtonSize())
        .position({
          x: this.dialSize / 2 - this.dirButtonSize() / 2 + Math.sin((dir.bearing * Math.PI) / 180) *
            this.orbitRadius(),
          y: this.dialSize / 2 - this.dirButtonSize() / 2 - Math.cos((dir.bearing * Math.PI) / 180) *
            this.orbitRadius()
        })
      }, (dir: DialDirection) => String(dir.bearing))
    }
    .width(this.dialSize)
    .height(this.dialSize)
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      // 旋转层：环 + 刻度 + 四向按钮，一起跟着手机转。
      // 不另画「正北标记」—— 方位字本身就在真实方位上，再加一个三角
      // 等于同一件事标两遍，反而让人找哪个才算数。
      Stack({ alignContent: Alignment.Center }) {
        this.rotatingDial()
      }
      .width(this.dialSize)
      .height(this.dialSize)
      .rotate({ angle: this.rotorAngle() })

      // 中心按钮不跟着转（「在当前位置埋下」与朝向无关）
      this.centerButton()
    }
    .width(this.dialSize)
    .height(this.dialSize)
  }
}
