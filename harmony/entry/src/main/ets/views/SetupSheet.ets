/**
 * 步迷 Walkaholic · HarmonyOS ArkUI — 抽盒设置 Sheet（design-system §5.2 + parity.md）
 *
 * 视觉基准：prototype/web/app.js sheetHTML + screenshots/showcase.png（SETUP 屏）
 *
 * 流程（严格按 docs/parity.md §1 §2）：
 *   选时长/心情/区域 →「摇一个盲盒」
 *     → 申请定位 + 取一次坐标（拒绝/超时 → **定位受阻面板**，绝不用虚构地点）
 *     → 地图 Key 下发 + 策展 pois.json
 *     → 三档放宽真实搜索（高德/百度/OSM/维基）
 *     → 成功：startQuestWithPlace（真实来源 + 真实坐标）
 *     → 失败：**明确失败面板**（扩大范围 / 换个位置 / 显式选演示）
 *
 * 产品红线：**绝不虚构兜底**，app 内也不提供任何「演示/虚构地点」入口。
 * 保密：本页不读取 currentPlace，也不展示任何地点名。
 */

import { common } from '@kit.AbilityKit';
import { getStore } from '../core/store';
import { AppSnapshot, DataSourceStatus, KeyValueStore } from '../core/contract';
import { Area, ExploreScope, GeoPoint, Mood, Place, WalkDuration } from '../core/types';
import { currentMoment, momentBoxTitle, momentEmoji, momentLine } from '../core/moment';
import { SourceReport } from '../core/http';
import { HttpClient } from '../core/http';
import {
  QuestFlowDeps,
  QuestStartResult,
  defaultAdminBase,
  prepareQuest,
  toDataSourceStatus
} from '../core/flow';
import {
  WaMicroLabel,
  WaPill,
  WaPrimaryButton
} from '../components/Common';
import { waToast } from '../components/Async';
import { emptySnapshot, readSnapshot } from '../components/StoreBridge';
import {
  LocationAccess,
  LocationFix,
  getLocationFix,
  requestLocationAccess
} from '../components/Location';
import {
  WaLocationBlockedPanel,
  WaManualLocationSheet,
  WaSearchFailedPanel
} from '../components/SearchPanels';
import { geocodeAddress } from '../core/geocode';
import {
  WAColor,
  WAFont,
  WASize,
  WA_DUR_REGULAR,
  WA_EASE
} from '../theme/Theme';

class DurationOption {
  value: WalkDuration;
  main: string;
  sub: string;

  constructor(value: WalkDuration, main: string, sub: string) {
    this.value = value;
    this.main = main;
    this.sub = sub;
  }
}

const DURATIONS: DurationOption[] = [
  new DurationOption(WalkDuration.M15, '15 分钟', '一小圈'),
  new DurationOption(WalkDuration.M30, '30 分钟', '刚好'),
  new DurationOption(WalkDuration.M60, '60 分钟', '走远点')
];

class MoodOption {
  mood: Mood;
  title: string;
  emoji: string;
  subtitle: string;

  constructor(mood: Mood, title: string, emoji: string, subtitle: string) {
    this.mood = mood;
    this.title = title;
    this.emoji = emoji;
    this.subtitle = subtitle;
  }
}

const MOODS: MoodOption[] = [
  new MoodOption(Mood.Drift, '放空', 'leaf_fill', '不想讲话，只想走走'),
  new MoodOption(Mood.Discover, '发现', 'magnifyingglass', '我想看点没见过的'),
  new MoodOption(Mood.Lively, '热闹', 'headphones_fill', '去哪儿都行，人多一点')
];

class AreaOption {
  area: Area;
  label: string;

  constructor(area: Area, label: string) {
    this.area = area;
    this.label = label;
  }
}

const AREAS: AreaOption[] = [
  new AreaOption(Area.Near, '附近'),
  new AreaOption(Area.River, '河边'),
  new AreaOption(Area.OldTown, '老城区')
];

class ScopeOption {
  scope: ExploreScope;
  title: string;
  subtitle: string;
  symbol: string;

  constructor(scope: ExploreScope, title: string, subtitle: string, symbol: string) {
    this.scope = scope;
    this.title = title;
    this.subtitle = subtitle;
    this.symbol = symbol;
  }
}

