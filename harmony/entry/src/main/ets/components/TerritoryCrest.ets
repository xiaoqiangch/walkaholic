/**
 * 步迷 Walkaholic · HarmonyOS ArkUI — 领地地貌纹章（6 种测绘徽记）
 *
 * 与 Web territory.js `emblemSVG` 严格对齐：
 *   - ridge   高地：等高脊线
 *   - wave    水岸：双弧水纹
 *   - leaf    林麓：疏林叶脉
 *   - arch    古坊：飞檐罗盘
 *   - grid    长街：经纬长街
 *   - compass 原野：测绘四象
 */

import { WAColor } from '../theme/Theme';

@Component
export struct TerritoryCrest {
  @Prop crest: string = 'compass';
  @Prop strokeColor: string = WAColor.amber;
  @Prop accentBg: string = WAColor.paper2;
  @Prop rankOrder: number = 0;
  @Prop boxSize: number = 52;

  private ready: boolean = false;
  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private ctx: CanvasRenderingContext2D = new CanvasRenderingContext2D(this.settings);

  aboutToAppear(): void {
    this.draw();
  }

  private draw(): void {
    if (!this.ready) return;
    const ctx: CanvasRenderingContext2D = this.ctx;
    const s: number = this.boxSize;
    const scale: number = s / 56;
    const stroke: string = this.strokeColor.length > 0 ? this.strokeColor : WAColor.amber;
    const bg: string = this.accentBg.length > 0 ? this.accentBg : WAColor.paper2;

    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.scale(scale, scale);

    // 外环（伯爵及以上 order >= 4）
    if (this.rankOrder >= 4) {
      ctx.beginPath();
      this.roundRect(ctx, 3, 3, 50, 50, 13);
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

    // 主牌框
    ctx.beginPath();
    this.roundRect(ctx, 5, 5, 46, 46, 11);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 顶部星点代表爵位等阶
    const pipCount: number = Math.min(5, Math.max(0, this.rankOrder));
    if (pipCount > 0) {
      const gap: number = 5.5;
      const startX: number = 28 - ((pipCount - 1) * gap) / 2;
      ctx.fillStyle = stroke;
      for (let i = 0; i < pipCount; i += 1) {
        ctx.beginPath();
        ctx.arc(startX + i * gap, 9.5, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6 种地形徽记
    ctx.strokeStyle = stroke;
    ctx.fillStyle = stroke;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (this.crest === 'ridge') {
      ctx.beginPath();
      ctx.moveTo(10, 38);
      ctx.lineTo(20, 22);
      ctx.lineTo(27, 32);
      ctx.lineTo(35, 18);
      ctx.lineTo(46, 38);
      ctx.closePath();
      ctx.lineWidth = 2.1;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(14, 42);
      ctx.lineTo(42, 42);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    } else if (this.crest === 'wave') {
      this.drawWave(ctx, 25, 2.2, 1.0);
      this.drawWave(ctx, 33, 2.2, 0.72);
      ctx.beginPath();
      ctx.arc(28, 17, 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (this.crest === 'leaf') {
      ctx.beginPath();
      ctx.moveTo(18, 39);
      ctx.quadraticCurveTo(18, 22, 39, 17);
      ctx.quadraticCurveTo(37, 35, 18, 39);
      ctx.lineWidth = 2.1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(18, 39);
      ctx.lineTo(32, 24);
      ctx.lineWidth = 1.7;
      ctx.stroke();
    } else if (this.crest === 'arch') {
      ctx.beginPath();
      ctx.moveTo(13, 24);
      ctx.quadraticCurveTo(28, 20, 43, 24);
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(17, 24);
      ctx.lineTo(17, 39);
      ctx.moveTo(39, 24);
      ctx.lineTo(39, 39);
      ctx.moveTo(13, 39);
      ctx.lineTo(43, 39);
      ctx.lineWidth = 2.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(28, 32, 5, Math.PI, 0, false);
      ctx.lineTo(33, 39);
      ctx.moveTo(23, 32);
      ctx.lineTo(23, 39);
      ctx.lineWidth = 1.8;
      ctx.stroke();
    } else if (this.crest === 'grid') {
      ctx.beginPath();
      ctx.moveTo(14, 21);
      ctx.lineTo(42, 21);
      ctx.moveTo(14, 35);
      ctx.lineTo(42, 35);
      ctx.moveTo(22, 15);
      ctx.lineTo(22, 41);
      ctx.moveTo(34, 15);
      ctx.lineTo(34, 41);
      ctx.lineWidth = 1.9;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(28, 28, 2.8, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.arc(28, 28, 12, 0, Math.PI * 2);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(28, 13);
      ctx.lineTo(28, 43);
      ctx.moveTo(13, 28);
      ctx.lineTo(43, 28);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.moveTo(28, 18);
      ctx.lineTo(32, 28);
      ctx.lineTo(28, 38);
      ctx.lineTo(24, 28);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  private drawWave(ctx: CanvasRenderingContext2D, baseY: number, lineWidth: number, alpha: number): void {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(11, baseY);
    ctx.quadraticCurveTo(17, baseY - 4, 23, baseY);
    ctx.quadraticCurveTo(29, baseY + 4, 35, baseY);
    ctx.quadraticCurveTo(40, baseY - 4, 45, baseY);
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  build() {
    Canvas(this.ctx)
      .width(this.boxSize)
      .height(this.boxSize)
      .onReady(() => {
        this.ready = true;
        this.draw();
      })
  }
}
