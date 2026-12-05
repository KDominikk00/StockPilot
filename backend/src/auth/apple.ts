import crypto, { type KeyObject } from "node:crypto";
import jwt from "jsonwebtoken";

const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys";
const KEY_CACHE_MS = 60 * 60 * 1000;

interface Jwk {
  kid: string;
  kty: string;
  [key: string]: unknown;
}

export type KeyFetcher = () => Promise<Jwk[]>;

let cache: { keys: Jwk[]; fetchedAt: number } | null = null;

const fetchAppleKeys: KeyFetcher = async () => {
  if (cache && Date.now() - cache.fetchedAt < KEY_CACHE_MS) return cache.keys;
  const response = await fetch(APPLE_KEYS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`apple_keys_${response.status}`);
  const { keys } = (await response.json()) as { keys: Jwk[] };
  cache = { keys, fetchedAt: Date.now() };
  return keys;
};

export interface AppleIdentity {
  sub: string;
  email: string | null;
}

/**
 * Verifies a Sign in with Apple identity token: RS256 signature by one of Apple's
 * published keys, issuer, audience (our bundle id) and expiry.
 */
export async function verifyAppleIdentityToken(
  identityToken: string,
  options: { audience?: string; fetchKeys?: KeyFetcher } = {}
): Promise<AppleIdentity> {
  const audience = options.audience ?? process.env.APPLE_BUNDLE_ID ?? "com.dominikkowalski.stockpilot";
  const decoded = jwt.decode(identityToken, { complete: true });
  const kid = decoded?.header.kid;
  if (!kid) throw new Error("invalid_token");

  const keys = await (options.fetchKeys ?? fetchAppleKeys)();
  const jwk = keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error("unknown_key");
  const publicKey: KeyObject = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" });

  const payload = jwt.verify(identityToken, publicKey, {
    algorithms: ["RS256"],
    issuer: APPLE_ISSUER,
    audience,
  }) as jwt.JwtPayload;

  if (!payload.sub) throw new Error("invalid_token");
  const email = typeof payload.email === "string" ? payload.email : null;
  return { sub: payload.sub, email };
}
