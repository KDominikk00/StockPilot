import "./helpers";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { verifyAppleIdentityToken } from "../auth/apple";
import { buildApp } from "../app";

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" } as {
  kid: string;
  kty: string;
};
const fetchKeys = async () => [jwk];
const audience = "com.dominikkowalski.stockpilot";

function sign(claims: object, options: jwt.SignOptions = {}, key: crypto.KeyObject = privateKey) {
  return jwt.sign(claims, key, {
    algorithm: "RS256",
    keyid: "test-key",
    issuer: "https://appleid.apple.com",
    audience,
    expiresIn: "10m",
    subject: "001234.abcd",
    ...options,
  });
}

test("accepts a valid Apple identity token", async () => {
  const identity = await verifyAppleIdentityToken(sign({ email: "a@privaterelay.appleid.com" }), { audience, fetchKeys });
  assert.deepEqual(identity, { sub: "001234.abcd", email: "a@privaterelay.appleid.com" });
});

test("rejects wrong audience, wrong issuer, expiry, foreign key and unknown kid", async () => {
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const bad = [
    sign({}, { audience: "com.someone.else" }),
    sign({}, { issuer: "https://evil.example" }),
    sign({}, { expiresIn: -60 }),
    sign({}, {}, other),
    sign({}, { keyid: "missing" }),
    "not-a-jwt",
  ];
  for (const token of bad) {
    await assert.rejects(verifyAppleIdentityToken(token, { audience, fetchKeys }));
  }
});

test("sessions: sign-in, /me, sync round trip, logout, account deletion", async () => {
  const app = buildApp({ logger: false });
  const { token } = (await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { name: "sync" } })).json();
  const auth = { authorization: `Bearer ${token}` };

  assert.equal((await app.inject({ method: "GET", url: "/v1/me" })).statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url: "/v1/me", headers: auth })).json().isPro, false);

  await app.inject({
    method: "PUT",
    url: "/v1/me/watchlist",
    headers: auth,
    payload: { items: [{ ticker: "pkn" }, { ticker: "KRU", isMuted: true }, { ticker: "bad ticker!" }] },
  });
  await app.inject({ method: "POST", url: "/v1/me/reads", headers: auth, payload: { externalIds: ["a", "b"] } });

  // Second device: same account, new session.
  const second = (await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { name: "sync" } })).json();
  const state = (
    await app.inject({ method: "GET", url: "/v1/me/state", headers: { authorization: `Bearer ${second.token}` } })
  ).json();
  assert.deepEqual(state.watchlist, [
    { ticker: "KRU", isMuted: true },
    { ticker: "PKN", isMuted: false },
  ]);
  assert.deepEqual(state.reads.sort(), ["a", "b"]);

  await app.inject({ method: "POST", url: "/v1/auth/logout", headers: auth, payload: {} });
  assert.equal((await app.inject({ method: "GET", url: "/v1/me", headers: auth })).statusCode, 401);

  const secondAuth = { authorization: `Bearer ${second.token}` };
  assert.equal((await app.inject({ method: "DELETE", url: "/v1/me", headers: secondAuth })).statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/v1/me", headers: secondAuth })).statusCode, 401);
  const again = (await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { name: "sync" } })).json();
  const fresh = (
    await app.inject({ method: "GET", url: "/v1/me/state", headers: { authorization: `Bearer ${again.token}` } })
  ).json();
  assert.deepEqual(fresh, { watchlist: [], reads: [] }, "deleted account leaves nothing behind");
  await app.close();
});

test("dev login is off unless DEV_AUTH=1", async () => {
  const app = buildApp({ logger: false });
  process.env.DEV_AUTH = "0";
  try {
    assert.equal((await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { name: "x" } })).statusCode, 404);
  } finally {
    process.env.DEV_AUTH = "1";
  }
  await app.close();
});
