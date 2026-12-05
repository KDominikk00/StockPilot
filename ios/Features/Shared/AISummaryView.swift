import SwiftUI

/// "Podsumowanie AI" for one filing: short neutral summary, key figures, dividend dates.
/// Pro, or one of the 3 free summaries; signed-out users are asked to sign in first.
struct AISummaryView: View {
    let item: Announcement

    @Environment(\.dismiss) private var dismiss
    @State private var auth = AuthService.shared
    @State private var state: LoadState = .idle
    @State private var reader: ReaderLink?
    @State private var showingPaywall = false
    @State private var showingAccount = false

    private enum LoadState {
        case idle, loading, loaded(FilingSummaryResponse), paywall, failed(String)
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.companyTicker ?? "")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Text(item.title)
                            .font(.headline)
                        Text(item.publishedAt.polishDateTime)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
                content
                Section {
                    Button {
                        item.isRead = true
                        reader = ReaderLink(string: item.url)
                    } label: {
                        Label("Otwórz oryginał", systemImage: "doc.text")
                    }
                } footer: {
                    Text("Podsumowanie jest generowane automatycznie i może zawierać błędy. Wiążąca jest treść oryginalnego komunikatu. Nie stanowi rekomendacji inwestycyjnej.")
                }
            }
            .navigationTitle("Podsumowanie AI")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Gotowe") { dismiss() }
                }
            }
            .readerSheet(item: $reader)
            .sheet(isPresented: $showingPaywall, onDismiss: { Task { await reloadIfUnlocked() } }) {
                PaywallView()
            }
            .sheet(isPresented: $showingAccount, onDismiss: { Task { await load() } }) {
                AccountView()
            }
            .task { await load() }
        }
    }

    @ViewBuilder
    private var content: some View {
        if !auth.isSignedIn {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Zaloguj się, aby zobaczyć podsumowanie", systemImage: "sparkles")
                        .font(.headline)
                    Text("Pierwsze 3 podsumowania są za darmo. Później są częścią StockPilot Pro.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Button("Zaloguj się") { showingAccount = true }
                        .buttonStyle(.borderedProminent)
                        .padding(.top, 4)
                }
                .padding(.vertical, 4)
            }
        } else {
            switch state {
            case .idle, .loading:
                Section {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Przygotowuję podsumowanie…")
                            .foregroundStyle(.secondary)
                    }
                }
            case .paywall:
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Label("Wykorzystano darmowe podsumowania", systemImage: "sparkles")
                            .font(.headline)
                        Text("StockPilot Pro daje nielimitowane podsumowania, kluczowe liczby z raportów, terminy dywidend w kalendarzu i e-maile z przeglądem dnia i tygodnia.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Button("Zobacz StockPilot Pro") { showingPaywall = true }
                            .buttonStyle(.borderedProminent)
                            .padding(.top, 4)
                    }
                    .padding(.vertical, 4)
                }
            case .failed(let message):
                Section {
                    Text(message)
                        .foregroundStyle(.secondary)
                    Button("Spróbuj ponownie") { Task { await load() } }
                }
            case .loaded(let response):
                summarySections(response)
            }
        }
    }

    @ViewBuilder
    private func summarySections(_ response: FilingSummaryResponse) -> some View {
        let summary = response.summary
        Section {
            ForEach(summary.tldr, id: \.self) { line in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("•").foregroundStyle(.tint)
                    Text(line)
                }
            }
        } header: {
            Label("W skrócie", systemImage: "sparkles")
        } footer: {
            if !response.isPro {
                Text(freeLeftText(response.freeSummariesLeft))
            }
        }

        if !summary.figures.isEmpty {
            Section("Kluczowe liczby") {
                ForEach(summary.figures, id: \.self) { figure in
                    HStack(alignment: .firstTextBaseline) {
                        Text(figure.label)
                        Spacer()
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(figure.current).font(.body.weight(.semibold))
                            if let previous = figure.previous {
                                Text("poprzednio \(previous)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }

        if let dividend = summary.dividend {
            Section {
                if let perShare = dividend.perShare {
                    LabeledContent("Na akcję", value: perShare)
                }
                if let record = dividend.recordDate.flatMap(Self.parseDay) {
                    LabeledContent("Dzień dywidendy", value: record.polishDate)
                }
                if let payment = dividend.paymentDate.flatMap(Self.parseDay) {
                    LabeledContent("Wypłata", value: payment.polishDate)
                }
            } header: {
                Text("Dywidenda")
            } footer: {
                Text("Terminy dywidendy pojawią się też w kalendarzu.")
            }
        }
    }

    private func freeLeftText(_ left: Int) -> String {
        switch left {
        case 0: "To było ostatnie darmowe podsumowanie."
        case 1: "Zostało 1 darmowe podsumowanie."
        default: "Zostały \(left) darmowe podsumowania."
        }
    }

    private static func parseDay(_ value: String) -> Date? {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = TimeZone(identifier: "Europe/Warsaw")
        return formatter.date(from: value)
    }

    private func load() async {
        guard auth.isSignedIn else { return }
        if case .loaded = state { return }
        state = .loading
        do {
            let response = try await APIClient.send(
                "GET", "v1/ai/filing",
                query: [URLQueryItem(name: "externalId", value: item.externalID)],
                as: FilingSummaryResponse.self
            )
            state = .loaded(response)
            await auth.refreshProfile()
        } catch APIError.paymentRequired {
            state = .paywall
        } catch APIError.unauthorized {
            await auth.refreshProfile()
            state = .idle
        } catch {
            state = .failed("Nie udało się przygotować podsumowania. Spróbuj ponownie za chwilę.")
        }
    }

    private func reloadIfUnlocked() async {
        if auth.isPro { state = .idle; await load() }
    }
}

extension View {
    func aiSummarySheet(item: Binding<Announcement?>) -> some View {
        sheet(item: item) { announcement in
            AISummaryView(item: announcement)
        }
    }
}
