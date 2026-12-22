# Deploying the Niks Collection server to AWS EC2

The API runs on the **same EC2 machine as the chess game** (see the chess repo's `DEPLOYMENT.md`), next to it.
The shop frontend stays on **Vercel** and calls this API over HTTPS.

```
Vercel (shop + admin pages)
        │  https://niks-api.jashdevkar.in/...
        ▼
┌──────────────────── AWS EC2 (Ubuntu) ────────────────────┐
│  Nginx (80/443, Let's Encrypt)                           │
│    ├── chess.jashdevkar.in    → chess site + :8000       │
│    ├── jashdevkar.in          → portfolio                │
│    └── niks-api.jashdevkar.in → proxy to 127.0.0.1:8001  │
│                                                          │
│  PM2 ── chess-server (:8000)                             │
│      └─ niks-server  (:8001, only reachable from inside) │
└──────────────────────────────────────────────────────────┘
        │                         │
   MongoDB Atlas             Cloudinary
   (data)                    (photos, videos)
```

The API address `niks-api.jashdevkar.in` is used throughout. If Niks gets its own domain later, use
`api.<that domain>` instead: only the DNS record, the Nginx `server_name`, the certificate and
Vercel's `VITE_API_URL` change.

| Piece | Where it lives |
|---|---|
| Code on server | `~/niks-server` (cloned from `jashDevkar/Niks-collection-server`) |
| Server env vars | `~/niks-server/.env` (created by hand, never committed) |
| Process | PM2, name `niks-server`, port `8001` |
| Nginx site config | `/etc/nginx/sites-available/niks-api` |
| DNS | BigRock → Manage DNS → A record `niks-api` |
| Frontend setting | Vercel → Project → Settings → Environment Variables → `VITE_API_URL` |

---

## Before you start

1. **Push the latest server code** to GitHub `main`. The server pulls from there.
2. **Change the MongoDB Atlas password** (Atlas → Database Access → Edit → Edit Password) and put the new
   connection string in the server's `.env` in Step 4. The old one appeared in a chat log.
3. **Add swap if the machine has none.** Two Node apps now share about 1 GB of RAM, and admin video uploads
   (up to 50 MB) are held in memory while they're sent to Cloudinary. Without swap, a memory spike kills a
   process instead of slowing it down:
   ```bash
   free -h                                   # "Swap: 0B" means none
   sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile
   sudo mkswap /swapfile && sudo swapon /swapfile
   grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   free -h                                   # Swap: 1.0Gi
   ```

Nothing new needs opening in the security group: ports 80 and 443 are already open, and 8001 must stay closed.

---

## Step 1: Point the API address at the server (DNS)

BigRock → **Manage DNS Records → A → Add record**: Domain/Sub-domain `niks-api`, IPv4 your **Elastic IP**
(EC2 → Elastic IPs), lowest TTL.

```bash
dig +short niks-api.jashdevkar.in @8.8.8.8     # should print the Elastic IP
```

Do this first: DNS can take a while to spread, and Step 7 (HTTPS) needs it.

## Step 2: Give the server read access to this repo (second deploy key)

A GitHub deploy key works for **one repo only**, and the existing `~/.ssh/github_deploy` belongs to the chess repo.
Make a second key and give it its own host name, so git knows which key goes with which repo:

```bash
ssh-keygen -t ed25519 -C "niks-ec2-deploy" -f ~/.ssh/github_deploy_niks -N ""
cat ~/.ssh/github_deploy_niks.pub          # copy this
```
GitHub → `Niks-collection-server` → **Settings → Deploy keys → Add deploy key**: paste it, leave
"Allow write access" **unchecked**.

```bash
cat >> ~/.ssh/config <<'EOF'

Host github-niks
  HostName github.com
  IdentityFile ~/.ssh/github_deploy_niks
  IdentitiesOnly yes
EOF

ssh -T git@github-niks                     # "Hi jashDevkar/Niks-collection-server! You've successfully authenticated"
cd ~ && git clone git@github-niks:jashDevkar/Niks-collection-server.git niks-server
```

`github-niks` is only a nickname in `~/.ssh/config`: it still connects to github.com, but with the Niks key.
The chess repo keeps using `git@github.com:` with its own key.

## Step 3: Install the dependencies

```bash
cd ~/niks-server
npm ci --omit=dev
```

`--omit=dev` skips tools only used on a laptop (nodemon), which saves disk and memory.

## Step 4: Create the `.env`

```bash
nano ~/niks-server/.env
chmod 600 ~/niks-server/.env               # readable by you only
```

Paste these and fill in the values (copy them from your laptop's `server/.env`, with the **new** Atlas password):

```
NODE_ENV=production
PORT=8001
HOST=127.0.0.1
MONGODB_URI=mongodb+srv://…/niks-collection?…
JWT_SECRET=…
ADMIN_EMAIL=…
ADMIN_PASSWORD=…
SMTP_HOST=…
SMTP_MAIL=…
SMTP_PASSWORD=…
CLOUDINARY_CLOUD_NAME=…
CLOUDINARY_API_KEY=…
CLOUDINARY_API_SECRET=…
```

- `PORT=8001`: the chess server already uses 8000.
- `HOST=127.0.0.1`: listen only inside the machine, so the only way in is through Nginx and HTTPS.
- `NODE_ENV=production`: if email fails, sign-up codes are **not** printed to the log.

## Step 5: Let MongoDB Atlas accept the server

Atlas → **Network Access → Add IP Address** → your Elastic IP (it becomes `x.x.x.x/32`).
Atlas refuses connections from addresses that aren't on this list; the server would exit with
"Couldn't connect to MongoDB".

## Step 6: Run it with PM2

```bash
cd ~/niks-server
pm2 start npm --name niks-server --max-memory-restart 350M -- start
pm2 save                                   # remember it for reboots (pm2 startup was already set up for chess)

pm2 status                                 # niks-server and chess-server both "online"
pm2 logs niks-server --lines 20            # "Connected to MongoDB" and "listening on 127.0.0.1:8001"
curl -s http://127.0.0.1:8001/             # {"status":200,"error":null,"data":{…}}
```

`--max-memory-restart 350M` restarts the API if it ever grows past 350 MB, so it can't squeeze out the chess game.

## Step 7: Nginx site and HTTPS

```bash
sudo tee /etc/nginx/sites-available/niks-api > /dev/null <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name niks-api.jashdevkar.in;

    # Admin uploads: photos up to 5 MB each (6 at a time), videos up to 50 MB.
    # Nginx's default limit is 1 MB, which would reject most photos.
    client_max_body_size 60m;

    location / {
        proxy_pass http://127.0.0.1:8001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # A video upload waits while it's sent on to Cloudinary.
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
EOF

sudo ln -sf /etc/nginx/sites-available/niks-api /etc/nginx/sites-enabled/niks-api
sudo nginx -t && sudo systemctl reload nginx

curl -s http://niks-api.jashdevkar.in/     # same JSON as above, through Nginx

sudo certbot --nginx -d niks-api.jashdevkar.in   # choose "redirect" if asked
curl -s https://niks-api.jashdevkar.in/shop/categories | head -c 200
```

Nginx picks the site by `server_name`, so this block doesn't affect chess or the portfolio.

## Step 8: Point the Vercel frontend at it

Vercel → the frontend project → **Settings → Environment Variables** → add
`VITE_API_URL` = `https://niks-api.jashdevkar.in` (Production), then **Deployments → Redeploy** the latest one.

Vite bakes this value into the build, so changing the variable alone does nothing until a new build runs.
Then on the live site: log in to `/admin`, open Products, and upload a photo to check the whole path
(Vercel → Nginx → Node → Cloudinary → Atlas).

Once everything works, turn off the old Render service so there's only one copy of the API.

---

## Updating after you push new server code

```bash
cd ~/niks-server && git pull && npm ci --omit=dev && pm2 restart niks-server
pm2 logs niks-server --lines 20
```

The `.env` is not in git, so `git pull` never touches it. New settings must be added to it by hand.

## Useful commands

| Task | Command |
|---|---|
| Status of both apps | `pm2 status` |
| API logs | `pm2 logs niks-server --lines 50` |
| Restart API | `pm2 restart niks-server` |
| Memory | `free -h` and `pm2 monit` |
| Test Nginx config | `sudo nginx -t` |
| Nginx errors | `sudo tail -50 /var/log/nginx/error.log` |

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `niks-server` keeps restarting, log says "Couldn't connect to MongoDB" | Elastic IP not on Atlas Network Access, or wrong `MONGODB_URI` |
| `502 Bad Gateway` | API is down (`pm2 status`), or `PORT` in `.env` isn't 8001 |
| Photo upload fails with `413 Request Entity Too Large` | `client_max_body_size` missing from the Nginx site |
| Site works but admin says "Can't reach the server" | Vercel's `VITE_API_URL` not set, or not redeployed after setting it |
| Upload fails with "Photo storage isn't set up" | `CLOUDINARY_*` missing from `.env` (then `pm2 restart niks-server`) |
| Sign-up code emails don't arrive | `SMTP_*` values; check `pm2 logs niks-server` |
| Chess got slow or restarted after this was added | Out of memory: add swap (see "Before you start") |
