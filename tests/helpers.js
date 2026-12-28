const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const request = require('supertest');

process.env.JWT_SECRET = 'test-secret-do-not-use';
process.env.NODE_ENV = 'test';

/** In-memory stand-in for a Pinecone index, with the same filter semantics. */
function createFakeIndex() {
  const records = new Map();
  const calls = { upsert: [], query: [], deleteMany: [] };

  function matchCond(value, cond) {
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      return Object.entries(cond).every(([op, arg]) => {
        if (op === '$eq') return value === arg;
        if (op === '$ne') return value !== arg;
        if (op === '$in') return arg.includes(value);
        if (op === '$nin') return !arg.includes(value);
        throw new Error(`fake index: unsupported operator ${op}`);
      });
    }
    return value === cond;
  }
  const matches = (metadata, filter = {}) =>
    Object.entries(filter).every(([k, cond]) => matchCond(metadata?.[k], cond));

  const cosine = (a, b) => {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return na && nb ? dot / Math.sqrt(na * nb) : 0;
  };

  return {
    records,
    calls,
    async upsert({ records: recs }) {
      calls.upsert.push(recs);
      for (const r of recs) records.set(r.id, { ...r });
    },
    async query({ vector, topK, filter, includeMetadata }) {
      calls.query.push({ topK, filter, includeMetadata });
      const found = [...records.values()]
        .filter((r) => matches(r.metadata, filter))
        .map((r) => ({ id: r.id, score: cosine(vector, r.values), metadata: r.metadata }))
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
      return { matches: found };
    },
    async deleteMany({ ids }) {
      calls.deleteMany.push(ids);
      for (const id of ids) records.delete(id);
    },
  };
}

/** Deterministic fake embedding: bag of lowercase letters (26 dims). */
function fakeEmbedding(text) {
  const v = new Array(26).fill(0);
  for (const ch of String(text).toLowerCase()) {
    const i = ch.charCodeAt(0) - 97;
    if (i >= 0 && i < 26) v[i] += 1;
  }
  return v;
}

async function startDb() {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  return mongo;
}

async function stopDb(mongo) {
  await mongoose.disconnect();
  await mongo.stop();
}

async function clearDb() {
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
}

let userCounter = 0;
/** Registers a user and returns a supertest agent that carries its cookie. */
async function registerAgent(app, overrides = {}) {
  userCounter += 1;
  const agent = request.agent(app);
  const body = {
    email: `user${userCounter}@example.com`,
    password: 'password123',
    fullName: { firstName: 'Test', lastName: `User${userCounter}` },
    ...overrides,
  };
  const res = await agent.post('/api/auth/register').send(body).expect(201);
  const cookie = res.headers['set-cookie'].find((c) => c.startsWith('token='));
  const token = cookie.split(';')[0].slice('token='.length);
  return { agent, user: res.body.user, token, email: body.email, password: body.password };
}

/** Asserts that an error response has the safe shape and no stack trace. */
function expectSafeError(res, status, code) {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/application\/json/);
  expect(res.body).toEqual({ error: { message: expect.any(String), ...(code ? { code } : { code: expect.any(String) }) } });
  const raw = JSON.stringify(res.body);
  expect(raw).not.toMatch(/\bat .+\.js:\d+/); // stack frame
  expect(raw).not.toMatch(/node_modules|\/Users\//);
}

module.exports = {
  createFakeIndex,
  fakeEmbedding,
  startDb,
  stopDb,
  clearDb,
  registerAgent,
  expectSafeError,
};
