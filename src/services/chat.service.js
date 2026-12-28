/**
 * All chat/message/memory logic lives here so the REST API, the socket and
 * the streaming endpoint share the SAME user scoping. Every query takes the
 * userId and filters by it; there is no code path that loads a chat or its
 * messages by chat id alone.
 */
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { DEFAULT_CHAT_TITLE } = require('../models/chat.model');
const AppError = require('../utils/AppError');
const { requireObjectId, requireString } = require('../utils/validate');
const ai = require('./ai.service');
const vectors = require('./vector.service');

const HISTORY_LIMIT = 20; // messages of the current chat sent to the model
const MEMORY_TOP_K = 5; // related messages from the user's other conversations
const MAX_MESSAGE_LENGTH = 8000;
const CHAT_NOT_FOUND = 'Chat not found';

// ---------- DTOs (the only shapes sent to clients) ----------

function toChatDTO(chat) {
  return {
    id: String(chat._id),
    // `message` is the field the old schema used before chats had titles
    title: chat.title || chat.message || DEFAULT_CHAT_TITLE,
    createdAt: chat.createdAt,
    updatedAt: chat.lastActivityAt || chat.updatedAt || chat.createdAt,
  };
}

function toMessageDTO(msg) {
  return {
    id: String(msg._id),
    chatId: String(msg.chat),
    role: msg.role,
    content: msg.content,
    createdAt: msg.createdAt,
  };
}

// ---------- Chats ----------

/** Loads a chat only if it belongs to the user. Otherwise 404 (not 403), so
 * other users' chat ids can't be probed. */
async function getOwnedChat(userId, chatId) {
  requireObjectId(chatId, CHAT_NOT_FOUND);
  const chat = await Chat.findOne({ _id: chatId, user: userId });
  if (!chat) throw AppError.notFound(CHAT_NOT_FOUND);
  return chat;
}

