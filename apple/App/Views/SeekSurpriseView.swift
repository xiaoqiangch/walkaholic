import SwiftUI
import PhotosUI
import UIKit

// MARK: - 寻惊喜（SeekSurpriseView）
//
// 全流程（docs/surprise-exchange.md §7.2–7.3）：
// 列表 → 详情（三阶线索按距离解锁）→ 进入半径 → **只给「这样拍一张」**
// → 拍完才揭晓作者原图 + 并排对比 + 相似度 + 评价 → 达标结算 / 不达标重拍。
//
// ADR-007「先拍后看」是这个功能的灵魂：在 `phase == .shoot` 之前的任何界面，
// 都不显示作者照片。代码里唯一的作者图入口是 `compareStage`，它只在
// `finderResult != nil`（已经拍过）时才会被渲染。

struct SeekSurpriseView: View {

    let store: WalkaholicStore
    var onClose: () -> Void = {}
    var onOpenBury: (() -> Void)? = nil
    var onOpenMine: (() -> Void)? = nil
    /// 从图鉴的「附近惊喜」点进来时，直接聚焦这一个
    var focusID: String? = nil

    // MARK: 状态

    private enum Phase {
        /// 还没进半径：只显示线索与距离
        case approach
        /// 已进半径：只有「这样拍一张」
        case shoot
        /// 已经拍了：并排揭晓 + 判定
        case compare
    }

    @State private var probe = SurpriseLocationProbe()
    @State private var selected: BuriedSurprise?
    @State private var phase: Phase = .approach

    @State private var pickerItem: PhotosPickerItem?
    @State private var finderImage: UIImage?
    @State private var finderPhotoName: String?
    @State private var outcome: PhotoMatchOutcome?
    @State private var findResult: SurpriseFindResult?
    @State private var isCameraPresented = false
    @State private var isSubmitting = false

    @State private var toasts: [WAToast] = []
    @State private var passedGlow = false
    /// 服务端回传的作者原图（远端惊喜：拍完之后才有）
    @State private var remoteAuthorPhoto: UIImage?

    /// 演示模式：用固定演示坐标算距离（真实定位离演示种子太远时）
    @State private var usesDemoDistance = false
    /// 已经领过「辛苦分」的惊喜：同一条只给一次 +10，避免反复重拍刷分
    @State private var settledFailures: Set<String> = []
    /// 这一次不达标是否真的给了辛苦分（文案要说实话）
    @State private var comfortPointAwarded = false
    /// 点过「演示：当作到了」→ 线索视为全解锁
    @State private var simulatedInRange = false

    // MARK: 位置与列表

    /// 真实定位；拿不到就是 nil。**不再回退虚构坐标** ——
    /// 用假坐标算出来的「480 米外」会把人带到完全错误的地方。
    private var origin: GeoPoint? { probe.origin ?? store.lastKnownOrigin }

    private var hasRealOrigin: Bool { origin != nil }

    /// 列表：只列「真实定位圈到的」。拿不到定位就是空列表，
    /// 界面上说明「需要定位」，绝不按虚构坐标算距离。
    private var nearbyList: [BuriedSurprise] {
        guard let origin else { return [] }
        return store.explorableSurprises(near: origin, within: 5_000)
    }

    /// 是否因为没定位而无法算距离（决定界面文案）
    private var isDemoDistance: Bool { origin == nil }

    /// 空列表时的说明：要区分「没定位」「连不上服务」「附近真的没有」三种情况，
    /// 不能一律说「这附近还没有人埋下惊喜」（用户会以为功能坏了）。
    private var emptyListCopy: String {
        if !nearbyList.isEmpty {
            return "\(nearbyList.count) 张照片在某个角落等你。"
        }
        if origin == nil {
            return "还没有定位，不知道附近有什么。"
        }
        if let error = SurpriseService.shared.lastNearbyError {
            return "没能拉到附近的惊喜：\(error)"
        }
        return "这附近还没有人埋下惊喜。"
    }

    // MARK: Body

