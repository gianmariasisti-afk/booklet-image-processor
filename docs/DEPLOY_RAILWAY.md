# Deploy on Railway

This puts the app online at a private link, protected by a password. Budget about 15 minutes and $5–10 a month (Railway's Hobby plan plus a small volume). Railway's screens change from time to time; the button names below may differ slightly.

## What you need

- An **Anthropic API key** from [console.anthropic.com](https://console.anthropic.com) (Settings → API keys). The app pays for Claude through this key. A Claude.ai subscription does not cover API calls. Set a monthly spend limit there.
- A **Railway account**: sign up at [railway.com](https://railway.com) with your GitHub account.

## 1. Make the repository private

GitHub → this repository → **Settings** → **General** → scroll to **Danger Zone** → **Change visibility** → **Make private**.

Railway can still deploy a private repository once you grant it access (step 2).

## 2. Create the project

1. Railway dashboard → **New Project** → **Deploy from GitHub repo**.
2. If the repository is not listed, choose **Configure GitHub App** and give Railway access to `booklet-image-processor`.
3. Pick the repository. Railway reads `railway.json` and builds with the `Dockerfile`.
4. Open the service → **Settings** → **Source** → set the **branch** you want to deploy (for example `main`, once the changes are merged there).

The first deploy fails until the variables in step 4 are set. That is expected.

## 3. Add a volume (keeps your data)

Without a volume, every redeploy erases the database and all uploaded images.

1. In the project canvas, right-click the service (or use **+ New** → **Volume**) and attach a volume to it.
2. **Mount path:** `/data`

## 4. Set the variables

Service → **Variables** → add:

| Variable | Value |
|---|---|
| `ANTHROPIC_API_KEY` | your key, `sk-ant-...` |
| `APP_PASSWORD` | the password you will type to sign in, 12+ characters |
| `JWT_SECRET` | a random string of 32+ characters (see below) |
| `TRUST_PROXY` | `1` |

To make `JWT_SECRET`, run `openssl rand -hex 32` in a terminal, or use a password manager to generate a 40-character random password.

Leave `PORT`, `DATABASE_URL` and `UPLOADS_DIR` unset: Railway and the Dockerfile set them.

Saving the variables triggers a new deploy. The build takes a few minutes. Railway marks it healthy when `/api/health` answers.

## 5. Get the link

Service → **Settings** → **Networking** → **Generate Domain**. You get an address like `https://booklet-image-processor-production.up.railway.app`. Open it, enter `APP_PASSWORD`, and upload a page.

## Day-to-day

- **New code:** every push to the deployed branch redeploys automatically.
- **Change the password:** edit `APP_PASSWORD`. Every open session is signed out.
- **Wrong passwords:** 10 failures from one IP lock that IP out for 15 minutes.
- **Logs:** service → **Deployments** → the latest deploy → **View logs**.
- **Keep one instance.** The volume and the job queue live on a single machine. Do not raise the replica count.
- **Backups:** the volume holds everything (`/data/app.db` and `/data/uploads`). Railway offers volume backups in the volume's settings.

## If something goes wrong

| Symptom | Cause |
|---|---|
| Deploy crashes with `APP_PASSWORD must be set…` | The variable is missing or shorter than 12 characters. |
| Deploy crashes with `JWT_SECRET…` | The variable is missing, the default, or shorter than 32 characters. |
| Uploads fail with an authentication error | `ANTHROPIC_API_KEY` is wrong, revoked, or the account has no credit. |
| Archive is empty after a redeploy | No volume, or the mount path is not exactly `/data`. |
