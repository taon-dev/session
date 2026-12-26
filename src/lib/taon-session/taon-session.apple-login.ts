import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser'; // @browser
import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';

import {
  AppleAuthTransactionResponse,
  SocialAuthPlatform,
  TaonLoginData,
} from './taon-session.models';
import type { TaonSessionSocialLoginConfig } from './taon-session.provider';

interface AppleWebAuthorization {
  authorization?: {
    code?: string;
    id_token?: string;
    state?: string;
  };
}

type AppleClientConfig = Pick<
  TaonSessionSocialLoginConfig['apple'],
  'enabled' | 'appleClientId' | 'appleClientIdCapacitoriOS' | 'appleRedirectUri'
>;

declare global {
  interface Window {
    AppleID?: {
      auth: {
        init(options: {
          clientId: string;
          scope: string;
          redirectURI: string;
          state: string;
          nonce: string;
          usePopup: boolean;
        }): void;
        signIn(): Promise<AppleWebAuthorization>;
      };
    };
  }
}

let appleInit: Promise<void> | undefined;
let appleWebSdk: Promise<void> | undefined;

export function isAppleLoginAvailable(
  apple: AppleClientConfig | undefined,
): boolean {
  if (!apple?.enabled) {
    return false;
  }
  const platform = Capacitor.getPlatform();
  if (platform === 'ios') {
    return !!apple.appleClientIdCapacitoriOS;
  }
  return (
    (platform === 'web' || platform === 'android') &&
    !!apple.appleClientId &&
    !!apple.appleRedirectUri
  );
}

export function isAppleLoginCancelled(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { code?: unknown; message?: unknown };
  const code =
    typeof candidate.code === 'string' ? candidate.code.toLowerCase() : '';
  const message =
    typeof candidate.message === 'string'
      ? candidate.message.toLowerCase()
      : '';
  return /cancel|popup_closed|user_cancelled|1001/.test(`${code} ${message}`);
}

export async function requestAppleAuthentication(
  apple: AppleClientConfig,
  transaction: AppleAuthTransactionResponse,
): Promise<TaonLoginData> {
  const platform = getSocialAuthPlatform();
  if (platform === 'ios') {
    return requestNativeAppleIdentityToken(apple, transaction.nonce);
  }
  if (platform === 'web') {
    return requestWebAppleAuthorization(apple, transaction);
  }
  if (platform === 'android') {
    return requestAndroidAppleHandoff(transaction);
  }
  throw new Error('Apple sign-in is not available on this platform.');
}

export function getSocialAuthPlatform(): SocialAuthPlatform {
  const platform = Capacitor.getPlatform();
  if (platform === 'web' || platform === 'ios' || platform === 'android') {
    return platform;
  }
  throw new Error('Apple sign-in is not available on this platform.');
}

async function requestNativeAppleIdentityToken(
  apple: AppleClientConfig,
  nonce: string,
): Promise<TaonLoginData> {
  appleInit ??= SocialLogin.initialize({
    apple: {
      clientId: apple.appleClientIdCapacitoriOS,
      redirectUrl: '',
    },
  }).catch(error => {
    appleInit = undefined;
    throw error;
  });
  await appleInit;

  const { result } = await SocialLogin.login({
    provider: 'apple',
    options: {
      scopes: ['email'],
      nonce,
    },
  });
  if (!result.idToken) {
    throw new Error('Apple sign-in did not return an identity token.');
  }
  return {
    appleIdToken: result.idToken,
    applePlatform: 'ios',
  };
}

async function requestWebAppleAuthorization(
  apple: AppleClientConfig,
  transaction: AppleAuthTransactionResponse,
): Promise<TaonLoginData> {
  if (!apple.appleClientId || !apple.appleRedirectUri) {
    throw new Error('Apple web sign-in is not configured.');
  }
  await loadAppleWebSdk();
  window.AppleID!.auth.init({
    clientId: apple.appleClientId,
    scope: 'email',
    redirectURI: apple.appleRedirectUri,
    state: transaction.state,
    nonce: transaction.nonce,
    usePopup: true,
  });
  const result = await window.AppleID!.auth.signIn();
  const authorization = result.authorization;
  if (!authorization?.code || authorization.state !== transaction.state) {
    throw new Error('Apple web authorization response was invalid.');
  }
  return {
    appleAuthorizationCode: authorization.code,
    appleIdToken: authorization.id_token,
    appleState: authorization.state,
    applePlatform: 'web',
  };
}

function loadAppleWebSdk(): Promise<void> {
  if (window.AppleID) {
    return Promise.resolve();
  }
  appleWebSdk ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src =
      'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      appleWebSdk = undefined;
      reject(new Error('Unable to load Apple sign-in.'));
    };
    document.head.appendChild(script);
  });
  return appleWebSdk;
}

async function requestAndroidAppleHandoff(
  transaction: AppleAuthTransactionResponse,
): Promise<TaonLoginData> {
  if (!transaction.authorizationUrl || !transaction.appReturnUri) {
    throw new Error('Apple Android sign-in is not configured.');
  }
  const expectedReturnUri = new URL(transaction.appReturnUri);
  const appScheme = expectedReturnUri.protocol;
  const returnUrl = await new Promise<string>((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let appListener: Awaited<ReturnType<typeof App.addListener>> | undefined;

    const finish = (error?: Error, url?: string) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      void appListener?.remove();
      if (error) reject(error);
      else resolve(url!);
    };

    void (async () => {
      appListener = await App.addListener('appUrlOpen', event => {
        try {
          const url = new URL(event.url);
          if (
            url.protocol !== appScheme ||
            url.hostname !== expectedReturnUri.hostname ||
            url.pathname !== expectedReturnUri.pathname
          ) {
            return;
          }
          if (url.searchParams.has('cancelled')) {
            finish(new Error('Apple sign-in was cancelled.'));
            return;
          }
          if (url.searchParams.get('handoff')) {
            finish(undefined, url.toString());
          }
        } catch {
          finish(new Error('Apple sign-in return URL was invalid.'));
        }
      });
      timeout = setTimeout(
        () => finish(new Error('Apple sign-in timed out.')),
        2 * 60 * 1000,
      );
      try {
        await Browser.open({ url: transaction.authorizationUrl! });
      } catch {
        finish(new Error('Unable to open Apple sign-in.'));
      }
    })().catch(() => finish(new Error('Unable to start Apple sign-in.')));
  });
  const handoffCode = new URL(returnUrl).searchParams.get('handoff');
  if (!handoffCode) {
    throw new Error('Apple sign-in did not return a handoff code.');
  }
  return {
    appleHandoffCode: handoffCode,
    applePlatform: 'android',
  };
}
