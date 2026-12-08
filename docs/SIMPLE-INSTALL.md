# Simple install

One `compose.yaml`, one `.env`: a port, the Microsoft 365 details and the
sender's e-mail address. No clone of the repository, no install script, no
certificates. The trade-offs against the hardened install
([DEPLOYMENT.md](DEPLOYMENT.md)) are in [ADR 0079](adr/0079-simple-install.md).

You need a 64-bit x86 server with Docker Engine 27 or newer and the compose
plugin 2.23.1 or newer (`docker compose version`; older ones refuse the file),
a reverse
proxy that serves HTTPS for the app's address, and a way out to
`login.microsoftonline.com`, `graph.microsoft.com` and the Gitea.

## 1. Microsoft 365 (once)

In Entra, **App registrations → New registration**:

| Field | Value |
|---|---|
| Name | `Autoporada` |
| Supported account types | This organizational directory only |
| Redirect URI | Platform **Web**: `https://<the app's address>/auth/callback` |

Then:

1. **Overview**: copy the *Directory (tenant) ID* and the *Application
   (client) ID*.
2. **Certificates & secrets → New client secret**: copy the *Value*. It
   expires; put the date in a calendar (a new one goes into `.env`, then
   `docker compose up -d`).
3. **Authentication**: leave the implicit grant options (access tokens, ID
   tokens) unchecked.
4. **Token configuration → Add optional claim → ID token**: add `acct`,
   `auth_time`, `email` and `upn`, then edit the `upn` claim and turn on
   **Externally authenticated**. Without these claims the app refuses every
   sign-in ([ENTRA-SETUP.md](ENTRA-SETUP.md) §1.3 says why).
5. **API permissions** (Microsoft Graph): delegated `openid`, `profile`,
   `email`, `User.Read`. For people search (`DIRECTORY=graph`) add the
   application permission `User.ReadBasic.All` and grant admin consent.
6. **Mail**: the app sends from one shared mailbox. Either limit the
   registration to that mailbox in Exchange ([ENTRA-SETUP.md](ENTRA-SETUP.md)
   §3, recommended), or add the application permission `Mail.Send` with
   admin consent, which covers every mailbox of the tenant.
7. Find the *Object ID* of the person who will be the first headmaster
   (**Users →** the person **→ Object ID**).

## 2. The server

```sh
mkdir autoporada && cd autoporada
# Put compose.yaml and .env.example from deploy/simple/ here, then:
cp .env.example .env && chmod 600 .env
```

Fill in `.env`:

| Key | What |
|---|---|
| `PORT` | The port the app listens on, plain HTTP |
| `BIND` | Optional: the address the port is bound to. `127.0.0.1` by default (a proxy on the same server); for a proxy on another machine, this server's address on the network they share. A proxy that itself runs in a Docker container cannot reach the host's `127.0.0.1`: use the Docker bridge address (often `172.17.0.1`) |
| `APP_URL` | The address people open, `https://…`, no slash at the end |
| `M365_TENANT_ID`, `M365_CLIENT_ID`, `M365_CLIENT_SECRET` | From step 1 |
| `HEADMASTER_OID` | The Object ID from step 1.7; empty it after the first sign-in |
| `MAIL_FROM` | The shared mailbox |
| `IMAGE_PREFIX` | `<gitea host>/<owner>/`, as the Gitea's **Packages** page shows it |
| `APP_VERSION` | The release to run, such as `v0.9.2` (a tag the Packages page lists). Set it: `latest` follows every published tag, test tags included |

If the packages are not public (the owner's profile is not public), `docker login <gitea host>`
first, with a Gitea user and an access token that has only the `read:package` scope.

```sh
docker compose up -d
docker compose ps        # web and worker turn healthy within a minute
```

The database passwords are made on the first start and kept in Docker
volumes; nothing else is written to the server.

## 3. The reverse proxy

Point it at `http://<server>:PORT`. It must:

- serve HTTPS at the address in `APP_URL`;
- pass the `Host` header on unchanged;
- set `X-Forwarded-For` itself, replacing whatever the client sent (the
  rate limits key on its last entry);
- allow request bodies up to 10 MB, and give up on a body still arriving
  after 60 seconds (the hardened install's Caddy: `read_body 60s`);
- send `Strict-Transport-Security` (the hardened install's Caddy sends
  `max-age=86400` unless `HSTS_MAX_AGE` raises it).

Only the proxy may reach the port: the app believes whoever connects about
the client's address. Never bind it to a public address.

## Update, logs, backup

```sh
docker compose pull && docker compose up -d      # update
docker compose logs -f web worker                # logs
docker compose exec -T postgres pg_dump -U pgadmin -Fc autoporada > autoporada.dump
docker compose run --rm migrate jobs:status      # the job queues
docker compose run --rm migrate jobs:redrive --id <job id>   # read OPERATIONS.md "E-mail" first
```

Keep the dumps off this server and make them every night: the backup
section of [OPERATIONS.md](OPERATIONS.md) has a script and a cron line; for
this install, set `STACK` in the script to the folder with `compose.yaml`.

`docker compose down` keeps the data; `docker compose down -v` deletes the
database and its passwords.
