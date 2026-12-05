import SwiftUI

/// A filing in a list: tapping the row opens it in the reader, the sparkles button opens its AI summary.
/// Two separate buttons, so each part of the row has its own tap target inside a List.
struct FilingListRow: View {
    let item: Announcement
    var showsTicker = false
    let open: () -> Void
    let summarize: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Button(action: open) {
                AnnouncementRow(item: item, showsTicker: showsTicker)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if FeatureFlags.accounts {
            Button(action: summarize) {
                Image(systemName: "sparkles")
                    .font(.body)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Podsumowanie AI")
            }
        }
    }
}

/// Opens a filing: marks it read and shows it in the reader.
func openFiling(_ item: Announcement, reader: inout ReaderLink?) {
    item.isRead = true
    reader = ReaderLink(string: item.url)
}
