import { vi } from 'vitest/cjs';

import {
  createAppleClientSecret,
  verifyAppleIdToken,
} from './taon-session-apple.utils';

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function jsonPart(value: object): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

describe('Apple authentication cryptography', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('creates an ES256 client secret from PEM with real or escaped newlines', async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const pkcs8 = new Uint8Array(
      await crypto.subtle.exportKey('pkcs8', pair.privateKey),
    );
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----`;
    const now = Math.floor(Date.now() / 1000);
    for (const applePrivateKey of [pem, pem.replace(/\n/g, '\\n')]) {
      const jwt = await createAppleClientSecret({
        appleClientId: 'services-id',
        appleTeamId: 'team-id',
        appleKeyId: 'key-id',
        applePrivateKey,
      });
      const [header, payload, signature] = jwt.split('.');
      const decode = (part: string): { iat: number; exp: number } =>
        JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
      expect(decode(header)).toEqual({ alg: 'ES256', kid: 'key-id' });
      expect(decode(payload)).toEqual({
        iss: 'team-id',
        sub: 'services-id',
        aud: 'https://appleid.apple.com',
        iat: expect.any(Number),
        exp: expect.any(Number),
      });
      expect(decode(payload).iat).toBeGreaterThanOrEqual(now);
      expect(decode(payload).exp - decode(payload).iat).toBe(3600);
      const signatureBytes = Uint8Array.from(
        atob(signature.replace(/-/g, '+').replace(/_/g, '/')),
        char => char.charCodeAt(0),
      );
      expect(
        await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          pair.publicKey,
          signatureBytes,
          new TextEncoder().encode(`${header}.${payload}`),
        ),
      ).toBe(true);
    }
  });

  it('rejects missing credentials', async () => {
    await expect(
      createAppleClientSecret({
        appleClientId: '',
        appleTeamId: 'team',
        appleKeyId: 'key',
        applePrivateKey: 'key',
      }),
    ).rejects.toThrow('not configured');
  });

  it('verifies identity claims and rejects expired, altered and nonce-mismatched tokens', async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              keys: [
                { ...publicKey, kid: 'rotated-key', alg: 'RS256', use: 'sig' },
              ],
            }),
          ),
      ),
    );
    const header = jsonPart({ alg: 'RS256', kid: 'rotated-key' });
    const claims = {
      iss: 'https://appleid.apple.com',
      aud: 'services-id',
      exp: Math.floor(Date.now() / 1000) + 60,
      sub: 'stable-subject',
      nonce: 'expected-nonce',
      email: 'private@privaterelay.appleid.com',
      email_verified: 'true',
    };
    const sign = async (value: object): Promise<string> => {
      const payload = jsonPart(value);
      const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        pair.privateKey,
        new TextEncoder().encode(`${header}.${payload}`),
      );
      return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
    };
    const token = await sign(claims);
    await expect(
      verifyAppleIdToken(token, 'services-id', 'expected-nonce'),
    ).resolves.toEqual({
      sub: 'stable-subject',
      email: 'private@privaterelay.appleid.com',
      emailVerified: true,
    });
    await expect(
      verifyAppleIdToken(token, 'services-id', 'wrong'),
    ).rejects.toThrow();
    await expect(
      verifyAppleIdToken(
        await sign({ ...claims, exp: 1 }),
        'services-id',
        'expected-nonce',
      ),
    ).rejects.toThrow();
    await expect(
      verifyAppleIdToken(
        `${header}.${jsonPart({ ...claims, sub: 'attacker' })}.${token.split('.')[2]}`,
        'services-id',
        'expected-nonce',
      ),
    ).rejects.toThrow();
    await expect(
      verifyAppleIdToken(
        await sign({ ...claims, email: undefined, email_verified: undefined }),
        'services-id',
        'expected-nonce',
      ),
    ).rejects.toThrow();
    await expect(
      verifyAppleIdToken(
        await sign({ ...claims, email_verified: false }),
        'services-id',
        'expected-nonce',
      ),
    ).rejects.toThrow();
    for (const invalid of [
      { ...claims, iss: 'https://other.example' },
      { ...claims, aud: 'other-client' },
      { ...claims, sub: '' },
      { ...claims, email_verified: 'false' },
    ]) {
      await expect(
        verifyAppleIdToken(
          await sign(invalid),
          'services-id',
          'expected-nonce',
        ),
      ).rejects.toThrow();
    }
  });
});
