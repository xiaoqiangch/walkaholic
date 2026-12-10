import SwiftUI
import Foundation
import UIKit

// MARK: - 旅程 Journey（design-system §5.3，全屏）
//
// 结构：顶栏（盲盒进行中 + 计时 + 暂停）→ 定位状态 → 抽象地图 → 距离 → 三阶线索 → 底部操作。
// 到达（≤30m）后播放「到了」闪屏，再全屏推入揭晓。
//
// 定位策略（真实 GPS 优先，演示兜底）：
// 1. 进入即启动 `LiveLocationService`，首次进入会弹定位授权；
// 2. 每次定位回调 → 算「到目的地的距离 + 方位角」→ 写进 `WalkaholicStore.updateLocation`，
//    由 Shared 层推进线索解锁 / 到达判定（≤30m 自动开盒）；
// 3. 如果当前会话没有真实目的地（演示数据 / 抽盒时没拿到定位），拿到第一个定位点后
//    用「当前位置 + 剩余距离 + 固定方向」补一个真实目的地，保证真实 GPS 也能走；
// 4. 权限被拒 / 长时间拿不到定位 / 用户主动选择 → 切演示模式（+50m），绝不黑屏假死。
// 5. 箭头：在真实定位 + 拿到 heading 时按「相对手机朝向」旋转（bearing - heading），
//    这样「↑」永远表示往前直走，符合步迷用户的实际使用方式。

struct JourneyView: View {

    let store: WalkaholicStore
    var onClose: () -> Void
    var onCollected: (CollectResult) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    /// 演示兜底服务（保留 +50m 能力）
    @State private var demoService = SimulatedLocationService()
    /// 真实定位服务，首次 onAppear 才创建（避免 View 反复初始化时重复建 CLLocationManager）
    @State private var liveService: LiveLocationService?
    @AppStorage("wa.mapFollowsHeading") private var mapFollowsHeading = true

    /// 当前定位模式
    @State private var locationMode: JourneyLocationMode = .waiting
    /// 定位权限（来自 LiveLocationService）
    @State private var authorization: LocationAuthorization = .notDetermined
    /// 最近一次有效定位读数
    @State private var lastReading: LocationReading?
    /// 已走轨迹（真实地图上画出来；只画走过的，不画终点）
    @State private var walkedTrail: [GeoPoint] = []
    /// 手机朝向（真机才有）
    @State private var headingDegrees: Double?
    /// 平滑后的朝向（地图旋转用）：罗盘每 5° 一跳，直接跟会抖
    @State private var smoothedHeading: Double?
    /// 步行路线（迷雾路径的形状来源；Valhalla）
    @State private var route: WalkingRoute?
    @State private var routeTarget: GeoPoint?
    @State private var routeRequestOrigin: GeoPoint?
    @State private var routeRequestedAt = Date.distantPast
    /// 用户主动选择「用演示模式继续」
    @State private var choseDemo = false
    /// 等太久没定位 → 先允许演示
    @State private var fixTimedOut = false
    /// 会话没有真实目的地时，是否可以在首个定位点补一个
    @State private var canAdoptTarget = false
    /// 上次写入 store 的剩余距离（避免朝向变化时重复推进业务状态）
    @State private var lastSentRemaining: Double?
    /// Arrival needs two distinct, accurate GPS fixes to avoid a single noisy fix revealing the place.
    @State private var arrivalFixCount = 0
    @State private var lastArrivalFixTimestamp: Date?
    /// 是否已经做过「首个定位点合理性检查」（目的地是否离当前位置离谱地远）
    @State private var didValidateFirstFix = false
    /// 定位状态的细节文案（信号弱 / 定位失败等）
    @State private var locatingIssue: String?

    @State private var showReveal = false
    @State private var showBurySurprise = false
    @State private var revealAutoCheckIn = false
    @State private var showArrivalDialog = false
    @State private var arrivalDialogSessionID: String?
    @State private var isPaused = false
    @State private var pauseStartedAt: Date?
    @State private var pausedDuration: TimeInterval = 0
    @State private var arrivalFlash = false
    @State private var hasTriggeredArrival = false
    /// 「这是编辑精选的地点」提示（抽到后台策展点后短暂出现）
    @State private var curatedNoticeVisible = false
    /// 用户手动确认「已停车」：GPS 在停车场里经常漂几百米，不能只靠距离自动切换
    @State private var parkedOverride = false
    /// 还离很远就点「已停车」→ 先确认一次（避免手滑把 15 公里当成停好车）
    @State private var confirmParkedFar = false

    /// 导航模式下自动弹出「到达目的地 · 邀请拍照打卡」对话框的距离阈值（米）
    private static let navigationArrivalDialogMeters = 10

    var body: some View {
        ZStack {
            WAPaperBackground()

            if let session = store.session, let place = store.currentPlace {
                content(session: session, place: place)
            } else {
                emptyState
            }

            if arrivalFlash {
                arrivalOverlay
            }

            if curatedNoticeVisible {
                curatedNotice
            }

            if showArrivalDialog {
                arrivalDialogOverlay
            }
        }
        .fullScreenCover(isPresented: $showReveal) {
            RevealView(
                store: store,
                onCollected: handleCollected,
                onClose: {
                    revealAutoCheckIn = false
                    showReveal = false
                },
                autoCheckIn: revealAutoCheckIn
            )
        }
        .onAppear(perform: handleAppear)
        .onDisappear(perform: handleDisappear)
        .confirmationDialog(
            "还没到停车圈，确定已经停好车了吗？",
            isPresented: $confirmParkedFar,
            titleVisibility: .visible
        ) {
            Button("已经停好车，按步行段继续") {
                parkedOverride = true
                WAHaptics.medium()
                refreshMode()
            }
            Button("再开一会儿", role: .cancel) {}
        } message: {
            Text("现在离目的地还有 \(distanceText(meters: store.session?.remainingMeters ?? 0))。按步行段继续后，线索仍按真实距离解锁。")
        }
        .onChange(of: store.session?.id) { _, _ in
            // 换了另一趟旅程：手动停车标记与到达弹窗状态一并重置
            parkedOverride = false
            confirmParkedFar = false
            showArrivalDialog = false
            arrivalDialogSessionID = nil
            revealAutoCheckIn = false
            hasTriggeredArrival = false
        }
        .onChange(of: scenePhase) { _, phase in
            // 从「设置」改完权限回来：重新尝试真实定位（暂停中不打扰）
            guard phase == .active, !isPaused, let service = liveService, !choseDemo else { return }
            service.start()
            authorization = service.authorizationStatus
            refreshMode()
        }
    }

    /// 地图高度：按「剩余空间预算」而不是固定比例。
    /// 目标是：一屏内一定能看到「剩余距离 + 线索标题 + 第一条线索」，
    /// 否则用户会以为线索区被按钮盖住了（真机 874pt 高、45% 比例时就是这个问题）。
    /// 预算：屏高 − 顶栏(60) − 定位状态行(34) − 导航/距离区(214) − 线索标题+首条(104)
    ///       − 底部按钮区(118) − 安全区(60)
    private func mapHeight(for available: CGFloat) -> CGFloat {
        // 转向横幅（约 76pt）只在有路线时出现，预算要一起扣掉，否则小屏会被挤到线索引不出来
        let banner: CGFloat = currentRouteProgress == nil ? 0 : 76
        let budget = available - 60 - 34 - 214 - banner - 104 - 118 - 60
        // 地图本身保留一点呼吸感，夹在 170…360 之间
        return min(360, max(170, budget))
    }

    /// 底部按钮区占用的高度（滚动内容底部留白用）
    private var actionBarReserve: CGFloat { 118 }

    // MARK: 主内容

