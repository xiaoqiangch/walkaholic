import Foundation

/// 疆域数据来源：
/// 1) 真实领地边界与面积完全由「行走轨迹（WalkTrackStore）」所包围的闭合范围决定；
/// 2) 已开盒/已记录的真实来源地标用于特征识别与领地命名（如「玄武湖-公爵」「高地-伯爵」）。
@MainActor
enum TerritoryDataSource {

    static func points(store: WalkaholicStore) -> [GeoPoint] {
        resolvedPlaces(store: store).compactMap(\.coordinate)
    }

    static func resolvedPlaces(store: WalkaholicStore) -> [Place] {
        var seen = Set<String>()
        var places: [Place] = []

        func appendIfValid(_ place: Place?) {
            guard let place,
                  place.coordinate != nil,
                  TerritoryMath.realSources.contains(place.source),
                  !seen.contains(place.id) else { return }
            seen.insert(place.id)
            places.append(place)
        }

        for card in store.profile.cards {
            let resolved = PlaceDirectory.shared.place(id: card.placeID)
                ?? AdminPOIService.shared.place(for: card.placeID)
            appendIfValid(resolved)
        }
        for place in PlaceDirectory.shared.all {
            appendIfValid(place)
        }
        for place in AdminPOIService.shared.allPlaces {
            appendIfValid(place)
        }
        return places
    }

    static func trackStats(store: WalkaholicStore) -> TrackTerritoryStats {
        let trackPoints = WalkTrackStore.shared.points
        let places = resolvedPlaces(store: store)
        return TerritoryMath.territoryFromTrack(trackPoints, places: places)
    }

    static func trackRankInfo(store: WalkaholicStore) -> TerritoryRankInfo {
        let stats = trackStats(store: store)
        return TerritoryMath.rank(for: stats.areaKm2, pointCount: stats.pointCount)
    }

    static func fiefInfo(store: WalkaholicStore) -> FiefInfo {
        let stats = trackStats(store: store)
        let info = TerritoryMath.rank(for: stats.areaKm2, pointCount: stats.pointCount)
        return TerritoryMath.fiefNameFromTrack(stats: stats, rankInfo: info, places: resolvedPlaces(store: store))
    }

    static func stats(store: WalkaholicStore) -> TerritoryStats {
        let tStats = trackStats(store: store)
        return TerritoryStats(
            pointCount: tStats.pointCount,
            hull: tStats.hull,
            hullCoordinates: tStats.hullCoordinates,
            hullPointCount: tStats.hullPointCount,
            areaM2: tStats.areaM2,
            areaKm2: tStats.areaKm2,
            spanM: tStats.spanM
        )
    }

    static func rankInfo(store: WalkaholicStore) -> TerritoryRankInfo {
        trackRankInfo(store: store)
    }
}
