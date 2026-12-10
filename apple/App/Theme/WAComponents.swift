import SwiftUI

// MARK: - 纸面背景
// v5「静测绘」：中性纸面底 + 一道极轻的顶部冷光，不做噪点、不做网格。
// 网格在 3x 屏和滚动时会产生摩尔纹，视觉上就是「页面脏」。

struct WAPaperBackground: View {
    var body: some View {
        ZStack(alignment: .top) {
            WATheme.canvas.ignoresSafeArea()
            LinearGradient(
                colors: [Color.white.opacity(0.55), Color.white.opacity(0)],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: 260)
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
        }
    }
}

/// 保留旧名，避免改动其他页面的调用；v3 起它不再画任何噪点。
struct WAPaperTexture: View {
    var body: some View {
        Color.clear.allowsHitTesting(false)
    }
}

/// 小工具：可复现的伪随机（保留给插画使用）
struct WAPseudoRandom {
    private var state: UInt64

    init(seed: UInt64) {
        self.state = seed | 1
    }

    mutating func nextDouble() -> CGFloat {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        let value = (state >> 33) % 10_000
        return CGFloat(value) / 10_000
    }
}

// MARK: - 卡片

/// 卡片面：surface 底 + 1px 发丝描边 + 20 圆角。
/// v5 起不再依赖系统分组色分层——描边就是分层，投影只留给浮层。
struct WACard<Content: View>: View {
    private let padding: CGFloat
    private let background: Color
    private let showsBorder: Bool
    private let content: Content

    init(padding: CGFloat = 16, background: Color = WATheme.paper, showsBorder: Bool = true, @ViewBuilder content: () -> Content) {
        self.padding = padding
        self.background = background
        self.showsBorder = showsBorder
        self.content = content()
    }

    var body: some View {
        content
            .padding(padding)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
            .overlay {
                if showsBorder {
                    RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                        .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
                }
            }
    }
}

/// 发丝分割线（1 物理像素）
struct WAHairline: View {
    var body: some View {
        Rectangle()
            .fill(WATheme.line)
            .frame(height: 1 / UIScreen.main.scale)
    }
}

/// 刻度分割线：一条发丝线，两端各伸出一小段 8pt 竖刻度（图纸标注的语气）。
/// 用作小节标题与内容之间的分隔，比整条横线安静，也比什么都不画有结构。
struct WATickRule: View {
    var ticks: Bool = true

    var body: some View {
        ZStack(alignment: .leading) {
            Rectangle()
                .fill(WATheme.line)
                .frame(height: 1 / UIScreen.main.scale)

            if ticks {
                HStack(spacing: 0) {
                    Rectangle().fill(WATheme.line).frame(width: 1, height: 8)
                    Spacer(minLength: 0)
                    Rectangle().fill(WATheme.line).frame(width: 1, height: 8)
                }
            }
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }
}

// MARK: - 文本

/// 小节微标：11pt 中等字重 + 0.2 字距，色取 ink3。
/// 只做「读数单位 / 小标签」，不承担标题职责。
struct WAMicroLabel: View {
    private let text: String
    private let tint: Color

    init(_ text: String, tint: Color = WATheme.ink3) {
        self.text = text
        self.tint = tint
    }

    var body: some View {
        Text(text)
            .font(.system(size: 11, weight: .medium))
            .tracking(0.2)
            .foregroundStyle(tint)
            .textCase(nil)
    }
}

/// 小节标题：16pt 半粗 + 右侧 12pt 弱色 meta，中间一条带刻度的发丝线。
/// v5 的结构标记：标题不靠字号压人，靠这条刻度线建立版面秩序。
struct WASectionHeader: View {
    let title: String
    var trailingTitle: String? = nil
    var action: (() -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(WATheme.ink)

                Spacer(minLength: 0)

                if let trailingTitle, let action {
                    Button(action: action) {
                        Text(trailingTitle)
                            .font(.system(size: 12))
                            .foregroundStyle(WATheme.amberDeep)
                    }
                    .buttonStyle(.plain)
                } else if let trailingTitle {
                    Text(trailingTitle)
                        .font(.system(size: 12))
                        .foregroundStyle(WATheme.ink3)
                        .monospacedDigit()
                }
            }

