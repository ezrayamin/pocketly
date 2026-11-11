# ADR-0018: Price stream: JSON trades parsed by the core, batched by feed time

**Status:** Accepted · 2026-11-11 · **Amended by ADR-0019** (wire format, trade ids, windows by receive time, connection state) · Implements FR-INV-04 (throttled updates) · Builds on ADR-0002, ADR-0005

## Context

H2 says moving logic into Kotlin keeps the JS thread free, so the app stays responsive. BM-05
tests it with a live price stream. Until now `subscribePrices` handed the UI ready-made ticks
(`PriceTick[]` for every symbol, every `intervalMs`): nothing for a core to do, so nothing for
H2 to measure, and one bridge crossing per tick in kmpCore.

A real feed (F10, a P2 stretch goal) is a WebSocket of JSON text messages, one per trade, much
faster than a person can read (FR-INV-04: the UI updates at most ~4×/s per asset). The work
between the socket and the screen, parsing, validating and throttling, is business logic, so it
belongs in the core (ADR-0005). F10 itself, a real socket, charts and reconnect handling stay
out of scope; F10 will reuse this.

## Decisions

### 1. The feed is the core's fake backend, sending JSON text

> **Amended (ADR-0019 §1, §3):** the feed now sends Binance's combined trade format for the ten
> `PRICE_MARKETS`, and `seq` became the per-symbol trade id `t`. The design below is the original.

- Each core has a seeded **feed generator** (the "exchange"): for the subscribed symbols it
  produces trade messages as JSON **text**, as a socket would deliver them:
  `{"e":"trade","s":"BTC","p":"64123.45","q":"0.0123","T":5,"seq":2}`. Same seed, symbols and
  options → the same strings in both cores (`fixtures/stream.json`).
- **Symbols:** `PRICE_SYMBOLS`, 20 known assets with base prices (contract `constants.ts`);
  `subscribePrices` takes 1..20 distinct ones, else INVALID_ARGUMENT.
- **Rate is per symbol:** `ticksPerSymbolPerSecond`, 1..200, default 10. Messages interleave
  round-robin over the symbols in subscription order; message *i* (0-based) has
  `T = floor(i · 1000 / (symbols × rate))` ms after the start and `seq = i + 1`.
- **Price walk:** per message, that symbol's price moves by `bps ∈ [−50, 50]`
  (`next = max(1, p + trunc(p · bps / 10⁴))`), integer arithmetic only.
- **Malformed messages,** deterministically ~1 in 200 (`rng.nextInt(200) == 0`), each one of: truncated JSON,
  `p` with a decimal comma, an unknown symbol, `e` not `"trade"`, `p` as a JSON number, a replay
  of the previous message (a stale `seq`). The exchange's price still moves: only the message is
  mangled.
- **Finite or endless:** `durationMs` (100..60,000) sends the messages with `T < durationMs`
  and then ends; without it the feed never ends. The generator is the same either way.

### 2. Money in the wire format never goes through floating point or a locale

> **Amended (ADR-0019 §3):** `p` carries up to 8 decimals and is truncated to cents; the
> integer-only, locale-free rule stands.

- **Building `p`** (the generator): from integer minor units only,
  `${minor / 100}.${pad2(minor % 100)}` with integer division. No `String.format`, `toFixed`,
  `Double` or locale: on an Indonesian phone `String.format("%.2f")` writes `64123,45`, and the
  cores would disagree (NFR-MONEY-01). `q` is built the same way, with 4 decimals.
- **Parsing `p`** (the core): strict and integer-only. `p` must be a JSON string matching
  `^(0|[1-9]\d{0,8})\.\d{2}$`; integer and fraction parts combine as integers; it must be > 0.
  Nine integer digits (under $1 billion) keep `(p − prev) · 10⁴` exact in a JS number. `q` must
  match `^(0|[1-9]\d{0,9})\.\d{1,8}$` and is never converted to a number. This parser is the
  feed's own, separate from `parseMoney`, which reads what a user types.
- **A message is rejected** if it isn't valid JSON, `e` isn't `"trade"`, `s` isn't a subscribed
  symbol, `p` or `q` fails the rules above, `T` isn't a non-negative integer, or `seq` isn't
  greater than the last accepted `seq` (gaps are fine: a mangled message's number is lost).
- **`changeBps`** = `trunc((p − prev) · 10⁴ / prev)` against that symbol's previous *accepted*
  price; 0 for its first.

### 3. Batches are cut by feed time, so both cores send identical batches

> **Amended (ADR-0019 §4, §5):** windows are cut by receive time (the simulated feed receives
> at its schedule, so this is unchanged for it), and a batch may also carry a connection change.

- **Window *k*** covers the messages with `T` in `[k·I, (k+1)·I)`, `I = batchIntervalMs`
  (50..5,000, default 250: 4 crossings a second however fast the feed is, FR-INV-04). Its batch
  holds the latest accepted tick of each symbol in that window, in subscription order.
- **Delivery:** every 10 ms the core takes every message due by its elapsed time `t` (since
  subscribing), parses them, then **closes every window whose end ≤ t, in order, one batch per
  window**. A core that falls behind closes several windows in one step: the same batches,
  later. So the contents never depend on timing (the contract tests need no fake clock), and
  lateness shows only in when batches arrive (BM-05's cadence metric).
- **A window with no accepted tick sends no batch** (all its messages rejected, or none). Counts
  are never lost: `messagesParsed` and `messagesRejected` are **cumulative through the end of
  the batch's window**, so the next batch includes them.
- **Final flush:** with `durationMs`, once the last message is parsed the core closes the last
  message's window at once, without waiting for its end, and marks that batch `final: true`. It
  is always sent, the only batch that may have empty `ticks` (every message in that window
  rejected). Nothing follows it; `unsubscribe` is still allowed.
- `PriceBatch = { window, ticks, messagesParsed, messagesRejected, final }`.

### 4. Where each core does the work

- **jsCore:** a 10 ms `setInterval` on the JS thread, where `WebSocket.onmessage` would run;
  `JSON.parse`, validation and batching there too. `onBatch` is a plain call.
- **kmpCore:** a coroutine on `Dispatchers.Default`, where Ktor would deliver;
  kotlinx.serialization parses. `onBatch` crosses into JS once per batch (Nitro callback with a
  `PriceBatch` struct, the shared `Subscription` HybridObject of ADR-0002).

## Consequences

- **The simulation favours jsCore.** A real `WebSocket` costs a native → JS event per message;
  the 10 ms timer hands JS a group of strings at once. BM-05 therefore understates jsCore's
  real load: a kmpCore win is robust to that, a tie is an upper bound for jsCore.
- **Work moves, it isn't removed.** kmpCore's JS thread does little, but its parsing threads
  work, and `JSON.parse` is native C++ in Hermes; total CPU may be similar or higher in kmpCore.
  BM-05 reports both.
- **jsCore is the fixture reference.** `stream.json` is generated from jsCore, so it was reviewed
  by hand once (messages and one window's batch against §1–§3) before the Kotlin side was built.
- **The bridge changes** (one `Subscription` instead of two, a `PriceBatch` struct, new
  arguments): BM-08 is rerun (ADR-0002).
- F10 reuses the parser and batcher behind a real socket; the generator stays the fake backend.
