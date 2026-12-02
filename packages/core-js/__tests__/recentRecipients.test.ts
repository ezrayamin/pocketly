import type { Transaction } from '@pocketly/core-contract';
import { CacheStore } from '../src/data/cacheStore';
import { nodeSqliteDriver } from '../testing/nodeSqliteDriver';

/** FR-TRF-01: one recent entry per person, as of their latest transfer (shared's RecentRecipientsTest.kt). */
function sent(id: string, userId: string, name: string, phone: string, at: number): Transaction {
  return {
    id,
    idempotencyKey: `key-${id}`,
    type: 'TRANSFER_OUT',
    category: 'TRANSFER',
    amount: 1_000,
    counterparty: { kind: 'USER', id: userId, name, phone },
    status: 'SUCCESS',
    createdAt: at,
    updatedAt: at,
  };
}

describe('cache: recent recipients', () => {
  it('lists a person once even if their phone changed between transfers', async () => {
    const cache = new CacheStore(nodeSqliteDriver());
    await cache.init();
    await cache.upsertMany([
      // An older transfer to Andi, from before the directory's numbers changed.
      sent('tx-1', 'u-01', 'Andi Pratama', '+15550000001', 1_000),
      sent('tx-2', 'u-02', 'Budi Santoso', '+6281298765432', 2_000),
      sent('tx-3', 'u-01', 'Andi Pratama', '+6281234567781', 3_000),
    ]);
    expect(await cache.recentRecipients(10)).toEqual([
      { userId: 'u-01', name: 'Andi Pratama', phone: '+6281234567781' },
      { userId: 'u-02', name: 'Budi Santoso', phone: '+6281298765432' },
    ]);
  });
});
