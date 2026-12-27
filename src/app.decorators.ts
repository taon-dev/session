import { TaonSessionProvider } from '@taon-dev/session/src';
import { TaonProvider } from 'taon/src';

import { DEFAULT_EMAIL } from './app.constants';

//#region taon sesssion providers decorator
@TaonProvider({
  className: 'TaonSessionProvider',
})
export class TaonSessionProviderOverride extends TaonSessionProvider {
  constructor() {
    super();
  }

  async _() {
    console.log('helo world!!!!!!!!!!!');
    this.socialLogin.google.enabled = true;
    this.socialLogin.google.googleClientId =
      await ENV_ANGULAR_NODE_APP.config.GOOGLE_LOGIN_CLIENT_ID;

    // const appleLoginServiceId =
    //   await ENV_ANGULAR_NODE_APP.config.APPLE_LOGIN_CLIENT_ID;

    // const appleLoginBundleId =
    //   await ENV_ANGULAR_NODE_APP.config.APPLE_LOGIN_CLIENT_ID_CAPACITOR_IOS;

    // this.socialLogin.apple.appleLoginServiceId = appleLoginServiceId;
    // this.socialLogin.apple.appleLoginBundleId =
    //   appleLoginBundleId;
    // this.socialLogin.apple.appleRedirectUri =
    //   await ENV_ANGULAR_NODE_APP.config.APPLE_LOGIN_REDIRECT_URI;
    // this.socialLogin.apple.enabled = !!(
    //   appleLoginServiceId || appleLoginBundleId
    // );

    this.login.defaultEmail = DEFAULT_EMAIL;
    // TODO @REMOVE_THIS this is waiting for emails implementation
    this.linkSocialAccountEmail = true;
    this.administratorsEmails = ['darekf77@gmail.com'];

    //#region @backend
    const googleSecret =
      await ENV_ANGULAR_NODE_APP.config.GOOGLE_LOGIN_SECRET();
    this.socialLogin.google.googleSecret = googleSecret;

    this.superUsersEmails = [
      DEFAULT_EMAIL,
      ...(await ENV_ANGULAR_NODE_APP.config.TAON_SESSION_SUPER_USERS()).split(
        ',',
      ),
    ];

    console.log('active super users', this.superUsersEmails);

    this.cookies.ACCESS_TOKEN_SECRET =
      await ENV_ANGULAR_NODE_APP.config.ACCESS_TOKEN_SECRET();

    this.cookies.REFRESH_TOKEN_SECRET =
      await ENV_ANGULAR_NODE_APP.config.REFRESH_TOKEN_SECRET();
    //#endregion

    console.log('is localhost ', this.isLocalhost);

    if (this.isLocalhost) {
      this.login.diableLoginByEmail = false;
    } else {
      this.login.diableLoginByEmail = true;
    }

    await super._();
  }
}
//#endregion
