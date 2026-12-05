import fs from "node:fs";
import path from "node:path";
import { Resend } from "resend";

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  unsubscribeUrl: string;
}

const OUTBOX_DIR = process.env.OUTBOX_DIR ?? path.join(__dirname, "..", "..", "data", "outbox");

let resend: Resend | null | undefined;

function client(): Resend | null {
  if (resend === undefined) resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
  return resend;
}

/** Sends through Resend, or without RESEND_API_KEY writes the email to data/outbox/ for inspection. */
export async function sendEmail(email: OutgoingEmail): Promise<void> {
  const headers = {
    "List-Unsubscribe": `<${email.unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
  const resendClient = client();
  if (!resendClient) {
    fs.mkdirSync(OUTBOX_DIR, { recursive: true });
    const slug = email.subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
    const file = path.join(OUTBOX_DIR, `${Date.now()}-${slug}.html`);
    fs.writeFileSync(file, `<!-- To: ${email.to}\n${JSON.stringify(headers)} -->\n${email.html}`);
    console.info(`[email:outbox] ${email.to}: ${email.subject} -> ${file}`);
    return;
  }
  const { error } = await resendClient.emails.send({
    from: process.env.EMAIL_FROM ?? "StockPilot <digest@example.com>",
    to: email.to,
    subject: email.subject,
    html: email.html,
    headers,
  });
  if (error) throw new Error(`resend_${error.name}: ${error.message}`);
}
