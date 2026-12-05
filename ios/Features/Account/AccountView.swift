import SwiftUI
#if SIGN_IN_WITH_APPLE
import AuthenticationServices
#endif

/// Sign in, StockPilot Pro status, email digests, sign out and account deletion.
struct AccountView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var auth = AuthService.shared
    @State private var showingPaywall = false
    @State private var confirmingDeletion = false
    @State private var errorMessage: String?
    @State private var isWorking = false
    #if DEBUG
    @State private var devName = ""
    #endif

    var body: some View {
        NavigationStack {
            List {
                if let profile = auth.profile, auth.isSignedIn {
                    signedIn(profile)
                } else {
                    signedOut
                }
            }
            .navigationTitle("Konto")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Gotowe") { dismiss() }
                }
            }
            .sheet(isPresented: $showingPaywall) { PaywallView() }
            .confirmationDialog(
                "Usunąć konto?",
                isPresented: $confirmingDeletion,
                titleVisibility: .visible
            ) {
                Button("Usuń konto", role: .destructive) {
                    run { try await auth.deleteAccount() }
                }
            } message: {
                Text("Usuniemy konto i wszystkie zapisane w nim dane. Spółki na tym urządzeniu zostaną. Aktywną subskrypcję anulujesz w ustawieniach App Store.")
            }
            .alert("Coś poszło nie tak", isPresented: .constant(errorMessage != nil)) {
                Button("OK") { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "")
            }
            .disabled(isWorking)
            .task { await auth.refreshProfile() }
        }
    }

    // MARK: - Signed out

    @ViewBuilder
    private var signedOut: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Text("Zaloguj się")
                    .font(.title2.bold())
                Text("Konto synchronizuje obserwowane spółki i przeczytane komunikaty między urządzeniami i odblokowuje podsumowania AI. Pierwsze 3 podsumowania są za darmo.")
                    .foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
            #if SIGN_IN_WITH_APPLE
            SignInWithAppleButton(.signIn) { request in
                request.requestedScopes = [.email]
            } onCompletion: { result in
                guard case .success(let authorization) = result,
                      let credential = authorization.credential as? ASAuthorizationAppleIDCredential else { return }
                run { try await auth.signIn(with: credential) }
            }
            .frame(height: 48)
            #endif
        }

        #if DEBUG
        Section {
            TextField("Nazwa testowego konta", text: $devName)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Zaloguj (tryb deweloperski)") {
                let name = devName
                run { try await auth.signInForDevelopment(name: name) }
            }
            .disabled(devName.trimmingCharacters(in: .whitespaces).isEmpty)
        } header: {
            Text("Deweloper")
        } footer: {
            Text("Tylko w wersji debug, z backendem uruchomionym z DEV_AUTH=1. Zastępuje „Zaloguj się przez Apple”, dopóki aplikacja nie ma tej funkcji.")
        }
        #endif
    }

    // MARK: - Signed in

    @ViewBuilder
    private func signedIn(_ profile: UserProfile) -> some View {
        Section {
            LabeledContent("E-mail", value: profile.email ?? "—")
        }

        Section {
            if profile.isPro {
                Label("StockPilot Pro aktywny", systemImage: "checkmark.seal.fill")
                    .foregroundStyle(.tint)
            } else {
                LabeledContent("Darmowe podsumowania AI", value: "\(profile.freeSummariesLeft) z \(profile.freeSummaryLimit)")
                Button("Kup StockPilot Pro") { showingPaywall = true }
            }
            Button("Przywróć zakupy") {
                run { await StoreService.shared.restorePurchases() }
            }
        } header: {
            Text("StockPilot Pro")
        }

        Section {
            Toggle("Przegląd dnia po sesji", isOn: emailBinding(\.daily, profile: profile))
            Toggle("Podsumowanie tygodnia", isOn: emailBinding(\.weekly, profile: profile))
        } header: {
            Text("E-maile")
        } footer: {
            Text(profile.isPro
                 ? "Przegląd dnia przychodzi w dni sesyjne po 18:00, podsumowanie tygodnia w sobotę rano."
                 : "E-maile są częścią StockPilot Pro.")
        }
        .disabled(!profile.isPro)

        Section {
            Button("Wyloguj") {
                run { await auth.signOut() }
            }
            Button("Usuń konto", role: .destructive) {
                confirmingDeletion = true
            }
        }
    }

    private func emailBinding(_ keyPath: WritableKeyPath<EmailPrefs, Bool>, profile: UserProfile) -> Binding<Bool> {
        Binding {
            profile.emailPrefs[keyPath: keyPath]
        } set: { newValue in
            var prefs = profile.emailPrefs
            prefs[keyPath: keyPath] = newValue
            run { try await auth.setEmailPrefs(prefs) }
        }
    }

    private func run(_ action: @escaping () async throws -> Void) {
        Task {
            isWorking = true
            defer { isWorking = false }
            do {
                try await action()
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
