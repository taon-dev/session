# Session account linking and backoffice

## Verified-email linking

Set `TaonSessionProvider.linkSocialAccountEmail = true` in the application's
provider configuration to enable automatic linking. The default is `false`.
Emails are normalized using the existing identity repository.

An existing provider identity remains the primary sign-in key. For a new
social identity, a strictly verified provider email can resolve the User
through its password identity or another verified identity. The provider
still gets its own UserIdentity. Ambiguous emails belonging to multiple
existing Users are rejected rather than silently merging accounts.
Apple sign-in is an exception: it never links an account based on email,
even when this option is enabled. Other social sign-ins also do not
automatically link to accounts that already have an Apple identity.

For a social-first account, sign in using the existing provider and select
Email in the profile's Connect tab to set a password for its verified email.
Subsequent email/password logins use that same User. Unauthenticated signup
cannot set a password on an existing social account merely by knowing its
email.

## Sign in with Apple

An Apple Developer Program membership is required. In Certificates,
Identifiers & Profiles:

1. Create an App ID with the Sign in with Apple capability.
2. Create a Services ID, associate it with the App ID, and configure the
   HTTPS domain and return URL for your Taon backend. The return URL is the
   URL of `TaonSessionController.appleCallback`; its path depends on the active
   context. Obtain the exact URL with
   `controller.getThisControllerMethodFullUrl('appleCallback')` after context
   initialization, and register it exactly as returned.
3. Create a Sign in with Apple private key associated with the App ID.
   Download the `.p8` file and keep its contents secret.
4. Record the Services ID, Developer Team ID, key ID, and complete PEM key.

Set the public Services ID in the provider and resolve the remaining values
only in backend regions, using your application's generated Taon environment
variables:

```ts
constructor() {
  super();
  this.socialLogin.apple.enabled = true;
  this.socialLogin.apple.appleClientId = ENV_APPLE_CLIENT_ID;
}

async _() {
  //#region @backend
  this.socialLogin.apple.appleTeamId = await ENV_APPLE_TEAM_ID();
  this.socialLogin.apple.appleKeyId = await ENV_APPLE_KEY_ID();
  this.socialLogin.apple.applePrivateKey = await ENV_APPLE_PRIVATE_KEY();
  //#endregion
  await super._();
}
```

The names above represent your generated environment exports. Configure secrets
through Taon's encrypted environment mechanism; do not commit plaintext keys.
The key can contain real newlines or escaped `\n` sequences. Taon generates
the ES256 client secret automatically; do not supply an `appleSecret`.

Apple requires a publicly reachable HTTPS return URL. For local development,
use an HTTPS domain or tunnel and configure the Taon context's frontend/backend
hosts so the generated return URL uses that domain. Register the same URL with
Apple. On Cloudflare Workers, configure the secrets using Taon's normal Worker
environment mechanism and deploy the database schema including
`TaonSessionAppleStateEntity` before enabling the provider.

Only the email scope is requested. Apple may provide a private relay address
when the user chooses Hide My Email; Taon accepts that verified address and uses
Apple's stable subject, not the email, to identify returning users. A missing
or unverified email is rejected. Apple profile names are not requested or
processed.

## Profile username

The Change Username tab follows Change Password. Saving first checks
availability, and the server repeats the check and relies on the existing
unique username index to prevent concurrent duplicate updates. Usernames
are trimmed and must contain 1 to 255 characters.

## Session metadata and lifecycle

New sessions capture the initiating request's user agent, resolved client
IP, a browser/OS device label where recognizable, login time, last activity,
expiry, identity ID, and authentication provider.

Client IP resolution uses `req.ip` from Taon's runtime adapter, falling back
to the connection's remote address. Session code does not independently
trust forwarding headers. Configure the deployment's trusted proxy boundary
correctly; Express and the Cloudflare adapter remain responsible for that
boundary. Device labels and user agents are descriptive, not authentication
evidence.

Access tokens and refresh-token records reference the Session. Authenticated
requests update activity, refresh extends expiry, and logout revokes the
Session. Refresh cookies use `/` so logout receives them. Older tokens without
a session reference remain supported until expiry.

## Backoffice

The Sessions section lists unrevoked, unexpired sessions. Expanded rows and
the routed Session page use the same details component and preserve the
Admin outlet. Session APIs require a super user and return explicit safe
fields; token hashes and password hashes are not exposed.

The entity changes include nullable Session identity/provider columns, a
larger user-agent column, and a unique provider/provider-user-ID identity
index. Apply these through the application's normal Taon schema management
before deployment. Existing duplicate provider identities must be resolved
before applying the unique index. Older sessions are not backfilled with
request metadata that is no longer available.
