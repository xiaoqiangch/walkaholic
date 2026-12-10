import SwiftUI
import UIKit

// MARK: - 我的埋惊喜 + 首页入口卡
//
// 这个文件同时提供三件东西：
// 1. `SurpriseHubCard` —— 首页「惊喜社区」入口卡（Lead 已插入 HomeView）；
// 2. `SurprisesView`   —— 我的：我埋的 / 我找到的；
// 3. 三个页面共用的纸感小构件（页头、照片帧、徽章、toast 层、照片缓存）。
//
// 首页接入代码（Lead 已加，留档）：
//
//     SurpriseHubCard(store: store)
//         .padding(.top, 20)
//
// 卡片自带 fullScreenCover，出埋 / 寻 / 我的三个页面，调用方不需要管导航。

// MARK: - 首页入口卡

struct SurpriseHubCard: View {

    let store: WalkaholicStore

    @State private var destination: SurpriseDestination?

    private var waitingCount: Int {
        store.explorableSurprises(near: store.lastKnownOrigin).count
    }

    private var buriedCount: Int { store.mySurprises.count }
    private var foundCount: Int { store.profile.surprisesSeeked }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            WASectionHeader(
                title: "惊喜社区",
                trailingTitle: "我埋了 \(buriedCount) · 找到 \(foundCount)"
            )

            Text("留一张照片给陌生人，或者去找到别人的。")
                .font(.system(size: 13))
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 8) {
                hubButton(
                    title: "埋下一个",
                    systemName: "plus.viewfinder",
                    emphasized: true,
                    action: { destination = .bury }
                )
                hubButton(
                    title: waitingCount > 0 ? "去寻宝 · \(waitingCount)" : "去寻宝",
                    systemName: "magnifyingglass",
                    emphasized: false,
                    action: { destination = .seek }
                )
            }

            Button {
                destination = .mine
            } label: {
                HStack(spacing: 2) {
                    Text("我的惊喜")
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .semibold))
                    if store.unreadReceiptCount > 0 {
                        Circle()
                            .fill(WATheme.ember)
                            .frame(width: 7, height: 7)
                            .padding(.leading, 3)
                            .accessibilityHidden(true)
                    }
                }
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(WATheme.amberDeep)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(store.unreadReceiptCount > 0
                                ? "查看我埋的和我找到的惊喜，有 \(store.unreadReceiptCount) 条新回执"
                                : "查看我埋的和我找到的惊喜")

            if let receipt = store.latestUnreadReceipt {
                Button {
                    destination = .mine
                    WAHaptics.light()
                } label: {
                    HStack(spacing: 6) {
                        Text("\(receipt.finderName) 找到了你埋在\(receipt.areaLabel.isEmpty ? "那儿的" : "「\(receipt.areaLabel)」的")照片")
                            .font(.system(size: 12))
                            .foregroundStyle(WATheme.ember)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 4)
                        Text("查看")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(WATheme.ember)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(WATheme.ember)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(WATheme.ember.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(WAPressEffectStyle())
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
        }
        .fullScreenCover(item: $destination) { destination in
            switch destination {
            case .bury:
                BurySurpriseView(
                    store: store,
                    onClose: { self.destination = nil },
                    onOpenSeek: { self.destination = .seek },
                    onOpenMine: { self.destination = .mine }
                )
            case .seek:
                SeekSurpriseView(
                    store: store,
                    onClose: { self.destination = nil },
                    onOpenBury: { self.destination = .bury },
                    onOpenMine: { self.destination = .mine }
                )
            case .mine:
                SurprisesView(
                    store: store,
                    onClose: { self.destination = nil },
                    onOpenBury: { self.destination = .bury },
                    onOpenSeek: { self.destination = .seek }
                )
            }
        }
        .onAppear(perform: applyPreviewRoute)
        .task {
            // 每次看到入口卡都轻量拉一次「被找到」回执；失败静默（不打扰浏览）
            await SurpriseService.shared.syncMine(store: store)
        }
    }

    private func hubButton(title: String, systemName: String, emphasized: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: systemName)
                    .font(.system(size: 13, weight: .semibold))
                Text(title)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                    .minimumScaleFactor(0.82)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 44)
            .foregroundStyle(emphasized ? WATheme.amberDeep : WATheme.ink)
            .background(emphasized ? WATheme.amberSoft : WATheme.sunken)
            .clipShape(RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous)
                    .strokeBorder(emphasized ? WATheme.amber.opacity(0.28) : Color.clear, lineWidth: 1)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    /// 截图 / 走查专用：`SIMCTL_CHILD_WA_PREVIEW=bury|seek|surprises`
    private func applyPreviewRoute() {
        let preview = ProcessInfo.processInfo.environment["WA_PREVIEW"] ?? ""
        #if DEBUG
        // 照片算法自检（日志里看 [dhash-selfcheck]）
        if preview == "dhash-check" {
            PhotoLibraryService.runSelfCheck()
            return
        }
        #endif
        switch preview {
        case "bury", "bury-filled", "bury-done": destination = .bury
        case "seek", "seek-detail", "seek-shoot", "seek-compare", "seek-compare-real", "seek-compare-same", "seek-miss": destination = .seek
        case "surprises", "surprises-filled": destination = .mine
        default: break
        }
    }
}

