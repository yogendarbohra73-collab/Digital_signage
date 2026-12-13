# ScreenCraft

**ScreenCraft** is a web-based multi-section media display, digital signage, and remote advertisement management platform. It lets administrators organize independent image, video, and rich text zones across full-screen displays, schedule time-of-day playlists, push live announcements, and synchronize remote advertisements across paired TV screens in real time.

---

## Key Features

### Multi-Section Display Layouts
- **Predefined Layouts:** `45% / 45% / 10%` (default), `50% / 30% / 20%`, `33% / 33% / 34%`, `60% / 40%`, `70% / 30%`, and `100%` full screen.
- **Custom Widths:** Manually customize section widths with automatic normalization to 100% viewport width and full screen height.
- **Responsive Presentation Mode:** Dedicated Full-Screen Presentation Mode hides all editing chrome and runs each display section independently.

### Independent Section Media & Playback
- **Images:** Upload `JPG`, `JPEG`, `PNG`, `GIF`, and `WebP` files with configurable slide duration, `cover`/`contain` fit modes, and automatic slideshows.
- **Videos:** Upload `MP4`, `WebM`, `OGG`, and `MOV` files with play/pause, mute, volume, autoplay, and looping controls.
- **Styled Text Slides:** Built-in text editor supporting custom font family, size, weight, style, alignment, foreground/background colors, and horizontal/vertical scrolling or rotation modes.
- **Section Management:** Preview items before display, reorder playlists, toggle per-section playback/looping, and move media items between sections.

### Digital Signage, Scheduling & Remote Advertisements
- **Live Announcements:** Configure fixed banners or scrolling tickers scoped to specific displays, individual zones, or all screens with optional start/end windows.
- **Time-of-Day Scheduling:** Automatically switch playlists between Morning, Afternoon, Evening, and Default slots by time window and days of the week.
- **Remote Advertisement Manager:** Upload image/video ads or create text ads, target individual or all displays, set placement (`fullscreen`, `section-0`–`section-2`, or `playlist-interstitial`), schedule frequency and active dates, publish/pause/resume remotely, and track sync status and playback counts.
- **Dedicated TV Display Mode (`/tv`):** Pair wall monitors or kiosk browsers using a 6-character device pairing code. Paired displays maintain a real-time WebSocket connection for instant updates, cache manifests locally for offline continuity, and report playback audit logs.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Motion
- **Backend:** Node.js, Express 4, WebSockets (`ws`), Multer 2
- **Storage:** SQLite (`better-sqlite3`, WAL mode) + local disk upload storage (`data/uploads/`)

---

## Project Structure

```text
.
├── server.ts                  # Express API, WebSocket hub, and Vite/static server
├── server/
│   ├── auth.ts                # scrypt password hashing, token hashing, pairing code generator
│   ├── db.ts                  # SQLite schema initialization, migrations, and row mappers
│   ├── security.ts            # Rate limiter, HTTP security headers, origin & input sanitizers
│   ├── storage.ts             # Multer upload rules, magic-byte validation, path confinement
│   └── security.test.ts       # Unit tests for security controls
├── src/
│   ├── App.tsx                # Top-level routing between Login, Admin Dashboard, and TV Mode
│   ├── components/
│   │   ├── LoginPage.tsx      # First-run admin setup & protected login screen
│   │   ├── AdminDashboard.tsx # Main console, layout controls, device & section management
│   │   ├── DisplayStage.tsx   # Multi-section renderer + Full-Screen Presentation Mode
│   │   ├── SectionPlayer.tsx  # Per-section image/video/text playback engine
│   │   ├── StudioPanels.tsx   # Media upload, text editor, announcements, schedules, settings
│   │   ├── AdsManager.tsx     # Remote advertisement creation, publishing, and reporting
│   │   └── TvDisplayView.tsx  # Standalone kiosk/TV player with pairing & live WS sync
│   ├── types/signage.ts       # Shared TypeScript interfaces
│   └── utils/
│       ├── signageLogic.ts    # Pure layout, playlist scheduling, and ad evaluation logic
│       └── signageLogic.test.ts
├── .env.example               # Example environment configuration
└── package.json
```

---

## Getting Started

### Prerequisites
- Node.js 20+ (with `npm` or `bun`)

### Installation

```bash
npm install
```

### Environment Configuration

Copy `.env.example` to `.env` if you want to customize runtime variables:

```bash
cp .env.example .env
```

