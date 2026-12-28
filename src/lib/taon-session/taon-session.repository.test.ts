import {
  ACCOUNT_DELETION_RECENT_AUTH_MS,
  isRecentAuthentication,
} from './taon-session.repository';

describe('account deletion recent authentication', () => {
  const now = Date.now();

  it('accepts a session created within the five-minute window', () => {
    expect(
      isRecentAuthentication(
        new Date(now - ACCOUNT_DELETION_RECENT_AUTH_MS),
        now,
      ),
    ).toBe(true);
  });

  it('rejects stale, future, and invalid session timestamps', () => {
    expect(
      isRecentAuthentication(
        new Date(now - ACCOUNT_DELETION_RECENT_AUTH_MS - 1),
        now,
      ),
    ).toBe(false);
    expect(isRecentAuthentication(new Date(now + 1), now)).toBe(false);
    expect(isRecentAuthentication('not-a-date', now)).toBe(false);
  });
});
