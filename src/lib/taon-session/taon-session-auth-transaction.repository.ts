import { Taon, TaonBaseRepository, TaonRepository } from 'taon/src';
import { LessThan, MoreThan } from 'taon-typeorm/src';

import { TaonSessionIdentityProvider } from '../taon-session-user/taon-session-user.models';

import { TaonSessionAuthTransactionEntity } from './taon-session-auth-transaction.entity';
import {
  AppleAuthOperation,
  AppleAuthTransactionResponse,
  SocialAuthPlatform,
} from './taon-session.models';

const TRANSACTION_TTL_MS = 5 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_TRANSACTIONS_PER_CALLER = 20;

@TaonRepository({
  className: 'TaonSessionAuthTransactionRepository',
})
export class TaonSessionAuthTransactionRepository extends TaonBaseRepository<TaonSessionAuthTransactionEntity> {
  entityClassResolveFn: () => typeof TaonSessionAuthTransactionEntity = () =>
    TaonSessionAuthTransactionEntity;

  async createAppleTransaction(options: {
    platform: SocialAuthPlatform;
    operation: AppleAuthOperation;
    clientId: string;
    redirectUri?: string;
    contextName: string;
    userId?: number;
    sessionId?: number;
    callerIp?: string;
  }): Promise<AppleAuthTransactionResponse> {
    //#region @websqlFunc
    const now = new Date();
    await this.repo.delete({ expiresAt: LessThan(now) });

    const callerHash = options.callerIp
      ? await hashValue(options.callerIp)
      : undefined;
    if (callerHash) {
      const recentTransactions = await this.repo.count({
        where: {
          callerHash,
          createdAt: MoreThan(new Date(Date.now() - RATE_WINDOW_MS)),
        },
      });
      if (recentTransactions >= MAX_TRANSACTIONS_PER_CALLER) {
        Taon.error({
          status: 429,
          message: 'Too many authentication attempts. Try again later.',
        });
      }
    }

    const nonce = randomValue();
    const state = randomValue();
    const transaction = this.create({
      provider: TaonSessionIdentityProvider.APPLE,
      stateHash: await hashValue(state),
      nonceHash: await hashValue(nonce),
      platform: options.platform,
      operation: options.operation,
      clientId: options.clientId,
      redirectUri: options.redirectUri,
      contextName: options.contextName,
      userId: options.userId,
      sessionId: options.sessionId,
      callerHash,
      status: 'PENDING',
      emailVerified: false,
      privateEmail: false,
      expiresAt: new Date(Date.now() + TRANSACTION_TTL_MS),
    });
    await this.save(transaction);

    return {
      nonce,
      state,
      clientId: options.clientId,
      redirectUri: options.redirectUri,
    };
    //#endregion
  }

  async findPendingByState(
    state: string,
  ): Promise<TaonSessionAuthTransactionEntity | null> {
    //#region @websqlFunc
    if (!isTransactionSecret(state)) return null;
    return this.repo.findOne({
      where: {
        stateHash: await hashValue(state),
        status: 'PENDING',
        expiresAt: MoreThan(new Date()),
      },
    });
    //#endregion
  }

  async findPendingByNonce(
    nonce: string,
  ): Promise<TaonSessionAuthTransactionEntity | null> {
    //#region @websqlFunc
    if (!isTransactionSecret(nonce)) return null;
    return this.repo.findOne({
      where: {
        nonceHash: await hashValue(nonce),
        status: 'PENDING',
        expiresAt: MoreThan(new Date()),
      },
    });
    //#endregion
  }

  async claimPending(
    transaction: TaonSessionAuthTransactionEntity,
  ): Promise<boolean> {
    //#region @websqlFunc
    const result = await this.repo.update(
      {
        id: transaction.id,
        status: 'PENDING',
        expiresAt: MoreThan(new Date()),
      },
      {
        status: 'CLAIMED',
        claimedAt: new Date(),
      },
    );
    return result.affected === 1;
    //#endregion
  }

  async completeWithHandoff(
    transaction: TaonSessionAuthTransactionEntity,
    identity: {
      subject: string;
      email?: string;
      emailVerified: boolean;
      privateEmail: boolean;
    },
  ): Promise<string> {
    //#region @websqlFunc
    const handoffCode = randomValue();
    const result = await this.repo.update(
      {
        id: transaction.id,
        status: 'CLAIMED',
        expiresAt: MoreThan(new Date()),
      },
      {
        status: 'READY',
        handoffHash: await hashValue(handoffCode),
        subject: identity.subject,
        email: identity.email,
        emailVerified: identity.emailVerified,
        privateEmail: identity.privateEmail,
      },
    );
    if (result.affected !== 1) {
      throw new Error('Apple authentication transaction expired.');
    }
    return handoffCode;
    //#endregion
  }

  async consumeHandoff(
    handoffCode: string,
    expected: {
      operation: AppleAuthOperation;
      platform: SocialAuthPlatform;
      contextName: string;
      userId?: number;
      sessionId?: number;
    },
  ): Promise<TaonSessionAuthTransactionEntity | undefined> {
    //#region @websqlFunc
    if (!isTransactionSecret(handoffCode)) return undefined;
    const transaction = await this.repo.findOne({
      where: {
        handoffHash: await hashValue(handoffCode),
        status: 'READY',
        expiresAt: MoreThan(new Date()),
      },
    });
    if (!transaction || !matchesTransaction(transaction, expected)) {
      return undefined;
    }

    const result = await this.repo.update(
      {
        id: transaction.id,
        status: 'READY',
        expiresAt: MoreThan(new Date()),
      },
      { status: 'CONSUMED' },
    );
    return result.affected === 1 ? transaction : undefined;
    //#endregion
  }

  static async hashValue(value: string): Promise<string> {
    return hashValue(value);
  }
}

export function matchesTransaction(
  transaction: TaonSessionAuthTransactionEntity,
  expected: {
    operation: AppleAuthOperation;
    platform: SocialAuthPlatform;
    contextName: string;
    userId?: number;
    sessionId?: number;
  },
): boolean {
  return (
    transaction.provider === TaonSessionIdentityProvider.APPLE &&
    transaction.operation === expected.operation &&
    transaction.platform === expected.platform &&
    transaction.contextName === expected.contextName &&
    (expected.operation === 'login' ||
      (expected.userId != null &&
        expected.sessionId != null &&
        transaction.userId === expected.userId &&
        transaction.sessionId === expected.sessionId))
  );
}

function randomValue(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function isTransactionSecret(value: string): boolean {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

async function hashValue(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
