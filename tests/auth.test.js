jest.mock('../src/services/ai.service', () => require('./aiMock').createAiMock());

const request = require('supertest');
const { startDb, stopDb, clearDb, registerAgent, expectSafeError } = require('./helpers');
const app = require('../src/app');

let mongo;
beforeAll(async () => {
  mongo = await startDb();
});
afterAll(async () => stopDb(mongo));
afterEach(async () => clearDb());

describe('auth', () => {
  test('register returns the public user only (no password hash) and an httpOnly cookie', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'A@Example.com', password: 'password123', fullName: { firstName: 'A', lastName: 'B' } })
      .expect(201);

    expect(res.body.user).toEqual({
      id: expect.any(String),
      email: 'a@example.com',
      fullName: { firstName: 'A', lastName: 'B' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|\$2[aby]\$/);
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('token='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  test('register with an empty body is a 400 with a clean message, not a stack trace', async () => {
    const res = await request(app).post('/api/auth/register').send({});
    expectSafeError(res, 400, 'VALIDATION_ERROR');
  });

  test('register validates fields', async () => {
    const base = { email: 'x@example.com', password: 'password123', fullName: { firstName: 'X', lastName: 'Y' } };
    expectSafeError(await request(app).post('/api/auth/register').send({ ...base, email: 'nope' }), 400);
    expectSafeError(await request(app).post('/api/auth/register').send({ ...base, password: '123' }), 400);
    expectSafeError(await request(app).post('/api/auth/register').send({ ...base, fullName: {} }), 400);
  });

  test('duplicate email is a 409', async () => {
    const { email } = await registerAgent(app);
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'password123', fullName: { firstName: 'A', lastName: 'B' } });
    expectSafeError(res, 409, 'CONFLICT');
  });

  test('login does not return the token in the body; wrong password is a 401', async () => {
    const { email, password } = await registerAgent(app);

    const ok = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
    expect(ok.body.token).toBeUndefined();
    expect(ok.body.user.email).toBe(email);
    expect(ok.headers['set-cookie'].some((c) => c.startsWith('token='))).toBe(true);

    const bad = await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' });
    expectSafeError(bad, 401, 'UNAUTHORIZED');
  });

  test('me works with the cookie and with a Bearer token; logout clears the cookie', async () => {
    const { agent, token, user } = await registerAgent(app);

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.id).toBe(user.id);

    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);

    const out = await agent.post('/api/auth/logout').expect(204);
    expect(out.headers['set-cookie'].join(';')).toMatch(/token=;/);
    expectSafeError(await agent.get('/api/auth/me'), 401);
  });

  test('a forged token is rejected', async () => {
    const res = await request(app).get('/api/auth/me').set('Cookie', 'token=not-a-real-jwt');
    expectSafeError(res, 401, 'UNAUTHORIZED');
  });
});

describe('error handling', () => {
  test('malformed JSON is a 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expectSafeError(res, 400, 'INVALID_JSON');
  });

  test('unknown routes return a JSON 404', async () => {
    expectSafeError(await request(app).get('/api/does-not-exist'), 404, 'NOT_FOUND');
  });

  test('unexpected errors become a generic 500 without internals', async () => {
    const express = require('express');
    const { errorHandler } = require('../src/middlewears/error.middlewear');
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const boom = express();
    boom.get('/boom', async () => {
      throw new Error('secret internal detail at /Users/me/app.js:1');
    });
    boom.use(errorHandler);

    const res = await request(boom).get('/boom');
    expectSafeError(res, 500, 'INTERNAL_ERROR');
    expect(res.body.error.message).toBe('Internal server error');
    spy.mockRestore();
  });
});
