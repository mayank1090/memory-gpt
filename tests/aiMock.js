/**
 * jest.mock factory for src/services/ai.service. Records every call so tests
 * can inspect exactly what context was sent to the model.
 */
const { fakeEmbedding } = require('./helpers');

function createAiMock() {
  const calls = [];
  return {
    calls,
    generateEmbedding: jest.fn(async (text) => fakeEmbedding(text)),
    generateResponse: jest.fn(async (contents, systemInstruction) => {
      calls.push({ contents, systemInstruction });
      const last = contents[contents.length - 1]?.parts?.[0]?.text ?? '';
      return `Echo: ${last}`;
    }),
    generateResponseStream: jest.fn(async (contents, systemInstruction, { onToken } = {}) => {
      calls.push({ contents, systemInstruction });
      const last = contents[contents.length - 1]?.parts?.[0]?.text ?? '';
      const text = `Echo: ${last}`;
      for (const word of text.split(/(?<= )/)) onToken?.(word);
      return { text, stopped: false };
    }),
  };
}

module.exports = { createAiMock };
