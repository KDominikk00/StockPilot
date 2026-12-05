import SwiftUI
import SwiftData

struct RootTabView: View {
    @Environment(\.modelContext) private var modelContext
    @StateObject private var pushManager = PushNotificationManager.shared

    @Query(filter: #Predicate<Company> { $0.isWatched }, sort: \Company.nameFull)
    private var watchedCompanies: [Company]

    // Filtering isRead in memory (not in the predicate) so the badge updates as soon as an
    // item is marked read; a predicate-based query doesn't refresh on in-place property changes.
    @Query private var allAnnouncements: [Announcement]

    private var unreadCount: Int {
        let watchedTickers = Set(watchedCompanies.filter { !$0.isMuted }.map(\.ticker))
        return allAnnouncements.filter { !$0.isRead && (($0.companyTicker).map(watchedTickers.contains) ?? false) }.count
    }

    private var watchlistKey: [String] {
        watchedCompanies.map { "\($0.ticker):\($0.isMuted)" }
    }

    private var readCount: Int {
        allAnnouncements.lazy.filter(\.isRead).count
    }

    private enum AppTab: Hashable {
        case today, announcements, calendar
    }

    @State private var selectedTab: AppTab = .today

    var body: some View {
        TabView(selection: $selectedTab) {
            NavigationStack {
                TodayView(watchedCompanies: watchedCompanies, showAnnouncements: { selectedTab = .announcements })
            }
            .tabItem { Label("Dziś", systemImage: "house.fill") }
            .tag(AppTab.today)

            NavigationStack {
                AnnouncementsFeedView(watchedCompanies: watchedCompanies)
            }
            .tabItem { Label("Komunikaty", systemImage: "megaphone.fill") }
            .badge(unreadCount)
            .tag(AppTab.announcements)

            NavigationStack {
                EarningsCalendarView(watchedCompanies: watchedCompanies)
            }
            .tabItem { Label("Kalendarz", systemImage: "calendar") }
            .tag(AppTab.calendar)
        }
        .task {
            pushManager.requestAuthorizationAndRegister()
        }
        .onChange(of: pushManager.deviceToken) { _, _ in
            uploadSubscription()
        }
        .onChange(of: watchedCompanies) { _, _ in
            uploadSubscription()
            syncWatchedCompanies()
        }
        // Account sync: mute flags don't change the array, so watch a key that includes them.
        .onChange(of: watchlistKey) { _, _ in
            Task { await AccountSync.shared.pushWatchlist() }
        }
        .onChange(of: readCount) { _, _ in
            Task { await AccountSync.shared.pushReads() }
        }
    }

    private func uploadSubscription() {
        guard let token = pushManager.deviceToken else { return }
        let tickers = watchedCompanies.filter { !$0.isMuted }.map(\.ticker)
        Task {
            await SubscriptionSyncService.sync(deviceToken: token, tickers: tickers)
        }
    }

    /// Fires whenever the watchlist changes (including adding a new
    /// company), so a newly-watched company gets its announcements/calendar
    /// pulled in immediately rather than waiting for the next manual
    /// pull-to-refresh or the ~20-minute background refresh.
    private func syncWatchedCompanies() {
        let tickers = watchedCompanies.map(\.ticker)
        guard !tickers.isEmpty else { return }
        let mutedTickers = Set(watchedCompanies.filter(\.isMuted).map(\.ticker))
        Task {
            try? await SyncService.syncAnnouncements(
                context: modelContext,
                watchedTickers: tickers,
                mutedTickers: mutedTickers
            )
            try? await SyncService.syncCalendarEvents(context: modelContext, watchedTickers: tickers)
        }
    }
}
