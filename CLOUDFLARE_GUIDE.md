# ScreenCraft Cloudflare Setup Guide (`dash.cloudflare.com`)

This step-by-step guide shows how to publish your local **ScreenCraft** server to your own custom domain using **Cloudflare (`dash.cloudflare.com`)** and **Cloudflare Tunnel (`cloudflared`)**.

**Why Cloudflare Tunnel?**
- **Free HTTPS / SSL** automatically on your custom domain
- **Full WebSocket (`wss://`) support** for real-time TV Display sync
- **No router port forwarding** and **no static public IP** needed
- **Hides your home/office IP** behind Cloudflare's network

> **Note on Cloudflare Pages / Workers:** ScreenCraft includes a Node.js + SQLite + WebSocket backend (`server.ts`), so it cannot run as a static site on Cloudflare Pages alone. Running ScreenCraft on your local PC/server and connecting it through **Cloudflare Tunnel** keeps 100% of features working for free.

---

## Prerequisites

1. **ScreenCraft running locally on port `3000`** (keep it running with PM2 or systemd — see [SELF_HOSTING_GUIDE.md](./SELF_HOSTING_GUIDE.md)):
   ```bash
   npm install --include=dev
   npm run build
   NODE_ENV=production npx tsx server.ts
   ```
   Verify `http://localhost:3000` opens locally before continuing.
2. A **domain name** you own (from any registrar such as Namecheap, GoDaddy, Porkbun, Cloudflare Registrar, etc.).
3. A free **Cloudflare account** at [https://dash.cloudflare.com](https://dash.cloudflare.com).

---

## Step 1: Add Your Domain in `dash.cloudflare.com`

1. Sign in to **[https://dash.cloudflare.com](https://dash.cloudflare.com)**.
2. Click **+ Add** (top right) → **Connect a domain**.
3. Enter your domain (e.g., `yourdomain.com`), click **Continue**, and select the **Free** plan.
4. Cloudflare will display **2 Cloudflare nameservers** (for example, `aria.ns.cloudflare.com` and `bob.ns.cloudflare.com`).
5. Log in to your domain registrar and replace your domain's current nameservers with Cloudflare's two nameservers.
6. Wait for the domain status in `dash.cloudflare.com` to change to **Active** (usually 5–30 minutes).

---

## Step 2: Create a Cloudflare Tunnel (Zero Trust)

1. In the left sidebar of `dash.cloudflare.com`, click **Zero Trust** (if prompted, choose the **Free** Zero Trust plan and pick any team name).
2. In Zero Trust, go to **Networks → Tunnels**.
3. Click **Create a tunnel**.
4. Select **Cloudflared** as the tunnel type and click **Next**.
5. Name your tunnel `screencraft` and click **Save tunnel**.

---

## Step 3: Install `cloudflared` on Your Local Server

On the **Install and run a connector** screen, select your server's operating system and run the command shown by Cloudflare (it includes your unique tunnel token):

### Ubuntu / Debian Linux
Cloudflare gives you a copy-paste block that installs `cloudflared` and registers it as a background service:
```bash
# Example (copy the exact command with your token from dash.cloudflare.com):
curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared.deb
sudo cloudflared service install <YOUR_TUNNEL_TOKEN>
```

### Windows
1. Download and run the **Windows 64-bit `.msi` installer** shown on the Cloudflare screen.
2. Open **Command Prompt (Run as Administrator)** and paste the command shown by Cloudflare:
   ```cmd
   cloudflared.exe service install <YOUR_TUNNEL_TOKEN>
   ```

### macOS
```bash
brew install cloudflared
sudo cloudflared service install <YOUR_TUNNEL_TOKEN>
```

Once installed, scroll down on the Cloudflare page and confirm your connector appears as **Connected / Healthy**, then click **Next**.

---

## Step 4: Connect Your Domain to `localhost:3000`

On the **Route traffic** (or **Public Hostname**) tab:

1. **Subdomain:** `display` *(creates `https://display.yourdomain.com`; leave blank to use the root domain)*
2. **Domain:** select `yourdomain.com` from the dropdown
3. **Path:** *(leave empty)*
4. **Service Type:** `HTTP`
5. **URL:** `localhost:3000`
6. Click **Save hostname** (or **Complete setup**).

Cloudflare automatically creates the proxied DNS `CNAME` record and issues a free SSL certificate.

---

## Step 5: Verify Recommended Cloudflare Dashboard Settings

Return to your domain in **[https://dash.cloudflare.com](https://dash.cloudflare.com)** and verify these settings:

1. **SSL/TLS → Overview:** Set encryption mode to **Full** (traffic through Cloudflare Tunnel is encrypted end-to-end).
2. **SSL/TLS → Edge Certificates:** Turn **Always Use HTTPS** **ON**.
3. **Network → WebSockets:** Confirm **WebSockets** is **ON** (required for ScreenCraft's real-time `/ws` TV sync).
4. **Video Upload Size Limit (Cloudflare Free Plan):** Cloudflare's Free plan enforces a **100 MB** maximum single HTTP upload size. Keep individual uploaded videos under **100 MB** (or compress HD videos with HandBrake/FFmpeg before uploading).

---

## Step 6: Test Your Live ScreenCraft Deployment

1. Open **`https://display.yourdomain.com`** in your browser and sign in to the Admin Dashboard.
2. On a TV or second browser, open **`https://display.yourdomain.com/tv`** and enter a display's 6-character pairing code from the Admin Dashboard.
3. Press **`Ctrl+Shift+E`** in TV Display Mode and verify the status shows **`Live Sync Active`** (confirming `wss://display.yourdomain.com/ws` is working).
4. Because Cloudflare Tunnel makes outbound connections only, you can keep **all inbound router ports closed** and restrict local firewall access to port `3000`.

---

## Troubleshooting

| Symptom | Cause & Fix |
| --- | --- |
| **502 Bad Gateway** | ScreenCraft is not running on `localhost:3000`. Check `pm2 status` or `sudo systemctl status screencraft` on your server. |
| **TV says "Reconnecting..." instead of "Live Sync Active"** | Check **Network → WebSockets** is enabled in `dash.cloudflare.com`, and verify the hostname in your browser matches the tunnel's Public Hostname. |
| **413 Payload Too Large on video upload** | File exceeds Cloudflare Free plan's 100 MB HTTP body limit. Compress the video below 100 MB and re-upload. |
| **Tunnel shows "Down" after server reboot** | Make sure `cloudflared` was installed as a system service (`cloudflared service install ...`) and ScreenCraft is managed by `pm2 startup` or `systemd`. |