/** 怎么去（与 iOS BoxSetupSheet.scopeSection 逐字一致） */
const SCOPES: ScopeOption[] = [
  new ScopeOption(ExploreScope.Walk, '走路去', '3 公里内，抬脚就走', 'figure_walk'),
  new ScopeOption(ExploreScope.Roam, '远程漫游', '10–20 公里 · 先开车到附近停车，再走过去', 'map')
];

@Component
export struct SetupSheet {
  @Prop winWidth: number = 400;
  @Prop winHeight: number = 800;

  /** 由 Index 注入：平台依赖（http / preferences / rawfile） */
  http: HttpClient | undefined = undefined;
  kv: KeyValueStore | undefined = undefined;
  readBundledKeys: () => string | undefined = () => undefined;
  adminBase: string = defaultAdminBase();

  /** 方向偏好（度）；主界面罗盘点了「东」就传 90。undefined = 全向（原行为） */
  @Prop exploreBearing: number = -1;
  /** 方向文案（东/南/西/北），用于顶部提示 */
  @Prop directionLabel: string = '';

  onClose: () => void = () => {
  };
  onStarted: () => void = () => {
  };
  onChanged: () => void = () => {
  };

  @State private snapshot: AppSnapshot = emptySnapshot();
  @State private sheetOffset: number = 60;
  @State private shakeAngle: number = 0;
  @State private isShaking: boolean = false;
  @State private busy: boolean = false;
  @State private statusText: string = '';

  /** 定位受阻（denied / timeout / no-fix）；空串 = 正常 */
  @State private locationBlockedReason: string = '';
  /** 真实搜索失败；空串 = 没有失败 */
  @State private searchFailedReason: string = '';
  /** 失败面板要展示的源回报 */
  @State private searchReports: SourceReport[] = [];
  /** 上次搜索命中的档位（0/1/2） */
  @State private searchTier: number = 0;
  /** 手动位置弹层 */
  @State private manualOpen: boolean = false;
  /** 当前用于搜索的位置（定位失败后可被手动输入替换） */
  @State private manualOrigin: GeoPoint | undefined = undefined;

  aboutToAppear(): void {
    this.load();
    animateTo({ duration: WA_DUR_REGULAR, curve: WA_EASE }, () => {
      this.sheetOffset = 0;
    });
  }

  private load(): void {
    this.snapshot = readSnapshot(this.snapshot);
  }

  private isShort(): boolean {
    return this.winHeight < WASize.shortHeightBreakpoint;
  }

  private isDurationSelected(duration: WalkDuration): boolean {
    return this.snapshot.selectedDuration === duration;
  }

  private isMoodSelected(mood: Mood): boolean {
    return this.snapshot.selectedMood === mood;
  }

  private isAreaSelected(area: Area): boolean {
    if (area === Area.Near) {
      return this.snapshot.selectedArea === undefined;
    }
    return this.snapshot.selectedArea === area;
  }

  private selectedScope(): ExploreScope {
    return this.snapshot.selectedScope;
  }

  private isScopeSelected(scope: ExploreScope): boolean {
    return this.snapshot.selectedScope === scope;
  }

  private selectScope(scope: ExploreScope): void {
    if (this.busy || this.snapshot.selectedScope === scope) return;
    getStore().setScope(scope);
    this.searchFailedReason = '';
    this.load();
    this.onChanged();
  }

  // ============================================================
  // 交互
  // ============================================================

  private selectDuration(duration: WalkDuration): void {
    if (this.busy || this.snapshot.selectedDuration === duration) {
      return;
    }
    getStore().setDuration(duration);
    this.load();
    this.onChanged();
  }

  private selectMood(mood: Mood): void {
    if (this.busy || this.snapshot.selectedMood === mood) {
      return;
    }
    getStore().setMood(mood);
    this.load();
    this.onChanged();
  }

  private selectArea(area: Area): void {
    if (this.busy) {
      return;
    }
    if (area === Area.Near) {
      getStore().setArea();
    } else {
      getStore().setArea(area);
    }
    this.load();
    this.onChanged();
  }

  /** 已经收录过的地点 id（抽盒避开，与 iOS excluding 一致） */
  /**
   * 抽盒要排除的地点：已收录的卡片 + 抽到过但没走完的。
   *
   * 早先只取 `profile.cards`，而卡片必须「走到 + 拍照」才产生，
   * 于是「抽到 → 觉得太远 → 重抽」完全不记录，同一个地方会反复被抽中。
   * 现在统一走 store.excludedPlaceIDs()（内部已合并两处来源）。
   */
  private collectedPlaceIDs(): string[] {
    return getStore().excludedPlaceIDs();
  }

