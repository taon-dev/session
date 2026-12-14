import { vi } from 'vitest/cjs';

import { TaonSessionUserIdentityEntity } from './taon-session-user-identity.entity';
import { TaonSessionUserIdentityRepository } from './taon-session-user-identity.repository';
import { TaonSessionUserEntity } from './taon-session-user.entity';
import { TaonSessionIdentityProvider } from './taon-session-user.models';

describe('Apple account association', () => {
  it('finds returning users by Apple subject', async () => {
    const identity = {
      userId: 3,
      provider: TaonSessionIdentityProvider.APPLE,
      providerUserId: 'apple-sub',
    };
    const identities = { findOne: vi.fn(async () => identity) };
    const users = {
      findOne: vi.fn(async () => ({ id: 3, username: 'existing' })),
      save: vi.fn(),
    };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === TaonSessionUserIdentityEntity ? identities : users,
    };
    const repository = Object.create(
      TaonSessionUserIdentityRepository.prototype,
    );
    Object.defineProperty(repository, 'connection', {
      value: {
        transaction: async (
          _level: string,
          fn: (value: typeof manager) => Promise<unknown>,
        ) => fn(manager),
      },
    });
    expect(
      await repository.resolveSocialIdentity(
        TaonSessionIdentityProvider.APPLE,
        'apple-sub',
        'relay@privaterelay.appleid.com',
        true,
      ),
    ).toBe(identity);
    expect(users.save).not.toHaveBeenCalled();
  });

  it('creates a separate account even when verified email linking is enabled', async () => {
    const identities = { findOne: vi.fn(async () => null) };
    const users = {
      save: vi.fn(async () => ({ id: 8, username: 'new-user' })),
      findOne: vi.fn(async () => null),
    };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === TaonSessionUserIdentityEntity ? identities : users,
    };
    const repository = Object.create(
      TaonSessionUserIdentityRepository.prototype,
    );
    const findUserIdByEmail = vi.fn(async () => 3);
    const createSocialIdentity = vi.fn(async userId => ({ userId }));
    Object.defineProperties(repository, {
      connection: {
        value: {
          transaction: async (
            _level: string,
            fn: (value: typeof manager) => Promise<unknown>,
          ) => fn(manager),
        },
      },
      sessionProvider: { value: { linkSocialAccountEmail: true } },
      findUserIdByEmail: { value: findUserIdByEmail },
      createSocialIdentity: { value: createSocialIdentity },
      generateUniqueUsername: { value: async () => 'new-user' },
    });

    await repository.resolveSocialIdentity(
      TaonSessionIdentityProvider.APPLE,
      'apple-sub',
      'same@example.com',
      true,
    );
    expect(findUserIdByEmail).not.toHaveBeenCalled();
    expect(createSocialIdentity).toHaveBeenCalledWith(
      8,
      TaonSessionIdentityProvider.APPLE,
      'apple-sub',
      'same@example.com',
      true,
      manager,
    );
  });

  it('does not auto-link another provider to an Apple account', async () => {
    const identities = {
      findOne: vi.fn(async ({ where }) =>
        where.provider === TaonSessionIdentityProvider.APPLE
          ? { userId: 3 }
          : null,
      ),
    };
    const users = {
      save: vi.fn(async () => ({ id: 8, username: 'new-user' })),
      findOne: vi.fn(async () => null),
    };
    const manager = {
      getRepository: (entity: unknown) => {
        if (entity === TaonSessionUserIdentityEntity) return identities;
        if (entity === TaonSessionUserEntity) return users;
        throw new Error('Unexpected entity');
      },
    };
    const repository = Object.create(
      TaonSessionUserIdentityRepository.prototype,
    );
    const createSocialIdentity = vi.fn(async userId => ({ userId }));
    Object.defineProperties(repository, {
      connection: {
        value: {
          transaction: async (
            _level: string,
            fn: (value: typeof manager) => Promise<unknown>,
          ) => fn(manager),
        },
      },
      sessionProvider: { value: { linkSocialAccountEmail: true } },
      findUserIdByEmail: { value: vi.fn(async () => 3) },
      createSocialIdentity: { value: createSocialIdentity },
      generateUniqueUsername: { value: async () => 'new-user' },
    });

    await repository.resolveSocialIdentity(
      TaonSessionIdentityProvider.GOOGLE,
      'google-sub',
      'same@example.com',
      true,
    );
    expect(users.findOne).not.toHaveBeenCalled();
    expect(createSocialIdentity).toHaveBeenCalledWith(
      8,
      TaonSessionIdentityProvider.GOOGLE,
      'google-sub',
      'same@example.com',
      true,
      manager,
    );
  });

  it('keeps verified-email linking for Google accounts without an Apple identity', async () => {
    const identities = { findOne: vi.fn(async () => null) };
    const users = {
      save: vi.fn(),
      findOne: vi.fn(async () => ({ id: 3, username: 'existing' })),
    };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === TaonSessionUserIdentityEntity ? identities : users,
    };
    const repository = Object.create(
      TaonSessionUserIdentityRepository.prototype,
    );
    const createSocialIdentity = vi.fn(async userId => ({ userId }));
    Object.defineProperties(repository, {
      connection: {
        value: {
          transaction: async (
            _level: string,
            fn: (value: typeof manager) => Promise<unknown>,
          ) => fn(manager),
        },
      },
      sessionProvider: { value: { linkSocialAccountEmail: true } },
      findUserIdByEmail: { value: vi.fn(async () => 3) },
      createSocialIdentity: { value: createSocialIdentity },
    });
    await repository.resolveSocialIdentity(
      TaonSessionIdentityProvider.GOOGLE,
      'google-sub',
      'same@example.com',
      true,
    );
    expect(createSocialIdentity).toHaveBeenCalledWith(
      3,
      TaonSessionIdentityProvider.GOOGLE,
      'google-sub',
      'same@example.com',
      true,
      manager,
    );
  });
});