            WATickRule()
        }
    }
}

// MARK: - 按钮

struct WAPressEffectStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(!reduceMotion && configuration.isPressed ? 0.975 : 1)
            .opacity(configuration.isPressed ? (reduceMotion ? 0.65 : 0.86) : 1)
            .animation(WAAnimation.quick, value: configuration.isPressed)
    }
}

/// 主 CTA：accent 实底 + 白字，高度 50，圆角 14。
/// 一屏只允许出现一颗（唯一彩色主操作）。
struct WAPrimaryButton: View {
    let title: String
    var icon: String? = nil
    var caption: String? = nil
    var height: CGFloat = WATheme.primaryButtonHeight
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 15, weight: .semibold))
                }
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
                if let caption {
                    Text(caption)
                        .font(.system(size: 11, weight: .semibold))
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1.5)
                        .background(Color.white.opacity(0.22))
                        .clipShape(Capsule())
                }
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .background(WATheme.amber)
            .clipShape(RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous))
        }
        .buttonStyle(WAPressEffectStyle())
    }
}

/// 次级按钮：凹槽底 + 主色字，圆角 14。
struct WASecondaryButton: View {
    let title: String
    var icon: String? = nil
    var height: CGFloat = 46
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 14, weight: .semibold))
                }
                Text(title)
                    .font(.system(size: 15, weight: .medium))
            }
            .foregroundStyle(WATheme.amberDeep)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .background(WATheme.sunken)
            .clipShape(RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous))
        }
        .buttonStyle(WAPressEffectStyle())
    }
}

/// 圆形图标按钮（导航栏里那种）：无描边、无底色，只有图标
struct WAIconButton: View {
    let systemName: String
    var size: CGFloat = 44
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: size * 0.42, weight: .regular))
                .foregroundStyle(WATheme.ink)
                .frame(width: size, height: size)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
    }
}

/// 筛选 chip：未选中 = 凹槽底 + ink2；选中 = accentSoft 底 + accent 字 + accent 描边。
/// 不用实底反白——实底留给主按钮，chip 是状态不是行动。
struct WAPill: View {
    let title: String
    var selected: Bool = false
    var action: () -> Void = {}

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: selected ? .medium : .regular))
                .foregroundStyle(selected ? WATheme.amberDeep : WATheme.ink2)
                .lineLimit(1)
                .padding(.horizontal, 14)
                .frame(height: 32)
                .background(selected ? WATheme.amberSoft : WATheme.sunken)
                .clipShape(Capsule())
                .overlay {
                    Capsule()
                        .strokeBorder(selected ? WATheme.amber.opacity(0.35) : Color.clear, lineWidth: 1)
                }
        }
        .buttonStyle(WAPressEffectStyle())
    }
}

// MARK: - 分段控件

/// 分段控件：凹槽容器 + 选中块浮起（白面 + 发丝描边），整体 44 高、14 圆角。
/// 取代系统 segmented —— 系统控件的胶囊形与「静测绘」的 14 圆角体系冲突。
struct WASegmented<T: Hashable>: View {
    struct Item: Identifiable {
        let value: T
        let title: String
        var id: String { title }
    }

    let items: [Item]
    @Binding var selection: T

