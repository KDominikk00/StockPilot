import type { FastifyInstance } from "fastify";
import { db } from "../db/client";
import { requireUser } from "../auth/session";
import { latestDigest } from "../email/digests";
import { isPro } from "../users";

function unsubscribe(token: string | undefined): boolean {
  if (!token) return false;
  return db.prepare("UPDATE email_prefs SET daily = 0, weekly = 0 WHERE unsubscribe_token = ?").run(token).changes > 0;
}

export function registerEmailRoutes(app: FastifyInstance): void {
  app.get("/v1/email/unsubscribe", async (request, reply) => {
    const ok = unsubscribe((request.query as { token?: string }).token);
    const message = ok
      ? "Wypisano Cię z e-maili StockPilot. Możesz je włączyć ponownie w aplikacji (Konto)."
      : "Link jest nieprawidłowy lub wygasł.";
    return reply
      .type("text/html; charset=utf-8")
      .send(
        `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>StockPilot</title><body style="font-family:-apple-system,Helvetica,Arial,sans-serif;max-width:480px;margin:64px auto;padding:0 16px;color:#1c1c1e"><h1 style="font-size:22px">StockPilot</h1><p>${message}</p></body></html>`
      );
  });

  // One-click unsubscribe (RFC 8058) posts to the List-Unsubscribe URL.
  app.post("/v1/email/unsubscribe", async (request) => {
    unsubscribe((request.query as { token?: string }).token);
    return { ok: true };
  });

  app.get("/v1/me/digest", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    if (!isPro(user)) return reply.code(402).send({ error: "subscription_required" });
    return { digest: latestDigest(user.id) };
  });
}
