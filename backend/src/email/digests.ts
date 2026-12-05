import { db } from "../db/client";
import { findAnnouncement, getOrCreateFilingAI, storedFilingAI } from "../ai/filingAI";
import { aiProvider, type DigestInput } from "../ai/provider";
import { isPro, type User } from "../users";
import { sendEmail } from "./sender";
import { dailyEmail, weeklyEmail, type EmailEvent, type EmailFiling } from "./templates";

const MAX_FILINGS_PER_DIGEST = 30;
const UPCOMING_DAYS = 7;

const warsawDate = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long" });
const warsawDateTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const warsawDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }); // YYYY-MM-DD

export function publicBaseUrl(): string {
  return process.env.PUBLIC_BASE_URL ?? "https://stockpilot-backend-6fq9.onrender.com";
}

interface Recipient extends User {
  daily: number;
  weekly: number;
  unsubscribe_token: string;
}

function proRecipients(): Recipient[] {
  const rows = db
    .prepare(
      `SELECT u.*, p.daily, p.weekly, p.unsubscribe_token FROM users u JOIN email_prefs p ON p.user_id = u.id`
    )
    .all() as unknown as Recipient[];
  return rows.filter((u) => isPro(u));
}

function watchedTickers(userId: number): string[] {
  return (
    db.prepare("SELECT ticker FROM user_watchlist WHERE user_id = ? AND is_muted = 0").all(userId) as {
      ticker: string;
    }[]
  ).map((r) => r.ticker);
}

interface FilingRow {
  external_id: string;
  ticker: string;
  title: string;
  url: string;
  published_at: string;
}

function filingsSince(tickers: string[], sinceISO: string): FilingRow[] {
  if (tickers.length === 0) return [];
  const placeholders = tickers.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT a.external_id, c.ticker, a.title, a.url, a.published_at
       FROM announcements a JOIN companies c ON c.id = a.company_id
       WHERE c.ticker IN (${placeholders}) AND a.published_at >= ?
       ORDER BY a.published_at DESC LIMIT ${MAX_FILINGS_PER_DIGEST}`
    )
    .all(...tickers, sinceISO) as unknown as FilingRow[];
}

function upcomingEvents(tickers: string[], now: Date): EmailEvent[] {
  if (tickers.length === 0) return [];
  const placeholders = tickers.map(() => "?").join(",");
  const until = new Date(now.getTime() + UPCOMING_DAYS * 86_400_000).toISOString();
  const rows = db
    .prepare(
      `SELECT c.ticker, e.event_date, COALESCE(e.source_text, e.event_type) AS text
       FROM calendar_events e JOIN companies c ON c.id = e.company_id
       WHERE c.ticker IN (${placeholders}) AND e.event_date >= ? AND e.event_date < ?
       ORDER BY e.event_date`
    )
    .all(...tickers, now.toISOString(), until) as { ticker: string; event_date: string; text: string }[];
  return rows.map((r) => ({ ticker: r.ticker, date: warsawDate.format(new Date(r.event_date)), text: r.text }));
}

function toEmailFiling(row: FilingRow, tldr: string[] | null): EmailFiling {
  return {
    ticker: row.ticker,
    title: row.title,
    url: row.url,
    publishedAt: warsawDateTime.format(new Date(row.published_at)),
    tldr,
  };
}

function unsubscribeUrl(token: string): string {
  return `${publicBaseUrl()}/v1/email/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** Mon–Fri after the session: what's new since yesterday plus the week ahead. Uses summaries already generated. */
export async function runDailyDigests(now = new Date()): Promise<{ sent: number }> {
  let sent = 0;
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  for (const user of proRecipients()) {
    if (!user.daily || !user.email) continue;
    const tickers = watchedTickers(user.id);
    const filings = filingsSince(tickers, since);
    const events = upcomingEvents(tickers, now);
    if (filings.length === 0 && events.length === 0) continue;

    const emailFilings = filings.map((f) => {
      const announcement = findAnnouncement(f.external_id);
      return toEmailFiling(f, announcement ? storedFilingAI(announcement.id)?.tldr ?? null : null);
    });
    const { subject, html } = dailyEmail({
      dateLabel: warsawDate.format(now),
      filings: emailFilings,
      events,
      unsubscribeUrl: unsubscribeUrl(user.unsubscribe_token),
    });
    try {
      await sendEmail({ to: user.email, subject, html, unsubscribeUrl: unsubscribeUrl(user.unsubscribe_token) });
      sent++;
    } catch (error) {
      console.error(`[email] daily digest failed for user ${user.id}:`, error);
    }
  }
  return { sent };
}

/** Monday (Warsaw) of the week that `now` belongs to, as YYYY-MM-DD. */
export function weekKey(now: Date): string {
  const today = warsawDay.format(now);
  const [y, m, d] = today.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - sinceMonday);
  return date.toISOString().slice(0, 10);
}

