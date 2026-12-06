"use strict";
/**
 * 安全的附近点位展示投影。
 *
 * POI 保留地点及其真实数据源；用户惊喜只保留 NearHint，不复制坐标、线索或照片。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectNearbyPlaces = projectNearbyPlaces;
const geo_1 = require("./geo");
/** 把地图 POI 与安全惊喜提示合并为一个按距离排序的列表。 */
function projectNearbyPlaces(places, hints, origin) {
    const result = [];
    for (let i = 0; i < places.length; i += 1) {
        const place = places[i];
        const item = {
            id: place.id,
            type: 'poi',
            source: place.source,
            place: place
        };
        if (origin !== undefined && place.coordinate !== undefined) {
            item.distanceMeters = (0, geo_1.distance)(origin, place.coordinate);
        }
        result.push(item);
    }
    for (let i = 0; i < hints.length; i += 1) {
        const hint = hints[i];
        const item = {
            id: hint.id,
            type: 'userSurprise',
            source: 'userUpload',
            hint: hint
        };
        if (hint.distanceMeters !== undefined) {
            item.distanceMeters = hint.distanceMeters;
        }
        result.push(item);
    }
    result.sort((first, second) => {
        if (first.distanceMeters === undefined && second.distanceMeters === undefined)
            return 0;
        if (first.distanceMeters === undefined)
            return 1;
        if (second.distanceMeters === undefined)
            return -1;
        return first.distanceMeters - second.distanceMeters;
    });
    return result;
}
