import { db, transaction } from "../db/client";
import { aiProvider } from "./provider";
import { fetchFilingText } from "./filingText";
import { validateFilingAI, type FilingAI } from "./schema";
import { FREE_SUMMARY_LIMIT, type User } from "../users";

interface AnnouncementRow {
  id: number;
  external_id: string;
  title: string;
  url: string;
  published_at: string;
  ticker: string;
  name_full: string;
  company_id: number;
}

export function findAnnouncement(externalId: string): AnnouncementRow | undefined {
  return db
    .prepare(
      `SELECT a.id, a.external_id, a.title, a.url, a.published_at, a.company_id, c.ticker, c.name_full
       FROM announcements a JOIN companies c ON c.id = a.company_id
       WHERE a.external_id = ?`
    )
    .get(externalId) as AnnouncementRow | undefined;
}

export function storedFilingAI(announcementId: number): FilingAI | null {
  const row = db.prepare("SELECT result_json FROM announcement_ai WHERE announcement_id = ?").get(announcementId) as
    | { result_json: string | null }
    | undefined;
  return row?.result_json ? validateFilingAI(JSON.parse(row.result_json)) : null;
}

const inFlight = new Map<number, Promise<FilingAI>>();

/** Returns the stored summary or generates it once; concurrent callers share one model call. */
export function getOrCreateFilingAI(announcement: AnnouncementRow): Promise<FilingAI> {
  const stored = storedFilingAI(announcement.id);
  if (stored) return Promise.resolve(stored);
  const pending = inFlight.get(announcement.id);
  if (pending) return pending;

  const work = (async () => {
    let body: string | null = null;
    try {
      body = await fetchFilingText(announcement.url);
    } catch (error) {
      console.warn(`[ai] could not fetch filing body for ${announcement.external_id}:`, error);
    }
    const provider = aiProvider();
    const result = await provider.summarizeFiling({
      ticker: announcement.ticker,
      companyName: announcement.name_full,
      title: announcement.title,
      publishedAt: announcement.published_at,
      body,
    });
    transaction(() => {
      db.prepare(
        `INSERT OR REPLACE INTO announcement_ai (announcement_id, body_text, result_json, model)
         VALUES (?, ?, ?, ?)`
      ).run(announcement.id, body, JSON.stringify(result), provider.model);
      upsertDividendEvents(announcement, result);
    });
    return result;
  })().finally(() => inFlight.delete(announcement.id));

  inFlight.set(announcement.id, work);
  return work;
}

/** Calendar days are stored as the instant of midnight in Warsaw, matching the report-date scraper. */
export function warsawMidnightISO(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d);
  const warsawHour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", hour12: false }).format(
      new Date(utcMidnight)
    )
  );
  return new Date(utcMidnight - (warsawHour % 24) * 3_600_000).toISOString();
}

function upsertDividendEvents(announcement: AnnouncementRow, result: FilingAI): void {
  const dividend = result.dividend;
  if (!dividend) return;
  const perShare = dividend.perShare ? ` (${dividend.perShare} na akcję)` : "";
  const upsert = db.prepare(
    `INSERT INTO calendar_events (company_id, external_id, event_type, report_period, event_date, source_text)
     VALUES (?, ?, ?, NULL, ?, ?)
     ON CONFLICT(external_id) DO UPDATE SET event_date = excluded.event_date, source_text = excluded.source_text`
  );
  if (dividend.recordDate) {
    upsert.run(
      announcement.company_id,
      `div-record:${announcement.external_id}`,
      "dividend_record",
      warsawMidnightISO(dividend.recordDate),
      `Dzień dywidendy${perShare}`
    );
  }
  if (dividend.paymentDate) {
    upsert.run(
      announcement.company_id,
      `div-payment:${announcement.external_id}`,
      "dividend_payment",
      warsawMidnightISO(dividend.paymentDate),
      `Wypłata dywidendy${perShare}`
    );
  }
}

export type AccessDecision = "serve" | "use_free_credit" | "paywall";

/** Pro users and filings already unlocked are free; otherwise spend one of the trial credits, if any are left. */
export function decideAccess(input: { isPro: boolean; alreadyUnlocked: boolean; freeUsed: number }): AccessDecision {
  if (input.isPro || input.alreadyUnlocked) return "serve";
  return input.freeUsed < FREE_SUMMARY_LIMIT ? "use_free_credit" : "paywall";
}

export function isUnlocked(userId: number, announcementId: number): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM summary_unlocks WHERE user_id = ? AND announcement_id = ?").get(userId, announcementId)
  );
}

/** Records the unlock and the spent credit atomically; false if another request used up the last credit first. */
export function spendFreeCredit(user: User, announcementId: number): boolean {
  return transaction(() => {
    const updated = db
      .prepare("UPDATE users SET free_summaries_used = free_summaries_used + 1 WHERE id = ? AND free_summaries_used < ?")
      .run(user.id, FREE_SUMMARY_LIMIT);
    if (updated.changes === 0) return false;
    db.prepare("INSERT OR IGNORE INTO summary_unlocks (user_id, announcement_id) VALUES (?, ?)").run(
      user.id,
      announcementId
    );
    return true;
  });
}

/** Gives the credit back when generation failed, so a broken filing doesn't cost the user a trial summary. */
export function refundFreeCredit(user: User, announcementId: number): void {
  transaction(() => {
    const removed = db
      .prepare("DELETE FROM summary_unlocks WHERE user_id = ? AND announcement_id = ?")
      .run(user.id, announcementId);
    if (removed.changes > 0) {
      db.prepare("UPDATE users SET free_summaries_used = MAX(0, free_summaries_used - 1) WHERE id = ?").run(user.id);
    }
  });
}
