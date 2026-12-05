import Foundation
import StoreKit

/// StockPilot Pro: StoreKit 2 purchases, reported to the backend which decides who is Pro.
@MainActor
final class StoreService {
    static let shared = StoreService()

    static let productIDs = [
        "com.dominikkowalski.stockpilot.pro.monthly",
        "com.dominikkowalski.stockpilot.pro.yearly",
    ]

    private var updatesTask: Task<Void, Never>?

    private init() {}

    /// Renewals, refunds and purchases finished outside the app arrive here; start once at launch.
    func startObservingTransactions() {
        guard updatesTask == nil else { return }
        updatesTask = Task {
            for await result in Transaction.updates {
                await self.handle(result)
            }
        }
    }

    func handle(_ result: VerificationResult<Transaction>) async {
        guard case .verified(let transaction) = result else { return }
        await upload(jws: result.jwsRepresentation)
        await transaction.finish()
    }

    /// After signing in (or "Przywróć zakupy"): attach existing subscriptions to the account.
    func uploadCurrentEntitlements() async {
        for await result in Transaction.currentEntitlements {
            if case .verified = result {
                await upload(jws: result.jwsRepresentation)
            }
        }
    }

    func restorePurchases() async {
        try? await AppStore.sync()
        await uploadCurrentEntitlements()
    }

    private func upload(jws: String) async {
        guard APIClient.sessionToken != nil else { return }
        struct Body: Encodable { let signedTransaction: String }
        if let profile = try? await APIClient.send(
            "POST", "v1/me/entitlements", body: Body(signedTransaction: jws), as: UserProfile.self
        ) {
            AuthService.shared.update(profile)
        }
    }
}
