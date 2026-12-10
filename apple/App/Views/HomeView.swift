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

    @State private var detailPlace: Place?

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
        .sheet(item: $detailPlace) { place in
            NavigationStack {
                PlaceDetailSheet(
                    store: store,
                    place: place,
                    onStartQuest: place.coordinate != nil ? {
                        guard let origin = store.lastKnownOrigin else {
                            detailPlace = nil
                            waAfter(0.35) { onOpenSetup() }
                            return
                        }
                        if store.startQuest(to: place, origin: origin) {
                            store.rememberPlace(place)
                            detailPlace = nil
                            waAfter(0.35) { onOpenJourney() }
                        }
                    } : nil
                )
                .navigationTitle(place.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("完成") { detailPlace = nil }
                    }
                }
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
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
            return [("10–20", "km", "环带"), ("?", nil, "目的地")]
        }
        return [
            (WAFormat.distanceKilometers(store.selectedDuration.radiusMeters).replacingOccurrences(of: " km", with: ""),
             "km", "范围"),
            ("4", nil, "方向"),
            ("?", nil, "目的地")
        ]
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

    // MARK: 最近探索 / 第一盒还没开

    @ViewBuilder
    private var lastSurpriseSection: some View {
        let entries = recentEntries
        if let latest = entries.first {
            VStack(alignment: .leading, spacing: 10) {
                WASectionHeader(
                    title: "最近探索",
                    trailingTitle: recentWeekCount > 0 ? "近 7 天 +\(recentWeekCount) · 图鉴" : "去图鉴",
                    action: onOpenCards
                )

                Button {
                    detailPlace = latest.place
                    WAHaptics.light()
                } label: {
                    HStack(spacing: 12) {
                        recentThumb(card: latest.card, place: latest.place, width: 44, height: 54)

                        VStack(alignment: .leading, spacing: 3) {
                            Text("最近一张")
                                .font(.system(size: 11, weight: .medium))
                                .tracking(0.2)
                                .foregroundStyle(WATheme.ink3)
                            Text(latest.place.name)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(WATheme.ink)
                                .lineLimit(1)
                            Text("\(WAFormat.areaName(latest.place.area)) · \(WAFormat.dayPhrase(since: latest.card.collectedAt))")
                                .font(.system(size: 12))
                                .foregroundStyle(WATheme.ink3)
                        }

                        Spacer(minLength: 8)

                        WARarityBadge(rarity: latest.place.rarity)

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
                .accessibilityLabel("查看最近探索：\(latest.place.name)")

                if entries.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(entries.dropFirst(), id: \.place.id) { entry in
                                Button {
                                    detailPlace = entry.place
                                    WAHaptics.light()
                                } label: {
                                    HStack(spacing: 7) {
                                        recentThumb(card: entry.card, place: entry.place, width: 28, height: 28)
                                        Text(entry.place.name)
                                            .font(.system(size: 12.5, weight: .medium))
                                            .foregroundStyle(WATheme.ink)
                                            .lineLimit(1)
                                            .frame(maxWidth: 96, alignment: .leading)
                                        WARarityDot(rarity: entry.place.rarity, size: 6)
                                    }
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 7)
                                    .background(WATheme.paper)
                                    .clipShape(RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous))
                                    .overlay {
                                        RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous)
                                            .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
                                    }
                                }
                                .buttonStyle(WAPressEffectStyle())
                            }
                        }
                    }
                    .scrollClipDisabled()
                }
            }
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

    @ViewBuilder
    private func recentThumb(card: PlaceCard, place: Place, width: CGFloat, height: CGFloat) -> some View {
        let corner: CGFloat = width <= 32 ? 8 : 12
        if let photoName = card.photoName, let uiImage = PhotoLibraryService.load(named: photoName) {
            Image(uiImage: uiImage)
                .resizable()
                .scaledToFill()
                .frame(width: width, height: height)
                .clipped()
                .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
        } else {
            Text(place.emoji)
                .font(.system(size: width <= 32 ? 14 : 20))
                .frame(width: width, height: height)
                .background(WATheme.sunken)
                .clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
        }
    }

    // MARK: 数据

    private var recentEntries: [(card: PlaceCard, place: Place)] {
        let sorted = store.profile.cards.sorted { $0.collectedAt > $1.collectedAt }
        var out: [(PlaceCard, Place)] = []
        for card in sorted.prefix(12) {
            if let place = PlaceDirectory.shared.place(id: card.placeID)
                ?? AdminPOIService.shared.place(for: card.placeID) {
                out.append((card, place))
            }
            if out.count >= 6 { break }
        }
        return out
    }

    private var recentWeekCount: Int {
        let cutoff = Date().addingTimeInterval(-7 * 86_400)
        return store.profile.cards.filter { $0.collectedAt >= cutoff }.count
    }
}
