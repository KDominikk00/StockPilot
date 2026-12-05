import Foundation
import SwiftData

/// Mirrors the watchlist, mute flags and read marks between this device and the account.
/// The first sign-in merges both sides (union); after that the account is the source of truth.
@MainActor
final class AccountSync {
    static let shared = AccountSync()

    var context: ModelContext?

    /// Read marks known to the account, applied to filings as they arrive on this device.
    private var remoteReads: Set<String> = []
    private var lastPushedWatchlist: [RemoteWatchlistItem]?
    private var pushedReads: Set<String> = []

    private static let readsWindow: TimeInterval = 180 * 24 * 3600
    private static let maxReadsPerUpload = 1000

    private init() {}

    func reset() {
        remoteReads = []
        lastPushedWatchlist = nil
        pushedReads = []
    }

    private var isSignedIn: Bool { APIClient.sessionToken != nil }

    // MARK: - Local snapshots

    private func localWatchlist() -> [RemoteWatchlistItem] {
        guard let context else { return [] }
        let watched = (try? context.fetch(FetchDescriptor<Company>(predicate: #Predicate { $0.isWatched }))) ?? []
        return watched.map { RemoteWatchlistItem(ticker: $0.ticker, isMuted: $0.isMuted) }.sorted { $0.ticker < $1.ticker }
    }

    private func localReadIDs() -> [String] {
        guard let context else { return [] }
        let cutoff = Date().addingTimeInterval(-Self.readsWindow)
        let read = (try? context.fetch(FetchDescriptor<Announcement>(
            predicate: #Predicate { $0.isRead && $0.publishedAt > cutoff }
        ))) ?? []
        return read.map(\.externalID)
    }

    // MARK: - Sign-in merge

    func mergeAfterSignIn() async {
        guard isSignedIn, let state = try? await APIClient.send("GET", "v1/me/state", as: AccountState.self) else { return }
        var merged = Dictionary(uniqueKeysWithValues: state.watchlist.map { ($0.ticker, $0.isMuted) })
        for item in localWatchlist() {
            merged[item.ticker] = (merged[item.ticker] ?? false) || item.isMuted
        }
        let items = merged.map { RemoteWatchlistItem(ticker: $0.key, isMuted: $0.value) }.sorted { $0.ticker < $1.ticker }
        await upload(watchlist: items)
        remoteReads.formUnion(state.reads)
        await pushReads()
        apply(watchlist: items)
        applyRemoteReads()
    }

    // MARK: - Pull

    /// On launch and when returning to the app: take the account's watchlist and read marks.
    func pull() async {
        guard isSignedIn, let state = try? await APIClient.send("GET", "v1/me/state", as: AccountState.self) else { return }
        let sorted = state.watchlist.sorted { $0.ticker < $1.ticker }
        lastPushedWatchlist = sorted
        apply(watchlist: sorted)
        remoteReads.formUnion(state.reads)
        pushedReads.formUnion(state.reads)
        applyRemoteReads()
    }

    private func apply(watchlist: [RemoteWatchlistItem]) {
        guard let context else { return }
        let wanted = Dictionary(uniqueKeysWithValues: watchlist.map { ($0.ticker, $0.isMuted) })
        let companies = (try? context.fetch(FetchDescriptor<Company>())) ?? []
        for company in companies {
            let muted = wanted[company.ticker]
            let shouldWatch = muted != nil
            if company.isWatched != shouldWatch { company.isWatched = shouldWatch }
            if let muted, company.isMuted != muted { company.isMuted = muted }
        }
        try? context.save()
    }

    func knownReads() -> Set<String> { remoteReads }

    /// Marks filings read on this device when they were read on another one.
    func applyRemoteReads() {
        guard let context, !remoteReads.isEmpty else { return }
        let unread = (try? context.fetch(FetchDescriptor<Announcement>(predicate: #Predicate { !$0.isRead }))) ?? []
        var changed = false
        for item in unread where remoteReads.contains(item.externalID) {
            item.isRead = true
            changed = true
        }
        if changed { try? context.save() }
    }

    // MARK: - Push

    /// Called whenever the watchlist or a mute flag changes on this device.
    func pushWatchlist() async {
        guard isSignedIn else { return }
        let items = localWatchlist()
        guard items != lastPushedWatchlist else { return }
        await upload(watchlist: items)
    }

    private func upload(watchlist items: [RemoteWatchlistItem]) async {
        struct Body: Encodable { let items: [RemoteWatchlistItem] }
        if (try? await APIClient.send("PUT", "v1/me/watchlist", body: Body(items: items), as: EmptyResponse.self)) != nil {
            lastPushedWatchlist = items
        }
    }

    /// Called when filings are marked read; uploads only marks the account doesn't have yet.
    func pushReads() async {
        guard isSignedIn else { return }
        let pending = localReadIDs().filter { !pushedReads.contains($0) }
        guard !pending.isEmpty else { return }
        struct Body: Encodable { let externalIds: [String] }
        let batch = Array(pending.prefix(Self.maxReadsPerUpload))
        if (try? await APIClient.send("POST", "v1/me/reads", body: Body(externalIds: batch), as: EmptyResponse.self)) != nil {
            pushedReads.formUnion(batch)
            remoteReads.formUnion(batch)
        }
    }
}
