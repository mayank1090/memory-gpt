const chatService = require('../services/chat.service');
const { parsePagination } = require('../utils/validate');
const { toHttpError } = require('../middlewears/error.middlewear');

async function listChats(req, res) {
  const pagination = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  res.json(await chatService.listChats(req.user._id, pagination));
}

async function createChat(req, res) {
  const chat = await chatService.createChat(req.user._id, req.body?.title);
  res.status(201).json({ chat });
}

async function renameChat(req, res) {
  const chat = await chatService.renameChat(req.user._id, req.params.id, req.body?.title);
  res.json({ chat });
}

async function deleteChat(req, res) {
  await chatService.deleteChat(req.user._id, req.params.id);
  res.status(204).end();
}

async function listMessages(req, res) {
  const pagination = parsePagination(req.query, { defaultLimit: 50, maxLimit: 100 });
  res.json(await chatService.listMessages(req.user._id, req.params.id, pagination));
}

/** Non-streaming send: waits for the full reply. */
async function sendMessage(req, res) {
  const result = await chatService.sendMessage({
    userId: req.user._id,
    chatId: req.params.id,
    content: req.body?.content,
  });
  res.status(201).json(result);
}

/**
 * Streaming send over Server-Sent Events (POST + fetch stream).
 *
 * Events: `meta` {chat, userMessage} -> many `token` {text} -> `done`
 * {chat, reply, stopped} | `error` {status, message, code}.
 *
 * Validation/ownership errors happen before the stream starts, so they are
 * normal JSON error responses. Closing the connection (the Stop button)
 * aborts the model call; the partial reply is saved.
 */
async function streamMessage(req, res) {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });

  let heartbeat;
  const send = (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const startStream = () => {
    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    // Keeps proxies from closing an idle connection while the model thinks.
    heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 15000);
  };

  try {
    const result = await chatService.sendMessage({
      userId: req.user._id,
      chatId: req.params.id,
      content: req.body?.content,
      signal: controller.signal,
      onUserMessage: (info) => {
        startStream();
        send('meta', info);
      },
      onToken: (text) => send('token', { text }),
    });
    send('done', { chat: result.chat, reply: result.reply, stopped: result.stopped });
    res.end();
  } catch (err) {
    if (!res.headersSent) throw err; // -> central error middleware (JSON)
    const { status, message, code } = toHttpError(err);
    if (status >= 500) console.error('[stream] message failed:', err?.message || err);
    send('error', { status, message, code });
    res.end();
  } finally {
    clearInterval(heartbeat);
  }
}

module.exports = { listChats, createChat, renameChat, deleteChat, listMessages, sendMessage, streamMessage };
