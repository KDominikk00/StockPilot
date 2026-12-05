import Foundation
import SwiftData

@Model
final class CalendarEvent {
    @Attribute(.unique) var externalID: String
    var companyTicker: String?
    var eventDate: Date
    var reportType: String
    var sourceText: String
    /// "periodic_report", or "dividend_record" / "dividend_payment" (Pro, extracted from filings).
    var eventType: String = "periodic_report"

    var isDividend: Bool { eventType.hasPrefix("dividend") }

    init(
        externalID: String,
        companyTicker: String?,
        eventDate: Date,
        reportType: String,
        sourceText: String,
        eventType: String = "periodic_report"
    ) {
        self.externalID = externalID
        self.companyTicker = companyTicker
        self.eventDate = eventDate
        self.reportType = reportType
        self.sourceText = sourceText
        self.eventType = eventType
    }
}
