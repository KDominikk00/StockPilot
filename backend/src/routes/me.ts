import type { FastifyInstance } from "fastify";
import { db, transaction } from "../db/client";
import { requireUser } from "../auth/session";
import { getUser, publicProfile } from "../users";

const READS_WINDOW_DAYS = 180;
const MAX_READS_PER_REQUEST = 1000;

interface WatchlistItem {
  ticker: string;
  isMuted?: boolean;
}

function watchlistOf(userId: number) {
  return (
    db.prepare("SELECT ticker, is_muted FROM user_watchlist WHERE user_id = ? ORDER BY ticker").all(userId) as {
      ticker: string;
      is_muted: number;
    }[]
  ).map((r) => ({ ticker: r.ticker, isMuted: Boolean(r.is_muted) }));
}

export function registerMeRoutes(app: FastifyInstance): void {
  app.get("/v1/me", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    return publicProfile(user);
  });

  /** Everything a device needs to mirror the account: watchlist and recent read marks. */
  app.get("/v1/me/state", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    const reads = (
      db
        .prepare(
          `SELECT external_id FROM user_reads
           WHERE user_id = ? AND read_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)`
        )
        .all(user.id, `-${READS_WINDOW_DAYS} days`) as { external_id: string }[]
    ).map((r) => r.external_id);
    return { watchlist: watchlistOf(user.id), reads };
  });

  /** Replaces the whole watchlist; the client merges before the first upload. */
  app.put("/v1/me/watchlist", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    const { items } = (request.body ?? {}) as { items?: WatchlistItem[] };
    if (!Array.isArray(items)) return reply.code(400).send({ error: "items_required" });

    const normalized = new Map<string, boolean>();
    for (const item of items) {
      const ticker = typeof item?.ticker === "string" ? item.ticker.trim().toUpperCase() : "";
      if (/^[A-Z0-9]{1,10}$/.test(ticker)) normalized.set(ticker, Boolean(item.isMuted));
    }

    transaction(() => {
      db.prepare("DELETE FROM user_watchlist WHERE user_id = ?").run(user.id);
      const insert = db.prepare("INSERT INTO user_watchlist (user_id, ticker, is_muted) VALUES (?, ?, ?)");
      for (const [ticker, muted] of normalized) insert.run(user.id, ticker, muted ? 1 : 0);
    });
    return { watchlist: watchlistOf(user.id) };
  });

  app.post("/v1/me/reads", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    const { externalIds } = (request.body ?? {}) as { externalIds?: unknown[] };
    if (!Array.isArray(externalIds)) return reply.code(400).send({ error: "externalIds_required" });
    const ids = externalIds.filter((id): id is string => typeof id === "string" && id.length < 1000);
    if (ids.length > MAX_READS_PER_REQUEST) return reply.code(413).send({ error: "too_many" });

    transaction(() => {
      const insert = db.prepare("INSERT OR IGNORE INTO user_reads (user_id, external_id) VALUES (?, ?)");
      for (const id of ids) insert.run(user.id, id);
    });
    return { stored: ids.length };
  });

  app.put("/v1/me/email-prefs", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    const { daily, weekly } = (request.body ?? {}) as { daily?: boolean; weekly?: boolean };
    if (typeof daily === "boolean") {
      db.prepare("UPDATE email_prefs SET daily = ? WHERE user_id = ?").run(daily ? 1 : 0, user.id);
    }
    if (typeof weekly === "boolean") {
      db.prepare("UPDATE email_prefs SET weekly = ? WHERE user_id = ?").run(weekly ? 1 : 0, user.id);
    }
    return publicProfile(getUser(user.id)!);
  });
}
