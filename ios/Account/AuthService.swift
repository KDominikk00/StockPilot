import Foundation
import Observation
#if SIGN_IN_WITH_APPLE
import AuthenticationServices
#endif

/// The signed-in account, if any. Signed out, the app works exactly as before (local only).
@MainActor
@Observable
final class AuthService {
    static let shared = AuthService()

    private(set) var profile: UserProfile?
    var isSignedIn: Bool { APIClient.sessionToken != nil && profile != nil }
    var isPro: Bool { profile?.isPro ?? false }

    private init() {}

    /// Restores the profile for a stored session; drops the session if the server no longer knows it.
    func restore() async {
        guard APIClient.sessionToken != nil else { return }
        await refreshProfile()
    }

    func refreshProfile() async {
        do {
            profile = try await APIClient.send("GET", "v1/me", as: UserProfile.self)
        } catch APIError.unauthorized {
            APIClient.sessionToken = nil
            profile = nil
        } catch {
            // Offline or backend waking up: keep whatever we had.
        }
    }

    func update(_ profile: UserProfile) {
        self.profile = profile
    }

    #if DEBUG
    /// Stand-in for Sign in with Apple while the app can't be signed with that capability.
    /// Works only against a backend started with DEV_AUTH=1.
    func signInForDevelopment(name: String) async throws {
        struct Body: Encodable { let name: String }
        let session = try await APIClient.send("POST", "v1/auth/dev", body: Body(name: name), as: SessionResponse.self)
        await finishSignIn(session)
    }
    #endif

    #if SIGN_IN_WITH_APPLE
    func signIn(with credential: ASAuthorizationAppleIDCredential) async throws {
        struct Body: Encodable { let identityToken: String; let email: String? }
        guard let tokenData = credential.identityToken, let token = String(data: tokenData, encoding: .utf8) else {
            throw APIError.unauthorized
        }
        let session = try await APIClient.send(
            "POST", "v1/auth/apple", body: Body(identityToken: token, email: credential.email), as: SessionResponse.self
        )
        await finishSignIn(session)
    }
    #endif

    private func finishSignIn(_ session: SessionResponse) async {
        APIClient.sessionToken = session.token
        profile = session.user
        await AccountSync.shared.mergeAfterSignIn()
        await StoreService.shared.uploadCurrentEntitlements()
    }

    func signOut() async {
        _ = try? await APIClient.send("POST", "v1/auth/logout", as: EmptyResponse.self)
        clearLocalSession()
    }

    func deleteAccount() async throws {
        _ = try await APIClient.send("DELETE", "v1/me", as: EmptyResponse.self)
        clearLocalSession()
    }

    func setEmailPrefs(_ prefs: EmailPrefs) async throws {
        profile = try await APIClient.send("PUT", "v1/me/email-prefs", body: prefs, as: UserProfile.self)
    }

    private func clearLocalSession() {
        APIClient.sessionToken = nil
        profile = nil
        AccountSync.shared.reset()
    }
}
