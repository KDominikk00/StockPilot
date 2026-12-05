import "./helpers";
import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../app";
import { decideAccess } from "../ai/filingAI";
import { seedFiling } from "./helpers";

test("decideAccess: Pro and already-unlocked filings are free, then 3 credits, then paywall", () => {
  assert.equal(decideAccess({ isPro: true, alreadyUnlocked: false, freeUsed: 3 }), "serve");
  assert.equal(decideAccess({ isPro: false, alreadyUnlocked: true, freeUsed: 3 }), "serve");
  assert.equal(decideAccess({ isPro: false, alreadyUnlocked: false, freeUsed: 0 }), "use_free_credit");
  assert.equal(decideAccess({ isPro: false, alreadyUnlocked: false, freeUsed: 2 }), "use_free_credit");
  assert.equal(decideAccess({ isPro: false, alreadyUnlocked: false, freeUsed: 3 }), "paywall");
});

test("free user: 3 summaries, repeats are free, the 4th hits the paywall; Pro bypasses it", async () => {
  const app = buildApp({ logger: false });
  const login = await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { name: "quota" } });
  assert.equal(login.statusCode, 200);
  const { token, user } = login.json();
  const auth = { authorization: `Bearer ${token}` };
  assert.equal(user.freeSummariesLeft, 3);

  const filings = [1, 2, 3, 4].map((n) => seedFiling("QTA", `Raport bieżący ${n}`));
  const get = (externalId: string, headers: Record<string, string> = auth) =>
    app.inject({ method: "GET", url: "/v1/ai/filing", query: { externalId }, headers });

  for (const [i, f] of filings.slice(0, 3).entries()) {
    const res = await get(f.externalId);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().freeSummariesLeft, 2 - i);
    assert.match(res.json().summary.tldr[0], /^\[test\]/);
  }

  const repeat = await get(filings[0].externalId);
  assert.equal(repeat.statusCode, 200, "re-opening an unlocked summary is free");
  assert.equal(repeat.json().freeSummariesLeft, 0);

  const fourth = await get(filings[3].externalId);
  assert.equal(fourth.statusCode, 402);

  assert.equal((await get(filings[3].externalId, {})).statusCode, 401);

  process.env.PRO_USER_IDS = user.id;
  try {
    const pro = await get(filings[3].externalId);
    assert.equal(pro.statusCode, 200);
    assert.equal(pro.json().isPro, true);
  } finally {
    delete process.env.PRO_USER_IDS;
  }
  await app.close();
});
