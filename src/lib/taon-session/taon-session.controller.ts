//#region imports
import { Translation } from '@taon-dev/i18n/src';
import {
  Taon,
  ClassHelpers,
  TaonController,
  TaonBaseCrudController,
  Query,
  DELETE,
  GET,
  TaonBaseController,
  Body,
  POST,
  HttpStatusEnum,
  getStatusCode,
  getStatusText,
  Models,
  ContextsEndpointStorage,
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

import { TaonSessionAuthTransactionEntity } from './taon-session-auth-transaction.entity';
import {
  matchesTransaction,
  TaonSessionAuthTransactionRepository,
} from './taon-session-auth-transaction.repository';
import { TaonSessionEntity } from './taon-session.entity';
import { TaonSessionKvRepository } from './taon-session.kv.repository';
import { TaonSessionMiddleware } from './taon-session.middleware';
import {
  AppleAuthorizationCallback,
  AppleAuthOperation,
  AppleAuthTransactionResponse,
  SocialAuthPlatform,
  TaonLoginData,
  TaonLoginErrors,
} from './taon-session.models';
import { TaonSessionProvider } from './taon-session.provider';
import {
  isRecentAuthentication,
  TaonSessionRepository,
} from './taon-session.repository';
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
    'createAppleLoginTransaction',
    'createAppleConnectTransaction',
    'appleCallback',
    'disconnectIdentity',
    'usernameAvailable',
    'changeUsername',
    'deleteAccount',
    //#endregion
  ],
})
export class TaonSessionController extends TaonBaseController<TaonSessionController> {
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

  protected readonly taonSessionAuthTransactionRepository = this.inject(
    TaonSessionAuthTransactionRepository,
  );

  protected readonly taonSessionUserGroupRepository = this.inject(
    TaonSessionUserGroupRepository,
  );
  //#endregion

  protected async afterAllCtxInited(options: {
    ctxStorage: ContextsEndpointStorage;
  }): Promise<void> {
    const appleRedirectUrl =
      this.getThisControllerMethodFullUrl('appleCallback');
    console.info(`AppleRedirectUrl ${appleRedirectUrl}`);
    // @ts-expect-error
    this.taonSessionProvider.socialLogin.apple['appleRedirectUri'] =
      appleRedirectUrl;
  }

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

  //#region apple authentication transactions
  @POST()
  createAppleLoginTransaction(
    @Body('platform') platform: SocialAuthPlatform,
  ): Taon.Response<AppleAuthTransactionResponse> {
    //#region @websqlFunc
    return async req => {
      return this.createAppleTransaction(platform, 'login', req);
    };
    //#endregion
  }

