import SwiftUI

// MARK: - 地貌视觉纹章（极简测绘徽记：6 种地貌轮廓 + 爵位星点）

struct TerritoryCrestView: View {

    let feature: TerritoryFeature
    let rankOrder: Int
    var size: CGFloat = 52

    private var stroke: Color { TerritoryStyle.color(hex: feature.colorHex) }
    private var accentBg: Color { TerritoryStyle.color(hex: feature.accentBgHex) }

    var body: some View {
        Canvas { context, canvasSize in
            let s = min(canvasSize.width, canvasSize.height)
            let scale = s / 56.0
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: x * scale, y: y * scale)
            }

            // 底座圆角方印
            let badgeRect = CGRect(x: 5 * scale, y: 5 * scale, width: 46 * scale, height: 46 * scale)
            let badgePath = Path(roundedRect: badgeRect, cornerRadius: 11 * scale)
            context.fill(badgePath, with: .color(accentBg))
            context.stroke(badgePath, with: .color(stroke), lineWidth: 1.6 * scale)

            // 伯爵及以上附加外廓细框
            if rankOrder >= 4 {
                let outerRect = CGRect(x: 3 * scale, y: 3 * scale, width: 50 * scale, height: 50 * scale)
                let outerPath = Path(roundedRect: outerRect, cornerRadius: 13 * scale)
                context.stroke(outerPath, with: .color(stroke.opacity(0.35)), lineWidth: 1.2 * scale)
            }