  /** 组装平台依赖（http / kv 由 Index 注入） */
  private deps(): QuestFlowDeps | undefined {
    if (this.http === undefined || this.kv === undefined) return undefined;
    const deps: QuestFlowDeps = {
      http: this.http,
      kv: this.kv,
      readBundledKeys: this.readBundledKeys,
      adminBase: this.adminBase,
      now: (): number => Date.now()
    };
    return deps;
  }

  /**
   * 摇一个盲盒（真实模式主流程）。
   *
   * 关键：任何一步失败都**停在面板上**，绝不静默变成虚构地点。
   */
  private async shakeAndStart(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    this.searchFailedReason = '';
    this.locationBlockedReason = '';
    this.statusText = '正在取你的位置…';

    // ---------- 1. 定位 ----------
    //
    // 性能：**先用最近的定位，再考虑重新取一次**。
    // 以前每次抽盒都强制 getCurrentLocationOnce(6000)，在室内/模拟器上经常要等 2–4 秒。
    // 而两分钟内的定位对「抽一个 300–1600 米外的点」完全没有影响。
    let origin: GeoPoint | undefined = this.manualOrigin;
    if (origin === undefined) {
      const store0 = getStore();
      const fresh: GeoPoint | undefined = store0.freshOrigin(120 * 1000);
      if (fresh !== undefined) {
        origin = fresh;
      }
    }
    if (origin === undefined) {
      const context: common.UIAbilityContext = getContext(this) as common.UIAbilityContext;
      const access: LocationAccess = await requestLocationAccess(context);
      if (!access.approximate && !access.precise) {
        this.busy = false;
        this.statusText = '';
        this.locationBlockedReason = 'denied';
        return;
      }
      // 只有「大致位置」也能抽盒（误差偏大但仍是真实坐标），继续往下走。
      // 以前这里把「大致位置」判成拒绝 → 用户永远抽不了。
      try {
        // 三级取点：快速定位 → 精度优先 → 系统缓存。
        // 原来只有一次 6 秒的 FIRST_FIX，室内/高楼间经常直接超时，
        // 用户看到「定位超时」但其实再等一档、或用缓存点就够抽盒用了。
        const fix: LocationFix = await getLocationFix(6000);
        origin = fix.point;
      } catch (err) {
        origin = undefined;
        this.locationBlockedReason = 'timeout';
      }
    }
    if (origin === undefined) {
      this.busy = false;
      this.statusText = '';
      if (this.locationBlockedReason.length === 0) {
        this.locationBlockedReason = 'timeout';
      }
      return;
    }

    const store = getStore();
    store.setLastKnownOrigin(origin);
    store.setDemoMode(false);

    // ---------- 2. 摇盒动画（600ms，与设计稿一致） ----------
    this.statusText = this.snapshot.selectedScope === ExploreScope.Roam
      ? '正在 10–20 公里内找值得开过去的地方…'
      : '正在看附近有什么…';
    this.isShaking = true;
    animateTo({
      duration: 100,
      curve: Curve.EaseInOut,
      iterations: 6,
      playMode: PlayMode.Alternate
    }, () => {
      this.shakeAngle = 6;
    });

    // ---------- 3. 真实搜索（Key 下发 + 策展优先 + 三档放宽 + 自动扩范围） ----------
    // 搜索可能花几秒（要打多个源），用一个定时器把「正在看附近」升级成
    // 「正在扩大范围」，让用户知道进度在推进，而不是卡住了。
    const stageTimer: number = setTimeout(() => {
      this.statusText = '附近没找到更好的，正在往外扩大范围…';
    }, 1400);
    const deps: QuestFlowDeps | undefined = this.deps();
    let result: QuestStartResult | undefined = undefined;
    if (deps !== undefined) {
      try {
        result = await prepareQuest(deps, {
          origin: origin,
          mood: this.snapshot.selectedMood,
          duration: this.snapshot.selectedDuration,
          area: this.snapshot.selectedArea,
          startTier: this.searchTier >= 2 ? 2 : 0,
          scope: this.snapshot.selectedScope,
          excludedPlaceIDs: this.collectedPlaceIDs(),
          moment: currentMoment(),
          direction: this.exploreBearing >= 0 ? this.exploreBearing : undefined
        }, Math.random());
      } catch (err) {
        result = undefined;
      }
    }
    clearTimeout(stageTimer);

    this.isShaking = false;
    this.shakeAngle = 0;
    this.busy = false;
    this.statusText = '';

    // 依赖缺失（Index 没注入）也不该静默继续
    if (deps === undefined || result === undefined) {
      this.searchFailedReason = 'network';
      this.searchReports = [];
      return;
    }

    // 数据源状态始终记录下来（设置页 / 失败面板都能看到）
    const status: DataSourceStatus = toDataSourceStatus(
      result.keySource, result.keys, result.reports, Date.now(), result.curatedCount
    );
    store.setDataSourceStatus(status);
    this.searchReports = result.reports;
    this.searchTier = result.tier;

    // ---------- 4. 失败：明确面板，绝不虚构 ----------
    if (result.place === undefined) {
      this.searchFailedReason = result.failReason.length > 0 ? result.failReason : 'no-real-place';
      this.onChanged();
      return;
    }

    // ---------- 5. 成功：用真实地点开始旅程 ----------
    const place: Place = result.place;
    const started = store.startQuestWithPlace(place, origin, this.snapshot.selectedScope);
    if (started === undefined) {
      // store 的闸门拦下了不合规地点（理论上不会发生，兜底也不编造）
      this.searchFailedReason = 'not-real';
      this.onChanged();
      return;
    }
    if (place.source === 'curated') {
      waToast('这是编辑精选的地点');
    } else if (result.poolSize > 0) {
      waToast('附近找到 ' + String(result.poolSize) + ' 个真实地点');
    }
    this.load();
    this.onChanged();
    this.onStarted();
  }

