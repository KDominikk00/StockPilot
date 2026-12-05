import Foundation

enum BackendConfig {
    static let productionURL = URL(string: "https://stockpilot-backend-6fq9.onrender.com")!

    /// Debug builds can point at a local backend: launch with STOCKPILOT_BACKEND_URL=http://localhost:3000
    /// (e.g. `SIMCTL_CHILD_STOCKPILOT_BACKEND_URL=... xcrun simctl launch ...`, or the scheme's environment).
    static let baseURL: URL = {
        #if DEBUG
        if let override = ProcessInfo.processInfo.environment["STOCKPILOT_BACKEND_URL"],
           let url = URL(string: override) {
            return url
        }
        #endif
        return productionURL
    }()
}

struct AnnouncementDTO: Decodable {
    let external_id: String
    let title: String
    let url: String
    let published_at: String
    let match_confidence: String
    let source: String
    let ticker: String
}

struct CalendarEventDTO: Decodable {
    let external_id: String
    let event_type: String
    let event_date: String
    let source_text: String?
    let ticker: String
}

private struct AnnouncementsResponse: Decodable {
    let items: [AnnouncementDTO]
}

private struct CalendarResponse: Decodable {
    let items: [CalendarEventDTO]
}

private struct SubscriptionRequestBody: Encodable {
    let deviceToken: String
    let tickers: [String]
}

enum BackendAPI {
    private static let decoder = JSONDecoder()

    static func fetchAnnouncements(tickers: [String]) async throws -> [AnnouncementDTO] {
        guard !tickers.isEmpty else { return [] }
        var url = BackendConfig.baseURL.appendingPathComponent("v1/announcements")
        url = url.appending(queryItems: [URLQueryItem(name: "tickers", value: tickers.joined(separator: ","))])
        let (data, _) = try await URLSession.shared.data(for: APIClient.authorized(URLRequest(url: url)))
        return try decoder.decode(AnnouncementsResponse.self, from: data).items
    }

    static func fetchCalendar(tickers: [String]) async throws -> [CalendarEventDTO] {
        guard !tickers.isEmpty else { return [] }
        var url = BackendConfig.baseURL.appendingPathComponent("v1/calendar")
        url = url.appending(queryItems: [URLQueryItem(name: "tickers", value: tickers.joined(separator: ","))])
        // Signed-in Pro users also get dividend dates extracted from filings.
        let (data, _) = try await URLSession.shared.data(for: APIClient.authorized(URLRequest(url: url)))
        return try decoder.decode(CalendarResponse.self, from: data).items
    }

    static func postSubscription(deviceToken: String, tickers: [String]) async throws {
        var request = URLRequest(url: BackendConfig.baseURL.appendingPathComponent("v1/subscriptions"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(SubscriptionRequestBody(deviceToken: deviceToken, tickers: tickers))
        _ = try await URLSession.shared.data(for: APIClient.authorized(request))
    }
}
