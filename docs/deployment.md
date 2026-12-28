# Putting the system on a server

One Linux server with Docker runs everything: the screens (behind Caddy, which also handles HTTPS), the server, PostgreSQL,
Redis and the nightly backup. 2 CPUs, 4 GB of memory and 40 GB of disk are enough to start.

All commands run in the project folder on the server. To keep them short:

```bash
alias wms='docker compose --env-file .env.production -f docker-compose.prod.yml'
```

## First time

1. Install Docker, copy the project to the server and open the folder.
2. Create `.env.production` (git-ignored) and make it readable by you only: `chmod 600 .env.production`.

   ```dotenv
   # The name people type in the browser. It must already point at this server, with ports 80 and 443 open.
   SITE_ADDRESS=wms.example.com
   # Generate each one with: openssl rand -hex 32
   POSTGRES_PASSWORD=
   JWT_ACCESS_SECRET=
   JWT_REFRESH_SECRET=
   # Optional: the public home page on its own name, with SITE_ADDRESS for staff only. Several names: separate with commas.
   # Each must already point at this server. Run `wms up -d --build --wait` after changing it.
   # PUBLIC_ADDRESS=example.com, www.example.com
   # Optional
   BACKUP_DIR=./backups
   BACKUP_AT=02:30
   KEEP_DAYS=30
   ```

   **Inside the factory's network only?** Use a name or address of that network and add `TLS_MODE=tls internal`. Browsers
   then warn until Caddy's certificate is trusted on each device. The system needs HTTPS: the login does not last without it.

3. Start it. The database is created and brought up to date by itself:

   ```bash
   wms up -d --build --wait
   ```

4. Once only, add the system data and the first two users. Their passwords go to a file in `deploy/private/`:

   ```bash
   mkdir -p deploy/private && sudo chown 1000 deploy/private
   wms run --rm -v "$PWD/deploy/private:/home/node" api node_modules/.bin/tsx prisma/bootstrap/index.ts
   ```

   Log in as `admin` and as `owner`, choose new passwords, then delete that file.

To move data that already exists instead of step 4, see [Moving existing data](#moving-existing-data).

## A new version

```bash
wms exec backup bash /deploy/backup.sh now
git pull
wms up -d --build --wait
wms exec api node_modules/.bin/tsx prisma/bootstrap/grants.ts
```

The last line adds what the version brought: permissions for the roles that should have them, new built-in roles, and
missing production stages. It changes nothing that is already there and may run twice. If a migration fails, the server
does not start, and `wms logs migrate` says why.

## Backups

Every night at `BACKUP_AT` (Cairo time) the `backup` service writes two files to `BACKUP_DIR`: the database
(`db_<time>.dump`) and the uploaded photos (`uploads_<time>.tgz`). It restores the database into a throwaway one and compares
the number of rows in every table. Only a backup that passed is kept under its name. Backups older than `KEEP_DAYS` are
deleted, except those of the first day of each month.

| What                            | Command                                        |
| ------------------------------- | ---------------------------------------------- |
| Back up now                     | `wms exec backup bash /deploy/backup.sh now`   |
| See the backups                 | `wms exec backup bash /deploy/backup.sh list`  |
| Is the last good one recent?    | `wms exec backup bash /deploy/backup.sh check` |
| What happened during the nights | `wms logs backup`                              |

`wms ps` shows the service as `unhealthy` when there has been no good backup for 26 hours.

**These files are on the same server.** If its disk dies, they die with it. Copy `BACKUP_DIR` to another machine or an
external disk every day. The files hold all the factory's data, so keep the copy private too.

### Restoring

```bash
wms exec backup bash /deploy/backup.sh list
wms stop api
wms exec backup bash /deploy/backup.sh restore 2027-01-15_023000
wms up -d --wait
```

Nothing is deleted: what was live stays in a database called `almarakby_before_<time>` and a folder `.before_<time>` among
the uploads. Remove them by hand when you are sure.

### Moving existing data

On the old computer, make a dump and an archive with one shared time in their names, and copy both to `BACKUP_DIR` on the
server, then restore them as above:

```bash
docker exec almarakby-postgres pg_dump -Fc -U almarakby almarakby > db_2027-01-15_120000.dump
tar -C backend/uploads -czf uploads_2027-01-15_120000.tgz .
```

Afterwards run the `grants.ts` command from [A new version](#a-new-version).

## Good to know

- Only ports 80 and 443 are open. The database and Redis cannot be reached from outside.
- Never run `wms down -v`: `-v` deletes the database and the uploaded files.
- `.env.production` is not in the backups. Keep a copy of it somewhere safe.
- To try all this on your own computer first, use `SITE_ADDRESS=localhost` with `HTTP_PORT=8480` and `HTTPS_PORT=8443`.