    private func content(session: QuestSession, place: Place) -> some View {
        GeometryReader { geo in
            VStack(spacing: 0) {
                topBar(session: session)
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 6)
                    .padding(.bottom, 8)

                locationStatusRow
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.bottom, 10)

                // 整页可滚动：地图 + 距离 + 线索一起滚，按钮固定在底部。
                // 宽屏（折叠屏展开态）改为左右分栏：左地图 / 右「距离 + 线索」。
                ScrollView(showsIndicators: false) {
                    if WATheme.isWide(geo.size.width) {
                        HStack(alignment: .top, spacing: 22) {
                            // 宽屏同样要先分「开车段 / 步行段」：开车段没有迷雾路径可画
                            VStack(spacing: 10) {
                                if !isDriveSegment, currentRouteProgress != nil {
                                    maneuverBanner(remaining: navigationRemainingMeters(session: session))
                                }
                                Group {
                                    if isDriveSegment {
                                        driveSection(session: session)
                                    } else {
                                        mapSection(session: session)
                                    }
                                }
                                .frame(height: max(260, mapHeight(for: geo.size.height)))
                            }

                            VStack(alignment: .leading, spacing: 16) {
                                if authorization.isBlocked && !choseDemo {
                                    permissionBanner
                                }
                                if isRoamQuest, !isDriveSegment {
                                    roamParkedBanner
                                }
                                distanceSection(session: session)
                                if isDriveSegment {
                                    lockedCluePlaceholder
                                } else {
                                    clueSection(session: session, place: place)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.horizontal, WATheme.pagePadding)
                        .padding(.top, 6)
                        .padding(.bottom, 16)
                        .frame(maxWidth: WATheme.contentMaxWidth, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    } else {
                        VStack(alignment: .leading, spacing: 0) {
                            if isDriveSegment {
                                // 开车段：不画迷雾路径、不给线索 —— 还没到该看线索的时候
                                driveSection(session: session)
                                    .padding(.horizontal, WATheme.pagePadding)
                                    .padding(.top, 6)
                            } else {
                                // 转向横幅压在导航地图上方：主提示先进眼睛，再看地图
                                if currentRouteProgress != nil {
                                    maneuverBanner(remaining: navigationRemainingMeters(session: session))
                                        .padding(.horizontal, WATheme.pagePadding)
                                        .padding(.bottom, 10)
                                }
                                mapSection(session: session)
                                    .frame(height: mapHeight(for: geo.size.height))
                            }

                            VStack(alignment: .leading, spacing: 16) {
                                if authorization.isBlocked && !choseDemo {
                                    permissionBanner
                                }

                                if isRoamQuest, !isDriveSegment {
                                    roamParkedBanner
                                }

                                distanceSection(session: session)

                                if isDriveSegment {
                                    lockedCluePlaceholder
                                } else {
                                    clueSection(session: session, place: place)
                                }
                            }
                            .padding(.horizontal, WATheme.pagePadding)
                            .padding(.top, 12)
                            .padding(.bottom, 16)
                        }
                    }
                }

                actionBar
                    .frame(maxWidth: WATheme.contentMaxWidth)
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 8)
                    .padding(.bottom, 10)
                    .background(
                        // 顶部 18pt 渐隐：滚动内容被按钮区遮住时自然淡出，而不是硬切一刀
                        VStack(spacing: 0) {
                            LinearGradient(
                                colors: [WATheme.cream.opacity(0), WATheme.cream],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                            .frame(height: 18)
                            Rectangle().fill(WATheme.cream)
                        }
                        .ignoresSafeArea(edges: .bottom)
                    )
            }
        }
    }

    // MARK: 顶栏

    private func topBar(session: QuestSession) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(isDriveSegment ? "远程漫游 · 开车段" : (isRoamQuest ? "远程漫游 · 步行段" : "盲盒进行中"))
                    .font(.system(size: 12, weight: .semibold))
                    .tracking(1.2)
                    .foregroundStyle(WATheme.amberDeep)

                TimelineView(.periodic(from: Date(), by: 1)) { context in
                    Text(WAFormat.clock(seconds: elapsedSeconds(at: context.date, session: session)))
                        .font(WATheme.body(15))
                        .monospacedDigit()
                        .foregroundStyle(WATheme.ink)
                }
            }

            Spacer(minLength: 0)

