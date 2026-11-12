# ADR-0019: Invest: live Binance market data, parsed and batched in the core

**Status:** Accepted · 2026-11-11 · Implements F10 (FR-INV-01..04) · Amends ADR-0018 · Builds on ADR-0002, ADR-0005, ADR-0007, ADR-0008, ADR-0017

## Context

F10 is the 5th tab (product §7.1): a watchlist with live prices that flash green or red
(FR-INV-01), an asset detail with a live chart and 1H / 1D / 1W ranges (FR-INV-02), reconnecting
with backoff, a "Reconnecting…" indicator and stale prices marked (FR-INV-03), and at most ~4
updates a second per asset (FR-INV-04). Product §5 asks for **real** live crypto or gold prices
over a WebSocket.

ADR-0018 built the stream: JSON trade messages parsed by the core and batched into windows, with
a seeded fake feed. This ADR connects it to a real exchange.

Checked from the development network (Indonesia, 2026-11-11): Coinbase, Kraken and
`api.binance.com` don't answer. Binance's market-data-only hosts do:
`wss://data-stream.binance.vision` (WebSocket, combined streams) and
`https://data-api.binance.vision` (REST: tickers, klines). Neither needs a key.

## Decisions

### 1. Ten fixed markets from Binance, labelled exactly

- `PRICE_MARKETS` (contract `constants.ts`, mirrored in Kotlin): `code`, `name`, Binance
  `symbol`, and a `basePrice` for the simulated feed. The ten: BTC, ETH, BNB, SOL, Gold (PAXG),
  BCH, LTC, AAVE, LINK, AVAX, all trading at $5 or more on 2026-11-11, so cents stay meaningful
  (AVAX at $8.52: one cent is ~1.2 bps). The watchlist is fixed (FR-INV-01: 5–10 assets).
- **Prices are in USDT**, and the screens say so. **"Gold (PAXG)"** is a gold-backed token, not
  the spot gold price, and is labelled that way.
- **"Prices from Binance"**, in text, on the tab and the detail screen. No Binance logo, nothing
  that implies affiliation.

### 2. The trade stream, on purpose

The core subscribes to `<symbol>@trade` for the ten markets in one combined stream
(`/stream?streams=btcusdt@trade/…`). A production watchlist would more likely use
`@miniTicker` (about one update a second per symbol). The trade stream is chosen deliberately:
it delivers every trade, often many a second, which is the stream handling H2 is about (BM-05),
and FR-INV-04's throttle has something to throttle.

### 3. One format, two sources (ADR-0018 §1 and §2 amended)

