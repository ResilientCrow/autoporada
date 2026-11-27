# 0079 — A simple install beside the hardened one

Adds to ADR 0008 (Docker Compose on school infrastructure) and ADR 0078
(images from the school's Gitea). Loosens, for this install only, the
certificate rule of ADR 0003 and the two registrations of ADR 0021.

## Context

The hardened install (`deploy/compose.yaml`) needs a clone of the repository,
`install.sh` run as root, two Entra registrations with a certificate each and
ports 80 and 443 for its own Caddy. The school's IT asked for one compose file
that takes a port, the Microsoft 365 details and an e-mail address, behind the
reverse proxy the school already runs.

## Decision

1. **`deploy/simple/compose.yaml` is a second, self-contained install.** It
   needs only itself and a `.env` (`deploy/simple/.env.example`). It pulls the
   released images and never builds. Guide: `docs/SIMPLE-INSTALL.md`.
2. **No Caddy.** The web publishes `PORT` in plain HTTP; the school's proxy
   terminates TLS, forwards `Host` and sets `X-Forwarded-For`. The port is
   bound to `127.0.0.1` unless `BIND` names another address.
3. **One Entra registration with a client secret.** The web and the worker
   share it. The app takes a client secret in production only when
   `OIDC_CLIENT_SECRET_IN_PRODUCTION=allow` is set, which only this compose
   file does; the hardened install is unchanged and still refuses a secret.
4. **The database passwords are made by an `init` service** on the first
   start and kept in named volumes, one per reader (Postgres, the owner, the
   web, the worker), so each service still sees only its own login. The
   first-start role script is carried inline; a test keeps it equal to
   `deploy/postgres/initdb/10-roles.sh`.
5. **The Images workflow also tags `latest`**, which this install pulls when
   `APP_VERSION` is not set.

## Consequences

- A client secret is weaker than a certificate: it sits in `.env` in plain
  text, it is shared by the web and the worker, and it expires. Whoever reads
  `.env` can send mail as the app's mailbox (or as any mailbox, if `Mail.Send`
  was granted in Entra instead of scoped in Exchange).
- The app trusts the school's proxy for the client address and for HTTPS.
- `lint:compose` and `check-deploy.sh` cover the hardened install only.
- A school that wants the stronger separation moves to the hardened install;
  the database volume can be carried over.