    var body: some View {
        HStack(spacing: 2) {
            ForEach(items) { item in
                let active = item.value == selection
                Button {
                    selection = item.value
                } label: {
                    Text(item.title)
                        .font(.system(size: 14, weight: active ? .semibold : .regular))
                        .foregroundStyle(active ? WATheme.ink : WATheme.ink2)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                        .frame(maxWidth: .infinity)
                        .frame(height: 40)
                        .background(active ? WATheme.paper : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                        .overlay {
                            if active {
                                RoundedRectangle(cornerRadius: 11, style: .continuous)
                                    .strokeBorder(WATheme.line, lineWidth: 1)
                            }
                        }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(2)
        .background(WATheme.sunken)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.controlRadius, style: .continuous))
    }
}

// MARK: - 读数

/// 单个读数：大数字 + 小单位 + 小标签，数字等宽。
struct WAReadout: View {
    let value: String
    var unit: String? = nil
    var label: String? = nil
    var valueSize: CGFloat = 17
    var alignment: HorizontalAlignment = .center

    var body: some View {
        VStack(alignment: alignment, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(value)
                    .font(WATheme.readout(valueSize))
                    .foregroundStyle(WATheme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                if let unit {
                    Text(unit)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(WATheme.ink3)
                }
            }
            if let label {
                Text(label)
                    .font(.system(size: 11, weight: .medium))
                    .tracking(0.2)
                    .foregroundStyle(WATheme.ink3)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: alignment == .leading ? .leading : .center)
    }
}

/// 读数条：一行读数，列与列之间一条 20pt 高的发丝竖线。
struct WAReadoutRow: View {
    /// (值, 单位, 标签)
    let items: [(String, String?, String)]
    var valueSize: CGFloat = 17

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                WAReadout(value: item.0, unit: item.1, label: item.2, valueSize: valueSize)
                if index < items.count - 1 {
                    Rectangle()
                        .fill(WATheme.line)
                        .frame(width: 1, height: 20)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - 稀有度

/// 稀有度徽章：细描边 + 淡底，不用满圆药丸
struct WARarityBadge: View {
    let rarity: Rarity

    var body: some View {
        let color = WATheme.rarityColor(rarity)
        Text(rarity.label)
            .font(.caption2.weight(.medium))
            .foregroundStyle(color)
            .padding(.horizontal, 6)
            .frame(height: 19)
            .background(WATheme.raritySoft(rarity))
            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .strokeBorder(color.opacity(0.28), lineWidth: 1)
            }
    }
}

/// 稀有度小圆点
struct WARarityDot: View {
    let rarity: Rarity
    var size: CGFloat = 7

    var body: some View {
        Circle()
            .fill(WATheme.rarityColor(rarity))
            .frame(width: size, height: size)
    }
}

// MARK: - 统计

/// 首页快捷统计的一格：数字 26 等宽、标签 11 弱色。
struct WAStatCell: View {
    let value: String
    let title: String

    var body: some View {
        VStack(alignment: .center, spacing: 2) {
            Text(value)
                .font(.system(size: 26, weight: .medium).monospacedDigit())
                .foregroundStyle(WATheme.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .tracking(0.2)
                .foregroundStyle(WATheme.ink3)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)
    }
}

/// 三栏统计：surface 卡片里的一行三列，列间 1px 竖线。
struct WAStatsRow: View {
    let items: [(String, String)]

    var body: some View {
        HStack(alignment: .center, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                WAStatCell(value: item.0, title: item.1)
                if index < items.count - 1 {
                    Rectangle()
                        .fill(WATheme.line)
                        .frame(width: 1, height: 26)
                }
            }
        }
        .padding(.vertical, 14)
        .padding(.horizontal, 6)
        .background(WATheme.paper)
        .clipShape(RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: WATheme.cardRadius, style: .continuous)
                .strokeBorder(WATheme.line, lineWidth: WATheme.borderWidth)
        }
    }
}

// MARK: - 盒子线稿插画（与 web .boxart 同一套几何）
//
// viewBox 120 × 106：盒体 70×45 @(25,46)、盒盖 78×17.5 @(21,33.5)、
// 提绳两段贝塞尔 + 中缝竖线、盒面「?」、两粒琥珀点、背后暖光与地面投影。

struct WABoxIllustration: View {
    var width: CGFloat = 118
    var floating: Bool = true
    var glow: Bool = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var floatOffset: CGFloat = 0

    var body: some View {
        Canvas { context, size in
            let scale = min(size.width / 120, size.height / 106)
            let origin = CGPoint(
                x: (size.width - 120 * scale) / 2,
                y: (size.height - 106 * scale) / 2
            )
            draw(in: &context, origin: origin, scale: scale)
        }
        .frame(width: width, height: width * 106 / 120)
        .offset(y: floatOffset)
        .onAppear {
            guard floating, !reduceMotion else { return }
            withAnimation(WAAnimation.floating) {
                floatOffset = -3.5
            }
        }
        .accessibilityHidden(true)
    }

    private func draw(in context: inout GraphicsContext, origin: CGPoint, scale: CGFloat) {
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: origin.x + x * scale, y: origin.y + y * scale)
        }
        func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
            CGRect(x: origin.x + x * scale, y: origin.y + y * scale, width: w * scale, height: h * scale)
        }
        let stroke = WATheme.ink.opacity(0.88)

        // 背后暖光
        if glow {
            context.fill(
                Path(ellipseIn: rect(27, 22, 66, 66)),
                with: .color(WATheme.amber.opacity(0.14))
            )
        }

        // 地面投影
        context.fill(
            Path(ellipseIn: rect(25, 89.5, 70, 11)),
            with: .color(WATheme.ink.opacity(0.08))
        )

        // 左侧提绳
        var leftCord = Path()
        leftCord.move(to: point(29, 53))
        leftCord.addCurve(
            to: point(46, 26),
            control1: point(29, 39),
            control2: point(37, 29)
        )
        context.stroke(leftCord, with: .color(WATheme.ink.opacity(0.28)), style: StrokeStyle(lineWidth: 1.3 * scale, lineCap: .round))

        // 盒体
        let body = RoundedRectangle(cornerRadius: 7 * scale, style: .continuous)
            .path(in: rect(25, 46, 70, 45))
        context.fill(body, with: .color(WAKraft.boxBody))
        context.stroke(body, with: .color(stroke), style: StrokeStyle(lineWidth: 1.7 * scale))

        // 盒盖
        let lid = RoundedRectangle(cornerRadius: 5 * scale, style: .continuous)
            .path(in: rect(21, 33.5, 78, 17.5))
        context.fill(lid, with: .color(WAKraft.boxLid))
        context.stroke(lid, with: .color(stroke), style: StrokeStyle(lineWidth: 1.7 * scale))

        // 盒体与盒盖之间的缝
        var seam = Path()
        seam.move(to: point(25, 53.5))
        seam.addLine(to: point(95, 53.5))
        context.stroke(seam, with: .color(WATheme.ink.opacity(0.30)), style: StrokeStyle(lineWidth: 1.1 * scale))

        // 提绳：两段拱 + 中缝
        var handle = Path()
        handle.move(to: point(39.5, 33.5))
        handle.addCurve(to: point(54, 21), control1: point(41.1, 26.1), control2: point(47.1, 21))
        handle.move(to: point(64, 21))
        handle.addCurve(to: point(78.5, 33.5), control1: point(71, 21), control2: point(77, 26.1))
        handle.move(to: point(60, 21))
        handle.addLine(to: point(60, 33.5))
        context.stroke(
            handle,
            with: .color(WATheme.ink.opacity(0.5)),
            style: StrokeStyle(lineWidth: 1.4 * scale, lineCap: .round)
        )

        // 「?」
        let question = context.resolve(
            Text("?")
                .font(.system(size: 24 * scale, weight: .bold))
                .foregroundStyle(WATheme.ink)
        )
        context.draw(question, at: point(60, 72), anchor: .center)

        // 两粒琥珀点
        context.fill(
            Path(ellipseIn: rect(72.8, 33.8, 4.4, 4.4)),
            with: .color(WATheme.amber)
        )
        context.fill(
            Path(ellipseIn: rect(29.6, 41.6, 2.8, 2.8)),
            with: .color(WATheme.amber.opacity(0.8))
        )
    }
}

