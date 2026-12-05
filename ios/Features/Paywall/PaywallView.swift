import SwiftUI
import StoreKit

/// StockPilot Pro: monthly and yearly subscription, bound to the signed-in account.
struct PaywallView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var auth = AuthService.shared

    private static let features: [(icon: String, title: String, detail: String)] = [
        ("sparkles", "Podsumowania AI", "Każdy komunikat w 2–3 zdaniach, bez limitu."),
        ("tablecells", "Kluczowe liczby", "Przychody, zysk i dywidenda wyciągnięte z raportów."),
        ("calendar.badge.plus", "Terminy dywidend", "Dzień dywidendy i wypłaty w kalendarzu."),
        ("envelope", "E-maile", "Przegląd dnia po sesji i podsumowanie tygodnia."),
    ]

    var body: some View {
        NavigationStack {
            Group {
                if let accountID = auth.profile.flatMap({ UUID(uuidString: $0.id) }) {
                    SubscriptionStoreView(productIDs: StoreService.productIDs) {
                        marketing
                    }
                    .subscriptionStoreControlStyle(.prominentPicker)
                    .storeButton(.visible, for: .restorePurchases)
                    .inAppPurchaseOptions { _ in [.appAccountToken(accountID)] }
                    .onInAppPurchaseCompletion { _, result in
                        if case .success(.success(let verification)) = result {
                            await StoreService.shared.handle(verification)
                            if auth.isPro { dismiss() }
                        }
                    }
                } else {
                    ContentUnavailableView {
                        Label("Zaloguj się", systemImage: "person.crop.circle")
                    } description: {
                        Text("StockPilot Pro jest przypisany do konta, żeby działał na wszystkich Twoich urządzeniach.")
                    }
                }
            }
            .toolbar {
                // The store view has its own close button; only the signed-out state needs one.
                if auth.profile == nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Zamknij") { dismiss() }
                    }
                }
            }
        }
    }

    private var marketing: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("StockPilot Pro")
                    .font(.largeTitle.bold())
                Text("Mniej czytania, więcej wiedzy o Twoich spółkach.")
                    .foregroundStyle(.secondary)
            }
            ForEach(Self.features, id: \.title) { feature in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: feature.icon)
                        .font(.title3)
                        .foregroundStyle(.tint)
                        .frame(width: 28)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(feature.title).font(.headline)
                        Text(feature.detail).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
            Text("Podsumowania mają charakter informacyjny i nie stanowią rekomendacji inwestycyjnej.")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
