import Anthropic from "@anthropic-ai/sdk";
import { FILING_AI_JSON_SCHEMA, validateFilingAI, type FilingAI } from "./schema";

export interface FilingInput {
  ticker: string;
  companyName: string;
  title: string;
  publishedAt: string;
  body: string | null;
}

export interface DigestFiling {
  date: string;
  title: string;
  tldr: string[];
  figures: { label: string; current: string; previous: string | null }[];
}

export interface DigestInput {
  weekLabel: string;
  companies: { ticker: string; name: string; filings: DigestFiling[]; upcoming: string[] }[];
}

export interface AIProvider {
  readonly model: string;
  summarizeFiling(input: FilingInput): Promise<FilingAI>;
  /** Short recap of the user's week, written only from the given (already generated) summaries. */
  writeDigest(input: DigestInput): Promise<string>;
}

const FILING_SYSTEM = `Jesteś asystentem, który streszcza raporty bieżące i okresowe (ESPI/EBI) spółek z GPW.
Zasady:
- Pisz po polsku, rzeczowo i neutralnie. Podawaj wyłącznie fakty zawarte w treści raportu.
- Nie oceniaj, nie prognozuj, nie sugeruj kupna ani sprzedaży, nie używaj określeń typu "dobry", "słaby", "pozytywny".
- Liczby i daty przepisuj dokładnie tak, jak w raporcie, z jednostkami.
- Jeśli treść raportu jest niedostępna, streść wyłącznie tytuł i nie wymyślaj szczegółów.
- Odpowiedz wyłącznie wywołaniem narzędzia record_summary.`;

const DIGEST_SYSTEM = `Piszesz krótkie cotygodniowe podsumowanie dla inwestora obserwującego kilka spółek z GPW.
Zasady:
- 4–6 zdań po polsku, neutralnie, bez ocen, prognoz i rekomendacji.
- Korzystaj wyłącznie z podanych streszczeń i liczb; nie dodawaj żadnych faktów spoza nich.
- Najpierw najważniejsze wydarzenia (wyniki, dywidendy, istotne umowy), na końcu zapowiedziane terminy.
- Zwykły tekst, bez nagłówków i list.`;

function filingPrompt(input: FilingInput): string {
  return [
    `Spółka: ${input.companyName} (${input.ticker})`,
    `Data publikacji: ${input.publishedAt}`,
    `Tytuł: ${input.title}`,
    "",
    "Treść raportu:",
    input.body ?? "(niedostępna)",
  ].join("\n");
}

class AnthropicProvider implements AIProvider {
  private readonly client: Anthropic;
  readonly model: string;
  private readonly digestModel: string;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
    this.model = process.env.AI_FILING_MODEL ?? "claude-haiku-5-5";
    this.digestModel = process.env.AI_DIGEST_MODEL ?? "claude-sonnet-5-5";
  }

  async summarizeFiling(input: FilingInput): Promise<FilingAI> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: FILING_SYSTEM,
      tools: [
        {
          name: "record_summary",
          description: "Zapisz streszczenie i dane wyciągnięte z raportu.",
          input_schema: FILING_AI_JSON_SCHEMA as unknown as Anthropic.Tool.InputSchema,
        },
      ],
      tool_choice: { type: "tool", name: "record_summary" },
      messages: [{ role: "user", content: filingPrompt(input) }],
    });
    const toolUse = response.content.find((block) => block.type === "tool_use");
    if (!toolUse || toolUse.type !== "tool_use") throw new Error("ai_no_tool_use");
    console.info(
      `[ai] ${input.ticker} filing summary: ${response.usage.input_tokens} in / ${response.usage.output_tokens} out`
    );
    return validateFilingAI(toolUse.input);
  }

  async writeDigest(input: DigestInput): Promise<string> {
    const response = await this.client.messages.create({
      model: this.digestModel,
      max_tokens: 600,
      system: DIGEST_SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(input) }],
    });
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("")
      .trim();
    if (!text) throw new Error("ai_empty_digest");
    console.info(`[ai] digest: ${response.usage.input_tokens} in / ${response.usage.output_tokens} out`);
    return text;
  }
}

/**
 * Used while there is no ANTHROPIC_API_KEY: deterministic placeholders, clearly marked,
 * so quotas, caching, paywall, digests and the app UI can be exercised end to end.
 */
export class StubProvider implements AIProvider {
  readonly model = "stub";

  async summarizeFiling(input: FilingInput): Promise<FilingAI> {
    const lowered = input.title.toLowerCase();
    const isDividend = lowered.includes("dywidend");
    const isResults = lowered.includes("wynik") || lowered.includes("raport kwartalny") || lowered.includes("qsr");
    return validateFilingAI({
      tldr: [`[test] ${input.title}`, "[test] Podsumowanie testowe, wygenerowane bez modelu AI."],
      category: isDividend ? "dividend" : isResults ? "results" : "other",
      important: isDividend || isResults,
      figures: isResults ? [{ label: "[test] Przychody", current: "1 000 mln zł", previous: "900 mln zł" }] : [],
      dividend: null,
    });
  }

  async writeDigest(input: DigestInput): Promise<string> {
    const count = input.companies.reduce((n, c) => n + c.filings.length, 0);
    const names = input.companies.map((c) => c.ticker).join(", ");
    return `[test] W tygodniu ${input.weekLabel} obserwowane spółki (${names}) opublikowały ${count} komunikatów. To podsumowanie testowe, wygenerowane bez modelu AI.`;
  }
}

let provider: AIProvider | null = null;

export function aiProvider(): AIProvider {
  if (!provider) {
    const key = process.env.ANTHROPIC_API_KEY;
    provider = key ? new AnthropicProvider(key) : new StubProvider();
    console.info(`[ai] provider: ${provider.model}`);
  }
  return provider;
}

/** For tests. */
export function setAIProvider(next: AIProvider | null): void {
  provider = next;
}