// MARK: - 空状态插画（web .empty__art：虚线纸盒 + 「?」）

struct WAEmptyArt: View {
    var body: some View {
        ZStack {
            Circle()
                .fill(WATheme.amber.opacity(0.13))
                .frame(width: 54, height: 54)

            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .strokeBorder(
                    WATheme.ink3.opacity(0.85),
                    style: StrokeStyle(lineWidth: 1.4, dash: [4, 4])
                )
                .frame(width: 46, height: 32)
                .offset(y: 7)

            RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                .strokeBorder(
                    WATheme.ink3.opacity(0.85),
                    style: StrokeStyle(lineWidth: 1.4, dash: [4, 4])
                )
                .frame(width: 52, height: 12)
                .offset(y: -9)

            Text("?")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(WATheme.ink3)
                .offset(y: 7)
        }
        .frame(width: 72, height: 62)
        .accessibilityHidden(true)
    }
}

/// 空状态（文案由调用方给，不在这里自创）
struct WAEmptyState: View {
    let title: String
    var subtitle: String? = nil
    var showsArt: Bool = true

    var body: some View {
        VStack(spacing: 7) {
            if showsArt {
                WAEmptyArt()
                    .padding(.bottom, 4)
            }
            Text(title)
                .font(WAType.body(13))
                .foregroundStyle(WATheme.ink2)
                .multilineTextAlignment(.center)
            if let subtitle {
                Text(subtitle)
                    .font(WAType.caption(11))
                    .foregroundStyle(WATheme.ink3)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 26)
        .padding(.horizontal, 20)
    }
}

// MARK: - Toast（web .toast：墨色药丸，贴底；成就 toast 用琥珀变体）

struct WAToast: Identifiable {
    let id: UUID
    let text: String
    let icon: String
    let tint: Color
    let isAmber: Bool

