import type { TaonServerMiddlewareInterceptOptions } from 'ng2-rest/src';

import type {
  SocialAuthPlatform,
  SocialAuthStage,
} from './taon-session.models';

export namespace TaonSessionUtils {
  //#region get request metadata
  export const getRequestMetadata = (
    req: TaonServerMiddlewareInterceptOptions['req'],
  ): { userAgent?: string; ip?: string; deviceName?: string } => {
    //#region @websqlFunc
    const header = req.headers?.['user-agent'];
    const userAgent =
      typeof header === 'string' ? header.slice(0, 4096) : undefined;

    // Express applies trust-proxy; the Worker adapter resolves the edge IP.
    const ip = req.ip || req.socket?.remoteAddress;

    const browsers = [
      ['Edg/', 'Edge'],
      ['OPR/', 'Opera'],
      ['Chrome/', 'Chrome'],
      ['Firefox/', 'Firefox'],
      ['Safari/', 'Safari'],
    ];

    const systems = [
      ['Android', 'Android'],
      ['iPhone|iPad', 'iOS'],
      ['Windows', 'Windows'],
      ['Macintosh', 'macOS'],
      ['Linux', 'Linux'],
    ];

    const browser = browsers.find(([pattern]) =>
      userAgent?.includes(pattern),
    )?.[1];

    const system = systems.find(([pattern]) =>
      new RegExp(pattern).test(userAgent || ''),
    )?.[1];

    return {
      userAgent,
      ip,
      deviceName: [browser, system].filter(Boolean).join(' / ') || undefined,
    };
    //#endregion
  };
  //#endregion

  export class GoogleAuthError extends Error {
    constructor(
      readonly stage: SocialAuthStage,
      readonly reason: string,
      readonly httpStatus?: number,
    ) {
      super(`${stage}: ${reason}`);
      this.name = 'GoogleAuthError';
    }
  }

  interface GoogleTokenResponse {
    id_token?: unknown;
    error?: unknown;
  }

  interface GoogleIdTokenPayload {
    iss: string;
    aud: string | string[];
    sub: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
    exp: number;
    iat: number;
  }

  interface GoogleJwk extends JsonWebKey {
    kid?: string;
  }

  const knownTokenExchangeErrors = new Set([
    'invalid_grant',
    'invalid_client',
    'invalid_request',
    'redirect_uri_mismatch',
    'unauthorized_client',
    'unsupported_grant_type',
    'temporarily_unavailable',
  ]);

  //#region helpers / run google auth step
  async function runGoogleAuthStep<T>(
    stage: SocialAuthStage,
    reason: string,
    run: () => T | Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch {
      throw new GoogleAuthError(stage, reason);
    }
  }
  //#endregion

