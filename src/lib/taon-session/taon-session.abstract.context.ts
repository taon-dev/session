//#region imports
import { TaonEmailsAbstractContext } from '@taon-dev/emails/src';
import { createContext, TaonBaseContext } from 'taon/src';

import { TaonAuditEventsContext, TaonNotificationContext } from '../index';
import { TaonAuthContextContext } from '../taon-auth-context/taon-auth-context.abstract.context';
import { TaonGroupContext } from '../taon-group/taon-group.abstract.context';
import { TaonPermissionContext } from '../taon-permission/taon-permission.abstract.context';
import { TaonRoleContext } from '../taon-role/taon-role.abstract.context';
import { TaonProfileAbstractContext } from '../taon-session/taon-profile/taon-profile.abstract.context';
import { TaonSessionRepository } from '../taon-session/taon-session.repository';
import { TaonSessionUserContext } from '../taon-session-user/taon-session-user.abstract.context';

import { TaonSessionAuthTransactionEntity } from './taon-session-auth-transaction.entity';
import { TaonSessionAuthTransactionRepository } from './taon-session-auth-transaction.repository';
import { TaonSessionBackofficeController } from './taon-session-backoffice/taon-session-backoffice.controller';
import { TaonSessionController } from './taon-session.controller';
import { TaonSessionEntity } from './taon-session.entity';
import { TaonSessionKvRepository } from './taon-session.kv.repository';
import { TaonSessionMiddleware } from './taon-session.middleware';
import { TaonSessionProvider } from './taon-session.provider';
//#endregion

export const TaonSessionAbstractContext = createContext(() => ({
  contextName: 'TaonSessionAbstractContext',
  abstract: true,
  contexts: {
    TaonBaseContext,
    TaonEmailsAbstractContext,
    TaonSessionUserContext,
    TaonAuthContextContext,
    TaonGroupContext,
    TaonPermissionContext,
    TaonRoleContext,
    TaonNotificationContext,
    TaonAuditEventsContext,
    TaonProfileAbstractContext,
  },
  entities: {
    TaonSessionEntity: TaonSessionEntity,
    TaonSessionAuthTransactionEntity: TaonSessionAuthTransactionEntity,
  },
  controllers: { TaonSessionController, TaonSessionBackofficeController },
  repositories: {
    TaonSessionKvRepository,
    TaonSessionRepository,
    TaonSessionAuthTransactionRepository,
  },
  providers: {
    TaonSessionProvider,
    /**
     * TODO somehow inject(TaonSessionApiService)
     * when creating manuall instace of TaonSessionStateService.
     * This state service could usefull on backend
     */
    // TaonSessionStateService,
  },
  logs: true,
  disabledRealtime: true,
  middlewares: { TaonSessionMiddleware },
  subscribers: {},
}));