            // 顶部爵位星点（1..5）
            let pipCount = min(5, max(0, rankOrder))
            if pipCount > 0 {
                let gap: CGFloat = 5.5
                let startX: CGFloat = 28 - (CGFloat(pipCount - 1) * gap) / 2
                let r: CGFloat = 1.6 * scale
                for i in 0..<pipCount {
                    let cx = (startX + CGFloat(i) * gap) * scale
                    let cy: CGFloat = 9.5 * scale
                    let dot = Path(ellipseIn: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
                    context.fill(dot, with: .color(stroke))
                }
            }

            // 地貌纹章主图案
            switch feature.crest {
            case "ridge":
                var ridge = Path()
                ridge.move(to: pt(10, 38))
                ridge.addLine(to: pt(20, 22))
                ridge.addLine(to: pt(27, 32))
                ridge.addLine(to: pt(35, 18))
                ridge.addLine(to: pt(46, 38))
                ridge.closeSubpath()
                context.stroke(ridge, with: .color(stroke), style: StrokeStyle(lineWidth: 2.1 * scale, lineJoin: .round))

                var base = Path()
                base.move(to: pt(14, 42))
                base.addLine(to: pt(42, 42))
                context.stroke(base, with: .color(stroke.opacity(0.5)), style: StrokeStyle(lineWidth: 1.5 * scale, lineCap: .round))

            case "wave":
                func wavePath(y: CGFloat) -> Path {
                    var p = Path()
                    p.move(to: pt(11, y))
                    p.addQuadCurve(to: pt(23, y), control: pt(17, y - 4))
                    p.addQuadCurve(to: pt(35, y), control: pt(29, y + 4))
                    p.addQuadCurve(to: pt(45, y), control: pt(40, y - 4))
                    return p
                }
                context.stroke(wavePath(y: 25), with: .color(stroke), style: StrokeStyle(lineWidth: 2.2 * scale, lineCap: .round))
                context.stroke(wavePath(y: 33), with: .color(stroke.opacity(0.72)), style: StrokeStyle(lineWidth: 2.2 * scale, lineCap: .round))
                let dotR = 2.2 * scale
                let sun = Path(ellipseIn: CGRect(x: 28 * scale - dotR, y: 17 * scale - dotR, width: dotR * 2, height: dotR * 2))
                context.fill(sun, with: .color(stroke))

            case "leaf":
                var leaf = Path()
                leaf.move(to: pt(18, 39))
                leaf.addQuadCurve(to: pt(39, 17), control: pt(18, 24))
                leaf.addQuadCurve(to: pt(18, 39), control: pt(38, 34))
                context.stroke(leaf, with: .color(stroke), style: StrokeStyle(lineWidth: 2.1 * scale, lineJoin: .round))

                var vein = Path()
                vein.move(to: pt(18, 39))
                vein.addLine(to: pt(32, 24))
                context.stroke(vein, with: .color(stroke), style: StrokeStyle(lineWidth: 1.7 * scale, lineCap: .round))

            case "arch":
                var eave = Path()
                eave.move(to: pt(13, 24))
                eave.addQuadCurve(to: pt(43, 24), control: pt(28, 20))
                context.stroke(eave, with: .color(stroke), style: StrokeStyle(lineWidth: 2.2 * scale, lineCap: .round))

                var frame = Path()
                frame.move(to: pt(17, 24))
                frame.addLine(to: pt(17, 39))
                frame.move(to: pt(39, 24))
                frame.addLine(to: pt(39, 39))
                frame.move(to: pt(13, 39))
                frame.addLine(to: pt(43, 39))
                context.stroke(frame, with: .color(stroke), style: StrokeStyle(lineWidth: 2.0 * scale, lineCap: .round))

                var gate = Path()
                gate.move(to: pt(23, 39))
                gate.addLine(to: pt(23, 32))
                gate.addArc(center: pt(28, 32), radius: 5 * scale, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
                gate.addLine(to: pt(33, 39))
                context.stroke(gate, with: .color(stroke), lineWidth: 1.8 * scale)

            case "grid":
                var grid = Path()
                grid.move(to: pt(14, 21)); grid.addLine(to: pt(42, 21))
                grid.move(to: pt(14, 35)); grid.addLine(to: pt(42, 35))
                grid.move(to: pt(22, 15)); grid.addLine(to: pt(22, 41))
                grid.move(to: pt(34, 15)); grid.addLine(to: pt(34, 41))
                context.stroke(grid, with: .color(stroke), style: StrokeStyle(lineWidth: 1.9 * scale, lineCap: .round))

                let dotR = 2.8 * scale
                let node = Path(ellipseIn: CGRect(x: 28 * scale - dotR, y: 28 * scale - dotR, width: dotR * 2, height: dotR * 2))
                context.fill(node, with: .color(stroke))

            default:
                let ring = Path(ellipseIn: CGRect(x: 16 * scale, y: 16 * scale, width: 24 * scale, height: 24 * scale))
                context.stroke(ring, with: .color(stroke.opacity(0.65)), lineWidth: 1.8 * scale)

                var cross = Path()
                cross.move(to: pt(28, 13)); cross.addLine(to: pt(28, 43))
                cross.move(to: pt(13, 28)); cross.addLine(to: pt(43, 28))
                context.stroke(cross, with: .color(stroke.opacity(0.45)), lineWidth: 1.4 * scale)

                var needle = Path()
                needle.move(to: pt(28, 18))
                needle.addLine(to: pt(32, 28))
                needle.addLine(to: pt(28, 38))
                needle.addLine(to: pt(24, 28))
                needle.closeSubpath()
                context.fill(needle, with: .color(stroke))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

// MARK: - 疆域卡（我的页）

struct TerritoryCardView: View {

    let store: WalkaholicStore

    private var stats: TrackTerritoryStats { TerritoryDataSource.trackStats(store: store) }
    private var info: TerritoryRankInfo { TerritoryMath.rank(for: stats.areaKm2, pointCount: stats.pointCount) }
    private var fief: FiefInfo { TerritoryMath.fiefNameFromTrack(stats: stats, rankInfo: info, places: TerritoryDataSource.resolvedPlaces(store: store)) }
    private var featureColor: Color { TerritoryStyle.color(hex: fief.feature.colorHex) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                TerritoryCrestView(
                    feature: fief.feature,
                    rankOrder: fief.rankOrder,
                    size: 50
                )
                .accessibilityLabel("\(fief.title)纹章")

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(fief.title)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(WATheme.ink)
                            .lineLimit(1)

                        Text("\(fief.feature.label) · \(fief.feature.motif)")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(featureColor)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(TerritoryStyle.color(hex: fief.feature.accentBgHex))
                            .clipShape(Capsule())
                            .lineLimit(1)
                    }

                    Text(stats.hasTerritory ? fief.basis : info.rank.desc)
                        .font(.system(size: 12))
                        .foregroundStyle(WATheme.ink3)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }

                Spacer(minLength: 4)

                shareLink
            }

            if stats.hasTerritory {
                HStack(spacing: 0) {
                    territoryStat(TerritoryMath.formatArea(stats.areaKm2), "疆域面积")
                    statDivider
                    territoryStat("\(stats.exploredCells)", "探索格")
                    statDivider
                    territoryStat("\(Int(stats.spanM.rounded()))", "最长跨度", unit: "m")
                }

                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(WATheme.sunken)
                        Capsule()
                            .fill(featureColor)
                            .frame(width: max(4, geo.size.width * info.progress))
                    }
                }
                .frame(height: 4)

                if info.capped {
                    Text("边界够大了，但仅探索 \(stats.pointCount) 格 · 再走 \(info.pointsNeeded) 个 200m 探索格晋\(info.next?.title ?? info.blockedBy?.title ?? "")")
                        .font(.system(size: 12))
                        .foregroundStyle(WATheme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text(info.next.map { next in
                        let suffix = info.pointsNeeded > 0 ? "（还需 \(info.pointsNeeded) 格探索）" : ""
                        return "再扩 \(TerritoryMath.formatArea(info.toNextKm2)) 晋\(next.title)\(suffix)"
                    } ?? "已是最高爵位 · 疆域无出其右")
                        .font(.system(size: 12))
                        .foregroundStyle(WATheme.ink3)
                }
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text("沿着步行轨迹走出一片闭合范围，即可立封")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(WATheme.ink)
                    Text("当前有效步行拐点 \(stats.trackPointCount) 个（至少需 3 个非共线轨迹点且包围 ≥50 m²）")
                        .font(.caption)
                        .foregroundStyle(WATheme.ink2)
                }
            }
        }
        .padding(18)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
        }
    }

    private var statDivider: some View {
        Rectangle().fill(WATheme.line).frame(width: 1, height: 26)
    }

    private func territoryStat(_ value: String, _ title: String, unit: String? = nil) -> some View {
        VStack(spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(value)
                    .font(.system(size: 18, weight: .medium).monospacedDigit())
                    .foregroundStyle(WATheme.ink)
                if let unit {
                    Text(unit).font(.system(size: 10, weight: .medium)).foregroundStyle(WATheme.ink3)
                }
            }
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .tracking(0.2)
                .foregroundStyle(WATheme.ink3)
        }
        .frame(maxWidth: .infinity)
    }

    /// 分享：ImageRenderer 把 TerritoryShareCard 渲染成 UIImage → ShareLink
    private var shareLink: some View {
        let image = renderShareImage()
        return ShareLink(
            item: image,
            preview: SharePreview("我的领地 · \(fief.title)", image: image)
        ) {
            Text("分享")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(WATheme.amber)
        }
        .buttonStyle(.plain)
        .tint(WATheme.amber)
    }

    @MainActor
    private func renderShareImage() -> Image {
        let card = TerritoryShareCard(stats: stats, info: info, fief: fief)
            .frame(width: 360, height: 480)
        let renderer = ImageRenderer(content: card)
        renderer.scale = 3
        renderer.isOpaque = true
        if let uiImage = renderer.uiImage {
            return Image(uiImage: uiImage)
        }
        return Image(systemName: "map")
    }
}

