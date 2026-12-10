# Repository workflow

- Before editing, switch to `main` and pull the latest `origin/main`. Preserve local work when syncing and incorporate other contributors' changes.
- After each completed website update, run the appropriate checks, commit the intended source and asset changes, and push directly to `origin/main`.
- GitHub `main` must contain the latest completed website updates. Do not leave deployed changes only on the local machine.
- GitHub has a Cloudflare CI deployment pipeline. Prefer that pipeline; direct Wrangler deployment is also authorized, but does not replace committing and pushing to GitHub.
- Use normal pushes. Never force-push or overwrite another contributor's work.
- Keep all layout changes mobile friendly.
- Do not use em dashes in website copy, metadata, alt text, or project documentation. Use normal sentence punctuation instead.

# Local tools run in Docker

- Run every `node`, `npm`, `npx` and `wrangler` command inside the project's Docker container, not on the host: `docker compose run --rm site <command>`. Setup and commands are in `docs/docker.md`.
- Live preview: `docker compose up site` (http://localhost:3000). Worker preview: `docker compose up worker` (http://localhost:8787).
- The check before every push is `docker compose run --rm site npm run build`.
- Git runs on the host as usual.
- If `docker` is missing or Docker Desktop is not running, tell the user. Do not install Node on the host instead.
- Several people edit this repository, some with their own Claude. Pull before editing, commit only the files you changed, and leave other people's uncommitted work alone.
