# Field-day Watch in Hermes

Field-day Watch helps a grower screen an upcoming frost-sensitive job. A Hermes scheduled task buys an exact-date forecast from OathCast miner 5130 (registration ID; it was 64174 before the node retired YAML IDs on 2 Dec 2026) through Telegraph's Solana devnet x402 flow. If the verified daily low meets or falls below the grower's limit, the task writes a local rescheduling alert with the Telegraph signal and Solana transaction.

The reading is a forecast for the whole local calendar day. It can fall outside the work hours. The watch gives planning advice and leaves the grower in charge of the schedule. Field-day Settle separately handles recorded-weather settlement after a job.

## Setup

From the OathCast checkout, install the existing payment client dependencies with `npm --prefix payment-canary ci`. Configure a dedicated Solana devnet signer in an owner-readable env file using `SOLANA_PRIVATE_KEY`. The config pins the corresponding public wallet. Keep the signer file outside the repository and use a persistent, private state directory shared by all of this pilot's ticks.

Set up a local JSON config, using future dates for your run. A job must fit within one local calendar day and start within two days of the check. Use a town and country, and the expected place name as resolved by 64174.

```json
{
  "wallet": "YOUR_PUBLIC_SOLANA_DEVNET_WALLET",
  "jobs": [{
    "id": "frost-sensitive-field-work",
    "location": "Calgary, Canada",
    "forecastPlace": "Calgary, Canada",
    "timezone": "America/Edmonton",
    "start": "2026-12-01T17:00:00Z",
    "end": "2026-12-01T19:00:00Z",
    "thresholdC": 0
  }]
}
```

In the intended Hermes profile, place an executable `field-day-watch.sh` under its `scripts/` directory. Use absolute paths for Node, config, checkout and the devnet signer file. This launcher keeps the secret in the owner-readable file.

```bash
#!/bin/bash
set -euo pipefail
umask 077
worktree=/absolute/path/to/oathcast/payment-canary
exec /absolute/path/to/node --env-file=/absolute/path/to/devnet.env \
  "$worktree/node_modules/tsx/dist/cli.mjs" "$worktree/src/field-day-watch.ts" \
  /absolute/path/to/jobs.json /absolute/path/to/persistent/watch-state
```

For a bounded pilot, run the scheduler in the chosen profile and deliver locally. The existing Hermes gateway can drive ticks, or `hermes cron tick` runs due jobs in the foreground.

```sh
hermes cron create 'every 24h' --repeat 2 --name 'Field-day Watch' \
  --script field-day-watch.sh --no-agent --deliver local
hermes cron list
```

For a short replay of the scheduler path, use `every 1m` and call `hermes cron tick` after each run is due. This cadence demonstrates repeat execution. The watch buys at most one forecast for the same place and date per UTC issue day.

## Evidence and failure behavior

- Forecasts cost 0.01 test USDC each. A private append-only journal reserves each attempt before sending the payment. The pilot stops at six total attempts (0.06 test USDC maximum). Use the same state directory across jobs and ticks.
- The watch checks the pinned payment offer, verifies the Solana transaction and token movement, and reads the public Telegraph signal. The signal must bind 5130, the expected place and date, the forecast verdict and the daily low.
- A verified low above the threshold records `proceed`. A low at or below the threshold emits a local rescheduling recommendation. An unavailable or unverified answer emits `review`. A repeated decision is quiet.
- A recorded payment response may be checked again without paying, for example while waiting for chain confirmation. An ambiguous paid attempt blocks repayment for that place and date. Preserve the journal during reconciliation.
- The pilot spends testnet funds from the configured operator wallet and relies on OathCast's v21 daily forecast. Maintainer and funding are related to the Miner. Local alerts provide evidence of a scheduled risk decision.
