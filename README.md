# Booklet Image Processor

AI-powered tool that extracts, crops, and describes images from scanned booklet pages.

## What it does

1. **Upload** one or more scanned booklet pages (JPG, PNG, WebP, up to 20 MB each)
2. **Read and detect**: one Claude vision call transcribes the page text and returns a bounding box, type and printed caption for every photo, illustration, diagram, chart, map, table and logo
3. **Crop** each region from the full-resolution original (EXIF orientation applied, small padding)
4. **Describe** each crop with the page image, page text and caption as context
5. **Browse** results with the regions outlined on the page, copy or export descriptions, retry failed pages and delete uploads

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19 + TypeScript + Vite + Tailwind CSS + Radix UI |
| API | Express + tRPC (end-to-end type safety) |
| AI | Anthropic Claude (`claude-haiku-5-5` by default, set `ANTHROPIC_MODEL` to change) |
| Database | SQLite via Drizzle ORM |
| Storage | Local filesystem (`./uploads/`) |
| Image processing | Sharp |

## Setup

### Prerequisites
- Node.js 20+ 
- pnpm (`npm install -g pnpm`)
- Anthropic API key ([console.anthropic.com](https://console.anthropic.com))

### Install

```bash
git clone <repo-url>
cd booklet-image-processor
pnpm install
```

### Configure

Copy the example env file and add your API key:

```bash
cp .env.example .env
```

Edit `.env`:
```
ANTHROPIC_API_KEY=sk-ant-api03-your-key-here
JWT_SECRET=change-this-in-production
APP_PASSWORD=choose-a-long-password
```

### Run

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) and sign in with `APP_PASSWORD`. In development, leaving `APP_PASSWORD` empty lets anyone on the machine in. The app has one owner account: everyone who knows the password shares the same archive.

### Test

```bash
pnpm check   # type-check
pnpm test    # unit and integration tests; the Claude API is mocked, no key needed
```

### Build for production

```bash
pnpm build
pnpm start
```

In production the server refuses to start without `ANTHROPIC_API_KEY`, a `JWT_SECRET` of 32+ characters and an `APP_PASSWORD` of 12+ characters. Ten wrong passwords from one IP lock that IP out for 15 minutes. Changing `APP_PASSWORD` signs out every open session. `GET /api/health` returns `{"ok":true}` for load balancers. Keep `data/` and `uploads/` on persistent storage.

### Deploy online

The repository ships a `Dockerfile` and `railway.json`. Step-by-step guide: [docs/DEPLOY_RAILWAY.md](docs/DEPLOY_RAILWAY.md).

## How processing works

- Jobs run in-process with bounded concurrency. Uploads left pending or processing when the server stopped are resumed on the next start.
- The page is resized to fit the model's vision limits before analysis, so the pixel boxes Claude returns map exactly onto the image; crops are then cut from the full-resolution original.
- Region descriptions put the page first with a prompt-cache breakpoint, so the second and later descriptions on a page reuse the cached page instead of paying for it again.
- Images are served only to their owner through `/uploads/...`.

## Project structure

```
├── client/          # React frontend
│   └── src/
│       ├── pages/   # Upload, Processing, Results, History, Home
│       └── _core/   # tRPC client, auth hook
├── server/          # Express backend
│   ├── _core/       # tRPC router, auth SDK, env, LLM client
│   ├── db.ts        # SQLite schema migration and queries via Drizzle
│   ├── storage.ts   # Local file storage (per-user folders)
│   ├── imageProcessing.ts  # Claude vision calls + Sharp cropping
│   ├── pipeline.ts         # Job queue and per-upload processing
│   └── processingRouter.ts # tRPC API routes
├── drizzle/         # Database schema
└── shared/          # Shared types/constants
```

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | ✅ | Your Anthropic API key |
| `JWT_SECRET` | ✅ | Secret for signing session cookies (32+ characters in production) |
| `APP_PASSWORD` | ✅ in production | Password for the sign-in page (12+ characters) |
| `DATABASE_URL` | — | Path to SQLite file (default: `./data/app.db`) |
| `UPLOADS_DIR` | — | Directory for uploaded files (default: `./uploads`) |
| `ANTHROPIC_MODEL` | — | Claude model (default: `claude-haiku-5-5`) |
| `PORT` | — | HTTP port (default: `3000`) |
| `TRUST_PROXY` | — | Number of reverse proxies in front of the app, used to read the client IP for the login lockout (set `1` on Railway) |
| `MAX_CONCURRENT_UPLOADS` / `MAX_CONCURRENT_REGIONS` | — | Processing concurrency (defaults: 2 / 3) |
| `MAX_REGIONS_PER_PAGE` | — | Cap on regions processed per page (default: 24) |
