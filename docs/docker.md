# Working on the site with Docker

Everyone works on the site inside the same Docker container. Nobody needs Node or npm installed, and everyone gets the same versions.

## One-time setup

1. Install Docker Desktop from https://www.docker.com/products/docker-desktop/. On Windows it asks to turn on WSL 2. Accept and restart the computer.
2. Open Docker Desktop and wait until it says Docker is running.
3. Get the project and open a terminal in its folder:

   ```sh
   git clone https://github.com/iaevan/mibc-LP.git
   cd mibc-LP
   ```

4. Start the live preview:

   ```sh
   docker compose up site
   ```

   The first start takes a few minutes while it installs packages. Then open http://localhost:3000. Edits to the files show up in the browser.

## Everyday commands

| What | Command |
| --- | --- |
| Live preview at http://localhost:3000 | `docker compose up site` |
| Stop it | Ctrl+C, then `docker compose down` |
| Build the site and run the site checks (do this before every push) | `docker compose run --rm site npm run build` |
| Check TypeScript | `docker compose run --rm site npm run typecheck` |
| Campaign tests | `docker compose run --rm site npm run test:campaigns` |
| Worker preview (ticket desk, admin, cases) at http://localhost:8787 | `docker compose up worker` |
| Any other npm script | `docker compose run --rm site npm run <name>` |
| A terminal inside the container | `docker compose run --rm site bash` |

Every `npm` command in the README works the same way: put `docker compose run --rm site` in front of it.

Git (pull, commit, push) runs on your own computer as usual, not inside the container.

## Adding or updating a package

```sh
docker compose run --rm site npm install <package>
```

This updates `package.json` and `package-lock.json` in your folder. Commit both. Everyone else's container installs the new package by itself the next time it starts, because the start-up script notices that `package-lock.json` changed.

## Cloudflare commands (Wrangler)

Pushing to `main` publishes the site through Cloudflare's GitHub pipeline, so most people never need Wrangler. Commands that talk to Cloudflare (anything with `--remote`, secrets, ticket uploads) need a sign-in, and the browser sign-in (`wrangler login`) does not work from inside the container. Use a token instead:

1. In the Cloudflare dashboard, open My Profile, then API Tokens, and create a token with access to Workers, D1 and KV on the club's account.
2. Create a file named `.env` in the project folder with this line:

   ```sh
   CLOUDFLARE_API_TOKEN=your-token
   ```

   `.env` is gitignored. Never commit it or paste the token anywhere else.

3. Run the command as usual, for example `docker compose run --rm site npm run db:migrate:remote`.

## When something goes wrong

- **Port already in use:** another program or an old container is using 3000 or 8787. Run `docker compose down`, or close the other program. Closing the terminal or stopping a preview from an app can leave the container running in the background; `docker compose down` stops it.
- **Changes do not show in the preview:** save the file again, or run `docker compose restart site`.
- **Packages look broken:** run `docker compose down -v`, then `docker compose up site`. The `-v` deletes only the package and build cache volumes, never your files.
- **Two commands right after packages changed:** wait for the first one to finish installing before starting the second.
- **Slow on Windows:** Docker reads files on C: or D: more slowly than files inside WSL. If the preview feels slow, clone the project into your WSL home folder and run the same commands from a WSL terminal.

## How it is set up

- `Dockerfile`: Node 24 on Debian, plus the start-up script.
- `compose.yaml`: mounts the project folder at `/app`. Packages live in the `node_modules` volume and the Next.js cache in the `next_cache` volume, so they never mix with a Windows `node_modules` folder.
- `docker/entrypoint.sh`: installs packages on the first run and whenever `package-lock.json` changes.
- `next.config.ts`: Windows does not tell the container when a file changes, so inside Docker the dev server checks for changes every second instead. This only applies inside Docker.
- `.github/workflows/docker-check.yml`: GitHub builds the site inside this container whenever the Docker files or packages change, so a broken setup shows up there first.

## Using Claude

Claude reads `CLAUDE.md` and `AGENTS.md` in this folder. They tell it to run every Node, npm and Wrangler command through Docker. In the Claude desktop app, the preview uses `.claude/launch.json`, which starts the same containers. Start Docker Desktop before asking Claude to preview or build the site.
