# Field-day Watch Hermes pilot

On 30 November 2026 Pacific/Alberta future-day scenarios were configured for a grower before the watch ran. The jobs are illustrative. The Hermes schedule, forecasts and testnet payments are live evidence.

Two no-agent ticks ran at 18:01:46 and 18:03:02 UTC in an isolated profile. Both jobs used a 0 °C threshold for the forecast daily low on 1 December. The alert is planning advice for the calendar day.

| Case | Forecast low | Decision | Evidence |
|---|---:|---|---|
| calgary-frost | -5.6 °C | reschedule | [Telegraph signal](https://devnode.telegraphprotocol.com/engine/v1/signal/0xcff52747ade1af5b55a6ced3fde615ec2ca1074204407f66f886731d5fc5cc4a) · [Solana devnet payment](https://explorer.solana.com/tx/b8FfQUBbPp4EqBFcDrmmPJy8pdtJzNBm6QQjQepqCRFMR6DPYgNfp2X54feppCQiWq1VK2Tc7VT6EwT3CGjPSs6?cluster=devnet) |
| honolulu-control | 20.7 °C | proceed | [Telegraph signal](https://devnode.telegraphprotocol.com/engine/v1/signal/0x4ad505bc430f47a732586039cef52cf2ab87ff9e9dc0e11733ccef1164c8b449) · [Solana devnet payment](https://explorer.solana.com/tx/3mhj1XuXR5FzTKX9EVSZBVibpHtVpPa7zaa7NqL46TCsfCu27u6wNT1Bf4Mcz6hm3TRBSGY22Wx8Pj4yko2CsFJM?cluster=devnet) |

The first tick emitted the Calgary alert and recorded Honolulu as proceed. The second tick was silent and the journal hash was unchanged. The two-run schedule finished with no remaining scheduled jobs in its profile.

Actual spend was 0.02 test USDC from the OathCast canary wallet. The watch verified the answering miner, forecast verdict, place, date and daily low against Telegraph, and verified both debits on Solana devnet. Implementation commit `b34b014`. See the [Hermes setup guide](../../docs/field-day-watch.md). The TypeScript build and all 127 tests passed. These runs are OathCast-funded and do not establish outside adoption.
