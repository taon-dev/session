//#region @backend
const APPLE_ISSUER = 'https://appleid.apple.com';

export interface AppleCredentials {
  appleClientId: string;
  appleTeamId: string;
  appleKeyId: string;
  applePrivateKey: string;
}

interface AppleSigningKey extends JsonWebKey {
  kid?: string;
}

export interface AppleIdentity {
  sub: string;
  email: string;
  emailVerified: true;
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    throw new Error('Invalid base64url encoding');
  }
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function encodeJson(value: object): string {
  return encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function parseJson(value: string): unknown {
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64Url(value)),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function createAppleClientSecret(
  credentials: AppleCredentials,
): Promise<string> {
  const { appleClientId, appleTeamId, appleKeyId, applePrivateKey } =
    credentials;
  if (
    ![appleClientId, appleTeamId, appleKeyId, applePrivateKey].every(
      value => typeof value === 'string' && value.trim().length > 0,
    )
  ) {
    throw new Error('Apple authentication is not configured');
  }
  const pem = applePrivateKey.replace(/\\n/g, '\n').trim();
  const match =
    /^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)\s*-----END PRIVATE KEY-----$/.exec(
      pem,
    );
  if (!match) {
    throw new Error('Invalid Apple private key');
  }
  const binary = atob(match[1].replace(/\s/g, ''));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    Uint8Array.from(binary, char => char.charCodeAt(0)),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const content = `${encodeJson({ alg: 'ES256', kid: appleKeyId })}.${encodeJson(
    {
      iss: appleTeamId,
      sub: appleClientId,
      aud: APPLE_ISSUER,
      iat: now,
      exp: now + 3600,
    },
  )}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(content),
  );
  return `${content}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function verifyAppleIdToken(
  token: string,
  clientId: string,
  nonce: string,
): Promise<AppleIdentity> {
  if (!clientId || !nonce || typeof token !== 'string') {
    throw new Error('Invalid Apple authentication');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Apple ID token');
  }
  const header = parseJson(parts[0]);
  if (
    !isRecord(header) ||
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    !header.kid
  ) {
    throw new Error('Invalid Apple ID token header');
  }
  const response = await fetch(`${APPLE_ISSUER}/auth/keys`);
  if (!response.ok) {
    throw new Error('Unable to fetch Apple signing keys');
  }
  const keySet: unknown = await response.json();
  if (!isRecord(keySet) || !Array.isArray(keySet.keys)) {
    throw new Error('Invalid Apple signing keys');
  }
  const matches = keySet.keys.filter(
    (key: AppleSigningKey) =>
      key?.kid === header.kid &&
      key.kty === 'RSA' &&
      (!key.alg || key.alg === 'RS256') &&
      (!key.use || key.use === 'sig'),
  );
  if (matches.length !== 1) {
    throw new Error('Apple signing key not found');
  }
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    matches[0],
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    decodeBase64Url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) {
    throw new Error('Invalid Apple ID token signature');
  }
  const claims = parseJson(parts[1]);
  if (
    !isRecord(claims) ||
    claims.iss !== APPLE_ISSUER ||
    claims.aud !== clientId ||
    typeof claims.exp !== 'number' ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= Math.floor(Date.now() / 1000) ||
    claims.nonce !== nonce ||
    typeof claims.sub !== 'string' ||
    !claims.sub.trim() ||
    claims.sub.length > 500
  ) {
    throw new Error('Invalid Apple ID token claims');
  }
  const email =
    typeof claims.email === 'string' && claims.email.trim()
      ? claims.email.trim()
      : undefined;
  const emailVerified =
    claims.email_verified === true || claims.email_verified === 'true';
  if (!email || email.length > 500 || !emailVerified) {
    throw new Error('Apple ID token must include a verified email');
  }
  return { sub: claims.sub, email, emailVerified: true };
}

export async function exchangeAppleCode(
  credentials: AppleCredentials,
  code: string,
  redirectUri: string,
  nonce: string,
): Promise<AppleIdentity> {
  if (typeof code !== 'string' || !code.trim() || code.length > 4096) {
    throw new Error('Invalid Apple authorization code');
  }
  const clientSecret = await createAppleClientSecret(credentials);
  const response = await fetch(`${APPLE_ISSUER}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: credentials.appleClientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });
  if (!response.ok) {
    throw new Error('Apple authorization code exchange failed');
  }
  const result: unknown = await response.json();
  if (!isRecord(result) || typeof result.id_token !== 'string') {
    throw new Error('Apple token response is invalid');
  }
  return verifyAppleIdToken(result.id_token, credentials.appleClientId, nonce);
}
//#endregion
