//#region imports
import { A11yModule } from '@angular/cdk/a11y';
import { AsyncPipe, CommonModule, JsonPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  AfterViewInit,
  Input,
  ViewChild,
  OnInit,
  OnDestroy,
  ElementRef,
  forwardRef,
  output,
  Injector,
} from '@angular/core';
import {
  ReactiveFormsModule,
  FormsModule,
  FormGroup,
  FormControl,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router, RouterOutlet } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';
import { MtxLoaderModule } from '@ng-matero/extensions/loader';
import { Translation, TranslateDirective } from '@taon-dev/i18n/src';
import { walk } from 'lodash-walk-object/src';
import { firstValueFrom, Subscription, take } from 'rxjs';
import { Taon } from 'taon/src';
import {
  TaonSlideContentContentChildComponent,
  TaonSlideContentComponent,
} from 'taon-ui/src';
import { _ } from 'tnp-core/src';

import { TaonAuthContextEntity } from '../../taon-auth-context/taon-auth-context.entity';
import { TaonProfilePictureComponent } from '../taon-profile/taon-profile-picture';
import { TaonSessionApiService } from '../taon-session.api.service';
import {
  getSocialAuthPlatform,
  isAppleLoginCancelled,
  requestAppleAuthentication,
} from '../taon-session.apple-login';
import { TaonSessionConfigService } from '../taon-session.config.service';
import {
  GoogleCodeResponse,
  TaonErorsMap,
  TaonLoginErrors,
  TaonSessionAndSessionButtonCommon,
  TaonSessionState,
} from '../taon-session.models';
import { TaonSessionConfig } from '../taon-session.provider';
import { TaonSessionStateService } from '../taon-session.state.service';
import { TaonSessionValidator } from '../taon-session.validators';

import { AppleLoginRegisterButtonComponent } from './social-buttons/apple-login-register-button.component';
import { GoogleLoginRegisterButtonComponent } from './social-buttons/google-login-register-button.component';
import { TaonSessionProfileComponent } from './taon-session-profile/taon-session-profile.component';
//#endregion

declare const google: any;

const t = Translation.for(Taon.__FILE_RELATIVE_PATH, Taon.LANG_IMPORT_MAP);

@Component({
  selector: 'taon-session',
  templateUrl: './taon-session.component.html',
  styleUrls: ['./taon-session.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    forwardRef(() => TaonSessionApiService),
    TaonSessionStateService,
    TaonSessionConfigService,
  ],
  imports: [
    //#region imports
    AsyncPipe,
    RouterOutlet,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    JsonPipe,
    CommonModule,
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatDividerModule,
    MatInputModule,
    MatFormFieldModule,
    MatProgressSpinnerModule,
    MatProgressBarModule,
    MtxLoaderModule,
    ReactiveFormsModule,
    FormsModule,
    TranslateDirective,
    TaonSlideContentComponent,
    TaonSlideContentContentChildComponent,
    A11yModule,
    GoogleLoginRegisterButtonComponent,
    AppleLoginRegisterButtonComponent,
    TaonSessionProfileComponent,
    TaonProfilePictureComponent,
    //#endregion
  ],
})
export class TaonSessionComponent implements AfterViewInit, OnInit, OnDestroy {
  //#region fields & getters
  public state: TaonSessionState;

  protected readonly dialogData = inject<TaonSessionAndSessionButtonCommon>(
    MAT_DIALOG_DATA,
    {
      optional: true,
    },
  );

  @Input()
  public config: TaonSessionConfig;

  @ViewChild('emailInput')
  private emailInput?: ElementRef<HTMLInputElement>;

  @ViewChild('passwordInput')
  private passwordInput?: ElementRef<HTMLInputElement>;

  @ViewChild('registrationPasswordInput')
  private registrationPasswordInput?: ElementRef<HTMLInputElement>;

  @ViewChild('slide')
  protected slide!: TaonSlideContentComponent;

  protected readonly t = t.for(this);

  protected readonly TaonSessionState = TaonSessionState;

  protected readonly TaonLoginErrors = TaonLoginErrors;

  protected readonly TaonErorsMap = TaonErorsMap;

