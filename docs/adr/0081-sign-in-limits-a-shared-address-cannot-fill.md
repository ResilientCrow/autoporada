# 0081 — Sign-in limits a shared address cannot fill

Amends plan §4 (the `/auth/*` row of the rate limits).

## Context

Plan §4 limits every `/auth/*` route per client address, loosely, because
the whole school reaches the app from one NAT address. All four routes
counted against one bucket of 600 a minute. One pupil looping
`/auth/login` or `/auth/logout` from the school network filled it, and
then nobody in the building could finish a sign-in or step up, including
people already half-way through one.

## Decision

1. **`/auth/login` and `/auth/logout` stay limited per address** (`auth`,
   600 a minute). They are the only sign-in routes with nothing else to key
   on; the number is still for the smoke test to tune.
2. **`/auth/callback` is counted per sign-in cookie** (`authCallback`, 10 a
   minute per cookie; a request without a well-formed cookie is counted by
   address). A real cookie comes from one `/auth/login` and finishes once,
   and a sign-in that started before a flood still completes.
3. **`/auth/step-up` is counted per signed-in person** (`authStepUp`, 20 a
   minute).
4. **The mechanism:** a limit's key may be `request`; the route then gives
   `limitKey(request)`, and without one the request counts by address.

## Consequences

- A cookie is checked for its form only, so a script can mint its own and
  each counts apart: the callback has no ceiling for such requests. Each
  costs one indexed lookup in `auth_transactions` and a redirect, the same as a
  forged session cookie on any session route. Counting them by address
  instead would hand the shared address back to whoever floods it.

- A flood of sign-in starts from the school still stops new sign-ins for
  as long as it lasts. Only the per-address limit stands between the app
  and an anonymous flood; raising it, or keying it on something better
  behind the school's proxy, is a decision for the smoke test.
