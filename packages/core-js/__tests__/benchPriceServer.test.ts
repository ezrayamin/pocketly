import { createBench } from '@pocketly/core-js-bench';
import type { PriceSocket, PriceTransport } from '../src/sync/priceSources';
import { testCore } from '../testing/testCore';

/**
 * BM-05 replay (ADR-0020 §4): after BenchCore.usePriceServer, jsCore's LIVE feed connects to the
 * replay server and takes its snapshot there; before it, Binance. The contract suite checks the
 * URL rules; this checks where the core actually goes.
 */
function recordingTransport() {
  const urls: string[] = [];
  const transport: PriceTransport = {
    connect: (url): PriceSocket => {
      urls.push(url);
      const socket: PriceSocket = { onopen: null, onmessage: null, onerror: null, onclose: null, close: () => {} };
      Promise.resolve().then(() => socket.onopen?.());
      return socket;
    },
    get: (url) => {
      urls.push(url);
      return Promise.resolve('[]');
    },
  };
  return { urls, transport };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

it('LIVE goes to Binance by default', async () => {
  const { urls, transport } = recordingTransport();
  const core = testCore({ priceTransport: transport });
  const sub = core.subscribePrices(['BTC', 'ETH'], () => {}, { source: 'LIVE' });
  await flush();
  sub.unsubscribe();
  expect(urls).toEqual([
    'wss://data-stream.binance.vision/stream?streams=btcusdt@trade/ethusdt@trade',
    `https://data-api.binance.vision/api/v3/ticker/price?symbols=${encodeURIComponent('["BTCUSDT","ETHUSDT"]')}`,
  ]);
});

it('after usePriceServer, LIVE and its snapshot go to the replay server', async () => {
  const { urls, transport } = recordingTransport();
  const core = testCore({ priceTransport: transport });
  createBench(core).usePriceServer('ws://localhost:8765/stream', 'http://localhost:8765');
  const sub = core.subscribePrices(['BTC', 'ETH'], () => {}, { source: 'LIVE' });
  await flush();
  sub.unsubscribe();
  expect(urls).toEqual([
    'ws://localhost:8765/stream?streams=btcusdt@trade/ethusdt@trade',
    `http://localhost:8765/api/v3/ticker/price?symbols=${encodeURIComponent('["BTCUSDT","ETHUSDT"]')}`,
  ]);
});