/// 三个惊喜页面的路由（HubCard 内部使用）
enum SurpriseDestination: String, Identifiable {
    case bury, seek, mine

    var id: String { rawValue }
}

// MARK: - 我的惊喜 SurprisesView

struct SurprisesView: View {

    let store: WalkaholicStore
    var onClose: () -> Void = {}
    var onOpenBury: (() -> Void)? = nil
    var onOpenSeek: (() -> Void)? = nil

    private var buried: [BuriedSurprise] { store.mySurprises }
    private var waiting: [BuriedSurprise] { buried.filter(\.isWaiting) }
    private var caught: [BuriedSurprise] { buried.filter { $0.status == .found } }
    private var foundByMe: [BuriedSurprise] {
        store.surprises.filter { $0.status == .found && $0.finderName == store.profile.displayName }
    }
    private var unreadReceipts: [SurpriseReceipt] {
        store.receipts.filter(\.isUnread)
    }

    var body: some View {
        ZStack {
            WAPaperBackground()

            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    SurpriseScreenHeader(
                        eyebrow: "我的",
                        title: "惊喜",
                        onClose: onClose
                    )
                    .padding(.horizontal, WATheme.pagePadding)

                    statsCard
                        .padding(.horizontal, WATheme.pagePadding)
                        .padding(.top, 16)

                    if !unreadReceipts.isEmpty {
                        receiptBanner
                            .padding(.horizontal, WATheme.pagePadding)
                            .padding(.top, 12)
                    }

                    buriedSection
                        .padding(.horizontal, WATheme.pagePadding)
                        .padding(.top, 26)

                    foundSection
                        .padding(.horizontal, WATheme.pagePadding)
                        .padding(.top, 26)

                    Text("登录后埋下的惊喜会共享到服务器，附近的步迷才能找到；未登录时只存在本机。")
                        .font(WAType.caption(10.5))
                        .foregroundStyle(WATheme.ink3)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, WATheme.pagePadding)
                        .padding(.top, 22)
                        .padding(.bottom, 30)
                }
                .padding(.top, 6)
            }
        }
        .waTypeBounds()
        .onAppear(perform: seedPreviewDataIfNeeded)
        .task {
            // 进「我的惊喜」时补一次：登录后之前没传上去的，这里会自动传上去
            await SurpriseService.shared.flushPending(store: store)
            await SurpriseService.shared.syncMine(store: store)
        }
    }

    /// 截图 / 走查专用：`SIMCTL_CHILD_WA_PREVIEW=surprises-filled`
    /// 往 store 里塞两条真实形状的记录（照片用代码生成的占位图），验证列表排版。
    private func seedPreviewDataIfNeeded() {
        #if DEBUG
        guard ProcessInfo.processInfo.environment["WA_PREVIEW"] == "surprises-filled" else { return }
        guard store.mySurprises.isEmpty else { return }

        let here = store.lastKnownOrigin ?? SurpriseLocation.demoPoint

        // ① 我埋的（等待中）
        if let name = try? PhotoLibraryService.save(PhotoLibraryService.demoStandInImage(seed: "preview-buried-1")) {
            store.burySurprise(
                message: "这张是我在等一杯咖啡时拍的。柜台后面那盏灯，晚上会有很软的一圈光。",
                photoName: name,
                location: here,
                areaLabel: "静安 · 街角",
                hint: "往灯最暖的那扇窗走。"
            )
        }

        // ② 我埋的（已被找到）+ 寻者复刻图
        if let finderName = try? PhotoLibraryService.save(PhotoLibraryService.demoStandInImage(seed: "preview-found-2")),
           let index = store.surprises.firstIndex(where: { $0.isMine }) {
            store.surprises[index].status = .found
            store.surprises[index].finderName = "小满"
            store.surprises[index].foundAt = Date().addingTimeInterval(-3_600)
            store.surprises[index].finderPhotoName = finderName
            store.surprises[index].matchScore = 0.78
        }

        // ③ 我找到的（别人埋的 + 我的复刻）
        if let myName = try? PhotoLibraryService.save(PhotoLibraryService.demoStandInImage(seed: "preview-mine-3")),
           let index = store.surprises.firstIndex(where: { $0.isWaiting && !$0.isMine }) {
            store.surprises[index].status = .found
            store.surprises[index].finderName = store.profile.displayName
            store.surprises[index].foundAt = Date().addingTimeInterval(-7_200)
            store.surprises[index].finderPhotoName = myName
            store.surprises[index].matchScore = 0.86
        }
        #endif
    }

    // MARK: 统计

    /// 被找到的回执：这是作者唯一的「我留下的东西被人看见」的反馈
    private var receiptBanner: some View {
        WACard(padding: 14, background: WATheme.ember.opacity(0.08)) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(WATheme.ember)
                    Text(unreadReceipts.count == 1 ? "有人找到了你埋的照片" : "有 \(unreadReceipts.count) 条新回执")
                        .font(WAType.rowTitle(13))
                        .foregroundStyle(WATheme.ink)
                    Spacer(minLength: 0)
                    Button("知道了") {
                        store.markReceiptsRead()
                        WAHaptics.light()
                    }
                    .font(WAType.caption(12))
                    .foregroundStyle(WATheme.ember)
                    .buttonStyle(.plain)
                }

                ForEach(unreadReceipts.prefix(3)) { receipt in
                    HStack(spacing: 6) {
                        Text("·")
                            .foregroundStyle(WATheme.ember)
                        Text(receiptLine(receipt))
                            .font(WAType.caption(12))
                            .foregroundStyle(WATheme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    private func receiptLine(_ receipt: SurpriseReceipt) -> String {
        let area = receipt.areaLabel.isEmpty ? "你埋的地方" : receipt.areaLabel
        return "\(receipt.finderName) 在「\(area)」拍到了同款 · \(WAFormat.relative(receipt.foundAt))"
    }

    private var statsCard: some View {
        WACard(padding: 16, background: WATheme.paper) {
            WAStatsRow(items: [
                ("\(buried.count)", "我埋的"),
                ("\(caught.count)", "被找到"),
                ("\(foundByMe.count)", "我找到的")
            ])
        }
    }

    // MARK: 我埋的

    private var buriedSection: some View {
        VStack(alignment: .leading, spacing: 11) {
            WASectionHeader(title: "我埋的", trailingTitle: buried.isEmpty ? nil : "等待中 \(waiting.count) · 被找到 \(caught.count)")

            if buried.isEmpty {
                emptyBuryCard
            } else {
                ForEach(buried) { surprise in
                    buriedRow(surprise)
                }
            }
        }
    }

    private var emptyBuryCard: some View {
        WACard(padding: 0) {
            WAEmptyState(
                title: "你还没埋下过惊喜。",
                subtitle: "找一个你觉得好的地方，放一张照片在那儿。"
            )

            if let onOpenBury {
                WASecondaryButton(title: "埋下一个", icon: "plus.viewfinder") {
                    onOpenBury()
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
        }
    }

    private func hasUnreadReceipt(_ surprise: BuriedSurprise) -> Bool {
        store.receipts.contains { $0.id == surprise.id && $0.isUnread }
    }

    private func buriedRow(_ surprise: BuriedSurprise) -> some View {
        WACard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .center, spacing: 11) {
                    SurpriseThumb(name: surprise.photoName, layout: .fixed(CGSize(width: 54, height: 68)))
                        .overlay(alignment: .bottomTrailing) {
                            Text(surprise.authorEmoji)
                                .font(.system(size: 14))
                                .offset(x: 4, y: 4)
                        }

                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(surprise.areaLabel)
                                .font(WAType.rowTitle(13))
                                .foregroundStyle(WATheme.ink)
                                .lineLimit(1)
                            Spacer(minLength: 0)
                            if hasUnreadReceipt(surprise) {
                                Text("新")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1.5)
                                    .background(WATheme.ember)
                                    .clipShape(Capsule())
                            }
                            SurpriseStatusBadge(status: surprise.status)
                        }

                        Text(surprise.message)
                            .font(WAType.body(12.5))
                            .foregroundStyle(WATheme.ink2)
                            .lineLimit(2)
                            .fixedSize(horizontal: false, vertical: true)

                        HStack(spacing: 5) {
                            Text("埋于 \(WAFormat.relative(surprise.createdAt))")
                                .font(WAType.caption(10.5))
                                .foregroundStyle(WATheme.ink3)
                            if surprise.isUploaded {
                                Label("已共享", systemImage: "checkmark.icloud")
                                    .font(WAType.caption(10.5))
                                    .foregroundStyle(WATheme.teal)
                            } else if surprise.isMine {
                                Label("仅本机", systemImage: "iphone")
                                    .font(WAType.caption(10.5))
                                    .foregroundStyle(WATheme.ink3)
                            }
                        }
                    }
                }

                if surprise.status == .found {
                    WAHairline()
                    foundNote(surprise)
                }
            }
        }
    }

    private func foundNote(_ surprise: BuriedSurprise) -> some View {
        HStack(spacing: 10) {
            SurpriseThumb(name: surprise.photoName, layout: .fixed(CGSize(width: 40, height: 50)))
            Image(systemName: "arrow.left.arrow.right")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(WATheme.ink3)
            SurpriseThumb(name: surprise.finderPhotoName ?? "", layout: .fixed(CGSize(width: 40, height: 50)))

            VStack(alignment: .leading, spacing: 2) {
                Text("被 \(surprise.finderName ?? "有人") 找到了")
                    .font(WAType.rowTitle(12.5))
                    .foregroundStyle(WATheme.ink)
                if let score = surprise.matchScore {
                    Text("\(Int((score * 100).rounded()))% 像 · \(WAFormat.relative(surprise.foundAt ?? surprise.createdAt))")
                        .font(WAType.caption(10.5))
                        .foregroundStyle(WATheme.teal)
                }
            }

            Spacer(minLength: 0)
        }
    }

    // MARK: 我找到的

    private var foundSection: some View {
        VStack(alignment: .leading, spacing: 11) {
            WASectionHeader(title: "我找到的", trailingTitle: foundByMe.isEmpty ? nil : "\(foundByMe.count) 张")

            if foundByMe.isEmpty {
                WACard(padding: 0) {
                    WAEmptyState(
                        title: "还没找到别人的照片。",
                        subtitle: "附近有几个惊喜在等你。"
                    )
                    if let onOpenSeek {
                        WASecondaryButton(title: "去寻宝", icon: "sparkle.magnifyingglass") {
                            onOpenSeek()
                        }
                        .padding(.horizontal, 16)
                        .padding(.bottom, 16)
                    }
                }
            } else {
                ForEach(foundByMe) { surprise in
                    foundByMeRow(surprise)
                }
            }
        }
    }

    private func foundByMeRow(_ surprise: BuriedSurprise) -> some View {
        WACard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .center, spacing: 9) {
                    Text(surprise.authorEmoji)
                        .font(.system(size: 16))
                        .frame(width: 30, height: 30)
                        .background(WATheme.paper2)
                        .clipShape(Circle())
                        .overlay(Circle().stroke(WATheme.line, lineWidth: 1))

                    Text("\(surprise.authorName) 埋在 · \(surprise.areaLabel)")
                        .font(WAType.rowTitle(12.5))
                        .foregroundStyle(WATheme.ink)
                        .lineLimit(1)

                    Spacer(minLength: 0)

                    if let score = surprise.matchScore {
                        Text("\(Int((score * 100).rounded()))% 像")
                            .font(.system(size: 12.5, weight: .bold))
                            .foregroundStyle(WATheme.teal)
                            .padding(.horizontal, 8)
                            .frame(height: 22)
                            .background(WATheme.teal.opacity(0.12))
                            .clipShape(Capsule())
                    }
                }

                HStack(spacing: 8) {
                    pairTile(title: "TA 的", name: surprise.photoName)
                    pairTile(title: "你的", name: surprise.finderPhotoName ?? "")
                }

                Text(surprise.message)
                    .font(WAType.body(12))
                    .foregroundStyle(WATheme.ink2)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func pairTile(title: String, name: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            SurpriseThumb(name: name, layout: .fill(aspect: 0.8))
                .frame(maxWidth: .infinity)
            Text(title)
                .font(WAType.caption(10))
                .foregroundStyle(WATheme.ink3)
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: - 共用叶子组件（三个页面都用）
//
// 这些是「纸卡里的零件」，不是新视觉：圆角、描边、字号全部取既有 token。

/// 页面头：左关闭 / 返回，中间微标 + 标题，右侧可选一个文字动作。
struct SurpriseScreenHeader: View {
    var eyebrow: String? = nil
    var title: String
    var onClose: (() -> Void)? = nil
    var onBack: (() -> Void)? = nil
    var trailingLabel: String? = nil
    var onTrailing: (() -> Void)? = nil

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            if let onBack {
                circleButton(systemName: "chevron.left", label: "返回", action: onBack)
            } else if let onClose {
                circleButton(systemName: "xmark", label: "关闭", action: onClose)
            } else {
                Color.clear.frame(width: 32, height: 32)
            }

            VStack(alignment: .leading, spacing: 2) {
                if let eyebrow {
                    Text(eyebrow)
                        .font(WAType.micro())
                        .tracking(1.1)
                        .foregroundStyle(WATheme.ink3)
                }
                Text(title)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(WATheme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }

            Spacer(minLength: 0)

            if let trailingLabel, let onTrailing {
                Button(action: onTrailing) {
                    Text(trailingLabel)
                        .font(WAType.caption(11))
                        .foregroundStyle(WATheme.ink2)
                        .padding(.horizontal, 11)
                        .frame(height: 28)
                        .background(WATheme.paper)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(WATheme.line, lineWidth: 1))
                }
                .buttonStyle(WAPressEffectStyle())
            }
        }
        .frame(height: 46)
    }

    private func circleButton(systemName: String, label: String, action: @escaping () -> Void) -> some View {
        WAIconButton(systemName: systemName, size: 32, action: action)
            .accessibilityLabel(label)
    }
}

