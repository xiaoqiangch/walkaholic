import Foundation
import CoreGraphics

// MARK: - 疆域与爵位（三端统一契约 docs/territory.md）
//
// 每个「成功开盒」的真实地点 = 一个占领点；这些点的**凸包面积** = 疆域。
// 只统计有真实坐标、来源真实（curated/osm/wikipedia/amap/baidu/wiki）的地点；
// 内置演示地点没有坐标，自然不计入。
//
// 纯逻辑，不依赖 UI。

public struct TerritoryRank: Identifiable, Hashable, Sendable {
    public let key: String
    public let seal: String
    public let title: String
    public let thresholdKm2: Double
    public let colorHex: String
    public let desc: String
    /// 点数门槛：防「四个角」刷面积（docs/territory.md 三）
    public let minPoints: Int

    public var id: String { key }
    public var order: Int { Self.ranks.firstIndex(where: { $0.key == key }) ?? 0 }

    /// 中国古代五等爵 + 士 / 王扩展；阈值必须与 docs/territory.md 逐字一致
    public static let ranks: [TerritoryRank] = [
        TerritoryRank(key: "commoner", seal: "民", title: "白身", thresholdKm2: 0, colorHex: "#9CA3AF", desc: "还没有自己的疆域", minPoints: 0),
        TerritoryRank(key: "shi", seal: "士", title: "士", thresholdKm2: 0.05, colorHex: "#64748B", desc: "初立门户，方寸之地", minPoints: 3),
        TerritoryRank(key: "nan", seal: "男", title: "男爵", thresholdKm2: 0.3, colorHex: "#0EA5E9", desc: "一街一巷，始有封地", minPoints: 5),
        TerritoryRank(key: "zi", seal: "子", title: "子爵", thresholdKm2: 1.2, colorHex: "#14B8A6", desc: "数坊之间，渐成版图", minPoints: 7),
        TerritoryRank(key: "bo", seal: "伯", title: "伯爵", thresholdKm2: 4, colorHex: "#5B6CFF", desc: "半城风物，已在掌中", minPoints: 9),
        TerritoryRank(key: "hou", seal: "侯", title: "侯爵", thresholdKm2: 12, colorHex: "#8B5CF6", desc: "纵横十余里，一方之望", minPoints: 12),
        TerritoryRank(key: "gong", seal: "公", title: "公爵", thresholdKm2: 30, colorHex: "#F59E0B", desc: "半壁城池，位极人臣", minPoints: 15),
        TerritoryRank(key: "wang", seal: "王", title: "王", thresholdKm2: 80, colorHex: "#EF4444", desc: "一城之主，疆域无出其右", minPoints: 21)
    ]
}

public struct TerritoryRankInfo: Sendable {
    public let rank: TerritoryRank
    public let next: TerritoryRank?
    public let progress: Double
    public let toNextKm2: Double
    /// 被点数门槛卡住的面积档（nil = 未被卡）
    public let blockedBy: TerritoryRank?
    /// 是否被点数门槛卡住
    public var capped: Bool { blockedBy != nil }
    /// 还差多少个探索点（capped 时是晋 blockedBy 的点数；否则是晋下一档的点数）
    public let pointsNeeded: Int

    public init(
        rank: TerritoryRank,
        next: TerritoryRank?,
        progress: Double,
        toNextKm2: Double,
        blockedBy: TerritoryRank? = nil,
        pointsNeeded: Int = 0
    ) {
        self.rank = rank
        self.next = next
        self.progress = progress
        self.toNextKm2 = toNextKm2
        self.blockedBy = blockedBy
        self.pointsNeeded = pointsNeeded
    }
}

public struct TerritoryStats: Hashable, Sendable {
    /// 有效真实点数量
    public let pointCount: Int
    /// 投影后的米坐标凸包（用于分享卡等比缩放、或调试）
    public let hull: [CGPoint]
    /// 与 `hull` 一一对应的原始经纬度凸包（CityMapView 画 MapPolygon 用）
    public let hullCoordinates: [GeoPoint]
    public let hullPointCount: Int
    public let areaM2: Double
    public let areaKm2: Double
    /// 凸包顶点两两最大距离（米）
    public let spanM: Double

    public static let empty = TerritoryStats(
        pointCount: 0,
        hull: [],
        hullCoordinates: [],
        hullPointCount: 0,
        areaM2: 0,
        areaKm2: 0,
        spanM: 0
    )

    public init(
        pointCount: Int,
        hull: [CGPoint],
        hullCoordinates: [GeoPoint],
        hullPointCount: Int,
        areaM2: Double,
        areaKm2: Double,
        spanM: Double
    ) {
        self.pointCount = pointCount
        self.hull = hull
        self.hullCoordinates = hullCoordinates
        self.hullPointCount = hullPointCount
        self.areaM2 = areaM2
        self.areaKm2 = areaKm2
        self.spanM = spanM
    }

    public var hasTerritory: Bool { hullPointCount >= 3 && areaM2 > 0 }
}

/// 领地地貌特征与视觉徽章纹章（与 Web / 鸿蒙三端对齐）
public struct TerritoryFeature: Hashable, Sendable {
    public let key: String
    public let label: String
    public let crest: String
    public let motif: String
    public let colorHex: String
    public let accentBgHex: String

    public init(key: String, label: String, crest: String, motif: String, colorHex: String, accentBgHex: String) {
        self.key = key
        self.label = label
        self.crest = crest
        self.motif = motif
        self.colorHex = colorHex
        self.accentBgHex = accentBgHex
    }

