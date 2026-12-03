/**
 * 步迷 Walkaholic · HarmonyOS ArkUI — 账号面板（parity.md §4）
 *
 * 入口在「我的 → 设置 → 账号」。未登录也能用（本地单机），登录只是多两种能力：
 *   同步到账号（整包覆盖云端） / 从账号恢复（覆盖本机）
 *
 * 契约：account/docs/API.md（register / login / logout / me / PUT me/profile / DELETE me）
 * 网络与 Cookie 管理在 core/account.ts（鸿蒙 http 不自动存 Cookie，这里手动带）。
 *
 * 服务地址可配，默认 https://xqlounge.top（公网）。
 */

import { promptAction } from '@kit.ArkUI';
import {
  ACCOUNT_BASE_DEFAULT,
  AccountConfig,
  AccountResult,
  AccountUser,
  ProvidersAvailability,
  accountStatusText,
  deleteAccount,
  fetchProviders,
  isLoggedIn,
  isValidPhone,
  isValidSmsCode,
  login,
  loginWithHuawei,
  loginWithSms,
  logout,
  me,
  normalizeBaseUrl,
  pushProfile,
  readAccountConfig,
  register,
  sendSmsCode,
  writeAccountConfig
} from '../core/account';
import { KeyValueStore } from '../core/contract';
import { HttpClient } from '../core/http';
import { WAColor, WAFont, WASize } from '../theme/Theme';
import { HuaweiAuthCodeResult, requestHuaweiAuthCode } from './HuaweiSignIn';

/** 面板状态 */
const MODE_IDLE: string = 'idle';
const MODE_BUSY: string = 'busy';

/** 空的服务端登录方式（还没问到时的默认值：只留账号密码） */
function emptyProviders(): ProvidersAvailability {
  const providers: ProvidersAvailability = {
    password: { enabled: true, missing: [], appid: '', clientId: '' },
    apple: { enabled: false, missing: [], appid: '', clientId: '' },
    huawei: { enabled: false, missing: [], appid: '', clientId: '' },
    sms: { enabled: false, missing: [], appid: '', clientId: '' },
    wechat: { enabled: false, missing: [], appid: '', clientId: '' }
  };
  return providers;
}

@Component
export struct WaAccountPanel {
  @Prop revision: number = 0;

  /** 由 Index 注入：PreferencesKV（持久化 Cookie / 配置） */
  kv: KeyValueStore | undefined = undefined;
  /** 由 Index 注入：HarmonyHttpClient */
  http: HttpClient | undefined = undefined;

  onBack: () => void = () => {
  };
  /** 本机数据整包（同步到账号用）；由 Index 提供 */
  buildPayload: () => Record<string, Object> = () => {
    const empty: Record<string, Object> = {};
    return empty;
  };
  /** 从账号恢复后把 payload 写回本机；由 Index 提供 */
  applyPayload: (payload: Record<string, Object>) => void = () => {
  };
  onChanged: () => void = () => {
  };

  @State private config: AccountConfig = { baseUrl: ACCOUNT_BASE_DEFAULT };
  @State private mode: string = MODE_IDLE;
  @State private message: string = '';
  @State private messageBad: boolean = false;
  @State private baseUrlText: string = ACCOUNT_BASE_DEFAULT;
  @State private usernameText: string = '';
  @State private passwordText: string = '';
  /** 账号密码收在「其他方式」里，默认收起（主入口：华为账号 → 手机号） */
  @State private passwordExpanded: boolean = false;
  @State private deletePassword: string = '';
  @State private confirmDelete: boolean = false;
  @State private showLogin: boolean = true;
  /** 服务端可用的登录方式（进面板问一次；失败时只留账号密码） */
  @State private providers: ProvidersAvailability = emptyProviders();
  /** 短信登录展开 / 手机号 / 验证码 / 倒计时 */
  @State private smsOpen: boolean = false;
  @State private smsPhone: string = '';
  @State private smsCode: string = '';
  @State private smsHint: string = '';
  @State private smsBad: boolean = false;
  @State private smsCountdown: number = 0;
  @State private smsBusy: boolean = false;
  private smsTimer: number = -1;

