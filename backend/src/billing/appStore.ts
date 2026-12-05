import {
  Environment,
  SignedDataVerifier,
  type JWSTransactionDecodedPayload,
} from "@apple/app-store-server-library";
import { db } from "../db/client";

const BUNDLE_ID = () => process.env.APPLE_BUNDLE_ID ?? "com.dominikkowalski.stockpilot";
const ROOT_CERT_URLS = [
  "https://www.apple.com/certificateauthority/AppleRootCA-G3.cer",
  "https://www.apple.com/appleca/AppleIncRootCertificate.cer",
];

/**
 * STOREKIT_ENV=xcode accepts transactions from the local StoreKit configuration in Xcode, which are
 * not signed by Apple. Only for development: in that mode anyone could forge a purchase.
 */
function configuredEnvironments(): Environment[] {
  if (process.env.STOREKIT_ENV === "xcode") return [Environment.XCODE];
  return [Environment.PRODUCTION, Environment.SANDBOX];
}

let rootCerts: Promise<Buffer[]> | null = null;

function appleRootCertificates(): Promise<Buffer[]> {
  rootCerts ??= Promise.all(
    ROOT_CERT_URLS.map(async (url) => {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`root_cert_${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    })
  ).catch((error) => {
    rootCerts = null; // retry on the next request
    throw error;
  });
  return rootCerts;
}

async function verifiers(): Promise<SignedDataVerifier[]> {
  const environments = configuredEnvironments();
  const needsCerts = environments.some((e) => e === Environment.PRODUCTION || e === Environment.SANDBOX);
  const certs = needsCerts ? await appleRootCertificates() : [];
  const appAppleId = process.env.APPLE_APP_ID ? Number(process.env.APPLE_APP_ID) : undefined;
  return environments
    .filter((e) => e !== Environment.PRODUCTION || appAppleId !== undefined) // production requires the app id
    .map((e) => new SignedDataVerifier(certs, true, e, BUNDLE_ID(), appAppleId));
}

async function verifyWithAny<T>(decode: (v: SignedDataVerifier) => Promise<T>): Promise<T> {
  let lastError: unknown = new Error("no_verifier");
  for (const verifier of await verifiers()) {
    try {
      return await decode(verifier);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export function verifyTransaction(signedTransaction: string): Promise<JWSTransactionDecodedPayload> {
  return verifyWithAny((v) => v.verifyAndDecodeTransaction(signedTransaction));
}

/** Returns the transaction carried by a Server Notification V2, if any. */
export async function verifyNotification(signedPayload: string): Promise<JWSTransactionDecodedPayload | null> {
  const notification = await verifyWithAny((v) => v.verifyAndDecodeNotification(signedPayload));
  const signedTransaction = notification.data?.signedTransactionInfo;
  return signedTransaction ? verifyTransaction(signedTransaction) : null;
}

export function statusOf(transaction: JWSTransactionDecodedPayload, now = Date.now()): "active" | "expired" | "revoked" {
  if (transaction.revocationDate) return "revoked";
  if (transaction.expiresDate !== undefined && transaction.expiresDate <= now) return "expired";
  return "active";
}

/** Stores the latest state of a subscription chain (keyed by originalTransactionId) for a user. */
export function upsertEntitlement(userId: number, transaction: JWSTransactionDecodedPayload): string {
  if (!transaction.originalTransactionId || !transaction.productId) throw new Error("incomplete_transaction");
  const status = statusOf(transaction);
  db.prepare(
    `INSERT INTO entitlements (user_id, original_transaction_id, product_id, expires_at, status, environment)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(original_transaction_id) DO UPDATE SET
       user_id = excluded.user_id, product_id = excluded.product_id, expires_at = excluded.expires_at,
       status = excluded.status, environment = excluded.environment,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  ).run(
    userId,
    transaction.originalTransactionId,
    transaction.productId,
    transaction.expiresDate ? new Date(transaction.expiresDate).toISOString() : null,
    status,
    String(transaction.environment ?? "unknown")
  );
  return status;
}