export interface StoredDigest {
  week: string;
  weekLabel: string;
  recap: string;
  filingCount: number;
}

/**
 * Saturday morning: summarize the week's filings (generating missing summaries), write a short recap
 * from those summaries only, store it for the app and email it to users who opted in.
 */
export async function runWeeklyDigests(now = new Date()): Promise<{ generated: number; emailed: number }> {
  let generated = 0;
  let emailed = 0;
  const week = weekKey(now);
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const weekLabel = `${warsawDate.format(new Date(since))} – ${warsawDate.format(now)}`;

  for (const user of proRecipients()) {
    const tickers = watchedTickers(user.id);
    const filings = filingsSince(tickers, since);
    if (tickers.length === 0) continue;

    const summarized: { row: FilingRow; tldr: string[] | null; figures: DigestInput["companies"][number]["filings"][number]["figures"] }[] = [];
    for (const row of filings) {
      const announcement = findAnnouncement(row.external_id);
      if (!announcement) continue;
      try {
        const ai = await getOrCreateFilingAI(announcement);
        summarized.push({ row, tldr: ai.tldr, figures: ai.figures });
      } catch (error) {
        console.warn(`[digest] summary failed for ${row.external_id}:`, error);
        summarized.push({ row, tldr: null, figures: [] });
      }
    }
    const events = upcomingEvents(tickers, now);

    let recap: string;
    if (summarized.length === 0) {
      recap = "W tym tygodniu obserwowane spółki nie opublikowały komunikatów.";
    } else {
      const names = new Map(
        (
          db
            .prepare(`SELECT ticker, name_full FROM companies WHERE ticker IN (${tickers.map(() => "?").join(",")})`)
            .all(...tickers) as { ticker: string; name_full: string }[]
        ).map((r) => [r.ticker, r.name_full])
      );
      const input: DigestInput = {
        weekLabel,
        companies: tickers
          .map((ticker) => ({
            ticker,
            name: names.get(ticker) ?? ticker,
            filings: summarized
              .filter((s) => s.row.ticker === ticker)
              .map((s) => ({
                date: s.row.published_at.slice(0, 10),
                title: s.row.title,
                tldr: s.tldr ?? [],
                figures: s.figures,
              })),
            upcoming: events.filter((e) => e.ticker === ticker).map((e) => `${e.date}: ${e.text}`),
          }))
          .filter((c) => c.filings.length > 0 || c.upcoming.length > 0),
      };
      try {
        recap = await aiProvider().writeDigest(input);
      } catch (error) {
        console.error(`[digest] recap failed for user ${user.id}:`, error);
        continue;
      }
    }

    const stored: StoredDigest = { week, weekLabel, recap, filingCount: summarized.length };
    db.prepare("INSERT OR REPLACE INTO digests (user_id, week, body_json) VALUES (?, ?, ?)").run(
      user.id,
      week,
      JSON.stringify(stored)
    );
    generated++;

    if (user.weekly && user.email) {
      const { subject, html } = weeklyEmail({
        weekLabel,
        recap,
        filings: summarized.map((s) => toEmailFiling(s.row, s.tldr)),
        events,
        unsubscribeUrl: unsubscribeUrl(user.unsubscribe_token),
      });
      try {
        await sendEmail({ to: user.email, subject, html, unsubscribeUrl: unsubscribeUrl(user.unsubscribe_token) });
        emailed++;
      } catch (error) {
        console.error(`[email] weekly digest failed for user ${user.id}:`, error);
      }
    }
  }
  return { generated, emailed };
}

export function latestDigest(userId: number): StoredDigest | null {
  const row = db
    .prepare("SELECT body_json FROM digests WHERE user_id = ? ORDER BY week DESC LIMIT 1")
    .get(userId) as { body_json: string } | undefined;
  return row ? (JSON.parse(row.body_json) as StoredDigest) : null;
}
