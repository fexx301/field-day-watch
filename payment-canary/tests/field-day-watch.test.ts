import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { eligibleJobs, runWatch, verifiedDailyLow } from "../src/field-day-watch.js";

const now = Date.parse("2026-11-30T17:00:00Z");
const job = { id: "calgary", location: "Calgary, Canada", forecastPlace: "Calgary, Canada", timezone: "America/Edmonton",
  start: "2026-12-01T17:00:00Z", end: "2026-12-01T19:00:00Z", thresholdC: 0 };
const signal_hash = `0x${"1".repeat(64)}`;
const answer = { miner_id: "64174", signal_hash, payment_tx: "test-signature", result: { date: "2026-12-01", temp_min_c: -4.2 } };
const raw = { verdict: "forecast_not_yet_recorded", location: "Calgary, Canada", date: "2026-12-01", temp_min_c: -4.2 };
const signal = { signal_hash, verification: { verified: true }, payload: { subnet_id: 64174,
  intent_id: "WEATHER_FORECAST_VERIFY_GENERAL", response: raw } };
const state = () => mkdtempSync(join(tmpdir(), "field-day-watch-test-"));
function client() {
  return {
    ask: vi.fn(async (_job, beforePay: () => void) => { beforePay(); return answer; }),
    confirm: vi.fn(async () => -4.2),
  };
}

describe("Field-day Watch", () => {
  it("uses the local job date and rejects multi-day jobs", () => {
    expect(eligibleJobs([job], now)[0].date).toBe("2026-12-01");
    expect(() => eligibleJobs([{ ...job, end: "2026-12-02T08:00:00Z" }], now)).toThrow(/one local calendar day/);
    expect(eligibleJobs([job], Date.parse("2026-12-01T00:01:00Z"))).toEqual([]);
  });

  it("validates the future verdict, miner, attestation, exact date and place", () => {
    const watch = eligibleJobs([job], now)[0];
    expect(verifiedDailyLow(watch, answer, signal)).toBe(-4.2);
    expect(() => verifiedDailyLow(watch, answer, { ...signal, verification: { verified: false } })).toThrow();
    expect(() => verifiedDailyLow(watch, answer, { ...signal, payload: { ...signal.payload, response: { ...raw, location: "Calgary, United States" } } })).toThrow();
    expect(() => verifiedDailyLow(watch, answer, { ...signal, payload: { ...signal.payload, response: { ...raw, verdict: "no_forecast_supplied" } } })).toThrow();
  });

  it("warns on a threshold crossing and reuses the same paid evidence without alerting twice", async () => {
    const path = state();
    const c = client();
    const control = { ...job, id: "control", thresholdC: -10 };
    expect(await runWatch([job, control], path, c, now)).toEqual([expect.stringContaining("Review rescheduling")]);
    expect(await runWatch([job, control], path, c, now)).toEqual([]);
    expect(c.ask).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(path, "journal.jsonl"), "utf8")).toContain('"decision":"proceed"');
  });

  it("never repays when the paid POST may have been sent", async () => {
    const path = state();
    const c = client();
    c.ask.mockImplementationOnce(async (_job, reserve) => { reserve(); throw new Error("Post timed out"); });
    expect(await runWatch([job], path, c, now)).toEqual([expect.stringContaining("Post timed out")]);
    expect(await runWatch([job], path, c, now)).toEqual([]);
    expect(c.ask).toHaveBeenCalledTimes(1);
  });

  it("retries verification alone after a paid answer if the signal or chain was unavailable", async () => {
    const path = state();
    const c = client();
    c.confirm.mockRejectedValueOnce(new Error("No signal yet"));
    await runWatch([job], path, c, now);
    expect(await runWatch([job], path, c, now)).toEqual([expect.stringContaining("Review rescheduling")]);
    expect(c.ask).toHaveBeenCalledTimes(1);
    expect(c.confirm).toHaveBeenCalledTimes(2);
  });

  it("counts the reserved attempts against a shared six-call limit", async () => {
    const path = state();
    const c = client();
    await runWatch(["Calgary", "Edmonton", "Banff", "Canmore", "Airdrie", "Cochrane"].map((name, i) => ({ ...job,
      id: `job-${i}`, location: `${name}, Canada`, forecastPlace: `${name}, Canada` })), path, c, now);
    expect(await runWatch([{ ...job, location: "Vancouver, Canada" }], path, c, now)).toEqual([expect.stringContaining("budget exhausted")]);
    expect(c.ask).toHaveBeenCalledTimes(6);
  });
});
