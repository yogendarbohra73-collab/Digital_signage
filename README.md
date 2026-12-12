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

ScreenCraft runs as a single Node.js Web Service (serving the React frontend, Express API, and `/ws` WebSocket hub on the same port).

### 1. Create a Render Web Service
1. Push this repository to GitHub (or GitLab).
2. In the [Render Dashboard](https://dashboard.render.com/), click **New +** → **Web Service** and connect your repository.
3. Configure the service settings:
   - **Runtime:** `Node`
   - **Build Command:** `npm install --include=dev && npm run build`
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