  /** 扩大范围再找：从最宽档重来一次 */
  private searchWider(): void {
    this.searchTier = 2;
    this.searchFailedReason = '';
    this.shakeAndStart();
  }

  /** 手动位置：弹层输入地址/坐标 → 用它重新搜索 */
  private async submitManualLocation(query: string): Promise<void> {
    const deps: QuestFlowDeps | undefined = this.deps();
    if (deps === undefined) {
      this.manualOpen = false;
      return;
    }
    const hit = await geocodeAddress(deps.http, query);
    this.manualOpen = false;
    if (hit === undefined) {
      waToast('没查到这个地方，再试试');
      return;
    }
    this.manualOrigin = hit.location;
    this.locationBlockedReason = '';
    this.searchFailedReason = '';
    getStore().setLastKnownOrigin(hit.location);
    waToast('位置已设为：' + hit.label);
    // 位置有了，直接重新摇一次
    this.shakeAndStart();
  }

  // ============================================================
  // 区块
  // ============================================================

  @Builder
  momentSection() {
    Row({ space: 12 }) {
      Stack({ alignContent: Alignment.Center }) {
        // 时段图标用内容 emoji 表达（系统符号库不保证有 sunrise/sunset）
        Text(momentEmoji(currentMoment()))
          .fontSize(WAFont.titleSm)
          .textAlign(TextAlign.Center)
      }
      .width(28)

      Column({ space: 3 }) {
        Text(momentBoxTitle(currentMoment()))
          .fontSize(WAFont.bodySm)
          .fontWeight(FontWeight.Medium)
          .fontColor(WAColor.ink)
          .width('100%')
        Text(momentLine(currentMoment()))
          .fontSize(WAFont.caption)
          .fontColor(WAColor.ink2)
          .lineHeight(19)
          .width('100%')
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .alignItems(VerticalAlign.Top)
    .padding(14)
    .backgroundColor(WAColor.paper)
    .borderRadius(WASize.cardRadius)
    .border({ width: 1, color: WAColor.line, radius: WASize.cardRadius })
  }

  @Builder
  scopeSection() {
    Column({ space: 8 }) {
      WaMicroLabel({ text: '怎么去' })

      Column({ space: 0 }) {
        ForEach(SCOPES, (item: ScopeOption, index: number) => {
          Column({ space: 0 }) {
            Row({ space: 12 }) {
              Stack({ alignContent: Alignment.Center }) {
                SymbolGlyph($r('sys.symbol.' + item.symbol))
                  .fontSize(WASize.iconSizeSm)
                  .fontColor([this.isScopeSelected(item.scope) ? WAColor.amber : WAColor.ink2])
                  .renderingStrategy(SymbolRenderingStrategy.SINGLE)
              }
              .width(28)

              Column({ space: 2 }) {
                Text(item.title)
                  .fontSize(WAFont.bodySm)
                  .fontColor(WAColor.ink)
                  .width('100%')
                Text(item.subtitle)
                  .fontSize(WAFont.captionSm)
                  .fontColor(WAColor.ink2)
                  .lineHeight(18)
                  .width('100%')
              }
              .layoutWeight(1)
              .alignItems(HorizontalAlign.Start)

              if (this.isScopeSelected(item.scope)) {
                SymbolGlyph($r('sys.symbol.checkmark'))
                  .fontSize(WAFont.bodySm)
                  .fontColor([WAColor.amber])
                  .renderingStrategy(SymbolRenderingStrategy.SINGLE)
              }
            }
            .width('100%')
            .padding({ left: 14, right: 14, top: 11, bottom: 11 })
            .onClick(() => {
              this.selectScope(item.scope);
            })

            if (index < SCOPES.length - 1) {
              Divider()
                .strokeWidth(1)
                .color(WAColor.line)
                .margin({ left: 44 })
            }
          }
        }, (item: ScopeOption) => String(item.scope))
      }
      .width('100%')
      .backgroundColor(WAColor.paper)
      .borderRadius(WASize.cardRadius)
      .border({ width: 1, color: WAColor.line, radius: WASize.cardRadius })

      if (this.selectedScope() === ExploreScope.Roam) {
        Column({ space: 6 }) {
          Text('超过 10 公里的兴趣点也能刷到：选中后会先带你开车到目的地 1 公里左右停车，剩下的路再步行探索。')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ink2)
            .lineHeight(17)
            .width('100%')
          Text('开车段不给线索、不画路线；进入停车圈（或点「已停车」）后才开始解锁线索。')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ink2)
            .lineHeight(17)
            .width('100%')
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
      }
    }
    .alignItems(HorizontalAlign.Start)
    .width('100%')
  }

  @Builder
  durationSection() {
    Column({ space: 8 }) {
      WaMicroLabel({ text: '时长' })

      Row({ space: 4 }) {
        ForEach(DURATIONS, (item: DurationOption) => {
          Button() {
            Column({ space: 1 }) {
              Text(item.main)
                .fontSize(WAFont.caption)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.isDurationSelected(item.value) ? WAColor.ink : WAColor.ink2)
                .maxLines(1)
              Text(item.sub)
                .fontSize(WAFont.microSm)
                .fontColor(this.isDurationSelected(item.value) ? WAColor.amberDeep : WAColor.ink3)
                .maxLines(1)
            }
            .width('100%')
          }
          .type(ButtonType.Normal)
          .height(46)
          .layoutWeight(1)
          .backgroundColor(this.isDurationSelected(item.value) ? WAColor.paper : Color.Transparent)
          .borderRadius(11)
          .border({
            width: 1,
            color: this.isDurationSelected(item.value) ? WAColor.line : Color.Transparent,
            radius: 11
          })
          .onClick(() => {
            this.selectDuration(item.value);
          })
        }, (item: DurationOption) => String(item.value))
      }
      .width('100%')
      .padding(4)
      .backgroundColor(WAColor.paper2)
      .borderRadius(WASize.cardRadiusSm)
      .border({ width: 1, color: WAColor.line, radius: WASize.cardRadiusSm })
    }
    .alignItems(HorizontalAlign.Start)
    .width('100%')
  }