/// 照片帧：16pt 圆角 + 发丝描边；文件不在本机时给一张诚实的占位纸。
///
/// 尺寸用两种显式布局，而不是「先 Group 再 frame」：
/// `.fixed` 给缩略图撑确切尺寸；`.fill` 用 aspectRatio 让并排对比自适应卡片宽度。
/// 关键是**先定框、再 overlay 画图、最后裁圆角** —— 直接对 `scaledToFill` 的 Image
/// 套 frame 会按图片固有尺寸撑开，把卡片顶破。
struct SurpriseThumb: View {

    enum Layout {
        case fixed(CGSize)
        /// 宽度跟随容器，高度 = 宽度 / aspect
        case fill(aspect: CGFloat)
    }

    let name: String
    var layout: Layout = .fixed(CGSize(width: 54, height: 68))

    private var image: UIImage? { SurprisePhotoCache.image(named: name) }

    var body: some View {
        frameView
            .overlay {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else {
                    placeholder
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(WATheme.ink.opacity(0.08), lineWidth: 1)
            )
            .accessibilityLabel(image == nil ? "照片不在这台手机上" : "一张埋下的照片")
    }

    @ViewBuilder
    private var frameView: some View {
        switch layout {
        case .fixed(let size):
            Color.clear.frame(width: size.width, height: size.height)
        case .fill(let aspect):
            Color.clear.aspectRatio(aspect, contentMode: .fit)
        }
    }

    private var placeholder: some View {
        ZStack {
            WAKraft.thumbGradient
            VStack(spacing: 3) {
                Text("?")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(WATheme.ink3)
                Text("照片不在本机")
                    .font(.system(size: 10.5))
                    .foregroundStyle(WATheme.ink3)
                    .multilineTextAlignment(.center)
            }
            .padding(2)
        }
    }
}

/// 状态徽章：等待中 / 已被找到 / 演示
struct SurpriseStatusBadge: View {
    let status: BuriedSurprise.Status