    public static let highland = TerritoryFeature(
        key: "highland", label: "高地", crest: "ridge", motif: "等高脊线", colorHex: "#3B4CE0", accentBgHex: "#EBEEF9"
    )
    public static let waterfront = TerritoryFeature(
        key: "waterfront", label: "水岸", crest: "wave", motif: "双弧水纹", colorHex: "#0F8F7A", accentBgHex: "#E6F4F1"
    )
    public static let grove = TerritoryFeature(
        key: "grove", label: "林麓", crest: "leaf", motif: "疏林叶脉", colorHex: "#1F7A5C", accentBgHex: "#EAF4EF"
    )
    public static let heritage = TerritoryFeature(
        key: "heritage", label: "古坊", crest: "arch", motif: "飞檐罗盘", colorHex: "#B47B2B", accentBgHex: "#F7F1E6"
    )
    public static let corridor = TerritoryFeature(
        key: "corridor", label: "长街", crest: "grid", motif: "经纬长街", colorHex: "#C24D3A", accentBgHex: "#F9ECE9"
    )
    public static let plain = TerritoryFeature(
        key: "plain", label: "原野", crest: "compass", motif: "测绘四象", colorHex: "#3B4CE0", accentBgHex: "#EBEDF0"
    )

    public static let all: [TerritoryFeature] = [
        .highland, .waterfront, .grove, .heritage, .corridor, .plain
    ]
}

/// 由真实步行轨迹包围面积构建的领地统计
public struct TrackTerritoryStats: Hashable, Sendable {
    public let hasTerritory: Bool
    public let enclosed: Bool
    /// 与爵位点数门槛对齐（探索格数与已收集围合地点数取大值）
    public let pointCount: Int
    public let trackPointCount: Int
    public let exploredCells: Int
    public let poiCount: Int
    /// 主连片疆域的投影米坐标凸包
    public let hull: [CGPoint]
    /// 与 hull 一一对应的经纬度凸包
    public let hullCoordinates: [GeoPoint]
    public let hullPointCount: Int
    /// 主连片疆域内的真实步行轨迹分段（与 hull 同一投影坐标系）
    public let trackSegmentsFlat: [[CGPoint]]
    /// 主连片疆域内的已探索地点坐标（同一投影坐标系）
    public let poiPointsFlat: [CGPoint]
    public let areaM2: Double
    public let areaKm2: Double
    public let spanM: Double
    public let shapeRatio: Double
    public let walkedKm: Double
    public let segmentCount: Int
    public let clusterCount: Int
    public let loopClosed: Bool
    public let enclosedPlaces: [Place]
    public let elevationMinM: Int
    public let elevationMaxM: Int
    public let elevationSpanM: Int
    public let elevationGainM: Int
    public let hasElevation: Bool

    public static let empty = TrackTerritoryStats(
        hasTerritory: false,
        enclosed: false,
        pointCount: 0,
        trackPointCount: 0,
        exploredCells: 0,
        poiCount: 0,
        hull: [],
        hullCoordinates: [],
        hullPointCount: 0,
        trackSegmentsFlat: [],
        poiPointsFlat: [],
        areaM2: 0,
        areaKm2: 0,
        spanM: 0,
        shapeRatio: 1,
        walkedKm: 0,
        segmentCount: 0,
        clusterCount: 0,
        loopClosed: false,
        enclosedPlaces: [],
        elevationMinM: 0,
        elevationMaxM: 0,
        elevationSpanM: 0,
        elevationGainM: 0,
        hasElevation: false
    )
}

/// 领地封号与对应视觉形象（如「高地-伯爵」「玄武湖-公爵」）
public struct FiefInfo: Hashable, Sendable {
    public let title: String
    public let fief: String
    public let rankTitle: String
    public let feature: TerritoryFeature
    public let rankOrder: Int
    public let rankSeal: String
    public let basis: String
    public let cities: [String]
}

public enum TerritoryMath {

    /// 叉积共线容差（单位 m²）：小于它视为共线，避免浮点误差留下面积 1e-12 的退化三角形
    public static let collinearEps: Double = 0.5

    public static var ranks: [TerritoryRank] { TerritoryRank.ranks }

    /// 有真实坐标 + 真实来源的地点才计入疆域
    public static let realSources: Set<String> = [
        "curated", "osm", "wikipedia", "amap", "baidu", "wiki", "apple"
    ]

    // MARK: 疆域统计

    public static func stats(points: [GeoPoint]) -> TerritoryStats {
        let valid = points.filter { point in
            point.latitude.isFinite && point.longitude.isFinite
                && abs(point.latitude) <= 90 && abs(point.longitude) <= 180
        }
        guard valid.count >= 3 else {
            return TerritoryStats(
                pointCount: valid.count,
                hull: [],
                hullCoordinates: [],
                hullPointCount: 0,
                areaM2: 0,
                areaKm2: 0,
                spanM: 0
            )
        }

        // 等距圆柱投影：以所有点的平均纬度做近似
        let meanLat = valid.reduce(0.0) { $0 + $1.latitude } / Double(valid.count)
        let kx = cos(meanLat * .pi / 180) * 111_320
        let ky = 110_540.0
        let origin = valid[0]
        let projected = valid.map { point in
            ProjectedPoint(
                x: (point.longitude - origin.longitude) * kx,
                y: (point.latitude - origin.latitude) * ky,
                geo: point
            )
        }

        let hull = convexHull(projected)
        let areaM2 = polygonAreaM2(hull)
        var spanM = 0.0
        if hull.count >= 2 {
            for i in 0..<hull.count {
                for j in (i + 1)..<hull.count {
                    let dx = hull[i].x - hull[j].x
                    let dy = hull[i].y - hull[j].y
                    spanM = max(spanM, (dx * dx + dy * dy).squareRoot())
                }
            }
        }

        return TerritoryStats(
            pointCount: valid.count,
            hull: hull.map { CGPoint(x: $0.x, y: $0.y) },
            hullCoordinates: hull.map(\.geo),
            hullPointCount: hull.count,
            areaM2: areaM2,
            areaKm2: areaM2 / 1_000_000,
            spanM: spanM
        )
    }

