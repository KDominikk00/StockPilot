import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/session";
import {
  decideAccess,
  findAnnouncement,
  getOrCreateFilingAI,
  isUnlocked,
  refundFreeCredit,
  spendFreeCredit,
} from "../ai/filingAI";
import { FREE_SUMMARY_LIMIT, getUser, isPro } from "../users";

export function registerAIRoutes(app: FastifyInstance): void {
  // externalId is the filing URL, so it travels as a query parameter rather than a path segment.
  app.get("/v1/ai/filing", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    const { externalId } = request.query as { externalId?: string };
    if (!externalId) return reply.code(400).send({ error: "externalId_required" });

    const announcement = findAnnouncement(externalId);
    if (!announcement) return reply.code(404).send({ error: "not_found" });

    const pro = isPro(user);
    const decision = decideAccess({
      isPro: pro,
      alreadyUnlocked: isUnlocked(user.id, announcement.id),
      freeUsed: user.free_summaries_used,
    });

    const paywall = () =>
      reply.code(402).send({ error: "subscription_required", freeSummaryLimit: FREE_SUMMARY_LIMIT, freeSummariesLeft: 0 });

    if (decision === "paywall") return paywall();
    if (decision === "use_free_credit" && !spendFreeCredit(user, announcement.id)) return paywall();

    try {
      const summary = await getOrCreateFilingAI(announcement);
      const fresh = getUser(user.id)!;
      return {
        externalId,
        summary,
        isPro: pro,
        freeSummariesLeft: Math.max(0, FREE_SUMMARY_LIMIT - fresh.free_summaries_used),
      };
    } catch (error) {
      request.log.error({ error, externalId }, "filing summary failed");
      if (decision === "use_free_credit") refundFreeCredit(user, announcement.id);
      return reply.code(503).send({ error: "summary_unavailable" });
    }
  });
}