    init(text: String, icon: String = "sparkles", tint: Color = WATheme.amberDeep, isAmber: Bool = false) {
        self.id = UUID()
        self.text = text
        self.icon = icon
        self.tint = tint
        self.isAmber = isAmber
    }
}

struct WAToastView: View {
    let toast: WAToast
    var onDismiss: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 8) {
            if toast.icon.count <= 2, toast.icon.unicodeScalars.contains(where: { $0.properties.isEmoji }) {
                Text(toast.icon)
                    .font(.subheadline)
            } else {
                Image(systemName: toast.icon)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(toast.isAmber ? .white : (toast.tint == WATheme.amberDeep ? WATheme.amberSoft : toast.tint))
            }

            Text(toast.text)
                .font(.subheadline.weight(.medium))
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .background(toast.isAmber ? WATheme.amber : WATheme.ink)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Color.white.opacity(toast.isAmber ? 0.24 : 0.08), lineWidth: 1)
        }
        .shadow(color: Color.black.opacity(0.18), radius: 12, x: 0, y: 6)
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .onTapGesture {
            onDismiss?()
        }
        .onAppear {
            guard let onDismiss else { return }
            waAfter(2.4) {
                onDismiss()
            }
        }
    }
}

/// 成就 toast：与普通 toast 同一造型，琥珀底（web variant: amber）
struct WAAchievementToastView: View {
    let achievement: Achievement

    var body: some View {
        WAToastView(
            toast: WAToast(
                text: "成就解锁 · \(achievement.name)",
                icon: achievement.icon,
                isAmber: true
            )
        )
    }
}

struct WAToastModifier: ViewModifier {
    @Binding var toast: WAToast?

    func body(content: Content) -> some View {
        let binding = $toast
        return content
            .overlay(alignment: .bottom) {
                if let toast {
                    WAToastView(
                        toast: toast,
                        onDismiss: {
                            withAnimation(WAAnimation.quick) {
                                if binding.wrappedValue?.id == toast.id {
                                    binding.wrappedValue = nil
                                }
                            }
                        }
                    )
                    .id(toast.id)
                    .padding(.horizontal, WATheme.pagePadding)
                    .padding(.bottom, 10)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(WAAnimation.regular, value: toast?.id)
    }
}

extension View {
    func waToast(_ toast: Binding<WAToast?>) -> some View {
        modifier(WAToastModifier(toast: toast))
    }
}
