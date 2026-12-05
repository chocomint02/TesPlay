# Automatic deployment to a VPS

`.github/workflows/deploy.yml` deploys `main` to your server after the **TesPlay checks** workflow passes on a push to `main` (which includes every merged pull request). You can also run it by hand from **Actions → Deploy to VPS → Run workflow**.

Each deploy connects over SSH and runs [`scripts/vps-deploy.sh`](../scripts/vps-deploy.sh) from the TesPlay folder on the server. The script:

1. Fast-forwards the checkout to the commit that passed the checks. It stops without changing anything if the server has uncommitted edits or local-only commits.
2. Runs `docker compose up -d --build --remove-orphans`. Optional services enabled through `COMPOSE_PROFILES` in your `.env` (for example `COMPOSE_PROFILES=tunnel`) are rebuilt too.
3. Waits up to three minutes for the app's Docker health check, prints the app logs if it fails, and removes dangling images when it succeeds.

Your `.env`, database and encryption key on the server are never touched.

## One-time setup

### 1. Create a deploy key on the VPS

Sign in to the VPS as the user that already runs `docker compose` for TesPlay, without `sudo`. Then run:

```sh
# A key used only by GitHub Actions. No passphrase, because Actions can't type one.
ssh-keygen -t ed25519 -N "" -C "tesplay-github-deploy" -f ~/.ssh/tesplay_deploy

# Allow it to log in, with port forwarding, agent forwarding and a terminal disabled.
mkdir -p ~/.ssh && chmod 700 ~/.ssh
echo "restrict $(cat ~/.ssh/tesplay_deploy.pub)" >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys

# Confirm this user can run Docker without sudo. It should list containers, not error.
docker ps
```

### 2. Collect the values for GitHub

Still on the VPS, print the values you will paste into GitHub. Replace `YOUR_HOST` with the address GitHub should connect to (the IP or domain you use for SSH) and `22` with your SSH port if it differs.

```sh
HOST=YOUR_HOST; PORT=22

echo "--- DEPLOY_KNOWN_HOSTS ---"
for f in /etc/ssh/ssh_host_*_key.pub; do
  if [ "$PORT" = 22 ]; then name="$HOST"; else name="[$HOST]:$PORT"; fi
  echo "$name $(cut -d' ' -f1,2 "$f")"
done

echo "--- DEPLOY_USER ---";  whoami
echo "--- DEPLOY_PATH ---";  echo "the folder that contains compose.yaml, e.g. $(pwd)"
echo "--- DEPLOY_SSH_KEY ---"; cat ~/.ssh/tesplay_deploy
```

Copy these straight into GitHub in the next step. Don't paste the private key into chat, email or an issue.

### 3. Add the repository secrets

Open the repository's **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret               | Value                                                                    |
| -------------------- | ------------------------------------------------------------------------ |
| `DEPLOY_HOST`        | The VPS IP address or hostname                                           |
| `DEPLOY_PORT`        | SSH port. Optional; defaults to `22`                                     |
| `DEPLOY_USER`        | The `whoami` output                                                      |
| `DEPLOY_PATH`        | Absolute path of the TesPlay folder on the VPS, e.g. `/home/me/tesplay`  |
| `DEPLOY_SSH_KEY`     | The whole private key, including the `BEGIN` and `END` lines             |
| `DEPLOY_KNOWN_HOSTS` | All the lines printed under `DEPLOY_KNOWN_HOSTS`                         |

Once the secret is saved, delete the private key file from the VPS. The public half stays in `authorized_keys`:

```sh
rm ~/.ssh/tesplay_deploy
```

The job runs in a GitHub environment named `production`, which GitHub creates on the first run. To require your approval before each deploy, add yourself as a required reviewer under **Settings → Environments → production**.

### 4. Test it

Open **Actions → Deploy to VPS → Run workflow**. The log shows each step from the server. Later merges to `main` deploy on their own.

## Troubleshooting

- **Missing deploy secrets**: a secret name is misspelled or empty.
- **Host key verification failed**: `DEPLOY_KNOWN_HOSTS` doesn't match `DEPLOY_HOST`/`DEPLOY_PORT`. Re-run step 2 with the exact host and port.
- **Permission denied (publickey)**: the key in `DEPLOY_SSH_KEY` doesn't match the line added to `authorized_keys`, or `DEPLOY_USER` is wrong.
- **cannot fast-forward / uncommitted edits**: the server's checkout has changes that aren't on `main`. Push them to GitHub through a pull request, or remove them on the server (`git status`, `git log origin/main..HEAD`), then run the workflow again.
- **permission denied while trying to connect to the Docker daemon**: add the user to the `docker` group (`sudo usermod -aG docker "$USER"`, then sign in again). Membership in that group is equivalent to root on the host, so keep the deploy key's private half only in GitHub.

## Turning it off

Disable the workflow under **Actions → Deploy to VPS → ⋯ → Disable workflow**, or remove the `restrict … tesplay-github-deploy` line from `~/.ssh/authorized_keys` on the VPS to revoke access immediately.
