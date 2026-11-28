# Deploying the Finance Dashboard to Render

The whole app is one service: PocketBase stores the data, runs the API and serves the
dashboard from `pb_public/`. Render builds it from the `Dockerfile` and keeps the
database on a persistent disk.

## Cost

| What | Why | Price |
|---|---|---|
| Starter web service | The smallest plan that can attach a disk | about $7/month |
| 1 GB persistent disk | Holds `pb_data` (your database) | about $0.25/month |

The **free plan won't work for this app**. Free services have no persistent disk, so every
deploy, restart or sleep would **wipe all your data**.

## 1. Put the code on GitHub

1. Create a new **private** repository on github.com, for example `finance-dashboard`.
   Don't add a README or .gitignore.
2. In this folder, run:

   ```bash
   git commit -m "Finance dashboard with PocketBase"
   git remote add origin https://github.com/<your-username>/finance-dashboard.git
   git push -u origin main
   ```

## 2. Create the service on Render

1. Sign in at https://dashboard.render.com and connect your GitHub account.
2. Click **New → Blueprint**, then choose the `finance-dashboard` repository.
   Render reads `render.yaml` and sets up:
   - a Docker web service named `finance-dashboard` (Starter plan, Oregon region)
   - a 1 GB disk mounted at `/pb/pb_data`
   - a health check on `/api/health`
3. Fill in the two secret values it asks for:
   - `PB_ADMIN_EMAIL`: the email for your PocketBase admin login
   - `PB_ADMIN_PASSWORD`: a strong password, at least 10 characters
4. Click **Apply**. The first build takes 2–4 minutes.

## 3. Use it

- Dashboard: `https://finance-dashboard-xxxx.onrender.com`. Click **Create an account**.
- Admin panel: `https://finance-dashboard-xxxx.onrender.com/_/`. Log in with
  `PB_ADMIN_EMAIL` and `PB_ADMIN_PASSWORD`.

### Recommended after the first deploy

In the admin panel, open **Settings**:

- **Application → Application URL:** set it to your Render URL.
- **Collections → users → Options:** if only you should use the app, turn off sign-ups by
  setting the users collection's **Create rule** to admin-only, after you've made your own
  account.
- **Backups:** turn on scheduled backups, which are stored on the disk. You can also
  download a backup from that page at any time.

## Updating the app

Push to `main` and Render redeploys automatically (`autoDeploy: true`):

```bash
git add -A
git commit -m "Describe your change"
git push
```

Your data stays safe on the disk. Services with a disk restart in place, so expect a few
seconds of downtime per deploy.

> Note: the admin account is re-synced from `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` on every
> start. To change the admin password, change it in Render's **Environment** tab, not in the
> admin panel. If you remove both variables, the admin account stays as it is.

## Changing the database structure

Add a new file in `pb_migrations/` and push. Migrations run automatically when the server
starts.

## Running locally

```bash
./start.sh
```

Then open http://127.0.0.1:8090. Local data is in `pb_data/` and is never uploaded.
