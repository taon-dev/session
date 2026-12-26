# @taon-dev/session

`@taon-dev/session` adds authentication and role-based access control (RBAC) to Taon applications. It provides an Angular sign-in interface, server-side session checks, and backoffice pages for managing users and access.

- **Authentication** covers sign-in, registration, and session handling with JWTs, cookies, and HTTP headers.
- **Authorization** uses groups, roles, and permissions to control what signed-in users can do.

The package is designed for applications built with Taon.

## Add sign-in to your Angular application

![Taon Session sign-in dialog](docs/login-dialog.png)

Use `TaonSessionButtonComponent` to open the sign-in dialog from an existing page. Use `TaonSessionComponent` when sign-in needs a dedicated page. In both cases, import the component that matches the selector in your template.

### Sign-in button and dialog

```ts
import { Component } from '@angular/core';
import {
  TaonSessionButtonComponent,
  type TaonSessionConfig,
} from '@taon-dev/session/src';

@Component({
  selector: 'app-sign-in',
  imports: [TaonSessionButtonComponent],
  template: `<taon-session-button [config]="config" />`,
})
export class SignInComponent {
  readonly config: TaonSessionConfig = {
    login: {
      linkToDashboard: '/my-dashboard',
    },
  };
}
```

### Dedicated sign-in page

```ts
import { Component } from '@angular/core';
import {
  TaonSessionComponent,
  type TaonSessionConfig,
} from '@taon-dev/session/src';

@Component({
  selector: 'app-sign-in-page',
  imports: [TaonSessionComponent],
  template: `<taon-session [config]="config" />`,
})
export class SignInPageComponent {
  readonly config: TaonSessionConfig = {
    login: {
      linkToDashboard: '/my-dashboard',
    },
  };
}
```

Set `login.linkToDashboard` to the route users should reach after signing in. In isomorphic source files, scope the Angular imports to the browser build using your project's Taon build markers.

## Sign in with Apple

Apple is another identity provider (`TaonSessionIdentityProvider.APPLE`) stored in `TaonSessionUserIdentityEntity`. Apple's stable `sub` claim is saved as `providerUserId`, and email claims are used only after the identity token has been verified. Short-lived authentication state is held in the existing SQL persistence layer using a generic session authentication-transaction entity; no Apple-specific identity or transaction entity is added.

Apple sign-in is optional. When `socialLogin.apple.enabled` is not `true`, or the client ID for the current platform is missing, the Apple button is hidden, the Apple SDK is not loaded and the backend rejects Apple requests.

### Configuration

```ts
provider.socialLogin.apple = {
  enabled: true,
  appleClientId: 'com.example.web',
  appleClientIdCapacitoriOS: 'com.example.app',
  appleRedirectUri: 'https://example.com/apple-callback',
};
provider.linkSocialAccountEmail = true;
```

| Property | Visibility | Required | Platforms |
| --- | --- | --- | --- |
| `enabled` | Public | Yes | All |
| `appleClientId` (Services ID) | Public | Yes | Web, Android |
| `appleClientIdCapacitoriOS` (Bundle ID) | Public | Yes | Capacitor iOS |
| `appleRedirectUri` (HTTPS return URL) | Public | Yes | Web, Android |

The app's Taon environment config uses `APPLE_LOGIN_CLIENT_ID`, `APPLE_LOGIN_CLIENT_ID_CAPACITOR_IOS` and `APPLE_LOGIN_REDIRECT_URI` for the public values. The app decorator intentionally does not assign the backend-only Team ID, Key ID or private key; configure those directly on the server-side provider override. If you source them from Taon environment files, keep them in the `angular-node-app` environment only, not the shared or mobile environment. Use the existing encrypted-secret function syntax for the `.p8` key:

```ts
config: {
  APPLE_LOGIN_TEAM_ID: 'YOUR_TEAM_ID',
  APPLE_LOGIN_KEY_ID: 'YOUR_KEY_ID',
  APPLE_LOGIN_PRIVATE_KEY: () => '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----',
}
```

Taon encrypts function-valued environment secrets. The private key remains a lazy backend-only function; Team ID and Key ID are also backend-only, but are ordinary configuration values. Do not copy these three fields into `env.ts` or a mobile artifact environment. Only the public client IDs and redirect URL are serialized for the frontend.

### Authentication flow

The backend creates a five-minute transaction bound to the app context, platform, client ID, operation (login or connect), and authenticated user/session for account linking. Its random state and nonce are stored as hashes in SQL. Web uses Apple's first-party JavaScript popup and returns the authorization code, state and (when available) an identity token to the backend. The backend exchanges the code at Apple's token endpoint using a short-lived ES256 client secret, validates the exchanged identity token, and checks state, audience, nonce and identity consistency.