// MARK: - 分享卡（静测绘风：米灰纸面 + 地貌纹章 + 轨迹合围多边形）

struct TerritoryShareCard: View {

    let stats: TrackTerritoryStats
    let info: TerritoryRankInfo
    let fief: FiefInfo
    var date: Date = Date()

    private var featureColor: Color { TerritoryStyle.color(hex: fief.feature.colorHex) }

    private var dateText: String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "yyyy/MM/dd"
        return formatter.string(from: date)
    }

    var body: some View {
        ZStack(alignment: .top) {
            WATheme.cream

            featureColor.frame(height: 6)

            VStack(spacing: 0) {
                TerritoryCrestView(
                    feature: fief.feature,
                    rankOrder: fief.rankOrder,
                    size: 58
                )
                .padding(.top, 32)

                Text(fief.title)
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(WATheme.ink)
                    .padding(.top, 10)

                Text("\(fief.feature.label) · \(fief.feature.motif)  ·  \(fief.basis)")
                    .font(.system(size: 11.5))
                    .foregroundStyle(WATheme.ink2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .padding(.horizontal, 20)
                    .padding(.top, 4)

                territoryShape
                    .frame(width: 220, height: 170)
                    .padding(.top, 14)

                dataRow
                    .padding(.top, 8)

                Spacer(minLength: 0)

                Text("步迷 Walkaholic · \(dateText)")
                    .font(.system(size: 10.5))
                    .foregroundStyle(WATheme.ink3)
                    .padding(.bottom, 18)
            }
        }
        .frame(width: 360, height: 480)
        .clipShape(RoundedRectangle(cornerRadius: 0, style: .continuous))
    }

    private var territoryShape: some View {
        Canvas { context, size in
            guard stats.hull.count >= 3 else {
                let text = Text("沿步行轨迹走出一片闭合范围（≥50m²）")
                    .font(.system(size: 11.5))
                    .foregroundStyle(WATheme.ink3)
                context.draw(text, at: CGPoint(x: size.width / 2, y: size.height / 2), anchor: .center)
                return
            }

            let allPts = stats.hull + stats.trackSegmentsFlat.flatMap { $0 }
            let minX = allPts.map(\.x).min() ?? 0
            let maxX = allPts.map(\.x).max() ?? 0
            let minY = allPts.map(\.y).min() ?? 0
            let maxY = allPts.map(\.y).max() ?? 0
            let spanX = max(1, maxX - minX)
            let spanY = max(1, maxY - minY)
            let margin: CGFloat = 18
            let scale = min((size.width - margin * 2) / spanX, (size.height - margin * 2) / spanY)
            let centerX = size.width / 2 - (minX + maxX) / 2 * scale
            let centerY = size.height / 2 + (minY + maxY) / 2 * scale

            func point(_ value: CGPoint) -> CGPoint {
                CGPoint(x: centerX + value.x * scale, y: centerY - value.y * scale)
            }

            var path = Path()
            path.move(to: point(stats.hull[0]))
            for value in stats.hull.dropFirst() {
                path.addLine(to: point(value))
            }
            path.closeSubpath()
            context.fill(path, with: .color(featureColor.opacity(0.16)))
            context.stroke(path, with: .color(featureColor), lineWidth: 2.0)

            // 绘制真实行走轨迹
            for seg in stats.trackSegmentsFlat where seg.count >= 2 {
                var segPath = Path()
                segPath.move(to: point(seg[0]))
                for pt in seg.dropFirst() {
                    segPath.addLine(to: point(pt))
                }
                context.stroke(
                    segPath,
                    with: .color(featureColor.opacity(0.75)),
                    style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round)
                )
            }

            for value in stats.hull {
                let dot = point(value)
                let circle = Path(ellipseIn: CGRect(x: dot.x - 3.2, y: dot.y - 3.2, width: 6.4, height: 6.4))
                context.fill(circle, with: .color(featureColor))
            }
        }
    }

    private var dataRow: some View {
        HStack(spacing: 0) {
            shareStat(TerritoryMath.formatArea(stats.areaKm2), "疆域面积")
            shareStat("\(stats.exploredCells)", "探索格")
            shareStat("\(Int(stats.spanM.rounded()))m", "最长跨度")
        }
        .padding(.horizontal, 20)
    }

    private func shareStat(_ value: String, _ label: String) -> some View {
        VStack(spacing: 3) {
            Text(value)
                .font(.system(size: 19, weight: .bold))
                .foregroundStyle(WATheme.ink)
                .monospacedDigit()
            Text(label)
                .font(.system(size: 10.5))
                .foregroundStyle(WATheme.ink3)
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: - 分享卡预览 / 系统分享

struct TerritorySharePreviewSheet: View {

    let store: WalkaholicStore
    @Environment(\.dismiss) private var dismiss

    private var stats: TrackTerritoryStats { TerritoryDataSource.trackStats(store: store) }
    private var info: TerritoryRankInfo { TerritoryMath.rank(for: stats.areaKm2, pointCount: stats.pointCount) }
    private var fief: FiefInfo { TerritoryMath.fiefNameFromTrack(stats: stats, rankInfo: info, places: TerritoryDataSource.resolvedPlaces(store: store)) }

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                TerritoryShareCard(stats: stats, info: info, fief: fief)
                    .frame(width: 360, height: 480)
                    .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
                    .shadow(color: WATheme.ink.opacity(0.12), radius: 18, y: 8)

                shareLink

                Text("分享卡由 ImageRenderer 渲染；正式入口在「我的 → 疆域卡 → 分享」。")
                    .font(.caption)
                    .foregroundStyle(WATheme.ink2)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 20)
            }
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(WATheme.cream)
            .navigationTitle("我的领地 · \(fief.title)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
    }

    @MainActor
    private var shareLink: some View {
        let renderer = ImageRenderer(content: TerritoryShareCard(stats: stats, info: info, fief: fief).frame(width: 360, height: 480))
        renderer.scale = 3
        let image: Image = renderer.uiImage.map(Image.init(uiImage:)) ?? Image(systemName: "map")
        return ShareLink(item: image, preview: SharePreview("我的领地 · \(fief.title)", image: image)) {
            Label("分享身份卡", systemImage: "square.and.arrow.up")
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 11)
                .background(TerritoryStyle.color(hex: fief.feature.colorHex))
                .foregroundStyle(.white)
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 20)
    }
}

// MARK: - 爵位色

enum TerritoryStyle {
    static func color(for rank: TerritoryRank) -> Color {
        color(hex: rank.colorHex)
    }

    static func color(hex: String) -> Color {
        let cleaned = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        let value = UInt32(cleaned, radix: 16) ?? 0x9CA3AF
        return Color(hex: value)
    }
}
