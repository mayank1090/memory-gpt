const { GoogleGenAI } = require('@google/genai');
const AppError = require('../utils/AppError');

// gemini-2.5-pro was retired by Google ("no longer available to new users"),
// which made every chat message fail. The model is now configurable.
const DEFAULT_MODEL = 'gemini-3.1-flash-lite'; // fastest model that worked in testing (~1s)
const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIMENSIONS = 768; // must match the Pinecone index dimension

let client;
function getClient() {
  if (!client) {
    client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return client;
}

function chatModel() {
  return process.env.GEMINI_MODEL || DEFAULT_MODEL;
}

function timeoutMs() {
  const n = Number(process.env.AI_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 120000;
}

/** Combine the caller's signal (e.g. user pressed "stop") with a timeout. */
function withTimeout(signal) {
  const timeout = AbortSignal.timeout(timeoutMs());
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function toAppError(err, signal) {
  if (signal?.aborted && signal.reason?.name !== 'TimeoutError') {
    const e = new AppError(499, 'Request was cancelled', 'CANCELLED');
    e.cancelled = true;
    return e;
  }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return new AppError(504, 'The AI model took too long to respond. Please try again.', 'UPSTREAM_TIMEOUT');
  }
  // Keep the provider's error server-side; the client gets a generic message.
  console.error('[ai] model request failed:', err?.message || err);
  return new AppError(502, 'The AI model is unavailable right now. Please try again.', 'UPSTREAM_ERROR');
}

/**
 * @param {Array<{role: string, parts: Array<{text: string}>}>} contents
 * @param {string} [systemInstruction]
 * @param {{ signal?: AbortSignal }} [opts]
 */
async function generateResponse(contents, systemInstruction, { signal } = {}) {
  const combined = withTimeout(signal);
  try {
    const response = await getClient().models.generateContent({
      model: chatModel(),
      contents,
      config: {
        abortSignal: combined,
        ...(systemInstruction ? { systemInstruction } : {}),
      },
    });
    return response.text?.trim() || "I don't have an answer for that right now.";
  } catch (err) {
    throw toAppError(err, signal);
  }
}

/**
 * Streams the reply. Calls onToken(textDelta) for each chunk and resolves with
 * the full text. If `signal` aborts (user pressed stop) it resolves with the
 * partial text so far and `stopped: true`.
 */
async function generateResponseStream(contents, systemInstruction, { signal, onToken } = {}) {
  const combined = withTimeout(signal);
  let text = '';
  try {
    const stream = await getClient().models.generateContentStream({
      model: chatModel(),
      contents,
      config: {
        abortSignal: combined,
        ...(systemInstruction ? { systemInstruction } : {}),
      },
    });
    for await (const chunk of stream) {
      if (signal?.aborted) break;
      const delta = chunk.text || '';
      if (delta) {
        text += delta;
        onToken?.(delta);
      }
    }
  } catch (err) {
    const stoppedByUser = signal?.aborted && signal.reason?.name !== 'TimeoutError';
    if (!stoppedByUser) throw toAppError(err, signal);
  }
  const stopped = Boolean(signal?.aborted);
  return { text: text.trim(), stopped };
}

async function generateEmbedding(content) {
  const response = await getClient().models.embedContent({
    model: EMBEDDING_MODEL,
    contents: content,
    config: { outputDimensionality: EMBEDDING_DIMENSIONS, abortSignal: AbortSignal.timeout(30000) },
  });
  return response.embeddings?.[0]?.values;
}

module.exports = {
  generateResponse,
  generateResponseStream,
  generateEmbedding,
};