Native iOS uses Apple's AuthenticationServices flow through `@capgo/capacitor-social-login` and verifies its signed identity token directly; code exchange is not required. Android uses a first-party system-browser authorization URL with `response_mode=form_post`. Apple posts the code and state to the configured HTTPS `appleRedirectUri`, the backend exchanges and verifies the code, then redirects to the app with a short-lived one-time handoff code. Android must register the `${appId}://apple-auth` URI scheme in its native intent filter so Capacitor's `appUrlOpen` listener can receive the handoff. This flow does not use the plugin's Firebase-hosted BroadcastChannel callback.

Nonce and handoff consumption use conditional SQL updates, so concurrent requests can claim each transaction only once on Node.js and Cloudflare D1. Expired transactions are cleaned during creation, and transaction creation is rate-limited by caller IP. Cloudflare KV is not used for authentication single-use guarantees. Identity tokens, authorization codes, access/refresh tokens, generated client secrets and private keys are never logged or returned to the frontend.

The backend verifies the RS256 signature against `https://appleid.apple.com/auth/keys`, issuer `https://appleid.apple.com`, exact expected audience, expiration, subject and transaction nonce. `email_verified` and `is_private_email` accept boolean `true` or string `'true'`; missing or false values are unverified. Private relay detection also checks the address domain case-insensitively.

### Apple Developer setup

An Apple Developer Program membership is required for every scenario, including local testing. Publishing to the App Store is not required for web sign-in or for development builds installed from Xcode; it is only needed to distribute the iOS app to users.

1. Register an App ID with the Sign in with Apple capability. Its Bundle ID is `appleClientIdCapacitoriOS`.
2. Register a Services ID and enable Sign in with Apple. Associate it with the primary App ID. This Services ID is `appleClientId`.
3. Configure the website domain and the HTTPS return URL of the Services ID. The return URL is `appleRedirectUri`. Apple does not accept `localhost` or plain HTTP, so use an HTTPS tunnel for local testing.
4. For Capacitor iOS, enable the Sign in with Apple capability for the app target and its provisioning profile.
5. For Capacitor Android, use an HTTPS return URL handled by this backend's `TaonSessionController.appleCallback` endpoint. Register the app URI scheme in `android/app/src/main/AndroidManifest.xml`, for example:

   ```xml
   <intent-filter>
     <action android:name="android.intent.action.VIEW" />
     <category android:name="android.intent.category.DEFAULT" />
     <category android:name="android.intent.category.BROWSABLE" />
     <data android:scheme="com.example.app" android:host="apple-auth" />
   </intent-filter>
   ```

   Replace `com.example.app` with the app ID configured in Taon. The Apple Services ID return URL must exactly match `APPLE_LOGIN_REDIRECT_URI` and the backend callback URL. Use an HTTPS development tunnel for local testing.

### Account linking

An existing Apple `sub` always resolves its original user, whatever the current email, a private relay email or no email at all.

With `linkSocialAccountEmail = true`, a new Apple identity with a verified, non-private email joins the user that already owns the same verified email through any provider, in any login order. Matches with several users are rejected. Unverified emails are never linked automatically. Automatic linking trusts the verified email of every enabled provider, so enable it only for providers that verify email ownership.

With `linkSocialAccountEmail = false`, identities are never linked by email.

With Hide My Email, the private relay address is stored as a provider email but is never used to match another identity for automatic email linking, regardless of which provider signs in first. A new relay identity creates an independent user. To attach it to an existing user, sign in with the existing method and explicitly connect Apple in the profile. An Apple identity already assigned to another user cannot be connected, and the last sign-in method cannot be disconnected.

If Apple does not return an email for a new identity, sign-in is rejected because no email is invented. Apple sends the email in the token for the first authorization and normally in later tokens as well, but it is only needed to create a new identity.

## Protect an endpoint with session middleware

Add `TaonSessionMiddleware` to an endpoint that requires a signed-in user. Put it before inherited middleware so subsequent middleware can use the user and session IDs attached to the request.

```ts
import { TaonSessionMiddleware } from '@taon-dev/session/src';
import { GET, Taon, TaonBaseController, TaonController } from 'taon/src';

@TaonController({
  className: 'AccountController',
})
export class AccountController extends TaonBaseController {
  @GET({
    middlewares: ({ parentMiddlewares }) => ({
      TaonSessionMiddleware,
      ...parentMiddlewares,
    }),
  })
  me(): Taon.Response<string> {
    //#region @websqlFunc
    return async req => {
      return `User ID: ${req.userId}`;
    };
    //#endregion
  }
}
```

