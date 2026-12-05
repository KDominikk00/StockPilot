import "./helpers";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { buildApp } from "../app";
import { statusOf } from "../billing/appStore";

// Xcode's local StoreKit signs with its own key; in STOREKIT_ENV=xcode the payload is only decoded.
const key = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
function xcodeTransaction(fields: Record<string, unknown>) {
  return jwt.sign(
    {
      transactionId: "1",
      originalTransactionId: "1000",
      bundleId: "com.dominikkowalski.stockpilot",
      productId: "pro.monthly",
      purchaseDate: Date.now(),
      signedDate: Date.now(),
      expiresDate: Date.now() + 30 * 86_400_000,
      type: "Auto-Renewable Subscription",
      inAppOwnershipType: "PURCHASED",
      environment: "Xcode",
      ...fields,
    },
    key,
    { algorithm: "ES256" }
  );
}

test("statusOf: active, expired, revoked", () => {
  const now = Date.now();
  assert.equal(statusOf({ expiresDate: now + 1000 }, now), "active");
  assert.equal(statusOf({ expiresDate: now - 1000 }, now), "expired");
  assert.equal(statusOf({ expiresDate: now + 1000, revocationDate: now }, now), "revoked");
});

test("a verified purchase for this account makes it Pro; one for another account is refused", async () => {
  const app = buildApp({ logger: false });
  const { token, user } = (await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { name: "buyer" } })).json();
  const auth = { authorization: `Bearer ${token}` };

  const foreign = await app.inject({
    method: "POST",
    url: "/v1/me/entitlements",
    headers: auth,
    payload: { signedTransaction: xcodeTransaction({ appAccountToken: crypto.randomUUID(), originalTransactionId: "999" }) },
  });
  assert.equal(foreign.statusCode, 409);

  const garbage = await app.inject({
    method: "POST",
    url: "/v1/me/entitlements",
    headers: auth,
    payload: { signedTransaction: "garbage" },
  });
  assert.equal(garbage.statusCode, 400);

  const ok = await app.inject({
    method: "POST",
    url: "/v1/me/entitlements",
    headers: auth,
    payload: { signedTransaction: xcodeTransaction({ appAccountToken: user.id }) },
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().isPro, true);

  // Expiry delivered later (renewal lapsed) removes Pro.
  await app.inject({
    method: "POST",
    url: "/v1/me/entitlements",
    headers: auth,
    payload: { signedTransaction: xcodeTransaction({ appAccountToken: user.id, expiresDate: Date.now() - 1000 }) },
  });
  assert.equal((await app.inject({ method: "GET", url: "/v1/me", headers: auth })).json().isPro, false);
  await app.close();
});
