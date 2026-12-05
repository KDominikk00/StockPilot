import Fastify, { type FastifyInstance } from "fastify";
import "./db/client";
import { registerCompanyRoutes } from "./routes/companies";
import { registerAnnouncementRoutes } from "./routes/announcements";
import { registerCalendarRoutes } from "./routes/calendar";
import { registerSubscriptionRoutes } from "./routes/subscriptions";
import { registerAuthRoutes } from "./routes/auth";
import { registerMeRoutes } from "./routes/me";
import { registerAIRoutes } from "./routes/ai";
import { registerBillingRoutes } from "./routes/billing";
import { registerEmailRoutes } from "./routes/email";
import { isConfigured as isApnsConfigured } from "./push/apns";

/** All HTTP routes, without starting the server or the cron jobs (tests use this directly). */
export function buildApp(options: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? true });

  app.get("/v1/health", async () => ({ status: "ok", apnsConfigured: isApnsConfigured() }));

  registerCompanyRoutes(app);
  registerAnnouncementRoutes(app);
  registerCalendarRoutes(app);
  registerSubscriptionRoutes(app);
  registerAuthRoutes(app);
  registerMeRoutes(app);
  registerAIRoutes(app);
  registerBillingRoutes(app);
  registerEmailRoutes(app);

  return app;
}
