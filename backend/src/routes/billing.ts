import type { FastifyInstance } from "fastify";
import { db } from "../db/client";
import { requireUser } from "../auth/session";
import { upsertEntitlement, verifyNotification, verifyTransaction } from "../billing/appStore";
import { getUser, publicProfile } from "../users";

export function registerBillingRoutes(app: FastifyInstance): void {
  /** The app posts each StoreKit 2 transaction it sees (purchase, renewal, restore). */
  app.post("/v1/me/entitlements", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    const { signedTransaction } = (request.body ?? {}) as { signedTransaction?: string };
    if (!signedTransaction) return reply.code(400).send({ error: "signedTransaction_required" });

    let transaction;
    try {
      transaction = await verifyTransaction(signedTransaction);
    } catch (error) {
      request.log.warn({ error }, "transaction rejected");
      return reply.code(400).send({ error: "invalid_transaction" });
    }
    // The app sets appAccountToken to the account's uuid at purchase; a purchase made for another
    // account can't be attached to this one.
    if (transaction.appAccountToken && transaction.appAccountToken.toLowerCase() !== user.uuid.toLowerCase()) {
      return reply.code(409).send({ error: "belongs_to_another_account" });
    }
    upsertEntitlement(user.id, transaction);
    return publicProfile(getUser(user.id)!);
  });

  /** App Store Server Notifications V2: renewals, expiry, refunds, revocations. */
  app.post("/v1/appstore/notifications", async (request, reply) => {
    const { signedPayload } = (request.body ?? {}) as { signedPayload?: string };
    if (!signedPayload) return reply.code(400).send({ error: "signedPayload_required" });
    try {
      const transaction = await verifyNotification(signedPayload);
      if (!transaction) return { ok: true };
      const owner =
        (transaction.appAccountToken &&
          (db.prepare("SELECT id FROM users WHERE lower(uuid) = lower(?)").get(transaction.appAccountToken) as
            | { id: number }
            | undefined)) ||
        (db
          .prepare("SELECT user_id AS id FROM entitlements WHERE original_transaction_id = ?")
          .get(transaction.originalTransactionId ?? "") as { id: number } | undefined);
      if (owner) upsertEntitlement(owner.id, transaction);
      else request.log.warn({ tx: transaction.originalTransactionId }, "notification for unknown account");
      return { ok: true };
    } catch (error) {
      request.log.warn({ error }, "notification rejected");
      return reply.code(400).send({ error: "invalid_notification" });
    }
  });
}
