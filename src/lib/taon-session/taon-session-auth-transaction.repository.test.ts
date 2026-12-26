import initSqlJs from 'sql.js';

import { TaonSessionIdentityProvider } from '../taon-session-user/taon-session-user.models';

import { TaonSessionAuthTransactionEntity } from './taon-session-auth-transaction.entity';
import {
  matchesTransaction,
  TaonSessionAuthTransactionRepository,
} from './taon-session-auth-transaction.repository';

describe('TaonSessionAuthTransactionRepository', () => {
  it('atomically permits exactly one concurrent nonce claim', async () => {
    const SQL = await initSqlJs();
    const database = new SQL.Database();
    database.run(
      'CREATE TABLE auth_transaction (id INTEGER PRIMARY KEY, status TEXT, expires_at INTEGER)',
    );
    database.run(
      'INSERT INTO auth_transaction (id, status, expires_at) VALUES (1, ?, ?)',
      ['PENDING', Date.now() + 60_000],
    );

    const fakeRepository = {
      update: async (
        criteria: {
          id: number;
          status: string;
          expiresAt: { value: Date };
        },
        changes: { status: string },
      ) => {
        database.run(
          'UPDATE auth_transaction SET status = ? WHERE id = ? AND status = ? AND expires_at > ?',
          [changes.status, criteria.id, criteria.status, Date.now()],
        );
        return { affected: database.getRowsModified() };
      },
    };
    const transaction = { id: 1 } as TaonSessionAuthTransactionEntity;
    const claim = TaonSessionAuthTransactionRepository.prototype.claimPending;

    try {
      const results = await Promise.all(
        Array.from({ length: 32 }, () =>
          claim.call(
            {
              repo: fakeRepository,
            } as unknown as TaonSessionAuthTransactionRepository,
            transaction,
          ),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(
        database.exec('SELECT status FROM auth_transaction')[0].values,
      ).toEqual([['CLAIMED']]);
    } finally {
      database.close();
    }
  });

  it('separates transactions by operation, platform and authenticated session', () => {
    const transaction = {
      provider: TaonSessionIdentityProvider.APPLE,
      operation: 'connect',
      platform: 'android',
      contextName: 'app',
      clientId: 'com.example.app',
      userId: 12,
      sessionId: 34,
    } as TaonSessionAuthTransactionEntity;

    expect(
      matchesTransaction(transaction, {
        operation: 'connect',
        platform: 'android',
        contextName: 'app',
        userId: 12,
        sessionId: 34,
      }),
    ).toBe(true);
    expect(
      matchesTransaction(transaction, {
        operation: 'login',
        platform: 'android',
        contextName: 'app',
        userId: 12,
        sessionId: 34,
      }),
    ).toBe(false);
    expect(
      matchesTransaction(transaction, {
        operation: 'connect',
        platform: 'android',
        contextName: 'app',
        userId: 12,
        sessionId: 99,
      }),
    ).toBe(false);
  });
});
