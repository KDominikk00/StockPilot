import "dotenv/config";
import cron from "node-cron";
import { buildApp } from "./app";
import { runDailyDigests, runWeeklyDigests } from "./email/digests";
import { pollEspiFeed } from "./sources/espiPoller";

const app = buildApp();

async function runJob(name: string, job: () => Promise<unknown>): Promise<void> {
  try {
    app.log.info({ result: await job() }, `${name} completed`);
  } catch (error) {
    app.log.error({ error }, `${name} failed`);
  }
}

const runEspiPoll = () => runJob("espi poll", pollEspiFeed);

const PORT = Number(process.env.PORT) || 3000;

app
  .listen({ port: PORT, host: "0.0.0.0" })
  .then(() => {
    void runEspiPoll();
    cron.schedule("*/3 * * * *", runEspiPoll);
    // After the session closes (17:05 closing auction), Mon–Fri.
    cron.schedule("15 18 * * 1-5", () => void runJob("daily digests", runDailyDigests), { timezone: "Europe/Warsaw" });
    cron.schedule("0 9 * * 6", () => void runJob("weekly digests", runWeeklyDigests), { timezone: "Europe/Warsaw" });
  })
  .catch((error) => {
    app.log.error(error);
    process.exit(1);
  });
