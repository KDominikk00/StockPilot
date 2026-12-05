export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface EmailFiling {
  ticker: string;
  title: string;
  url: string;
  publishedAt: string;
  tldr: string[] | null;
}

export interface EmailEvent {
  ticker: string;
  date: string;
  text: string;
}

const ACCENT = "#C8102E";

function layout(title: string, inner: string, unsubscribeUrl: string): string {
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f2f2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1c1c1e">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<p style="margin:0 0 4px;font-size:13px;color:${ACCENT};font-weight:600">StockPilot</p>
<h1 style="margin:0 0 20px;font-size:22px">${escapeHtml(title)}</h1>
${inner}
<p style="margin:28px 0 0;font-size:12px;color:#8e8e93;line-height:1.5">Dane mają charakter informacyjny i nie stanowią rekomendacji inwestycyjnej. Podsumowania oznaczone jako AI są generowane automatycznie; wiążąca jest treść oryginalnego komunikatu.<br>
<a href="${escapeHtml(unsubscribeUrl)}" style="color:#8e8e93">Wypisz się z e-maili</a></p>
</div></body></html>`;
}

function card(inner: string): string {
  return `<div style="background:#fff;border-radius:12px;padding:16px;margin:0 0 16px">${inner}</div>`;
}

function filingHtml(f: EmailFiling): string {
  const tldr = f.tldr?.length
    ? `<ul style="margin:6px 0 0;padding-left:18px;font-size:14px;line-height:1.45">${f.tldr
        .map((t) => `<li>${escapeHtml(t)}</li>`)
        .join("")}</ul><p style="margin:4px 0 0;font-size:11px;color:#8e8e93">Podsumowanie AI</p>`
    : "";
  return `<div style="padding:10px 0;border-bottom:1px solid #e5e5ea">
<div style="font-size:12px;color:#8e8e93">${escapeHtml(f.ticker)} · ${escapeHtml(f.publishedAt)}</div>
<a href="${escapeHtml(f.url)}" style="font-size:15px;color:#1c1c1e;text-decoration:none;font-weight:600">${escapeHtml(f.title)}</a>${tldr}</div>`;
}

function eventsHtml(events: EmailEvent[]): string {
  if (events.length === 0) return "";
  const rows = events
    .map(
      (e) =>
        `<div style="padding:8px 0;border-bottom:1px solid #e5e5ea;font-size:14px"><b>${escapeHtml(e.ticker)}</b> · ${escapeHtml(e.date)}<br><span style="color:#636366">${escapeHtml(e.text)}</span></div>`
    )
    .join("");
  return card(`<h2 style="margin:0 0 4px;font-size:16px">Nadchodzące terminy</h2>${rows}`);
}

export function dailyEmail(input: {
  dateLabel: string;
  filings: EmailFiling[];
  events: EmailEvent[];
  unsubscribeUrl: string;
}): { subject: string; html: string } {
  const subject =
    input.filings.length > 0
      ? `${input.filings.length} ${plural(input.filings.length, "nowy komunikat", "nowe komunikaty", "nowych komunikatów")} · ${input.dateLabel}`
      : `Nadchodzące terminy · ${input.dateLabel}`;
  const filings =
    input.filings.length > 0
      ? card(`<h2 style="margin:0 0 4px;font-size:16px">Nowe komunikaty</h2>${input.filings.map(filingHtml).join("")}`)
      : "";
  return { subject, html: layout(`Dziś, ${input.dateLabel}`, filings + eventsHtml(input.events), input.unsubscribeUrl) };
}

export function weeklyEmail(input: {
  weekLabel: string;
  recap: string;
  filings: EmailFiling[];
  events: EmailEvent[];
  unsubscribeUrl: string;
}): { subject: string; html: string } {
  const recap = card(
    `<h2 style="margin:0 0 8px;font-size:16px">Podsumowanie tygodnia</h2><p style="margin:0;font-size:15px;line-height:1.5">${escapeHtml(input.recap)}</p><p style="margin:6px 0 0;font-size:11px;color:#8e8e93">Podsumowanie AI</p>`
  );
  const filings =
    input.filings.length > 0
      ? card(`<h2 style="margin:0 0 4px;font-size:16px">Komunikaty</h2>${input.filings.map(filingHtml).join("")}`)
      : "";
  return {
    subject: `Twój tydzień na GPW · ${input.weekLabel}`,
    html: layout(`Twój tydzień · ${input.weekLabel}`, recap + filings + eventsHtml(input.events), input.unsubscribeUrl),
  };
}

/** Polish plural: 1 / 2–4 (except 12–14) / everything else. */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const last = n % 10;
  const lastTwo = n % 100;
  return last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? few : many;
}
