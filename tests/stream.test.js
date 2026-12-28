jest.mock('../src/services/ai.service', () => require('./aiMock').createAiMock());

const http = require('http');
const { startDb, stopDb, clearDb, registerAgent, expectSafeError, createFakeIndex } = require('./helpers');
const vectorService = require('../src/services/vector.service');
const ai = require('../src/services/ai.service');
const Message = require('../src/models/message.model');
const AppError = require('../src/utils/AppError');
const app = require('../src/app');

let mongo;
let server;
let port;

beforeAll(async () => {
  mongo = await startDb();
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  port = server.address().port;
});
beforeEach(() => vectorService.__setIndexForTests(createFakeIndex()));
afterEach(async () => clearDb());
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await stopDb(mongo);
});

function parseSSE(raw) {
  return raw
    .split('\n\n')
    .filter((b) => b.startsWith('event:'))
    .map((block) => {
      const [eventLine, dataLine] = block.split('\n');
      return { event: eventLine.slice(7), data: JSON.parse(dataLine.slice(6)) };
    });
}

/** Opens the stream; resolves with { status, headers, events, req }. */
function openStream(token, chatId, content, { onEvent } = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ content });
    const req = http.request(
      {
        port,
        method: 'POST',
        path: `/api/chats/${chatId}/messages/stream`,
        headers: { 'Content-Type': 'application/json', Cookie: `token=${token}`, 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (d) => {
          raw += d;
          onEvent?.(parseSSE(raw), req);
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw, events: parseSSE(raw) }));
        res.on('error', () => resolve({ status: res.statusCode, raw, events: parseSSE(raw) }));
      }
    );
    req.on('error', (e) => (e.code === 'ECONNRESET' ? resolve({ aborted: true }) : reject(e)));
    req.end(body);
  });
}

async function newChat(agent) {
  return (await agent.post('/api/chats').send({}).expect(201)).body.chat;
}

describe('POST /api/chats/:id/messages/stream', () => {
  test('streams meta, tokens and done; the reply is saved', async () => {
    const { agent, token } = await registerAgent(app);
    const chat = await newChat(agent);

    const res = await openStream(token, chat.id, 'stream me');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);

    const names = res.events.map((e) => e.event);
    expect(names[0]).toBe('meta');
    expect(names.at(-1)).toBe('done');
    expect(names.filter((n) => n === 'token').length).toBeGreaterThan(1);

    const meta = res.events[0].data;
    expect(meta.userMessage).toMatchObject({ role: 'user', content: 'stream me', chatId: chat.id });
    expect(meta.chat.title).toBe('stream me');

    const streamed = res.events.filter((e) => e.event === 'token').map((e) => e.data.text).join('');
    const done = res.events.at(-1).data;
    expect(streamed).toBe('Echo: stream me');
    expect(done).toMatchObject({ stopped: false, reply: { role: 'model', content: 'Echo: stream me' } });

    const hist = await agent.get(`/api/chats/${chat.id}/messages`).expect(200);
    expect(hist.body.items.map((m) => m.content)).toEqual(['stream me', 'Echo: stream me']);
  });

  test("validation and ownership errors are plain JSON before the stream starts", async () => {
    const alice = await registerAgent(app);
    const bob = await registerAgent(app);
    const aChat = await newChat(alice.agent);

    expectSafeError(await bob.agent.post(`/api/chats/${aChat.id}/messages/stream`).send({ content: 'hi' }), 404, 'NOT_FOUND');
    expectSafeError(await alice.agent.post(`/api/chats/${aChat.id}/messages/stream`).send({ content: '' }), 400);
    expect(await Message.countDocuments({})).toBe(0);
  });

  test('a model failure mid-stream becomes an `error` event', async () => {
    const { agent, token } = await registerAgent(app);
    const chat = await newChat(agent);
    ai.generateResponseStream.mockRejectedValueOnce(new AppError(504, 'The AI model took too long to respond. Please try again.', 'UPSTREAM_TIMEOUT'));

    const res = await openStream(token, chat.id, 'hello');
    expect(res.events.map((e) => e.event)).toEqual(['meta', 'error']);
    expect(res.events[1].data).toEqual({
      status: 504,
      message: 'The AI model took too long to respond. Please try again.',
      code: 'UPSTREAM_TIMEOUT',
    });
  });

  test('closing the connection (Stop) aborts the model and saves the partial reply', async () => {
    const { agent, token } = await registerAgent(app);
    const chat = await newChat(agent);

    let receivedSignal;
    let finished;
    const done = new Promise((r) => {
      finished = r;
    });
    // A slow "model" that keeps producing tokens until it is aborted.
    ai.generateResponseStream.mockImplementationOnce(async (contents, sys, { signal, onToken }) => {
      receivedSignal = signal;
      let text = '';
      for (let i = 0; i < 200 && !signal.aborted; i += 1) {
        const t = `w${i} `;
        text += t;
        onToken(t);
        await new Promise((r) => setTimeout(r, 10));
      }
      finished();
      return { text: text.trim(), stopped: signal.aborted };
    });

    await openStream(token, chat.id, 'long answer please', {
      onEvent: (events, req) => {
        if (events.filter((e) => e.event === 'token').length >= 3) req.destroy();
      },
    });
    await done;
    await new Promise((r) => setTimeout(r, 100)); // let the save finish

    expect(receivedSignal.aborted).toBe(true);
    const reply = await Message.findOne({ chat: chat.id, role: 'model' }).lean();
    expect(reply).not.toBeNull();
    expect(reply.content.startsWith('w0 w1 w2')).toBe(true);
    expect(reply.content.split(' ').length).toBeLessThan(200);
  });
});
