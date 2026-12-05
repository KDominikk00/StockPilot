import * as cheerio from "cheerio";

const MAX_CHARS = 15_000;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/** Pulls the readable report text out of a bankier.pl filing page. Exported for tests. */
export function extractFilingText(html: string): string | null {
  const $ = cheerio.load(html);
  const content = $(".o-article-content").first();
  if (content.length === 0) return null;
  content.find("script, style, aside, .o-article-box, .o-article-link-box, .o-article-smart-box").remove();

  // Block elements become line breaks so labels and values don't run together.
  content.find("br, p, div, tr, li, h1, h2, h3, h4").each((_, el) => {
    $(el).append("\n");
  });

  let text = content
    .text()
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

  // ESPI pages carry the report, then ESAP metadata, an English copy and signatures; keep the report.
  const cut = text.search(/\n(Ramy prawne|METADANE ESAP|MESSAGE \(ENGLISH VERSION\)|INFORMACJE O PODMIOCIE)\n/);
  if (cut > 200) text = text.slice(0, cut);
  // Drop the table of contents that precedes the report itself.
  const start = text.indexOf("KOMISJA NADZORU FINANSOWEGO");
  if (start > 0) text = text.slice(start);

  return text.length > 0 ? text.slice(0, MAX_CHARS) : null;
}

export async function fetchFilingText(url: string): Promise<string | null> {
  if (!/^https:\/\/www\.bankier\.pl\//.test(url)) return null;
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`filing_fetch_${response.status}`);
  return extractFilingText(await response.text());
}