    // MARK: 爵位

    /// 爵位判定（docs/territory.md 三）。
    ///
    /// - Parameters:
    ///   - areaKm2: 凸包面积（km²）
    ///   - pointCount: 探索点数；传 nil 时保留旧行为（只看面积，不做点数门槛）
    public static func rank(for areaKm2: Double, pointCount: Int? = nil) -> TerritoryRankInfo {
        let area = areaKm2.isFinite ? max(0, areaKm2) : 0
        let ranks = TerritoryRank.ranks

        // 1) 面积够格的最高一档
        var areaIndex = 0
        for (i, rank) in ranks.enumerated() where area >= rank.thresholdKm2 {
            areaIndex = i
        }
        let areaRank = ranks[areaIndex]

        // 2) 扣除点数门槛：从面积档往下找第一个「点数也够」的档
        var current = areaRank
        if let pointsRaw = pointCount {
            let points = max(0, pointsRaw)
            var currentIndex = 0
            for i in stride(from: areaIndex, through: 0, by: -1) where points >= ranks[i].minPoints {
                currentIndex = i
                break
            }
            current = ranks[currentIndex]
        }

        // 3) 目标档：被点数卡住 → 目标就是被卡的面积档；否则 → 面积上的下一档
        let blockedBy: TerritoryRank? = areaIndex > ranks.firstIndex(where: { $0.key == current.key })! ? areaRank : nil
        let currentIndex = ranks.firstIndex(where: { $0.key == current.key }) ?? 0
        let next: TerritoryRank?
        if let blockedBy {
            next = blockedBy
        } else if currentIndex + 1 < ranks.count {
            next = ranks[currentIndex + 1]
        } else {
            next = nil
        }

        var progress = 1.0
        var toNextKm2 = 0.0
        var pointsNeeded = 0
        if let next {
            if let blockedBy {
                // 被点数卡住：进度按点数算
                let span = max(1, next.minPoints - current.minPoints)
                let points = max(0, pointCount ?? 0)
                progress = min(1, max(0, Double(points - current.minPoints) / Double(span)))
                pointsNeeded = max(0, next.minPoints - points)
                toNextKm2 = 0
            } else {
                let span = next.thresholdKm2 - current.thresholdKm2
                progress = span > 0 ? min(1, max(0, (area - current.thresholdKm2) / span)) : 1
                toNextKm2 = max(0, next.thresholdKm2 - area)
                if let pointCount {
                    pointsNeeded = max(0, next.minPoints - max(0, pointCount))
                }
            }
        }

        return TerritoryRankInfo(
            rank: current,
            next: next,
            progress: progress,
            toNextKm2: toNextKm2,
            blockedBy: blockedBy,
            pointsNeeded: pointsNeeded
        )
    }

    // MARK: 面积格式化

    public static func formatArea(_ areaKm2: Double) -> String {
        let area = areaKm2.isFinite ? max(0, areaKm2) : 0
        if area <= 0 { return "0 m²" }
        if area < 0.01 { return "\(Int((area * 1_000_000).rounded())) m²" }
        if area < 100 {
            let decimals = area < 1 ? 2 : 1
            return String(format: "%.\(decimals)f km²", locale: Locale(identifier: "en_US_POSIX"), area)
        }
        return "\(Int(area.rounded())) km²"
    }

    // MARK: 几何

    private struct ProjectedPoint {
        let x: Double
        let y: Double
        let geo: GeoPoint
    }

