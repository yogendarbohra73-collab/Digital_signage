# Using ScreenCraft with DriveX (`drvx.net`)

## Important Compatibility Note

**DriveX (`drvx.net`) is a static website host** that serves HTML, CSS, JavaScript, and media files directly from Google Drive over Cloudflare CDN. It **cannot run Node.js servers, Express APIs (`/api/*`), SQLite databases (`better-sqlite3`), or WebSockets (`/ws`)**.

Because **ScreenCraft** is a full-stack application (React frontend + Node.js/Express/SQLite/WebSocket backend in `server.ts`), you **cannot run the entire app on DriveX alone**. However, you have **two practical ways** to use DriveX with ScreenCraft — plus a simpler all-in-one alternative below.

---

## Option 1: Hybrid Setup (Frontend on DriveX + Backend on Local Server or Render)

In this setup, your compiled React frontend (`dist/`) is hosted on **DriveX**, while your Node.js backend (`server.ts`) runs on **Render** or your **local server** (via Cloudflare Tunnel / Nginx).

### Step 1: Deploy the Backend First
Deploy the ScreenCraft Node.js backend (`server.ts`) using either:
- **Render** (see `README.md` → *Deploying to Render*), or
- **Your local server + Cloudflare Tunnel / Nginx** (see `SELF_HOSTING_GUIDE.md`).

Note your public HTTPS backend URL, for example:
`https://api.yourdomain.com` (or `https://screencraft-api.onrender.com`).

### Step 2: Allow Your DriveX Origin on the Backend
Because the frontend (`https://your-site.drvx.net` or your custom DriveX domain) will call the backend on a different origin, update `server.ts` and `server/security.ts` on your backend before deploying:
1. Add CORS headers in `server.ts` allowing your DriveX origin (`Access-Control-Allow-Origin`, `Access-Control-Allow-Headers: Authorization, Content-Type`, `Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS`).
2. Add your DriveX hostname to `isSameOriginWebSocket(...)` in `server/security.ts` so `/ws` live TV synchronization accepts connections from your DriveX domain.

### Step 3: Point the Frontend Build to Your Backend URL
1. Configure an environment variable (e.g., `VITE_API_BASE_URL=https://api.yourdomain.com`) in `src/utils/api.ts`, `src/components/AdminDashboard.tsx`, and `src/components/TvDisplayView.tsx` so REST requests go to `${VITE_API_BASE_URL}/api/...` and WebSocket connections go to `wss://api.yourdomain.com/ws`.
2. Build the static frontend bundle:
   ```bash
   npm install --include=dev
   npm run build
   ```
   This generates the static production files inside the `dist/` folder (`dist/index.html` and `dist/assets/*`).

### Step 4: Upload `dist/` to Google Drive & Connect to DriveX
1. Create a folder in **Google Drive** (for example, `ScreenCraft-Web`).
2. Upload the contents of your local `dist/` folder (`index.html` and the `assets/` files) into that Google Drive folder.
3. Share the files/folder in Google Drive as **Anyone with the link → Viewer**.
4. Open **[drvx.net](https://drvx.net/)** (or the DriveX Windows app from the Microsoft Store):
   - Paste your shared Google Drive `index.html` (and asset) links.
   - Choose your DriveX subdomain (or link your custom domain via Cloudflare Workers as guided inside DriveX).
   - Set your 6-digit DriveX Admin PIN so you can manage routes and update files later.
5. Open your live DriveX URL — your frontend loads globally via Cloudflare CDN and communicates with your ScreenCraft backend!

> **SPA Routing Tip:** ScreenCraft uses `/tv` for TV Display Mode. Make sure your DriveX routing/fallback serves `index.html` for `/tv` (or use hash routing if DriveX only maps exact file paths).

---

## Option 2: Use DriveX as a Media CDN for ScreenCraft

If you want to keep ScreenCraft running as a single server (Render or local PC) and offload heavy signage images/videos to Google Drive:
1. Upload your signage images (`JPG`, `PNG`, `WebP`) or videos (`MP4`, `WebM`) to Google Drive and share them as **Anyone with the link → Viewer**.
2. Map them through **DriveX** to obtain fast, Cloudflare-cached direct HTTPS URLs.
3. Use those `https://...` URLs when creating remote advertisements in ScreenCraft (the backend validates `https://` URLs via `isSafeMediaUrl`).

---

## Recommended Alternative (All-in-One, Zero Split Setup)

If you want **100% of ScreenCraft** (Login, Media Uploads, SQLite storage, TV Mode `/tv`, and real-time WebSocket sync) working out-of-the-box under your own domain **for free** without splitting frontend and backend:
- Run ScreenCraft on your **local server + Cloudflare Tunnel** (step-by-step instructions in [SELF_HOSTING_GUIDE.md](./SELF_HOSTING_GUIDE.md)), or
- Deploy the full project to **Render** (instructions in [README.md](./README.md)).
