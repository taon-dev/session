import { vi } from 'vitest/cjs';

import { TaonSessionUtils } from './taon-session.utils';

const AUD = 'com.example.app';
const encode = (value: object | Uint8Array) =>
  Buffer.from(
    value instanceof Uint8Array ? value : JSON.stringify(value),
  ).toString('base64url');

describe('TaonSessionUtils Apple identity token', () => {
  let keys: CryptoKeyPair;
  let otherKeys: CryptoKeyPair;

  const sign = async (
    claims: Record<string, unknown>,
    signingKey = keys.privateKey,
    header: Record<string, unknown> = { alg: 'RS256', kid: 'k1' },
  ) => {
    const data = `${encode(header)}.${encode({
      iss: 'https://appleid.apple.com',
      aud: AUD,
      sub: '001234.abcdef.5678',
      nonce: 'nonce-1',
      exp: Math.floor(Date.now() / 1000) + 300,
      email: 'user@example.com',
      email_verified: 'true',
      ...claims,
    })}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      signingKey,
      new TextEncoder().encode(data),
    );
    return `${data}.${encode(new Uint8Array(signature))}`;
  };

  const verify = (token: string) =>
    TaonSessionUtils.verifyAppleIdentityToken(token, AUD);

  const reasonOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error: any) {
      return error.reason;
    }
    return 'no-error';
  };

  beforeAll(async () => {
    const algorithm = {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    };
    keys = (await crypto.subtle.generateKey(algorithm, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    otherKeys = (await crypto.subtle.generateKey(algorithm, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ keys: [{ ...jwk, kid: 'k1' }] }),
      })),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('accepts a valid token and normalizes string boolean claims', async () => {
    const result = await verify(await sign({ is_private_email: 'false' }));
    expect(result).toEqual({
      sub: '001234.abcdef.5678',
      nonce: 'nonce-1',
      email: 'user@example.com',
      emailVerified: true,
      isPrivateEmail: false,
    });
  });

  it('never treats string "false" or a missing claim as verified', async () => {
    expect(
      (await verify(await sign({ email_verified: 'false' }))).emailVerified,
    ).toBe(false);
    expect(
      (await verify(await sign({ email_verified: undefined }))).emailVerified,
    ).toBe(false);
  });

  it('marks private relay emails', async () => {
    const result = await verify(
      await sign({
        email: 'xyz@privaterelay.appleid.com',
        is_private_email: true,
      }),
    );
    expect(result.isPrivateEmail).toBe(true);
    expect(result.emailVerified).toBe(true);
  });

  it('allows a missing email', async () => {
    const result = await verify(await sign({ email: undefined }));
    expect(result.email).toBeUndefined();
    expect(result.emailVerified).toBe(false);
  });

  it('rejects invalid tokens', async () => {
    expect(await reasonOf(verify(await sign({}, otherKeys.privateKey)))).toBe(
      'invalid_signature',
    );
    expect(await reasonOf(verify(await sign({ exp: 1 })))).toBe(
      'token_expired',
    );
    expect(await reasonOf(verify(await sign({ iss: 'https://evil' })))).toBe(
      'invalid_issuer',
    );
    expect(await reasonOf(verify(await sign({ aud: 'other' })))).toBe(
      'audience_mismatch',
    );
    expect(await reasonOf(verify(await sign({ sub: undefined })))).toBe(
      'missing_subject',
    );
    expect(await reasonOf(verify(await sign({ nonce: undefined })))).toBe(
      'missing_nonce',
    );
    expect(
      await reasonOf(
        verify(await sign({}, keys.privateKey, { alg: 'none', kid: 'k1' })),
      ),
    ).toBe('unsupported_algorithm');
  });

  it('rejects when audiences are not configured', async () => {
    expect(
      await reasonOf(
        TaonSessionUtils.verifyAppleIdentityToken(await sign({}), undefined),
      ),
    ).toBe('missing_client_id');
  });

  it('detects relay domains case-insensitively even without the private claim', async () => {
    const result = await verify(
      await sign({
        email: 'XyZ@PrivateRelay.AppleId.Com',
        is_private_email: false,
      }),
    );
    expect(result.isPrivateEmail).toBe(true);
  });

  it('extracts a nonce only for structurally readable JWT payloads', async () => {
    expect(
      await TaonSessionUtils.getAppleTokenNonce(await sign({ nonce: 'tx' })),
    ).toBe('tx');
    expect(await TaonSessionUtils.getAppleTokenNonce('not-a-jwt')).toBe(
      undefined,
    );
  });
});

describe('TaonSessionUtils Apple code exchange', () => {
  let signingKeys: CryptoKeyPair;
  let privateKey: string;

  beforeAll(async () => {
    signingKeys = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const pkcs8 = await crypto.subtle.exportKey(
      'pkcs8',
      signingKeys.privateKey,
    );
    privateKey = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(pkcs8).toString('base64')}\n-----END PRIVATE KEY-----`;
  });

  it('generates a short-lived ES256 Apple client secret', async () => {
    const secret = await TaonSessionUtils.createAppleClientSecret({
      teamId: 'TEAM123',
      keyId: 'KEY123',
      clientId: 'com.example.web',
      privateKey: () => privateKey,
    });
    const [headerPart, payloadPart, signaturePart] = secret.split('.');
    const header = JSON.parse(
      Buffer.from(headerPart, 'base64url').toString('utf8'),
    );
    const payload = JSON.parse(
      Buffer.from(payloadPart, 'base64url').toString('utf8'),
    );
    expect(header).toEqual({ alg: 'ES256', kid: 'KEY123', typ: 'JWT' });
    expect(payload).toMatchObject({
      iss: 'TEAM123',
      aud: 'https://appleid.apple.com',
      sub: 'com.example.web',
    });
    expect(payload.exp - payload.iat).toBe(300);
    expect(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        signingKeys.publicKey,
        Buffer.from(signaturePart, 'base64url'),
        new TextEncoder().encode(`${headerPart}.${payloadPart}`),
      ),
    ).toBe(true);
  });

  it('exchanges authorization codes and sanitizes token endpoint errors', async () => {
    const fetchMock = vi.fn(async (_url: string, request: RequestInit) => {
      const body = new URLSearchParams(String(request.body));
      expect(body.get('client_id')).toBe('com.example.web');
      expect(body.get('redirect_uri')).toBe('https://example.com/callback');
      expect(body.get('code')).toBe('one-time-code');
      expect(body.get('client_secret')).toContain('.');
      return {
        ok: true,
        status: 200,
        json: async () => ({ id_token: 'apple-id-token' }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      TaonSessionUtils.exchangeAppleAuthorizationCode({
        code: 'one-time-code',
        clientId: 'com.example.web',
        redirectUri: 'https://example.com/callback',
        teamId: 'TEAM123',
        keyId: 'KEY123',
        privateKey: () => privateKey,
      }),
    ).resolves.toBe('apple-id-token');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 400,
        json: async () => ({
          error: 'invalid_grant',
          client_secret: 'never-log-this',
        }),
      })),
    );
    let failure: Error | undefined;
    try {
      await TaonSessionUtils.exchangeAppleAuthorizationCode({
        code: 'one-time-code',
        clientId: 'com.example.web',
        redirectUri: 'https://example.com/callback',
        teamId: 'TEAM123',
        keyId: 'KEY123',
        privateKey: () => privateKey,
      });
    } catch (error) {
      failure = error as Error;
    }
    expect(failure?.message).toContain('invalid_grant');
    expect(failure?.message).not.toContain('never-log-this');
  });

  it('rejects missing backend exchange configuration before network access', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    let failure: unknown;
    try {
      await TaonSessionUtils.exchangeAppleAuthorizationCode({
        code: 'one-time-code',
        clientId: 'com.example.web',
        redirectUri: 'https://example.com/callback',
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ reason: 'missing_client_secret_config' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects successful token responses without an identity token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'must-not-be-used' }),
      })),
    );
    let failure: unknown;
    try {
      await TaonSessionUtils.exchangeAppleAuthorizationCode({
        code: 'one-time-code',
        clientId: 'com.example.web',
        redirectUri: 'https://example.com/callback',
        teamId: 'TEAM123',
        keyId: 'KEY123',
        privateKey: () => privateKey,
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ reason: 'missing_id_token' });
    expect((failure as Error).message).not.toContain('must-not-be-used');
  });
});