  @Builder
  moodSection() {
    Column({ space: 8 }) {
      WaMicroLabel({ text: '心情' })

      Column({ space: 7 }) {
        ForEach(MOODS, (item: MoodOption) => {
          Row({ space: 12 }) {
            Stack({ alignContent: Alignment.Center }) {
              SymbolGlyph($r('sys.symbol.' + item.emoji))
                .fontSize(WASize.iconSizeSm)
                .fontColor([this.isMoodSelected(item.mood) ? WAColor.amber : WAColor.ink2])
                .renderingStrategy(SymbolRenderingStrategy.SINGLE)
            }
            .width(34)
            .height(34)
            .backgroundColor(this.isMoodSelected(item.mood) ? WAColor.amberSoft : WAColor.paper2)
            .borderRadius(17)

            Column({ space: 1 }) {
              Text(item.title)
                .fontSize(WAFont.caption)
                .fontWeight(FontWeight.Medium)
                .fontColor(WAColor.ink)
              Text(item.subtitle)
                .fontSize(WAFont.micro)
                .fontColor(WAColor.ink3)
            }
            .alignItems(HorizontalAlign.Start)

            Blank()
          }
          .width('100%')
          .padding({ left: 13, right: 13, top: 9, bottom: 9 })
          .backgroundColor(this.isMoodSelected(item.mood) ? WAColor.amberSoft : WAColor.paper)
          .borderRadius(WASize.cardRadiusSm)
          .border({
            width: 1,
            color: this.isMoodSelected(item.mood) ? WAColor.amberBorder : WAColor.line,
            radius: WASize.cardRadiusSm
          })
          .onClick(() => {
            this.selectMood(item.mood);
          })
        }, (item: MoodOption) => String(item.mood))
      }
      .width('100%')
    }
    .alignItems(HorizontalAlign.Start)
    .width('100%')
  }

