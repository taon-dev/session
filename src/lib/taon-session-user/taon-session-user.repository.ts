//#region imports
import { Translation } from '@taon-dev/i18n/src';
import {
  getStatusCode,
  HttpStatusEnum,
  Taon,
  TaonBaseRepository,
  TaonRepository,
} from 'taon/src';
import { QueryFailedError } from 'taon-typeorm/src';

import { TaonAuditEventsEntity } from '../taon-audit-events/taon-audit-events.entity';
import { TaonNotificationRecipientEntity } from '../taon-notification/taon-notification-recipient.entity';
import { TaonSessionAuthTransactionEntity } from '../taon-session/taon-session-auth-transaction.entity';
import { TaonSessionEntity } from '../taon-session/taon-session.entity';
import { TaonSessionKvRepository } from '../taon-session/taon-session.kv.repository';
import { TaonSessionProvider } from '../taon-session/taon-session.provider';
import { TaonSessionUserGroupEntity } from './taon-session-user-group.entity';
import { TaonSessionUserIdentityEntity } from './taon-session-user-identity.entity';
import { TaonSessionUserRoleEntity } from './taon-session-user-role.entity';
import { TaonSessionUserEntity } from './taon-session-user.entity';
//#endregion

const t = Translation.for(Taon.__FILE_RELATIVE_PATH, Taon.LANG_IMPORT_MAP);

@TaonRepository({
  className: 'TaonSessionUserRepository',
})
export class TaonSessionUserRepository extends TaonBaseRepository<TaonSessionUserEntity> {
  entityClassResolveFn: () => typeof TaonSessionUserEntity = () =>
    TaonSessionUserEntity;

  protected readonly sessionProvider = this.inject(TaonSessionProvider);

  protected readonly sessionKvRepository = this.inject(TaonSessionKvRepository);

  async createUser(): Promise<TaonSessionUserEntity> {
    //#region @websqlFunc

    const user = new TaonSessionUserEntity();

    return await this.save(user);

    //#endregion
  }

  normalizeUsername(username: string): string {
    //#region @websqlFunc
    if (
      typeof username !== 'string' ||
      !username.trim() ||
      username.trim().length > 255
    ) {
      Taon.error({
        context: 'normalizeUsername',
        status: getStatusCode(HttpStatusEnum.BAD_REQUEST),
        message: t.gettext(
          'Username must contain between 1 and 255 characters.',
        ),
      });
    }
    return username.trim();
    //#endregion
  }

  async isUsernameAvailable(
    username: string,
    userId: number,
  ): Promise<boolean> {
    //#region @websqlFunc
    const existing = await this.findOne({
      select: { id: true },
      where: { username: this.normalizeUsername(username) },
    });
    return !existing || existing.id === userId;
    //#endregion
  }

  async changeUsername(userId: number, username: string): Promise<void> {
    //#region @websqlFunc
    const normalizedUsername = this.normalizeUsername(username);
    if (!(await this.isUsernameAvailable(normalizedUsername, userId))) {
      Taon.error({
        context: 'changeUsername',
        status: getStatusCode(HttpStatusEnum.CONFLICT),
        message: t.gettext('This username is already taken.'),
      });
    }
    try {
      const result = await this.repo.update(userId, {
        username: normalizedUsername,
      });
      if (!result.affected) {
        Taon.error({
          context: 'changeUsername',
          status: getStatusCode(HttpStatusEnum.NOT_FOUND),
          message: t.gettext('User not found.'),
        });
      }
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        !(await this.isUsernameAvailable(normalizedUsername, userId))
      ) {
        Taon.error({
          context: 'changeUsername',
          status: getStatusCode(HttpStatusEnum.CONFLICT),
          message: t.gettext('This username is already taken.'),
        });
      }
      throw error;
    }
    //#endregion
  }

  async getUserById(
    userId: number | string,
  ): Promise<TaonSessionUserEntity | null> {
    //#region @websqlFunc

    const user = await this.findOne({
      where: {
        id: userId as any,
      },
      relations: {
        identities: true,
      },
    });

    for (const identity of user?.identities || []) {
      delete identity.passwordHash;
    }

    return user;
    //#endregion
  }

  async deleteAccount(userId: number): Promise<void> {
    //#region @websqlFunc
    await this.sessionKvRepository.deleteUserRefreshTokens(userId);

    await this.connection.transaction('SERIALIZABLE', async manager => {
      const users = manager.getRepository<TaonSessionUserEntity>(
        TaonSessionUserEntity,
      );
      const user = await users.findOne({
        where: { id: userId },
        relations: { identities: true },
      });
      if (!user) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.NOT_FOUND),
          message: t.gettext('User not found.'),
        });
        return;
      }

      const sessions =
        manager.getRepository<TaonSessionEntity>(TaonSessionEntity);
      const userSessions = await sessions.find({
        select: { id: true },
        where: { userId },
      });

      await this.sessionProvider.onDeleteAccount(user, manager);

      const authTransactions =
        manager.getRepository<TaonSessionAuthTransactionEntity>(
          TaonSessionAuthTransactionEntity,
        );
      await authTransactions.delete({ userId });

      const auditEvents = manager.getRepository<TaonAuditEventsEntity>(
        TaonAuditEventsEntity,
      );
      await auditEvents.delete({ actorUserId: userId });
      await auditEvents.delete({
        targetType: 'TaonSessionUserEntity',
        targetId: String(userId),
      });

      for (const session of userSessions) {
        await authTransactions.delete({ sessionId: session.id });
        await auditEvents.delete({ sessionId: session.id });
      }

      await manager
        .getRepository<TaonNotificationRecipientEntity>(
          TaonNotificationRecipientEntity,
        )
        .delete({ userId });
      await manager
        .getRepository<TaonSessionUserGroupEntity>(TaonSessionUserGroupEntity)
        .delete({ userId });
      await manager
        .getRepository<TaonSessionUserRoleEntity>(TaonSessionUserRoleEntity)
        .delete({ userId });
      await manager
        .getRepository<TaonSessionUserIdentityEntity>(
          TaonSessionUserIdentityEntity,
        )
        .delete({ userId });
      await sessions.delete({ userId });
      await users.delete({ id: userId });
    });
    //#endregion
  }
}
