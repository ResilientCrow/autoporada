import type { FailureCause } from '@/contracts';

import type { RouteSpec } from '../pipeline';
import type { AuthDeps } from './deps';
import { callback } from './callback';
import { cookieValue } from '../pipeline';
import { clearCookie, SIGN_IN_COOKIE } from './cookies';
import { login, stepUp } from './login';
import { logout, signOutFailed } from './logout';
import { seeOther, signInFailed } from './outcome';
import { digest, isToken } from './tokens';

/**
 * The sign-in routes. Start and sign-out are limited by client address (plan §4); the return
 * from Entra per sign-in cookie and the step-up per person (ADR 0081). Whatever
 * throws, the browser still gets a redirect to the sign-in page naming the
 * cause (ADR 0044), and the route's cookie is still cleared.
 */
export function authRouteSpecs(
  deps: () => AuthDeps,
): Readonly<Record<'login' | 'callback' | 'stepUp' | 'logout', RouteSpec>> {
  const failed = (cause: FailureCause, cookies: readonly string[] = []) =>
    seeOther(signInFailed(deps().appOrigin, cause), cookies);
  return {
    login: {
      name: 'auth.login',
      access: 'public',
      rateLimit: 'auth',
      handle: (request, ctx) => login(deps(), request, ctx),
      failure: ({ cause }) => failed(cause),
    },
    callback: {
      name: 'auth.callback',
      access: 'public',
      rateLimit: 'authCallback',
      limitKey: (request) => {
        const cookie = cookieValue(request.headers.get('cookie'), SIGN_IN_COOKIE);
        return isToken(cookie) ? digest(cookie) : undefined;
      },
      handle: (request, ctx) => callback(deps(), request, ctx),
      failure: ({ cause }) => failed(cause, [clearCookie(SIGN_IN_COOKIE)]),
    },
    logout: {
      name: 'auth.logout',
      access: 'public',
      rateLimit: 'auth',
      handle: (request, ctx) => logout(deps(), request, ctx),
      failure: ({ cause }) => signOutFailed(deps(), cause),
    },
    stepUp: {
      name: 'auth.stepUp',
      access: 'session',
      rateLimit: 'authStepUp',
      handle: (request, ctx) => stepUp(deps(), request, ctx),
      failure: ({ cause }) => failed(cause),
    },
  };
}