## Protect controller methods with `beforeEachRequest`

Use the `beforeEachRequest` hook to apply access rules to selected methods, including inherited methods such as `paginationQuery`. First authenticate the request, then check the signed-in user's access.

In this example, the hook requires permission to manage posts before running `paginationQuery`. To apply the same rule to every endpoint on a controller, remove the method-name check.

```ts
import { TaonSessionRepository } from '@taon-dev/session/src';
import {
  getStatusCode,
  HttpStatusEnum,
  Models,
  Taon,
  TaonBaseCrudController,
  TaonController,
} from 'taon/src';

import { AppAuthContextRepository } from './app-auth';

@TaonController({
  className: 'PostsController',
})
export class PostsController extends TaonBaseCrudController {
  private readonly session = this.inject(TaonSessionRepository);
  private readonly auth = this.inject(AppAuthContextRepository);

  override async beforeEachRequest({
    req,
    res,
    methodConfig,
  }: Models.TaonCtrlBeforeEachRequestParams<PostsController>): Promise<void> {
    if (methodConfig.methodName !== 'paginationQuery') {
      return;
    }

    await this.session.throwIfNotAuthenticated({ req, res });

    const context = await this.auth.getContext(req.userId, req.sessionId);

    if (!context?.hasAccess?.toManagePosts) {
      Taon.error({
        status: getStatusCode(HttpStatusEnum.FORBIDDEN),
        message: 'You do not have permission to manage posts.',
      });
    }
  }
}
```

Use your app's translation helper for the error message if your API returns localized errors.

## Extend authorization for your application

Extend the default groups, roles, and permissions with application-specific entries. Define a named access rule such as `toManagePosts` so controllers and Angular components can use the same rule.

| RBAC concept | Example | Purpose |
| --- | --- | --- |
| Group | `editorial` | Organizes users by team or responsibility. |
| Role | `posts-manager` | Represents a set of responsibilities that can be assigned together. |
| Permission | `manage-posts` | Represents access to a specific action. |

### Define groups, roles, and permissions

Add these definitions to your application's authorization module, shown here as `app-auth.ts`.

```ts
import {
  TaonSessionCoreGroupsBase,
  TaonSessionCoreRolesBase,
  TaonSessionCorePermissionsBase,
  type TaonSessionCoreAuthorizationBase,
} from '@taon-dev/session/src';

export const AppAuthGroups = {
  ...TaonSessionCoreGroupsBase,
  Editorial: 'editorial',
};

export const AppAuthRoles = {
  ...TaonSessionCoreRolesBase,
  PostsManager: 'posts-manager',
};

export const AppAuthPermissions = {
  ...TaonSessionCorePermissionsBase,
  ManagePosts: 'manage-posts',
};

export interface AppAuthorization extends TaonSessionCoreAuthorizationBase {
  groups: typeof AppAuthGroups;
  roles: typeof AppAuthRoles;
  permissions: typeof AppAuthPermissions;
}
```

### Add an access rule

Continue in the same module with a custom authorization context and repository. This example grants `toManagePosts` to superusers, members of the built-in Administrator group, and users with the `posts-manager` role. The `editorial` group and `manage-posts` permission illustrate additional RBAC entries you can use in other rules.

The backend evaluates the rule against the current authorization context. The browser reads the result from the context snapshot and can use it to show or hide UI actions. Enforce access on the backend for every protected operation.

