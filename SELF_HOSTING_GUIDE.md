# ScreenCraft Self-Hosting & Custom Domain Guide

This guide walks you through running **ScreenCraft** on your own local server (Linux, macOS, Windows, Raspberry Pi, or a VPS) and publishing it securely under your own domain name (for example, `https://display.yourdomain.com`) with free HTTPS and full WebSocket (`/ws`) live sync support.

---

## Part 1: Run ScreenCraft on a Local Server

### 1. Prerequisites
- **Node.js 20 or newer** (LTS recommended) — check with `node -v`
- **Git** (optional, if cloning from GitHub)

### 2. Install & Build
Clone your repository (or extract the downloaded ZIP) on your server, then run:

```bash
cd screencraft
npm install --include=dev
npm run build
```

### 3. Configure Environment Variables
Create a `.env` file in the project root:

```bash
cp .env.example .env
```

Edit `.env` and set your production values:

```env
NODE_ENV=production
PORT=3000

# Recommended: set strong admin credentials here (or leave blank to create via browser on first launch)
ADMIN_USER_ID=admin
ADMIN_PASSWORD=ReplaceWithAStrongPassword!2026
```

> **Note:** ScreenCraft automatically creates `data/signage.db` and `data/uploads/` on startup with owner-only permissions (`0700` / `0600`).

### 4. Start the Server (Quick Test)

```bash
NODE_ENV=production npx tsx server.ts
```

Verify it is running:
- **Admin Console (on the server):** `http://localhost:3000`
- **TV Display Mode (on any TV on the same Wi-Fi/LAN):** `http://<SERVER-LAN-IP>:3000/tv`

To find your server's local LAN IP:
- **Linux:** `hostname -I`
- **macOS:** `ipconfig getifaddr en0`
- **Windows:** `ipconfig` (look for `IPv4 Address`)

If other devices on your Wi-Fi cannot connect, allow port `3000` in your local firewall (for example on Ubuntu: `sudo ufw allow 3000/tcp`).

### 5. Keep ScreenCraft Running 24/7 (Auto-Start on Reboot)

#### Option A: Using PM2 (Works on Linux, macOS, and Windows)

```bash
npm install -g pm2
NODE_ENV=production pm2 start "npx tsx server.ts" --name screencraft
pm2 save
pm2 startup
```

Useful PM2 commands:
- `pm2 status` — check server status
- `pm2 logs screencraft` — inspect live logs
- `pm2 restart screencraft` — restart after updates

#### Option B: Using systemd (Ubuntu / Debian Linux)

Create `/etc/systemd/system/screencraft.service` (replace `YOUR_USER` and `/path/to/screencraft`):

```ini
[Unit]
Description=ScreenCraft Digital Signage Server
After=network.target

[Service]
Type=simple
User=YOUR_USER
WorkingDirectory=/path/to/screencraft
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npx tsx server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now screencraft
sudo systemctl status screencraft
```

---

## Part 2: Publish ScreenCraft on Your Own Domain Name (with HTTPS)

Choose **Method 1** if your server is inside a home/office network (no router port forwarding or static IP required), or **Method 2** if you have a cloud VPS or a static public IP.

---

### Method 1: Cloudflare Tunnel (Easiest for Home/Office Local Servers)

Cloudflare Tunnel exposes `http://localhost:3000` securely to your custom domain with **free HTTPS**, **WebSocket (`/ws`) support**, and **no open router ports**.

1. **Add your domain to Cloudflare (Free Plan):**
   - Sign in to [dash.cloudflare.com](https://dash.cloudflare.com/), add your domain, and update your registrar's nameservers to Cloudflare's nameservers.
2. **Create a Tunnel:**
   - Go to **Zero Trust → Networks → Tunnels → Create a tunnel**.
   - Choose **Cloudflared**, name it `screencraft`, and follow the on-screen commands to install and register `cloudflared` as a service on your local server.
3. **Connect Your Domain:**
   - Under the tunnel's **Public Hostname** tab, click **Add a public hostname**:
     - **Subdomain:** `display` (or leave blank for root domain)
     - **Domain:** `yourdomain.com`
     - **Service Type:** `HTTP`
     - **URL:** `localhost:3000`
4. **Save & Open:**
   - Admin Console: `https://display.yourdomain.com`
   - TV Display Mode: `https://display.yourdomain.com/tv`
   - Live sync (`wss://display.yourdomain.com/ws`) and HSTS work automatically.

---

### Method 2: Nginx Reverse Proxy + Free Let's Encrypt SSL (VPS or Port-Forwarded Local Server)

#### Step 1: Point Your Domain DNS to Your Server
In your domain registrar's DNS settings, create an **A record**:
- **Type:** `A`
- **Host / Name:** `display` (for `display.yourdomain.com`) or `@` (for `yourdomain.com`)
- **Value:** Your server's public IPv4 address
- **TTL:** Auto / 300s

*(If hosting at home/office instead of a VPS, forward TCP ports `80` and `443` on your router to your server's local LAN IP.)*

#### Step 2: Install Nginx & Certbot (Ubuntu / Debian)

```bash
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx
sudo ufw allow 'Nginx Full'
```

#### Step 3: Create the Nginx Site Configuration
Create `/etc/nginx/sites-available/screencraft` (replace `display.yourdomain.com` with your domain):

```nginx
server {
    listen 80;
    server_name display.yourdomain.com;

    # Allow uploads up to 160 MB (matches ScreenCraft's 150 MB video upload limit)
    client_max_body_size 160M;

    # WebSocket live sync endpoint (/ws)
    location /ws {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }

    # Web app & REST API
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

Enable the site and reload Nginx:

```bash
sudo ln -s /etc/nginx/sites-available/screencraft /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

#### Step 4: Enable Automatic Free HTTPS (SSL/TLS)

```bash
sudo certbot --nginx -d display.yourdomain.com
```

Certbot automatically obtains a Let's Encrypt certificate, redirects HTTP → HTTPS, and sets up automatic renewal.

> **Alternative (Caddy — Zero-Config HTTPS):** If you prefer [Caddy](https://caddyserver.com/) over Nginx + Certbot, a 4-line `/etc/caddy/Caddyfile` handles automatic HTTPS, WebSockets, and headers automatically:
> ```caddy
> display.yourdomain.com {
>     reverse_proxy 127.0.0.1:3000
> }
> ```

---

## Part 3: Production Security, Backups & Updates

1. **Lock Down Local Port 3000:** Once published behind Cloudflare Tunnel, Nginx, or Caddy, remove any public firewall rule for port `3000` so traffic enters only over HTTPS (`443`).
2. **Back Up Your Data Regularly:** All displays, layouts, playlists, and media live inside `data/`:
   ```bash
   # Create a timestamped backup archive
   tar -czf screencraft-backup-$(date +%F).tar.gz data/
   ```
   Copy backups off the server (for example, to an external drive or Google Drive).
3. **Updating ScreenCraft:**
   ```bash
   git pull
   npm install --include=dev
   npm run build
   pm2 restart screencraft   # or: sudo systemctl restart screencraft
   ```
