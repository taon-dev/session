import { Translation } from '@taon-dev/i18n/src';
import { Taon } from 'taon/src';

const t = Translation.for(Taon.__FILE_RELATIVE_PATH, Taon.LANG_IMPORT_MAP);

export const TaonSessionEntityClassName = 'TaonSessionEntity';

export interface TaonSessionAndSessionButtonCommon {
  activeSessionInstanceId: string;
}

export type SocialAuthPlatform = 'web' | 'android' | 'ios';

/** @deprecated Use SocialAuthPlatform. */
export type GoogleAuthPlatform = SocialAuthPlatform;

export type SocialAuthStage =
  | 'configuration'
  | 'token_exchange'
  | 'token_response'
  | 'id_token_header'
  | 'signing_keys'
  | 'id_token_signature'
  | 'id_token_claims'
  | 'identity_claims';

export type AppleAuthOperation = 'login' | 'connect';

export interface AppleAuthTransactionResponse {
  nonce: string;
  state: string;
  clientId: string;
  redirectUri?: string;
  authorizationUrl?: string;
  appReturnUri?: string;
}

export interface TaonLoginData {
  email?: string;
  password?: string;
  googleCode?: string;
  googlePlatform?: SocialAuthPlatform;
  appleIdToken?: string;
  appleAuthorizationCode?: string;
  appleState?: string;
  appleHandoffCode?: string;
  applePlatform?: SocialAuthPlatform;
}

export interface AppleAuthorizationCallback {
  code?: string;
  state?: string;
  error?: string;
}

export interface GoogleCodeResponse {
  code?: string;
  error?: string;
  error_description?: string;
}

export enum TaonSessionState {
  LOADING_INITIAL_AUTH_INFO = 'LOADING_INITIAL_AUTH_INFO',
  LOGIN_OR_REGISTER = 'LOGIN_OR_REGISTER',
  ENTER_PASSWORD = 'ENTER_PASSWORD',
  ENTER_REGISTRATION_PASSWORDS = 'ENTER_REGISTRATION_PASSWORDS',
  LOADING_AUTH = 'LOADING_AUTH',
  LOADING_CHECK_USER_EMAIL_EXISTS = 'LOADING_CHECK_USER_EMAIL_EXISTS',
  LOADING_CREATING_USER = 'LOADING_CREATING_USER',
  LOADING_LOGOUT_INFO = 'LOADING_LOGOUT_INFO',
  TWO_FA_EMAIL = 'TWO_FA_EMAIL',
  TWO_FA_SMS = 'TWO_FA_SMS',
  TWO_FA_AUTHENTICATOR = 'TWO_FA_AUTHENTICATOR',
  LOGIN_SUCCESS = 'LOGIN_SUCCESS',
  PROFILE_INFO = 'PROFILE_INFO',
  PASSWORD_CHANGE = 'PASSWORD_CHANGE',
  AVATAR_CHANGE = 'AVATAR_CHANGE',
}

export enum TaonLoginErrors {
  INVALID_PASSWORD = 'INVALID_PASSWORD',
  INVALID_SOCIAL_LOGIN = 'INVALID_SOCIAL_LOGIN',
  PASSWORDS_DO_NOT_MATCH = 'PASSWORDS_DO_NOT_MATCH',
  INACTIVE_ACCOUNT = 'INACTIVE_ACCOUNT',
  INACTIVE_ACCOUNT_FOR_PERIOD = 'INACTIVE_ACCOUNT_FOR_PERIOD',
}

export const TaonErorsMap = new Map([
  [TaonLoginErrors.INVALID_PASSWORD, t.signal.gettext('Invalid Password')],
  [
    TaonLoginErrors.INVALID_SOCIAL_LOGIN,
    t.signal.gettext('Unable to log in with a social account.'),
  ],
  [
    TaonLoginErrors.PASSWORDS_DO_NOT_MATCH,
    t.signal.gettext('Passwords do not match each other'),
  ],
]);