    var body: some View {
        ZStack {
            WAPaperBackground()

            if let selected {
                VStack(spacing: 0) {
                    detailScreen(selected)
                    if phase == .approach {
                        detailBottomBar
                    }
                }
            } else {
                listScreen
            }

            SurpriseToastLayer(toasts: toasts) { toast in
                withAnimation(WAAnimation.quick) {
                    toasts.removeAll { $0.id == toast.id }
                }
            }
        }
        .waTypeBounds()
        .fullScreenCover(isPresented: $isCameraPresented) {
            CameraPhotoPicker(
                onPicked: { image in
                    isCameraPresented = false
                    receive(finderImage: image)
                },
                onCancel: { isCameraPresented = false }
            )
            .ignoresSafeArea()
        }
        .onAppear(perform: bootstrap)
        .onChange(of: probe.origin) { _, newOrigin in
            guard let newOrigin else { return }
            store.lastKnownOrigin = newOrigin
            Task { await refreshNearbyAfterLocation() }
        }
        .task { await watchArrival() }
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            Task { @MainActor in
                if let image = await PhotoLibraryService.loadImage(from: item) {
                    receive(finderImage: image)
                } else {
                    appendToast(WAToast(text: "这张照片读不出来，换一张试试。", icon: "photo.badge.exclamationmark"))
                }
                pickerItem = nil
            }
        }
    }

    // MARK: - 列表

    private var listScreen: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                SurpriseScreenHeader(
                    eyebrow: "寻惊喜",
                    title: "附近的惊喜",
                    onClose: onClose,
                    trailingLabel: onOpenMine == nil ? nil : "我的",
                    onTrailing: onOpenMine
                )
                .padding(.horizontal, WATheme.pagePadding)

                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(emptyListCopy)
                        .font(WAType.body(13))
                        .foregroundStyle(WATheme.ink2)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, WATheme.pagePadding)
                .padding(.top, 6)

                locationBanner
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 14)

                if nearbyList.isEmpty {
                    emptyListCard
                        .padding(.horizontal, WATheme.pagePadding)
                        .padding(.top, 22)
                } else {
                    VStack(spacing: 10) {
                        ForEach(nearbyList) { surprise in
                            seekRow(surprise)
                        }
                    }
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 18)
                }

                Text("照片在你拍完之后才会出现。")
                    .font(WAType.caption(10.5))
                    .foregroundStyle(WATheme.ink3)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 20)
                    .padding(.bottom, 26)
            }
            .padding(.top, 6)
        }
    }

    private var locationBanner: some View {
        HStack(alignment: .center, spacing: 8) {
            Image(systemName: isDemoDistance ? "location.slash" : "location.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(isDemoDistance ? WATheme.ember : WATheme.teal)

            Text(isDemoDistance ? "没有定位，距离按演示位置算。" : "距离按你此刻的位置算。")
                .font(WAType.caption(10.5))
                .foregroundStyle(WATheme.ink3)

            Spacer(minLength: 0)

            if isDemoDistance {
                SurpriseDemoTag()
            } else if probe.isSearching {
                Text("定位中…")
                    .font(WAType.caption(10))
                    .foregroundStyle(WATheme.ink3)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(WATheme.paper.opacity(0.65))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(WATheme.line, lineWidth: 1)
        )
    }

    private var emptyListCard: some View {
        WACard(padding: 0) {
            WAEmptyState(
                title: "这附近还没有人埋下惊喜。",
                subtitle: "要不要先埋一个？"
            )
            if let onOpenBury {
                WASecondaryButton(title: "埋下一个", icon: "plus.viewfinder") { onOpenBury() }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 16)
            }
        }
    }

    private func seekRow(_ surprise: BuriedSurprise) -> some View {
        Button {
            openDetail(surprise)
        } label: {
            WACard(padding: 14) {
                HStack(alignment: .center, spacing: 12) {
                    // 模糊态：一张「还没有内容」的纸片，绝不预览作者照片（ADR-007）
                    ZStack {
                        WAKraft.thumbGradient
                        Text("?")
                            .font(.system(size: 19, weight: .bold))
                            .foregroundStyle(WATheme.ink3.opacity(0.9))
                    }
                    .frame(width: 54, height: 68)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(WATheme.ink.opacity(0.08), lineWidth: 1)
                    )
                    .blur(radius: 0.4)

                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(surprise.authorEmoji)
                                .font(.system(size: 14))
                            Text("\(surprise.authorName) 埋下的")
                                .font(WAType.rowTitle(13))
                                .foregroundStyle(WATheme.ink)
                                .lineLimit(1)
                            Spacer(minLength: 0)
                        }

                        Text("一张照片，在某处等你。")
                            .font(WAType.body(12.5))
                            .foregroundStyle(WATheme.ink2)

                        HStack(spacing: 6) {
                            SurprisePill(
                                text: distanceText(surprise),
                                icon: "figure.walk",
                                tint: isDemoDistance ? WATheme.ember : WATheme.ink2,
                                background: isDemoDistance ? WATheme.ember.opacity(0.09) : WATheme.paper2
                            )
                            Text(surprise.areaLabel)
                                .font(WAType.caption(10.5))
                                .foregroundStyle(WATheme.ink3)
                                .lineLimit(1)
                        }
                    }

                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(WATheme.ink3)
                }
            }
        }
        .buttonStyle(WAPressEffectStyle())
        .accessibilityLabel("\(surprise.authorName) 埋在\(surprise.areaLabel)的惊喜，\(distanceText(surprise))")
    }

    // MARK: - 详情

    private func detailScreen(_ surprise: BuriedSurprise) -> some View {
        ScrollViewReader { proxy in
            ScrollView(showsIndicators: false) {
                detailContent(surprise)
            }
            // 拍完自动滚到对比卡：不用用户自己找，也不会让结算区藏在屏幕外。
            // 延迟一帧：onChange 时新内容还没完成布局，立刻 scrollTo 会滚到一个旧高度。
            .onChange(of: phase) { _, newPhase in
                guard newPhase == .compare else { return }
                waAfter(0.2) {
                    withAnimation(WAAnimation.slow) {
                        proxy.scrollTo("compare", anchor: .top)
                    }
                }
            }
        }
    }

    private func detailContent(_ surprise: BuriedSurprise) -> some View {
        VStack(alignment: .leading, spacing: 0) {
                SurpriseScreenHeader(
                    eyebrow: "寻惊喜",
                    title: "一个惊喜",
                    onBack: closeDetail,
                    trailingLabel: nil,
                    onTrailing: nil
                )
                .padding(.horizontal, WATheme.pagePadding)

                authorCard(surprise)
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 10)

                clueTimeline(surprise)
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 22)

                phaseContent(surprise)
                    .id("compare")
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.top, 22)
                    // 对比阶段底部会叠两条 toast，多留一点空间，避免压住结算按钮
                    .padding(.bottom, phase == .compare ? 110 : 34)
        }
        .padding(.top, 6)
    }

    private func authorCard(_ surprise: BuriedSurprise) -> some View {
        WACard(padding: 14) {
            HStack(alignment: .center, spacing: 11) {
                Text(surprise.authorEmoji)
                    .font(.system(size: 20))
                    .frame(width: 44, height: 44)
                    .background(WATheme.paper2)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(WATheme.line, lineWidth: 1))

                VStack(alignment: .leading, spacing: 3) {
                    Text("\(surprise.authorName) 埋在 · \(surprise.areaLabel)")
                        .font(WAType.rowTitle(13))
                        .foregroundStyle(WATheme.ink)
                        .lineLimit(1)
                    Text(WAFormat.relative(surprise.createdAt))
                        .font(WAType.caption(10.5))
                        .foregroundStyle(WATheme.ink3)
                }

                Spacer(minLength: 0)

                VStack(alignment: .trailing, spacing: 3) {
                    Text(distanceText(surprise))
                        .font(.system(size: 15, weight: .bold))
                        .monospacedDigit()
                        .foregroundStyle(phase == .approach ? WATheme.amberDeep : WATheme.teal)
                    if isDemoDistance {
                        Text("演示距离")
                            .font(.system(size: 11))
                            .foregroundStyle(WATheme.ember)
                    }
                }
            }
        }
    }

    // MARK: 三阶线索

    private func clueTimeline(_ surprise: BuriedSurprise) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("线索")
                    .font(WATheme.title(17))
                    .foregroundStyle(WATheme.ink)
                Text("\(unlockedClueCount(for: surprise))/3")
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
                        clueRow(surprise, index: index)
                    }
                }
            }
        }
    }

    private func clueRow(_ surprise: BuriedSurprise, index: Int) -> some View {
        let unlocked = index < unlockedClueCount(for: surprise)
        let clue = index < surprise.clues.count ? surprise.clues[index] : ""

        return HStack(alignment: .top, spacing: 12) {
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

            if unlocked {
                HStack(alignment: .top, spacing: 8) {
                    Text("✅").font(.system(size: 14))
                    Text(clue)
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
                    Text(lockedClueCopy(surprise, index: index))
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
                        .strokeBorder(WATheme.line, style: StrokeStyle(lineWidth: 1.2, dash: [5, 5]))
                )
            }
        }
    }

    // MARK: 阶段内容

    @ViewBuilder
    private func phaseContent(_ surprise: BuriedSurprise) -> some View {
        switch phase {
        case .approach:
            approachCard(surprise)
        case .shoot:
            shootCard(surprise)
        case .compare:
            compareStage(surprise)
        }
    }

    /// 还没进半径：只讲距离，没有任何照片
    private func approachCard(_ surprise: BuriedSurprise) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            WAMicroLabel("还差一点")
            Text("走近一点。到了，才给你拍的角度。")
                .font(WATheme.body(13))
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            if let hint = approachHint(surprise) {
                Text(hint)
                    .font(WAType.caption(11))
                    .foregroundStyle(WATheme.ink3)
            }

            // 演示兜底：明天真机用户不在演示坐标附近时，也要能走通
            if isDemoDistance {
                HStack(spacing: 8) {
                    SurpriseDemoTag()
                    Button {
                        simulateArrival()
                    } label: {
                        Text("演示：当作到了")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(WATheme.ink2)
                            .padding(.horizontal, 10)
                            .frame(height: 26)
                            .background(WATheme.paper)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(WATheme.line, lineWidth: 1))
                    }
                    .buttonStyle(WAPressEffectStyle())
                    Spacer(minLength: 0)
                }
                .padding(.top, 4)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(WATheme.line, lineWidth: 1)
        )
    }

    /// 进半径：只有拍照入口。这里**没有**作者照片 —— ADR-007。
    private func shootCard(_ surprise: BuriedSurprise) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                Image(systemName: "camera.viewfinder")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(WATheme.amberDeep)
                Text("你已经在范围里了")
                    .font(WAType.rowTitle(13))
                    .foregroundStyle(WATheme.ink)
                Spacer(minLength: 0)
                SurprisePill(text: "≤ \(Int(surprise.radiusMeters)) m", icon: "scope", tint: WATheme.teal)
            }

            Text("抬手机，拍一张你眼前的画面。")
                .font(WATheme.body(13))
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            Text("先别急着看，找到你的角度。")
                .font(WAType.caption(11))
                .foregroundStyle(WATheme.ink3)

            SurprisePhotoPickRow(
                pickerItem: $pickerItem,
                cameraAvailable: CameraPhotoPicker.isCameraAvailable,
                onPickCamera: { isCameraPresented = true },
                primaryTitle: "这样拍一张",
                albumTitle: "从相册选",
                height: 44
            )
            .padding(.top, 2)
        }
        .padding(15)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(WATheme.amber.opacity(0.35), lineWidth: 1)
        )
        .shadow(color: WATheme.amberDeep.opacity(0.12), radius: 14, x: 0, y: 8)
    }

    /// 拍完之后：才并排给出作者原图 + 我的照片 + 相似度 + 评价
    private func compareStage(_ surprise: BuriedSurprise) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 8) {
                WAMicroLabel("对照")
                Spacer(minLength: 0)
                if let outcome {
                    Text(outcome.isDemo ? "演示匹配 · \(outcome.percentText) 像" : "\(outcome.percentText) 像")
                        .font(.system(size: 13, weight: .bold))
                        .monospacedDigit()
                        .foregroundStyle(outcome.passed ? WATheme.teal : WATheme.amberDeep)
                        .padding(.horizontal, 10)
                        .frame(height: 26)
                        .background((outcome.passed ? WATheme.teal : WATheme.amberDeep).opacity(0.12))
                        .clipShape(Capsule())
                }
            }

            HStack(spacing: 8) {
                photoTile(
                    title: "TA 的",
                    image: authorImage(for: surprise) ?? demoStandInImage(for: surprise),
                    isDemo: authorImage(for: surprise) == nil
                )
                photoTile(
                    title: "你的",
                    image: finderImage,
                    isDemo: false
                )
            }

            if let outcome {
                Text(outcome.verdict)
                    .font(WATheme.body(13))
                    .foregroundStyle(WATheme.ink2)
                    .lineSpacing(4)
                    .fixedSize(horizontal: false, vertical: true)

                if outcome.isDemo {
                    Text("作者的原图不在这台手机上，这次的相似度是演示值。")
                        .font(WAType.caption(10.5))
                        .foregroundStyle(WATheme.ember.opacity(0.9))
                }
            }

            WAHairline()

            if let result = findResult, let outcome, outcome.passed {
                settlementBlock(result)
            } else {
                retryBlock
            }
        }
        .padding(15)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                .stroke(outcome?.passed == true ? WATheme.teal.opacity(0.4) : WATheme.amber.opacity(0.32), lineWidth: 1)
        )
        .shadow(color: WATheme.ink.opacity(0.07), radius: 14, x: 0, y: 9)
    }

    private func photoTile(title: String, image: UIImage?, isDemo: Bool) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Group {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else {
                    ZStack {
                        WAKraft.thumbGradient
                        Text("?")
                            .font(.system(size: 20, weight: .bold))
                            .foregroundStyle(WATheme.ink3)
                    }
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 172)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(WATheme.ink.opacity(0.08), lineWidth: 1)
            )

            HStack(spacing: 4) {
                Text(title)
                    .font(WAType.caption(10))
                    .foregroundStyle(WATheme.ink3)
                if isDemo {
                    Text("演示照片")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(WATheme.ember)
                }
            }
        }
        .frame(maxWidth: .infinity)
    }

    /// 达标结算
    private func settlementBlock(_ result: SurpriseFindResult) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("找到")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(WATheme.ink)
                Text("探索值 +\(result.seekerPoints)")
                    .font(.system(size: 15, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(WATheme.teal)
                Spacer(minLength: 0)
                Text("作者 +\(result.authorPoints)")
                    .font(WAType.caption(10.5))
                    .foregroundStyle(WATheme.ink3)
            }

            Text("你把 TA 的那一眼，重新看了一遍。")
                .font(WATheme.body(12.5))
                .foregroundStyle(WATheme.ink2)

            if let achievement = result.newAchievements.first {
                HStack(spacing: 6) {
                    Text(achievement.icon).font(.system(size: 14))
                    Text("成就解锁 · \(achievement.name)")
                        .font(WAType.caption(11))
                        .foregroundStyle(WATheme.ink2)
                }
                .padding(.horizontal, 10)
                .frame(height: 28)
                .background(WATheme.amber.opacity(0.16))
                .clipShape(Capsule())
            }

            HStack(spacing: 8) {
                if let onOpenMine {
                    WASecondaryButton(title: "我的惊喜", icon: "tray.full") { onOpenMine() }
                }
                WAPrimaryButton(title: "再找一个", icon: "sparkle.magnifyingglass") {
                    closeDetail()
                }
            }
            .padding(.top, 2)
        }
        .padding(14)
        .background(WATheme.teal.opacity(0.06))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(WATheme.teal.opacity(0.22), lineWidth: 1)
        )
        .overlay(alignment: .topTrailing) {
            Circle()
                .fill(WATheme.teal.opacity(passedGlow ? 0.16 : 0.0))
                .frame(width: 120, height: 120)
                .blur(radius: 24)
                .offset(x: 26, y: -34)
                .allowsHitTesting(false)
        }
    }

    private var retryBlock: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("再往那边挪两步。")
                .font(WAType.rowTitle(14))
                .foregroundStyle(WATheme.ink)
            Text(comfortPointAwarded
                 ? "不着急，重拍一张就好。这次的 10 点是辛苦分。"
                 : "不着急，重拍一张就好。")
                .font(WAType.body(12))
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 8) {
                SurprisePhotoPickRow(
                    pickerItem: $pickerItem,
                    cameraAvailable: CameraPhotoPicker.isCameraAvailable,
                    onPickCamera: { isCameraPresented = true },
                    primaryTitle: "重拍一张",
                    albumTitle: "从相册选",
                    height: 42
                )
                Spacer(minLength: 0)
            }
        }
    }

    // MARK: 底部操作条

    @ViewBuilder
    private var detailBottomBar: some View {
        if let surprise = selected, phase == .approach {
            VStack(spacing: 6) {
                WAPrimaryButton(
                    title: "再走近 \(remainingMetersText(surprise))",
                    icon: "figure.walk",
                    action: {}
                )
                .disabled(true)
                .opacity(0.5)

                Text("到了，就给你拍的角度。")
                    .font(WAType.caption(10))
                    .foregroundStyle(WATheme.ink3)
            }
            .padding(.horizontal, WATheme.pagePadding)
            .padding(.top, 12)
            .padding(.bottom, 16)
            .background(alignment: .top) {
                ZStack(alignment: .top) {
                    WATheme.cream
                    WAHairline()
                }
                .ignoresSafeArea(edges: .bottom)
            }
        }
    }

    // MARK: - 行为

    private func bootstrap() {
        // 寻惊喜优先用上次旅程的定位（通常就是几分钟前，够算距离），
        // 没有再主动取一次，避免每次进页面都等 GPS。
        probe.startIfNeeded(storeOrigin: store.lastKnownOrigin)
        usesDemoDistance = isDemoDistance
        // 先补一次账号服务上别人埋的惊喜，再决定聚焦哪一个。
        // 没有定位时不放弃：定位一到会经 `.onChange(of: origin)` 再拉一次。
        Task { @MainActor in
            if let origin {
                await SurpriseService.shared.syncNearby(store: store, origin: origin, force: true)
            }
            focusIfNeeded()
            applyPreviewRoute()
        }
    }

    /// 定位到位 / 更新后重新拉「附近」（这是「附近永远没有惊喜」的关键修复：
    /// 原来只在 onAppear 拉一次，那时通常还没有定位，之后再也不重试）。
    private func refreshNearbyAfterLocation() async {
        guard let origin else { return }
        await SurpriseService.shared.syncNearby(store: store, origin: origin)
    }

    /// 从图鉴提示点进来：直接打开那一个惊喜的线索页
    private func focusIfNeeded() {
        guard let focusID, selected == nil else { return }
        if let target = nearbyList.first(where: { $0.id == focusID }) ?? store.surprises.first(where: { $0.id == focusID }) {
            openDetail(target)
        }
    }

    /// 真实定位迟到时，进了范围就自动切到拍摄阶段。
    /// 用 `.task` 挂载（视图消失自动取消），不要用裸 Task —— 否则全屏页关掉后循环还活着。
    private func watchArrival() async {
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard !Task.isCancelled else { return }
            guard let surprise = selected, phase == .approach, let origin else { continue }
            if GeoMath.distance(from: origin, to: surprise.location) <= surprise.radiusMeters {
                withAnimation(WAAnimation.regular) {
                    phase = .shoot
                }
                WAHaptics.medium()
            }
            let demo = isDemoDistance
            if demo != usesDemoDistance {
                usesDemoDistance = demo
            }
        }
    }

    private func openDetail(_ surprise: BuriedSurprise) {
        selected = surprise
        phase = .approach
        simulatedInRange = false
        comfortPointAwarded = false
        finderImage = nil
        finderPhotoName = nil
        outcome = nil
        findResult = nil
        isSubmitting = false
        passedGlow = false

        if distance(for: surprise) <= surprise.radiusMeters {
            phase = .shoot
            // 走进范围内给一次中等触感（design-system §3：解锁 = medium）
            WAHaptics.medium()
        }
        WAHaptics.light()
    }

    private func closeDetail() {
        withAnimation(WAAnimation.regular) {
            selected = nil
        }
        phase = .approach
    }

    /// 「演示：当作到了」= 只在 UI 上放行进入半径，**不改坐标**。
    /// 一旦放行，三条线索都视为已解锁（等于你人已经站在那个位置了）。
    private func simulateArrival() {
        simulatedInRange = true
        withAnimation(WAAnimation.regular) {
            phase = .shoot
        }
        WAHaptics.medium()
    }

    /// 收到寻者照片：算相似度 → 揭晓对比 → 达标则提交结算
    ///
    /// 远端惊喜（别人埋的）**必须**走服务端判定：本机没有作者像素，
    /// 本地算出来的是演示值，不能拿它当「找到了」。流程改成
    /// 「先拍照 → 把哈希提交给服务端 → 服务端用作者原图算真相似度并回传原图」。
    private func receive(finderImage image: UIImage, forceScore: Double? = nil) {
        guard let surprise = selected, !isSubmitting else { return }
        isSubmitting = true

        self.finderImage = image

        if surprise.isRemote, AccountService.shared.isLoggedIn {
            Task { @MainActor in
                let hash = PhotoLibraryService.dHashHex(finderImage: image)
                let claim = await SurpriseService.shared.claim(surpriseID: surprise.id, finderPhotoHash: hash)
                await finishRemoteFind(
                    surprise: surprise,
                    image: image,
                    claim: claim,
                    forceScore: forceScore
                )
            }
            return
        }

        let result = localMatch(finderImage: image, surprise: surprise, forceScore: forceScore)
        finishFind(surprise: surprise, image: image, result: result)
    }

    /// 远端惊喜：服务端判定结果 → 本机结算 + 揭晓真图
    private func finishRemoteFind(
        surprise: BuriedSurprise,
        image: UIImage,
        claim: SurpriseService.ClaimOutcome?,
        forceScore: Double?
    ) async {
        defer { isSubmitting = false }

        guard let claim else {
            // 服务端没给出结论（离线 / 已被抢先）：如实说明，不假装找到
            self.outcome = PhotoMatchOutcome(
                score: 0,
                isDemo: true,
                verdict: "没能连上服务器确认，这次先不算。连上网络后再来一次。"
            )
            withAnimation(WAAnimation.slow) { phase = .compare }
            isSubmitting = false
            return
        }

        // 用服务端算出的真相似度（拿不到就退回本地演示值，但标注为演示）
        let score = forceScore ?? claim.score
        let result: PhotoMatchOutcome
        if let score {
            result = PhotoMatchOutcome(
                score: score,
                isDemo: false,
                verdict: PhotoMatcher.verdict(for: score)
            )
        } else {
            result = PhotoMatchOutcome(
                score: 0.5,
                isDemo: true,
                verdict: "服务器没给出相似度（这条惊讶没有原图），这次按「找到了」算。"
            )
        }
        self.outcome = result

        if claim.passed == false {
            // 服务端判定不达标：不认领，惊喜继续等别人
            if !settledFailures.contains(surprise.id) {
                settledFailures.insert(surprise.id)
                comfortPointAwarded = true
            } else {
                comfortPointAwarded = false
            }
            findResult = nil
            if let photo = claim.authorPhoto {
                self.remoteAuthorPhoto = photo
            }
            WAHaptics.light()
            withAnimation(WAAnimation.slow) { phase = .compare }
            refreshSelected()
            return
        }

        if let photo = claim.authorPhoto { self.remoteAuthorPhoto = photo }
        finishFind(surprise: surprise, image: image, result: result, alreadyClaimed: true)
    }

    private func localMatch(finderImage image: UIImage, surprise: BuriedSurprise, forceScore: Double?) -> PhotoMatchOutcome {
        var result = PhotoLibraryService.match(finderImage: image, authorPhotoName: surprise.photoName)
        if let forceScore {
            result = PhotoMatchOutcome(score: forceScore, isDemo: result.isDemo, verdict: PhotoMatcher.verdict(for: forceScore))
        }
        return result
    }

    /// 本机结算 + 揭晓（本地判定与远端判定共用）
    private func finishFind(
        surprise: BuriedSurprise,
        image: UIImage,
        result: PhotoMatchOutcome,
        alreadyClaimed: Bool = false
    ) {
        self.outcome = result

        if result.passed {
            // 只有达标才落盘：不达标不留孤儿文件
            if let name = try? PhotoLibraryService.save(image) {
                finderPhotoName = name
                SurprisePhotoCache.insert(image, named: name)
            }
            let find = store.completeSurpriseFind(
                surpriseID: surprise.id,
                finderPhotoName: finderPhotoName ?? "",
                matchScore: result.score
            )
            findResult = find
            if let find {
                toasts.append(WAToast(
                    text: "找到 · 探索值 +\(find.seekerPoints)",
                    icon: "sparkles"
                ))
                if let achievement = find.newAchievements.first {
                    waAfter(0.6) {
                        appendToast(
                            WAToast(
                                text: "成就解锁 · \(achievement.name)",
                                icon: achievement.icon,
                                isAmber: true
                            )
                        )
                    }
                }
            }
            WAHaptics.success()
            passedGlow = true

            // 远端惊喜兜底：未登录 / 老路径没走服务端判定时也要通知一次。
            if surprise.isRemote, !alreadyClaimed, AccountService.shared.isLoggedIn {
                Task { @MainActor in
                    let claim = await SurpriseService.shared.claim(surpriseID: surprise.id, finderPhotoHash: nil)
                    if claim == nil {
                        appendToast(WAToast(
                            text: "服务器上这条已被别人抢先找到",
                            icon: "clock.badge.checkmark"
                        ))
                    }
                }
            }
        } else {
            // 不达标：同一条惊喜只在第一次给 +10 辛苦分（反复重拍不该刷分），
            // 惊喜继续等别人 —— 所以这里不落盘 finderPhotoName。
            if !settledFailures.contains(surprise.id) {
                _ = store.completeSurpriseFind(
                    surpriseID: surprise.id,
                    finderPhotoName: "",
                    matchScore: result.score
                )
                settledFailures.insert(surprise.id)
                comfortPointAwarded = true
            } else {
                comfortPointAwarded = false
            }
            findResult = nil
            WAHaptics.light()
        }

        withAnimation(WAAnimation.slow) {
            phase = .compare
        }
        isSubmitting = false

        // 达标后刷新 detail 里那份 surprise 副本（状态已变 found）
        refreshSelected()

        // 远端惊喜已由服务端回传原图（claim.authorPhoto），本地缓存一次，
        // 兜底再走一遍取图（老路径 / 未登录）—— 都不会在拍照前泄露。
        if result.passed, surprise.isRemote, remoteAuthorPhoto == nil {
            Task { @MainActor in
                await loadRemoteAuthorPhotoIfNeeded(surprise)
            }
        }
    }

    private func refreshSelected() {
        guard let current = selected else { return }
        if let updated = store.surprises.first(where: { $0.id == current.id }) {
            selected = updated
        }
    }

    // MARK: 距离 / 线索

    private func distance(for surprise: BuriedSurprise) -> Double {
        guard let origin else { return .greatestFiniteMagnitude }
        return GeoMath.distance(from: origin, to: surprise.location)
    }

    private func distanceText(_ surprise: BuriedSurprise) -> String {
        guard origin != nil else { return "位置未知" }
        let meters = Int(distance(for: surprise).rounded())
        // 设计稿口径是「480 m」，1 公里内不换算成 km，免得 320m 显示成 0.3km 丢精度
        if meters < 1000 {
            return "\(meters) m"
        }
        return WAFormat.distanceKilometers(meters)
    }

    private func remainingMetersText(_ surprise: BuriedSurprise) -> String {
        let meters = Int((distance(for: surprise) - surprise.radiusMeters).rounded())
        return "\(max(0, meters)) m"
    }

    private func remainingMeters(_ surprise: BuriedSurprise) -> Double {
        max(0, distance(for: surprise) - surprise.radiusMeters)
    }

    /// 三阶阈值：按 radiusMeters 自适应（半径 60m 时正好 ≈ 400 / 200 / 60）
    private func clueThresholds(for surprise: BuriedSurprise) -> [Double] {
        let radius = max(20, surprise.radiusMeters)
        return [radius * 6.5, radius * 3.3, radius]
    }

    private func unlockedClueCount(for surprise: BuriedSurprise) -> Int {
        // 进了拍摄阶段（真实走入范围，或点了明确标注的「当作到了」）→ 三条全开
        if phase != .approach { return 3 }
        let meters = distance(for: surprise)
        let thresholds = clueThresholds(for: surprise)
        return thresholds.filter { meters <= $0 }.count
    }

    private func lockedClueCopy(_ surprise: BuriedSurprise, index: Int) -> String {
        let thresholds = clueThresholds(for: surprise)
        guard index < thresholds.count else { return "到了你就知道" }
        let gap = Int(max(0, distance(for: surprise) - thresholds[index]).rounded())
        if gap <= 0 { return "到了你就知道" }
        return "再走近 \(gap) m，解锁第\(WAFormat.chineseIndex(index))条线索"
    }

    private func approachHint(_ surprise: BuriedSurprise) -> String? {
        let gap = remainingMeters(surprise)
        guard gap > 0 else { return nil }
        return "还有 \(Int(gap.rounded())) 米到可以拍的位置。"
    }

    // MARK: 作者照片（只在 compare 阶段被调用）

    private func authorImage(for surprise: BuriedSurprise) -> UIImage? {
        if let remoteAuthorPhoto { return remoteAuthorPhoto }
        return SurprisePhotoCache.image(named: surprise.photoName)
    }

    /// 远端惊喜：拍完揭晓时去服务端取作者原图（服务端只在认领后才给）。
    /// 取到之前对比页显示明确的「演示照片」替身，绝不冒充作者真图。
    private func loadRemoteAuthorPhotoIfNeeded(_ surprise: BuriedSurprise) async {
        guard surprise.isRemote, !PhotoLibraryService.exists(surprise.photoName) else { return }
        await SurpriseService.shared.fetchAuthorPhoto(store: store, surpriseID: surprise.id)
        refreshSelected()
    }

    /// 演示种子没有像素文件 → 生成一张明确标注「演示照片」的替身，
    /// 让「并排对比」在演示时也能成立，但绝不冒充作者真图。
    private func demoStandInImage(for surprise: BuriedSurprise) -> UIImage {
        PhotoLibraryService.demoStandInImage(seed: surprise.id)
    }

    // MARK: 杂项

    private func appendToast(_ toast: WAToast) {
        withAnimation(WAAnimation.regular) {
            toasts.append(toast)
        }
    }

    #if DEBUG
    /// 给演示种子惊喜补一份「作者原图」，让真实 dHash 分支可以被走查/截图。
    /// 只在 DEBUG + 显式 preview 入口时执行，不影响产品路径。
    private func seedAuthorPhoto(for surprise: BuriedSurprise, image: UIImage? = nil) {
        guard !PhotoLibraryService.exists(surprise.photoName) else { return }
        let image = image ?? PhotoLibraryService.demoStandInImage(seed: surprise.id + "-author")
        guard let saved = try? PhotoLibraryService.save(image) else { return }
        // save() 会生成新 UUID 文件名，这里改名成种子记录里的那个名字
        let target = PhotoLibraryService.url(for: surprise.photoName)
        try? FileManager.default.removeItem(at: target)
        try? FileManager.default.moveItem(at: PhotoLibraryService.url(for: saved), to: target)
        SurprisePhotoCache.insert(image, named: surprise.photoName)
    }
    #endif

    /// 截图 / 走查专用：`SIMCTL_CHILD_WA_PREVIEW=seek|seek-detail|seek-compare`
    private func applyPreviewRoute() {
        #if DEBUG
        let mode = ProcessInfo.processInfo.environment["WA_PREVIEW"] ?? ""
        guard ["seek-detail", "seek-shoot", "seek-compare", "seek-miss", "seek-compare-real", "seek-compare-same"].contains(mode) else { return }
        guard let first = nearbyList.first else { return }

        // 「真实 dHash」分支：真有作者原图时才会走的那条路。
        // 单机演示里预置种子没有像素文件，所以这里给它补一份，验证 isDemo == false 的完整链路。
        if mode == "seek-compare-real" {
            seedAuthorPhoto(for: first)
        } else if mode == "seek-compare-same" {
            // 同一构图（只是尺寸不同）→ 真实 dHash 应给出高分，用来确认算法不是恒 0
            seedAuthorPhoto(for: first, image: PhotoLibraryService.debugPlaceholderImage(size: CGSize(width: 600, height: 800)))
        }

        waAfter(0.35) {
            openDetail(first)
            guard mode != "seek-detail" else { return }
            waAfter(0.6) {
                simulateArrival()
                guard mode != "seek-shoot" else { return }
                waAfter(0.5) {
                    switch mode {
                    case "seek-miss":
                        // 用一张「完全不同的画面」强制走不达标分支，用于设计走查
                        receive(finderImage: PhotoLibraryService.debugContrastImage(), forceScore: 0.28)
                    case "seek-compare-real":
                        // 真实的 dHash 对比：作者原图与寻者照片是两张不同的图，
                        // 分数完全由 PhotoMatcher 算出来（不注入）。
                        receive(finderImage: PhotoLibraryService.debugPlaceholderImage(size: CGSize(width: 700, height: 930)))
                    case "seek-compare-same":
                        // 同构图（换尺寸）：真实链路下应当高分通过，用来验证 dHash 不是恒 0
                        receive(finderImage: PhotoLibraryService.debugPlaceholderImage(size: CGSize(width: 500, height: 660)))
                    default:
                        receive(finderImage: PhotoLibraryService.debugPlaceholderImage())
                    }
                }
            }
        }
        #endif
    }
}
