import Foundation
import UIKit

// MARK: - 惊喜跨用户共享（account/docs/API.md + account/server/surprises.mjs）
//
// 为什么需要：惊喜原先只存在本机（作者埋完就结束），别人的「附近的惊喜」永远是空的。
// 账号服务提供三个端点把惊喜变成真正的社区内容：
//   GET  /api/surprises?lat&lon&radius  附近待寻（不需要登录，登录后自动排除自己埋的）
//   POST /api/surprises                 埋下（必须登录）
//   POST /api/surprises/:id/find        认领（必须登录，先到先得）
//
// 保密约束和服务端一致：列表接口不返回照片与正文，照片就是答案。
// 因此本机对远端惊喜只拿到线索、区域、距离。

@MainActor
final class SurpriseService {

    static let shared = SurpriseService()

    private let account = AccountService.shared
    /// 回执同步节流：首页卡片会反复 onAppear，60 秒内不重复打服务端
    private var lastReceiptSync: Date?
    private let receiptSyncInterval: TimeInterval = 60
    /// 附近惊喜同步节流：定位回调很密，20 秒内只打一次服务端
    private var lastNearbySync: Date?
    private let nearbySyncInterval: TimeInterval = 20
    /// 上一次拉附近失败的原因（UI 需要如实说明，而不是永远说「附近没有」）
    private(set) var lastNearbyError: String?
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .useDefaultKeys
        return decoder
    }()

    // MARK: 附近

    /// 拉取附近别人埋下的惊喜（未登录也能拉，只是不会排除自己埋的）。
    ///
    /// 失败时**不再静默返回 []** —— 以前网络失败和「附近真的没人埋」返回完全一样，
    /// UI 只能显示「这附近还没有人埋下惊喜」，用户会以为功能坏了。
    /// 现在把失败原因记在 `lastNearbyError` 里，UI 可以如实说明。
    func fetchNearby(origin: GeoPoint, radiusMeters: Double = 5_000) async -> [BuriedSurprise] {
        var components = URLComponents(string: account.baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/surprises")
        components?.queryItems = [
            URLQueryItem(name: "lat", value: String(format: "%.6f", origin.latitude)),
            URLQueryItem(name: "lon", value: String(format: "%.6f", origin.longitude)),
            URLQueryItem(name: "radius", value: String(Int(radiusMeters)))
        ]
        guard let url = components?.url else {
            lastNearbyError = "账号服务地址不合法"
            return []
        }

        do {
            let (data, response) = try await request(url: url, method: "GET", body: nil)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<300).contains(status) else {
                lastNearbyError = "账号服务返回 \(status)"
                return []
            }
            guard let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let items = payload["items"] as? [[String: Any]] else {
                lastNearbyError = "账号服务返回的内容不对"
                return []
            }
            lastNearbyError = nil
            return items.compactMap(Self.parseRemote)
        } catch {
            lastNearbyError = "连不上账号服务（\(error.localizedDescription)）"
            return []
        }
    }

    private static func parseRemote(_ item: [String: Any]) -> BuriedSurprise? {
        guard let id = item["id"] as? String,
              let lat = (item["location"] as? [String: Any])?["lat"] as? Double,
              let lon = (item["location"] as? [String: Any])?["lon"] as? Double else { return nil }
        let createdAt = (item["createdAt"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
            ?? (item["createdAt"] as? Int64).map { Date(timeIntervalSince1970: Double($0) / 1000) }
            ?? Date()
        return BuriedSurprise.remote(
            id: id,
            authorEmoji: item["authorEmoji"] as? String ?? "🫥",
            areaLabel: item["areaLabel"] as? String ?? "",
            clues: item["clues"] as? [String] ?? [],
            location: GeoPoint(latitude: lat, longitude: lon),
            radiusMeters: (item["radiusMeters"] as? Double) ?? 60,
            createdAt: createdAt
        )
    }

    /// 设备标识：匿名上传时用来区分作者（不含任何个人信息，随机串存在本机）
    private static let deviceKey = "wa.deviceId.v1"

    static var deviceID: String {
        if let existing = UserDefaults.standard.string(forKey: deviceKey), !existing.isEmpty {
            return existing
        }
        let fresh = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        UserDefaults.standard.set(fresh, forKey: deviceKey)
        return fresh
    }

    /// 演示 / 截图运行中：不写服务端。
    /// 演示数据（20 张假卡、假惊喜）一旦上传，就会变成别人的「附近惊喜」，
    /// 是污染生产数据，不是「顺便测一下」。
    private static var isPreviewRun: Bool {
        !(ProcessInfo.processInfo.environment["WA_PREVIEW"] ?? "").isEmpty
    }

    /// 把服务端「附近」的惊喜同步进 store。
    ///
    /// 为什么要单独一个入口：原来每个视图各自 `guard let origin` 后拉一次，
    /// 而视图 `.task` 触发时定位通常还没到，于是直接 return、**之后再也不重试**，
    /// 用户看到的就是「这附近还没有人埋下惊喜」。
    /// 现在：调用方可以在「有定位 / 定位更新 / 进入页面」任何时机调，内部做节流。
    /// - Returns: 合并进来的条数（含 0）
    @discardableResult
    func syncNearby(store: WalkaholicStore, origin: GeoPoint, radiusMeters: Double = 5_000, force: Bool = false) async -> Int {
        guard !Self.isPreviewRun else { return 0 }
        if !force, let last = lastNearbySync, Date().timeIntervalSince(last) < nearbySyncInterval {
            return 0
        }
        lastNearbySync = Date()
        let remote = await fetchNearby(origin: origin, radiusMeters: radiusMeters)
        guard !remote.isEmpty else { return 0 }
        store.mergeRemoteSurprises(remote, near: origin)
        return remote.count
    }

    /// 上传

    /// 把一条本机埋下的惊喜上传到服务端。
    /// 登录了就按账号归属；未登录也允许上传（服务端用设备标识区分作者）——
    /// 否则「埋下一个」对没注册的人等于没生效。
    ///
    /// 照片以 data URL 上传。服务端上限 640KB（客户端长边 900 / 质量 0.72 一般 150–300KB）；
    /// 超限时服务端会返回 413，这里按失败处理并保留 pending，交由后续补传 ——
    /// **绝不再把「照片被丢弃」当成上传成功**（那是「照片没上传」的老 bug）。
    func upload(_ surprise: BuriedSurprise, photo: UIImage?) async -> Bool {
        guard !Self.isPreviewRun else { return false }
        let trimmed = account.baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: trimmed + "/api/surprises") else { return false }

        var body: [String: Any] = [
            "lat": surprise.location.latitude,
            "lon": surprise.location.longitude,
            "areaLabel": surprise.areaLabel,
            "message": surprise.message,
            "clues": surprise.clues,
            "radiusMeters": surprise.radiusMeters,
            "authorEmoji": surprise.authorEmoji
        ]
        if let photo, let dataURL = Self.compressedDataURL(photo) {
            body["photoData"] = dataURL
        }

        do {
            let (data, response) = try await request(url: url, method: "POST", body: body)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<300).contains(status) else {
                // 413（照片过大）/ 4xx 都算失败：保留 pending，下次换更小的图或重试
                lastUploadError = Self.uploadErrorMessage(status: status, data: data)
                return false
            }
            guard let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (payload["ok"] as? Bool) == true else {
                lastUploadError = "账号服务返回的内容不对"
                return false
            }
            lastUploadError = nil
            return true
        } catch {
            lastUploadError = "连不上账号服务（\(error.localizedDescription)）"
            return false
        }
    }

    /// 最近一次上传失败的原因（UI 用来如实说明，不再只说「失败了」）
    private(set) var lastUploadError: String?

    private static func uploadErrorMessage(status: Int, data: Data) -> String {
        if let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let text = payload["error"] as? String, !text.isEmpty {
            return text
        }
        switch status {
        case 413: return "照片太大，服务器拒收"
        case 400: return "服务器不接受这次提交（照片或线索格式）"
        case 401: return "需要登录或设备标识"
        default: return "账号服务返回 \(status)"
        }
    }

    /// 把历史遗留（埋了但没上传）的惊喜一次性补传。
    @discardableResult
    func uploadPending(_ surprises: [BuriedSurprise], photoProvider: (String) -> UIImage?) async -> [String] {
        var uploaded: [String] = []
        for surprise in surprises {
            let photo = photoProvider(surprise.photoName)
            if await upload(surprise, photo: photo) {
                uploaded.append(surprise.id)
            }
        }
        return uploaded
    }

    /// 从 store 里捞出「本机埋了但还没上传」的，补传并把结果写回 store。
    /// 登录成功、冷启动、进入「我的惊喜」时都调它，保证登录之后不会漏传。
    @discardableResult
    func flushPending(store: WalkaholicStore) async -> Int {
        guard !Self.isPreviewRun else { return 0 }
        let pending = store.pendingUploadSurprises
        guard !pending.isEmpty else { return 0 }
        let uploaded = await uploadPending(pending) { name in
            PhotoLibraryService.load(named: name)
        }
        uploaded.forEach { store.markSurpriseUploaded($0) }
        return uploaded.count
    }

    // MARK: 认领

    /// 认领结果：是否真的找到、服务端算的相似度、以及（达不达标都会给）作者原图。
    struct ClaimOutcome {
        var passed: Bool
        var score: Double?
        var authorPhoto: UIImage?
    }

    /// 找到别人埋的惊喜后通知服务端（先到先得）。
    ///
    /// 带上寻者照片的 dHash，服务端会做**真判定**并回传作者原图：
    /// 这样远端惊喜的相似度不再是演示值，拍完也能看到 TA 真正的照片。
    func claim(surpriseID: String, finderPhotoHash: String?) async -> ClaimOutcome? {
        guard account.isLoggedIn else { return nil }
        let trimmed = account.baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let encoded = surpriseID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: trimmed + "/api/surprises/" + encoded + "/find") else {
            return nil
        }
        var body: [String: Any] = [:]
        if let finderPhotoHash, !finderPhotoHash.isEmpty {
            body["photoHash"] = finderPhotoHash
        }
        do {
            let (data, response) = try await request(url: url, method: "POST", body: body)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<300).contains(status) else { return nil }
            guard let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
            let passed = (payload["passed"] as? Bool) ?? true
            var score: Double?
            if let value = payload["score"] as? Double { score = value }
            else if let value = payload["score"] as? NSNumber { score = value.doubleValue }
            var photo: UIImage?
            if let dataURL = payload["authorPhoto"] as? String {
                photo = Self.image(fromDataURL: dataURL)
                if let photo, let name = try? PhotoLibraryService.save(photo) {
                    SurprisePhotoCache.insert(photo, named: name)
                    cachedAuthorPhotoName = name
                }
            }
            return ClaimOutcome(passed: passed, score: score, authorPhoto: photo)
        } catch {
            return nil
        }
    }

    /// 最近一次认领拿回的作者原图在本地照片库里的文件名（交给调用方回填到 store）
    private(set) var cachedAuthorPhotoName: String?
    // MARK: 作者原图（找到之后才取）

    /// 取回作者原图（只有认领 — 也就是已经到点拍完 — 之后服务端才给）。
    /// 远端惊喜在本机没有作者像素，拍完如果不取原图，对比页只能显示演示替身，
    /// 相似度也是假的。这里把原图落进本机照片库并回填到惊喜记录，
    /// 下次再打开对比页就是真图。
    @discardableResult
    func fetchAuthorPhoto(store: WalkaholicStore, surpriseID: String) async -> UIImage? {
        // 本机已经有作者的像素（本机埋的 / 之前取过）就不必再请求
        if let local = store.surprises.first(where: { $0.id == surpriseID }),
           PhotoLibraryService.exists(local.photoName) {
            return PhotoLibraryService.load(named: local.photoName)
        }
        let trimmed = account.baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let encoded = surpriseID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: trimmed + "/api/surprises/" + encoded + "/photo") else { return nil }
        do {
            let (data, response) = try await request(url: url, method: "GET", body: nil)
            guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
                  let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let dataURL = payload["photoData"] as? String,
                  let image = Self.image(fromDataURL: dataURL) else { return nil }
            // 落到本机照片库并回填，避免每次打开对比页都要重新下载
            if let name = try? PhotoLibraryService.save(image) {
                store.attachAuthorPhoto(surpriseID, photoName: name)
                SurprisePhotoCache.insert(image, named: name)
            }
            return image
        } catch {
            return nil
        }
    }

    private static func image(fromDataURL value: String) -> UIImage? {
        guard let comma = value.firstIndex(of: ",") else { return nil }
        let base64 = String(value[value.index(after: comma)...])
        guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else { return nil }
        return UIImage(data: data)
    }

    // MARK: 我的（被找到的回执）
    /// 拉取「我埋的惊喜」的状态。登录按账号，未登录按设备标识 ——
    /// 匿名埋下的惊喜也会被找到，作者同样应该收到回执。
    func fetchMine() async -> [SurpriseReceipt] {
        let trimmed = account.baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: trimmed + "/api/surprises/mine") else { return [] }
        do {
            let (data, response) = try await request(url: url, method: "GET", body: nil)
            guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
                  let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let items = payload["items"] as? [[String: Any]] else { return [] }
            return items.compactMap(Self.parseReceipt)
        } catch {
            return []
        }
    }

    /// 同步回执进 store；返回是否出现了新的未读（UI 据此点红点）
    @discardableResult
    func syncMine(store: WalkaholicStore) async -> Bool {
        guard !Self.isPreviewRun else { return false }
        if let last = lastReceiptSync, Date().timeIntervalSince(last) < receiptSyncInterval {
            return false
        }
        lastReceiptSync = Date()
        let receipts = await fetchMine()
        guard !receipts.isEmpty else { return false }
        return store.applyReceipts(receipts)
    }

    private static func parseReceipt(_ item: [String: Any]) -> SurpriseReceipt? {
        guard let id = item["id"] as? String,
              (item["status"] as? String) == "found" else { return nil }
        let foundAt = Self.date(fromMilliseconds: item["foundAt"]) ?? Date()
        let finder = (item["finderName"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "有人"
        return SurpriseReceipt(
            id: id,
            areaLabel: item["areaLabel"] as? String ?? "",
            finderName: finder,
            foundAt: foundAt
        )
    }

    private static func date(fromMilliseconds value: Any?) -> Date? {
        if let number = value as? Double { return Date(timeIntervalSince1970: number / 1000) }
        if let number = value as? Int64 { return Date(timeIntervalSince1970: Double(number) / 1000) }
        if let number = value as? Int { return Date(timeIntervalSince1970: Double(number) / 1000) }
        return nil
    }

    // MARK: HTTP

    /// 复用 AccountService 的会话 Cookie（同一 URLSession 配置里的 HTTPCookieStorage）
    private func request(url: URL, method: String, body: [String: Any]?) async throws -> (Data, URLResponse) {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        // 未登录也能埋：服务端用这个随机设备串区分匿名作者（不含任何个人信息）
        request.setValue(Self.deviceID, forHTTPHeaderField: "X-WA-Device")
        request.timeoutInterval = 12
        if let body {
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return try await URLSession.shared.data(for: request)
    }

    // MARK: 照片压缩

    /// 长边 1024、质量 0.7 的 JPEG data URL。
    ///
    /// 为什么从 900/0.72 调整到 1024/0.7：旧参数在真实照片（尤其夜景/细节多）上
    /// base64 常到 300–400KB，撞上服务端旧 220KB 上限就被静默丢弃。
    /// 现在服务端上限提到 640KB，同时这里**按字节预算循环降质**，
    /// 保证「照片一定能传上去」，而不是靠运气落在上限内。
    private static func compressedDataURL(_ image: UIImage, byteBudget: Int = 420 * 1024) -> String? {
        var maxSide: CGFloat = 1024
        var quality: CGFloat = 0.7
        var best: String?

        for _ in 0..<6 {
            let side = max(image.size.width, image.size.height)
            let ratio = side > 0 ? min(1, maxSide / side) : 1
            let size = CGSize(width: image.size.width * ratio, height: image.size.height * ratio)

            let format = UIGraphicsImageRendererFormat.default()
            format.scale = 1
            format.opaque = true
            format.preferredRange = .standard
            let rendered = UIGraphicsImageRenderer(size: size, format: format).image { _ in
                image.draw(in: CGRect(origin: .zero, size: size))
            }
            guard let data = rendered.jpegData(compressionQuality: quality) else { return best }
            let dataURL = "data:image/jpeg;base64," + data.base64EncodedString()
            best = dataURL
            if dataURL.count <= byteBudget { return dataURL }

            // 超预算：先降质量，再缩长边（质量降到 0.45 以下画面会明显糊，优先缩尺寸）
            if quality > 0.5 {
                quality = max(0.45, quality - 0.12)
            } else {
                maxSide = max(480, maxSide * 0.75)
            }
        }
        return best
    }
}