  aboutToAppear(): void {
    this.load();
    this.loadProviders();
  }

  aboutToDisappear(): void {
    this.stopSmsCountdown();
  }

  private load(): void {
    if (this.kv === undefined) return;
    const config: AccountConfig = readAccountConfig(this.kv);
    this.config = config;
    this.baseUrlText = config.baseUrl;
  }

  /** 问一次服务端「哪些登录方式可用」（失败时只留账号密码，不假装可用） */
  private async loadProviders(): Promise<void> {
    if (this.http === undefined) return;
    const availability: ProvidersAvailability = await fetchProviders(this.http, this.baseUrlText);
    this.providers = availability;
  }

  // ============================================================
  // 短信验证码登录
  // ============================================================

  private startSmsCountdown(seconds: number): void {
    this.stopSmsCountdown();
    this.smsCountdown = seconds;
    this.smsTimer = setInterval(() => {
      this.smsCountdown = this.smsCountdown - 1;
      if (this.smsCountdown <= 0) this.stopSmsCountdown();
    }, 1000);
  }

  private stopSmsCountdown(): void {
    if (this.smsTimer >= 0) {
      clearInterval(this.smsTimer);
      this.smsTimer = -1;
    }
  }

  private async doSendSmsCode(): Promise<void> {
    if (this.http === undefined || this.smsBusy) return;
    this.smsBusy = true;
    this.smsHint = '';
    const result = await sendSmsCode(this.http, this.baseUrlText, this.smsPhone);
    this.smsBusy = false;
    if (!result.ok) {
      this.smsBad = true;
      this.smsHint = result.error === undefined ? '发送失败' : result.error;
      return;
    }
    this.smsBad = false;
    this.smsHint = result.devMode
      ? '开发模式：验证码已打到服务端日志'
      : '验证码已发送，' + String(result.ttlSeconds) + ' 秒内有效';
    this.startSmsCountdown(result.ttlSeconds);
  }