| Variable | Description |
| --- | --- |
| `PORT` | Server port (defaults to `3000`). |
| `ADMIN_USER_ID` | Optional pre-configured administrator User ID (defaults to `admin` when `ADMIN_PASSWORD` is set). |
| `ADMIN_PASSWORD` | Optional pre-configured administrator password. When omitted, ScreenCraft prompts you to create the initial administrator account on first launch. |

### Running the Application

**Development mode** (Express API + WebSocket server + Vite middleware on port 3000):

```bash
npm run dev
```

**Production build & start:**

```bash
npm run build
NODE_ENV=production npm start
```

### Verification & Tests

```bash
# TypeScript type-check
npm run lint

# Run unit tests (layout/scheduling logic + security controls)
npx tsx --test src/utils/signageLogic.test.ts server/security.test.ts
```

---

## Deploying to Render

> **Other hosting guides:** See [CLOUDFLARE_GUIDE.md](./CLOUDFLARE_GUIDE.md) for step-by-step `dash.cloudflare.com` Tunnel setup, [SELF_HOSTING_GUIDE.md](./SELF_HOSTING_GUIDE.md) for local server + custom domain setup (PM2/systemd, Nginx, Caddy), or [DRIVEX_GUIDE.md](./DRIVEX_GUIDE.md) for using DriveX (`drvx.net`) with ScreenCraft.

ScreenCraft runs as a single Node.js Web Service (serving the React frontend, Express API, and `/ws` WebSocket hub on the same port).