  @Builder
  areaSection() {
    Column({ space: 8 }) {
      WaMicroLabel({ text: '区域' })

      Row({ space: 8 }) {
        ForEach(AREAS, (item: AreaOption) => {
          WaPill({
            text: item.label,
            selected: this.isAreaSelected(item.area),
            onTap: () => {
              this.selectArea(item.area);
            }
          })
        }, (item: AreaOption) => item.label)

        Blank()
      }
      .width('100%')
    }
    .alignItems(HorizontalAlign.Start)
    .width('100%')
  }

  @Builder
  actionSection() {
    Column({ space: 8 }) {
      // ---------- 失败 / 受阻面板（优先展示，绝不静默降级） ----------
      if (this.locationBlockedReason.length > 0) {
        WaLocationBlockedPanel({
          reason: this.locationBlockedReason,
          onRetryLocation: () => {
            this.locationBlockedReason = '';
            this.shakeAndStart();
          },
          onManualLocation: () => {
            this.manualOpen = true;
          }
        })
      }

      if (this.searchFailedReason.length > 0) {
        WaSearchFailedPanel({
          reason: this.searchFailedReason,
          reports: this.searchReports,
          tier: this.searchTier,
          onSearchWider: () => {
            this.searchWider();
          },
          onManualLocation: () => {
            this.manualOpen = true;
          }
        })
      }

      if (this.manualOpen) {
        WaManualLocationSheet({
          onCancel: () => {
            this.manualOpen = false;
          },
          onSubmit: (query: string) => {
            this.submitManualLocation(query);
          }
        })
      }

      // ---------- 本次配置预览 ----------
      Text(this.previewSummary())
        .fontSize(WAFont.microSm)
        .fontColor(WAColor.ink2)
        .width('100%')
        .textAlign(TextAlign.Center)
        .padding({ left: 10, right: 10, top: 6, bottom: 6 })
        .backgroundColor(WAColor.paper2)
        .borderRadius(WASize.chipRadius)

      // ---------- 主按钮 ----------
      Row() {
        WaPrimaryButton({
          title: this.busy ? '正在找真实地点…' : '摇一个盲盒',
          isActive: !this.busy,
          onTap: () => {
            this.shakeAndStart();
          }
        })
      }
      .width('100%')
      .rotate({ angle: this.isShaking ? this.shakeAngle : 0 })

      Button() {
        Text(this.busy ? '正在准备…' : '今天不想出门')
          .fontSize(WAFont.bodySm)
          .fontColor(WAColor.ink2)
      }
      .type(ButtonType.Normal)
      .height(42)
      .width('100%')
      .backgroundColor(Color.Transparent)
      .enabled(!this.busy)
      .onClick(() => {
        this.onClose();
      })

      if (this.busy && this.statusText.length > 0) {
        Text(this.statusText)
          .fontSize(WAFont.caption)
          .fontColor(WAColor.ink3)
          .width('100%')
          .textAlign(TextAlign.Center)
      }

      if (this.manualOrigin !== undefined) {
        Text('当前位置：手动设置（搜索半径内优先）')
          .fontSize(WAFont.microSm)
          .fontColor(WAColor.ink3)
          .width('100%')
          .textAlign(TextAlign.Center)
      }
    }
    .width('100%')
  }

