import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, rmdirSync, writeSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { x402Client, x402HTTPClient } from "@x402/fetch";
import { createDevnetRpc, DEFAULT_RPC_URL, loadSignerFromEnvironment, validateChallenge, verifyPaymentOnChain } from "./canary.js";
import { INTENT, NODE } from "./field-day.js";
import { MAX_ASK_UNITS, signalResult, solanaTelegraph, type Telegraph } from "./field-day-solana.js";

const MINER = "5130"; // registration ID; the node retired YAML ID 64174 on 2 Dec 2026
const MAX_ATTEMPTS = 6;
const DAY_MS = 86_400_000;
const FORECAST = "forecast_not_yet_recorded";
const LOCAL_PLACE = /^[\p{L}\p{M}][\p{L}\p{M} ,.'’()-]{1,95}$/u;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

type Answer = Awaited<ReturnType<Telegraph["ask"]>>;
type Job = { id: string; location: string; forecastPlace: string; timezone: string; start: string; end: string; thresholdC: number };
type EligibleJob = Job & { date: string; placeDate: string; key: string; identity: string };
type Decision = "reschedule" | "proceed" | "review";
type Event =
  | { type: "reserve"; key: string; placeDate: string; at: string }
  | { type: "settled"; key: string; answer: Answer }
  | { type: "decision"; key: string; job: string; identity: string; date: string; decision: Decision; message: string; signal?: string; transaction?: string; dailyLowC?: number };

interface WatchClient {
  ask(job: EligibleJob, beforePay: () => void): Promise<Answer>;
  confirm(job: EligibleJob, answer: Answer): Promise<number>;
}

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s*,\s*/g, ",").replace(/\s+/g, " ").trim();
const utcDate = (value: number) => new Date(value).toISOString().slice(0, 10);
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function parseInstant(value: string): number {
  const date = new Date(value);
  if (!DATE_TIME.test(value) || Number.isNaN(date.getTime()) || date.toISOString().replace(".000Z", "Z") !== value) {
    throw new Error("Job start and end must be valid UTC timestamps like 2026-12-01T17:00:00Z.");
  }
  return date.getTime();
}

export function eligibleJobs(raw: unknown, now: number): EligibleJob[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_ATTEMPTS) throw new Error("Configure one to six jobs.");
  const ids = new Set<string>();
  const jobs: EligibleJob[] = [];
  for (const value of raw) {
    const j = record(value);
    const { id, location, forecastPlace, timezone, start, end, thresholdC } = j;
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(id) || ids.has(id) ||
        typeof location !== "string" || !LOCAL_PLACE.test(location) || !location.includes(",") ||
        typeof forecastPlace !== "string" || !LOCAL_PLACE.test(forecastPlace) ||
        typeof timezone !== "string" || typeof start !== "string" || typeof end !== "string" ||
        typeof thresholdC !== "number" || !Number.isFinite(thresholdC) || thresholdC < -20 || thresholdC > 10) {
      throw new Error("Each job needs a unique id, town and country, expected forecast place, IANA timezone, UTC interval and frost threshold from −20 to 10 °C.");
    }
    ids.add(id);
    const startMs = parseInstant(start);
    const endMs = parseInstant(end);
    const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    const date = localDate.format(startMs);
    if (endMs <= startMs || localDate.format(endMs - 1) !== date) throw new Error("A job must fit within one local calendar day.");
    const today = utcDate(now);
    if (date <= today || date <= localDate.format(now) || startMs > now + 2 * DAY_MS) continue;
    const placeDate = JSON.stringify([normalize(location), date]);
    jobs.push({ id, location, forecastPlace, timezone, start, end, thresholdC, date, placeDate,
      key: `${placeDate}:${today}`, identity: JSON.stringify([id, placeDate, start, end, thresholdC, normalize(forecastPlace)]) });
  }
  return jobs;
}

export function verifiedDailyLow(job: EligibleJob, answer: Answer, signal: unknown): number {
  const attestation = record(signal);
  const payload = record(attestation.payload);
  const raw = signalResult(attestation);
  const low = raw?.temp_min_c;
  if (answer.miner_id !== MINER || attestation.signal_hash !== answer.signal_hash ||
      record(attestation.verification).verified !== true || String(payload.subnet_id) !== MINER || payload.intent_id !== INTENT ||
      !raw || raw.verdict !== FORECAST || raw.date !== job.date || answer.result.date !== job.date ||
      typeof raw.location !== "string" || normalize(raw.location) !== normalize(job.forecastPlace) ||
      typeof low !== "number" || !Number.isFinite(low) || low < -90 || low > 60 || answer.result.temp_min_c !== low) {
    throw new Error("Telegraph signal did not confirm the expected miner, future forecast, place, date and daily low.");
  }
  return low;
}

