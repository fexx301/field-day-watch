# Field-day Watch

**Telegraph Hackathon Season II, Apps entry (commercial use case #21, Hermes).** A scheduled Hermes job gives a grower's agent a paid, verifiable weather check before frost-sensitive work. Each tick buys an exact-date forecast through Telegraph's Solana devnet x402 flow from OathCast's miner 5130, checks that the signal binds the place, date, verdict and daily low, and raises a rescheduling alert only when the forecast low crosses the grower's limit. The decision is code, not the agent's wording.

- Setup guide: [docs/field-day-watch.md](docs/field-day-watch.md) · pilot report: [artifacts/field-day-watch/PILOT-RESULT.md](artifacts/field-day-watch/PILOT-RESULT.md)
- Code: `payment-canary/src/field-day-watch.ts`
- Demo: <https://youtu.be/fj8DnrhZeKE>

This repository is a standalone copy of [fexx301/oathcast](https://github.com/fexx301/oathcast) (branch `s2-field-day-watch`), where OathCast's apps and miners are developed together; it carries the full history. Related apps, each with its own repository: [Field-day review](https://github.com/fexx301/field-day-review), [Field-day Settle](https://github.com/fexx301/field-day-settle), [Gold Rush](https://github.com/fexx301/oathcast).

---

## About this repository

This repository is a full copy of [fexx301/oathcast](https://github.com/fexx301/oathcast), so it also contains
OathCast's Miners and other apps. For this app you only need:

- `payment-canary/src/field-day-watch.ts` (the scheduled watch: buy, verify, decide, alert)
- `docs/field-day-watch.md` (setup guide with Hermes) and `artifacts/field-day-watch/` (pilot report and evidence)

Run the app's checks (Node 22.5 or later):

```bash
cd payment-canary
npm ci
npm run check   # type-check and the full test suite
```

OathCast's Miners (64173–64176), their evidence and the project history are described in the
[oathcast README](https://github.com/fexx301/oathcast#readme).