  private previewSummary(): string {
    const mood: Mood = this.snapshot.selectedMood;
    const moodText: string = mood === Mood.Drift ? '放空' : (mood === Mood.Discover ? '发现' : '热闹');
    const dirPrefix: string = this.directionLabel.length > 0 ? '往' + this.directionLabel + ' · ' : '';
    if (this.selectedScope() === ExploreScope.Roam) {
      return dirPrefix + '10–20 公里漫游 · ' + moodText;
    }
    const minText: string = this.snapshot.selectedDuration === WalkDuration.M15
      ? '15 分钟'
      : (this.snapshot.selectedDuration === WalkDuration.M60 ? '60 分钟' : '30 分钟');
    const area: Area | undefined = this.snapshot.selectedArea;
    const areaText: string = area === Area.River ? '偏河边' : (area === Area.OldTown ? '偏老城区' : '附近随机');
    return dirPrefix + minText + '步行 · ' + moodText + ' · ' + areaText;
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      // 遮罩
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor(WAColor.scrim)
        .onClick(() => {
          if (!this.busy) {
            this.onClose();
          }
        })

      // 半屏 sheet
      Column({ space: 0 }) {
        Row()
          .width(38)
          .height(5)
          .backgroundColor(WAColor.line)
          .borderRadius(3)
          .margin({ top: 10 })

        Scroll() {
          Column({ space: 0 }) {
            // 方向标签：从罗盘进来时明确告诉用户「这次是朝哪边走」
            if (this.directionLabel.length > 0) {
              Row({ space: 6 }) {
                Text('往' + this.directionLabel)
                  .fontSize(WAFont.microSm)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(WAColor.amberDeep)
                Text('方向探索')
                  .fontSize(WAFont.microSm)
                  .fontColor(WAColor.ink3)
              }
              .padding({ left: 10, right: 10, top: 4, bottom: 4 })
              .backgroundColor(WAColor.amberSoft)
              .borderRadius(WASize.chipRadius)
              .margin({ bottom: 8 })
            }

            Text(this.directionLabel.length > 0 ? '往' + this.directionLabel + '边走，随机给你一个这边的惊喜' : '这次的盲盒，你想要什么？')
              .fontSize(this.isShort() ? 19 : 21)
              .fontWeight(FontWeight.Medium)
              .fontColor(WAColor.ink)
              .width('100%')
              .maxLines(2)

            Text(this.directionLabel.length > 0 ? '方向定了，目的地还是保密。' : '选完就出发，目的地保密。')
              .fontSize(WAFont.caption)
              .fontColor(WAColor.ink3)
              .width('100%')
              .margin({ top: 4, bottom: 18 })

            // 环境性盲盒：时段决定文案与抽点权重
            this.momentSection()

            Column() {
              this.scopeSection()
            }
            .margin({ top: 18 })

            // 「走多久 / 去哪一带」只影响步行半径；漫游的距离由环带决定，
            // 摆着这两个选择只会让人以为它们有用，所以漫游时收起（与 iOS 一致）。
            if (this.selectedScope() === ExploreScope.Walk) {
              Column() {
                this.durationSection()
              }
              .margin({ top: 18 })
            }

            Column() {
              this.moodSection()
            }
            .margin({ top: 15 })

            if (this.selectedScope() === ExploreScope.Walk) {
              Column() {
                this.areaSection()
              }
              .margin({ top: 15 })
            }

            Column() {
              this.actionSection()
            }
            .margin({ top: 17 })
          }
          .width('100%')
          .padding({
            left: WASize.pagePadding,
            right: WASize.pagePadding,
            top: 10,
            bottom: 22
          })
        }
        .layoutWeight(1)
        .scrollBar(BarState.Off)
      }
      .width('100%')
      .height(this.isShort() ? '96%' : '88%')
      .constraintSize({ maxWidth: WASize.contentMaxWidth })
      .backgroundColor(WAColor.cream)
      .borderRadius({
        topLeft: WASize.panelRadius,
        topRight: WASize.panelRadius,
        bottomLeft: 0,
        bottomRight: 0
      })
      .translate({ y: this.sheetOffset })
      .shadow({ radius: 28, color: WAColor.shadowLift, offsetX: 0, offsetY: -8 })
    }
    .width('100%')
    .height('100%')
  }
}