- Option `source: 'LIVE' | 'SIMULATED'` (default `'SIMULATED'`, so tests never touch the
  network; the app passes `'LIVE'` unless the developer menu's **Simulated prices** switch is on).
- The parser reads **Binance's combined trade format**, and the simulated feed now generates
  exactly that format, so the app and BM-05 run the same parser:
  `{"stream":"btcusdt@trade","data":{"e":"trade","E":…,"s":"BTCUSDT","t":…,"p":"73736.01000000","q":"0.00800000","T":…,"m":false,"M":true}}`.
- Rules (replacing ADR-0018 §2's): the wrapper's `data` must be an object; `e` is `"trade"`; `s`
  is a subscribed market's Binance symbol; `p` matches `^(0|[1-9]\d{0,8})\.(\d{2})\d{0,6}$` and
  is **truncated to cents** by integer string handling (no floating point, no locale); `q`
  matches `^(0|[1-9]\d{0,9})\.\d{1,8}$`; `T` is a non-negative integer (epoch ms); **`t`, the
  trade id, must be greater than the last accepted `t` of the same symbol** (ids count per
  symbol; this drops duplicates after a reconnect). `PriceTick.seq` becomes `tradeId`.
- The simulated feed's six corruption kinds stay; a replay is now a message with a stale `t`.

### 4. Windows by receive time (ADR-0018 §3 amended)

Window *k* covers what the core **received** in `[k·I, (k+1)·I)` of its own time since
subscribing. The simulated source receives each message at its scheduled time, so the fixture
batches stay exactly reproducible; the live feed is cut the same way, just not reproducibly.
Exchange time `T` is validated but not used for windows: device and exchange clocks differ.

### 5. Connection state, reconnect, snapshot (FR-INV-03)

- `PriceBatch.connection: 'LIVE' | 'RECONNECTING'`. A batch with no ticks is sent **only** when
  the connection state changed, or as the final batch (ADR-0018's other rules stand).
- After a close or an error the core reconnects with backoff **1, 2, 4, 8, 16, then 30 s**
  (capped), each ±20% from a seeded jitter (deterministic in tests), reset once a message
  arrives. Binance closes long-lived connections periodically and pings; RN's WebSocket, OkHttp
  and `NSURLSessionWebSocketTask` answer pings themselves, and a periodic close is one more
  reconnect.
- **On every (re)connect the core fetches a ticker snapshot**
  (`/api/v3/ticker/price?symbols=[…]`) and delivers it in the next batch, so prices catch up at
  once instead of waiting for each market's next trade. Snapshot ticks have `tradeId: 0` and
  don't move a symbol's last accepted `t`.
- Developer menu (F11, ADR-0008): **OFFLINE** and **ALWAYS_FAIL** keep the socket down (and
  history requests fail) until the mode changes; **Drop price connection** (menu and
  `pocketly://dev/prices/drop`) closes it once, to show a reconnect. The simulated source honours
  both: it skips what's due while down, as a real socket would.
- The UI shows "Reconnecting…" and marks prices stale (greyed, "Last updated hh:mm:ss") whenever
  the connection isn't `LIVE`.

### 6. Transport in the core, where H2 says it belongs

- **jsCore:** React Native's global `WebSocket` (`onmessage`, parsing and batching all on the JS
  thread) and `fetch`. Both are injected, so Jest drives them with fakes.
- **kmpCore:** an expect/actual `PriceSocket` and `PriceHttp`; messages are parsed on
  `Dispatchers.Default`.
  - **Android: OkHttp, declared `compileOnly`.** React Native already ships OkHttp; the app uses
    the version RN resolves (4.9.2 with RN 0.87), so there is one copy and no version conflict
    after an RN upgrade. Checked with `./gradlew :app:dependencyInsight --dependency okhttp`.
  - **iOS:** `NSURLSessionWebSocketTask` and `NSURLSession`.
  - **JVM (tests):** OkHttp with MockWebServer.
- **Release accepts only `wss://` and `https://`** (NFR-SEC-04). The perf-only replay endpoint
  of BM-05 is its own decision, with BM-05.

### 7. Candles and 24-hour statistics (FR-INV-02)

- `getPriceHistory(code, range, source)` (`range`: `HOUR` | `DAY` | `WEEK`, shown as 1H / 1D /
  1W; words because they become native enum cases) returns **candles**, oldest first:
  open, high, low, close and turnover (`quoteVolume`), cents of USDT, from `/api/v3/klines`:
  **1H = 60 × 1m, 1D = 96 × 15m, 1W = 84 × 2h**. A row whose low and high don't hold its open and
  close is skipped, as is a bad or repeated time.
- `getPriceStats(codes, source)` returns each market's last 24 hours (open, high, low, last,
  volume in whole base units, turnover) from one `/api/v3/ticker/24hr?symbols=…` call, in the
  order asked. It feeds the watchlist's 24h change and the detail screen's 24h strip and grid.
- Simulated history is a seeded walk from `basePrice` (each candle opens at the previous close);
  simulated stats are that market's DAY history summed up, so a simulated chart and its stats
  agree.
- Errors map to the existing codes (`NETWORK_TIMEOUT`, `NETWORK_UNAVAILABLE`, `SERVER_ERROR`);
  the screens offer Retry. The chart's last candle moves with each batch, at most 4 times a second.

### 8. Lifecycle

- The subscription **starts when the Invest tab is first opened**, never at launch, so BM-01 and
  Home pay nothing for F10 (the lesson of ADR-0017's startup check). A Jest test launches to Home
  and asserts no `subscribePrices` call and no socket.
- It **stops when the app goes to the background** and starts again on foreground: a new
  connection and a snapshot. No battery drain, no idle disconnects to recover from.
- The tab and the detail screen share **one** subscription.

### 9. What the screens show, and what they don't (design review, 2026-11-11)

The design (Stitch, "Pockets Digital Wallet App") was followed for layout and look, with these
departures, so nothing on screen claims data or features the app doesn't have:

- **No stocks, ETFs or search.** The tab lists the ten markets (the design's stream rows:
  sparkline, price, 24h change, flash) and the BTC / ETH ticker chips; there is nothing to search.
- **No portfolio card.** The app holds no assets, so any total would be invented.
- **Trading is shown as "Coming soon", disabled:** Quick Trade, Buy, Sell and Price Alert. F10 is
  prices only.
- **No order book, no fundamentals.** Market cap, supply, all-time high and rank aren't in
  Binance's market data; the detail shows the 24-hour statistics (§7) instead. An order book
  would need a second stream type.
- **Candles and volume for 1H / 1D / 1W** (FR-INV-02), no 15m / 4H, no EMA / RSI.
- Prices say **USDT**, gold says **Gold (PAXG)**, and both screens say **Prices from Binance**.

## Consequences

- Reviewers who can't reach Binance use **Simulated prices** in the developer menu (README).
- The bridge grows by `getPriceHistory`, `getPriceStats`, `PriceCandle`, `PriceHistory`, `PriceStats`, two enums and option
  arguments: BM-08 is rerun (ADR-0002's estimate: ~13 KB per item).
- Prices are cents of USDT; sub-cent precision is dropped on purpose (all ten markets ≥ $5).
- BM-05 (H2) measures this stream on the Invest tab; how it stays reproducible and off the
  internet is decided with BM-05, not here.