  protected emailRegex = /^[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/;

  public activeSessionInstanceId: string;

  protected readonly taonSessionApiService = inject(TaonSessionApiService);

  public taonSessionStateService: TaonSessionStateService = inject(
    TaonSessionStateService,
  );

  protected readonly activateHook = this.dialogData?.activeSessionInstanceId
    ? this.taonSessionStateService.activate({
        from: 'taon-session when in dialog',
        hash: this.dialogData.activeSessionInstanceId,
      })
    : this.taonSessionStateService.activate({
        from: 'taon-session when standalone',
      });

  protected readonly taonSessionConfigService: TaonSessionConfigService =
    inject(TaonSessionConfigService);

  public form = new FormGroup(
    {
      email: new FormControl('', []),
      password: new FormControl('', []),
      passwordRepeat: new FormControl('', []),
      googleCode: new FormControl('', []),
      appleIdToken: new FormControl('', []),
      appleAuthorizationCode: new FormControl('', []),
      appleState: new FormControl('', []),
      appleHandoffCode: new FormControl('', []),
      state: new FormControl(this.taonSessionStateService.currentValue, []),
    },
    {
      validators: [TaonSessionValidator.passwordMatchValidator],
    },
  );

  protected readonly dialogRef = inject(MatDialogRef<TaonSessionComponent>, {
    optional: true,
  });

  protected readonly router = inject(Router);

  isLoggedIn$ = this.taonSessionStateService.isLoggedIn$;

  context$ = this.taonSessionStateService.context$; // TODO @LAST

  public readonly context = output<TaonAuthContextEntity>();

  protected sub = new Subscription();

  protected googleButtonLoaded = false;

  public whenAllowedAnimationMap = new Map<
    TaonSessionState,
    TaonSessionState[]
  >([
    [
      TaonSessionState.LOADING_INITIAL_AUTH_INFO,
      [TaonSessionState.LOGIN_OR_REGISTER],
    ],
    [
      TaonSessionState.LOGIN_OR_REGISTER,
      [
        TaonSessionState.ENTER_PASSWORD,
        TaonSessionState.LOADING_CHECK_USER_EMAIL_EXISTS,
        TaonSessionState.ENTER_REGISTRATION_PASSWORDS,
        TaonSessionState.LOADING_AUTH,
      ],
    ],
    [
      TaonSessionState.LOADING_CHECK_USER_EMAIL_EXISTS,
      [TaonSessionState.ENTER_PASSWORD],
    ],

    [TaonSessionState.LOADING_AUTH, [TaonSessionState.LOGIN_SUCCESS]],
  ]);

  public get isInsideDialog(): boolean {
    return !!this.dialogRef;
  }

  get googleClientId(): string {
    return this.config.socialLogin.google.googleClientId;
  }

  get isAppleLoginAvailable(): boolean {
    return this.config?.socialLogin?.apple?.enabled;
  }

  get microsoftClientId(): string {
    return this.config.socialLogin.microsoft.microsoftClientId;
  }

  get isAnySocialLoginEnabled(): boolean {
    return this.config.socialLogin.isAnySocialLoginEnabled;
  }

  get isMoreThanOneSocialMediaEnable(): boolean {
    return this.config.socialLogin.isMoreThanOneSocialMediaEnable;
  }

  get diableLoginByEmail(): boolean {
    return this.config.login.diableLoginByEmail;
  }

  //#endregion

  constructor() {}

  //#region reload me
  public reloadMe(): void {
    this.taonSessionStateService.refresh();
  }
  //#endregion

  //#region execute action for state

  public executeActionForState(): void {
    if (this.state === TaonSessionState.LOGIN_OR_REGISTER) {
      this.clearEmailBackenErrors();
    }

    this.taonSessionStateService.executeActionForState(this.form);
  }
  //#endregion

  //#region goto
  public goTo(action: TaonSessionState): void {
    this.taonSessionStateService.setState(action);
  }
  //#endregion

  //#region logout
  public logout(): void {
    this.taonSessionStateService.logout(() => {
      this.close();
    });
  }
  //#endregion

  public accountDeleted(): void {
    this.close();
    void this.router.navigateByUrl(this.config?.login?.linkToDashboard || '/');
  }

  //#region close
  protected close(): void {
    if (this.isInsideDialog) {
      this.dialogRef.close();
    }
  }
  //#endregion

  //#region set focus main input
  private focusMainInput(state: TaonSessionState): void {
    switch (state) {
      case TaonSessionState.LOGIN_OR_REGISTER:
        if (!this.config.socialLogin.isAnySocialLoginEnabled) {
          this.emailInput?.nativeElement.focus();
        }
        break;

      case TaonSessionState.ENTER_PASSWORD:
        this.passwordInput?.nativeElement.focus();
        break;

      case TaonSessionState.ENTER_REGISTRATION_PASSWORDS:
        this.registrationPasswordInput?.nativeElement.focus();
        break;

      // later:
      // case TaonSessionState.TWO_FA_AUTHENTICATOR:
      //   this.twoFaInput?.nativeElement.focus();
      //   break;
    }
  }
  //#endregion

  //#region google login

  private googleCodeClient?: any;

  private static nativeGoogleInit?: Promise<void>;

  private nativeGoogleLoginInProgress = false;

  private initGoogleLogin(): void {
    this.googleCodeClient = google.accounts.oauth2.initCodeClient({
      client_id: this.config.socialLogin.google.googleClientId,

      scope: 'openid email profile',

      ux_mode: 'popup',

      callback: async (response: GoogleCodeResponse) => {
        if (response.error) {
          console.error('[google-login]', response.error);
          return;
        }

        if (!response.code) {
          return;
        }

        await this.loginWithGoogleCode(response.code);
      },

      error_callback: () => {
        console.warn('[google-login-popup] Authentication failed');
      },
    });
  }

  private async initNativeGoogleLogin(): Promise<void> {
    const googleConfig = this.config.socialLogin.google;

    TaonSessionComponent.nativeGoogleInit ??= SocialLogin.initialize({
      google: {
        webClientId: googleConfig.googleClientId,

        ...(Capacitor.getPlatform() === 'ios'
          ? {
              iOSClientId: googleConfig.googleIosClientId,
              iOSServerClientId: googleConfig.googleClientId,
            }
          : {}),

        mode: 'offline',
      },
    }).catch(error => {
      TaonSessionComponent.nativeGoogleInit = undefined;
      throw error;
    });

    await TaonSessionComponent.nativeGoogleInit;
  }

  private async loginWithGoogleNative(): Promise<void> {
    if (this.nativeGoogleLoginInProgress) {
      return;
    }

    this.nativeGoogleLoginInProgress = true;

    try {
      await this.initNativeGoogleLogin();

      const { result } = await SocialLogin.login({
        provider: 'google',
        options: {
          scopes: ['email', 'profile'],
          // forceRefreshToken: true,
        },
      });

      if (result.responseType !== 'offline' || !result.serverAuthCode) {
        throw new Error(
          'Google native login did not return authorization code',
        );
      }

      await this.loginWithGoogleCode(result.serverAuthCode);
    } catch {
      console.warn('[google-native-login] Authentication failed');

      this.form.controls.googleCode.setErrors({
        [TaonLoginErrors.INVALID_SOCIAL_LOGIN]: true,
      });
    } finally {
      this.nativeGoogleLoginInProgress = false;
    }
  }

  public async loginWithGoogle(): Promise<void> {
    this.form.controls.googleCode.setErrors(null);

    if (Capacitor.isNativePlatform()) {
      await this.loginWithGoogleNative();
      return;
    }

    if (!this.googleCodeClient) {
      this.initGoogleLogin();
    }

    this.googleCodeClient.requestCode();
  }

  private async loginWithGoogleCode(code: string): Promise<void> {
    this.form.controls.googleCode.setValue(code);

    this.form.controls.email.reset();
    this.form.controls.email.setValidators([]);
    this.form.controls.email.setErrors(null);
    this.form.controls.email.updateValueAndValidity();

    this.executeActionForState();
  }

  //#endregion

  //#region apple login
  protected appleLoginInProgress = false;

  public async loginWithApple(): Promise<void> {
    if (this.appleLoginInProgress) {
      return;
    }

    this.appleLoginInProgress = true;
    this.form.controls.appleIdToken.setErrors(null);

    try {
      const platform = getSocialAuthPlatform();
      const transaction = await firstValueFrom(
        this.taonSessionApiService.createAppleLoginTransaction(platform),
      );
      const result = await requestAppleAuthentication(
        this.config.socialLogin.apple,
        transaction,
      );

      this.form.controls.appleIdToken.setValue(result.appleIdToken || '');
      this.form.controls.appleAuthorizationCode.setValue(
        result.appleAuthorizationCode || '',
      );
      this.form.controls.appleState.setValue(result.appleState || '');
      this.form.controls.appleHandoffCode.setValue(
        result.appleHandoffCode || '',
      );

      this.form.controls.email.reset();
      this.form.controls.email.setValidators([]);
      this.form.controls.email.setErrors(null);
      this.form.controls.email.updateValueAndValidity();

      this.executeActionForState();
    } catch (error) {
      console.error(error);
      if (!isAppleLoginCancelled(error)) {
        this.form.controls.appleIdToken.setErrors({
          [TaonLoginErrors.INVALID_SOCIAL_LOGIN]: true,
        });
      }
    } finally {
      this.appleLoginInProgress = false;
    }
  }
  //#endregion

  getControlErrorMessage(controlName: string): string | null {
    const control = this.form.get(controlName);

    if (!control?.touched || !control.errors) {
      return null;
    }

    const errors = control.errors;

    if (errors['pattern']) {
      return this.t.gettext('Please enter a valid email address');
    }

    if (errors['required']) {
      return this.t.gettext('Email is required');
    }

    // Any error whose value itself contains the message
    for (const value of Object.values(errors)) {
      if (typeof value === 'string') {
        return value;
      }

      if (
        value &&
        typeof value === 'object' &&
        'message' in value &&
        typeof value.message === 'string'
      ) {
        return value.message;
      }
    }

    return null;
  }

  //#region hooks

  //#region hooks / on init
  ngOnInit(): void {
    const config = this.taonSessionConfigService.clone();
    // console.log({ config });
    walk.Object(
      this.config || {},
      (value, lodashPath) => {
        _.set(config, lodashPath, value);
      },
      {
        walkGetters: false,
      },
    );
    this.config = config;

    this.isLoggedIn$.pipe(take(1)).subscribe();
    //Called after the constructor, initializing input properties, and the first call to ngOnChanges.
    //Add 'implements OnInit' to the class.
    if (!this.config.login.linkToDashboard) {
      throw `Please provide config input to taon-session (or taon-session-button) component`;
    }
    if (this.config.login.defaultEmail) {
      this.form.controls.email.setValue(this.config.login.defaultEmail);
    }

    this.resetPasswordScreen();

    if (this.config.login.diableLoginByEmail) {
      this.form.controls.email.setValue('');
    }

    this.sub.add(
      this.context$.subscribe(context => this.context.emit(context)),
    );
  }
  //#endregion

  //#region hooks / on destroy
  ngOnDestroy(): void {
    this.sub.unsubscribe();
    if (!this.isInsideDialog) {
      this.taonSessionStateService.deactivate();
    }
  }
  //#endregion

  //#region hooks / after view init

  ngAfterViewInit(): void {
    this.sub.add(
      this.taonSessionStateService.currentState$.subscribe(
        ({ currentState, previousState }) => {
          // console.log('in compoennt', { currentState, previousState });
          this.state = currentState;
          if (
            currentState === TaonSessionState.LOGIN_SUCCESS &&
            this.isInsideDialog
          ) {
            this.taonSessionStateService.executeActionForState(this.form);
            this.close();
          }
          this.form.controls.state.setValue(currentState);
          if (currentState === TaonSessionState.LOGIN_OR_REGISTER) {
            this.form.controls.googleCode.setValue('');
            this.form.controls.appleIdToken.setValue('');
          }
          this.updateValidatorsFor(currentState);
          // console.log({ currentState });
          if (this.slide) {
            this.slide.goTo(currentState);
            // console.log('Should go to slide ' + currentState);
            setTimeout(() => {
              // console.log(`FOCUS: ${newState}`);
              this.focusMainInput(currentState);
            }, 500);
          }
        },
      ),
    );
  }
  //#endregion

  //#endregion

  //#region reset password field
  public resetPasswordScreen() {
    this.form.controls.password.reset();
    this.form.controls.password.setValue(
      this.config.login.defaultPassword || '',
    );
    this.form.controls.passwordRepeat.reset();
    this.form.controls.passwordRepeat.setValue(
      this.config.login.defaultPassword || '',
    );
  }
  //#endregion

  private clearEmailBackenErrors() {
    const emailControl = this.form.controls.email;
    const errors = emailControl.errors;

    if (errors) {
      const remainingErrors = { ...errors };

      for (const key of Object.keys(remainingErrors)) {
        if (_.isString(remainingErrors[key])) {
          delete remainingErrors[key];
        }
      }

      emailControl.setErrors(
        Object.keys(remainingErrors).length ? remainingErrors : null,
      );
    }
  }

  //#region update validators for
  private updateValidatorsFor(state: TaonSessionState): void {
    const { email, password, passwordRepeat } = this.form.controls;

    email.setValidators(
      state === TaonSessionState.LOGIN_OR_REGISTER &&
        !this.config?.login.diableLoginByEmail
        ? [Validators.required, Validators.pattern(this.emailRegex)]
        : [],
    );

    password.setValidators(
      state === TaonSessionState.ENTER_PASSWORD ||
        state === TaonSessionState.ENTER_REGISTRATION_PASSWORDS
        ? [Validators.required]
        : [],
    );

    passwordRepeat.setValidators(
      state === TaonSessionState.ENTER_REGISTRATION_PASSWORDS
        ? [Validators.required]
        : [],
    );

    if (!this.config?.login.diableLoginByEmail) {
      email.updateValueAndValidity();
    }

    password.updateValueAndValidity();
    passwordRepeat.updateValueAndValidity();
  }
  //#endregion
}
