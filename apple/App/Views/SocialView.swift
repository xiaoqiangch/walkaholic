import SwiftUI
import UIKit

// MARK: - 圈子 Social（design-system §5.6，视觉基准：web 原型 #/social）

struct SocialView: View {

    let store: WalkaholicStore
    var onOpenSetup: (() -> Void)? = nil

    @State private var toast: WAToast?
    @State private var showAllLeaderboard = false
    @State private var friendCodeInput = ""

    private let reactionOrder = ["羡慕", "一起", "下次带我"]
    private let reactionEmoji: [String: String] = [
        "羡慕": "👀",
        "一起": "🫶",
        "下次带我": ""
    ]

    var body: some View {
        List {
            Section {
                togetherCard
                    .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
                    .listRowBackground(Color.clear)
            }

            Section {
                ForEach(Array(visibleLeaderboard.enumerated()), id: \.element.id) { index, entry in
                    leaderboardRow(rank: rankOf(entry), entry: entry)
                }
                Button {
                    withAnimation { showAllLeaderboard.toggle() }
                } label: {
                    Text(showAllLeaderboard ? "收起" : "其余 \(max(0, allLeaderboard.count - visibleLeaderboard.count)) 位")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
                .foregroundStyle(WATheme.amber)
            } header: {
                HStack {
                    Text("本周榜")
                    Spacer()
                    Text("惊喜指数").textCase(nil)
                        .font(.footnote)
                        .foregroundStyle(WATheme.ink2)
                }
            }

            Section("今晚的惊喜") {
                if sortedPosts.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("还没有人分享今晚的惊喜。")
                            .font(.subheadline)
                            .foregroundStyle(WATheme.ink2)
                        if let onOpenSetup {
                            Button {
                                onOpenSetup()
                            } label: {
                                Label("开一个盲盒去发现", systemImage: "shippingbox")
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(WATheme.amberDeep)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 4)
                } else {
                    ForEach(sortedPosts) { post in
                        postRow(post)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(WAPaperBackground())
        .navigationTitle("圈子")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(action: refreshTogetherCode) {
                    Image(systemName: "arrow.triangle.2.circlepath")
                }
                .accessibilityLabel("刷新同频码")
            }
        }
        .waToast($toast)
        .waTypeBounds()
        .onAppear {
            // 仅用于截图/演示：`WA_PREVIEW_TOAST=1` 启动即弹一次 toast，验证层级与位置
            guard ProcessInfo.processInfo.environment["WA_PREVIEW_TOAST"] == "1" else { return }
            waAfter(1.6) {
                withAnimation(WAAnimation.regular) {
                    toast = WAToast(text: "已复制同频码", icon: "doc.on.doc", tint: WATheme.teal)
                }
            }
        }
    }

    // MARK: 同频码卡（静测绘：白纸面 + 细线边框 + 好友输入同频）

    private var togetherCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 8) {
                Text("今晚一起走")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(WATheme.ink)
                Spacer(minLength: 0)
                if let partner = store.joinedTogetherCode {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(WATheme.teal)
                            .frame(width: 6, height: 6)
                        Text("已连接 · \(partner)")
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    }
                    .foregroundStyle(WATheme.teal)
                    .padding(.horizontal, 8)
                    .frame(height: 22)
                    .background(WATheme.teal.opacity(0.12))
                    .clipShape(Capsule())
                } else {
                    Text("同频码")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(WATheme.ink3)
                }
            }

            HStack(alignment: .center, spacing: 10) {
                Text(store.togetherCode)
                    .font(.system(size: 28, weight: .bold, design: .monospaced))
                    .tracking(3)
                    .foregroundStyle(WATheme.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                    .textSelection(.enabled)

                Spacer(minLength: 4)

                Button(action: copyTogetherCode) {
                    Label("复制", systemImage: "doc.on.doc")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .frame(height: 32)
                        .background(WATheme.amber)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("复制同频码 \(store.togetherCode)")

                Button(action: refreshTogetherCode) {
                    Text("换一个")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(WATheme.ink2)
                        .padding(.horizontal, 10)
                        .frame(height: 32)
                        .background(WATheme.sunken)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("更换同频码")
            }

            Text("发给好友同频，各自开盒，走完再交换彼此线索")
                .font(.system(size: 12))
                .foregroundStyle(WATheme.ink3)
                .fixedSize(horizontal: false, vertical: true)

            Divider()

            if let partner = store.joinedTogetherCode {
                HStack {
                    Text("当前同行队友：\(partner)")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(WATheme.ink2)
                    Spacer(minLength: 0)
                    Button("退出同频") {
                        _ = store.joinTogetherCode("")
                        friendCodeInput = ""
                        WAHaptics.light()
                        withAnimation(WAAnimation.regular) {
                            toast = WAToast(text: "已退出当前同频", icon: "waveform")
                        }
                    }
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(WATheme.ink3)
                    .buttonStyle(.plain)
                }
            } else {
                HStack(spacing: 8) {
                    TextField("输入好友 6 位同频码", text: $friendCodeInput)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .font(.system(size: 13.5, design: .monospaced))
                        .padding(.horizontal, 10)
                        .frame(height: 34)
                        .background(WATheme.sunken)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

                    Button("同频") {
                        submitFriendCode()
                    }
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(WATheme.amberDeep)
                    .padding(.horizontal, 12)
                    .frame(height: 34)
                    .background(WATheme.amberSoft)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .buttonStyle(.plain)
                }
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
    }

    // MARK: 本周榜

    private func leaderboardRow(rank: Int, entry: LeaderboardEntry) -> some View {
        HStack(spacing: 10) {
            Text("\(rank)")
                .font(.system(size: 12, weight: .medium).monospacedDigit())
                .foregroundStyle(rankColor(rank))
                .frame(width: 18, alignment: .leading)

            Text(entry.emoji)
                .font(.system(size: 12))
                .frame(width: 30, height: 30)
                .background(WATheme.sunken)
                .clipShape(Circle())

            HStack(spacing: 6) {
                Text(entry.name)
                    .font(.body)
                    .lineLimit(1)
                if entry.isMe {
                    Text("你")
                        .font(.caption)
                        .foregroundStyle(WATheme.ink2)
                }
            }

            Spacer(minLength: 0)

            Text("\(entry.score)")
                .font(.system(size: 15, weight: .medium).monospacedDigit())
                .foregroundStyle(WATheme.ink2)
        }
        .padding(.vertical, 2)
    }

    private func rankColor(_ rank: Int) -> Color {
        switch rank {
        case 1: return WATheme.amber
        case 2, 3: return WATheme.ink2
        default: return WATheme.ink3
        }
    }

    private var allLeaderboard: [LeaderboardEntry] {
        SocialFeed.leaderboard(profile: store.profile)
    }

    /// 收起时展示前三名 + 自己（web 同款）
    private var visibleLeaderboard: [LeaderboardEntry] {
        let all = allLeaderboard
        guard !showAllLeaderboard else { return all }
        var collapsed = Array(all.prefix(3))
        if let me = all.first(where: { $0.isMe }), !collapsed.contains(where: { $0.isMe }) {
            collapsed.append(me)
        }
        return collapsed
    }

    private func rankOf(_ entry: LeaderboardEntry) -> Int {
        (allLeaderboard.firstIndex(of: entry) ?? 0) + 1
    }

    private func postRow(_ post: FeedPost) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Text(post.authorEmoji)
                    .font(.footnote)
                    .frame(width: 32, height: 32)
                    .background(Color(.secondarySystemFill))
                    .clipShape(Circle())

                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(post.authorName)
                            .font(.subheadline.weight(.semibold))
                        if post.isMine {
                            Text("你埋的")
                                .font(.caption2)
                                .foregroundStyle(WATheme.ink2)
                        }
                    }
                    Text(WAFormat.relative(post.createdAt))
                        .font(.caption)
                        .monospacedDigit()
                        .foregroundStyle(WATheme.ink2)
                }

                Spacer(minLength: 0)

                WARarityBadge(rarity: post.rarity)
            }

            HStack(spacing: 6) {
                Text(post.categoryEmoji)
                    .font(.subheadline)
                Text(post.placeName)
                    .font(.subheadline)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }

            Text(post.caption)
                .font(.subheadline)
                .foregroundStyle(WATheme.ink2)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 8) {
                ForEach(0..<reactionOrder.count, id: \.self) { index in
                    reactionButton(for: post, key: reactionOrder[index])
                }
                Spacer(minLength: 0)
            }
            .padding(.top, 2)
        }
        .padding(.vertical, 4)
    }

    private func reactionButton(for post: FeedPost, key: String) -> some View {
        let count = post.reactions[key] ?? 0
        let isTapped = store.hasReacted(postID: post.id, reaction: key)
        let emoji = reactionEmoji[key] ?? ""

        return Button {
            withAnimation(WAAnimation.quick) {
                _ = store.react(to: post.id, reaction: key)
            }
            WAHaptics.light()
        } label: {
            HStack(spacing: 4) {
                if !emoji.isEmpty {
                    Text(emoji)
                        .font(.footnote)
                }
                Text(key)
                    .font(.footnote.weight(isTapped ? .medium : .regular))
                Text("\(count)")
                    .font(.footnote)
                    .monospacedDigit()
            }
            .foregroundStyle(isTapped ? WATheme.amberDeep : WATheme.ink2)
            .lineLimit(1)
            .padding(.horizontal, 10)
            .frame(height: 28)
            .background(isTapped ? WATheme.amberSoft : WATheme.sunken)
            .clipShape(Capsule())
            .overlay {
                Capsule()
                    .strokeBorder(isTapped ? WATheme.amber.opacity(0.35) : WATheme.line, lineWidth: 1)
            }
        }
        .buttonStyle(WAPressEffectStyle())
        .accessibilityLabel("\(key) \(count)")
    }

    /// 本人发布的动态置顶，其余按时间倒序
    private var sortedPosts: [FeedPost] {
        store.feed.sorted { lhs, rhs in
            if lhs.isMine != rhs.isMine {
                return lhs.isMine
            }
            return lhs.createdAt > rhs.createdAt
        }
    }

    // MARK: 操作

    private func copyTogetherCode() {
        UIPasteboard.general.string = store.togetherCode
        WAHaptics.light()
        withAnimation(WAAnimation.regular) {
            toast = WAToast(text: "已复制同频码", icon: "doc.on.doc", tint: WATheme.teal)
        }
    }

    private func refreshTogetherCode() {
        _ = store.regenerateTogetherCode()
        WAHaptics.light()
        withAnimation(WAAnimation.regular) {
            toast = WAToast(text: "同频码已更新", icon: "waveform")
        }
    }

    private func submitFriendCode() {
        let trimmed = friendCodeInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if let accepted = store.joinTogetherCode(trimmed) {
            friendCodeInput = ""
            WAHaptics.light()
            withAnimation(WAAnimation.regular) {
                toast = WAToast(text: "已同频 · \(accepted)", icon: "checkmark.circle", tint: WATheme.teal)
            }
        } else {
            WAHaptics.light()
            withAnimation(WAAnimation.regular) {
                toast = WAToast(text: "请输入 4–8 位好友同频码（非本人）", icon: "exclamationmark.triangle")
            }
        }
    }
}
