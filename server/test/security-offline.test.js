import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { app } from '../src/index.js';

let server;
let baseUrl;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test('API sends baseline security headers and hides Express identification', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(response.headers.get('x-powered-by'), null);
});

test('authentication endpoints reject malformed input before database access', async () => {
  const invalidRegistration = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 42, email: 'invalid@example.test', password: 'long-enough-password' })
  });
  assert.equal(invalidRegistration.status, 400);

  const adminRegistration = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Not an admin', email: 'admin@example.test', password: 'long-enough-password', role: 'admin' })
  });
  assert.equal(adminRegistration.status, 400);

  const invalidLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'valid@example.test', password: { unexpected: 'object' } })
  });
  assert.equal(invalidLogin.status, 401);
});
