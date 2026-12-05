import Foundation

enum APIError: LocalizedError {
    case unauthorized
    case paymentRequired
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .unauthorized: "Sesja wygasła. Zaloguj się ponownie."
        case .paymentRequired: "Ta funkcja wymaga StockPilot Pro."
        case .http(let code): "Serwer zwrócił błąd (\(code)). Spróbuj ponownie później."
        }
    }
}

/// JSON requests to the StockPilot backend, with the session token when signed in.
enum APIClient {
    private static let tokenKey = "session-token"

    static var sessionToken: String? {
        get { Keychain.read(tokenKey) }
        set {
            if let newValue { Keychain.write(newValue, for: tokenKey) } else { Keychain.delete(tokenKey) }
        }
    }

    static func authorized(_ request: URLRequest) -> URLRequest {
        var request = request
        if let token = sessionToken {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    static func send<Response: Decodable>(
        _ method: String,
        _ path: String,
        query: [URLQueryItem] = [],
        body: (any Encodable)? = nil,
        as: Response.Type = Response.self
    ) async throws -> Response {
        var url = BackendConfig.baseURL.appendingPathComponent(path)
        if !query.isEmpty { url = url.appending(queryItems: query) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        } else if method != "GET" {
            // Fastify rejects an empty body declared as JSON, so send an empty object.
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data("{}".utf8)
        }
        let (data, response) = try await URLSession.shared.data(for: authorized(request))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200..<300: return try JSONDecoder().decode(Response.self, from: data)
        case 401: throw APIError.unauthorized
        case 402: throw APIError.paymentRequired
        default: throw APIError.http(status)
        }
    }
}

struct EmptyResponse: Decodable {}

// MARK: - Account DTOs

struct EmailPrefs: Codable, Equatable {
    var daily: Bool
    var weekly: Bool
}

struct UserProfile: Decodable, Equatable {
    let id: String
    let email: String?
    let isPro: Bool
    let freeSummariesLeft: Int
    let freeSummaryLimit: Int
    let emailPrefs: EmailPrefs
}

struct SessionResponse: Decodable {
    let token: String
    let user: UserProfile
}

struct RemoteWatchlistItem: Codable, Equatable {
    let ticker: String
    let isMuted: Bool
}

struct AccountState: Decodable {
    let watchlist: [RemoteWatchlistItem]
    let reads: [String]
}

// MARK: - AI DTOs

struct FilingFigure: Decodable, Hashable {
    let label: String
    let current: String
    let previous: String?
}

struct FilingDividend: Decodable, Hashable {
    let perShare: String?
    let recordDate: String?
    let paymentDate: String?
}

struct FilingSummary: Decodable {
    let tldr: [String]
    let category: String
    let important: Bool
    let figures: [FilingFigure]
    let dividend: FilingDividend?
}

struct FilingSummaryResponse: Decodable {
    let summary: FilingSummary
    let isPro: Bool
    let freeSummariesLeft: Int
}

struct WeeklyDigest: Decodable, Equatable {
    let week: String
    let weekLabel: String
    let recap: String
    let filingCount: Int
}

struct DigestResponse: Decodable {
    let digest: WeeklyDigest?
}
