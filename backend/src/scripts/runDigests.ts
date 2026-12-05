import "dotenv/config";
import { runDailyDigests, runWeeklyDigests } from "../email/digests";

// Usage: tsx src/scripts/runDigests.ts daily|weekly
async function main(): Promise<void> {
  const kind = process.argv[2];
  if (kind === "daily") console.log(await runDailyDigests());
  else if (kind === "weekly") console.log(await runWeeklyDigests());
  else throw new Error("usage: runDigests daily|weekly");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