    var body: some View {
        let style = styleInfo
        Text(style.0)
            .font(.system(size: 12, weight: .bold))
            .tracking(0.2)
            .foregroundStyle(style.1)
            .padding(.horizontal, 8)
            .frame(height: 20)
            .background(style.1.opacity(0.12))
            .clipShape(Capsule())
            .overlay(Capsule().stroke(style.1.opacity(0.3), lineWidth: 1))
    }

    private var styleInfo: (String, Color) {
        switch status {
        case .waiting: return ("等待中", WATheme.amberDeep)
        case .found: return ("已找到", WATheme.teal)
        case .retired: return ("已收回", WATheme.ink3)
        }
    }
}

/// 小徽章（距离 / 「演示位置」这类）
struct SurprisePill: View {
    let text: String
    var icon: String? = nil
    var tint: Color = WATheme.ink2
    var background: Color = WATheme.paper2

    var body: some View {
        HStack(spacing: 3) {
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: 11.5, weight: .semibold))
            }
            Text(text)
                .font(.system(size: 12.5, weight: .semibold))
                .monospacedDigit()
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 9)
        .frame(height: 22)
        .background(background)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(tint.opacity(0.22), lineWidth: 1))
    }
}

/// 「演示」标注：全程可见，不让用户误以为自己真的在那个坐标上
struct SurpriseDemoTag: View {
    var body: some View {
        SurprisePill(
            text: "演示位置",
            icon: "info.circle",
            tint: WATheme.ember,
            background: WATheme.ember.opacity(0.10)
        )
    }
}