function readJournal(path: string): Event[] {
  try {
    const content = readFileSync(path, "utf8");
    if (content && !content.endsWith("\n")) throw new Error("Incomplete journal row. Reconcile before buying again.");
    return content.trim().split("\n").filter(Boolean).map((line) => {
      const event = JSON.parse(line) as Event;
      if (!event || typeof event.key !== "string" || !["reserve", "settled", "decision"].includes(event.type)) {
        throw new Error("Invalid watch journal. Reconcile before buying again.");
      }
      return event;
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function runWatch(raw: unknown, stateDir: string, client: WatchClient, now = Date.now()): Promise<string[]> {
  const jobs = eligibleJobs(raw, now);
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const lock = join(stateDir, "lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    const path = join(stateDir, "journal.jsonl");
    const journal = readJournal(path);
    const alerts: string[] = [];
    const add = (event: Event) => {
      const fd = openSync(path, "a", 0o600);
      try {
        writeSync(fd, JSON.stringify(event) + "\n");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      journal.push(event);
    };

    for (const job of jobs) {
      const previous = journal.filter((row) => row.type === "decision").filter((row) => row.identity === job.identity).at(-1);
      if (previous && previous.key === job.key && previous.decision !== "review") continue;
      let answer = journal.filter((row) => row.type === "settled").filter((row) => row.key === job.key).at(-1)?.answer;
      let decision: Decision = "review";
      let message: string;
      let low: number | undefined;
      try {
        if (!answer) {
          const reservations = journal.filter((row) => row.type === "reserve");
          if (reservations.some((row) => row.placeDate === job.placeDate &&
              !journal.some((event) => event.type === "settled" && event.key === row.key))) {
            throw new Error("Prior payment attempt requires reconciliation. Further purchases for this forecast are paused.");
          }
          if (reservations.length >= MAX_ATTEMPTS) throw new Error("Pilot budget exhausted.");
          answer = await client.ask(job, () => add({ type: "reserve", key: job.key, placeDate: job.placeDate, at: new Date().toISOString() }));
          add({ type: "settled", key: job.key, answer });
        }
        low = await client.confirm(job, answer);
        decision = low <= job.thresholdC ? "reschedule" : "proceed";
        message = decision === "reschedule"
          ? `Review rescheduling. Forecast daily low ${low} °C meets the frost threshold of ${job.thresholdC} °C.`
          : `Forecast daily low ${low} °C is above the frost threshold of ${job.thresholdC} °C.`;
      } catch (error) {
        message = error instanceof Error ? error.message : "Forecast unavailable.";
      }
      add({ type: "decision", key: job.key, job: job.id, identity: job.identity, date: job.date, decision, message,
        signal: answer?.signal_hash, transaction: answer?.payment_tx, dailyLowC: low });
      if (decision !== previous?.decision && (decision !== "proceed" || previous)) {
        alerts.push(`${job.id} | ${job.location} | ${job.date} | ${message}${answer ? `\nTelegraph signal: ${NODE}/engine/v1/signal/${answer.signal_hash}\nSolana devnet payment: https://explorer.solana.com/tx/${answer.payment_tx}?cluster=devnet` : ""}`);
      }
    }
    return alerts;
  } finally {
    rmdirSync(lock);
  }
}

async function liveClient(wallet: string): Promise<WatchClient> {
  const signer = await loadSignerFromEnvironment();
  delete process.env.SOLANA_PRIVATE_KEY;
  if (signer.address !== wallet) throw new Error("Solana signer does not match the configured pilot wallet.");
  const path = `/engine/v1/ask/${MINER}`;
  const endpoint = NODE + path;
  const guardedFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, { ...init, redirect: "error" });
    if (String(input) === endpoint && response.status === 402) {
      const required = new x402HTTPClient(new x402Client()).getPaymentRequiredResponse(
        (name) => response.headers.get(name), await response.clone().json(),
      );
      const selected = validateChallenge(required, { requestUrl: endpoint, origin: NODE, path, minerId: MINER,
        endpointPath: "verify", route: "engine", method: "POST" }, MAX_ASK_UNITS);
      if (BigInt(selected.amount) !== MAX_ASK_UNITS) throw new Error("Pilot quote must equal 0.01 test USDC.");
    }
    return response;
  };
  const telegraph = solanaTelegraph(signer, guardedFetch);
  const rpc = createDevnetRpc(DEFAULT_RPC_URL);
  return {
    ask: async (job, beforePay) => {
      try { return await telegraph.ask({ operation: "frost", location: job.location, date: job.date }, MINER, beforePay); }
      catch { throw new Error("Telegraph purchase did not return a usable receipt. Check the local journal before retrying."); }
    },
    confirm: async (job, answer) => {
      const low = verifiedDailyLow(job, answer, await telegraph.signal(answer.signal_hash));
      const proof = await verifyPaymentOnChain(rpc, answer.payment_tx, signer.address, MAX_ASK_UNITS, AbortSignal.timeout(20_000));
      if (!proof.confirmed_transaction || proof.transaction_signature_matches !== true || proof.fee_payer_verified !== true ||
          proof.token_movement.status !== "verified") throw new Error("The forecast payment is pending on-chain verification.");
      return low;
    },
  };
}

async function main() {
  const [configPath, stateDir] = process.argv.slice(2);
  if (!configPath || !stateDir || process.argv.length !== 4) throw new Error("Usage: field-day-watch <config.json> <persistent state directory>");
  const config = record(JSON.parse(readFileSync(configPath, "utf8")));
  if (typeof config.wallet !== "string" || !config.wallet) throw new Error("Configure the pilot's public Solana wallet.");
  const now = Date.now();
  if (eligibleJobs(config.jobs, now).length === 0) return;
  const alerts = await runWatch(config.jobs, stateDir, await liveClient(config.wallet), now);
  if (alerts.length) console.log(alerts.join("\n\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Field-day Watch failed.");
    process.exitCode = 1;
  });
}
