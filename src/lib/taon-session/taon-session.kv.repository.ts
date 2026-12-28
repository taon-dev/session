//#region imports

import type express from 'express';
import { apiPrefix, TaonBaseKvRepository, TaonRepository } from 'taon/src';
import { UtilsJwt } from 'tnp-core/src';

import { TaonSessionProvider } from './taon-session.provider';

//#endregion

@TaonRepository({
  className: 'TaonSessionKvRepository',
})
export class TaonSessionKvRepository extends TaonBaseKvRepository<
  Record<
    string,
    {
      userId: number;
      expiresAt: number;
      sessionId?: number;
    }
  >
> {
  taonSessionProvider = this.inject(TaonSessionProvider);

  //#region create access token
  public async createAccessToken(
    userId: number,
    sessionId?: number,
  ): Promise<string> {
    //#region @websqlFunc
    return await UtilsJwt.sign(
      { userId, sessionId },
      this.taonSessionProvider.cookies.ACCESS_TOKEN_SECRET,
      {
        expiresIn:
          this.taonSessionProvider.cookies.ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      },
    );
    //#endregion
  }
  //#endregion

  //#region create refresh token
  public async createRefreshToken(
    userId: number,
    sessionId?: number,
  ): Promise<string> {
    //#region @websqlFunc
    const rtId = crypto.randomUUID();

    const expiresAt =
      Date.now() +
      this.taonSessionProvider.cookies.REFRESH_TOKEN_EXPIRES_SECONDS * 1000;

    await this.set(rtId, { userId, expiresAt, sessionId });

    const token = await UtilsJwt.sign(
      { rtId },
      this.taonSessionProvider.cookies.REFRESH_TOKEN_SECRET,
      {
        expiresIn:
          this.taonSessionProvider.cookies.REFRESH_TOKEN_EXPIRES_SECONDS,
      },
    );

    return token;
    //#endregion
  }
  //#endregion

  //#region set auth cookies
  public setAuthCookies(
    res: express.Response,
    accessToken: string,
    refreshToken: string,
  ): void {
    //#region @websqlFunc
    const pathForCookies = `/${apiPrefix}/${this.ctx.contextName}/`;

    // console.log({ pathForCookies });

    res.cookie(
      this.taonSessionProvider.cookies.accessTokenCookieName,
      accessToken,
      {
        httpOnly: this.taonSessionProvider.cookies.httpOnly,
        secure: this.taonSessionProvider.cookies.secure, // set true in production (HTTPS)
        sameSite: 'lax',
        path: pathForCookies,
        maxAge:
          1000 *
          this.taonSessionProvider.cookies.ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      },
    );

    res.cookie(
      this.taonSessionProvider.cookies.refreshTokenCookieName,
      refreshToken,
      {
        httpOnly: this.taonSessionProvider.cookies.httpOnly,
        secure: this.taonSessionProvider.cookies.secure,
        sameSite: 'strict',
        path: pathForCookies,
        maxAge:
          1000 * this.taonSessionProvider.cookies.REFRESH_TOKEN_EXPIRES_SECONDS,
      },
    );
    //#endregion
  }
  //#endregion

  //#region clear auth cookies
  public clearAuthCookies(res: express.Response): void {
    //#region @websqlFunc
    const pathForCookies = `/${apiPrefix}/${this.ctx.contextName}/`;
    for (const path of [pathForCookies, '/']) {
      res.cookie(this.taonSessionProvider.cookies.accessTokenCookieName, '', {
        maxAge: 0,
        path,
      });
      res.cookie(this.taonSessionProvider.cookies.refreshTokenCookieName, '', {
        maxAge: 0,
        path,
      });
    }
    //#endregion
  }
  //#endregion

  //#region delete user refresh tokens
  public async deleteUserRefreshTokens(userId: number): Promise<void> {
    //#region @websqlFunc
    const entries = await this.getAllData();
    for (const [key, session] of Object.entries(entries)) {
      if (session?.userId === userId) {
        await this.delete(key);
      }
    }
    //#endregion
  }
  //#endregion

  //#region get token from request
  public getTokenFromRequest(req: express.Request): string | null {
    //#region @websqlFunc
    const cookieToken = (req.cookies || {})[
      this.taonSessionProvider.cookies.accessTokenCookieName
    ];

    const authHeader = req.headers['authorization'];
    const headerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7)
        : null;

    return cookieToken || headerToken || null;
    //#endregion
  }
  //#endregion
}
