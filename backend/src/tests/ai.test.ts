import "./helpers";
import test from "node:test";
import assert from "node:assert/strict";
import { validateFilingAI } from "../ai/schema";
import { extractFilingText } from "../ai/filingText";
import { warsawMidnightISO } from "../ai/filingAI";
import { weekKey } from "../email/digests";

test("validateFilingAI keeps good output and trims bad parts", () => {
  const result = validateFilingAI({
    tldr: ["Spółka wypłaci 2,50 zł dywidendy.", "", 42, "b", "c"],
    category: "dividend",
    important: true,
    figures: [{ label: "Zysk netto", current: "100 mln zł", previous: null }, { label: "", current: "x" }],
    dividend: { perShare: "2,50 zł", recordDate: "2027-06-10", paymentDate: "10.06.2027" },
  });
  assert.deepEqual(result.tldr, ["Spółka wypłaci 2,50 zł dywidendy.", "b", "c"]);
  assert.equal(result.figures.length, 1);
  assert.deepEqual(result.dividend, { perShare: "2,50 zł", recordDate: "2027-06-10", paymentDate: null });
});

test("validateFilingAI rejects output without a summary and normalizes unknown categories", () => {
  assert.throws(() => validateFilingAI({ tldr: [] }));
  assert.throws(() => validateFilingAI("text"));
  const r = validateFilingAI({ tldr: ["x"], category: "buy_now", important: "yes", figures: null, dividend: {} });
  assert.equal(r.category, "other");
  assert.equal(r.important, false);
  assert.equal(r.dividend, null);
});

test("extractFilingText keeps the report and drops the ESAP/English sections", () => {
  const html = `<div class="o-article-content"><p>Spis treści:1. RAPORT</p><p>KOMISJA NADZORU FINANSOWEGO</p>
    <p>Temat</p><p>Dywidenda</p><p>Treść raportu:</p><p>${"Zarząd informuje o dywidendzie. ".repeat(10)}</p>
    <p>Ramy prawne</p><p>TRANSD</p><p>MESSAGE (ENGLISH VERSION)</p></div>`;
  const text = extractFilingText(html)!;
  assert.ok(text.startsWith("KOMISJA NADZORU FINANSOWEGO"));
  assert.ok(text.includes("Zarząd informuje"));
  assert.ok(!text.includes("TRANSD"));
});

test("calendar days are Warsaw midnight, in winter and summer", () => {
  assert.equal(warsawMidnightISO("2027-01-15"), "2027-01-14T23:00:00.000Z");
  assert.equal(warsawMidnightISO("2027-07-15"), "2027-07-14T22:00:00.000Z");
});

test("weekKey is the Monday of the Warsaw week", () => {
  assert.equal(weekKey(new Date("2026-12-05T08:00:00Z")), "2026-11-30"); // Saturday
  assert.equal(weekKey(new Date("2026-11-30T00:30:00Z")), "2026-11-30"); // Monday 01:30 in Warsaw
});
