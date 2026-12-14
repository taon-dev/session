import { vi } from 'vitest/cjs';

import { TaonSessionIdentityProvider } from '../taon-session-user';

import { TaonSessionController } from './taon-session.controller';

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function jsonPart(value: object): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

describe('Apple sign-in flow', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not advertise Apple sign-in when credentials are incomplete', async () => {
    const controller = Object.create(TaonSessionController.prototype);
    Object.defineProperty(controller, 'taonSessionProvider', {
      value: {
        socialLogin: { apple: { enabled: true, appleClientId: 'services-id' } },
      },
    });
    const available = Reflect.apply(controller.appleAvailable, controller, []);
    if (typeof available !== 'function') {
      throw new Error('Expected Apple availability handler');
    }
    expect(await available()).toBe(false);
  });

  it('binds state to the browser, consumes it once and creates a session without email linking', async () => {
    const signingKey = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const privateBytes = new Uint8Array(
      await crypto.subtle.exportKey('pkcs8', signingKey.privateKey),
    );
    const privateKey = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...privateBytes))}\n-----END PRIVATE KEY-----`;
    const appleKey = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    const publicKey = await crypto.subtle.exportKey('jwk', appleKey.publicKey);
    let pending:
      | {
          id: number;
          state: string;
          nonce: string;
          bindingHash: string;
          expiresAt: number;
        }
      | undefined;
    const repository = {
      save: vi.fn(async value => {
        pending = { ...value, id: 1 };
        return pending;
      }),
      findOne: vi.fn(async ({ where }) =>
        pending?.state === where.state ? pending : null,
      ),
      delete: vi.fn(async where => {
        if (where.id && pending?.id === where.id) {
          pending = undefined;
          return { affected: 1 };
        }
        return { affected: 0 };
      }),
    };
    const identityRepository = {
      resolveSocialIdentity: vi.fn(async () => ({
        id: 7,
        userId: 9,
        provider: TaonSessionIdentityProvider.APPLE,
      })),
    };
    const sessionRepository = {
      createSession: vi.fn(async () => ({ id: 11 })),
    };
    const cookies = new Map<string, string>();
    let redirect = '';
    let page = '';
    const response = {
      cookie: vi.fn((name: string, value: string) => {
        cookies.set(name, value);
        return response;
      }),
      clearCookie: vi.fn(() => response),
      setHeader: vi.fn(() => response),
      redirect: vi.fn((value: string) => {
        redirect = value;
        return response;
      }),
      type: vi.fn(() => response),
      send: vi.fn((value: string) => {
        page = value;
        return response;
      }),
    };
    const controller = Object.create(TaonSessionController.prototype);
    Object.defineProperties(controller, {
      ctx: {
        value: {
          connection: { getRepository: () => repository },
          frontendHostUri: new URL('https://app.example'),
        },
      },
      taonSessionProvider: {
        value: {
          socialLogin: {
            apple: {
              enabled: true,
              appleClientId: 'services-id',
              appleTeamId: 'team-id',
              appleKeyId: 'key-id',
              applePrivateKey: privateKey,
            },
          },
          cookies: { REFRESH_TOKEN_EXPIRES_SECONDS: 3600 },
          administratorsEmails: [],
        },
      },
      taonSessionUserIdentityRepository: { value: identityRepository },
      taonSessionUserRepository: {
        value: { findOne: vi.fn(async () => ({ id: 9, isActive: true })) },
      },
      taonSessionUserGroupRepository: {
        value: { ensureConfiguredAdministratorMembership: vi.fn() },
      },
      taonSessionRepository: { value: sessionRepository },
      taonSessionKvRepository: {
        value: {
          createAccessToken: vi.fn(async () => 'access'),
          createRefreshToken: vi.fn(async () => 'refresh'),
          setAuthCookies: vi.fn(),
        },
      },
      getThisControllerMethodFullUrl: {
        value: () => 'https://api.example/appleCallback',
      },
    });
    const start = Reflect.apply(controller.appleStart, controller, []);
    if (typeof start !== 'function') {
      throw new Error('Expected Apple start handler');
    }
    const translation = { t: { gettext: (value: string) => value } };
    await start({}, response, translation);
    const authorization = new URL(redirect);
    expect(authorization.origin + authorization.pathname).toBe(
      'https://appleid.apple.com/auth/authorize',
    );
    expect(authorization.searchParams.get('scope')).toBe('email');
    expect(authorization.searchParams.get('response_mode')).toBe('form_post');
    const state = authorization.searchParams.get('state')!;
    const nonce = authorization.searchParams.get('nonce')!;
    const binding = cookies.get(`taon_apple_${state}`)!;
    const header = jsonPart({ alg: 'RS256', kid: 'apple-key' });
    const payload = jsonPart({
      iss: 'https://appleid.apple.com',
      aud: 'services-id',
      sub: 'apple-sub',
      email: 'relay@privaterelay.appleid.com',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 60,
      nonce,
    });
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      appleKey.privateKey,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    const idToken = `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/auth/token')
          ? new Response(JSON.stringify({ id_token: idToken }))
          : new Response(
              JSON.stringify({ keys: [{ ...publicKey, kid: 'apple-key' }] }),
            ),
      ),
    );
    const callback = Reflect.apply(controller.appleCallback, controller, [
      { state, code: 'code' },
    ]);
    if (typeof callback !== 'function') {
      throw new Error('Expected Apple callback handler');
    }
    await callback({ cookies: {} }, response, translation);
    expect(identityRepository.resolveSocialIdentity).not.toHaveBeenCalled();
    await callback(
      { cookies: { [`taon_apple_${state}`]: binding }, headers: {} },
      response,
      translation,
    );
    expect(identityRepository.resolveSocialIdentity).toHaveBeenCalledWith(
      TaonSessionIdentityProvider.APPLE,
      'apple-sub',
      'relay@privaterelay.appleid.com',
      true,
    );
    expect(sessionRepository.createSession).toHaveBeenCalledOnce();
    expect(page).toContain('"success":true');
    await callback(
      { cookies: { [`taon_apple_${state}`]: binding }, headers: {} },
      response,
      translation,
    );
    expect(sessionRepository.createSession).toHaveBeenCalledOnce();
    expect(page).toContain('"success":false');

    await start({}, response, translation);
    const cancelledState = new URL(redirect).searchParams.get('state')!;
    const cancelledBinding = cookies.get(`taon_apple_${cancelledState}`)!;
    const cancelled = Reflect.apply(controller.appleCallback, controller, [
      { state: cancelledState, error: 'user_cancelled_authorize' },
    ]);
    if (typeof cancelled !== 'function') {
      throw new Error('Expected Apple callback handler');
    }
    await cancelled(
      { cookies: { [`taon_apple_${cancelledState}`]: cancelledBinding } },
      response,
      translation,
    );
    expect(page).toContain('"success":false');
    expect(sessionRepository.createSession).toHaveBeenCalledOnce();
    expect(pending).toBeUndefined();
  });
});