```ts
import {
  TaonAuthContextEntityBase,
  TaonAuthContextHasAccessBase,
  TaonAuthContextRepositoryBase,
} from '@taon-dev/session/src';
import { TaonEntity, TaonRepository } from 'taon/src';

//#region authorization decorators

export const TaonSessionCoreGroups = {
  ...TaonSessionCoreGroupsBase,
  Manager: 'manager',
};

export const TaonSessionCoreRoles = {
  ...TaonSessionCoreRolesBase,
  /**
   * Can manage roles and permissions assigned directly to users.
   * Does NOT allow changing user groups.
   */
  PostsManager: 'posts-manager',

  AccessP1User: 'access-p1-user',
  AccessP2User: 'access-p2-user',
  AccessP3User: 'access-p3-user',
};

export const TaonSessionCorePermissions = {
  ...TaonSessionCorePermissionsBase,
  PermissionToAccessP1: 'permission-to-access-p1',
  PermissionToAccessP2: 'permission-to-access-p2',
  PermissionToAccessP3: 'permission-to-access-p3',
};

export interface TaonSessionCoreAuthorization extends TaonSessionCoreAuthorizationBase {
  groups: typeof TaonSessionCoreGroups;
  roles: typeof TaonSessionCoreRoles;
  permissions: typeof TaonSessionCorePermissions;
}

@TaonEntity<TaonAuthContextEntityDecorator>({
  className: 'TaonAuthContextEntity',
  createTable: false,
})
export class TaonAuthContextEntityDecorator extends TaonAuthContextEntityBase {
  declare snapshoot: Partial<TaonAuthContextHasAccess>;

  // @ts-ignore
  get hasAccess(): TaonAuthContextHasAccess {
    return this.injectClass<
      TaonAuthContextHasAccess,
      [TaonAuthContextEntityDecorator]
    >(TaonAuthContextHasAccess as any, this) as any;
  }
}

export class TaonAuthContextHasAccess extends TaonAuthContextHasAccessBase {
  // @ts-ignore
  declare protected context: TaonAuthContextEntityDecorator;

  get toManagePosts(): boolean {
    //#region @browserFunc
    return !!this.context.snapshoot.toManagePosts;
    //#endregion
    //#region @websqlFunc
    return (
      this.context.isSuperUser ||
      this.context.isInGroup(TaonSessionCoreGroups.Administrator) ||
      this.context.hasRole(TaonSessionCoreRoles.PostsManager)
    );
    //#endregion
  }
}

@TaonRepository({
  className: 'TaonAuthContextRepository',
})
export class TaonAuthContextRepositoryDecorator extends TaonAuthContextRepositoryBase<
  TaonSessionCoreAuthorization,
  // @ts-ignore
  TaonAuthContextEntityDecorator
> {
  // @ts-ignore
  entityClassResolveFn = () => TaonAuthContextEntityDecorator;
}

@TaonMigration({
  className: 'SessionContext_1791132517217_initial_decorator',
})
export class SessionContext_1791132517217_initial_decorator extends SessionContext_1791132517216_initial {
  protected async persistTree(): Promise<void> {
    //#region @websqlFunc

    console.info(`Migrating CUSTOM authorization`);

    await this.taonAuthContextRepository.persistTree({
      authorization: {
        groups: TaonSessionCoreGroups,
        roles: TaonSessionCoreRoles,
        permissions: TaonSessionCorePermissions,
      },

      tree: {
        groupAndRoles: {
          // Administrators receive all core administrative roles.
          [TaonSessionCoreGroups.Administrator]: '*',

          // Normal customers receive no administrative roles by default.
          [TaonSessionCoreGroups.Customers]: [],
          [TaonSessionCoreGroups.Manager]: [TaonSessionCoreRoles.PostsManager],
        },

        rolesAndPermissions: {
          [TaonSessionCoreRoles.AuthorizationManager]: [
            TaonSessionCorePermissions.ViewUsers,
            TaonSessionCorePermissions.ViewUserAuthorization,
            TaonSessionCorePermissions.ManageUserRoles,
            TaonSessionCorePermissions.ManageUserPermissions,
          ],
          [TaonSessionCoreRoles.PostsManager]: [],
          [TaonSessionCoreRoles.AccessP1User]: [
            TaonSessionCorePermissions.PermissionToAccessP1,
          ],
          [TaonSessionCoreRoles.AccessP2User]: [
            TaonSessionCorePermissions.PermissionToAccessP2,
          ],
          [TaonSessionCoreRoles.AccessP3User]: [
            TaonSessionCorePermissions.PermissionToAccessP2,
          ],
          [TaonSessionCoreRoles.UserManager]: [
            TaonSessionCorePermissions.ViewUsers,
            TaonSessionCorePermissions.ManageUsers,
            TaonSessionCorePermissions.ViewSessions,
            TaonSessionCorePermissions.RevokeSessions,
          ],
        },
      },
    });
    //#endregion
  }
}

//#endregion

```

Keep the framework's `snapshoot` spelling and the `@browserFunc` and `@websqlFunc` regions. They connect the browser and backend implementations of the access rule.

## Backoffice

Taon Session includes Taon Admin pages for inspecting sessions, managing user accounts, and configuring access.

### Sessions

See who is signed in and inspect the origin of each session.

![Taon Session sessions table](docs/session-sessions.png)

### Users

Browse user accounts and inspect the groups, roles, and permissions associated with each user.

![Taon Session users table](docs/session-users.png)

### Authorization

Manage groups, roles, and permissions from their respective pages.

#### Groups

Organize users by team or responsibility so you can manage access for users with common needs.

![Taon Session groups table](docs/session-groups.png)

#### Roles

Define roles around responsibilities such as managing posts. Use roles to assign a common set of capabilities to multiple users.

![Taon Session roles table](docs/session-roles.png)

#### Permissions

Define individual capabilities and use them to control access to specific actions.

![Taon Session permissions table](docs/session-permissions.png)
