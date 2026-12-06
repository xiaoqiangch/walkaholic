/**
 * 步迷 Walkaholic · HarmonyOS ArkUI — 盲盒插画
 *
 * 官方风格：中性容器色 + 单色符号 + 极轻动效。
 * 不用牛皮纸暖色、不用渐变、不用重阴影，保持与系统界面一致。
 */

import { WAColor, WASize } from '../theme/Theme';

@Component
export struct WaBoxArt {
  @Prop artSize: number = 112;
  @Prop glow: boolean = false;
  @State private floating: boolean = false;

  aboutToAppear(): void {
    if (!this.glow) {
      return;
    }
    animateTo({
      duration: 2600,
      curve: Curve.EaseInOut,
      iterations: -1,
      playMode: PlayMode.Alternate
    }, () => {
      this.floating = true;
    });
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      // 底层：柔和圆形外环 + 测绘虚线环
      Circle()
        .width(this.artSize * 0.96)
        .height(this.artSize * 0.96)
        .fill(WAColor.amberSoft)
        .stroke('#333B4CE0')
        .strokeWidth(1)
        .strokeDashArray([4, 4])

      // 后层微微倾斜的卡片纸衬，营造「盒中藏卡」的手感
      Column()
        .width(this.artSize * 0.58)
        .height(this.artSize * 0.58)
        .backgroundColor(WAColor.amberSoftStrong)
        .borderRadius(WASize.cardRadiusSm)
        .border({ width: 1, color: '#333B4CE0', radius: WASize.cardRadiusSm })
        .rotate({ angle: -7 })
        .translate({ x: -3, y: this.floating ? 1 : -1 })

      // 盒体主体：纸白盒 + 中央丝带 + 盒盖压线 + 礼物符
      Stack({ alignContent: Alignment.Top }) {
        Column()
          .width(12)
          .height('100%')
          .backgroundColor(WAColor.amberSoft)

        Column()
          .width('100%')
          .height(1)
          .backgroundColor(WAColor.line)
          .margin({ top: this.artSize * 0.19 })

        Stack({ alignContent: Alignment.Center }) {
          SymbolGlyph($r('sys.symbol.gift'))
            .fontSize(this.artSize * 0.36)
            .fontColor([WAColor.amber])
            .renderingStrategy(SymbolRenderingStrategy.SINGLE)
        }
        .width('100%')
        .height('100%')

        // 右上角细小惊喜指示点
        Circle()
          .width(7)
          .height(7)
          .fill(WAColor.amber)
          .position({ x: this.artSize * 0.64 - 13, y: 7 })
      }
      .width(this.artSize * 0.64)
      .height(this.artSize * 0.64)
      .backgroundColor(WAColor.paper)
      .borderRadius(WASize.cardRadius)
      .border({ width: 1, color: WAColor.line, radius: WASize.cardRadius })
      .shadow({ radius: 14, color: WAColor.shadow, offsetX: 0, offsetY: 4 })
      .clip(true)
      .translate({ y: this.floating ? -3 : 2 })
    }
    .width(this.artSize * 1.04)
    .height(this.artSize * 1.04)
  }
}