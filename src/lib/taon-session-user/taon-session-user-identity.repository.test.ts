import { vi } from 'vitest/cjs';

import { TaonSessionUserIdentityEntity } from './taon-session-user-identity.entity';
import { TaonSessionUserIdentityRepository } from './taon-session-user-identity.repository';
import { TaonSessionIdentityProvider } from './taon-session-user.models';

function createRepository(options?: {
  existingIdentity?: TaonSessionUserIdentityEntity | null;
  linkedUserId?: number;
}) {
  const repository = Object.create(
    TaonSessionUserIdentityRepository.prototype,
  ) as TaonSessionUserIdentityRepository;
  const identities = {
    findOne: vi.fn(async () => options?.existingIdentity ?? null),
    find: vi.fn(async () => [{ userId: 42 }]),
  };
  const users = {
    findOne: vi.fn(async ({ where }: { where: { id?: number } }) =>
      where.id ? { id: where.id, username: 'existing-user' } : null,
    ),
    save: vi.fn(async () => ({ id: 77, username: 'new-user' })),
  };
  const manager = {
    getRepository: (entity: unknown) =>
      entity === TaonSessionUserIdentityEntity ? identities : users,
  };
  Object.defineProperty(repository, 'connection', {
    value: {
      manager,
      transaction: async (_isolation: string, run: (manager: any) => unknown) =>
        run(manager),
    },
  });
  Object.defineProperty(repository, 'sessionProvider', {
    value: { linkSocialAccountEmail: true },
  });
  repository.generateUniqueUsername = vi.fn(async () => 'generated-user');
  repository.createSocialIdentity = vi.fn(
    async (userId, provider, providerUserId, email, isEmailVerified) =>
      ({
        userId,
        provider,
        providerUserId,
        email,
        isEmailVerified,
      }) as TaonSessionUserIdentityEntity,
  );
  if (options?.linkedUserId !== undefined) {
    repository.findUserIdByEmail = vi
      .fn()
      .mockResolvedValue(options.linkedUserId);
  }
  return { repository, identities, users, manager };
}

describe('TaonSessionUserIdentityRepository social resolution', () => {
  it('matches only verified existing emails for automatic linking', async () => {
    const { repository, identities } = createRepository();

    await expect(
      repository.findUserIdByEmail('owner@example.com'),
    ).resolves.toBe(42);
    expect(identities.find).toHaveBeenCalledWith({
      select: { userId: true },
      where: [
        {
          provider: TaonSessionIdentityProvider.PASSWORD,
          providerUserId: 'owner@example.com',
          isEmailVerified: true,
        },
        { email: 'owner@example.com', isEmailVerified: true },
      ],
    });
  });

  it('prioritizes an existing Apple subject over email matching', async () => {
    const existing = {
      id: 9,
      userId: 42,
      provider: TaonSessionIdentityProvider.APPLE,
      providerUserId: 'apple-subject',
    } as TaonSessionUserIdentityEntity;
    const { repository } = createRepository({ existingIdentity: existing });
    const findUserIdByEmail = vi.spyOn(repository, 'findUserIdByEmail');

    await expect(
      repository.resolveSocialIdentity(
        TaonSessionIdentityProvider.APPLE,
        'apple-subject',
        'changed@example.com',
        true,
      ),
    ).resolves.toBe(existing);
    expect(findUserIdByEmail).not.toHaveBeenCalled();
  });

  it.each([
    TaonSessionIdentityProvider.APPLE,
    TaonSessionIdentityProvider.GOOGLE,
  ])(
    'links a verified non-private email from %s to its existing account',
    async provider => {
      const { repository } = createRepository({ linkedUserId: 42 });

      const identity = await repository.resolveSocialIdentity(
        provider,
        `new-${provider}-subject`,
        'owner@example.com',
        true,
      );

      expect(identity.userId).toBe(42);
      expect(repository.findUserIdByEmail).toHaveBeenCalledWith(
        'owner@example.com',
        expect.anything(),
      );
    },
  );

  it.each([
    TaonSessionIdentityProvider.APPLE,
    TaonSessionIdentityProvider.GOOGLE,
  ])('never email-links private relay addresses for %s', async provider => {
    const { repository, users, identities } = createRepository();

    const identity = await repository.resolveSocialIdentity(
      provider,
      `subject-${provider}`,
      'AbC@PrivateRelay.AppleId.Com',
      true,
    );

    expect(identity.userId).toBe(77);
    expect(users.save).toHaveBeenCalledOnce();
    expect(identities.findOne).toHaveBeenCalledOnce();
  });
});
