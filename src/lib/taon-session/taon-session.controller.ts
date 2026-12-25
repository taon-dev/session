//#region imports
import { Translation } from '@taon-dev/i18n/src';
import {
  Taon,
  ClassHelpers,
  TaonController,
  TaonBaseCrudController,
  Query,
  GET,
  TaonBaseController,
  Body,
  POST,
  HttpStatusEnum,
  getStatusCode,
  getStatusText,
  Models,
} from 'taon/src';
import { HttpStatusCodeMap } from 'taon/src';
import { FindOneOptions, FindOptionsWhere } from 'taon-typeorm/src';
import { _, UtilsJwt } from 'tnp-core/src';

import { TaonAuthContextEntity } from '../taon-auth-context/taon-auth-context.entity';
import { TaonAuthContextRepository } from '../taon-auth-context/taon-auth-context.repository';
import {
  TaonSessionIdentityProvider,
  TaonSessionUserEntity,
} from '../taon-session-user';
import { TaonSessionUserGroupRepository } from '../taon-session-user/taon-session-user-group.repository';
import { TaonSessionUserIdentityEntity } from '../taon-session-user/taon-session-user-identity.entity';
import { TaonSessionUserIdentityRepository } from '../taon-session-user/taon-session-user-identity.repository';
import { TaonSessionUserRepository } from '../taon-session-user/taon-session-user.repository';

import { TaonSessionEntity } from './taon-session.entity';
import { TaonSessionKvRepository } from './taon-session.kv.repository';
import { TaonSessionMiddleware } from './taon-session.middleware';
import { TaonLoginData, TaonLoginErrors } from './taon-session.models';
import { TaonSessionProvider } from './taon-session.provider';
import { TaonSessionRepository } from './taon-session.repository';
import { TaonSessionUtils } from './taon-session.utils';

//#endregion

const t = Translation.for(Taon.__FILE_RELATIVE_PATH, Taon.LANG_IMPORT_MAP);

@TaonController<TaonSessionController>({
  className: 'TaonSessionController',
  allowedMethods: [
    //#region allowed method
    'createUser',
    'userExists',
    'getCurrentUserId',
    'login',
    'logout',
    'refresh',
    'context',
    'emptyContext',
    'connectIdentity',
    'disconnectIdentity',
    'usernameAvailable',
    'changeUsername',
    //#endregion
  ],
})
export class TaonSessionController extends TaonBaseController {
  //#region fields & getters
  t = t;

  protected readonly taonSessionKvRepository = this.inject(
    TaonSessionKvRepository,
  );

  protected readonly taonSessionUserIdentityRepository = this.inject(
    TaonSessionUserIdentityRepository,
  );

  protected readonly taonSessionProvider = this.inject(TaonSessionProvider);

  protected readonly taonSessionUserRepository = this.inject(
    TaonSessionUserRepository,
  );

  protected readonly taonAuthContextRepository = this.inject(
    TaonAuthContextRepository,
  );

  protected readonly taonSessionRepository = this.inject(TaonSessionRepository);

  protected readonly taonSessionUserGroupRepository = this.inject(
    TaonSessionUserGroupRepository,
  );
  //#endregion

  //#region createUser
  @POST()
  createUser(
    @Body('email') email: string,
    @Body('password') password: string,
  ): Taon.Response<TaonSessionUserEntity | null> {
    //#region @websqlFunc
    return async (req, res, { t }) => {
      if (this.taonSessionProvider.login.diableLoginByEmail) {
        Taon.error({
          message: t.gettext('Login by email is disabled.'),
          status: getStatusCode(HttpStatusEnum.UNAUTHORIZED),
        });
        return null;
      }
      return this.taonSessionUserIdentityRepository.registerPasswordUser(
        email,
        password,
      );
    };
    //#endregion
  }
  //#endregion