    /// Andrew 单调链凸包；返回逆时针点序。
    /// 叉积 ≤ EPS（0.5 m²）视为共线并弹出，防止浮点误差留下退化细长三角。
    private static func convexHull(_ points: [ProjectedPoint]) -> [ProjectedPoint] {
        let sorted = points.sorted { a, b in
            if a.x == b.x { return a.y < b.y }
            return a.x < b.x
        }
        var unique: [ProjectedPoint] = []
        for point in sorted {
            if let last = unique.last, last.x == point.x, last.y == point.y { continue }
            unique.append(point)
        }
        guard unique.count > 2 else { return unique }

        func cross(_ o: ProjectedPoint, _ a: ProjectedPoint, _ b: ProjectedPoint) -> Double {
            (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
        }
        func turnsLeft(_ o: ProjectedPoint, _ a: ProjectedPoint, _ b: ProjectedPoint) -> Bool {
            cross(o, a, b) > collinearEps
        }

        var lower: [ProjectedPoint] = []
        for point in unique {
            while lower.count >= 2, !turnsLeft(lower[lower.count - 2], lower[lower.count - 1], point) {
                lower.removeLast()
            }
            lower.append(point)
        }

        var upper: [ProjectedPoint] = []
        for point in unique.reversed() {
            while upper.count >= 2, !turnsLeft(upper[upper.count - 2], upper[upper.count - 1], point) {
                upper.removeLast()
            }
            upper.append(point)
        }

        lower.removeLast()
        upper.removeLast()
        return lower + upper
    }

    /// 鞋带公式（平方米）
    private static func polygonAreaM2(_ hull: [ProjectedPoint]) -> Double {
        guard hull.count >= 3 else { return 0 }
        var sum = 0.0
        for i in 0..<hull.count {
            let a = hull[i]
            let b = hull[(i + 1) % hull.count]
            sum += a.x * b.y - b.x * a.y
        }
        return abs(sum) / 2
    }

    // MARK: - 行走轨迹包围领地 + 特征分类 + 封号命名

    private static func hullGeomMetrics(_ hull: [ProjectedPoint]) -> (spanM: Double, shapeRatio: Double) {
        guard hull.count >= 2 else { return (0, 1) }
        var spanM = 0.0
        var pA = hull[0]
        var pB = hull[0]
        for i in 0..<hull.count {
            for j in (i + 1)..<hull.count {
                let dx = hull[i].x - hull[j].x
                let dy = hull[i].y - hull[j].y
                let d = (dx * dx + dy * dy).squareRoot()
                if d > spanM {
                    spanM = d
                    pA = hull[i]
                    pB = hull[j]
                }
            }
        }
        guard spanM > 0 else { return (0, 1) }
        let ux = (pB.x - pA.x) / spanM
        let uy = (pB.y - pA.y) / spanM
        var minOrtho = Double.infinity
        var maxOrtho = -Double.infinity
        for pt in hull {
            let ortho = -(pt.x - pA.x) * uy + (pt.y - pA.y) * ux
            minOrtho = min(minOrtho, ortho)
            maxOrtho = max(maxOrtho, ortho)
        }
        let widthM = max(1.0, maxOrtho - minOrtho)
        return (spanM, spanM / widthM)
    }

    /// 过滤低精度/瞬移/驾车快速移动段，切分为连续步行片段
    public static func segmentTrackPoints(_ trackPoints: [WalkPoint], maxGapMeters: Double = 2_500) -> [[WalkPoint]] {
        let gapLimit = maxGapMeters > 0 ? maxGapMeters : 2_500
        let valid = trackPoints.filter { point in
            guard point.latitude.isFinite, point.longitude.isFinite,
                  abs(point.latitude) <= 90, abs(point.longitude) <= 180 else { return false }
            if let acc = point.accuracy, acc.isFinite, acc > 120 { return false }
            return true
        }
        guard let first = valid.first else { return [] }

        var segments: [[WalkPoint]] = []
        var current: [WalkPoint] = [first]
        for point in valid.dropFirst() {
            guard let prev = current.last else { continue }
            let dist = GeoMath.distance(from: prev.coordinate, to: point.coordinate)
            let dtSec = max(0, point.time.timeIntervalSince(prev.time))
            let tooFast = dtSec >= 2 && dist > 120 && (dist / dtSec) > 12
            let timeBreak = dtSec > 1_800
            if dist > gapLimit || tooFast || timeBreak {
                if !current.isEmpty { segments.append(current) }
                current = [point]
            } else {
                current.append(point)
            }
        }
        if !current.isEmpty { segments.append(current) }
        return segments
    }

    public static func elevationStats(_ trackPoints: [WalkPoint]) -> (hasElevation: Bool, minM: Int, maxM: Int, spanM: Int, gainM: Int) {
        let alts = trackPoints.compactMap { pt -> Double? in
            guard let alt = pt.altitude, alt.isFinite, alt > -200, alt < 9000 else { return nil }
            return alt
        }
        guard let first = alts.first else {
            return (false, 0, 0, 0, 0)
        }
        var minM = first
        var maxM = first
        var gainM = 0.0
        for i in 1..<alts.count {
            minM = min(minM, alts[i])
            maxM = max(maxM, alts[i])
            let delta = alts[i] - alts[i - 1]
            if delta >= 2 && delta <= 80 { gainM += delta }
        }
        return (
            true,
            Int(minM.rounded()),
            Int(maxM.rounded()),
            Int((maxM - minM).rounded()),
            Int(gainM.rounded())
        )
    }

    private static func exploredCellsCount(flatTrack: [ProjectedPoint], flatPois: [ProjectedPoint], cellSizeM: Double = 200) -> Int {
        var seen = Set<String>()
        for pt in flatTrack {
            seen.insert("\(Int(floor(pt.x / cellSizeM))):\(Int(floor(pt.y / cellSizeM)))")
        }
        for pt in flatPois {
            seen.insert("\(Int(floor(pt.x / cellSizeM))):\(Int(floor(pt.y / cellSizeM)))")
        }
        return seen.count
    }

    /// 核心入口：由真实行走轨迹包围的范围构建领地（≥ 3 个非共线轨迹点且 ≥ 50 m²）
    public static func territoryFromTrack(_ trackPoints: [WalkPoint], places: [Place] = []) -> TrackTerritoryStats {
        let segments = segmentTrackPoints(trackPoints)
        var allTrack: [WalkPoint] = []
        var walkedM = 0.0
        var loopClosed = false

        for seg in segments {
            var segLen = 0.0
            for i in 1..<seg.count {
                segLen += GeoMath.distance(from: seg[i - 1].coordinate, to: seg[i].coordinate)
            }
            walkedM += segLen
            allTrack.append(contentsOf: seg)
            if seg.count >= 3, segLen >= 200, let first = seg.first, let last = seg.last {
                let closeDist = GeoMath.distance(from: first.coordinate, to: last.coordinate)
                let meanLat = seg.reduce(0.0) { $0 + $1.latitude } / Double(seg.count)
                let kx = cos(meanLat * .pi / 180) * 111_320
                let ky = 110_540.0
                let origin = first.coordinate
                let segProj = seg.map {
                    ProjectedPoint(x: ($0.longitude - origin.longitude) * kx, y: ($0.latitude - origin.latitude) * ky, geo: $0.coordinate)
                }
                let segSpan = hullGeomMetrics(convexHull(segProj)).spanM
                if closeDist <= max(120, segSpan * 0.28) { loopClosed = true }
            }
        }

        let elev = elevationStats(allTrack)
        let validPlaces = places.filter { place in
            guard let coord = place.coordinate else { return false }
            return coord.latitude.isFinite && coord.longitude.isFinite && abs(coord.latitude) <= 90 && abs(coord.longitude) <= 180
        }

        guard allTrack.count >= 3 else {
            return TrackTerritoryStats(
                hasTerritory: false,
                enclosed: false,
                pointCount: 0,
                trackPointCount: allTrack.count,
                exploredCells: 0,
                poiCount: validPlaces.count,
                hull: [],
                hullCoordinates: [],
                hullPointCount: 0,
                trackSegmentsFlat: [],
                poiPointsFlat: [],
                areaM2: 0,
                areaKm2: 0,
                spanM: 0,
                shapeRatio: 1,
                walkedKm: (walkedM / 1000 * 100).rounded() / 100,
                segmentCount: segments.count,
                clusterCount: 0,
                loopClosed: false,
                enclosedPlaces: [],
                elevationMinM: elev.minM,
                elevationMaxM: elev.maxM,
                elevationSpanM: elev.spanM,
                elevationGainM: elev.gainM,
                hasElevation: elev.hasElevation
            )
        }

        struct Cluster {
            let anchor: WalkPoint
            var segments: [[WalkPoint]]
        }
        var clusters: [Cluster] = []
        for seg in segments where !seg.isEmpty {
            let mid = seg[seg.count / 2]
            if let idx = clusters.firstIndex(where: { GeoMath.distance(from: $0.anchor.coordinate, to: mid.coordinate) <= 5_000 }) {
                clusters[idx].segments.append(seg)
            } else {
                clusters.append(Cluster(anchor: mid, segments: [seg]))
            }
        }

        struct PrimaryCluster {
            let origin: GeoPoint
            let kx: Double
            let ky: Double
            let trackCount: Int
            let segments: [[WalkPoint]]
            let hull: [ProjectedPoint]
            let areaM2: Double
            let spanM: Double
            let shapeRatio: Double
            let flatPois: [ProjectedPoint]
        }

        var totalAreaM2 = 0.0
        var totalCells = 0
        var primary: PrimaryCluster?

        for cluster in clusters {
            let cPts = cluster.segments.flatMap { $0 }
            guard let originPt = cPts.first else { continue }
            let meanLat = cPts.reduce(0.0) { $0 + $1.latitude } / Double(cPts.count)
            let kx = cos(meanLat * .pi / 180) * 111_320
            let ky = 110_540.0
            let origin = originPt.coordinate
            let flatPts = cPts.map {
                ProjectedPoint(x: ($0.longitude - origin.longitude) * kx, y: ($0.latitude - origin.latitude) * ky, geo: $0.coordinate)
            }
            let hull = convexHull(flatPts)
            let areaM2 = polygonAreaM2(hull)
            let geom = hullGeomMetrics(hull)

            let nearPlaces = validPlaces.filter { place in
                guard let coord = place.coordinate else { return false }
                return cPts.contains { GeoMath.distance(from: $0.coordinate, to: coord) <= 350 }
            }
            let flatPois = nearPlaces.compactMap { place -> ProjectedPoint? in
                guard let coord = place.coordinate else { return nil }
                return ProjectedPoint(x: (coord.longitude - origin.longitude) * kx, y: (coord.latitude - origin.latitude) * ky, geo: coord)
            }
            let cells = exploredCellsCount(flatTrack: flatPts, flatPois: flatPois, cellSizeM: 200)
            if areaM2 >= 50 { totalAreaM2 += areaM2 }
            totalCells += cells

            if primary == nil || areaM2 > primary!.areaM2 || (areaM2 == primary!.areaM2 && cPts.count > primary!.trackCount) {
                primary = PrimaryCluster(
                    origin: origin,
                    kx: kx,
                    ky: ky,
                    trackCount: cPts.count,
                    segments: cluster.segments,
                    hull: hull,
                    areaM2: areaM2,
                    spanM: geom.spanM,
                    shapeRatio: geom.shapeRatio,
                    flatPois: flatPois
                )
            }
        }

        let enclosed = totalAreaM2 >= 50 && (primary?.hull.count ?? 0) >= 3
        let trackSegmentsFlat: [[CGPoint]] = primary.map { p in
            p.segments.map { seg in
                seg.map { pt in
                    CGPoint(x: (pt.longitude - p.origin.longitude) * p.kx, y: (pt.latitude - p.origin.latitude) * p.ky)
                }
            }
        } ?? []

        let enclosedPlaces = validPlaces.filter { place in
            guard let coord = place.coordinate else { return false }
            return allTrack.contains { GeoMath.distance(from: coord, to: $0.coordinate) <= 400 }
        }

        let pointCount = enclosed ? max(totalCells, enclosedPlaces.count) : 0

        return TrackTerritoryStats(
            hasTerritory: enclosed,
            enclosed: enclosed,
            pointCount: pointCount,
            trackPointCount: allTrack.count,
            exploredCells: totalCells,
            poiCount: enclosedPlaces.count,
            hull: enclosed ? (primary?.hull.map { CGPoint(x: $0.x, y: $0.y) } ?? []) : [],
            hullCoordinates: enclosed ? (primary?.hull.map(\.geo) ?? []) : [],
            hullPointCount: enclosed ? (primary?.hull.count ?? 0) : 0,
            trackSegmentsFlat: trackSegmentsFlat,
            poiPointsFlat: primary?.flatPois.map { CGPoint(x: $0.x, y: $0.y) } ?? [],
            areaM2: enclosed ? totalAreaM2 : 0,
            areaKm2: enclosed ? totalAreaM2 / 1_000_000 : 0,
            spanM: primary?.spanM ?? 0,
            shapeRatio: primary?.shapeRatio ?? 1,
            walkedKm: (walkedM / 1000 * 100).rounded() / 100,
            segmentCount: segments.count,
            clusterCount: clusters.count,
            loopClosed: loopClosed,
            enclosedPlaces: enclosedPlaces,
            elevationMinM: elev.minM,
            elevationMaxM: elev.maxM,
            elevationSpanM: elev.spanM,
            elevationGainM: elev.gainM,
            hasElevation: elev.hasElevation
        )
    }

    public static func classifyFeature(stats: TrackTerritoryStats, places: [Place]) -> TerritoryFeature {
        let text = places.map { [$0.name, $0.category, $0.address ?? "", $0.why].joined(separator: " ") }.joined(separator: " ")

        let highlandByElev = stats.elevationGainM >= 25 || stats.elevationSpanM >= 35 || stats.elevationMaxM >= 80
        let highlandByName = text.range(of: "(山|峰|岭|坡|顶|麓|高地|台地|cliff|peak|mountain|hill|viewpoint)", options: [.regularExpression, .caseInsensitive]) != nil
        let waterByName = text.range(of: "(湖|江|河|溪|湾|潭|浦|洲|码头|堤|海|桥|lake|river|water|canal|bay|bridge)", options: [.regularExpression, .caseInsensitive]) != nil
        let groveByName = text.range(of: "(公园|植物园|森林|林|森|园|竹|花|绿地|湿|park|garden|forest|woods|botanic)", options: [.regularExpression, .caseInsensitive]) != nil
        let heritageByName = text.range(of: "(寺|庙|巷|弄|坊|博物|美术|图书|书店|遗址|故居|纪念|古|祠|塔|museum|historic|temple|library|bookstore|art|gallery)", options: [.regularExpression, .caseInsensitive]) != nil
        let corridorByGeom = stats.shapeRatio >= 2.8 && stats.spanM >= 450
        let corridorByName = text.range(of: "(街|路|市集|广场|大道|market|plaza|street|avenue)", options: [.regularExpression, .caseInsensitive]) != nil

        if highlandByElev || highlandByName { return .highland }
        if waterByName { return .waterfront }
        if groveByName { return .grove }
        if heritageByName { return .heritage }
        if corridorByGeom || corridorByName { return .corridor }
        return .plain
    }

    // MARK: - 领地封号推导

    private static let cityAliases: [String: String] = [
        "南京": "金陵", "北京": "燕京", "上海": "申城", "杭州": "临安", "西安": "长安",
        "洛阳": "洛邑", "开封": "汴梁", "苏州": "姑苏", "成都": "锦官", "广州": "番禺",
        "武汉": "江城", "扬州": "广陵", "绍兴": "会稽", "福州": "三山", "济南": "历下",
        "青岛": "胶澳", "厦门": "鹭岛", "长沙": "潭州", "南昌": "洪州", "合肥": "庐州",
        "太原": "并州", "郑州": "圃田", "沈阳": "盛京", "重庆": "渝州", "保定": "上谷",
        "徐州": "彭城", "镇江": "京口", "常州": "毗陵", "无锡": "梁溪", "宁波": "明州",
        "温州": "永嘉", "桂林": "始安", "昆明": "拓东", "贵阳": "筑城", "兰州": "金城",
        "银川": "兴庆", "西宁": "湟中", "乌鲁木齐": "迪化", "拉萨": "逻些",
        "石家庄": "真定", "天津": "直沽"
    ]

    private static let cityProvince: [String: String] = [
        "南京": "江苏", "苏州": "江苏", "无锡": "江苏", "常州": "江苏", "镇江": "江苏", "扬州": "江苏", "徐州": "江苏",
        "杭州": "浙江", "宁波": "浙江", "温州": "浙江", "绍兴": "浙江", "嘉兴": "浙江", "金华": "浙江", "台州": "浙江",
        "上海": "上海", "北京": "北京", "天津": "天津", "重庆": "重庆",
        "广州": "广东", "深圳": "广东", "珠海": "广东", "佛山": "广东", "东莞": "广东",
        "西安": "陕西", "太原": "山西", "石家庄": "河北", "济南": "山东", "青岛": "山东",
        "郑州": "河南", "洛阳": "河南", "开封": "河南", "武汉": "湖北", "长沙": "湖南",
        "成都": "四川", "昆明": "云南", "贵阳": "贵州", "南宁": "广西", "桂林": "广西",
        "福州": "福建", "厦门": "福建", "南昌": "江西", "合肥": "安徽",
        "沈阳": "辽宁", "大连": "辽宁", "长春": "吉林", "哈尔滨": "黑龙江",
        "兰州": "甘肃", "西宁": "青海", "银川": "宁夏", "乌鲁木齐": "新疆", "拉萨": "西藏"
    ]

    private static let regionNames: [String: String] = [
        "山东": "胶东", "江苏": "江东", "浙江": "会稽", "广东": "岭南", "广西": "岭南",
        "福建": "闽海", "湖南": "湘中", "湖北": "荆楚", "四川": "巴蜀", "陕西": "关中",
        "山西": "河东", "河北": "燕赵", "河南": "中原", "安徽": "江淮", "江西": "豫章",
        "云南": "南中", "贵州": "黔中", "甘肃": "陇右", "辽宁": "辽东", "吉林": "松漠",
        "黑龙江": "黑水", "内蒙古": "漠南", "新疆": "西域", "宁夏": "朔方", "青海": "河湟",
        "西藏": "吐蕃", "海南": "琼崖"
    ]

    private static let adminPrefixes = [
        "内蒙古自治区", "广西壮族自治区", "宁夏回族自治区", "新疆维吾尔自治区", "西藏自治区",
        "北京市", "上海市", "天津市", "重庆市",
        "南京", "北京", "上海", "广州", "深圳", "杭州", "成都", "武汉", "西安", "苏州",
        "天津", "重庆", "长沙", "郑州", "青岛", "济南", "沈阳", "大连", "厦门", "福州",
        "合肥", "南昌", "太原", "兰州", "昆明", "贵阳", "南宁", "海口", "银川", "西宁",
        "鼓楼区", "玄武区", "秦淮区", "建邺区", "栖霞区", "雨花台区", "江宁区", "浦口区",
        "静安区", "黄浦区", "徐汇区", "长宁区", "普陀区", "虹口区", "杨浦区", "闵行区",
        "东城区", "西城区", "朝阳区", "海淀区",
        "鼓楼", "玄武", "秦淮", "建邺", "栖霞", "静安", "黄浦", "徐汇", "东城", "西城", "朝阳", "海淀"
    ]

    private static let genericSuffixes = [
        "国家级自然保护区", "历史文化街区", "生活文化中心", "商业综合体", "文化艺术中心",
        "步行街", "商业街", "小吃街", "博物院", "博物馆", "纪念馆", "美术馆", "图书馆", "展览馆",
        "广场", "公园", "花园", "游园", "植物园", "动物园", "故居", "旧址", "遗址",
        "寺", "庙", "宫", "观", "庵", "祠", "堂", "教堂",
        "塔", "楼", "阁", "亭", "台", "桥", "码头",
        "街", "路", "道", "巷", "里", "弄", "坊", "胡同",
        "书店", "咖啡馆", "咖啡店", "茶馆", "中心"
    ]

    private static let genericStems: Set<String> = [
        "人民", "博物", "文化", "艺术", "商业", "中心", "体育", "休闲", "生活", "购物",
        "国际", "世纪", "现代", "中央", "城市", "市民", "青年", "第一", "第二", "第三",
        "小区", "社区", "街道", "路口", "车站", "医院", "学校", "超市", "商场", "酒店",
        "高地", "水岸", "林麓", "古坊", "长街", "原野"
    ]

    private static let landmarkWrapperSuffixes = [
        "风景名胜区", "旅游风景区", "森林公园", "湿地公园", "生态公园", "文化公园", "历史文化街区",
        "风景区", "旅游区", "旅游景区", "景区", "公园"
    ]

    private static let landmarkTailPattern = "(湖|山|峰|岭|江|河|溪|湾|洲|潭|泉|岛|园|林|寺|庙|陵|塔|坊|巷|门|台|桥|阁)$"

    private static func longestPrefix(_ text: String, in candidates: [String]) -> String? {
        var best: String?
        for token in candidates where text.count > token.count && text.hasPrefix(token) {
            if best == nil || token.count > best!.count { best = token }
        }
        return best
    }

    private static func longestSuffix(_ text: String, in candidates: [String]) -> String? {
        var best: String?
        for token in candidates where text.count > token.count && text.hasSuffix(token) {
            if best == nil || token.count > best!.count { best = token }
        }
        return best
    }

    public static func preserveLandmarkName(_ rawName: String) -> String? {
        var name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        name = name.replacingOccurrences(of: "[（(【\\[].*?[）)】\\]]", with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        name = String(name.split(whereSeparator: { $0 == "·" || $0 == "•" }).first ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        name = String(name.split(whereSeparator: { $0 == "-" || $0 == "—" || $0 == "–" }).first ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        if let wrap = longestSuffix(name, in: landmarkWrapperSuffixes), name.count - wrap.count >= 2 {
            let unwrapped = String(name.dropLast(wrap.count))
            if unwrapped.range(of: landmarkTailPattern, options: .regularExpression) != nil {
                name = unwrapped
            }
        }

        if let prefix = longestPrefix(name, in: adminPrefixes), name.count - prefix.count >= 2 {
            let stripped = String(name.dropFirst(prefix.count))
            let explicitAdmin = prefix.range(of: "[省市区县]$", options: .regularExpression) != nil || cityAliases[prefix] != nil
            if explicitAdmin && (stripped.count >= 3 || name.range(of: landmarkTailPattern, options: .regularExpression) == nil) {
                name = stripped
            }
        }

        guard name.range(of: "^[0-9A-Za-z]", options: .regularExpression) == nil else { return nil }
        guard name.count >= 2, name.count <= 4,
              name.range(of: landmarkTailPattern, options: .regularExpression) != nil else { return nil }
        let stem = String(name.dropLast())
        guard !genericStems.contains(name), !genericStems.contains(stem), cityAliases[name] == nil else { return nil }
        return name
    }

    private static func properNameOf(_ rawName: String) -> String? {
        var name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        name = name.replacingOccurrences(of: "[（(【\\[].*?[）)】\\]]", with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        name = String(name.split(whereSeparator: { $0 == "·" || $0 == "•" }).first ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        if let suffix = longestSuffix(name, in: genericSuffixes), name.count - suffix.count >= 2 {
            name = String(name.dropLast(suffix.count))
        }
        if let prefix = longestPrefix(name, in: adminPrefixes), name.count - prefix.count >= 2 {
            name = String(name.dropFirst(prefix.count))
        }
        name = String(name.split(whereSeparator: { $0 == "-" || $0 == "—" || $0 == "–" }).first ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard name.range(of: "^[0-9A-Za-z]", options: .regularExpression) == nil, name.count >= 2 else { return nil }
        if name.count > 4 { name = String(name.prefix(2)) }
        guard !genericStems.contains(name) else { return nil }
        return name
    }

    public static func fiefNameFromTrack(
        stats: TrackTerritoryStats,
        rankInfo: TerritoryRankInfo,
        places: [Place] = []
    ) -> FiefInfo {
        let contextPlaces = stats.enclosedPlaces.isEmpty ? places : stats.enclosedPlaces
        let feature = classifyFeature(stats: stats, places: contextPlaces)
        let rank = rankInfo.rank

        if !stats.hasTerritory || rank.key == "commoner" {
            return FiefInfo(
                title: "白身",
                fief: "",
                rankTitle: "白身",
                feature: feature,
                rankOrder: 0,
                rankSeal: "民",
                basis: "沿着步行轨迹走出一片闭合范围即可立封",
                cities: []
            )
        }

        let texts = contextPlaces.map { "\($0.name) \($0.address ?? "")" }
        var cityTally: [String: Int] = [:]
        var cities: [String] = []
        for text in texts {
            for city in cityAliases.keys where text.contains(city) {
                cityTally[city, default: 0] += 1
                if !cities.contains(city) { cities.append(city) }
                break
            }
        }
        let seat = cities.max { (cityTally[$0] ?? 0) < (cityTally[$1] ?? 0) } ?? ""

        struct LandmarkCandidate {
            let label: String
            let isFull: Bool
            let source: String
        }
        var counts: [String: Int] = [:]
        var candidates: [LandmarkCandidate] = []
        for place in contextPlaces {
            let full = preserveLandmarkName(place.name)
            guard let label = full ?? properNameOf(place.name), cityAliases[label] == nil else { continue }
            counts[label, default: 0] += 1
            candidates.append(LandmarkCandidate(label: label, isFull: full != nil, source: place.name))
        }
        candidates.sort { a, b in
            let ca = counts[a.label] ?? 0
            let cb = counts[b.label] ?? 0
            if ca != cb { return ca > cb }
            if a.isFull != b.isFull { return a.isFull }
            return a.label.count > b.label.count
        }
        let topLandmark = candidates.first

        var chosenPrefix = ""
        var basis = ""
        let strongElevation = stats.elevationGainM >= 25 || stats.elevationSpanM >= 35 || stats.elevationMaxM >= 80
        let hasMountainName = (topLandmark?.label.range(of: "(山|峰|岭)$", options: .regularExpression) != nil)

        if strongElevation && !hasMountainName {
            chosenPrefix = feature.label
            let rise = stats.elevationGainM > 0 ? stats.elevationGainM : stats.elevationSpanM
            basis = "轨迹爬升 \(rise)m · \(feature.label)特征"
        } else if let top = topLandmark, top.isFull {
            chosenPrefix = top.label
            basis = "轨迹合围地标「\(top.source)」 · \(feature.label)特征"
        } else if rank.key == "wang" || (rank.key == "gong" && topLandmark == nil) {
            if cities.count > 1, let prov = cityProvince[seat], let region = regionNames[prov] {
                chosenPrefix = region
                basis = "跨 \(cities.count) 城治所「\(seat)」 · 大区「\(region)」"
            } else if let firstCity = cities.first {
                let ancient = cityAliases[firstCity]
                chosenPrefix = ancient ?? firstCity
                basis = ancient != nil ? "\(firstCity)古称「\(ancient!)」" : "位于「\(firstCity)」"
            }
        } else if let top = topLandmark {
            chosenPrefix = top.label
            basis = "取自合围地点「\(top.source)」 · \(feature.label)特征"
        }

        if chosenPrefix.isEmpty {
            chosenPrefix = feature.label
            basis = stats.loopClosed ? "闭合步行环线 · \(feature.label)地貌" : "步行轨迹合围 · \(feature.label)地貌"
        }

        return FiefInfo(
            title: "\(chosenPrefix)-\(rank.title)",
            fief: chosenPrefix,
            rankTitle: rank.title,
            feature: feature,
            rankOrder: rank.order,
            rankSeal: rank.seal,
            basis: basis,
            cities: cities
        )
    }
}
