# MemoryGPT

An AI chat app that remembers you across conversations. Replies stream in live. The backend uses Express, MongoDB, Gemini and Pinecone (for long-term memory), and the frontend uses React, Vite and TypeScript.

## Run it

```bash
# 1. Backend (port 8000)
npm install
cp .env.example .env      # then fill in the values
npm run dev               # or: npm start

# 2. Frontend (port 5173), in a second terminal
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. In development, Vite forwards `/api` to the backend, so the login cookie works without any CORS setup.

## Tests

```bash
npm test
```

The tests use an in-memory MongoDB plus fake Gemini and Pinecone, so they never touch your real data or API keys.

## Environment variables (`.env`)

| Name | Required | What it is |
|---|---|---|
| `MONGO_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Any long random string, used to sign login tokens |
| `GEMINI_API_KEY` | yes | Google Gemini API key |
| `PINECONE_API_KEY` | yes | Pinecone API key. The index `chat-gpt-clone` must have dimension 768 |
| `GEMINI_MODEL` | no | Chat model. Default `gemini-3.1-flash-lite` |
| `AI_TIMEOUT_MS` | no | Gives up on a model reply after this many ms. Default 120000 |
| `PORT` | no | Backend port. Default 8000 |
| `CLIENT_ORIGIN` | no | Allowed origin(s) for the socket. Default `http://localhost:5173` |
| `RATE_LIMIT_AUTH_PER_15MIN` | no | Login/register attempts per IP per 15 min. Default 20 |
| `RATE_LIMIT_MESSAGES_PER_MIN` | no | Messages per user per minute. Default 10 |
| `RATE_LIMIT_MESSAGES_PER_DAY` | no | Messages per user per day. Default 100 |

## Deploy (Render, free)

One web service hosts both the API and the built React app, so there is a single URL and no CORS or cross-site cookie setup.

1. In MongoDB Atlas → Network Access, allow `0.0.0.0/0` (Render's IPs change).
2. On [render.com](https://render.com), sign in with GitHub → **New → Blueprint** → pick this repo. It reads [`render.yaml`](render.yaml).
3. Paste `MONGO_URI`, `GEMINI_API_KEY` and `PINECONE_API_KEY` when asked. `JWT_SECRET` is generated for you.
4. Deploy. Every push to `main` redeploys.

To try the production setup locally: `npm run build && NODE_ENV=production npm start`, then open http://localhost:8000.

The free plan sleeps after ~15 minutes idle, so the first visit after that takes 30–60 seconds.

## API

Every `/api/chats` route requires login (the httpOnly `token` cookie, or `Authorization: Bearer <token>`) and only touches the current user's data. Another user's chat returns `404`.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/register` | `{ email, password, fullName: { firstName, lastName } }` |
| POST | `/api/auth/login` | `{ email, password }`, sets the cookie |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | |
| GET | `/api/chats?page=1&limit=20` | `{ items: [{ id, title, createdAt, updatedAt }], page, limit, total, hasMore }`, newest first |
| POST | `/api/chats` | `{ title? }` |
| PATCH | `/api/chats/:id` | `{ title }` |
| DELETE | `/api/chats/:id` | Also deletes the chat's messages and their vectors |
| GET | `/api/chats/:id/messages?page=1&limit=50` | Page 1 = most recent. Items are oldest-first within a page |
| POST | `/api/chats/:id/messages` | `{ content }`, waits for the full reply |
| POST | `/api/chats/:id/messages/stream` | `{ content }`, Server-Sent Events: `meta`, `token`…, then `done` or `error`. Closing the connection stops generation, and the partial reply is saved |

Errors always look like `{ "error": { "message": "...", "code": "..." } }`.

A Socket.IO `message` event (`{ chat, content }`) is also supported. It replies with `response` or `chat:error`.
