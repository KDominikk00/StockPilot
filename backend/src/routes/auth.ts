import type { FastifyInstance } from "fastify";
import { verifyAppleIdentityToken } from "../auth/apple";
import { bearerToken, createSession, deleteSession, requireUser } from "../auth/session";
import { deleteUser, findOrCreateUser, publicProfile } from "../users";

export function registerAuthRoutes(app: FastifyInstance): void {
  app.post("/v1/auth/apple", async (request, reply) => {
    const { identityToken, email } = (request.body ?? {}) as { identityToken?: string; email?: string };
    if (!identityToken) return reply.code(400).send({ error: "identityToken_required" });
    try {
      const identity = await verifyAppleIdentityToken(identityToken);
      const user = findOrCreateUser(`apple:${identity.sub}`, identity.email ?? email ?? null);
      return { token: createSession(user.id), user: publicProfile(user) };
    } catch (error) {
      request.log.warn({ error }, "apple sign-in rejected");
      return reply.code(401).send({ error: "invalid_identity_token" });
    }
  });

  // Stand-in for Sign in with Apple until the app can be signed with that capability.
  // Never enable DEV_AUTH in production: anyone could sign in as anyone.
  app.post("/v1/auth/dev", async (request, reply) => {
    if (process.env.DEV_AUTH !== "1") return reply.code(404).send({ error: "not_found" });
    const { name, email } = (request.body ?? {}) as { name?: string; email?: string };
    const handle = name?.trim().toLowerCase();
    if (!handle || !/^[a-z0-9._-]{1,40}$/.test(handle)) return reply.code(400).send({ error: "name_required" });
    const user = findOrCreateUser(`dev:${handle}`, email ?? `${handle}@example.test`);
    return { token: createSession(user.id), user: publicProfile(user) };
  });

  app.post("/v1/auth/logout", async (request) => {
    const token = bearerToken(request);
    if (token) deleteSession(token);
    return { ok: true };
  });

  app.delete("/v1/me", async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return;
    deleteUser(user.id);
    return { deleted: true };
  });
}
