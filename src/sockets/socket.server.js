const { Server } = require('socket.io');
const cookie = require('cookie');
const chatService = require('../services/chat.service');
const { toHttpError } = require('../middlewears/error.middlewear');
const { extractToken, verifyToken } = require('../utils/token');

function clientOrigins() {
  return (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: clientOrigins(),
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Auth: httpOnly cookie, `auth: { token }`, or an Authorization header.
  // The token is never logged and never read from the URL query string.
  io.use((socket, next) => {
    const headers = socket.handshake.headers || {};
    const token =
      (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
      extractToken({ cookies: cookie.parse(headers.cookie || ''), authorization: headers.authorization });

    const userId = verifyToken(token);
    if (!userId) return next(new Error('Unauthorized'));
    socket.userId = userId;
    next();
  });

  io.on('connection', (socket) => {
    // payload: { chat: string, content: string }
    // Emits `response` on success or `chat:error` on failure. Every await is
    // inside try/catch: an unhandled rejection here used to crash the server.
    socket.on('message', async (payload, ack) => {
      const chatId = payload?.chat;
      try {
        const result = await chatService.sendMessage({
          userId: socket.userId,
          chatId,
          content: payload?.content,
        });
        const out = {
          chat: result.chat.id,
          message: result.reply?.content ?? '',
          messageId: result.reply?.id ?? null,
          userMessageId: result.userMessage.id,
        };
        socket.emit('response', out);
        if (typeof ack === 'function') ack({ ok: true, ...out });
      } catch (err) {
        const { status, message, code } = toHttpError(err);
        if (status >= 500) console.error('[socket] message failed:', err?.message || err);
        const out = { chat: chatId, status, message, code };
        socket.emit('chat:error', out);
        if (typeof ack === 'function') ack({ ok: false, ...out });
      }
    });
  });

  return io;
}

module.exports = { createSocketServer };
