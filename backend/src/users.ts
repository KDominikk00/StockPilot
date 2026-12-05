import crypto from "node:crypto";
import { db, transaction } from "./db/client";

export const FREE_SUMMARY_LIMIT = 3;

export interface User {
  id: number;
  uuid: string;
  apple_sub: string;
  email: string | null;
  free_summaries_used: number;
}

export function findOrCreateUser(appleSub: string, email: string | null): User {
  const existing = db.prepare("SELECT * FROM users WHERE apple_sub = ?").get(appleSub) as User | undefined;
  if (existing) {
    // Apple only sends the email on the first sign-in; keep the one we have.
    if (email && !existing.email) {
      db.prepare("UPDATE users SET email = ? WHERE id = ?").run(email, existing.id);
      existing.email = email;
    }
    return existing;
  }
  return transaction(() => {
    const id = db
      .prepare("INSERT INTO users (uuid, apple_sub, email) VALUES (?, ?, ?)")
      .run(crypto.randomUUID(), appleSub, email).lastInsertRowid as number;
    db.prepare("INSERT INTO email_prefs (user_id, unsubscribe_token) VALUES (?, ?)").run(
      id,
      crypto.randomBytes(24).toString("base64url")
    );
    return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as User;
  });
}

export function getUser(id: number): User | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined;
}

/** Everything about the user goes (cascades); device tokens are kept but unlinked. */
export function deleteUser(id: number): void {
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
}

/** PRO_USER_IDS (comma-separated user uuids) grants Pro without a purchase, for testing. */
function overrideProUuids(): Set<string> {
  return new Set(
    (process.env.PRO_USER_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export function isPro(user: User): boolean {
  if (overrideProUuids().has(user.uuid)) return true;
  const row = db
    .prepare(
      `SELECT 1 FROM entitlements
       WHERE user_id = ? AND status = 'active'
         AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       LIMIT 1`
    )
    .get(user.id);
  return Boolean(row);
}

export interface EmailPrefs {
  daily: boolean;
  weekly: boolean;
}

export function getEmailPrefs(userId: number): EmailPrefs {
  const row = db.prepare("SELECT daily, weekly FROM email_prefs WHERE user_id = ?").get(userId) as
    | { daily: number; weekly: number }
    | undefined;
  return { daily: Boolean(row?.daily), weekly: Boolean(row?.weekly) };
}

export function publicProfile(user: User) {
  return {
    id: user.uuid,
    email: user.email,
    isPro: isPro(user),
    freeSummariesLeft: Math.max(0, FREE_SUMMARY_LIMIT - user.free_summaries_used),
    freeSummaryLimit: FREE_SUMMARY_LIMIT,
    emailPrefs: getEmailPrefs(user.id),
  };
}