/// 底部 toast 堆叠层（与揭晓页一致的贴底样式）
struct SurpriseToastLayer: View {
    let toasts: [WAToast]
    let onDismiss: (WAToast) -> Void

    var body: some View {
        VStack(spacing: 8) {
            Spacer(minLength: 0)
            ForEach(toasts) { toast in
                WAToastView(toast: toast) { onDismiss(toast) }
                    .id(toast.id)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .padding(.horizontal, WATheme.pagePadding)
        .padding(.bottom, 30)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .animation(WAAnimation.regular, value: toasts.map(\.id))
        .allowsHitTesting(false)
    }
}

// MARK: - 照片缓存
//
// 同一张照片可能在列表里出现多次（作者图 / 寻者图 / 对比图），
// 同步读盘 + 解码不贵，但每帧都做会掉帧；这里给一层极小缓存。

enum SurprisePhotoCache {
    private static let cache = NSCache<NSString, UIImage>()

    static func image(named name: String) -> UIImage? {
        guard !name.isEmpty else { return nil }
        if let cached = cache.object(forKey: name as NSString) { return cached }
        guard let image = PhotoLibraryService.load(named: name) else { return nil }
        cache.setObject(image, forKey: name as NSString)
        return image
    }

    static func insert(_ image: UIImage, named name: String) {
        cache.setObject(image, forKey: name as NSString)
    }
}

// MARK: - 文案小工具

extension String {
    var surpriseTrimmed: String {
        trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// 空串 → nil（提示是可选的）
    var surpriseOptional: String? {
        let trimmed = surpriseTrimmed
        return trimmed.isEmpty ? nil : trimmed
    }
}