  //#region userExists
  @POST()
  userExists(@Body('email') email: string): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res, { t }) => {
      if (this.taonSessionProvider.login.diableLoginByEmail) {
        Taon.error({
          message: t.gettext('Login by email is disabled.'),
          status: getStatusCode(HttpStatusEnum.UNAUTHORIZED),
        });
        return true;
      }
      const identity =
        await this.taonSessionUserIdentityRepository.findPasswordIdentity(
          email,
        );

      return (
        !!identity ||
        (this.taonSessionProvider.linkSocialAccountEmail === true &&
          (await this.taonSessionUserIdentityRepository.findUserIdByEmail(
            email,
          )) !== undefined)
      );
    };
    //#endregion
  }
  //#endregion

  //#region get google identity
  private async getGoogleIdentity(
    data: TaonLoginData,
    t: { gettext: (message: string) => string },
  ): Promise<{
    identity?: TaonSessionUserIdentityEntity | null | undefined;
    error: boolean;
    googleData?: Awaited<
      ReturnType<typeof TaonSessionUtils.verifyGoogleAuthorizationCode>
    >;
  }> {
    //#region @backendFunc
    const { googleCode } = data;

    let googleData: Awaited<
      ReturnType<typeof TaonSessionUtils.verifyGoogleAuthorizationCode>
    >;

    try {
      const { googleClientId, googleSecret } =
        this.taonSessionProvider.socialLogin.google;

      googleData = await TaonSessionUtils.verifyGoogleAuthorizationCode(
        googleClientId,
        googleSecret,
        googleCode,
        data.googlePlatform ?? 'web',
      );
    } catch (error) {
      const failure =
        error instanceof TaonSessionUtils.GoogleAuthError ? error : undefined;

      console.warn('[TaonSession] Google sign-in failed', {
        context: 'getGoogleIdentity',
        stage: failure?.stage ?? 'unknown',
        reason: failure?.reason ?? 'unexpected_error',
        httpStatus: failure?.httpStatus,
      });

      Taon.error({
        status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
        context: 'getGoogleIdentity',
        details: 'Google authorization code verification failed.',
        message: getStatusText(HttpStatusEnum.INVALID_CREDENTIALS),
      });

      return { error: true };
    }

    if (
      !googleData?.sub ||
      !googleData?.email ||
      googleData?.emailVerified !== true
    ) {
      Taon.error({
        status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
        context: 'getGoogleIdentity',
        details:
          'Google sign-in requires a subject ID and a verified email address.',
        message: t.gettext('Invalid Google authentication.'),
      });
      return { error: true };
    }

    let identity =
      await this.taonSessionUserIdentityRepository.findSocialIdentity(
        TaonSessionIdentityProvider.GOOGLE,
        googleData.sub,
      );

    return { identity, error: false, googleData };
    //#endregion
  }
  //#endregion

  //#region connect identity
  @POST({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  connectIdentity(@Body() data: TaonLoginData): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res, { t }) => {
      const userId = Number(req.userId);
      const provider = data.googleCode
        ? TaonSessionIdentityProvider.GOOGLE
        : data.email && data.password
          ? TaonSessionIdentityProvider.PASSWORD
          : void 0;

      switch (provider) {
        case TaonSessionIdentityProvider.PASSWORD: {
          if (this.taonSessionProvider.login.diableLoginByEmail) {
            Taon.error({
              context: 'connectIdentity diableLoginByEmail',
              status: getStatusCode(HttpStatusEnum.UNAUTHORIZED),
              message: t.gettext('Login by email is disabled.'),
            });
          }
          if (
            typeof data.password !== 'string' ||
            data.password.length < 8 ||
            data.password.length > 128
          ) {
            Taon.error({
              context: 'connectIdentity data.password',
              status: getStatusCode(HttpStatusEnum.BAD_REQUEST),
              message: t.gettext(
                'Password must contain between 8 and 128 characters.',
              ),
            });
          }
          await this.taonSessionUserIdentityRepository.connectPasswordIdentity(
            userId,
            data.email!,
            data.password!,
          );
          return true;
        }

        case TaonSessionIdentityProvider.GOOGLE: {
          const { identity, error, googleData } = await this.getGoogleIdentity(
            {
              googleCode: data.googleCode,
              googlePlatform: data.googlePlatform,
            },
            t,
          );

          if (error) {
            return false;
          }

          if (identity) {
            if (identity.userId === userId) {
              // Already connected to this user.
              return true;
            }

            Taon.error({
              status: getStatusCode(HttpStatusEnum.CONFLICT),
              message: t.gettext(
                'This Google account is already connected to another user.',
              ),
            });

            return false;
          }

          await this.taonSessionUserIdentityRepository.createSocialIdentity(
            userId,
            TaonSessionIdentityProvider.GOOGLE,
            googleData!.sub,
            googleData!.email,
            googleData!.emailVerified,
          );

          return true;
        }

        default: {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.BAD_REQUEST),
            message: t.gettext('Unsupported identity provider.'),
          });

          return false;
        }
      }
    };
    //#endregion
  }
  //#endregion

  //#region username available
  @POST({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  usernameAvailable(
    @Body('username') username: string,
  ): Taon.Response<boolean> {
    //#region @websqlFunc
    return async req =>
      this.taonSessionUserRepository.isUsernameAvailable(
        username,
        Number('userId' in req ? req.userId : undefined),
      );
    //#endregion
  }
  //#endregion

  //#region change username
  @POST({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  changeUsername(@Body('username') username: string): Taon.Response<boolean> {
    //#region @websqlFunc
    return async req => {
      await this.taonSessionUserRepository.changeUsername(
        Number('userId' in req ? req.userId : undefined),
        username,
      );
      return true;
    };
    //#endregion
  }
  //#endregion

  //#region disconnect identity
  @POST({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  disconnectIdentity(
    @Body('provider') provider: TaonSessionIdentityProvider,
  ): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res, { t }) => {
      const userId = Number((req as any)!.userId);

      const identity = await this.taonSessionUserIdentityRepository.findOne({
        where: {
          userId,
          provider,
        },
      });

      if (!identity) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.NOT_FOUND),
          message: t.gettext('Identity not found.'),
        });

        return false;
      }

      const identities = await this.taonSessionUserIdentityRepository.find({
        where: {
          userId,
        },
      });

      if (identities.length <= 1) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.BAD_REQUEST),
          message: t.gettext('You cannot disconnect your only sign-in method.'),
        });

        return false;
      }

      await this.taonSessionUserIdentityRepository.remove(identity);

      return true;
    };
    //#endregion
  }
  //#endregion

  //#region login
  @POST()
  login(@Body() data: TaonLoginData): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res, { t }) => {
      let { email, password, googleCode } = data || {};

      const isSocialLogin = !!googleCode;

      let user: TaonSessionUserEntity | null = null;
      let loginIdentity: TaonSessionUserIdentityEntity;

      if (isSocialLogin) {
        //#region google login

        let { identity, error, googleData } = await this.getGoogleIdentity(
          data,
          t,
        );

        if (error) {
          return false;
        }

        if (!identity) {
          identity =
            await this.taonSessionUserIdentityRepository.resolveSocialIdentity(
              TaonSessionIdentityProvider.GOOGLE,
              googleData!.sub,
              googleData!.email,
              googleData!.emailVerified,
            );
        }
        loginIdentity = identity;
        user = await this.taonSessionUserRepository.findOne({
          where: { id: identity.userId },
        });
        //#endregion
      } else {
        //#region password login

        if (this.taonSessionProvider.login.diableLoginByEmail) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.UNAUTHORIZED),
            message: t.gettext('Login by email is disabled.'),
          });
        }

        if (!email || !password) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
            context: 'login',
            details: 'Both email and password are required.',
            message: getStatusText(HttpStatusEnum.INVALID_CREDENTIALS),
          });

          return false;
        }

        const identity =
          await this.taonSessionUserIdentityRepository.verifyPassword(
            email,
            password,
          );

        if (!identity) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
            context: 'login',
            details: 'Email or password is incorrect.',
            message: getStatusText(HttpStatusEnum.INVALID_CREDENTIALS),
          });

          return false;
        }

        user = await this.taonSessionUserRepository.findOne({
          where: {
            id: identity.userId,
          },
        });

        if (user && !user.username?.trim()) {
          user.username =
            await this.taonSessionUserIdentityRepository.generateUniqueUsername(
              this.ctx.connection.manager,
            );
          await this.taonSessionUserRepository.save(user);
        }

        loginIdentity = identity;

        //#endregion
      }

      //#region validate user

      if (!user) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
          context: 'login',
          details: 'No user record could be loaded for the sign-in identity.',
          message: t.gettext(`User is not active`),
        });

        return false;
      }

      if (!user.isActive) {
        const inactiveUntil = user.inactiveUntil
          ? new Date(user.inactiveUntil).getTime()
          : 0;
        const remainingMilliseconds = inactiveUntil - Date.now();
        if (remainingMilliseconds > 0) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
            context: 'login',
            details: 'The account is temporarily inactive.',
            code: TaonLoginErrors.INACTIVE_ACCOUNT_FOR_PERIOD,
            message: t.gettext(
              'Your account is blocked for [[ days ]] days. Please contact [[ administratorEmail ]] to unblock your account.',
              {
                days: Math.ceil(remainingMilliseconds / (24 * 60 * 60 * 1000)),
                administratorEmail: _.first(
                  this.taonSessionProvider.administratorsEmails,
                ),
              },
            ),
          });
        }
        if (!user.inactiveUntil) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
            context: 'login',
            details: 'The account is inactive with no scheduled reactivation.',
            code: TaonLoginErrors.INACTIVE_ACCOUNT,
            message: t.gettext(
              'You are inactive. Please contact [[ administratorEmail ]] to unblock your account.',
              {
                administratorEmail: _.first(
                  this.taonSessionProvider.administratorsEmails,
                ),
              },
            ),
          });
        }
      }

      //#endregion

      // await (async () => {
      //   const session = new TaonSessionEntity();

      //   session.userId = 1;
      //   session.lastActivityAt = new Date();
      //   session.expiresAt = new Date(Date.now() + 60_000);

      //   console.log('BEFORE', {
      //     lastActivityAt: session.lastActivityAt,
      //     expiresAt: session.expiresAt,
      //   });

      //   const saved = await this.taonSessionRepository.save(session);

      //   console.log('AFTER', {
      //     lastActivityAt: saved.lastActivityAt,
      //     expiresAt: saved.expiresAt,
      //   });
      // })();

      await this.taonSessionUserGroupRepository.ensureConfiguredAdministratorMembership(
        user.id,
      );

      //#region create session

      const sessionObjToSave = new TaonSessionEntity().clone({
        userId: user.id,
        identityId: loginIdentity.id,
        authenticationProvider: loginIdentity.provider,
        ...TaonSessionUtils.getRequestMetadata(req),
        lastActivityAt: new Date(),
        expiresAt: new Date(
          Date.now() +
            this.taonSessionProvider.cookies.REFRESH_TOKEN_EXPIRES_SECONDS *
              1000,
        ),
      });

      const session =
        await this.taonSessionRepository.createSession(sessionObjToSave);

      // const loaded = await this.taonSessionRepository.findOne({
      //   where: { id: session.id },
      // });

      // console.log('RELOADED SESSION', loaded);

      //#endregion

      //#region create auth tokens

      const accessToken = await this.taonSessionKvRepository.createAccessToken(
        user.id,
        session.id,
      );

      const refreshToken =
        await this.taonSessionKvRepository.createRefreshToken(
          user.id,
          session.id,
        );

      this.taonSessionKvRepository.setAuthCookies(
        res!,
        accessToken,
        refreshToken,
      );

      //#endregion

      return true;
    };
    //#endregion
  }
  //#endregion

  //#region try refresh access token
  public async tryRefreshAccessToken(): Promise<boolean> {
    const data = await this.refresh().request({
      reauthenticateOn401: null,
    });
    return data.body.booleanValue;
  }

  //#endregion

  //#region refresh
  @POST()
  refresh(): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res) => {
      return await this.taonSessionRepository.tryRefreshAccessToken(req, res, {
        throwErrors: true,
      });
    };
    //#endregion
  }
  //#endregion

  //#region logout
  @POST()
  logout(): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res) => {
      const refreshToken = req!.cookies?.refreshToken;
      const token =
        refreshToken || this.taonSessionKvRepository.getTokenFromRequest(req);

      if (token) {
        let payload: UtilsJwt.JwtPayload;
        try {
          payload = await UtilsJwt.verify(
            token,
            refreshToken
              ? this.taonSessionProvider.cookies.REFRESH_TOKEN_SECRET
              : this.taonSessionProvider.cookies.ACCESS_TOKEN_SECRET,
          );
        } catch (error) {
          console.error(error);
          this.taonSessionKvRepository.clearAuthCookies(res!);
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_TOKEN),
            code: HttpStatusEnum.INVALID_TOKEN,
            context: 'logout',
            message: getStatusText(HttpStatusEnum.INVALID_TOKEN),
          });
          return false;
        }
        if (refreshToken) {
          if (typeof payload.rtId !== 'string' || !payload.rtId) {
            Taon.error({
              status: getStatusCode(HttpStatusEnum.INVALID_REFRESH_TOKEN),
              code: HttpStatusEnum.INVALID_REFRESH_TOKEN,
              context: 'logout',
              message: getStatusText(HttpStatusEnum.INVALID_REFRESH_TOKEN),
            });
            return false;
          }
          const session = await this.taonSessionKvRepository.get(payload.rtId);
          if (session?.sessionId !== undefined) {
            await this.taonSessionRepository.revokeSession(
              session.sessionId,
              session.userId,
            );
          }
          await this.taonSessionKvRepository.delete(payload.rtId);
        } else if (
          typeof payload.sessionId === 'number' &&
          typeof payload.userId === 'number'
        ) {
          await this.taonSessionRepository.revokeSession(
            payload.sessionId,
            payload.userId,
          );
        }
      }

      this.taonSessionKvRepository.clearAuthCookies(res!);
      return true;
    };
    //#endregion
  }
  //#endregion

  //#region @websql
  prepareForFrontend(context: TaonAuthContextEntity): TaonAuthContextEntity {
    context.snapshoot = context.hasAccess.clone();
    const keys = Object.keys(context.snapshoot) || [];
    for (const key of keys) {
      const value = context.snapshoot[key];
      if (!value) {
        delete context.snapshoot[key];
      }
    }
    delete context.permissions;
    delete context.roles;
    delete context.groups;
    return context;
  }
  //#endregion

  //#region context
  @GET({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  context(): Taon.Response<TaonAuthContextEntity> {
    //#region @websqlFunc
    return async (req, res) => {
      const context = await this.taonAuthContextRepository.getContext(
        req.userId,
        req.sessionId,
      );
      return this.prepareForFrontend(context);
    };
    //#endregion
  }
  //#endregion

  //#region empty context
  @GET()
  emptyContext(): Taon.Response<TaonAuthContextEntity> {
    //#region @websqlFunc
    return async (req, res) => {
      const context = await this.taonAuthContextRepository.getContext(
        void 0,
        void 0,
        true,
      );

      return this.prepareForFrontend(context);
    };
    //#endregion
  }
  //#endregion

  //#region get current user id
  @GET({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  getCurrentUserId(): Taon.Response<number> {
    //#region @websqlFunc
    return async (req, res) => {
      const userId = (req as any)!.userId;
      return Number(userId);
    };
    //#endregion
  }
  //#endregion

  // async _() {
  //   const that = this;
  //   // apply to the whole context
  //   this.ctx.tryRefreshAccessTokenGlobalCallback = () => {
  //     console.log('USING GLOBAL CALLBACK');
  //     return that.tryRefreshAccessToken();
  //   };
  //   await super._();
  // }
}
