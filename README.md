# How Well Do You Know Aayush?

A mobile-first quiz web app built with Node.js, Express, SQLite (`node:sqlite`), and vanilla HTML/CSS/JS.

## Features
- **No signup required:** Players enter a nickname (2–20 chars) and answer 10 randomized questions.
- **15-second per-question timer:** Automatic timeout progression, no going back, and server-synced resume on mid-quiz refresh.
- **Fair play & retry protection:** Correct answers are never sent to the browser before **or after** finishing the quiz, preventing players from memorizing answers on retries.
- **Top 5 Leaderboard:** Tracks best score per player name, breaking ties by fastest total time and then earliest finish.
- **Secret Admin Path:** `/admin` returns `404 Not Found`. Admin is only accessible at your configured `ADMIN_PATH` (set it to your own random string). Includes login brute-force protection, host profile & photo settings, in-app password change, question CRUD, player/attempt tables, and leaderboard reset.

## Run Locally

Requires Node 22.13 or newer.

1. Copy `.env.example` to `.env`.
2. In `.env`, set your own `ADMIN_PASSWORD` and a long random `SESSION_SECRET`.
3. Run:

```bash
npm install
npm start
```

Open `http://localhost:3000` in your browser.
To open the Admin panel, go to `http://localhost:3000` followed by the `ADMIN_PATH` set in your `.env`.
Log in with your `ADMIN_PASSWORD`. You can change it inside **Host Settings & Password → Change Admin Password**.

## Upload to GitHub (Recommended: Private Repository)

> **Tip:** Make your GitHub repository **Private** so friends cannot read the quiz answers in `src/db.js`.

```bash
git init
git add .
git commit -m "Initial commit: How Well Do You Know Aayush quiz"
git branch -M main
git remote add origin https://github.com/<your-username>/know-me-quiz.git
git push -u origin main
```

## Deploy for Free (Render / Railway / Koyeb)

Requires **Node 22.13+** (configured automatically via `package.json` `engines` and `render.yaml`).

### Option 1: Render (Free Web Service)
1. Push your repo to GitHub (private repo is supported on Render's free tier).
2. On [Render](https://render.com), click **New + → Web Service** (or **Blueprint** to use `render.yaml`), and connect your GitHub repo.
3. Set Environment Variables:
   - `ADMIN_PATH` = your own secret random URL path (e.g. `/aayush-ctrl-93x7m`)
   - `ADMIN_PASSWORD` = your chosen admin password
   - `SESSION_SECRET` = any random long string
4. Deploy and share your `https://<your-app>.onrender.com` link with friends!

> **Note on free hosting storage:** Free ephemeral instances (like Render's free tier) reset local disk files (`data/quiz.db`) when the server restarts or redeploys. Your host photo (`/images/host.jpg`), host profile, and starter questions in `src/db.js` automatically re-seed on boot, and setting `ADMIN_PATH` + `ADMIN_PASSWORD` in your host's Environment Variables keeps your secret admin URL and password active across restarts.

### Option 2: Koyeb or Railway
- Connect the GitHub repo, ensure Node 22+ is selected (`engines.node` in `package.json`), set `ADMIN_PATH`, `ADMIN_PASSWORD`, and `SESSION_SECRET`, and use `npm start` as the start command (health check path: `/health`).

## Running Tests

```bash
npm test
```
