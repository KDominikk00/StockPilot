// Imported first by every test file: point the app at a throwaway database before db/client loads.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stockpilot-test-"));
process.env.DATABASE_PATH = path.join(dir, "test.sqlite");
process.env.OUTBOX_DIR = path.join(dir, "outbox");
process.env.DEV_AUTH = "1";
process.env.STOREKIT_ENV = "xcode";
process.env.APPLE_BUNDLE_ID = "com.dominikkowalski.stockpilot";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.RESEND_API_KEY;
delete process.env.PRO_USER_IDS;
