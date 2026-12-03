import SwiftUI

// MARK: - 今日 Home
//
// 方向（v3）：中性石墨面 + 靛蓝只出现一次。
// 一屏之内只有「开一个盲盒」这颗按钮是彩色，其余全部中性；
// 富细节集中在盒线稿插画和距离读数两处，不做第二处竞争。

struct HomeView: View {

    let store: WalkaholicStore
    var onOpenSetup: () -> Void

    /// 折叠屏展开态 / iPad 走宽屏双列；常规 iPhone 是 .compact
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    var onOpenJourney: () -> Void
    var onOpenCards: () -> Void

    private struct Friend: Identifiable {
        let id: String
        let name: String
        /// 用首字作头像，不用 emoji（emoji 头像在不同机型上字重不一致，且显得随手）
        let initial: String
        let isOnline: Bool
    }

    private let friends: [Friend] = [
        Friend(id: "f1", name: "小满", initial: "满", isOnline: false),
        Friend(id: "f2", name: "阿岛", initial: "岛", isOnline: false),
        Friend(id: "f3", name: "77", initial: "7", isOnline: true),
        Friend(id: "f4", name: "老陈", initial: "陈", isOnline: false)
    ]

    var body: some View {
        ScrollView {
            Group {
                if isWideLayout {
                    VStack(alignment: .leading, spacing: 0) {
                        headerRow
                        hero
                        HStack(alignment: .top, spacing: 20) {
                            VStack(alignment: .leading, spacing: 0) {
                                blindBoxCard
                                lastSurpriseSection.padding(.top, 16)
                            }
                            VStack(alignment: .leading, spacing: 0) {
                                statsRow.padding(.top, 4)
                                friendsRow.padding(.top, 24)
                                SurpriseHubCard(store: store).padding(.top, 24)
                            }
                        }
                    }
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        headerRow
                        hero
                        blindBoxCard
                        statsRow.padding(.top, 24)
                        friendsRow.padding(.top, 24)
                        lastSurpriseSection.padding(.top, 24)
                        // 惊喜社区入口（埋惊喜 / 寻惊喜）。详情见 docs/surprise-exchange.md
                        SurpriseHubCard(store: store).padding(.top, 24)
                    }
                }
            }
            .padding(.horizontal, WATheme.pagePadding)
            .padding(.top, 6)
            .padding(.bottom, 28)
            .frame(maxWidth: isWideLayout ? WATheme.contentMaxWidth : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(WAPaperBackground())
        .toolbar(.hidden, for: .navigationBar)
        .waTypeBounds()
        .onAppear {
            let env = ProcessInfo.processInfo.environment
            if env["WA_PREVIEW"] == "setup" {
                waAfter(0.4) { onOpenSetup() }
            }
            // 真机/模拟器联调：`SIMCTL_CHILD_WA_AUTO_SETUP=1` 在不进入演示数据的前提下
            // 直接打开抽盒 sheet，用来验证「真实定位 → 真实 POI」这条链路。
            if env["WA_AUTO_SETUP"] == "1" {
                waAfter(0.6) { onOpenSetup() }
            }
        }
    }

    private var isWideLayout: Bool { horizontalSizeClass == .regular }

    // MARK: 顶栏（问候 + 连续天数）
    //
    // v5 把「今天」交给页面里的大标题，导航栏让位给内容：
    // 用户第一眼看到的是「今天，想去哪儿？」而不是一条系统栏。

    private var headerRow: some View {
        HStack(alignment: .center, spacing: 8) {
            Text(WAFormat.greeting(name: store.profile.displayName))
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(WATheme.ink)
                .lineLimit(1)

            Spacer(minLength: 8)

            HStack(spacing: 5) {
                Circle()
                    .fill(WATheme.gold)
                    .frame(width: 6, height: 6)
                Text("\(store.profile.streakDays) 天")
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(WATheme.ink2)
            }
            .padding(.horizontal, 10)
            .frame(height: 28)
            .background(WATheme.paper)
            .clipShape(Capsule())
            .overlay {
                Capsule().strokeBorder(WATheme.line, lineWidth: 1)
            }
            .accessibilityLabel("连续 \(store.profile.streakDays) 天")
        }
    }

    // MARK: 主标题

    private var hero: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("今天，想去哪儿？")
                .font(.system(size: 30, weight: .semibold))
                .tracking(-0.4)
                .foregroundStyle(WATheme.ink)
                .fixedSize(horizontal: false, vertical: true)

            Text("不用选。让城市替你选。")
                .font(.system(size: 15))
                .foregroundStyle(WATheme.ink2)

            HStack(spacing: 5) {
                Image(systemName: DayMoment.now.symbol)
                    .font(.system(size: 11, weight: .medium))
                Text(DayMoment.now.boxTitle)
                    .font(.system(size: 12, weight: .medium))
                Text("·")
                    .font(.system(size: 12))
                    .foregroundStyle(WATheme.ink3)
                Text(DayMoment.now.line)
                    .font(.system(size: 12))
                    .foregroundStyle(WATheme.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            .foregroundStyle(WATheme.amberDeep)
            .padding(.top, 6)
        }
        .padding(.top, 18)
        .padding(.bottom, 14)
    }

    // MARK: 盲盒主卡
    //
    // 整屏唯一的主操作在卡里，其余全部中性。
    // 富细节集中在盒线稿与底部读数条两处，不做第三处竞争。

    private var blindBoxCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center) {
                Text("今日盲盒 · \(store.selectedScope == .walk ? "\(store.selectedDuration.rawValue) 分钟" : "远程漫游")")
                    .font(.system(size: 11, weight: .medium))
                    .tracking(0.2)
                    .foregroundStyle(WATheme.ink3)
                Spacer(minLength: 8)
                if store.hasActiveQuest {
                    resumeChip
                }
            }

