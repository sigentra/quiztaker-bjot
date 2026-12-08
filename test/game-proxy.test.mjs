import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { NextRequest } = require('next/server');
const uuid = '22222222-2222-4222-8222-222222222222';
const compile = (file) => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const routeCode = compile('../src/app/api/games/[...path]/route.ts');
const proxyCode = compile('../src/lib/game-proxy.ts');
function setup() {
  const calls = [], proxy = {}, routes = {};
  new Function('require', 'exports', 'fetch', 'process', proxyCode)((name) => name === 'next/headers'
    ? { cookies: async () => ({ get: () => ({ value: 'fixture-token' }) }) } : require(name), proxy,
    async (url, options) => { calls.push({ url, options }); return Response.json({ session: { id: uuid, expiresAt: '2026-12-08T20:00:30.000Z' } }); },
    { env: { BACKEND_URL: 'https://backend.example/api/' } });
  new Function('require', 'exports', routeCode)((name) => name === '@/lib/game-proxy' ? proxy : require(name), routes);
  const send = (method, path, query = '') => routes[method](new NextRequest(`https://students.example/api/games/${path.join('/')}${query}`, {
    method, ...(method === 'POST' ? { body: '{}' } : {}),
  }), { params: Promise.resolve({ path }) });
  return { calls, send };
}

test('loading and ready acknowledgement traverse the API route and authenticated proxy', async () => {
  const { calls, send } = setup();
  assert.equal((await send('GET', ['sessions', uuid], '?prepare=true')).status, 200);
  assert.equal(calls[0].url, `https://backend.example/api/games/sessions/${uuid}?prepare=true`);
  const ready = await send('POST', ['sessions', uuid, 'ready']);
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).session.expiresAt, '2026-12-08T20:00:30.000Z');
  assert.equal(calls[1].url, `https://backend.example/api/games/sessions/${uuid}/ready`);
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(calls[1].options.body, '{}');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer fixture-token');
  assert.equal(calls[1].options.cache, 'no-store');
});

test('the game allowlist still rejects unknown actions, malformed IDs, and incorrect methods', async () => {
  const { calls, send } = setup();
  for (const [method, path] of [
    ['GET', ['sessions', uuid, 'ready']], ['POST', ['sessions', 'invalid', 'ready']],
    ['POST', ['sessions', uuid, 'delete']], ['POST', ['sessions', uuid, 'ready', 'extra']],
  ]) assert.equal((await send(method, path)).status, 404);
  assert.equal(calls.length, 0);
});
