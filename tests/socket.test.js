jest.mock('../src/services/ai.service', () => require('./aiMock').createAiMock());

const http = require('http');
const { io: ioClient } = require('socket.io-client');
const { startDb, stopDb, clearDb, registerAgent, createFakeIndex } = require('./helpers');
const vectorService = require('../src/services/vector.service');
const app = require('../src/app');
const { createSocketServer } = require('../src/sockets/socket.server');

let mongo;
let server;
let io;
let url;
const sockets = [];

beforeAll(async () => {
  mongo = await startDb();
  server = http.createServer(app);
  io = createSocketServer(server);
  await new Promise((r) => server.listen(0, r));
  url = `http://localhost:${server.address().port}`;
});
beforeEach(() => vectorService.__setIndexForTests(createFakeIndex()));
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.close());
  await clearDb();
});
afterAll(async () => {
  io.close();
  await new Promise((r) => server.close(r));
  await stopDb(mongo);
});

function connect(opts) {
  const s = ioClient(url, { transports: ['websocket'], reconnection: false, forceNew: true, ...opts });
  sockets.push(s);
  return s;
}

const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));

/** Captures everything written via console.* while fn runs. */
async function captureLogs(fn) {
  const out = [];
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((m) =>
    jest.spyOn(console, m).mockImplementation((...args) => out.push(args.map(String).join(' ')))
  );
  try {
    await fn();
  } finally {
    spies.forEach((s) => s.mockRestore());
  }
  return out.join('\n');
}

describe('socket', () => {
  test('authenticated message round-trip, and the token is never logged', async () => {
    const { agent, token } = await registerAgent(app);
    const chat = (await agent.post('/api/chats').send({}).expect(201)).body.chat;

    const logs = await captureLogs(async () => {
      const s = connect({ extraHeaders: { Cookie: `token=${token}` } });
      await once(s, 'connect');
      s.emit('message', { chat: chat.id, content: 'hello socket' });
      const res = await once(s, 'response');
      expect(res).toMatchObject({ chat: chat.id, message: 'Echo: hello socket' });
    });

    expect(logs).not.toContain(token);
    expect(logs).not.toContain(token.split('.')[2]); // signature part alone
    expect(logs).not.toContain('hello socket'); // message content isn't logged either
  });

  test('auth.token works; a bad token and a query-string token are rejected', async () => {
    const { token } = await registerAgent(app);

    const ok = connect({ auth: { token } });
    await once(ok, 'connect');

    const bad = connect({ auth: { token: 'garbage' } });
    expect((await once(bad, 'connect_error')).message).toBe('Unauthorized');

    const viaQuery = connect({ query: { token } });
    expect((await once(viaQuery, 'connect_error')).message).toBe('Unauthorized');
  });

  test("posting to another user's chat yields chat:error 404 and the server keeps running", async () => {
    const alice = await registerAgent(app);
    const bob = await registerAgent(app);
    const aChat = (await alice.agent.post('/api/chats').send({}).expect(201)).body.chat;

    const s = connect({ auth: { token: bob.token } });
    await once(s, 'connect');
    s.emit('message', { chat: aChat.id, content: 'let me in' });
    expect(await once(s, 'chat:error')).toMatchObject({ chat: aChat.id, status: 404, code: 'NOT_FOUND' });

    // Garbage payloads are handled too, instead of crashing the process.
    s.emit('message', null);
    expect((await once(s, 'chat:error')).status).toBe(400);

    const hist = await alice.agent.get(`/api/chats/${aChat.id}/messages`).expect(200);
    expect(hist.body.items).toEqual([]);
  });
});
