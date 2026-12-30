# BESAB Worker deployment

This branch contains the Cloudflare Worker. Production builds must use the `worker` branch; `main/cells.json` contains the data snapshot and must not trigger builds. Disable preview builds for the data branch.

Deploy command: `npx wrangler deploy`.

Configure `GITHUB_TOKEN` and `UPLOAD_SECRET` as runtime secrets in Cloudflare, never in the repository or app source. Uploads remain disabled until both are configured. This is an owner-only test, not a public upload API.