### 1. Create a Render Web Service
1. Push this repository to GitHub (or GitLab).
2. In the [Render Dashboard](https://dashboard.render.com/), click **New +** → **Web Service** and connect your repository.
3. Configure the service settings:
   - **Runtime:** `Node`
   - **Build Command:** `npm install --include=dev && npm run build` OR `npm install -D esbuild@^0.28.0 && npm install --include=dev --legacy-peer-deps && npm run build`
   - **Start Command:** `NODE_ENV=production npx tsx server.ts`
   - **Health Check Path:** `/api/auth/status`

### 2. Configure Environment Variables
Under **Environment** in your Render service settings, add:

| Key | Value / Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `ADMIN_USER_ID` | *(Optional)* Pre-configured admin login ID (e.g. `admin`). |
| `ADMIN_PASSWORD` | *(Optional, Recommended)* Strong administrator password. If omitted, you will create the admin account via the browser on first launch. |

> **Note:** Render automatically sets `PORT` and terminates HTTPS/TLS (`X-Forwarded-Proto: https`), which ScreenCraft picks up automatically for both HTTP and `wss://` WebSocket connections.

### 3. Attach a Persistent Disk (Recommended for Production)
ScreenCraft stores its SQLite database (`data/signage.db`) and uploaded media files (`data/uploads/`) inside the `data/` folder:
1. In your Render Web Service, open **Disks** → **Add Disk**.
2. Set the **Mount Path** to `/opt/render/project/src/data` (or `<your-repo-root>/data` if using a custom Root Directory).
3. Choose a size suited to your uploaded images and videos (e.g. `10 GB`+).

> **Important:** Render's **Free** tier uses an ephemeral filesystem (uploads and database changes reset on redeploy or sleep) and spins down after inactivity. For continuous 24/7 digital signage and persistent media storage, use a **Starter** (or higher) paid instance with a Persistent Disk attached.

---

## Adding Google Drive Integration

You can connect Google Drive to ScreenCraft either to **import images and videos directly from a user's Google Drive** (OAuth 2.0) or to **store uploaded media and database backups externally** (Service Account — helpful on hosts without a persistent disk).

### Option A: User OAuth 2.0 (Import Media from Google Drive)

1. **Enable APIs in Google Cloud Console**
   - Open the [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
   - Go to **APIs & Services → Library** and enable the **Google Drive API** (and **Google Picker API** if you want Google's file-picker modal).
2. **Configure OAuth Consent Screen & Credentials**
   - Go to **APIs & Services → OAuth consent screen**, configure your app details, and add the required scope:
     - `https://www.googleapis.com/auth/drive.readonly` *(import/read images & videos)*, or
     - `https://www.googleapis.com/auth/drive.file` *(upload and manage files created by ScreenCraft)*.
   - Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID** and choose **Web application**.
   - Add your **Authorized JavaScript origins**:
     - `http://localhost:3000` (local development)
     - `https://<your-service>.onrender.com` (production Render URL)
   - Copy the generated **Client ID**.
3. **Add Environment Variables**
   - Add `VITE_GOOGLE_CLIENT_ID` (and `VITE_GOOGLE_API_KEY` if using Google Picker) to your local `.env` and to Render's **Environment** settings. Never commit `.env` files or client secrets to Git.
4. **Connect in the App**
   - Add a **Connect Google Drive** button in `src/components/StudioPanels.tsx` using Google Identity Services (`google.accounts.oauth2.initTokenClient`) to obtain a short-lived user access token in the browser.
   - Send the selected Drive file ID along with the user's OAuth token (in an `Authorization` or custom header) to a new admin-protected endpoint in `server.ts` (e.g., `POST /api/media/import-drive`) that fetches the file from `https://www.googleapis.com/drive/v3/files/<fileId>?alt=media`, validates MIME type and magic bytes via `server/storage.ts`, and saves it to the chosen display section.

### Option B: Service Account (Server-Side Media Storage & Backups)

1. **Create a Service Account**
   - In Google Cloud Console, enable the **Google Drive API**.
   - Go to **IAM & Admin → Service Accounts → Create Service Account**, then create and download a **JSON key**.
2. **Share a Target Drive Folder**
   - Create a dedicated folder in Google Drive (e.g., `ScreenCraft Media`) and share it (**Editor** access) with your Service Account's `client_email`.
   - Copy the folder ID from the Google Drive folder URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`).
3. **Install the Google APIs SDK**
   ```bash
   npm install googleapis
   ```
4. **Configure Environment Variables (Local & Render)**
   Add these variables to `.env` (locally) and your Render service's **Environment** panel:

   | Key | Value / Notes |
   | --- | --- |
   | `GOOGLE_DRIVE_FOLDER_ID` | ID of the shared Google Drive folder. |
   | `GOOGLE_SERVICE_ACCOUNT_JSON` | Full JSON contents (or Base64-encoded JSON) of the Service Account key. |

5. **Hook Into Storage**
   - Initialize `google.auth.GoogleAuth` with the `https://www.googleapis.com/auth/drive.file` scope inside `server/storage.ts`.
   - Upload validated media files from `POST /api/media/upload` into `GOOGLE_DRIVE_FOLDER_ID` and store the returned Drive `fileId` in `media_items`, streaming files back through `GET /api/uploads/:filename` (with the existing `nosniff` and sandbox CSP headers intact).
   - Optionally schedule a periodic upload of `data/signage.db` snapshots to the same Drive folder for automated off-host backups.

> **Security Note:** Never commit Service Account JSON keys or OAuth secrets to Git. Always store credentials in `.env` locally (already excluded by `.gitignore`) and in your hosting provider's secret/environment manager in production.

---

## Quick Usage Guide

1. **Sign In / First-Run Setup:** Open `http://localhost:3000`. On a fresh database (when `ADMIN_PASSWORD` is not set), create your administrator account; otherwise sign in with your configured credentials.
2. **Configure Layout & Media:** Pick a preset layout (or enter custom widths), select a display section, and upload images/videos or compose styled text slides.
3. **Full-Screen Presentation:** Click **Full Screen** in the Admin Dashboard to hide all editing controls and run all sections continuously.
4. **Pair a TV Display:** Click **Open TV Display Mode** (or visit `/tv`), enter the 6-character pairing code shown in the Admin Dashboard for that display, and press **Connect**. Press `Ctrl+Shift+E` while in TV Display Mode to inspect live sync status or access TV controls.

---

## Security Highlights

- **Authentication & Sessions:** Passwords are salted and hashed with `scrypt` and verified in constant time; opaque 256-bit Bearer tokens are stored exclusively as SHA-256 hashes in SQLite. Changing a password revokes all other active sessions, and expired sessions are pruned automatically.
- **Brute-Force Protection:** Sliding-window rate limiting protects login, setup, password update, and TV pairing endpoints (`HTTP 429` with `Retry-After`).
- **Real-Time WebSocket Hardening:** Enforces same-origin upgrade validation (`Origin` vs `Host` / `X-Forwarded-Host`), a 64 KB frame limit, and an in-band first-message authentication handshake (no tokens in URLs).
- **Upload & Data Safety:** Uploads enforce strict MIME allowlists, magic-byte signature validation, UUID filenames, canonical path traversal confinement, and sandboxed serving (`X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`). Local `data/` storage is excluded in `.gitignore` and restricted to owner-only file permissions (`0700` / `0600`).
