import Foundation

enum FeatureFlags {
    /// Accounts, AI summaries and Pro need a way to sign in: the dev login (debug builds) or
    /// Sign in with Apple (SIGN_IN_WITH_APPLE, once the app is signed with a paid developer account).
    /// Until then release builds hide the account and AI entry points entirely.
    static let accounts: Bool = {
        #if DEBUG || SIGN_IN_WITH_APPLE
        return true
        #else
        return false
        #endif
    }()
}
