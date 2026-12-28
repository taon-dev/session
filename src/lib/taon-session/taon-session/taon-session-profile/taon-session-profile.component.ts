//#region imports
import { AsyncPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  inject,
  OnInit,
  Input,
  Output,
  signal,
  TemplateRef,
  ViewChild,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import {
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { RouterOutlet } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { Translation } from '@taon-dev/i18n/src';
import {
  TaonConfirmDialogComponent,
  TaonHorizontalWheelScrollDirective,
} from '@taon-dev/ui/src';
import { firstValueFrom, map, shareReplay, tap } from 'rxjs';
import { Taon } from 'taon/src';

import {
  type GoogleCodeResponse,
  type TaonAuthorizationSchema,
  type TaonSessionConfig,
} from '../../../index';
import { TaonAuthContextEntity } from '../../../taon-auth-context/taon-auth-context.entity';
// import { TaonProfilePictureComponent } from '../../../taon-session/taon-profile/taon-profile-picture/taon-profile-picture.component';
import { TaonSessionApiService } from '../../../taon-session/taon-session.api.service';
import {
  getSocialAuthPlatform,
  isAppleLoginCancelled,
  requestAppleAuthentication,
} from '../../../taon-session/taon-session.apple-login';
import { TaonSessionConfigService } from '../../../taon-session/taon-session.config.service';
import { TaonSessionStateService } from '../../../taon-session/taon-session.state.service';
import { TaonSessionUserApiService } from '../../../taon-session-user/taon-session-user-api.service';
import { TaonSessionUserEntity } from '../../../taon-session-user/taon-session-user.entity';
import { TaonSessionIdentityProvider } from '../../../taon-session-user/taon-session-user.models';

//#endregion

declare const google: any;

const t = Translation.for(Taon.__FILE_RELATIVE_PATH, Taon.LANG_IMPORT_MAP);

@Component({
  selector: 'taon-session-profile',
  templateUrl: './taon-session-profile.component.html',
  styleUrls: ['./taon-session-profile.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    TaonSessionUserApiService,
    TaonSessionApiService,
    // TaonSessionStateService, // don't add this
    TaonSessionConfigService,
  ],
  imports: [
    AsyncPipe,
    RouterOutlet,
    MatButtonModule,
    MatButtonToggleModule,
    MatTabsModule,
    MatDialogModule,
    MatIconModule,
    MatDividerModule,
    MatInputModule,
    MatFormFieldModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    ReactiveFormsModule,
    TaonHorizontalWheelScrollDirective,
    // TaonProfilePictureComponent,
  ],
})
export class TaonSessionProfileComponent implements OnInit {
  //#region fields & getters
  t = t.for(this);

  TaonSessionIdentityProvider = TaonSessionIdentityProvider;

  @Input()
  public config: TaonSessionConfig;

  protected readonly taonSessionApiService = inject(TaonSessionApiService);

  protected readonly taonSessionUserApiService = inject(
    TaonSessionUserApiService,
  );

  public readonly taonSessionStateService = inject(TaonSessionStateService);

  labelChangeUserName = t.signal.gettext('Change Username');

  context: TaonAuthContextEntity<TaonAuthorizationSchema>;

  readonly context$ = this.taonSessionStateService.context$.pipe(
    shareReplay({ bufferSize: 1, refCount: true }),
    tap(context => (this.context = context)),
  );

  readonly usernameForm = new FormGroup({
    username: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(255), Validators.pattern(/\S/)],
    }),
  });

  readonly profileForm = new FormGroup({
    firstName: new FormControl('', { nonNullable: true }),
    lastName: new FormControl('', { nonNullable: true }),
    telephone: new FormControl('', { nonNullable: true }),
  });

  readonly savingProfile = signal(false);

  readonly profileError = signal('');

  readonly profileSaved = signal(false);

  readonly passwordForm = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.minLength(8),
        Validators.maxLength(128),
      ],
    }),
    passwordRepeat: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  readonly savingUsername = signal(false);

  readonly usernameError = signal('');

  readonly usernameSaved = signal(false);

  readonly showPasswordForm = signal(false);

  readonly savingPassword = signal(false);

  readonly passwordError = signal('');

  readonly deleteAccountConfirmation = new FormControl('', {
    nonNullable: true,
  });

  readonly deletingAccount = signal(false);

  readonly deleteAccountError = signal('');

  get isVisibleGoogle(): boolean {
    return this.config?.socialLogin?.google?.enabled;
  }

  get isVisibleApple(): boolean {
    return this.config?.socialLogin?.apple?.enabled;
  }

  get isVisibleMicrosoft(): boolean {
    return this.config?.socialLogin?.microsoft?.enabled;
  }

  get isVisibleFacebook(): boolean {
    return this.config?.socialLogin?.facebook?.enabled;
  }

  get isVisibleGithub(): boolean {
    return this.config?.socialLogin?.github?.enabled;
  }

  get linkSocialAccountEmail(): boolean {
    return this.config?.linkSocialAccountEmail;
  }

  /**
   * Email/password can be connected only when the user currently
   * has no PASSWORD identity.
   *
   * In practice this means an account created purely through
   * social authentication.
   */
  readonly canConnectEmail$ = this.context$.pipe(
    map(context => {
      const identities = context?.user?.identities || [];

      return !identities.some(
        identity => identity.provider === TaonSessionIdentityProvider.PASSWORD,
      );
    }),
  );

  readonly canConnectGoogle$ = this.context$.pipe(
    map(context => {
      const identities = context?.user?.identities || [];

      return !identities.some(
        identity => identity.provider === TaonSessionIdentityProvider.GOOGLE,
      );
    }),
  );

  readonly canConnectGithub$ = this.context$.pipe(
    map(context => {
      const identities = context?.user?.identities || [];

      return !identities.some(
        identity => identity.provider === TaonSessionIdentityProvider.GITHUB,
      );
    }),
  );

  readonly canConnectApple$ = this.context$.pipe(
    map(context => {
      const identities = context?.user?.identities || [];

      return !identities.some(
        identity => identity.provider === TaonSessionIdentityProvider.APPLE,
      );
    }),
  );

  readonly canConnectMicrosoft$ = this.context$.pipe(
    map(context => {
      const identities = context?.user?.identities || [];

      return !identities.some(
        identity => identity.provider === TaonSessionIdentityProvider.MICROSOFT,
      );
    }),
  );

  readonly canConnectFacebook$ = this.context$.pipe(
    map(context => {
      const identities = context?.user?.identities || [];

      return !identities.some(
        identity => identity.provider === TaonSessionIdentityProvider.FACEBOOK,
      );
    }),
  );

  get emailAddresses(): string[] {
    return this.context?.user?.identities?.map(c => c.email) || [];
  }

  @Output()
  readonly logout = new EventEmitter<void>();

  @Output()
  readonly accountDeleted = new EventEmitter<void>();

  readonly dialog = inject(MatDialog);

  protected readonly snackBar = inject(MatSnackBar);

  @ViewChild('accountDeletionDialog')
  private accountDeletionDialog!: TemplateRef<unknown>;

  private accountDeletionDialogRef?: MatDialogRef<unknown>;
  //#endregion

  onLogout(): void {
    this.logout.next();
  }

  openAccountDeletionDialog(): void {
    this.deleteAccountConfirmation.reset('');
    this.deleteAccountError.set('');
    this.accountDeletionDialogRef = this.dialog.open(
      this.accountDeletionDialog,
      {
        width: '480px',
        maxWidth: '95vw',
        disableClose: true,
      },
    );
  }

  cancelAccountDeletion(): void {
    this.accountDeletionDialogRef?.close();
    this.accountDeletionDialogRef = undefined;
  }

  async confirmAccountDeletion(): Promise<void> {
    if (
      this.deleteAccountConfirmation.value !== 'DELETE' ||
      this.deletingAccount()
    ) {
      return;
    }

    this.deletingAccount.set(true);
    this.deleteAccountError.set('');
    try {
      const deleted = await firstValueFrom(
        this.taonSessionApiService.deleteAccount(),
      );
      if (!deleted) {
        throw new Error(this.t.gettext('Unable to delete your account.'));
      }

      this.taonSessionStateService.accountDeleted();
      this.snackBar.open(
        this.t.gettext('Your account has been permanently deleted.'),
        '',
        { duration: 5000 },
      );
      this.accountDeletionDialogRef?.close();
      this.accountDeletionDialogRef = undefined;
      this.accountDeleted.emit();
    } catch (error) {
      const message =
        getBackendErrorMessage(error) ||
        this.t.gettext('Unable to delete your account.');
      this.deleteAccountError.set(message);
      this.snackBar.open(message, '', { duration: 5000 });
    } finally {
      this.deletingAccount.set(false);
    }
  }

  //#region disconnect

  public disconnect(provider: TaonSessionIdentityProvider): void {
    const ref = this.dialog.open(TaonConfirmDialogComponent, {
      width: '376px',
      data: {
        title: this.t.gettext('Are you sure? '),
        message: this.t.gettext('Disconnecting provider [[ provider ]].', {
          provider,
        }),
        confirmText: this.t.gettext('OK'),
        cancelText: this.t.gettext('Cancel'),
      },
    });

    ref.afterClosed().subscribe(async confirmed => {
      if (!confirmed) return;

      this.taonSessionApiService
        .disconnectIdentity(provider)
        .subscribe(connectedToGoogle => {
          if (connectedToGoogle) {
            this.taonSessionStateService.refresh();
          }
        });
    });
  }
  //#endregion

  //#region connect email
  connectEmail(user?: TaonSessionUserEntity | null): void {
    const identity = user?.identities?.find(
      identity => identity.isEmailVerified === true && !!identity.email,
    );
    if (!identity) {
      this.passwordError.set(
        this.t.gettext('Connect a sign-in method with a verified email first.'),
      );
      return;
    }
    this.passwordForm.reset({
      email: identity.email,
      password: '',
      passwordRepeat: '',
    });
    this.passwordError.set('');
    this.showPasswordForm.set(true);
  }
  //#endregion

  //#region save password
  async savePassword(): Promise<void> {
    this.passwordForm.markAllAsTouched();
    this.passwordError.set('');
    if (this.passwordForm.invalid || this.savingPassword()) {
      return;
    }
    const { email, password, passwordRepeat } = this.passwordForm.getRawValue();
    if (password !== passwordRepeat) {
      this.passwordError.set(
        this.t.gettext('Passwords do not match each other'),
      );
      return;
    }
    this.savingPassword.set(true);
    try {
      const connected = await firstValueFrom(
        this.taonSessionApiService.connectPassword(email, password),
      );
      if (!connected) {
        this.passwordError.set(
          this.t.gettext('Unable to connect email/password.'),
        );
        return;
      }
      this.passwordForm.reset();
      this.showPasswordForm.set(false);
      this.taonSessionStateService.refreshContext();
    } catch (error) {
      console.error('[connect-email]', error);
      this.passwordError.set(
        this.t.gettext(
          'Unable to connect email/password. The email may already belong to another account.',
        ),
      );
    } finally {
      this.savingPassword.set(false);
    }
  }
  //#endregion

  ngOnInit() {
    this.taonSessionUserApiService.ownProfile$().subscribe(profile => {
      this.profileForm.patchValue({
        firstName: profile.firstName || '',
        lastName: profile.lastName || '',
        telephone: profile.telephone || '',
      });
    });
  }

  async saveProfile(): Promise<void> {
    this.profileForm.markAllAsTouched();
    this.profileError.set('');
    this.profileSaved.set(false);
    if (this.profileForm.invalid || this.savingProfile()) return;
    this.savingProfile.set(true);
    try {
      const value = this.profileForm.getRawValue();
      await this.taonSessionUserApiService.updateOwnProfile(value);
      this.profileSaved.set(true);
      this.taonSessionStateService.refreshContext();
    } catch (error: any) {
      this.profileError.set(
        error?.message || this.t.gettext('Unable to update profile.'),
      );
    } finally {
      this.savingProfile.set(false);
    }
  }

  //#region save username
  async saveUsername(): Promise<void> {
    this.usernameForm.markAllAsTouched();
    this.usernameError.set('');
    this.usernameSaved.set(false);
    if (this.usernameForm.invalid || this.savingUsername()) {
      return;
    }
    const username = this.usernameForm.controls.username.value.trim();
    this.savingUsername.set(true);
    try {
      const available = await firstValueFrom(
        this.taonSessionApiService.usernameAvailable(username),
      );
      if (!available) {
        this.usernameError.set(
          this.t.gettext('This username is already taken.'),
        );
        return;
      }
      const saved = await firstValueFrom(
        this.taonSessionApiService.changeUsername(username),
      );
      if (!saved) {
        this.usernameError.set(this.t.gettext('Unable to update username.'));
        return;
      }
      this.usernameForm.reset();
      this.usernameSaved.set(true);
      this.taonSessionStateService.refreshContext();
    } catch (error) {
      console.error('[change-username]', error);
      this.usernameError.set(
        this.t.gettext('Unable to update username. It may already be taken.'),
      );
    } finally {
      this.savingUsername.set(false);
    }
  }
  //#endregion

  //#region connect google
  private googleCodeClient?: any;

  public connectGoogle(): void {
    if (!this.googleCodeClient) {
      this.initGoogleLogin();
    }

    this.googleCodeClient.requestCode();
  }

  private initGoogleLogin(): void {
    this.googleCodeClient = google.accounts.oauth2.initCodeClient({
      client_id: this.config.socialLogin.google.googleClientId,

      scope: 'openid email profile',

      ux_mode: 'popup',

      callback: async (response: GoogleCodeResponse) => {
        if (response.error) {
          console.warn('[google-login] Authentication failed');
          return;
        }

        if (!response.code) {
          return;
        }

        await this.connectGoogleIdenitty(response.code);
      },

      error_callback: () => {
        console.warn('[google-login-popup] Authentication failed');
      },
    });
  }

  private connectGoogleIdenitty(googleCode: string): void {
    this.taonSessionApiService
      .connectIdentity({
        googleCode,
        googlePlatform: Capacitor.getPlatform() as 'web' | 'android' | 'ios',
      })
      .subscribe(connectedToGoogle => {
        if (connectedToGoogle) {
          this.taonSessionStateService.refresh();
        }
      });
  }
  //#endregion

  //#region connect apple
  private appleConnectInProgress = false;

  async connectApple(): Promise<void> {
    if (this.appleConnectInProgress) {
      return;
    }

    this.appleConnectInProgress = true;

    try {
      const platform = getSocialAuthPlatform();
      const transaction = await firstValueFrom(
        this.taonSessionApiService.createAppleConnectTransaction(platform),
      );
      const authentication = await requestAppleAuthentication(
        this.config.socialLogin.apple,
        transaction,
      );

      const connected = await firstValueFrom(
        this.taonSessionApiService.connectIdentity(authentication),
      );

      if (connected) {
        this.taonSessionStateService.refresh();
      }
    } catch (error) {
      if (!isAppleLoginCancelled(error)) {
        this.passwordError.set(
          this.t.gettext('Unable to connect Apple sign-in.'),
        );
      }
    } finally {
      this.appleConnectInProgress = false;
    }
  }
  //#endregion

  //#region connect microsoft
  connectMicrosoft(): void {
    // TODO replace with proper Microsoft authorization flow
    console.log('Connect Microsoft');
  }
  //#endregion

  //#region connect facebook
  connectFacebook(): void {
    // TODO replace with proper Facebook authorization flow
    console.log('Connect Facebook');
  }
  //#endregion
}

function getBackendErrorMessage(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('body' in error)) {
    return undefined;
  }
  const body = error.body;
  if (typeof body !== 'object' || body === null || !('json' in body)) {
    return undefined;
  }
  const json = body.json;
  if (typeof json !== 'object' || json === null || !('message' in json)) {
    return undefined;
  }
  return typeof json.message === 'string' ? json.message : undefined;
}
