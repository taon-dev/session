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
  signal,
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
import { RouterOutlet } from '@angular/router';
import { mdiApple } from '@mdi/js';
import { MtxLoaderModule } from '@ng-matero/extensions/loader';
import { Translation, TranslateDirective } from '@taon-dev/i18n/src';
import { walk } from 'lodash-walk-object/src';
import { Subscription, take } from 'rxjs';
import { Taon } from 'taon/src';
import {
  TaonSlideContentContentChildComponent,
  TaonSlideContentComponent,
} from 'taon-ui/src';
import { _ } from 'tnp-core/src';

import { TaonAuthContextEntity } from '../../taon-auth-context/taon-auth-context.entity';
import { TaonProfilePictureComponent } from '../taon-profile/taon-profile-picture';
import { TaonSessionApiService } from '../taon-session.api.service';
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
      state: new FormControl(this.taonSessionStateService.currentValue, []),
    },
    {
      validators: [TaonSessionValidator.passwordMatchValidator],
    },
  );

  protected readonly dialogRef = inject(MatDialogRef<TaonSessionComponent>, {
    optional: true,
  });

  isLoggedIn$ = this.taonSessionStateService.isLoggedIn$;

  context$ = this.taonSessionStateService.context$; // TODO @LAST

  public readonly context = output<TaonAuthContextEntity>();

  protected sub = new Subscription();

  protected googleButtonLoaded = false;

  protected readonly appleAvailable = signal(false);

  protected readonly appleError = signal(false);

  protected readonly appleIcon = mdiApple;

  private readonly sessionApiService = inject(TaonSessionApiService);

  private applePopup?: Window | null;

  private applePopupTimer?: ReturnType<typeof setInterval>;

  private appleMessageHandler?: (event: MessageEvent) => void;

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

  get microsoftClientId(): string {
    return this.config.socialLogin.microsoft.microsoftClientId;
  }

  get isAnySocialLoginEnabled(): boolean {
    return (
      this.config.socialLogin.isAnySocialLoginEnabled || this.appleAvailable()
    );
  }

  get diableLoginByEmail(): boolean {
    return this.config.login.diableLoginByEmail;
  }

  //#endregion

  public loginWithApple(): void {
    //#region @browser
    this.appleError.set(false);
    const url = this.sessionApiService.appleLoginUrl();
    const popup = window.open(
      url,
      'taon-apple-login',
      'popup,width=520,height=680',
    );
    if (!popup) {
      this.appleError.set(true);
      return;
    }
    this.applePopup = popup;
    this.taonSessionStateService.setState(TaonSessionState.LOADING_AUTH);
    const origin = new URL(url, window.location.href).origin;
    this.appleMessageHandler = event => {
      if (
        event.origin !== origin ||
        event.source !== popup ||
        event.data?.type !== 'taon-apple-login' ||
        typeof event.data?.success !== 'boolean'
      ) {
        return;
      }
      this.cleanupApplePopup();
      if (event.data.success) {
        this.taonSessionStateService.setState(TaonSessionState.LOGIN_SUCCESS);
        this.taonSessionStateService.refresh();
      } else {
        this.appleError.set(true);
        this.taonSessionStateService.setState(
          TaonSessionState.LOGIN_OR_REGISTER,
        );
      }
    };
    window.addEventListener('message', this.appleMessageHandler);
    this.applePopupTimer = setInterval(() => {
      if (popup.closed) {
        this.cleanupApplePopup();
        this.appleError.set(true);
        this.taonSessionStateService.setState(
          TaonSessionState.LOGIN_OR_REGISTER,
        );
      }
    }, 500);
    //#endregion
  }

  private cleanupApplePopup(): void {
    //#region @browser
    if (this.appleMessageHandler) {
      window.removeEventListener('message', this.appleMessageHandler);
      this.appleMessageHandler = undefined;
    }
    if (this.applePopupTimer) {
      clearInterval(this.applePopupTimer);
      this.applePopupTimer = undefined;
    }
    this.applePopup = undefined;
    //#endregion
  }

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

  private initGoogleLogin(): void {
    this.googleCodeClient = google.accounts.oauth2.initCodeClient({
      client_id: this.config.socialLogin.google.googleClientId,

      scope: 'openid email profile',

      ux_mode: 'popup',

      callback: async (response: GoogleCodeResponse) => {
        if (response.error) {
          console.error('[google-login]', response);
          return;
        }

        if (!response.code) {
          return;
        }

        await this.loginWithGoogleCode(response.code);
      },

      error_callback: (error: any) => {
        console.error('[google-login-popup]', error);
      },
    });
  }

  public loginWithGoogle(): void {
    this.form.controls.googleCode.setErrors({});
    if (!this.googleCodeClient) {
      this.initGoogleLogin();
    }

    this.googleCodeClient.requestCode();
  }

  private async loginWithGoogleCode(code: string): Promise<void> {
    this.form.controls.googleCode.setValue(code);
    // this.taonSessionStateService.state.set(TaonSessionState.LOADING_AUTH);
    this.form.controls.email.reset();
    this.form.controls.email.setValidators([]);
    this.form.controls.email.setErrors({});
    this.form.controls.email.updateValueAndValidity();
    this.executeActionForState();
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

    this.sub.add(
      this.sessionApiService.appleAvailable().subscribe({
        next: available => this.appleAvailable.set(available),
        error: () =>
          console.warn('[TaonSession] Apple availability check failed'),
      }),
    );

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
    //#region @browser
    this.applePopup?.close();
    //#endregion
    this.cleanupApplePopup();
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