            Button(action: togglePause) {
                HStack(spacing: 4) {
                    Image(systemName: isPaused ? "play.fill" : "pause.fill")
                        .font(.system(size: 12, weight: .semibold))
                    Text(isPaused ? "继续" : "暂停")
                        .font(WATheme.caption(11))
                }
                .foregroundStyle(WATheme.ink2)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(WATheme.paper2)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(WATheme.line, lineWidth: 1))
            }
            .buttonStyle(WAPressEffectStyle())

            WAIconButton(systemName: "xmark", action: onClose)
        }
    }

    // MARK: 定位状态（真实定位在跑时给明确反馈，避免用户误以为是演示）

    private var locationStatusRow: some View {
        HStack(spacing: 8) {
            HStack(spacing: 5) {
                Circle()
                    .fill(locationStatusColor)
                    .frame(width: 6, height: 6)
                Text(locationStatusText)
                    .font(WATheme.caption(11))
                    .foregroundStyle(WATheme.ink2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(WATheme.paper)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(WATheme.line, lineWidth: 1))

            // 来源标签：真实地标 / 编辑精选 / 演示（只标来源，不泄露地点信息）
            HStack(spacing: 4) {
                Image(systemName: questSourceIcon)
                    .font(.system(size: 11, weight: .semibold))
                Text(questSourceLabel)
                    .font(.system(size: 11.5, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(questSourceTint)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(questSourceTint.opacity(0.10))
            .clipShape(Capsule())
            .overlay(Capsule().stroke(questSourceTint.opacity(0.30), lineWidth: 1))

            Spacer(minLength: 0)

            if authorization.isBlocked && locationMode == .demo {
                Button("去设置", action: openSettings)
                    .font(WATheme.caption(11))
                    .foregroundStyle(WATheme.amberDeep)
            } else if locationMode == .demo, liveService != nil, choseDemo || fixTimedOut {
                Button(fixTimedOut ? "重试定位" : "用实时定位继续", action: retryLocating)
                    .font(WATheme.caption(11))
                    .foregroundStyle(WATheme.amberDeep)
            } else if locationMode == .tracking {
                Text("GPS")
                    .font(.system(size: 11, weight: .bold))
                    .tracking(0.8)
                    .foregroundStyle(WATheme.teal)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(WATheme.teal.opacity(0.10))
                    .clipShape(Capsule())
            }
        }
    }

    private var locationStatusColor: Color {
        switch locationMode {
        case .tracking: return WATheme.teal
        case .waiting: return WATheme.amber
        case .demo: return authorization.isBlocked ? WATheme.ember : WATheme.ink3
        }
    }

    private var locationStatusText: String {
        switch locationMode {
        case .tracking:
            if let accuracy = lastReading?.horizontalAccuracy, accuracy > 35 {
                return "实时定位 · 信号弱（±\(Int(accuracy.rounded())) 米）"
            }
            return "实时定位 · 已连接"
        case .waiting:
            return locatingIssue.map { "正在获取定位 · \($0)" } ?? "正在获取定位…"
        case .demo:
            if authorization.isBlocked { return "未开定位权限 · 演示模式" }
            if choseDemo { return "演示模式 · 模拟步行" }
            if fixTimedOut { return "没拿到定位 · 已切演示模式" }
            return "演示模式 · 该盲盒没有真实目的地"
        }
    }

    // MARK: 来源标签（真实地标 / 编辑精选 / 演示）

    private var questSourceLabel: String {
        switch store.currentPlace?.source ?? "catalog" {
        case "curated": return "编辑精选"
        case "catalog": return "演示"
        default: return "真实地标"
        }
    }

    private var questSourceIcon: String {
        switch store.currentPlace?.source ?? "catalog" {
        case "curated": return "sparkles"
        case "catalog": return "theatermasks"
        default: return "mappin.and.ellipse"
        }
    }

    private var questSourceTint: Color {
        switch store.currentPlace?.source ?? "catalog" {
        case "curated": return WATheme.amberDeep
        case "catalog": return WATheme.ink3
        default: return WATheme.teal
        }
    }

    /// 抽到「编辑精选」时的短提示（2.6s 淡出；不包含任何地点名）
    private var curatedNotice: some View {
        VStack(spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: "sparkles")
                    .font(.system(size: 12, weight: .semibold))
                Text("这是编辑精选的地点")
                    .font(.system(size: 13, weight: .semibold))
            }
            Text("终点仍然保密。到了才知道是哪里。")
                .font(.system(size: 12))
                .foregroundStyle(WATheme.cream.opacity(0.68))
        }
        .foregroundStyle(WATheme.cream)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(WATheme.ink.opacity(0.90))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(WATheme.amber.opacity(0.38), lineWidth: 1)
        )
        .shadow(color: WATheme.ink.opacity(0.22), radius: 18, x: 0, y: 10)
        .frame(maxHeight: .infinity, alignment: .top)
        .padding(.top, 96)
        .transition(.opacity)
        .accessibilityLabel("这是编辑精选的地点，终点仍然保密")
    }

    // MARK: 远程漫游（开车段）

    /// 开车段面板：只有「还有多远 / 怎么过去 / 到哪停车」，不给线索也不画路。
    /// 理由：这一段不是散步，画迷雾路径会让人误以为已经可以开始找线索。
    private func driveSection(session: QuestSession) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "car.fill")
                    .font(.subheadline.weight(.semibold))
                Text("远程漫游 · 先开车过去")
                    .font(.subheadline.weight(.semibold))
                Spacer(minLength: 0)
                Text("目的地保密")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(driveDistanceText(session))
                    .font(.system(size: 40, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                Text("到停车圈")
                    .font(.subheadline)
                    .foregroundStyle(WATheme.ink2)
            }

            Text("开到目的地 1 公里内找个地方停车，剩下的路再走过去。不会告诉你终点具体在哪。")
                .font(.footnote)
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            if !canMarkParked {
                Text("还有 \(driveDistanceText(session))，进到 2 公里内就能点「已停车」；GPS 飘了也可以手动确认。")
                    .font(.caption)
                    .foregroundStyle(WATheme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack(spacing: 10) {
                Button {
                    openParkingNavigation()
                } label: {
                    Label("导航到附近", systemImage: "map")
                        .font(.subheadline.weight(.medium))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)

                Button {
                    // 进了停车圈直接切；还没到则要求确认一次（停车场 GPS 常飘，不能只信距离）
                    if canMarkParked {
                        markParked()
                    } else {
                        confirmParkedFar = true
                    }
                } label: {
                    Text("已停车")
                        .font(.subheadline.weight(.medium))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
    }

    /// 进停车圈后的提示条
    private var roamParkedBanner: some View {
        Label(parkingBannerText, systemImage: inParkingZone ? "figure.walk" : "parkingsign")
            .font(.footnote.weight(.medium))
            .foregroundStyle(WATheme.teal)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(WATheme.teal.opacity(0.10))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private var parkingBannerText: String {
        if inParkingZone {
            return "已进入停车圈 · 开始步行探索，线索按距离解锁"
        }
        return "已按「已停车」处理 · 还有 \(distanceText(meters: store.session?.remainingMeters ?? 0)) 走到停车圈"
    }

    /// 开车段不显示线索：给一个说明，而不是空着
    private var lockedCluePlaceholder: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("线索")
                .font(.headline)
            Text("进入停车圈后才会解锁。现在看线索，你也找不准。")
                .font(.footnote)
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
    }

    private func driveDistanceText(_ session: QuestSession) -> String {
        distanceText(meters: session.remainingMeters)
    }

    /// 米 / 公里共用一套写法：漫游里 1 公里以上一律读「X.X 公里」
    private func distanceText(meters: Int) -> String {
        let value = Double(meters)
        if value >= 1000 {
            return String(format: "%.1f 公里", value / 1000)
        }
        return "\(Int(value.rounded())) 米"
    }

    /// 用系统地图导航到「停车点」（目的地 1 公里外的随机落点，不泄露终点）
    private func openParkingNavigation() {
        guard let point = parkingPoint else { return }
        var components = URLComponents(string: "http://maps.apple.com/")
        components?.queryItems = [
            URLQueryItem(name: "daddr", value: String(format: "%.6f,%.6f", point.latitude, point.longitude)),
            URLQueryItem(name: "dirflg", value: "d"),
            URLQueryItem(name: "q", value: "目的地附近")
        ]
        if let url = components?.url { openURL(url) }
        WAHaptics.light()
    }

    /// 用户说「已停车」：把剩余距离压到停车圈边缘，从此进入步行段。
    /// 这是一个诚实的越权：我们无法判断他到底停在哪，但按「1 公里」处理，
    /// 后面的线索仍然要他走完最后一段才会解锁。
    private func markParked() {
        guard canMarkParked else { return }
        // 只切换「段」，不动距离：
        // 以前这里把剩余距离直接压到 1 公里，等于篡改了 GPS —— 如果用户其实停得远，
        // 后面的线索会在错误的位置解锁。现在老老实实保留真实剩余距离。
        parkedOverride = true
        if !isParkingZoneReached {
            WAHaptics.medium()
        }
        refreshMode()
    }

    /// 真实剩余距离是否已经进到停车圈里（只看距离，不看手动标记）
    private var isParkingZoneReached: Bool { inParkingZone }

    // MARK: 抽象地图

    private func mapSection(session: QuestSession) -> some View {
        ZStack(alignment: .topLeading) {
            // 真实地点 + 有真实坐标 → 步行导航地图（不画终点）；演示模式才用抽象地图
            if session.target != nil, PlaceSource.isReal(store.currentPlace?.source) {
                FogPathView(
                    route: route,
                    here: currentPoint,
                    heading: mapHeading,
                    northUp: !mapFollowsHeading,
                    onToggleOrientation: {
                        mapFollowsHeading.toggle()
                    }
                )
            } else {
                JourneyMapView(
                    progress: session.progress,
                    remainingMeters: session.remainingMeters
                )
                mapCaption(session: session)
            }
        }
    }

    /// 当前定位点（真实 GPS 优先；预览/演示模式用 store 里最近一次定位）
    private var currentPoint: GeoPoint? {
        lastReading?.origin ?? store.lastKnownOrigin
    }

    private var currentRouteProgress: RouteProgress? {
        guard let route, let currentPoint else { return nil }
        return RouteMath.progress(route: route, here: currentPoint)
    }

    private var upcomingManeuver: (maneuver: RouteManeuver, distance: Int)? {
        guard let progress = currentRouteProgress else { return nil }
        let next = route?.maneuvers.first {
            $0.direction != "start" && $0.direction != "arrive" &&
                $0.cumulative + 8 >= progress.walked
        }
        guard let next else { return nil }
        return (next, max(0, Int((next.cumulative - progress.walked).rounded())))
    }

    private func navigationRemainingMeters(session: QuestSession) -> Int {
        guard let progress = currentRouteProgress else { return session.remainingMeters }
        return max(0, Int(progress.remaining.rounded()))
    }

    private func navigationArrow(for direction: String) -> String {
        switch direction {
        case "left", "sharp-left": return "arrow.turn.up.left"
        case "slight-left": return "arrow.turn.up.left"
        case "right", "sharp-right": return "arrow.turn.up.right"
        case "slight-right": return "arrow.turn.up.right"
        case "uturn": return "arrow.uturn.backward"
        case "roundabout": return "arrow.clockwise"
        default: return "arrow.up"
        }
    }

    /// 拿到真实目的地后拉一次步行路线；失败不影响旅程（只显示「正在规划路径」）。
    /// 当前定位明显偏离已有路线时也会重算。
    private func loadRouteIfNeeded() {
        // 开车段不规划步行路线：20 公里的 pedestrian 路线既慢又会把终点形状拼出来
        guard !isDriveSegment else { return }
        guard locationMode == .demo || lastReading?.origin != nil else { return }
        guard let target = store.session?.target, let here = currentPoint else { return }
        if routeTarget == target {
            if let route {
                let progress = RouteMath.progress(route: route, here: here)
                let accuracy = lastReading?.horizontalAccuracy ?? 0
                if abs(progress.lateral) <= max(45, accuracy * 1.5) { return }
            } else if Date().timeIntervalSince(routeRequestedAt) < 20 {
                return
            }
            if Date().timeIntervalSince(routeRequestedAt) < 12 { return }
        }
        routeTarget = target
        routeRequestOrigin = here
        routeRequestedAt = Date()
        route = nil
        Task { @MainActor in
            let fetched = await RouteService.shared.walkingRoute(from: here, to: target)
            guard routeTarget == target, routeRequestOrigin == here else { return }
            route = fetched
            // 截图走查：`WA_START_AT=<米>` 把模拟定位沿路线前移，用来核对转向提示 / 已走进度
            if let fetched,
               ProcessInfo.processInfo.environment["WA_PREVIEW"] == "parity",
               let raw = ProcessInfo.processInfo.environment["WA_START_AT"],
               let meters = Double(raw), meters > 0 {
                let along = min(meters, max(0, fetched.distanceMeters - 40))
                let ahead = RouteMath.point(atAlong: along, route: fetched)
                store.lastKnownOrigin = ahead
                lastReading = LocationReading(
                    origin: ahead,
                    remainingMeters: fetched.distanceMeters - along,
                    bearingDegrees: store.session?.currentBearing,
                    headingDegrees: lastReading?.headingDegrees,
                    headingAccuracy: lastReading?.headingAccuracy,
                    horizontalAccuracy: 8
                )
            }
            if ProcessInfo.processInfo.environment["WA_DEBUG_POI"] == "1" {
                if let fetched {
                    let first = fetched.points.first ?? here
                    let last = fetched.points.last ?? target
                    print("[route] n=\(fetched.points.count) dist=\(Int(fetched.distanceMeters)) first=\(first.latitude),\(first.longitude) last=\(last.latitude),\(last.longitude) here=\(here.latitude),\(here.longitude) target=\(target.latitude),\(target.longitude)")
                } else {
                    print("[route] nil")
                }
            }
        }
    }

    /// The primary direction arrow follows the next road segment when route-matched,
    /// otherwise it explicitly falls back to the straight bearing to the destination.
    private func routeBearingForGuidance() -> Double? {
        guard let route, let here = currentPoint else { return nil }
        let progress = RouteMath.progress(route: route, here: here)
        let accuracy = lastReading?.horizontalAccuracy ?? 0
        guard abs(progress.lateral) <= max(45, accuracy * 1.5) else { return nil }
        return progress.bearing
    }

    private func guidanceBearing(session: QuestSession) -> Double? {
        routeBearingForGuidance() ?? session.currentBearing
    }

    /// 距离下一条线索还差多少米（没有未解锁线索时 nil）
    private func nextClueGapMeters(in session: QuestSession) -> Int? {
        guard session.unlockedHintCount < QuestSession.hintThresholds.count else { return nil }
        let threshold = QuestSession.hintThresholds[session.unlockedHintCount]
        return max(0, session.remainingMeters - threshold)
    }

    /// 这一趟是不是「远程漫游」：优先看会话自己记的范围（抽盒时选定），
    /// 旧会话没有这个字段时再按里程兜底推断。
    private var isRoamQuest: Bool {
        guard let session = store.session else { return false }
        if session.scope == .roam { return true }
        return ExploreScope.isRoamJourney(totalMeters: session.totalMeters)
    }

    /// 已进入停车圈（目的地 1 公里内）—— 从这里开始才算真正的步行探索
    private var inParkingZone: Bool {
        Double(store.session?.remainingMeters ?? 0) <= ExploreScope.parkingRadiusMeters
    }

    /// 漫游旅程当前处于「开车段」——开车段不给线索、不画迷雾路径。
    /// 判定顺序：进了停车圈 → 步行段；手动点过「已停车」→ 步行段，
    /// 但之后又把车开出去（超过 3.5 公里）→ 自动退回开车段。
    private var isDriveSegment: Bool {
        guard isRoamQuest else { return false }
        // 真进了停车圈：一律按步行段
        if inParkingZone { return false }
        // 手动点过「已停车」：按步行段，直到又把车开回 3.5 公里外
        if parkedOverride {
            let remaining = Double(store.session?.remainingMeters ?? 0)
            return remaining > ExploreScope.driveResumeMeters
        }
        return true
    }

    /// 允许手动标记「已停车」的距离上限：停车圈 1 公里 + 一点 GPS / 停车场误差
    private var canMarkParked: Bool {
        guard isRoamQuest, !parkedOverride else { return false }
        return Double(store.session?.remainingMeters ?? 0) <= ExploreScope.parkingToleranceMeters
    }

    /// 开车阶段的导航点：距离目的地 1 公里、方向随机的落点。
    /// 这样用户能「导航到附近」，但看不到终点到底在哪 —— 保密和可用性都保住。
    private var parkingPoint: GeoPoint? {
        guard let session = store.session, let target = session.target else { return nil }
        var generator = SeededGenerator(seed: UInt64(bitPattern: Int64(session.id.hashValue)))
        let bearing = Double(Int.random(in: 0..<360, using: &generator))
        return GeoMath.offset(
            from: target,
            meters: ExploreScope.parkingRadiusMeters * 0.9,
            bearingDegrees: bearing
        )
    }

    /// 地图可以拿来旋转的朝向。
    /// 与箭头用的 `usableHeading` 分开：地图只要「大致方向对」就能转，
    /// 卡 25° 精度会让很多真机永远停在「路线朝上」（真机实测罗盘精度常年 30–90°）。
    /// 只有明确无效（< 0）才丢弃。
    private var mapHeading: Double? {
        guard let reading = lastReading, let raw = reading.headingDegrees, raw >= 0 else { return nil }
        if let accuracy = reading.headingAccuracy, accuracy < 0 { return nil }
        return smoothedHeading ?? raw
    }

    /// 箭头用的朝向：精度太差时宁可不转，也别把箭头指错方向
    private var usableHeading: Double? {
        guard let heading = mapHeading else { return nil }
        if let accuracy = lastReading?.headingAccuracy, accuracy > 45 { return nil }
        return heading
    }

    /// 角度低通：处理 0/360 跨越，把罗盘跳变磨平
    private func smoothHeading(_ fresh: Double?) {
        guard let fresh, fresh >= 0 else { return }
        guard let current = smoothedHeading else {
            smoothedHeading = fresh
            return
        }
        var delta = fresh - current
        while delta > 180 { delta -= 360 }
        while delta < -180 { delta += 360 }
        // 一次只跟 35%：既跟得上转身，又不会让画布抖成一团
        smoothedHeading = (current + delta * 0.35 + 360).truncatingRemainder(dividingBy: 360)
    }

    /// 抽象地图上的「目的地保密中」胶囊（真实地图自带，不重复画）
    private func mapCaption(session: QuestSession) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "eye.slash")
                .font(.system(size: 11, weight: .semibold))
            Text("目的地保密中 · 还有 \(distanceText(meters: session.remainingMeters))")
                .font(.system(size: 12, weight: .medium))
                .italic()
        }
        .foregroundStyle(WATheme.ink2)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(WATheme.cream.opacity(0.88))
        .clipShape(Capsule())
        .overlay(Capsule().stroke(WATheme.line, lineWidth: 1))
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // MARK: 距离 / 导航面板

    /// 转向横幅（主流步行导航放在地图上方的主提示）
    @ViewBuilder
    private func maneuverBanner(remaining: Int) -> some View {
        let next = upcomingManeuver
        let isNow = (next?.distance ?? 999) <= 15
        HStack(spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(isNow ? WATheme.amberDeep : WATheme.amberSoft)
                    .frame(width: 52, height: 52)
                Image(systemName: next.map { navigationArrow(for: $0.maneuver.direction) } ?? "figure.walk")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(isNow ? .white : WATheme.amberDeep)
            }

            VStack(alignment: .leading, spacing: 3) {
                Text(maneuverHeadline(next, remaining: remaining))
                    .font(.system(size: 21, weight: .semibold))
                    .foregroundStyle(WATheme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                Text(maneuverDetail(next, remaining: remaining))
                    .font(WATheme.caption(12.5))
                    .foregroundStyle(WATheme.ink2)
                    .lineLimit(1)
            }

            Spacer(minLength: 0)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isNow ? WATheme.amberSoft : WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(isNow ? WATheme.amberDeep.opacity(0.35) : WATheme.line, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
    }

    private func distanceSection(session: QuestSession) -> some View {
        let progress = currentRouteProgress
        let remaining = navigationRemainingMeters(session: session)
        let walked = Int(progress?.walked.rounded() ?? Double(session.totalMeters - session.remainingMeters))
        let total = route.map { Int($0.distanceMeters.rounded()) } ?? session.totalMeters
        let useKilometers = isRoamQuest || remaining >= 1000
        let hasRoute = progress != nil
        let minutes = max(1, Int((Double(remaining) / 75).rounded()))
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if useKilometers {
                    Text(String(format: "%.1f", Double(remaining) / 1000))
                        .font(WATheme.display(30))
                        .monospacedDigit()
                        .foregroundStyle(WATheme.ink)
                    Text("公里")
                        .font(WATheme.title(18))
                        .foregroundStyle(WATheme.ink2)
                } else {
                    Text("\(remaining)")
                        .font(WATheme.display(30))
                        .monospacedDigit()
                        .foregroundStyle(WATheme.ink)
                    Text("米")
                        .font(WATheme.title(18))
                        .foregroundStyle(WATheme.ink2)
                }

                Spacer(minLength: 8)

                if !hasRoute {
                    // 没有路线时才退回「目的地相对你」的箭头
                    directionArrowView(session: session)
                }
            }

            if hasRoute {
                Text("步行 \(minutes) 分钟 · 约 \(arrivalClock(minutes: minutes)) 到")
                    .font(WATheme.body(14))
                    .foregroundStyle(WATheme.ink2)
            } else {
                Text(directionDescription(session: session))
                    .font(WATheme.body(14))
                    .foregroundStyle(WATheme.ink2)

                if locationMode == .tracking {
                    Text("距离为直线距离 · 暂无可靠步行路线时箭头指向目的地")
                        .font(WATheme.caption(10))
                        .foregroundStyle(WATheme.ink3)
                }
            }

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(WATheme.line)
                    Capsule()
                        .fill(WATheme.amber)
                        .frame(width: max(0, geo.size.width * CGFloat(
                            progress.map { min(1, $0.walked / max(1, route?.distanceMeters ?? 1)) }
                                ?? session.progress
                        )))
                }
            }
            .frame(height: 5)

            if hasRoute {
                Text("已走 \(distanceText(meters: walked)) · 路线全长 \(distanceText(meters: total))")
                    .font(WATheme.caption(11))
                    .foregroundStyle(WATheme.ink3)
            } else if useKilometers {
                Text("已走 \(distanceText(meters: session.totalMeters - session.remainingMeters)) · 共 \(distanceText(meters: session.totalMeters))")
                    .font(WATheme.caption(11))
                    .foregroundStyle(WATheme.ink3)
            } else {
                Text("已走 \(session.totalMeters - session.remainingMeters) 米 · 共 \(session.totalMeters) 米")
                    .font(WATheme.caption(11))
                    .foregroundStyle(WATheme.ink3)
            }
        }
    }

    /// 预计到达时刻（`22:58`）。用户看导航时最先想知道的是「我几点能到」。
    private func arrivalClock(minutes: Int) -> String {
        let date = Date().addingTimeInterval(Double(minutes) * 60)
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    /// 主文案：`50 米后左拐` / `现在左拐` / `继续直行`
    private func maneuverHeadline(_ next: (maneuver: RouteManeuver, distance: Int)?, remaining: Int) -> String {
        guard let next else {
            return remaining < 60 ? "就在附近，抬头看看周围" : "沿步行路线继续走"
        }
        let label = next.maneuver.label
        if next.distance <= 12 { return "现在\(label)" }
        if next.maneuver.direction == "straight" { return "继续直行" }
        return "\(next.distance) 米后\(label)"
    }

    /// 副文案：直行段说还有多远，转弯前提醒路口
    private func maneuverDetail(_ next: (maneuver: RouteManeuver, distance: Int)?, remaining: Int) -> String {
        guard let next else {
            return remaining < 60 ? "到了就揭晓" : "跟着蓝色路线走"
        }
        if next.maneuver.direction == "straight" {
            return "沿当前方向走 \(next.distance) 米"
        }
        if next.distance <= 12 { return "拐过去继续走" }
        if next.distance <= 45 { return "留意路口，准备转向" }
        return "沿当前方向继续走"
    }

    /// 真实定位 + 有手机朝向 → 相对方向（bearing - heading）；否则退回绝对/演示箭头。
    /// Prefer the route's next segment so the arrow cannot contradict the drawn walking route.
    private func directionArrow(session: QuestSession) -> String {
        guard let bearing = guidanceBearing(session: session) else { return session.arrowSymbol }
        if locationMode == .tracking,
           let heading = usableHeading {
            return GeoMath.arrow(bearing - heading)
        }
        return GeoMath.arrow(bearing)
    }

    @ViewBuilder
    private func directionArrowView(session: QuestSession) -> some View {
        Text(directionArrow(session: session))
            .font(.system(size: 34, weight: .semibold))
            .foregroundStyle(WATheme.amberDeep)
            .animation(reduceMotion ? nil : WAAnimation.quick, value: directionArrow(session: session))
            .accessibilityLabel(directionAccessibilityLabel(session: session))
    }

    /// VoiceOver：把箭头翻译成可以听懂的方位
    private func directionAccessibilityLabel(session: QuestSession) -> String {
        guard let bearing = guidanceBearing(session: session) else {
            return "方向指示 \(session.arrowSymbol)"
        }
        if locationMode == .tracking,
           let heading = usableHeading {
            let relative = (bearing - heading + 720).truncatingRemainder(dividingBy: 360)
            let relativeCopy: String
            switch relative {
            case 337.5..., 0..<22.5: relativeCopy = "正前方"
            case 22.5..<67.5: relativeCopy = "右前方"
            case 67.5..<112.5: relativeCopy = "右边"
            case 112.5..<157.5: relativeCopy = "右后方"
            case 157.5..<202.5: relativeCopy = "后方"
            case 202.5..<247.5: relativeCopy = "左后方"
            case 247.5..<292.5: relativeCopy = "左边"
            default: relativeCopy = "左前方"
            }
            let subject = routeBearingForGuidance() == nil ? "目的地" : "路线下一段"
            return "\(subject)在\(relativeCopy)，地理方向\(GeoMath.compassLabel(bearing))"
        }
        let subject = routeBearingForGuidance() == nil ? "目的地直线方位" : "路线下一段方向"
        return "\(subject)：\(GeoMath.compassLabel(bearing))"
    }

    private func directionDescription(session: QuestSession) -> String {
        guard let bearing = guidanceBearing(session: session) else { return session.compassCopy }
        if routeBearingForGuidance() != nil {
            return "沿步行路线下一段朝\(GeoMath.compassLabel(bearing))方向"
        }
        return "目的地直线方向：往\(GeoMath.compassLabel(bearing))"
    }

    // MARK: 权限降级卡

    private var permissionBanner: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "location.slash")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(WATheme.ember)
                Text("开启定位权限才能真实散步")
                    .font(WATheme.title(14))
                    .foregroundStyle(WATheme.ink)
            }

            Text("系统设置 → 步迷 → 位置 → 选「使用 App 期间」。开启后回来，这里会自动切回真实定位。")
                .font(WATheme.caption(12))
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 10) {
                Button(action: openSettings) {
                    Text("去设置")
                        .font(WATheme.caption(12))
                        .foregroundStyle(WATheme.paper)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(WATheme.amberDeep)
                        .clipShape(Capsule())
                }
                .buttonStyle(WAPressEffectStyle())

                Button(action: switchToDemo) {
                    Text("用演示模式继续")
                        .font(WATheme.caption(12))
                        .foregroundStyle(WATheme.ink2)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(WATheme.paper2)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(WATheme.line, lineWidth: 1))
                }
                .buttonStyle(WAPressEffectStyle())

                Spacer(minLength: 0)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(WATheme.ember.opacity(0.3), lineWidth: 1)
        )
    }

    // MARK: 三阶线索时间线

    private func clueSection(session: QuestSession, place: Place) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("线索")
                    .font(WATheme.title(17))
                    .foregroundStyle(WATheme.ink)
                Text("\(min(session.unlockedHintCount, 3))/3")
                    .font(WATheme.caption(12))
                    .foregroundStyle(WATheme.ink3)
                Spacer(minLength: 0)
            }

            ZStack(alignment: .leading) {
                Rectangle()
                    .fill(WATheme.line)
                    .frame(width: 1)
                    .padding(.leading, 12)
                    .padding(.vertical, 20)

                VStack(spacing: 12) {
                    ForEach(0..<3, id: \.self) { index in
                        clueRow(index: index, session: session, place: place)
                    }
                }
            }
        }
    }

    private func clueRow(index: Int, session: QuestSession, place: Place) -> some View {
        let unlocked = index < session.unlockedHintCount
        let hint = index < place.hints.count ? place.hints[index] : ""

        return HStack(alignment: .top, spacing: 12) {
            clueIndicator(index: index, unlocked: unlocked)

            if unlocked {
                HStack(alignment: .top, spacing: 8) {
                    Text(hint)
                        .font(WATheme.body(14))
                        .foregroundStyle(WATheme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(WATheme.paper)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(WATheme.line, lineWidth: 1)
                )
                .shadow(color: WATheme.ink.opacity(0.06), radius: 10, x: 0, y: 6)
            } else {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "lock.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(WATheme.ink3)
                    Text(lockedCopy(index: index, session: session))
                        .font(WATheme.caption(13))
                        .foregroundStyle(WATheme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(WATheme.paper2.opacity(0.55))
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(
                            WATheme.line,
                            style: StrokeStyle(lineWidth: 1.2, dash: [5, 5])
                        )
                )
            }
        }
    }

    private func clueIndicator(index: Int, unlocked: Bool) -> some View {
        ZStack {
            Circle()
                .fill(unlocked ? WATheme.teal.opacity(0.16) : WATheme.paper2)
            Circle()
                .stroke(unlocked ? WATheme.teal.opacity(0.4) : WATheme.line, lineWidth: 1)
            if unlocked {
                Image(systemName: "checkmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(WATheme.teal)
            } else {
                Text("\(index + 1)")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(WATheme.ink3)
            }
        }
        .frame(width: 26, height: 26)
    }

    /// 待解锁文案：第一条未解锁的线索显示动态距离，更后面的显示「到了你就知道」
    private func lockedCopy(index: Int, session: QuestSession) -> String {
        guard index == session.unlockedHintCount,
              index < QuestSession.hintThresholds.count else {
            return "到了你就知道"
        }
        if currentRouteProgress != nil {
            return "靠近后解锁第\(WAFormat.chineseIndex(index))条线索"
        }
        let threshold = QuestSession.hintThresholds[index]
        let gap = max(0, session.remainingMeters - threshold)
        return "再走 \(gap) 米，解锁第\(WAFormat.chineseIndex(index))条线索"
    }

    // MARK: 底部操作

    private var actionBar: some View {
        VStack(spacing: 8) {
            switch locationMode {
            case .tracking:
                // 真实定位在跑：主按钮只剩「我到了」，避免「模拟步行」误导
                WAPrimaryButton(
                    title: "我到了",
                    icon: "flag.checkered",
                    action: arriveNow
                )
                .disabled(isPaused)
                .opacity(isPaused ? 0.55 : 1)

                HStack(spacing: 12) {
                    if !isDriveSegment {
                        Button {
                            showBurySurprise = true
                            WAHaptics.light()
                        } label: {
                            Label("顺路埋一个", systemImage: "sparkles")
                                .font(WATheme.caption(12))
                                .foregroundStyle(WATheme.amberDeep)
                                .padding(.vertical, 6)
                        }
                        .buttonStyle(.plain)
                    }

                    Button(action: retryLocating) {
                        Text("位置没动？重新获取定位")
                            .font(WATheme.caption(12))
                            .foregroundStyle(WATheme.ink3)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.plain)
                }
                .frame(maxWidth: .infinity)

            case .waiting:
                // 还在等第一个定位点：先别让用户按「模拟步行」，给出明确等待态
                WAPrimaryButton(
                    title: "正在获取定位…",
                    icon: "location",
                    action: retryLocating
                )
                .disabled(true)
                .opacity(0.55)

                WASecondaryButton(title: "先用演示模式继续", height: 44, action: switchToDemo)

            case .demo:
                // 漫游的开车段：按 1 公里一步，50 米一步没法把 20 公里走完
                WAPrimaryButton(
                    title: isDriveSegment ? "模拟开车 +1km" : "模拟步行 +50m",
                    icon: isDriveSegment ? "car.fill" : "figure.walk",
                    caption: "演示",
                    action: isDriveSegment ? simulateDrive : simulateWalk
                )
                .disabled(isPaused)
                .opacity(isPaused ? 0.55 : 1)

                HStack(spacing: 8) {
                    WASecondaryButton(title: "我到了", height: 44, action: arriveNow)
                    if !isDriveSegment {
                        Button {
                            showBurySurprise = true
                            WAHaptics.light()
                        } label: {
                            Label("顺路埋", systemImage: "sparkles")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(WATheme.amberDeep)
                                .padding(.horizontal, 14)
                                .frame(height: 44)
                                .background(WATheme.paper)
                                .clipShape(Capsule())
                                .overlay {
                                    Capsule().strokeBorder(WATheme.line, lineWidth: 1)
                                }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .fullScreenCover(isPresented: $showBurySurprise) {
            BurySurpriseView(
                store: store,
                onClose: { showBurySurprise = false }
            )
        }
    }

    // MARK: 到达闪屏与 10 米到达拍照打卡对话框

    private var arrivalOverlay: some View {
        ZStack {
            WATheme.ink.opacity(0.94).ignoresSafeArea()

            VStack(spacing: 14) {
                Text("到了")
                    .font(WATheme.display(46))
                    .foregroundStyle(WATheme.paper)
                Text("这个地点，只为你亮一次。")
                    .font(WATheme.body(14))
                    .foregroundStyle(WATheme.paper.opacity(0.7))
            }
            .transition(.opacity)
        }
    }

    /// 到达目的地 10 米范围内自动弹出的「拍照打卡」邀请对话框
    private var arrivalDialogOverlay: some View {
        ZStack {
            Color.black.opacity(0.45)
                .ignoresSafeArea()
                .onTapGesture {
                    withAnimation(WAAnimation.quick) {
                        showArrivalDialog = false
                    }
                }

            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 12) {
                    ZStack {
                        Circle()
                            .fill(WATheme.amberSoft)
                            .frame(width: 42, height: 42)
                        Image(systemName: "camera.fill")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(WATheme.amberDeep)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text("已到达目的地 · 10 米范围内")
                            .font(WATheme.caption(11.5))
                            .fontWeight(.semibold)
                            .foregroundStyle(WATheme.amberDeep)
                        Text("到了，拍照打卡吧！")
                            .font(WATheme.title(17))
                            .foregroundStyle(WATheme.ink)
                    }

                    Spacer(minLength: 0)
                }

                Text("你已进入目的地 10 米范围内。现在拍一张现场照片完成打卡验证，即可揭晓盲盒并把这张地点卡收进你的城市图鉴。")
                    .font(WATheme.body(13.5))
                    .foregroundStyle(WATheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)

                WAPrimaryButton(
                    title: "立即拍照打卡",
                    icon: "camera.fill",
                    height: 48,
                    action: confirmArrivalCheckIn
                )

                WASecondaryButton(title: "先看看盲盒卡片", height: 44) {
                    withAnimation(WAAnimation.quick) {
                        showArrivalDialog = false
                    }
                    revealAutoCheckIn = false
                    triggerArrival()
                }

                Button {
                    withAnimation(WAAnimation.quick) {
                        showArrivalDialog = false
                    }
                } label: {
                    Text("稍后再拍")
                        .font(WATheme.caption(12.5))
                        .foregroundStyle(WATheme.ink3)
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                }
                .buttonStyle(.plain)
            }
            .padding(20)
            .frame(maxWidth: 360)
            .background(WATheme.paper)
            .clipShape(RoundedRectangle(cornerRadius: WATheme.panelRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: WATheme.panelRadius, style: .continuous)
                    .stroke(WATheme.line, lineWidth: 1)
            )
            .shadow(color: Color.black.opacity(0.18), radius: 24, x: 0, y: 10)
            .padding(.horizontal, WATheme.pagePadding)
            .transition(.scale(scale: 0.95).combined(with: .opacity))
        }
    }

    // MARK: 空状态

    private var emptyState: some View {
        VStack(spacing: 16) {
            Image(systemName: "shippingbox")
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(WATheme.ink3)

            Text("现在没有正在走的盲盒。")
                .font(WATheme.body(15))
                .foregroundStyle(WATheme.ink2)

            Text("回到今日，开一个吧。")
                .font(WATheme.caption(12))
                .foregroundStyle(WATheme.ink3)

            WASecondaryButton(title: "关闭", action: onClose)
                .frame(maxWidth: 160)
        }
        .padding(28)
    }

    // MARK: 计时

    private func elapsedSeconds(at date: Date, session: QuestSession) -> TimeInterval {
        let pausedNow = pauseStartedAt.map { date.timeIntervalSince($0) } ?? 0
        let total = date.timeIntervalSince(session.startedAt) - pausedDuration - pausedNow
        return max(0, total)
    }

    private func togglePause() {
        if isPaused {
            if let started = pauseStartedAt {
                pausedDuration += Date().timeIntervalSince(started)
            }
            pauseStartedAt = nil
            isPaused = false
            // 暂停结束恢复真实定位
            if locationMode == .waiting || locationMode == .tracking {
                liveService?.start()
            }
        } else {
            pauseStartedAt = Date()
            isPaused = true
            // 暂停时停止真实定位，避免「暂停了但距离还在变」
            liveService?.stop()
        }
        WAHaptics.light()
    }

    // MARK: 演示步行

    private func simulateWalk() {
        guard !isPaused else { return }

        let events = store.advance(byMeters: 50)
        demoService.simulateAdvance(meters: 50)
        demoService.sync(remaining: store.session?.remainingMeters)
        WAHaptics.light()
        handle(events: events)
    }

    /// 演示模式下模拟「开车」：一次 1 公里，把漫游的开车段走完
    private func simulateDrive() {
        guard !isPaused else { return }
        let events = store.advance(byMeters: 1_000)
        demoService.simulateAdvance(meters: 1_000)
        demoService.sync(remaining: store.session?.remainingMeters)
        WAHaptics.light()
        handle(events: events)
    }

    private func arriveNow() {
        _ = store.arriveNow()
        revealAutoCheckIn = false
        triggerArrival()
    }

    private func switchToDemo() {
        choseDemo = true
        fixTimedOut = false
        liveService?.stop()
        demoService.sync(remaining: store.session?.remainingMeters)
        refreshMode()
        WAHaptics.light()
    }

    // MARK: 真实定位

    private func handleAppear() {
        demoService.sync(remaining: store.session?.remainingMeters)

        if isWithinTenMeters() {
            checkArrivalDialogIfNeeded()
        } else if (store.session?.phase == .arrived || store.reveal != nil) && locationMode == .demo {
            triggerArrival()
        }

        // 抽到后台策展点 → 明确提示「编辑精选」（不剧透地点）
        if store.currentPlace?.source == "curated" {
            withAnimation(WAAnimation.regular) {
                curatedNoticeVisible = true
            }
            waAfter(2.6) {
                withAnimation(WAAnimation.regular) {
                    curatedNoticeVisible = false
                }
            }
        }

        // 截图/预览：不弹定位授权，用模拟起点做一条真实路线（`WA_PREVIEW=parity`）
        let preview = ProcessInfo.processInfo.environment["WA_PREVIEW"] ?? ""
        if preview == "parity", let origin = store.lastKnownOrigin {
            // 走查朝向：`SIMCTL_CHILD_WA_HEADING=210` 注入设备朝向，
            // 用来核对「随动转向」与「正北朝上」两种模式的旋转是否正确
            let injected = Double(ProcessInfo.processInfo.environment["WA_HEADING"] ?? "")
            if let injected {
                headingDegrees = injected
                smoothedHeading = injected
            }
            lastReading = LocationReading(
                origin: origin,
                remainingMeters: Double(store.session?.remainingMeters ?? 0),
                bearingDegrees: store.session?.currentBearing,
                headingDegrees: injected,
                headingAccuracy: injected == nil ? nil : 8,
                horizontalAccuracy: 8
            )
            if walkedTrail.isEmpty { walkedTrail = [origin] }
        }

        startLiveLocationIfPossible()
        loadRouteIfNeeded()
        applyAutoArrivePreviewIfNeeded()
    }

    /// 截图自检：`WA_AUTO_ARRIVE=<毫秒>` 时进入旅程后自动触发到达（便于 headless 截揭晓页）。
    private func applyAutoArrivePreviewIfNeeded() {
        let env = ProcessInfo.processInfo.environment
        guard let raw = env["WA_AUTO_ARRIVE"], let milliseconds = Double(raw), milliseconds >= 0 else {
            return
        }
        waAfter(milliseconds / 1000.0) {
            guard store.session?.phase == .walking else { return }
            _ = store.arriveNow()
            revealAutoCheckIn = false
            triggerArrival()
        }
    }

    private func handleDisappear() {
        liveService?.stop()
    }

    /// 启动真实定位：只要有在走的会话就请求权限（首次进入弹系统授权），
    /// 同时把定位点缓存进 store，下一次抽盒 `startQuest()` 就能直接生成真实目的地。
    /// - 有真实目的地 / 还没有目的地的会话（抽盒时没拿到定位）→ 真实模式
    /// - 截图/演示走查默认留在演示模式，避免系统权限弹窗打断截图；
    ///   `WA_PREVIEW=live` 或 `WA_LIVE_GPS=1` 时走真实定位（模拟器自检用）。
    private func startLiveLocationIfPossible() {
        guard let session = store.session, session.phase != .collected else {
            refreshMode()
            return
        }

        let env = ProcessInfo.processInfo.environment
        let preview = env["WA_PREVIEW"] ?? ""
        let forceLive = env["WA_LIVE_GPS"] == "1" || preview == "live"
        if preview == "parity" {
            // 截图走查：用合成定位走真实路线，不弹系统授权
            refreshMode()
            return
        }
        guard preview.isEmpty || forceLive else {
            // 截图/走查：不弹系统定位授权，直接用演示步行（来源标签仍然准确）
            choseDemo = true
            refreshMode()
            return
        }

        canAdoptTarget = session.target == nil

        let service = liveService ?? makeLiveService()
        liveService = service
        attachCallbacks(to: service)
        service.target = store.session?.target
        authorization = service.authorizationStatus
        service.start()
        authorization = service.authorizationStatus
        refreshMode()

        // 8 秒还没拿到第一个定位点 → 给出可用的演示兜底（不自动切，先提示）
        waAfter(8) {
            guard lastReading == nil,
                  !choseDemo,
                  !authorization.isBlocked,
                  store.session?.phase == .walking else { return }
            fixTimedOut = true
            refreshMode()
        }
    }

    private func makeLiveService() -> LiveLocationService {
        let service = LiveLocationService()
        attachCallbacks(to: service)
        return service
    }

    /// 在回调里把读数写回 SwiftUI 状态（onAppear 每次都会重新挂，避免多次进入后重复绑定）
    private func attachCallbacks(to service: LiveLocationService) {
        service.onUpdate = { [weak service] reading in
            guard let service else { return }
            apply(reading: reading, service: service)
        }

        service.onAuthorizationChange = { status in
            authorization = status
            if status.isBlocked {
                locatingIssue = "无权限"
            }
            refreshMode()
        }
    }

    /// 每次定位 / 朝向回调：补目的地、推进业务状态、刷新 UI
    private func apply(reading: LocationReading, service: LiveLocationService) {
        lastReading = reading
        headingDegrees = reading.headingDegrees
        smoothHeading(reading.headingDegrees)
        if let accuracy = reading.horizontalAccuracy {
            locatingIssue = accuracy > 60 ? "信号弱" : nil
        }

        // 记下最近定位点，下一次抽盒时 startQuest 可以直接用它当起点
        if let origin = reading.origin {
            store.lastKnownOrigin = origin
            // 个人城市地图的轨迹：只在步行段记（开车段记进去，城市地图就成了行车记录）
            if !isDriveSegment {
                WalkTrackStore.shared.append(
                    origin,
                    at: reading.timestamp,
                    altitude: reading.altitude,
                    accuracy: reading.horizontalAccuracy
                )
            }
            // 轨迹：只在移动超过 8 米时记录，避免 GPS 抖动画出毛线团
            if let last = walkedTrail.last {
                if GeoMath.distance(from: last, to: origin) >= 8 {
                    walkedTrail.append(origin)
                }
            } else {
                walkedTrail.append(origin)
            }
        }

        loadRouteIfNeeded()

        // 会话已经有真实目的地（真实 POI / 真实坐标）→ 把这个坐标交给定位服务，
        // 否则 service 不知道 target，距离永远停在初始值。
        if service.target == nil, let existing = store.session?.target {
            service.target = existing
        }

        // 会话还没有真实目的地 → 用当前位置 + 剩余距离 + 固定方向补一个
        // （放在「剩余距离」处，进度条/线索阈值都不变，距离立刻变成真值）
        if service.target == nil, canAdoptTarget, let origin = reading.origin,
           let session = store.session {
            let meters = Double(max(session.remainingMeters, QuestSession.arriveThreshold + 10))
            let bearing = adoptionBearing(for: session)
            let target = GeoMath.offset(from: origin, meters: meters, bearingDegrees: bearing)
            service.target = target
            store.session?.target = target
            didValidateFirstFix = true
            lastSentRemaining = meters
            let events = store.updateLocation(
                distanceMeters: meters,
                bearingDegrees: bearing
            )
            handle(events: events)
            refreshMode()
            return
        }

        guard let measuredRemaining = reading.remainingMeters else {
            refreshMode()
            return
        }
        var remaining = measuredRemaining
        if measuredRemaining <= Double(QuestSession.arriveThreshold) {
            let accurateFix = (reading.horizontalAccuracy ?? .infinity) <= 25
            if accurateFix, lastArrivalFixTimestamp.map({ reading.timestamp > $0 }) ?? true {
                arrivalFixCount += 1
                lastArrivalFixTimestamp = reading.timestamp
            } else if !accurateFix {
                arrivalFixCount = 0
                lastArrivalFixTimestamp = nil
            }
            if arrivalFixCount < 2 {
                remaining = Double(QuestSession.arriveThreshold + 1)
            }
        } else {
            arrivalFixCount = 0
            lastArrivalFixTimestamp = nil
        }

        // 首个定位点合理性检查（只在旅程刚开始的 3 分钟内做）：
        // 抽盒时用的起点可能是上一次缓存的、已经过期的位置（在家抽的盒、人已经走到别处），
        // 只在这个时间窗内、且算出来跟「总路程」差得离谱时，才按当前位置重建目的地。
        // 中途恢复的旧旅程不动它——那时 remaining 本来就该小于 total。
        // 真实 POI / 真实坐标的旅程：目的地是真实存在的，不能按「漂移」重建
        let isRealPlaceQuest = store.currentPlace.map { $0.source != "catalog" } ?? false
        if !isRealPlaceQuest, !didValidateFirstFix {
            didValidateFirstFix = true
            if let session = store.session,
               Date().timeIntervalSince(session.startedAt) < 180 {
                let total = Double(session.totalMeters)
                let drift = abs(remaining - total)
                if drift > max(80, total * 0.3), let origin = reading.origin {
                    let meters = Double(max(session.remainingMeters, QuestSession.arriveThreshold + 10))
                    let bearing = session.currentBearing ?? adoptionBearing(for: session)
                    let target = GeoMath.offset(from: origin, meters: meters, bearingDegrees: bearing)
                    service.target = target
                    store.session?.target = target
                    lastSentRemaining = meters
                    _ = store.updateLocation(distanceMeters: meters, bearingDegrees: bearing)
                    refreshMode()
                    return
                }
            }
        }

        // 朝向变化不重复推进 store，只在距离变化时推进（减少无意义刷新）
        if lastSentRemaining == nil || abs(remaining - (lastSentRemaining ?? -1)) >= 1 {
            lastSentRemaining = remaining
            let events = store.updateLocation(
                distanceMeters: remaining,
                bearingDegrees: reading.bearingDegrees
            )
            handle(events: events)
        } else {
            checkArrivalDialogIfNeeded()
        }

        refreshMode()
    }

    /// 补目的地时用确定性方向（同一会话每次一致），避免每次都正北
    private func adoptionBearing(for session: QuestSession) -> Double {
        let seed = UInt64(bitPattern: Int64(session.id.hashValue))
        var generator = SeededGenerator(seed: seed)
        return Double(Int.random(in: 0..<360, using: &generator))
    }

    /// 根据权限 / 读数 / 用户选择决定当前模式
    private func refreshMode() {
        if choseDemo || authorization.isBlocked {
            locationMode = .demo
            return
        }
        // 已经有真实目的地（真实 POI / 真实坐标）：即使还没收到定位读数，也属于 tracking
        let hasRealTarget = store.session?.target != nil && store.currentPlace?.source != "catalog"
        guard liveService != nil || hasRealTarget, canAdoptTarget || hasRealTarget else {
            locationMode = .demo
            return
        }
        if let reading = lastReading, reading.remainingMeters != nil || liveService?.target != nil {
            locationMode = .tracking
        } else if fixTimedOut {
            locationMode = .demo
        } else {
            locationMode = .waiting
        }
    }

    private func retryLocating() {
        guard let service = liveService else { return }
        choseDemo = false
        fixTimedOut = false
        locatingIssue = nil
        authorization = service.authorizationStatus
        service.start()
        refreshMode()
        WAHaptics.light()
    }

    private func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        openURL(url)
        WAHaptics.light()
    }

    // MARK: 事件与 10 米到达拍照打卡判定

    /// 当前是否已进入目的地 10 米范围内（直线距离 ≤ 10m 或步行路线剩余距离 ≤ 10m）
    private func isWithinTenMeters() -> Bool {
        guard let session = store.session,
              session.totalMeters > 0,
              session.phase != .collected,
              !isDriveSegment else { return false }
        if session.remainingMeters <= Self.navigationArrivalDialogMeters {
            return true
        }
        if let progress = currentRouteProgress,
           abs(progress.lateral) <= 45,
           Int(progress.remaining.rounded()) <= Self.navigationArrivalDialogMeters {
            return true
        }
        return false
    }

    /// 进入目的地 10 米范围内时，自动弹出到达对话框，邀请用户拍照打卡
    private func checkArrivalDialogIfNeeded() {
        guard let session = store.session, isWithinTenMeters() else { return }
        if session.phase == .walking {
            _ = store.arriveNow()
        }
        guard arrivalDialogSessionID != session.id else { return }
        arrivalDialogSessionID = session.id
        WAHaptics.success()
        withAnimation(WAAnimation.regular) {
            showArrivalDialog = true
        }
    }

    /// 对话框中点击「立即拍照打卡」：确保到达态并直接进入揭晓页调起相机打卡
    private func confirmArrivalCheckIn() {
        withAnimation(WAAnimation.quick) {
            showArrivalDialog = false
        }
        if store.session?.phase == .walking {
            _ = store.arriveNow()
        }
        hasTriggeredArrival = true
        revealAutoCheckIn = true
        showReveal = true
    }

    private func handle(events: [QuestEvent]) {
        for event in events {
            switch event {
            case .hintUnlocked(let index):
                _ = index
                WAHaptics.medium()
            case .revealed:
                break
            case .arrived:
                if isWithinTenMeters() {
                    checkArrivalDialogIfNeeded()
                } else if locationMode == .demo {
                    guard let session = store.session, arrivalDialogSessionID != session.id else { break }
                    arrivalDialogSessionID = session.id
                    WAHaptics.success()
                    withAnimation(WAAnimation.regular) {
                        showArrivalDialog = true
                    }
                }
            }
        }

        if isWithinTenMeters() {
            checkArrivalDialogIfNeeded()
        }
    }

    private func triggerArrival() {
        if hasTriggeredArrival {
            showReveal = true
            return
        }
        hasTriggeredArrival = true
        WAHaptics.success()

        // 已到达：停掉真实定位省电（揭晓页不需要）
        liveService?.stop()

        if reduceMotion {
            showReveal = true
            return
        }

        withAnimation(WAAnimation.regular) {
            arrivalFlash = true
        }

        waAfter(0.9) {
            withAnimation(WAAnimation.quick) {
                arrivalFlash = false
            }
            waAfter(0.15) {
                showReveal = true
            }
        }
    }

    private func handleCollected(_ result: CollectResult) {
        showReveal = false
        waAfter(0.5) {
            onCollected(result)
        }
    }
}

// MARK: - 定位模式

/// 旅程页定位状态机
enum JourneyLocationMode: Equatable {
    /// 已启动真实定位，等第一个定位点
    case waiting
    /// 真实定位在跑，距离/箭头都是真值
    case tracking
    /// 演示兜底（用户选择 / 无权限 / 无真实目的地 / 长时间无定位）
    case demo
}
