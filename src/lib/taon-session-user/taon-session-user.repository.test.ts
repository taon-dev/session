import { vi } from 'vitest/cjs';

import { TaonAuditEventsEntity } from '../taon-audit-events/taon-audit-events.entity';
import { TaonGroupEntity } from '../taon-group/taon-group.entity';
import { TaonNotificationRecipientEntity } from '../taon-notification/taon-notification-recipient.entity';
import { TaonPermissionEntity } from '../taon-permission/taon-permission.entity';
import { TaonRoleEntity } from '../taon-role/taon-role.entity';
import { TaonSessionAuthTransactionEntity } from '../taon-session/taon-session-auth-transaction.entity';
import { TaonSessionEntity } from '../taon-session/taon-session.entity';
import { TaonSessionKvRepository } from '../taon-session/taon-session.kv.repository';

import { TaonSessionUserGroupEntity } from './taon-session-user-group.entity';
import { TaonSessionUserIdentityEntity } from './taon-session-user-identity.entity';
import { TaonSessionUserRoleEntity } from './taon-session-user-role.entity';
import { TaonSessionUserEntity } from './taon-session-user.entity';
import { TaonSessionUserRepository } from './taon-session-user.repository';

type MockRepository = {
  findOne?: ReturnType<typeof vi.fn>;
  find?: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};

function createDeletionRepository(
  onDeleteAccount: (...args: unknown[]) => Promise<void> = vi.fn(
    async () => void 0,
  ),
): {
  repository: TaonSessionUserRepository;
  events: string[];
  repositories: Map<unknown, MockRepository>;
  deleteUserRefreshTokens: ReturnType<typeof vi.fn>;
} {
  const events: string[] = [];
  const user = { id: 42, identities: [{ id: 1 }, { id: 2 }] };
  const repositories = new Map<unknown, MockRepository>();
  const repository = (
    entity: unknown,
    methods: Partial<MockRepository> = {},
  ): MockRepository => {
    const value = {
      delete: vi.fn(async () => {
        events.push(`delete:${String(entity)}`);
        return { affected: 1 };
      }),
      ...methods,
    };
    repositories.set(entity, value);
    return value;
  };

  repository(TaonSessionUserEntity, {
    findOne: vi.fn(async () => user),
  });
  repository(TaonSessionEntity, {
    find: vi.fn(async () => [{ id: 10 }, { id: 11 }]),
  });
  repository(TaonSessionAuthTransactionEntity);
  repository(TaonAuditEventsEntity);
  repository(TaonNotificationRecipientEntity);
  repository(TaonSessionUserGroupEntity);
  repository(TaonSessionUserRoleEntity);
  repository(TaonSessionUserIdentityEntity);

  const manager = {
    getRepository: (entity: unknown) => {
      const found = repositories.get(entity);
      if (!found) {
        throw new Error(`Unexpected repository request: ${String(entity)}`);
      }
      return found;
    },
  };

  const repo = Object.create(
    TaonSessionUserRepository.prototype,
  ) as TaonSessionUserRepository;
  const deleteUserRefreshTokens = vi.fn(async () => {
    events.push('clear-kv');
  });
  Object.defineProperties(repo, {
    connection: {
      value: {
        transaction: async (
          _isolation: string,
          run: (transactionManager: unknown) => Promise<void>,
        ) => {
          try {
            await run(manager);
          } catch (error) {
            events.push('rollback');
            throw error;
          }
        },
      },
    },
    sessionProvider: {
      value: {
        onDeleteAccount: async (
          accountUser: unknown,
          transactionManager: unknown,
        ) => {
          events.push('hook');
          await onDeleteAccount(accountUser, transactionManager);
        },
      },
    },
    sessionKvRepository: {
      value: { deleteUserRefreshTokens },
    },
  });

  return { repository: repo, events, repositories, deleteUserRefreshTokens };
}

describe('TaonSessionUserRepository account deletion', () => {
  it('clears KV tokens and deletes all account-owned rows transactionally', async () => {
    const { repository, events, repositories, deleteUserRefreshTokens } =
      createDeletionRepository();

    await repository.deleteAccount(42);

    expect(deleteUserRefreshTokens).toHaveBeenCalledWith(42);
    expect(events[0]).toBe('clear-kv');
    expect(events[1]).toBe('hook');
    expect(
      repositories.get(TaonSessionUserIdentityEntity)?.delete,
    ).toHaveBeenCalledWith({
      userId: 42,
    });
    expect(
      repositories.get(TaonSessionUserGroupEntity)?.delete,
    ).toHaveBeenCalledWith({
      userId: 42,
    });
    expect(
      repositories.get(TaonSessionUserRoleEntity)?.delete,
    ).toHaveBeenCalledWith({
      userId: 42,
    });
    expect(repositories.get(TaonSessionEntity)?.delete).toHaveBeenCalledWith({
      userId: 42,
    });
    expect(
      repositories.get(TaonSessionUserEntity)?.delete,
    ).toHaveBeenCalledWith({
      id: 42,
    });
    expect(
      repositories.get(TaonSessionAuthTransactionEntity)?.delete,
    ).toHaveBeenCalledWith({
      sessionId: 10,
    });
    expect(
      repositories.get(TaonSessionAuthTransactionEntity)?.delete,
    ).toHaveBeenCalledWith({
      sessionId: 11,
    });
    expect(repositories.has(TaonGroupEntity)).toBe(false);
    expect(repositories.has(TaonRoleEntity)).toBe(false);
    expect(repositories.has(TaonPermissionEntity)).toBe(false);
  });

  it('does not delete local rows if application cleanup fails', async () => {
    const failure = new Error('application cleanup failed');
    const onDeleteAccount = vi.fn(async () => {
      throw failure;
    });
    const { repository, events, repositories } =
      createDeletionRepository(onDeleteAccount);

    await expect(repository.deleteAccount(42)).rejects.toBe(failure);

    expect(events).toEqual(['clear-kv', 'hook', 'rollback']);
    for (const value of repositories.values()) {
      expect(value.delete).not.toHaveBeenCalled();
    }
  });
});

describe('TaonSessionKvRepository account token cleanup', () => {
  it('deletes only refresh token entries owned by the requested user', async () => {
    const repository = Object.create(
      TaonSessionKvRepository.prototype,
    ) as TaonSessionKvRepository;
    const deleteKey = vi.fn(async () => void 0);
    Object.defineProperties(repository, {
      getAllData: {
        value: vi.fn(async () => ({
          currentUserToken: { userId: 42, expiresAt: 100 },
          oldUserToken: { userId: 42, expiresAt: 50 },
          otherUserToken: { userId: 7, expiresAt: 100 },
        })),
      },
      delete: { value: deleteKey },
    });

    await repository.deleteUserRefreshTokens(42);

    expect(deleteKey.mock.calls).toEqual([
      ['currentUserToken'],
      ['oldUserToken'],
    ]);
  });
});
