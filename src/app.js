const fs = require('fs');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const authRoutes = require('./routes/auth.route');
const chatRoutes = require('./routes/chat.route');
const { notFound, errorHandler } = require('./middlewears/error.middlewear');

const app = express();

app.disable('x-powered-by');
// Behind a hosting proxy (Render etc.): trust the first hop so req.ip is the
// real client IP, which the rate limiter relies on.
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api/chats', chatRoutes);

// Serve the built React app (frontend/dist) when it exists, so one server
// hosts both the API and the UI on the same origin. In development the Vite
// dev server is used instead and this block is skipped.
const distDir = path.join(__dirname, '..', 'frontend', 'dist');
const indexHtml = path.join(distDir, 'index.html');
if (fs.existsSync(indexHtml)) {
  // Hashed asset files never change, so they can be cached for a long time.
  app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(distDir, { index: false }));
  // Any other GET outside /api is a client-side route: return the app shell.
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.set('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
}

// Must be last.
app.use(notFound);
app.use(errorHandler);

module.exports = app;
