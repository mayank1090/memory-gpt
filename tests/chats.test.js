jest.mock('../src/services/ai.service', () => require('./aiMock').createAiMock());

const request = require('supertest');
const { startDb, stopDb, clearDb, registerAgent, expectSafeError, createFakeIndex } = require('./helpers');
const vectorService = require('../src/services/vector.service');
const Chat = require('../src/models/chat.model');
const Message = require('../src/models/message.model');
const app = require('../src/app');

let mongo;
let index;
beforeAll(async () => {
  mongo = await startDb();
});
beforeEach(() => {
  index = createFakeIndex();
  vectorService.__setIndexForTests(index);
});
afterAll(async () => stopDb(mongo));
afterEach(async () => clearDb());

async function createChat(agent, title) {
  const res = await agent.post('/api/chats').send(title === undefined ? {} : { title }).expect(201);
  return res.body.chat;
}

describe('chat endpoints require auth', () => {
  test.each([
    ['get', '/api/chats'],
    ['post', '/api/chats'],
    ['patch', '/api/chats/507f1f77bcf86cd799439011'],
    ['delete', '/api/chats/507f1f77bcf86cd799439011'],
    ['get', '/api/chats/507f1f77bcf86cd799439011/messages'],
    ['post', '/api/chats/507f1f77bcf86cd799439011/messages'],
  ])('%s %s -> 401', async (method, url) => {
    expectSafeError(await request(app)[method](url), 401, 'UNAUTHORIZED');
  });
});

describe('create / list / rename / delete', () => {
  test('create defaults the title to "New chat"', async () => {
    const { agent } = await registerAgent(app);
    const chat = await createChat(agent);
    expect(chat).toEqual({
      id: expect.any(String),
      title: 'New chat',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(await createChat(agent, '  Trip plan  ')).toMatchObject({ title: 'Trip plan' });
  });

  test('list is newest first, paginated, and only shows my chats', async () => {
    const me = await registerAgent(app);
    const other = await registerAgent(app);
    await createChat(other.agent, 'not mine');

    const created = [];
    for (let i = 0; i < 5; i += 1) {
      const chat = await createChat(me.agent, `chat ${i}`);
      await Chat.updateOne({ _id: chat.id }, { lastActivityAt: new Date(Date.now() + i * 1000) });
      created.push(chat);
    }

    const p1 = await me.agent.get('/api/chats?page=1&limit=2').expect(200);
    expect(p1.body).toMatchObject({ page: 1, limit: 2, total: 5, hasMore: true });
    expect(p1.body.items.map((c) => c.title)).toEqual(['chat 4', 'chat 3']);
    expect(Object.keys(p1.body.items[0]).sort()).toEqual(['createdAt', 'id', 'title', 'updatedAt']);

    const p3 = await me.agent.get('/api/chats?page=3&limit=2').expect(200);
    expect(p3.body.items.map((c) => c.title)).toEqual(['chat 0']);
    expect(p3.body.hasMore).toBe(false);
  });

  test('sending a message moves the chat to the top', async () => {
    const { agent } = await registerAgent(app);
    const a = await createChat(agent, 'A');
    await createChat(agent, 'B');
    await agent.post(`/api/chats/${a.id}/messages`).send({ content: 'hello' }).expect(201);
    const list = await agent.get('/api/chats').expect(200);
    expect(list.body.items[0].id).toBe(a.id);
  });

  test('pagination params are validated', async () => {
    const { agent } = await registerAgent(app);
    expectSafeError(await agent.get('/api/chats?page=0'), 400, 'VALIDATION_ERROR');
    expectSafeError(await agent.get('/api/chats?limit=1000'), 400, 'VALIDATION_ERROR');
  });

  test('rename', async () => {
    const { agent } = await registerAgent(app);
    const chat = await createChat(agent);
    const res = await agent.patch(`/api/chats/${chat.id}`).send({ title: 'Renamed' }).expect(200);
    expect(res.body.chat.title).toBe('Renamed');
    expectSafeError(await agent.patch(`/api/chats/${chat.id}`).send({ title: '   ' }), 400);
  });

  test('delete removes the chat, its messages and its vectors', async () => {
    const { agent } = await registerAgent(app);
    const chat = await createChat(agent);
    await agent.post(`/api/chats/${chat.id}/messages`).send({ content: 'remember this' }).expect(201);
    expect(await Message.countDocuments({ chat: chat.id })).toBe(2);
    expect(index.records.size).toBe(2);

    await agent.delete(`/api/chats/${chat.id}`).expect(204);
    expect(await Chat.countDocuments({ _id: chat.id })).toBe(0);
    expect(await Message.countDocuments({ chat: chat.id })).toBe(0);
    expect(index.records.size).toBe(0);
    expectSafeError(await agent.get(`/api/chats/${chat.id}/messages`), 404);
  });

  test('a malformed chat id is a 404, not a 500', async () => {
    const { agent } = await registerAgent(app);
    expectSafeError(await agent.get('/api/chats/not-an-id/messages'), 404, 'NOT_FOUND');
    expectSafeError(await agent.delete('/api/chats/123'), 404, 'NOT_FOUND');
  });
});

describe('message history', () => {
  test('returns messages in chronological order, page 1 = most recent', async () => {
    const { agent, user } = await registerAgent(app);
    const chat = await createChat(agent);
    const base = Date.now();
    await Message.insertMany(
      Array.from({ length: 5 }, (_, i) => ({
        chat: chat.id,
        user: user.id,
        role: i % 2 ? 'model' : 'user',
        content: `m${i}`,
        createdAt: new Date(base + i * 1000),
      }))
    );

    const p1 = await agent.get(`/api/chats/${chat.id}/messages?limit=2`).expect(200);
    expect(p1.body.items.map((m) => m.content)).toEqual(['m3', 'm4']);
    expect(p1.body).toMatchObject({ page: 1, limit: 2, total: 5, hasMore: true });
    expect(p1.body.items[0]).toEqual({
      id: expect.any(String),
      chatId: chat.id,
      role: 'model',
      content: 'm3',
      createdAt: expect.any(String),
    });

    const p3 = await agent.get(`/api/chats/${chat.id}/messages?limit=2&page=3`).expect(200);
    expect(p3.body.items.map((m) => m.content)).toEqual(['m0']);
    expect(p3.body.hasMore).toBe(false);
  });

  test('sending a message stores the user message and the reply, and titles the chat', async () => {
    const { agent } = await registerAgent(app);
    const chat = await createChat(agent);
    const res = await agent.post(`/api/chats/${chat.id}/messages`).send({ content: 'What is Node?' }).expect(201);
    expect(res.body.reply.content).toBe('Echo: What is Node?');
    expect(res.body.chat.title).toBe('What is Node?');

    const hist = await agent.get(`/api/chats/${chat.id}/messages`).expect(200);
    expect(hist.body.items.map((m) => [m.role, m.content])).toEqual([
      ['user', 'What is Node?'],
      ['model', 'Echo: What is Node?'],
    ]);
  });

  test('empty message content is a 400', async () => {
    const { agent } = await registerAgent(app);
    const chat = await createChat(agent);
    expectSafeError(await agent.post(`/api/chats/${chat.id}/messages`).send({ content: '  ' }), 400);
  });
});