  //#region verify google authorization code
  export async function verifyGoogleAuthorizationCode(
    clientId: string | undefined,
    clientSecret: string | undefined,
    code: string | undefined,
    platform: SocialAuthPlatform = 'web',
  ) {
    //#region @websqlFunc
    if (!clientId) {
      throw new GoogleAuthError('configuration', 'missing_client_id');
    }

    if (!clientSecret) {
      throw new GoogleAuthError('configuration', 'missing_client_secret');
    }

    if (typeof code !== 'string' || !code.trim()) {
      throw new GoogleAuthError('token_exchange', 'missing_authorization_code');
    }

    if (!['web', 'android', 'ios'].includes(platform)) {
      throw new GoogleAuthError('configuration', 'invalid_platform');
    }

    const redirectUri = platform === 'web' ? 'postmessage' : '';

    const tokenResponse = await runGoogleAuthStep(
      'token_exchange',
      'request_failed',
      () =>
        fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            grant_type: 'authorization_code',
            redirect_uri: redirectUri,
          }),
        }),
    );

    // Keep the rest of your existing implementation unchanged.
    let tokens: GoogleTokenResponse | null;
    try {
      tokens = (await tokenResponse.json()) as GoogleTokenResponse | null;
    } catch {
      throw new GoogleAuthError(
        'token_response',
        'invalid_json',
        tokenResponse.status,
      );
    }

    if (!tokenResponse.ok) {
      const error = tokens?.error;
      const reason =
        typeof error === 'string' && knownTokenExchangeErrors.has(error)
          ? error
          : 'request_rejected';

      throw new GoogleAuthError('token_exchange', reason, tokenResponse.status);
    }

    if (typeof tokens?.id_token !== 'string' || !tokens.id_token) {
      throw new GoogleAuthError(
        'token_response',
        'missing_id_token',
        tokenResponse.status,
      );
    }

    const payload = await verifyGoogleIdToken(tokens.id_token, clientId);

    if (typeof payload.sub !== 'string' || !payload.sub) {
      throw new GoogleAuthError('identity_claims', 'missing_subject');
    }

    if (typeof payload.email !== 'string' || !payload.email) {
      throw new GoogleAuthError('identity_claims', 'missing_email');
    }

    if (payload.email_verified !== true) {
      throw new GoogleAuthError('identity_claims', 'email_not_verified');
    }

    return {
      sub: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified,
      name: payload.name,
      picture: payload.picture,
    };
    //#endregion
  }
  //#endregion

  //#region verify google id token
  async function verifyGoogleIdToken(
    idToken: string,
    expectedAudience: string,
  ): Promise<GoogleIdTokenPayload> {
    const [encodedHeader, encodedPayload, encodedSignature, extraPart] =
      idToken.split('.');

    if (
      !encodedHeader ||
      !encodedPayload ||
      !encodedSignature ||
      extraPart !== undefined
    ) {
      throw new GoogleAuthError('id_token_header', 'malformed_token');
    }

    const header = await runGoogleAuthStep(
      'id_token_header',
      'invalid_header',
      () =>
        JSON.parse(decodeBase64UrlToString(encodedHeader)) as {
          alg?: unknown;
          kid?: unknown;
        } | null,
    );

    if (header?.alg !== 'RS256') {
      throw new GoogleAuthError('id_token_header', 'unsupported_algorithm');
    }

    if (typeof header.kid !== 'string' || !header.kid) {
      throw new GoogleAuthError('id_token_header', 'missing_key_id');
    }

    const jwksResponse = await runGoogleAuthStep(
      'signing_keys',
      'request_failed',
      () => fetch('https://www.googleapis.com/oauth2/v3/certs'),
    );

    if (!jwksResponse.ok) {
      throw new GoogleAuthError(
        'signing_keys',
        'request_rejected',
        jwksResponse.status,
      );
    }

    const jwks = await runGoogleAuthStep(
      'signing_keys',
      'invalid_json',
      async () => (await jwksResponse.json()) as { keys?: GoogleJwk[] } | null,
    );

    if (!Array.isArray(jwks?.keys)) {
      throw new GoogleAuthError('signing_keys', 'invalid_key_set');
    }

    const jwk = jwks.keys.find(key => key?.kid === header.kid);

    if (!jwk) {
      throw new GoogleAuthError('signing_keys', 'key_not_found');
    }

    const publicKey = await runGoogleAuthStep(
      'signing_keys',
      'key_import_failed',
      () =>
        crypto.subtle.importKey(
          'jwk',
          jwk,
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
          false,
          ['verify'],
        ),
    );

    const signedData = new TextEncoder().encode(
      `${encodedHeader}.${encodedPayload}`,
    );

    const signature = await runGoogleAuthStep(
      'id_token_signature',
      'invalid_encoding',
      () => decodeBase64UrlToBytes(encodedSignature),
    );

    const validSignature = await runGoogleAuthStep(
      'id_token_signature',
      'verification_failed',
      () =>
        crypto.subtle.verify(
          'RSASSA-PKCS1-v1_5',
          publicKey,
          signature,
          signedData,
        ),
    );

    if (!validSignature) {
      throw new GoogleAuthError('id_token_signature', 'invalid_signature');
    }

    const payload = await runGoogleAuthStep(
      'id_token_claims',
      'invalid_payload',
      () =>
        JSON.parse(
          decodeBase64UrlToString(encodedPayload),
        ) as GoogleIdTokenPayload | null,
    );

    if (
      payload?.iss !== 'https://accounts.google.com' &&
      payload?.iss !== 'accounts.google.com'
    ) {
      throw new GoogleAuthError('id_token_claims', 'invalid_issuer');
    }

    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];

    if (!audiences.includes(expectedAudience)) {
      throw new GoogleAuthError('id_token_claims', 'audience_mismatch');
    }

    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      throw new GoogleAuthError('id_token_claims', 'invalid_expiration');
    }

    if (payload.exp <= Math.floor(Date.now() / 1000)) {
      throw new GoogleAuthError('id_token_claims', 'token_expired');
    }

    return payload;
  }
  //#endregion

  //#region apple
  export class AppleAuthError extends Error {
    constructor(
      readonly stage: SocialAuthStage,
      readonly reason: string,
      readonly httpStatus?: number,
    ) {
      super(`${stage}: ${reason}`);
      this.name = 'AppleAuthError';
    }
  }

  interface AppleIdTokenPayload {
    iss?: unknown;
    aud?: unknown;
    sub?: unknown;
    nonce?: unknown;
    email?: unknown;
    email_verified?: unknown;
    is_private_email?: unknown;
    exp?: unknown;
  }

  /**
   * Accepts only real booleans and the strings 'true' / 'false'.
   */
  //#region parse boolean claim
  export function parseBooleanClaim(value: unknown): boolean {
    return value === true || value === 'true';
  }
  //#endregion

  const APPLE_ISSUER = 'https://appleid.apple.com';
  const APPLE_AUDIENCE = 'https://appleid.apple.com';
  const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
  const APPLE_PRIVATE_RELAY_DOMAIN = '@privaterelay.appleid.com';

  //#region verify apple identity token
  export async function verifyAppleIdentityToken(
    idToken: string | undefined,
    expectedAudience: string | undefined,
  ) {
    //#region @websqlFunc
    if (!expectedAudience) {
      throw new AppleAuthError('configuration', 'missing_client_id');
    }

    if (typeof idToken !== 'string' || !idToken.trim()) {
      throw new AppleAuthError('id_token_header', 'missing_identity_token');
    }

    const fail = (stage: SocialAuthStage, reason: string) =>
      new AppleAuthError(stage, reason);

    const payload = (await verifyRs256Jwt(
      idToken,
      'https://appleid.apple.com/auth/keys',
      fail,
    )) as AppleIdTokenPayload;

    console.info('[AppleDiag] signature verified', {
      issuerMatches: payload.iss === APPLE_ISSUER,
      audienceMatches: payload.aud === expectedAudience,
      unexpired:
        typeof payload.exp === 'number' &&
        payload.exp > Math.floor(Date.now() / 1000),
      hasSubject: typeof payload.sub === 'string' && !!payload.sub,
      hasNonce: typeof payload.nonce === 'string' && !!payload.nonce,
    });

    if (payload.iss !== APPLE_ISSUER) {
      throw new AppleAuthError('id_token_claims', 'invalid_issuer');
    }

    if (payload.aud !== expectedAudience) {
      throw new AppleAuthError('id_token_claims', 'audience_mismatch');
    }

    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      throw new AppleAuthError('id_token_claims', 'invalid_expiration');
    }

    if (payload.exp <= Math.floor(Date.now() / 1000)) {
      throw new AppleAuthError('id_token_claims', 'token_expired');
    }

    if (typeof payload.sub !== 'string' || !payload.sub) {
      throw new AppleAuthError('identity_claims', 'missing_subject');
    }

    if (typeof payload.nonce !== 'string' || !payload.nonce) {
      throw new AppleAuthError('id_token_claims', 'missing_nonce');
    }

    const email =
      typeof payload.email === 'string' && payload.email.trim()
        ? payload.email.trim()
        : undefined;

    return {
      sub: payload.sub,
      nonce: payload.nonce,
      email,
      emailVerified: !!email && parseBooleanClaim(payload.email_verified),
      isPrivateEmail:
        parseBooleanClaim(payload.is_private_email) ||
        isApplePrivateRelayEmail(email),
    };
    //#endregion
  }
  //#endregion

  //#region get apple token nonce
  export async function getAppleTokenNonce(idToken: string | undefined) {
    //#region @websqlFunc
    console.info('[AppleDiag] token structure', {
      isString: typeof idToken === 'string',
      withinLimit: typeof idToken === 'string' && idToken.length <= 16_384,
      threeParts:
        typeof idToken === 'string' && idToken.split('.').length === 3,
    });
    if (
      typeof idToken !== 'string' ||
      idToken.length > 16_384 ||
      idToken.split('.').length !== 3
    ) {
      return undefined;
    }
    const payloadPart = idToken.split('.')[1];
    if (!payloadPart) {
      return undefined;
    }
    try {
      const payload = JSON.parse(decodeBase64UrlToString(payloadPart)) as {
        nonce?: unknown;
      };
      console.info('[AppleDiag] unverified nonce lookup', {
        present: typeof payload?.nonce === 'string' && !!payload.nonce,
        hex64:
          typeof payload?.nonce === 'string' &&
          /^[0-9a-f]{64}$/i.test(payload.nonce),
      });
      return typeof payload?.nonce === 'string' ? payload.nonce : undefined;
    } catch {
      console.warn('[AppleDiag] token payload decode failed');
      return undefined;
    }
    //#endregion
  }
  //#endregion

  //#region is apple private relay email
  export function isApplePrivateRelayEmail(email?: string): boolean {
    return (
      typeof email === 'string' &&
      email.trim().toLowerCase().endsWith(APPLE_PRIVATE_RELAY_DOMAIN)
    );
  }
  //#endregion

  //#region create apple client secret
  export async function createAppleClientSecret(options: {
    teamId?: string;
    keyId?: string;
    clientId?: string;
    privateKey?: string;
  }): Promise<string> {
    //#region @websqlFunc
    const { teamId, keyId, clientId, privateKey } = options;
    if (!teamId || !keyId || !clientId || !privateKey) {
      throw new AppleAuthError('configuration', 'missing_client_secret_config');
    }

    let pem: string = privateKey;
    if (typeof pem !== 'string') {
      throw new AppleAuthError('configuration', 'invalid_private_key');
    }
    const encodedKey = pem
      .replace(/-----BEGIN PRIVATE KEY-----/g, '')
      .replace(/-----END PRIVATE KEY-----/g, '')
      .replace(/\s/g, '');

    if (!encodedKey) {
      throw new AppleAuthError('configuration', 'invalid_private_key');
    }

    let signingKey: CryptoKey;
    try {
      signingKey = await crypto.subtle.importKey(
        'pkcs8',
        decodeBase64UrlToBytes(
          encodedKey.replace(/\+/g, '-').replace(/\//g, '_'),
        ),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
    } catch {
      throw new AppleAuthError('configuration', 'invalid_private_key');
    }

    const issuedAt = Math.floor(Date.now() / 1000);
    const header = encodeBase64Url(
      JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }),
    );
    const payload = encodeBase64Url(
      JSON.stringify({
        iss: teamId,
        iat: issuedAt,
        exp: issuedAt + 5 * 60,
        aud: APPLE_AUDIENCE,
        sub: clientId,
      }),
    );
    const unsigned = `${header}.${payload}`;

    try {
      const signature = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        signingKey,
        new TextEncoder().encode(unsigned),
      );
      return `${unsigned}.${encodeBase64Url(new Uint8Array(signature))}`;
    } catch {
      throw new AppleAuthError('configuration', 'client_secret_sign_failed');
    }
    //#endregion
  }
  //#endregion

  //#region exchange apple authorization code
  export async function exchangeAppleAuthorizationCode(options: {
    code?: string;
    clientId?: string;
    redirectUri?: string;
    teamId?: string;
    keyId?: string;
    privateKey?: string;
  }): Promise<string> {
    //#region @websqlFunc
    const { code, clientId, redirectUri } = options;
    if (!clientId || !redirectUri) {
      throw new AppleAuthError('configuration', 'missing_code_exchange_config');
    }
    if (typeof code !== 'string' || !code.trim() || code.length > 8192) {
      throw new AppleAuthError('token_exchange', 'invalid_authorization_code');
    }

    const clientSecret = await createAppleClientSecret(options);
    let response: Response;
    try {
      response = await fetch(APPLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }),
      });
    } catch {
      throw new AppleAuthError('token_exchange', 'request_failed');
    }

    let tokenResponse: { id_token?: unknown; error?: unknown } | null;
    try {
      tokenResponse = (await response.json()) as {
        id_token?: unknown;
        error?: unknown;
      } | null;
    } catch {
      throw new AppleAuthError(
        'token_response',
        'invalid_json',
        response.status,
      );
    }

    if (!response.ok) {
      const acceptedErrors = new Set([
        'invalid_request',
        'invalid_client',
        'invalid_grant',
        'unauthorized_client',
        'unsupported_grant_type',
      ]);
      const reason =
        typeof tokenResponse?.error === 'string' &&
        acceptedErrors.has(tokenResponse.error)
          ? tokenResponse.error
          : 'request_rejected';
      throw new AppleAuthError('token_exchange', reason, response.status);
    }

    if (
      typeof tokenResponse?.id_token !== 'string' ||
      !tokenResponse.id_token
    ) {
      throw new AppleAuthError(
        'token_response',
        'missing_id_token',
        response.status,
      );
    }
    return tokenResponse.id_token;
    //#endregion
  }
  //#endregion

  //#region helpers / verify rs256 jwt
  async function verifyRs256Jwt(
    token: string,
    jwksUrl: string,
    fail: (stage: SocialAuthStage, reason: string) => Error,
  ): Promise<Record<string, unknown>> {
    const [encodedHeader, encodedPayload, encodedSignature, extraPart] =
      token.split('.');

    if (
      !encodedHeader ||
      !encodedPayload ||
      !encodedSignature ||
      extraPart !== undefined
    ) {
      throw fail('id_token_header', 'malformed_token');
    }

    let header: { alg?: unknown; kid?: unknown } | null;
    try {
      header = JSON.parse(decodeBase64UrlToString(encodedHeader));
    } catch {
      throw fail('id_token_header', 'invalid_header');
    }

    if (header?.alg !== 'RS256') {
      throw fail('id_token_header', 'unsupported_algorithm');
    }

    if (typeof header.kid !== 'string' || !header.kid) {
      throw fail('id_token_header', 'missing_key_id');
    }

    let response: Response;
    try {
      response = await fetch(jwksUrl);
    } catch {
      throw fail('signing_keys', 'request_failed');
    }

    if (!response.ok) {
      throw fail('signing_keys', 'request_rejected');
    }

    let jwks: { keys?: GoogleJwk[] } | null;
    try {
      jwks = (await response.json()) as { keys?: GoogleJwk[] } | null;
    } catch {
      throw fail('signing_keys', 'invalid_json');
    }

    if (!Array.isArray(jwks?.keys)) {
      throw fail('signing_keys', 'invalid_key_set');
    }

    const jwk = jwks.keys.find(key => key?.kid === header.kid);

    if (!jwk) {
      throw fail('signing_keys', 'key_not_found');
    }

    let validSignature: boolean;
    try {
      const publicKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      validSignature = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        publicKey,
        decodeBase64UrlToBytes(encodedSignature),
        new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
      );
    } catch {
      throw fail('id_token_signature', 'verification_failed');
    }

    if (!validSignature) {
      throw fail('id_token_signature', 'invalid_signature');
    }

    try {
      const payload = JSON.parse(decodeBase64UrlToString(encodedPayload));
      if (!payload || typeof payload !== 'object') {
        throw new Error();
      }
      return payload;
    } catch {
      throw fail('id_token_claims', 'invalid_payload');
    }
  }
  //#endregion
  //#endregion

  //#region base64 url
  function decodeBase64UrlToBytes(input: string) {
    const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(base64 + padding);
    const bytes = new Uint8Array(binary.length);

    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }

    return bytes;
  }

  //#region helpers / encode base64 url
  function encodeBase64Url(input: string | Uint8Array): string {
    const bytes =
      typeof input === 'string' ? new TextEncoder().encode(input) : input;
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }
  //#endregion

  //#region helpers / decode base64 url to string
  function decodeBase64UrlToString(input: string): string {
    return new TextDecoder().decode(decodeBase64UrlToBytes(input));
  }
  //#endregion
  //#endregion
}
