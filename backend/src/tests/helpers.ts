import "./setup";
import { db } from "../db/client";

let counter = 0;

/** Inserts a company with one filing; returns their identifiers. */
export function seedFiling(ticker: string, title: string, publishedAt = new Date().toISOString()) {
  db.prepare("INSERT OR IGNORE INTO companies (ticker, isin, name_full) VALUES (?, ?, ?)").run(
    ticker,
    `PLTEST${ticker.padEnd(6, "0")}`,
    `${ticker} SPÓŁKA AKCYJNA`
  );
  const company = db.prepare("SELECT id FROM companies WHERE ticker = ?").get(ticker) as { id: number };
  const externalId = `https://example.test/filing/${ticker}/${++counter}`;
  db.prepare(
    `INSERT INTO announcements (company_id, external_id, source, title, url, published_at, match_confidence)
     VALUES (?, ?, 'test', ?, ?, ?, 'exact')`
  ).run(company.id, externalId, title, externalId, publishedAt);
  return { companyId: company.id, externalId };
}