            HStack {
                Spacer(minLength: 0)
                WABoxIllustration(width: 112)
                Spacer(minLength: 0)
            }
            .padding(.top, 14)
            .padding(.bottom, 16)

            WAReadoutRow(items: readoutItems)
                .padding(.bottom, 16)

            WAPrimaryButton(title: "开一个盲盒", action: onOpenSetup)

            HStack(spacing: 4) {
                Image(systemName: store.selectedScope.symbol)
                    .font(.system(size: 11, weight: .medium))
                Text("目的地抽到才知道。走过去的路上，它不显示。")
            }
            .font(.system(size: 12))
            .foregroundStyle(WATheme.ink3)
            .frame(maxWidth: .infinity, alignment: .center)
            .padding(.top, 12)
        }
        .padding(18)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
        }
    }

    /// 卡内读数：范围 / 方向 / 目的地（远程漫游时只给环带与目的地）
    ///
    /// 「用时」不放进读数条 —— 卡头已经写了「今日盲盒 · 30 分钟」，
    /// 这里放「4 个方向」，对应罗盘的四向探索，信息不重复。
    private var readoutItems: [(String, String?, String)] {
        if store.selectedScope == .roam {
            return [("10–45", "km", "环带"), ("?", nil, "目的地")]
        }
        return [
            (WAFormat.distanceKilometers(store.selectedDuration.radiusMeters).replacingOccurrences(of: " km", with: ""),
             "km", "范围"),
            ("4", nil, "方向"),
            ("?", nil, "目的地")
        ]
    }

    private var scopeCaption: String {
        switch store.selectedScope {
        case .walk:
            return "预计 \(store.selectedDuration.rawValue) 分钟 · \(WAFormat.distanceKilometers(store.selectedDuration.radiusMeters)) 内"
        case .roam:
            return "5–15 公里 · 先开车再走"
        }
    }

    /// 卡内右上角：正在走的盲盒
    private var resumeChip: some View {
        Button(action: onOpenJourney) {
            HStack(spacing: 3) {
                Text("继续")
                Text("\(store.session?.remainingMeters ?? 0) m")
                    .monospacedDigit()
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(WATheme.amberDeep)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("继续这趟散步")
    }

    // MARK: 快捷统计

    private var statsRow: some View {
        WAStatsRow(items: [
            ("\(store.weeklySurprise)", "本周惊喜值"),
            ("\(store.profile.cards.count)", "收集卡片"),
            ("\(store.profile.streakDays)", "连续天数")
        ])
    }

    // MARK: 好友在走

    private var friendsRow: some View {
        HStack(alignment: .center, spacing: 14) {
            HStack(spacing: -7) {
                ForEach(friends) { friend in
                    friendAvatar(friend)
                }
            }

            VStack(alignment: .leading, spacing: 1) {
                Text("3 个朋友")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(WATheme.ink)
                Text("今晚也在散步")
                    .font(.system(size: 12))
                    .foregroundStyle(WATheme.ink3)
            }
            .fixedSize(horizontal: false, vertical: true)

            Spacer(minLength: 0)
        }
    }

    private func friendAvatar(_ friend: Friend) -> some View {
        ZStack(alignment: .bottomTrailing) {
            Text(friend.initial)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(WATheme.ink2)
                .frame(width: 34, height: 34)
                .background(WATheme.sunken)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(WATheme.canvas, lineWidth: 2))

            if friend.isOnline {
                Circle()
                    .fill(WATheme.teal)
                    .frame(width: 8, height: 8)
                    .overlay(Circle().stroke(WATheme.canvas, lineWidth: 2))
            }
        }
        .accessibilityLabel(friend.name)
    }

    // MARK: 上一次的惊喜 / 第一盒还没开

    @ViewBuilder
    private var lastSurpriseSection: some View {
        if let place = lastCollectedPlace, let card = store.card(for: place.id) {
            Button(action: onOpenCards) {
                HStack(spacing: 12) {
                    Text(place.emoji)
                        .font(.system(size: 20))
                        .frame(width: 44, height: 56)
                        .background(WATheme.sunken)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                    VStack(alignment: .leading, spacing: 3) {
                        Text("上一次的惊喜")
                            .font(.system(size: 11, weight: .medium))
                            .tracking(0.2)
                            .foregroundStyle(WATheme.ink3)
                        Text(place.name)
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(WATheme.ink)
                            .lineLimit(1)
                        Text("上一次 · \(WAFormat.dayPhrase(since: card.collectedAt))")
                            .font(.system(size: 12))
                            .foregroundStyle(WATheme.ink3)
                    }

                    Spacer(minLength: 0)

                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(WATheme.ink3)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(WATheme.paper)
                .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                        .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
                }
            }
            .buttonStyle(WAPressEffectStyle())
            .accessibilityLabel("去图鉴看上一次的惊喜")
        } else {
            HStack(spacing: 12) {
                Image(systemName: "shippingbox")
                    .font(.system(size: 16, weight: .regular))
                    .foregroundStyle(WATheme.ink3)
                    .frame(width: 44, height: 44)
                    .background(WATheme.sunken)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                VStack(alignment: .leading, spacing: 2) {
                    Text("第一盒还没开")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(WATheme.ink)
                    Text("城市已经准备好了")
                        .font(.system(size: 12))
                        .foregroundStyle(WATheme.ink3)
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(WATheme.paper)
            .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                    .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
            }
        }
    }

    // MARK: 数据

    private var lastCollectedPlace: Place? {
        let cards = store.profile.cards
        guard let card = cards.max(by: { $0.collectedAt < $1.collectedAt }) else {
            return nil
        }
        return PlaceDirectory.shared.place(id: card.placeID)
            ?? AdminPOIService.shared.place(for: card.placeID)
    }
}