async function listChats(userId, { skip, limit, page }) {
  const filter = { user: userId };
  const [docs, total] = await Promise.all([
    Chat.find(filter)
      .sort({ lastActivityAt: -1, updatedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Chat.countDocuments(filter),
  ]);
  return {
    items: docs.map(toChatDTO),
    page,
    limit,
    total,
    hasMore: skip + docs.length < total,
  };
}

async function createChat(userId, title) {
  const clean =
    title === undefined || title === null || title === ''
      ? DEFAULT_CHAT_TITLE
      : requireString(title, 'title', { max: 100 });
  const chat = await Chat.create({ user: userId, title: clean, lastActivityAt: new Date() });
  return toChatDTO(chat);
}

async function renameChat(userId, chatId, title) {
  const clean = requireString(title, 'title', { max: 100 });
  const chat = await getOwnedChat(userId, chatId);
  chat.title = clean;
  await chat.save();
  return toChatDTO(chat);
}

async function deleteChat(userId, chatId) {
  const chat = await getOwnedChat(userId, chatId);
  const msgs = await Message.find({ chat: chat._id, user: userId }).select('_id vectorCount').lean();

  try {
    await vectors.deleteMessageVectors(msgs);
  } catch (err) {
    // Don't block the delete on the vector store; log for cleanup.
    console.error('[chat] failed to delete vectors for a deleted chat:', err?.message || err);
  }
  await Message.deleteMany({ chat: chat._id, user: userId });
  await Chat.deleteOne({ _id: chat._id, user: userId });
}

// ---------- Messages ----------

/**
 * Page 1 = the most recent `limit` messages. Items within a page are in
 * chronological order (oldest first) so they can be rendered directly;
 * `hasMore` means there are older messages on the next page.
 */
async function listMessages(userId, chatId, { skip, limit, page }) {
  const chat = await getOwnedChat(userId, chatId);
  const filter = { chat: chat._id, user: userId };
  const [docs, total] = await Promise.all([
    Message.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Message.countDocuments(filter),
  ]);
  return {
    items: docs.reverse().map(toMessageDTO),
    page,
    limit,
    total,
    hasMore: skip + docs.length < total,
  };
}

/** Embeds text chunk by chunk. Memory is best-effort: failures return []. */
async function embedChunks(text) {
  try {
    const chunks = vectors.chunkText(text);
    return await Promise.all(
      chunks.map(async (chunk) => ({ text: chunk, values: await ai.generateEmbedding(chunk) }))
    );
  } catch (err) {
    console.error('[memory] embedding failed:', err?.message || err);
    return [];
  }
}

async function storeVectors(message, userId, chunks) {
  if (!chunks.length) return;
  try {
    const count = await vectors.upsertMessageVectors({
      messageId: message._id,
      userId,
      chatId: message.chat,
      role: message.role,
      chunks,
    });
    if (count) await Message.updateOne({ _id: message._id }, { $set: { vectorCount: count } });
  } catch (err) {
    console.error('[memory] storing vectors failed:', err?.message || err);
  }
}

async function recallMemory(userId, vector, excludeMessageIds) {
  try {
    const matches = await vectors.queryUserMemory({
      userId,
      vector,
      topK: MEMORY_TOP_K,
      excludeMessageIds,
    });
    return matches.map((m) => m.metadata?.text).filter(Boolean);
  } catch (err) {
    console.error('[memory] query failed:', err?.message || err);
    return [];
  }
}

function toModelRole(role) {
  return role === 'model' ? 'model' : 'user';
}

function chatTitleFrom(content) {
  const oneLine = content.replace(/\s+/g, ' ').trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}...` : oneLine;
}

/**
 * Saves the user's message, asks the model (with this chat's recent history
 * plus related memories from THIS user only), saves the reply and stores
 * vectors for both messages under their own ids.
 *
 * @param {object} p
 * @param {string} p.userId
 * @param {string} p.chatId
 * @param {string} p.content
 * @param {(delta: string) => void} [p.onToken] stream tokens if provided
 * @param {(info: {chat: object, userMessage: object}) => void} [p.onUserMessage]
 *   called once the user's message is saved, before the model is asked
 * @param {AbortSignal} [p.signal] abort (stop button)
 */
async function sendMessage({ userId, chatId, content, onToken, onUserMessage, signal }) {
  const text = requireString(content, 'content', { max: MAX_MESSAGE_LENGTH });
  const chat = await getOwnedChat(userId, chatId);

  const [userMessage, userChunks] = await Promise.all([
    Message.create({ chat: chat._id, user: userId, content: text, role: 'user' }),
    embedChunks(text),
  ]);

  const recent = await Message.find({ chat: chat._id, user: userId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(HISTORY_LIMIT)
    .lean();
  recent.reverse();

  const history = recent
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: toModelRole(m.role), parts: [{ text: m.content }] }));

  const memories = userChunks[0]?.values
    ? await recallMemory(userId, userChunks[0].values, recent.map((m) => m._id))
    : [];
  const systemInstruction = memories.length
    ? `Relevant context from this user's earlier conversations:\n${memories.join('\n')}`
    : undefined;

  // Mark activity / title now so the sidebar updates even if the model fails.
  chat.lastActivityAt = new Date();
  if (!chat.title || chat.title === DEFAULT_CHAT_TITLE) chat.title = chatTitleFrom(text);
  await chat.save();
  onUserMessage?.({ chat: toChatDTO(chat), userMessage: toMessageDTO(userMessage) });

  let replyText;
  let stopped = false;
  try {
    if (onToken) {
      const result = await ai.generateResponseStream(history, systemInstruction, { signal, onToken });
      replyText = result.text;
      stopped = result.stopped;
    } else {
      replyText = await ai.generateResponse(history, systemInstruction, { signal });
    }
  } finally {
    // The user message is already saved; store its memory whether or not the
    // model succeeded.
    await storeVectors(userMessage, userId, userChunks);
  }

  let replyMessage = null;
  if (replyText) {
    replyMessage = await Message.create({
      chat: chat._id,
      user: userId,
      content: replyText,
      role: 'model',
    });
    await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: new Date() } });
    chat.lastActivityAt = new Date();
    await storeVectors(replyMessage, userId, await embedChunks(replyText));
  }

  return {
    chat: toChatDTO(chat),
    userMessage: toMessageDTO(userMessage),
    reply: replyMessage ? toMessageDTO(replyMessage) : null,
    stopped,
  };
}

module.exports = {
  getOwnedChat,
  listChats,
  createChat,
  renameChat,
  deleteChat,
  listMessages,
  sendMessage,
  toChatDTO,
  toMessageDTO,
  HISTORY_LIMIT,
};