  private async doSmsLogin(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.smsBusy) return;
    this.smsBusy = true;
    const result = await loginWithSms(
      this.http, this.kv, this.baseUrlText, this.smsPhone, this.smsCode
    );
    this.smsBusy = false;
    if (!result.ok) {
      this.smsBad = true;
      this.smsHint = result.error === undefined ? '登录失败' : result.error;
      return;
    }
    this.smsBad = false;
    this.smsHint = '';
    this.smsCode = '';
    this.stopSmsCountdown();
    this.smsCountdown = 0;
    this.load();
    this.showMessage('已用手机号登录：' + this.username(), false);
    this.onChanged();
  }

  private loggedIn(): boolean {
    return isLoggedIn(this.config);
  }

  private username(): string {
    if (this.config.user === undefined) return '';
    return this.config.user.username;
  }

  private showMessage(text: string, bad: boolean): void {
    this.message = text;
    this.messageBad = bad;
    promptAction.showToast({ message: text, duration: 2200 });
  }

  /**
   * 保存服务地址。登录页已不再暴露地址输入框（默认连已部署的账号服务），
   * 这里保留给「我的 → 账号」里的调试场景：改 kv 里的 baseUrl 后立即生效。
   */
  private saveBaseUrl(): void {
    if (this.kv === undefined) return;
    const normalized: string = normalizeBaseUrl(this.baseUrlText);
    this.baseUrlText = normalized;
    const next: AccountConfig = {
      baseUrl: normalized,
      user: this.config.user,
      cookie: this.config.cookie
    };
    writeAccountConfig(this.kv, next);
    this.config = next;
    this.showMessage('服务地址已保存', false);
  }

  // ============================================================
  // 操作
  // ============================================================

  private async doLogin(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.mode === MODE_BUSY) return;
    this.mode = MODE_BUSY;
    const baseUrl: string = normalizeBaseUrl(this.baseUrlText);
    writeAccountConfig(this.kv, { baseUrl: baseUrl, user: this.config.user, cookie: this.config.cookie });
    const result = await login(this.http, this.kv, baseUrl, this.usernameText, this.passwordText);
    this.mode = MODE_IDLE;
    if (!result.ok) {
      this.showMessage(result.error === undefined ? '登录失败' : result.error, true);
      return;
    }
    this.passwordText = '';
    this.load();
    this.showMessage('已登录：' + this.username(), false);
    this.onChanged();
  }

  private async doRegister(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.mode === MODE_BUSY) return;
    this.mode = MODE_BUSY;
    const baseUrl: string = normalizeBaseUrl(this.baseUrlText);
    writeAccountConfig(this.kv, { baseUrl: baseUrl, user: this.config.user, cookie: this.config.cookie });
    const result = await register(this.http, this.kv, baseUrl, this.usernameText, this.passwordText);
    this.mode = MODE_IDLE;
    if (!result.ok) {
      this.showMessage(result.error === undefined ? '注册失败' : result.error, true);
      return;
    }
    this.passwordText = '';
    this.load();
    this.showMessage('已注册并登录：' + this.username(), false);
    this.onChanged();
  }

  private async doLogout(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.mode === MODE_BUSY) return;
    this.mode = MODE_BUSY;
    await logout(this.http, this.kv, this.config);
    this.mode = MODE_IDLE;
    this.load();
    this.showMessage('已退出登录', false);
    this.onChanged();
  }

  private async doSync(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.mode === MODE_BUSY) return;
    this.mode = MODE_BUSY;
    const payload: Record<string, Object> = this.buildPayload();
    const result = await pushProfile(this.http, this.config, payload);
    this.mode = MODE_IDLE;
    if (!result.ok) {
      this.showMessage(result.error === undefined ? '同步失败' : result.error, true);
      return;
    }
    this.showMessage('已同步到账号', false);
  }

  private async doRestore(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.mode === MODE_BUSY) return;
    this.mode = MODE_BUSY;
    const result = await me(this.http, this.kv, this.config);
    this.mode = MODE_IDLE;
    if (!result.ok) {
      this.showMessage(result.error === undefined ? '恢复失败' : result.error, true);
      this.load();
      return;
    }
    const payload: Record<string, Object> | undefined = result.value === undefined
      ? undefined
      : result.value.profile as Record<string, Object> | undefined;
    if (payload === undefined) {
      this.showMessage('账号里还没有数据，先「同步到账号」一次', true);
      return;
    }
    this.applyPayload(payload);
    this.load();
    this.showMessage('已从账号恢复（覆盖本机）', false);
    this.onChanged();
  }

  private async doDelete(): Promise<void> {
    if (this.kv === undefined || this.http === undefined || this.mode === MODE_BUSY) return;
    if (this.deletePassword.length === 0) {
      this.showMessage('要输入密码才能删号', true);
      return;
    }
    this.mode = MODE_BUSY;
    const result = await deleteAccount(this.http, this.kv, this.config, this.deletePassword);
    this.mode = MODE_IDLE;
    if (!result.ok) {
      this.showMessage(result.error === undefined ? '删除失败' : result.error, true);
      return;
    }
    this.deletePassword = '';
    this.confirmDelete = false;
    this.load();
    this.showMessage('账号已删除', false);
    this.onChanged();
  }

  // ============================================================
  // 区块
  // ============================================================

  @Builder
  header() {
    Row({ space: 8 }) {
      Text('‹')
        .fontSize(WAFont.titleSm)
        .fontColor(WAColor.ink2)
        .textAlign(TextAlign.Center)
        .width(34)
        .height(34)
        .backgroundColor(WAColor.paper)
        .borderRadius(17)
        .border({ width: 1, color: WAColor.line, radius: 17 })
        .onClick(() => {
          this.onBack();
        })

      Text('账号')
        .fontSize(WAFont.hero)
        .fontWeight(FontWeight.Medium)
        .fontColor(WAColor.ink)

      Blank()

      Text(accountStatusText(this.config))
        .fontSize(WAFont.captionSm)
        .fontColor(this.loggedIn() ? WAColor.teal : WAColor.ink3)
    }
    .width('100%')
    .padding({ bottom: 8 })
  }

  @Builder
  loginForm() {
    Column({ space: 10 }) {
      // ---------- 主入口：华为账号（鸿蒙原生）----------
      // 重要：鸿蒙端绝不显示 Apple 登录 —— 那是 iOS 的登录方式，出现在这里就是平台错乱。
      // 移动端登录优先级：华为账号 > 手机号 > 账号密码。
      if (this.providers.huawei.enabled) {
        this.oauthRow('华为账号登录', true, () => {
          this.signInWithHuawei();
        })
      } else {
        // 如实说明缺什么，不画点了没反应的假按钮
        Column({ space: 3 }) {
          Text('华为账号登录暂不可用')
            .fontSize(WAFont.captionSm)
            .fontColor(WAColor.ink2)
          Text('服务端还没配置华为账号登录（缺 ' + this.providers.huawei.missing.join('、') +
            '）。在 AGC「项目设置 → 应用」里配置后即可启用。')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ink3)
            .lineHeight(16)
            .width('100%')
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(10)
        .backgroundColor(WAColor.paper2)
        .borderRadius(WASize.cardRadiusXs)
      }

      if (!this.passwordExpanded) {
        Button() {
          Text('用账号密码登录')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ink3)
        }
        .type(ButtonType.Capsule)
        .height(36)
        .width('100%')
        .backgroundColor(Color.Transparent)
        .onClick(() => {
          this.passwordExpanded = true;
        })
      } else {
        this.passwordForm()
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  /**
   * 华为账号登录：走 AccountKit 拿 authorizationCode，再交服务端换本站会话。
   *
   * 为什么不在客户端直接验：华为账号的 client_secret 必须留在服务端，
   * 客户端只负责拿授权码。
   */
  private async signInWithHuawei(): Promise<void> {
    if (this.kv === undefined || this.http === undefined) {
      this.showMessage('账号功能还没准备好，稍后再试', true);
      return;
    }
    let outcome: HuaweiAuthCodeResult;
    try {
      outcome = await requestHuaweiAuthCode();
    } catch (err) {
      outcome = { code: '', reason: '华为账号登录启动失败' };
    }
    if (outcome.code.length === 0) {
      // reason 为空 = 用户自己取消，不用报错打扰
      if (outcome.reason.length > 0) {
        this.showMessage(outcome.reason, true);
      }
      return;
    }
    const result: AccountResult<AccountUser> =
      await loginWithHuawei(this.http, this.kv, this.config.baseUrl, outcome.code);
    if (!result.ok) {
      const reason: string = result.error === undefined ? '华为账号登录失败' : result.error;
      this.showMessage(reason, true);
      return;
    }
    this.load();
    this.showMessage('已用华为账号登录', false);
    this.onChanged();
  }

  /** 第三方登录按钮：不可用时置灰并说明原因，不做假按钮 */
  @Builder
  oauthRow(label: string, enabled: boolean, action: () => void) {
    Button() {
      Text(enabled ? label : label + '（暂不可用）')
        .fontSize(WAFont.titleSm)
        .fontWeight(FontWeight.Medium)
        .fontColor(enabled ? WAColor.ink : WAColor.ink3)
    }
    .type(ButtonType.Capsule)
    .height(48)
    .width('100%')
    .backgroundColor(enabled ? WAColor.amber : WAColor.paper2)
    .border({ width: 1, color: WAColor.line, radius: WASize.chipRadius })
    .enabled(enabled)
    .opacity(enabled ? 1 : 0.55)
    .onClick(() => {
      action();
    })
  }

  /** 账号密码表单（兜底入口，默认收起） */
  @Builder
  passwordForm() {
    Column({ space: 10 }) {
      if (this.providers.sms.enabled) {
        this.smsSection()
      } else if (this.providers.sms.missing.length > 0) {
        Column({ space: 3 }) {
          Text('手机号登录暂不可用')
            .fontSize(WAFont.captionSm)
            .fontColor(WAColor.ink2)
          Text('服务端还没配置短信服务（缺 ' + this.providers.sms.missing.join('、') + '）。')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ink3)
            .lineHeight(16)
            .width('100%')
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
      }

      if (this.providers.sms.enabled) {
        Row({ space: 8 }) {
          Row()
            .layoutWeight(1)
            .height(1)
            .backgroundColor(WAColor.line)
          Text('或用账号密码')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ink2)
          Row()
            .layoutWeight(1)
            .height(1)
            .backgroundColor(WAColor.line)
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)
      }

      Column({ space: 6 }) {
        Text('用户名')
          .fontSize(WAFont.micro)
          .fontColor(WAColor.ink3)
          .letterSpacing(0.8)
        TextInput({ placeholder: '3–24 个字符', text: this.usernameText })
          .height(42)
          .fontSize(WAFont.caption)
          .backgroundColor(WAColor.paper2)
          .borderRadius(WASize.cardRadiusXs)
          .border({ width: 1, color: WAColor.line, radius: WASize.cardRadiusXs })
          .onChange((value: string) => {
            this.usernameText = value;
          })
      }
      .alignItems(HorizontalAlign.Start)
      .width('100%')

      Column({ space: 6 }) {
        Text('密码')
          .fontSize(WAFont.micro)
          .fontColor(WAColor.ink3)
          .letterSpacing(0.8)
        TextInput({ placeholder: '至少 6 位', text: this.passwordText })
          .type(InputType.Password)
          .height(42)
          .fontSize(WAFont.caption)
          .backgroundColor(WAColor.paper2)
          .borderRadius(WASize.cardRadiusXs)
          .border({ width: 1, color: WAColor.line, radius: WASize.cardRadiusXs })
          .onChange((value: string) => {
            this.passwordText = value;
          })
      }
      .alignItems(HorizontalAlign.Start)
      .width('100%')

      Button() {
        Text(this.mode === MODE_BUSY ? '请稍候…' : '登录')
          .fontSize(WAFont.titleSm)
          .fontWeight(FontWeight.Medium)
          .fontColor(WAColor.ink)
      }
      .type(ButtonType.Capsule)
      .height(48)
      .width('100%')
      .backgroundColor(WAColor.amber)
      .enabled(this.mode !== MODE_BUSY)
      .opacity(this.mode === MODE_BUSY ? 0.6 : 1)
      .onClick(() => {
        this.doLogin();
      })

      Button() {
        Text('注册并登录')
          .fontSize(WAFont.caption)
          .fontColor(WAColor.ink2)
      }
      .type(ButtonType.Capsule)
      .height(40)
      .width('100%')
      .backgroundColor(WAColor.paper2)
      .border({ width: 1, color: WAColor.line, radius: WASize.chipRadius })
      .enabled(this.mode !== MODE_BUSY)
      .onClick(() => {
        this.doRegister();
      })
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  /** 短信验证码区块：发码 → 验码（两步都由服务端判定） */
  @Builder
  smsSection() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        SymbolGlyph($r('sys.symbol.message'))
          .fontSize(WAFont.caption)
          .fontColor([WAColor.ink2])
          .renderingStrategy(SymbolRenderingStrategy.SINGLE)
        Text('手机号登录')
          .fontSize(WAFont.caption)
          .fontWeight(FontWeight.Medium)
          .fontColor(WAColor.ink)
        Blank()
        Text(this.smsOpen ? '收起' : '展开')
          .fontSize(WAFont.captionSm)
          .fontColor(WAColor.amber)
          .onClick(() => {
            this.smsOpen = !this.smsOpen;
          })
      }
      .width('100%')

      if (this.smsOpen) {
        Row({ space: 8 }) {
          TextInput({ placeholder: '11 位手机号', text: this.smsPhone })
            .type(InputType.PhoneNumber)
            .height(42)
            .fontSize(WAFont.caption)
            .layoutWeight(1)
            .backgroundColor(WAColor.paper2)
            .borderRadius(WASize.cardRadiusXs)
            .border({ width: 1, color: WAColor.line, radius: WASize.cardRadiusXs })
            .onChange((value: string) => {
              this.smsPhone = value;
            })

          Button() {
            Text(this.sendButtonTitle())
              .fontSize(WAFont.captionSm)
              .fontColor(WAColor.iconOnBrand)
          }
          .type(ButtonType.Capsule)
          .height(40)
          .width(96)
          .backgroundColor(WAColor.amber)
          .enabled(isValidPhone(this.smsPhone) && this.smsCountdown <= 0 && !this.smsBusy)
          .opacity(isValidPhone(this.smsPhone) && this.smsCountdown <= 0 && !this.smsBusy ? 1 : 0.5)
          .onClick(() => {
            this.doSendSmsCode();
          })
        }
        .width('100%')

        if (this.smsCountdown > 0 || this.smsHint.length > 0) {
          Row({ space: 8 }) {
            TextInput({ placeholder: '6 位验证码', text: this.smsCode })
              .type(InputType.Number)
              .height(42)
              .fontSize(WAFont.caption)
              .layoutWeight(1)
              .backgroundColor(WAColor.paper2)
              .borderRadius(WASize.cardRadiusXs)
              .border({ width: 1, color: WAColor.line, radius: WASize.cardRadiusXs })
              .onChange((value: string) => {
                this.smsCode = value;
              })

            Button() {
              Text(this.smsBusy ? '验证中…' : '登录')
                .fontSize(WAFont.captionSm)
                .fontColor(WAColor.iconOnBrand)
            }
            .type(ButtonType.Capsule)
            .height(40)
            .width(76)
            .backgroundColor(WAColor.amber)
            .enabled(isValidSmsCode(this.smsCode) && !this.smsBusy)
            .opacity(isValidSmsCode(this.smsCode) && !this.smsBusy ? 1 : 0.5)
            .onClick(() => {
              this.doSmsLogin();
            })
          }
          .width('100%')
        }

        if (this.smsHint.length > 0) {
          Text(this.smsHint)
            .fontSize(WAFont.microSm)
            .fontColor(this.smsBad ? WAColor.ember : WAColor.ink3)
            .lineHeight(16)
            .width('100%')
        }
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .padding(14)
    .backgroundColor(WAColor.paper)
    .borderRadius(WASize.cardRadius)
    .border({ width: 1, color: WAColor.line, radius: WASize.cardRadius })
  }

  private sendButtonTitle(): string {
    if (this.smsBusy) return '发送中…';
    if (this.smsCountdown > 0) return String(this.smsCountdown) + ' 秒后重发';
    return '获取验证码';
  }

  @Builder
  loggedInForm() {
    Column({ space: 10 }) {
      Column({ space: 4 }) {
        Text('当前账号')
          .fontSize(WAFont.micro)
          .fontColor(WAColor.ink3)
        Text(this.username())
          .fontSize(WAFont.titleSm)
          .fontWeight(FontWeight.Medium)
          .fontColor(WAColor.ink)
      }
      .alignItems(HorizontalAlign.Start)
      .width('100%')

      this.actionRow('同步到账号（覆盖云端）', true, () => {
        this.doSync();
      })
      this.actionRow('从账号恢复（覆盖本机）', false, () => {
        this.doRestore();
      })
      this.actionRow('退出登录', false, () => {
        this.doLogout();
      })

      if (!this.confirmDelete) {
        Button() {
          Text('删除账号')
            .fontSize(WAFont.captionSm)
            .fontColor(WAColor.ember)
        }
        .type(ButtonType.Capsule)
        .height(36)
        .width('100%')
        .backgroundColor(Color.Transparent)
        .onClick(() => {
          this.confirmDelete = true;
        })
      } else {
        Column({ space: 8 }) {
          Text('删除账号会清掉云端数据，不可撤销。输入密码确认：')
            .fontSize(WAFont.microSm)
            .fontColor(WAColor.ember)
            .width('100%')
          TextInput({ placeholder: '账号密码', text: this.deletePassword })
            .type(InputType.Password)
            .height(40)
            .fontSize(WAFont.caption)
            .backgroundColor(WAColor.paper2)
            .borderRadius(WASize.cardRadiusXs)
            .border({ width: 1, color: WAColor.line, radius: WASize.cardRadiusXs })
            .onChange((value: string) => {
              this.deletePassword = value;
            })
          Row({ space: 8 }) {
            Button() {
              Text('取消')
                .fontSize(WAFont.captionSm)
                .fontColor(WAColor.ink2)
            }
            .type(ButtonType.Capsule)
            .height(38)
            .layoutWeight(1)
            .backgroundColor(WAColor.paper2)
            .border({ width: 1, color: WAColor.line, radius: WASize.chipRadius })
            .onClick(() => {
              this.confirmDelete = false;
              this.deletePassword = '';
            })

            Button() {
              Text('确认删除')
                .fontSize(WAFont.captionSm)
                .fontColor(WAColor.cream)
            }
            .type(ButtonType.Capsule)
            .height(38)
            .layoutWeight(1)
            .backgroundColor(WAColor.ember)
            .onClick(() => {
              this.doDelete();
            })
          }
          .width('100%')
        }
        .width('100%')
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  actionRow(title: string, primary: boolean, action: () => void) {
    Button() {
      Text(title)
        .fontSize(WAFont.caption)
        .fontWeight(primary ? FontWeight.Medium : FontWeight.Regular)
        .fontColor(primary ? WAColor.ink : WAColor.ink2)
    }
    .type(ButtonType.Capsule)
    .height(44)
    .width('100%')
    .backgroundColor(primary ? WAColor.amber : WAColor.paper2)
    .border({ width: primary ? 0 : 1, color: WAColor.line, radius: WASize.chipRadius })
    .enabled(this.mode !== MODE_BUSY)
    .onClick(() => {
      action();
    })
  }

  build() {
    Column({ space: 0 }) {
      Scroll() {
        Column({ space: 14 }) {
          this.header()

          Column({ space: 14 }) {
            // 注册/登录页不再显示服务地址 —— 默认连已部署的账号服务。
            // 需要连本地服务时在「我的 → 数据源」那种调试入口改，或在 localStorage/kv 里改。

            if (this.loggedIn()) {
              this.loggedInForm()
            } else {
              this.loginForm()
            }

            if (this.message.length > 0) {
              Text(this.message)
                .fontSize(WAFont.captionSm)
                .fontColor(this.messageBad ? WAColor.ember : WAColor.teal)
                .width('100%')
            }
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
          .padding(16)
          .backgroundColor(WAColor.paper)
          .borderRadius(WASize.cardRadius)
          .border({ width: 1, color: WAColor.line, radius: WASize.cardRadius })
        }
        .width('100%')
        .constraintSize({ maxWidth: WASize.contentMaxWidth })
        .padding({
          left: WASize.pagePadding,
          right: WASize.pagePadding,
          top: 8,
          bottom: 24
        })
      }
      .width('100%')
      .layoutWeight(1)
      .scrollBar(BarState.Off)
      .edgeEffect(EdgeEffect.Spring)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(WAColor.cream)
  }
}