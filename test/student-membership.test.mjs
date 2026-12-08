import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as billing from '../src/lib/billing.ts';

const require = createRequire(import.meta.url);
const { NextRequest } = require('next/server');
const compiled = ts.transpileModule(readFileSync(new URL('../src/proxy.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function loadProxy(fetcher) {
  const exports = {};
  new Function('require', 'exports', 'fetch', 'process', compiled)(
    (name) => name === '@/lib/billing' ? billing : require(name),
    exports, fetcher, { env: { BACKEND_URL: 'https://backend.example/api/' } },
  );
  return exports.proxy;
}

const subscription = (accountType = 'premium', planLevel = 'pro') => ({
  accountType, planLevel, planId: planLevel ? `test-${planLevel}` : null,
  expiresAt: planLevel ? '2099-01-01T00:00:00.000Z' : null,
  hasProAccess: accountType === 'premium' && ['pro', 'pro-max'].includes(planLevel),
});
const request = (path, authenticated = true) => new NextRequest(`https://students.example${path}`, {
  headers: authenticated ? { cookie: 'auth-token=student-test-token' } : {},
});
const withSubscription = (value) => loadProxy(async () => Response.json({ success: true, subscription: value }));

test('premium page checks use only the lightweight subscription request', async () => {
  const calls = [];
  const proxy = loadProxy(async (url, options) => {
    calls.push(url);
    assert.equal(url, 'https://backend.example/api/payments/subscription');
    assert.equal(options.headers.Authorization, 'Bearer student-test-token');
    assert.equal(options.cache, 'no-store');
    return Response.json({ success: true, subscription: subscription() });
  });
  for (const path of ['/study-hub', '/assigned-quiz/mock-1', '/schedule']) {
    assert.equal((await proxy(request(path))).headers.get('x-middleware-next'), '1');
  }
  assert.equal(calls.length, 3);
});

test('regular or expired access stays restricted while Lite and legacy premium retain their features', async () => {
  const regular = withSubscription(subscription('regular'));
  assert.equal((await regular(request('/study-hub'))).headers.get('location'), 'https://students.example/dashboard?premium=required');
  for (const level of ['lite', null]) {
    const premium = withSubscription(subscription('premium', level));
    assert.equal((await premium(request('/study-hub'))).headers.get('x-middleware-next'), '1');
    for (const path of ['/todays-class', '/attendance', '/schedule', '/api/attendance/classes', '/api/attendance/session/session-1']) {
      assert.equal((await premium(request(path))).headers.get('x-middleware-next'), '1', `${level}: ${path}`);
    }
    assert.equal((await premium(request('/jamb-past-questions'))).headers.get('location'), 'https://students.example/dashboard?pro=required');
  }
  for (const level of ['pro', 'pro-max']) {
    assert.equal((await withSubscription(subscription('premium', level))(request('/jamb-past-questions'))).headers.get('x-middleware-next'), '1');
  }
});

test('failed or malformed membership checks do not claim a student needs to upgrade', async () => {
  for (const fetcher of [
    async () => { throw new Error('Connection failed'); },
    async () => Response.json({ message: 'Unavailable' }, { status: 503 }),
    async () => new Response('Invalid JSON'),
    async () => Response.json({ success: false, subscription: subscription() }),
    async () => Response.json({ success: true }),
    async () => Response.json({ success: true, subscription: { ...subscription(), hasProAccess: 'false' } }),
  ]) {
    const proxy = loadProxy(fetcher);
    assert.equal((await proxy(request('/study-hub'))).headers.get('location'), 'https://students.example/dashboard');
  }
});

test('attendance APIs rely on backend authorization without a duplicate membership round trip', async () => {
  const proxy = loadProxy(() => assert.fail('Attendance must not fetch a second membership check'));
  for (const path of ['/api/attendance/history', '/api/attendance/classes', '/api/attendance/session/session-1']) {
    assert.equal((await proxy(request(path))).headers.get('x-middleware-next'), '1');
    assert.equal((await proxy(request(path, false))).status, 401);
  }
});

test('dashboard rendering and unauthenticated redirects do not wait for membership', async () => {
  const proxy = loadProxy(() => assert.fail('Unexpected membership request'));
  assert.equal((await proxy(request('/dashboard'))).headers.get('x-middleware-next'), '1');
  assert.equal((await proxy(request('/study-hub', false))).headers.get('location'), 'https://students.example/');
});