  @POST({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  createAppleConnectTransaction(
    @Body('platform') platform: SocialAuthPlatform,
  ): Taon.Response<AppleAuthTransactionResponse> {
    //#region @websqlFunc
    return async req => {
      const userId = optionalNumber(req.userId);
      const sessionId = optionalNumber(req.sessionId);
      if (!userId || !sessionId) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.UNAUTHORIZED),
          message: 'An authenticated session is required to connect Apple.',
        });
      }
      return this.createAppleTransaction(
        platform,
        'connect',
        req,
        userId,
        sessionId,
      );
    };
    //#endregion
  }

  @POST()
  appleCallback(
    @Body() callback: AppleAuthorizationCallback,
  ): Taon.Response<string> {
    //#region @websqlFunc
    return async (_req, res) => {
      try {
        if (callback?.error) {
          this.redirectAppleApp(res, 'cancelled');
          return '';
        }
        if (!callback?.state || !callback?.code) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.BAD_REQUEST),
            message: 'Invalid Apple authentication callback.',
          });
          return '';
        }

        const transaction =
          await this.taonSessionAuthTransactionRepository.findPendingByState(
            callback.state,
          );
        const apple = this.taonSessionProvider.socialLogin.apple;
        if (
          !transaction ||
          !apple.enabled ||
          transaction.platform !== 'android' ||
          transaction.clientId !== apple.appleLoginServiceId ||
          transaction.redirectUri !== apple.appleRedirectUri ||
          !matchesTransaction(transaction, {
            operation: transaction.operation,
            platform: 'android',
            contextName: this.ctx.contextName,
            userId: transaction.userId,
            sessionId: transaction.sessionId,
          })
        ) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
            message: 'Invalid Apple authentication transaction.',
          });
          return '';
        }
        if (
          !(await this.taonSessionAuthTransactionRepository.claimPending(
            transaction,
          ))
        ) {
          Taon.error({
            status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
            message: 'Apple authentication transaction was already used.',
          });
          return '';
        }

        const identity = await this.exchangeAndVerifyAppleCode(
          callback.code,
          transaction,
        );
        const handoffCode =
          await this.taonSessionAuthTransactionRepository.completeWithHandoff(
            transaction,
            {
              subject: identity.sub,
              email: identity.email,
              emailVerified: identity.emailVerified,
              privateEmail: identity.isPrivateEmail,
            },
          );
        this.redirectAppleApp(res, 'handoff', handoffCode);
        return '';
      } catch (error) {
        const failure =
          error instanceof TaonSessionUtils.AppleAuthError ? error : undefined;
        console.warn('[TaonSession] Apple callback failed', {
          stage: failure?.stage ?? 'unknown',
          reason: failure?.reason ?? 'callback_failed',
          httpStatus: failure?.httpStatus,
        });
        Taon.error({
          status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
          message: 'Apple authentication failed.',
        });
        return '';
      }
    };
    //#endregion
  }

  private async createAppleTransaction(
    platform: SocialAuthPlatform,
    operation: AppleAuthOperation,
    req: any,
    userId?: number,
    sessionId?: number,
  ): Promise<AppleAuthTransactionResponse> {
    //#region @backendFunc
    const apple = this.taonSessionProvider.socialLogin.apple;
    if (platform !== 'web' && platform !== 'android' && platform !== 'ios') {
      Taon.error({
        status: getStatusCode(HttpStatusEnum.BAD_REQUEST),
        context: 'createAppleTransaction',
        message: 'Invalid Apple authentication platform.',
      });
    }
    const clientId =
      platform === 'ios' ? apple.appleLoginBundleId : apple.appleLoginServiceId;
    const redirectUri = platform === 'ios' ? undefined : apple.appleRedirectUri;
    if (
      !apple.enabled ||
      !clientId ||
      (platform !== 'ios' && !redirectUri) ||
      (platform === 'android' && !this.ctx.appId) ||
      (platform !== 'ios' &&
        (!apple.appleLoginTeamId ||
          !apple.appleLoginKeyId ||
          !apple.appleLoginPrivateKey))
    ) {
      Taon.error({
        status: getStatusCode(HttpStatusEnum.SERVICE_UNAVAILABLE),
        context: 'createAppleTransaction',
        details: 'Apple sign-in backend configuration is incomplete.',
        message: 'Apple sign-in is not configured.',
      });
    }
    if (platform !== 'ios') {
      await TaonSessionUtils.createAppleClientSecret({
        teamId: apple.appleLoginTeamId,
        keyId: apple.appleLoginKeyId,
        clientId,
        privateKey: apple.appleLoginPrivateKey,
      });
    }

    const metadata = TaonSessionUtils.getRequestMetadata(req);
    const transaction =
      await this.taonSessionAuthTransactionRepository.createAppleTransaction({
        platform,
        operation,
        clientId: clientId!,
        redirectUri,
        contextName: this.ctx.contextName,
        userId,
        sessionId,
        callerIp: metadata.ip,
      });
    console.info('[AppleDiag] transaction created', {
      platform,
      operation,
      hasRedirect: !!redirectUri,
      hasSession: !!sessionId,
      hasUser: !!userId,
    });
    const authorizationUrl =
      platform === 'android'
        ? this.buildAppleAuthorizationUrl(transaction)
        : undefined;
    return {
      ...transaction,
      authorizationUrl,
      appReturnUri:
        platform === 'android' ? `${this.ctx.appId}://apple-auth` : undefined,
    };
    //#endregion
  }

  private buildAppleAuthorizationUrl(
    transaction: AppleAuthTransactionResponse,
  ): string {
    const url = new URL('https://appleid.apple.com/auth/authorize');
    url.searchParams.set('client_id', transaction.clientId);
    url.searchParams.set('redirect_uri', transaction.redirectUri!);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('response_mode', 'form_post');
    url.searchParams.set('scope', 'email');
    url.searchParams.set('state', transaction.state);
    url.searchParams.set('nonce', transaction.nonce);
    return url.toString();
  }

  private redirectAppleApp(
    res: any,
    result: 'cancelled' | 'handoff',
    handoffCode?: string,
  ): void {
    const returnUri = new URL(`${this.ctx.appId}://apple-auth`);
    returnUri.searchParams.set(result, handoffCode || '1');
    res.redirect(302, returnUri.toString());
  }
  //#endregion

  //#region get apple identity
  private async getAppleIdentity(
    data: TaonLoginData,
    t: { gettext: (message: string) => string },
    req: any,
    operation: AppleAuthOperation,
  ): Promise<{
    identity?: TaonSessionUserIdentityEntity | null | undefined;
    error: boolean;
    appleData?: Awaited<
      ReturnType<typeof TaonSessionUtils.verifyAppleIdentityToken>
    >;
  }> {
    //#region @backendFunc
    const apple = this.taonSessionProvider.socialLogin.apple;

    let appleData: Awaited<
      ReturnType<typeof TaonSessionUtils.verifyAppleIdentityToken>
    >;

    let checkpoint = 'request';
    console.info('[AppleDiag] request', {
      operation,
      ios: data.applePlatform === 'ios',
      hasCode: !!data.appleAuthorizationCode,
      hasState: !!data.appleState,
      hasIdToken: !!data.appleIdToken,
      hasHandoff: !!data.appleHandoffCode,
    });
    try {
      if (!apple.enabled) {
        throw new TaonSessionUtils.AppleAuthError(
          'configuration',
          'apple_disabled',
        );
      }

      const platform = data.applePlatform;
      if (platform !== 'ios' && platform !== 'web' && platform !== 'android') {
        throw new TaonSessionUtils.AppleAuthError(
          'configuration',
          'missing_platform',
        );
      }
      const expectedOperation = operation;
      const userId =
        operation === 'connect' ? optionalNumber(req.userId) : undefined;
      const sessionId =
        operation === 'connect' ? optionalNumber(req.sessionId) : undefined;
      if (operation === 'connect' && (!userId || !sessionId)) {
        throw new TaonSessionUtils.AppleAuthError(
          'configuration',
          'missing_link_session',
        );
      }

      if (data.appleHandoffCode) {
        const transaction =
          await this.taonSessionAuthTransactionRepository.consumeHandoff(
            data.appleHandoffCode,
            {
              operation: expectedOperation,
              platform,
              contextName: this.ctx.contextName,
              userId,
              sessionId,
            },
          );
        if (!transaction?.subject) {
          throw new TaonSessionUtils.AppleAuthError(
            'id_token_claims',
            'invalid_handoff',
          );
        }
        appleData = {
          sub: transaction.subject,
          nonce: '',
          email: transaction.email,
          emailVerified: transaction.emailVerified,
          isPrivateEmail: transaction.privateEmail,
        };
      } else {
        if (
          (platform === 'web' && !data.appleAuthorizationCode) ||
          platform === 'android' ||
          (platform === 'ios' && data.appleAuthorizationCode)
        ) {
          throw new TaonSessionUtils.AppleAuthError(
            'id_token_claims',
            'authorization_code_required',
          );
        }
        const expectedClientId =
          platform === 'ios'
            ? apple.appleLoginBundleId
            : apple.appleLoginServiceId;
        if (!expectedClientId) {
          throw new TaonSessionUtils.AppleAuthError(
            'configuration',
            'missing_client_id',
          );
        }

        checkpoint = 'pending lookup';
        let transaction: TaonSessionAuthTransactionEntity | null;
        if (data.appleAuthorizationCode) {
          if (platform !== 'web' || !data.appleState) {
            throw new TaonSessionUtils.AppleAuthError(
              'id_token_claims',
              'invalid_authorization_flow',
            );
          }
          transaction =
            await this.taonSessionAuthTransactionRepository.findPendingByState(
              data.appleState,
            );
        } else {
          const nonce = await TaonSessionUtils.getAppleTokenNonce(
            data.appleIdToken,
          );
          transaction = nonce
            ? await this.taonSessionAuthTransactionRepository.findPendingByNonce(
                nonce,
              )
            : null;
        }

        checkpoint = 'transaction checks';
        const expectedRedirect =
          platform === 'ios' ? undefined : apple.appleRedirectUri;
        const redirect = transaction?.redirectUri;
        const clientMatches = transaction?.clientId === expectedClientId;
        const redirectMatches = (redirect ?? undefined) === expectedRedirect;
        const bindingMatches =
          transaction && clientMatches && redirectMatches
            ? matchesTransaction(transaction, {
                operation: expectedOperation,
                platform,
                contextName: this.ctx.contextName,
                userId,
                sessionId,
              })
            : null;

        console.info('[AppleDiag] transaction checks', {
          platform,
          found: !!transaction,
          clientMatches,
          storedRedirect: !transaction
            ? 'no row'
            : redirect === null
              ? 'null'
              : redirect === undefined
                ? 'undefined'
                : redirect === ''
                  ? 'empty'
                  : 'present',
          expectsNoRedirect: expectedRedirect === undefined,
          redirectMatches,
          platformMatches: transaction?.platform === platform,
          operationMatches: transaction?.operation === expectedOperation,
          userMatchesIgnoringNull:
            (transaction?.userId ?? undefined) === userId,
          sessionMatchesIgnoringNull:
            (transaction?.sessionId ?? undefined) === sessionId,
          bindingMatches,
        });

        if (
          !transaction ||
          !clientMatches ||
          !redirectMatches ||
          !bindingMatches
        ) {
          throw new TaonSessionUtils.AppleAuthError(
            'id_token_claims',
            'invalid_auth_transaction',
          );
        }

        checkpoint = 'claim pending';
        if (
          !(await this.taonSessionAuthTransactionRepository.claimPending(
            transaction,
          ))
        ) {
          throw new TaonSessionUtils.AppleAuthError(
            'id_token_claims',
            'nonce_already_consumed',
          );
        }
        checkpoint = 'token verification';
        console.info('[AppleDiag] transaction claimed', { platform });
        if (data.appleAuthorizationCode) {
          appleData = await this.exchangeAndVerifyAppleCode(
            data.appleAuthorizationCode,
            transaction,
          );
          if (data.appleIdToken) {
            const browserToken =
              await TaonSessionUtils.verifyAppleIdentityToken(
                data.appleIdToken,
                expectedClientId,
              );
            if (
              browserToken.sub !== appleData.sub ||
              browserToken.nonce !== appleData.nonce ||
              (browserToken.email &&
                appleData.email &&
                (browserToken.email.toLowerCase() !==
                  appleData.email.toLowerCase() ||
                  browserToken.emailVerified !== appleData.emailVerified ||
                  browserToken.isPrivateEmail !== appleData.isPrivateEmail))
            ) {
              throw new TaonSessionUtils.AppleAuthError(
                'identity_claims',
                'token_identity_mismatch',
              );
            }
            if (!appleData.email && browserToken.email) {
              appleData = {
                ...appleData,
                email: browserToken.email,
                emailVerified: browserToken.emailVerified,
                isPrivateEmail: browserToken.isPrivateEmail,
              };
            }
          }
        } else {
          appleData = await TaonSessionUtils.verifyAppleIdentityToken(
            data.appleIdToken,
            expectedClientId,
          );
        }
        checkpoint = 'nonce comparison';
        if (
          (await TaonSessionAuthTransactionRepository.hashValue(
            appleData.nonce,
          )) !== transaction.nonceHash
        ) {
          throw new TaonSessionUtils.AppleAuthError(
            'id_token_claims',
            'invalid_nonce',
          );
        }
      }
    } catch (error) {
      const failure =
        error instanceof TaonSessionUtils.AppleAuthError ? error : undefined;

      console.warn('[TaonSession] Apple sign-in failed', {
        context: 'getAppleIdentity',
        checkpoint,
        stage: failure?.stage ?? 'unknown',
        reason: failure?.reason ?? 'unexpected_error',
        httpStatus: failure?.httpStatus,
      });

      Taon.error({
        status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
        context: 'getAppleIdentity',
        details: 'Apple identity token verification failed.',
        message: getStatusText(HttpStatusEnum.INVALID_CREDENTIALS),
      });

      return { error: true };
    }

    console.info('[AppleDiag] verification passed');
    const identity =
      await this.taonSessionUserIdentityRepository.findSocialIdentity(
        TaonSessionIdentityProvider.APPLE,
        appleData.sub,
      );

    if (!identity && !appleData.email) {
      Taon.error({
        status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
        context: 'getAppleIdentity',
        details: 'Apple sign-in of a new identity requires an email address.',
        message: t.gettext('Invalid Apple authentication.'),
      });
      return { error: true };
    }
    if (!identity && !appleData.emailVerified) {
      Taon.error({
        status: getStatusCode(HttpStatusEnum.INVALID_CREDENTIALS),
        context: 'getAppleIdentity',
        details: 'Apple sign-in of a new identity requires verified email.',
        message: t.gettext('Invalid Apple authentication.'),
      });
      return { error: true };
    }

    return { identity, error: false, appleData };
    //#endregion
  }

  private async exchangeAppleTokenOnly(
    code: string,
    transaction: TaonSessionAuthTransactionEntity,
  ): Promise<string> {
    //#region @backendFunc
    const apple = this.taonSessionProvider.socialLogin.apple;
    return TaonSessionUtils.exchangeAppleAuthorizationCode({
      code,
      clientId: transaction.clientId,
      redirectUri: transaction.redirectUri,
      teamId: apple.appleLoginTeamId,
      keyId: apple.appleLoginKeyId,
      privateKey: apple.appleLoginPrivateKey,
    });
    //#endregion
  }

  private async exchangeAndVerifyAppleCode(
    code: string,
    transaction: TaonSessionAuthTransactionEntity,
  ): Promise<
    Awaited<ReturnType<typeof TaonSessionUtils.verifyAppleIdentityToken>>
  > {
    //#region @backendFunc
    const idToken = await this.exchangeAppleTokenOnly(code, transaction);
    const verified = await TaonSessionUtils.verifyAppleIdentityToken(
      idToken,
      transaction.clientId,
    );
    if (
      (await TaonSessionAuthTransactionRepository.hashValue(verified.nonce)) !==
      transaction.nonceHash
    ) {
      throw new TaonSessionUtils.AppleAuthError(
        'id_token_claims',
        'invalid_nonce',
      );
    }
    return verified;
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
        : data.appleIdToken ||
            data.appleAuthorizationCode ||
            data.appleHandoffCode
          ? TaonSessionIdentityProvider.APPLE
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

        case TaonSessionIdentityProvider.APPLE: {
          const { identity, error, appleData } = await this.getAppleIdentity(
            {
              appleIdToken: data.appleIdToken,
              appleAuthorizationCode: data.appleAuthorizationCode,
              appleState: data.appleState,
              appleHandoffCode: data.appleHandoffCode,
              applePlatform: data.applePlatform,
            },
            t,
            req,
            'connect',
          );

          if (error) {
            return false;
          }

          if (identity) {
            if (identity.userId === userId) {
              return true;
            }

            Taon.error({
              status: getStatusCode(HttpStatusEnum.CONFLICT),
              message: t.gettext(
                'This Apple account is already connected to another user.',
              ),
            });

            return false;
          }

          await this.taonSessionUserIdentityRepository.createSocialIdentity(
            userId,
            TaonSessionIdentityProvider.APPLE,
            appleData!.sub,
            appleData!.email,
            appleData!.emailVerified,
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

      const isAppleLogin =
        !!data?.appleIdToken ||
        !!data?.appleAuthorizationCode ||
        !!data?.appleHandoffCode;
      const isSocialLogin = !!googleCode || isAppleLogin;

      let user: TaonSessionUserEntity | null = null;
      let loginIdentity: TaonSessionUserIdentityEntity;

      if (isAppleLogin) {
        //#region apple login

        let { identity, error, appleData } = await this.getAppleIdentity(
          data,
          t,
          req,
          'login',
        );

        if (error) {
          return false;
        }

        if (!identity) {
          identity =
            await this.taonSessionUserIdentityRepository.resolveSocialIdentity(
              TaonSessionIdentityProvider.APPLE,
              appleData!.sub,
              appleData!.email!,
              appleData!.emailVerified,
              !appleData!.isPrivateEmail,
            );
        }
        loginIdentity = identity;
        user = await this.taonSessionUserRepository.findOne({
          where: { id: identity.userId },
        });
        //#endregion
      } else if (isSocialLogin) {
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
        } catch {
          console.warn('[TaonSession] Logout token validation failed');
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

  //#region delete account
  @DELETE({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  deleteAccount(): Taon.Response<boolean> {
    //#region @websqlFunc
    return async (req, res, { t }) => {
      if (
        typeof req.userId !== 'number' ||
        !Number.isSafeInteger(req.userId) ||
        typeof req.sessionId !== 'number' ||
        !Number.isSafeInteger(req.sessionId)
      ) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.INVALID_TOKEN),
          code: HttpStatusEnum.INVALID_TOKEN,
          message: getStatusText(HttpStatusEnum.INVALID_TOKEN),
        });
        return false;
      }

      const currentSession =
        await this.taonSessionRepository.requireActiveSession(
          req.sessionId,
          req.userId,
        );
      if (!isRecentAuthentication(currentSession.createdAt)) {
        Taon.error({
          status: getStatusCode(HttpStatusEnum.FORBIDDEN),
          message: t.gettext(
            'Please sign in again before deleting your account.',
          ),
        });
      }
      await this.taonSessionUserRepository.deleteAccount(req.userId);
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

function optionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 0 ? value : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}
