/**
 * Regression tests for the cross-user memory leak and the vector overwrite.
 */
jest.mock('../src/services/ai.service', () => require('./aiMock').createAiMock());

const { startDb, stopDb, clearDb, registerAgent, expectSafeError, createFakeIndex, fakeEmbedding } = require('./helpers');
const vectorService = require('../src/services/vector.service');
const ai = require('../src/services/ai.service');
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
  ai.calls.length = 0;
});
afterAll(async () => stopDb(mongo));
afterEach(async () => clearDb());

async function newChat(agent) {
  return (await agent.post('/api/chats').send({}).expect(201)).body.chat;
}

describe('user isolation', () => {
  test("B's prompt never contains A's memories, even for a near-identical message", async () => {
    const alice = await registerAgent(app);
    const bob = await registerAgent(app);

    const aChat = await newChat(alice.agent);
    await alice.agent
      .post(`/api/chats/${aChat.id}/messages`)
      .send({ content: 'my bank password is hunter2 secret' })
      .expect(201);

    const bChat = await newChat(bob.agent);
    ai.calls.length = 0;
    await bob.agent
      .post(`/api/chats/${bChat.id}/messages`)
      .send({ content: 'what is my bank password secret' })
      .expect(201);

    const sent = JSON.stringify(ai.calls);
    expect(sent).not.toContain('hunter2');

    // Every vector query was filtered to the querying user.
    for (const q of index.calls.query) {
      expect(q.filter.user).toEqual({ $eq: expect.any(String) });
    }
    expect(index.calls.query.at(-1).filter.user).toEqual({ $eq: bob.user.id });
  });

  test("a user's OWN memories from other chats are still recalled", async () => {
    const alice = await registerAgent(app);
    const c1 = await newChat(alice.agent);
    await alice.agent.post(`/api/chats/${c1.id}/messages`).send({ content: 'my cat is called Biscuit' }).expect(201);

    const c2 = await newChat(alice.agent);
    ai.calls.length = 0;
    await alice.agent.post(`/api/chats/${c2.id}/messages`).send({ content: 'what is my cat called' }).expect(201);

    expect(ai.calls[0].systemInstruction).toContain('Biscuit');
  });

  test("B cannot read, rename, delete or post to A's chat (404, nothing changes)", async () => {
    const alice = await registerAgent(app);
    const bob = await registerAgent(app);
    const aChat = await newChat(alice.agent);
    await alice.agent.post(`/api/chats/${aChat.id}/messages`).send({ content: 'private' }).expect(201);

    expectSafeError(await bob.agent.get(`/api/chats/${aChat.id}/messages`), 404, 'NOT_FOUND');
    expectSafeError(await bob.agent.patch(`/api/chats/${aChat.id}`).send({ title: 'pwned' }), 404);
    expectSafeError(await bob.agent.delete(`/api/chats/${aChat.id}`), 404);
    expectSafeError(await bob.agent.post(`/api/chats/${aChat.id}/messages`).send({ content: 'hi' }), 404);

    const bobList = await bob.agent.get('/api/chats').expect(200);
    expect(bobList.body.items).toEqual([]);

    // Alice's chat is untouched
    const hist = await alice.agent.get(`/api/chats/${aChat.id}/messages`).expect(200);
    expect(hist.body.items).toHaveLength(2);
    const list = await alice.agent.get('/api/chats').expect(200);
    expect(list.body.items[0].title).toBe('private');
    expect(await Message.countDocuments({ chat: aChat.id })).toBe(2);
  });

  test('chat history sent to the model only contains the current chat', async () => {
    const alice = await registerAgent(app);
    const c1 = await newChat(alice.agent);
    const c2 = await newChat(alice.agent);
    await alice.agent.post(`/api/chats/${c1.id}/messages`).send({ content: 'first chat' }).expect(201);
    ai.calls.length = 0;
    await alice.agent.post(`/api/chats/${c2.id}/messages`).send({ content: 'second chat' }).expect(201);

    const texts = ai.calls[0].contents.map((c) => c.parts[0].text);
    expect(texts).toEqual(['second chat']);
  });

  test('queryUserMemory refuses to run without a userId', async () => {
    await expect(vectorService.queryUserMemory({ vector: [1, 2, 3] })).rejects.toThrow(/userId/);
  });

  test('queryUserMemory drops foreign matches even if the store ignores the filter', async () => {
    const leaky = createFakeIndex();
    leaky.query = async () => ({
      matches: [
        { id: 'x#0', score: 1, metadata: { user: 'someone-else', text: 'leak' } },
        { id: 'y#0', score: 0.9, metadata: { user: 'me', text: 'mine' } },
      ],
    });
    vectorService.__setIndexForTests(leaky);
    const res = await vectorService.queryUserMemory({ userId: 'me', vector: [1] });
    expect(res.map((m) => m.metadata.text)).toEqual(['mine']);
  });
});

describe('vector storage', () => {
  test('user message and reply get separate vectors (no overwrite) with full metadata', async () => {
    const alice = await registerAgent(app);
    const chat = await newChat(alice.agent);
    const res = await alice.agent.post(`/api/chats/${chat.id}/messages`).send({ content: 'hello there' }).expect(201);

    const userId = res.body.userMessage.id;
    const replyId = res.body.reply.id;
    expect(userId).not.toBe(replyId);
    expect([...index.records.keys()].sort()).toEqual([`${replyId}#0`, `${userId}#0`].sort());

    expect(index.records.get(`${userId}#0`).metadata).toEqual({
      user: alice.user.id,
      chat: chat.id,
      messageId: userId,
      role: 'user',
      chunk: 0,
      text: 'hello there',
    });
    expect(index.records.get(`${replyId}#0`).metadata).toMatchObject({
      user: alice.user.id,
      chat: chat.id,
      messageId: replyId,
      role: 'model',
      text: 'Echo: hello there',
    });
  });

  test('many messages accumulate instead of replacing each other', async () => {
    const alice = await registerAgent(app);
    const chat = await newChat(alice.agent);
    for (const content of ['one', 'two', 'three']) {
      await alice.agent.post(`/api/chats/${chat.id}/messages`).send({ content }).expect(201);
    }
    expect(index.records.size).toBe(6);
  });

  test('long messages are chunked into <messageId>#<n> vectors', async () => {
    const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
    const chunks = vectorService.chunkText(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join(' ')).toBe(long);

    await vectorService.upsertMessageVectors({
      messageId: 'm1',
      userId: 'u1',
      chatId: 'c1',
      role: 'user',
      chunks: chunks.map((text) => ({ text, values: fakeEmbedding(text) })),
    });
    expect([...index.records.keys()]).toEqual(chunks.map((_, n) => `m1#${n}`));
  });

  test('if the model fails, the user message and its memory are kept and the client gets a 502', async () => {
    const AppError = require('../src/utils/AppError');
    ai.generateResponse.mockRejectedValueOnce(new AppError(502, 'The AI model is unavailable right now. Please try again.', 'UPSTREAM_ERROR'));
    const alice = await registerAgent(app);
    const chat = await newChat(alice.agent);

    const res = await alice.agent.post(`/api/chats/${chat.id}/messages`).send({ content: 'hi' });
    expectSafeError(res, 502, 'UPSTREAM_ERROR');
    expect(await Message.countDocuments({ chat: chat.id, role: 'user' })).toBe(1);
    expect(index.records.size).toBe(1);
  });
});
