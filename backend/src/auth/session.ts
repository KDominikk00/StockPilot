import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db/client";
import { getUser, type User } from "../users";

function hash(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Returns the bearer token to hand to the client; only its hash is stored. */
export function createSession(userId: number): string {
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)").run(hash(token), userId);
  return token;
}

export function deleteSession(token: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
}

export function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

/** The signed-in user, or null for anonymous requests and unknown tokens. */
export function userFromRequest(request: FastifyRequest): User | null {
  const token = bearerToken(request);
  if (!token) return null;
  const tokenHash = hash(token);
  const row = db.prepare("SELECT user_id FROM sessions WHERE token_hash = ?").get(tokenHash) as
    | { user_id: number }
    | undefined;
  if (!row) return null;
  db.prepare("UPDATE sessions SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE token_hash = ?").run(
    tokenHash
  );
  return getUser(row.user_id) ?? null;
}

/** Use as `const user = requireUser(request, reply); if (!user) return;` */
export function requireUser(request: FastifyRequest, reply: FastifyReply): User | null {
  const user = userFromRequest(request);
  if (!user) {
    void reply.code(401).send({ error: "unauthorized" });
    return null;
  }
  return user;
}
