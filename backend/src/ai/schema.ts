/** What the model returns for one filing. Everything is checked before it is stored or served. */

export const CATEGORIES = [
  "results",
  "dividend",
  "buyback",
  "management",
  "contract",
  "financing",
  "general_meeting",
  "shareholding",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Figure {
  label: string;
  current: string;
  previous: string | null;
}

export interface Dividend {
  perShare: string | null;
  recordDate: string | null; // YYYY-MM-DD
  paymentDate: string | null; // YYYY-MM-DD
}

export interface FilingAI {
  tldr: string[];
  category: Category;
  important: boolean;
  figures: Figure[];
  dividend: Dividend | null;
}

/** JSON Schema given to the model as the tool input. */
export const FILING_AI_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tldr", "category", "important", "figures", "dividend"],
  properties: {
    tldr: {
      type: "array",
      minItems: 1,
      maxItems: 3,
      items: { type: "string" },
      description: "1–3 short, neutral sentences in Polish stating what the filing says.",
    },
    category: { type: "string", enum: [...CATEGORIES] },
    important: {
      type: "boolean",
      description:
        "true for results, dividends, buybacks, material contracts, financing, management changes; false for routine notices.",
    },
    figures: {
      type: "array",
      maxItems: 8,
      description: "Key financial figures copied verbatim from the filing (with units). Empty if there are none.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "current", "previous"],
        properties: {
          label: { type: "string" },
          current: { type: "string" },
          previous: { type: ["string", "null"], description: "Comparable figure from the prior period, if given." },
        },
      },
    },
    dividend: {
      type: ["object", "null"],
      description: "Only when the filing sets or proposes a dividend; otherwise null.",
      additionalProperties: false,
      required: ["perShare", "recordDate", "paymentDate"],
      properties: {
        perShare: { type: ["string", "null"], description: "e.g. \"2,50 zł\"" },
        recordDate: { type: ["string", "null"], description: "Dzień dywidendy, YYYY-MM-DD" },
        paymentDate: { type: ["string", "null"], description: "Dzień wypłaty, YYYY-MM-DD" },
      },
    },
  },
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function str(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function date(value: unknown): string | null {
  const s = str(value, 10);
  return s && DATE.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
}

/** Throws if the shape is unusable; drops or trims anything out of bounds. */
export function validateFilingAI(input: unknown): FilingAI {
  if (!input || typeof input !== "object") throw new Error("ai_output_not_object");
  const o = input as Record<string, unknown>;

  const tldr = Array.isArray(o.tldr)
    ? o.tldr.map((t) => str(t, 400)).filter((t): t is string => Boolean(t)).slice(0, 3)
    : [];
  if (tldr.length === 0) throw new Error("ai_output_missing_tldr");

  const category = CATEGORIES.includes(o.category as Category) ? (o.category as Category) : "other";

  const figures = Array.isArray(o.figures)
    ? o.figures
        .map((f) => {
          const r = (f ?? {}) as Record<string, unknown>;
          const label = str(r.label, 80);
          const current = str(r.current, 60);
          return label && current ? { label, current, previous: str(r.previous, 60) } : null;
        })
        .filter((f): f is Figure => f !== null)
        .slice(0, 8)
    : [];

  let dividend: Dividend | null = null;
  if (o.dividend && typeof o.dividend === "object") {
    const d = o.dividend as Record<string, unknown>;
    const candidate = { perShare: str(d.perShare, 40), recordDate: date(d.recordDate), paymentDate: date(d.paymentDate) };
    if (candidate.perShare || candidate.recordDate || candidate.paymentDate) dividend = candidate;
  }

  return { tldr, category, important: o.important === true, figures, dividend };
}
