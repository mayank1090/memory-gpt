const { Pinecone } = require('@pinecone-database/pinecone');

const INDEX_NAME = 'chat-gpt-clone';
const CHUNK_SIZE = 1500; // characters per embedded chunk
const MAX_METADATA_TEXT = 8000; // keep well under Pinecone's 40KB metadata limit

let index;
function getIndex() {
  if (!index) {
    const pc = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    index = pc.index({ name: INDEX_NAME });
  }
  return index;
}

/** Test hook: swap the Pinecone index for an in-memory fake. */
function __setIndexForTests(fake) {
  index = fake;
}

/**
 * Splits long text into chunks on whitespace, so each chunk gets its own
 * vector instead of one embedding for a huge message.
 */
function chunkText(text, size = CHUNK_SIZE) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];

  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      const lastSpace = clean.lastIndexOf(' ', end);
      if (lastSpace > start + size / 2) end = lastSpace;
    }
    chunks.push(clean.slice(start, end).trim());
    start = end;
  }
  return chunks.filter(Boolean);
}

/** Vector id for chunk n of a message. Unique per message AND per chunk. */
function vectorId(messageId, n) {
  return `${messageId}#${n}`;
}

/**
 * Stores one vector per chunk of a message.
 * Previously every vector was written under the *user message's* id, so the
 * AI reply overwrote the user's own vector. Ids are now `<messageId>#<chunk>`.
 */
async function upsertMessageVectors({ messageId, userId, chatId, role, chunks }) {
  if (!messageId || !userId || !chatId) {
    throw new Error('upsertMessageVectors requires messageId, userId and chatId');
  }
  const records = chunks
    .filter((c) => Array.isArray(c.values) && c.values.length > 0)
    .map((c, n) => ({
      id: vectorId(messageId, n),
      values: c.values,
      metadata: {
        user: String(userId),
        chat: String(chatId),
        messageId: String(messageId),
        role,
        chunk: n,
        text: c.text.slice(0, MAX_METADATA_TEXT),
      },
    }));
  if (records.length === 0) return 0;
  await getIndex().upsert({ records });
  return records.length;
}

/**
 * Semantic search over ONE user's memory. The `user` filter is mandatory:
 * without it the query searched every user's messages (the cross-user leak).
 */
async function queryUserMemory({ userId, vector, topK = 5, excludeMessageIds = [] }) {
  if (!userId) {
    throw new Error('queryUserMemory requires userId');
  }
  if (!Array.isArray(vector) || vector.length === 0) return [];

  const filter = { user: { $eq: String(userId) } };
  // Skip messages already sent to the model as chat history.
  if (excludeMessageIds.length) filter.messageId = { $nin: excludeMessageIds.map(String) };

  const res = await getIndex().query({
    vector,
    topK,
    filter,
    includeMetadata: true,
  });
  // Defence in depth: never return a match that belongs to someone else.
  return (res.matches || []).filter((m) => m.metadata?.user === String(userId));
}

/**
 * Deletes all vectors for the given messages. `messages` items need _id and
 * vectorCount. The bare message id is included too, for vectors written by
 * the old code (which used the plain message id).
 */
async function deleteMessageVectors(messages) {
  const ids = [];
  for (const m of messages) {
    const id = String(m._id);
    ids.push(id);
    for (let n = 0; n < (m.vectorCount || 0); n += 1) ids.push(vectorId(id, n));
  }
  // Pinecone limits deletes to 1000 ids per request.
  for (let i = 0; i < ids.length; i += 1000) {
    await getIndex().deleteMany({ ids: ids.slice(i, i + 1000) });
  }
  return ids.length;
}

module.exports = {
  chunkText,
  vectorId,
  upsertMessageVectors,
  queryUserMemory,
  deleteMessageVectors,
  __setIndexForTests,
};
