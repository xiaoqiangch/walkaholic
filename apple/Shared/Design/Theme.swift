import SwiftUI

/// 共享视觉 Token —— v5「静测绘」
///
/// 方向：纸面中性底 + 发丝刻度线 + 单一强调色 + 等宽数字读数。
/// 一套圆角（控件 14 / 卡片 20 / 面板 28 / 胶囊 999），一套中性面材梯，
/// 强调色（靛蓝）一屏最多出现三处，其中一处必须是主操作。
///
/// 原则：
/// - 面材只有三档中性：canvas（页底）/ surface（卡片）/ sunken（凹槽）
/// - 层次靠 1px 发丝描边 + 留白，不靠阴影与色相
/// - 文字只用 ink / ink2 / ink3 三级，不引入第四级灰
/// - MVP 仅浅色（App 入口强制 .light），token 保留深色位便于以后开启
public enum WATheme {

    // MARK: 文字
    #if os(watchOS)
    public static let ink = Color.white
    public static let ink2 = Color.white.opacity(0.70)
    public static let ink3 = Color.white.opacity(0.45)
    #else
    public static let ink = Color(hex: 0x14161A)
    public static let ink2 = Color(hex: 0x5C626B)
    public static let ink3 = Color(hex: 0x969CA5)
    #endif

    // MARK: 表面（三档中性）
    #if os(watchOS)
    public static let cream = Color.black
    public static let paper = Color(white: 0.14)
    public static let paper2 = Color(white: 0.22)
    public static let line = Color.white.opacity(0.14)
    #else
    /// 页面底色
    public static let cream = Color(hex: 0xF2F3F5)
    /// 卡片 / 面板 / 分组行
    public static let paper = Color.white
    /// 图标底 / 输入槽 / 未选中 chip
    public static let paper2 = Color(hex: 0xEBEDF0)
    /// 发丝描边 / 分割线
    public static let line = Color(hex: 0xE4E6EA)
    #endif

    /// 别名：新代码用语义名，旧代码仍可用 cream / paper / paper2
    public static var canvas: Color { cream }
    public static var surface: Color { paper }
    public static var sunken: Color { paper2 }

    // MARK: 强调色
    /// 主强调色（靛蓝）：主按钮、选中态、关键读数
    public static let amber = Color(hex: 0x3B4CE0)
    /// 深强调（浅底上的文字 / 链接）
    public static let amberDeep = Color(hex: 0x2F3DB8)
    /// 选中底 / 强调 chip 底
    public static let amberSoft = Color(hex: 0xEDEFFF)

    // MARK: 语义色
    #if os(watchOS)
    public static let ember = Color.red
    public static let teal = Color.green
    public static let plum = Color.purple
    public static let gold = Color.orange
    #else
    public static let ember = Color(hex: 0xD64545)
    public static let teal = Color(hex: 0x0F8F7A)
    public static let plum = Color(hex: 0x6C5CE0)
    public static let gold = Color(hex: 0xC08A2E)
    #endif

    // MARK: 尺寸
    public static let pagePadding: CGFloat = 16
    /// 控件 / 输入 / chip 内层
    public static let controlRadius: CGFloat = 14
    /// 卡片
    public static let cardRadius: CGFloat = 20
    /// sheet / 面板
    public static let panelRadius: CGFloat = 28
    public static let pillRadius: CGFloat = 999
    /// 发丝描边宽度（视网膜下是一条线）
    public static let borderWidth: CGFloat = 1
    /// 主按钮高度
    public static let primaryButtonHeight: CGFloat = 50

    /// 原生界面不使用投影；只有浮层（toast / 半模态）例外。
    public static func cardShadow(_ color: Color = .clear) -> Color { .clear }

    // MARK: 断点
    public static let wideBreakpoint: CGFloat = 600
    public static let contentMaxWidth: CGFloat = 620
    public static let shortHeightBreakpoint: CGFloat = 720

    public static func isWide(_ width: CGFloat) -> Bool { width >= wideBreakpoint }
    public static func isShort(_ height: CGFloat) -> Bool { height < shortHeightBreakpoint }

    // MARK: 字体（系统文字样式，随动态字体缩放）
    public static func display(_ size: CGFloat = 30) -> Font {
        size >= 30 ? .system(.largeTitle, design: .default).weight(.semibold) : .title2.weight(.semibold)
    }

    public static func title(_ size: CGFloat = 20) -> Font {
        size >= 20 ? .title3.weight(.semibold) : .headline
    }

    public static func body(_ size: CGFloat = 15) -> Font { .body }

    public static func caption(_ size: CGFloat = 12) -> Font { .footnote }

    /// 等宽数字（读数专用）：单位与数字不会在数值变化时抖动
    public static func readout(_ size: CGFloat = 17) -> Font {
        .system(size: size, weight: .medium, design: .default).monospacedDigit()
    }

    // MARK: 稀有度
    public static func rarityColor(_ rarity: Rarity) -> Color {
        switch rarity {
        #if os(watchOS)
        case .common: return Color.white.opacity(0.6)
        case .rare: return Color.teal
        case .epic: return Color.purple
        case .hidden: return Color.orange
        #else
        case .common: return ink3
        case .rare: return gold
        case .epic: return plum
        case .hidden: return ember
        #endif
        }
    }

    public static func raritySoft(_ rarity: Rarity) -> Color {
        rarityColor(rarity).opacity(0.12)
    }
}

public extension Color {
    init(hex: UInt32) {
        let red = Double((hex >> 16) & 0xFF) / 255
        let green = Double((hex >> 8) & 0xFF) / 255
        let blue = Double(hex & 0xFF) / 255
        self.init(red: red, green: green, blue: blue)
    }
}
