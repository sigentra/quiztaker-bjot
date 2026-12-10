import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';

const require = createRequire(import.meta.url);
const compile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const routeCode = compile('../src/app/api/auth/login/route.ts');
const pageCode = compile('../src/app/login/page.tsx');
const billing = {};
new Function('exports', compile('../src/lib/billing.ts'))(billing);
const student = { id: 'synthetic-student', email: 'student@example.com' };
const request = (body = { accessCode: ' abc234xyz ' }, origin = 'https://students.example') =>
  new Request('https://students.example/api/auth/login', { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin && { Origin: origin }) },
    body: JSON.stringify(body),
  });
function proxy(fetcher, backend = 'https://backend.example/api/') {
  const exports = {};
  new Function('require', 'exports', 'fetch', 'process', routeCode)(require, exports, fetcher,
    { env: { BACKEND_URL: backend, NODE_ENV: 'production' } });
  return exports.POST;
}

test('login uses the configured server backend and sets its HTTP-only cookie without returning a token', async () => {
  const post = proxy(async (url, options) => {
    assert.equal(url, 'https://backend.example/api/auth/quiztaker/login');
    assert.equal(options.cache, 'no-store');
    assert(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body), { accessCode: 'ABC234XYZ' });
    return Response.json({ success: true, token: 'synthetic-jwt', quizTaker: { ...student, accessCode: 'PRIVATE', privateDetails: 'PRIVATE' } });
  });
  const response = await post(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { success: true, quizTaker: student });
  const cookie = response.cookies.get('auth-token');
  assert.equal(cookie.value, 'synthetic-jwt');
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.secure, true);
  assert.equal(cookie.sameSite, 'lax');
  assert.equal(cookie.path, '/');
  assert.equal(cookie.maxAge, 7 * 24 * 60 * 60);
});

test('cross-origin, missing-origin, malformed and invalid-code requests never contact the backend', async () => {
  const post = proxy(() => assert.fail('must not fetch'));
  assert.equal((await post(request(undefined, 'https://elsewhere.example'))).status, 403);
  assert.equal((await post(request(undefined, ''))).status, 403);
  for (const body of [null, {}, { accessCode: 123 }, { accessCode: 'short' }, { accessCode: 'ABC 34XYZ' }, { accessCode: 'ABCDEFGHIJ' }]) {
    assert.equal((await post(request(body))).status, 400);
  }
  assert.equal((await post(new Request('https://students.example/api/auth/login', {
    method: 'POST', headers: { Origin: 'https://students.example' }, body: '{broken',
  }))).status, 400);
});

test('invalid codes, inactive accounts and service failures do not set cookies or disclose upstream details', async () => {
  for (const [upstream, expected] of [[400, 400], [401, 401], [403, 403], [429, 429], [500, 503], [503, 503]]) {
    const response = await proxy(async () => Response.json({ success: false,
      message: 'PRIVATE database connection string', error: 'PRIVATE', token: 'PRIVATE',
    }, { status: upstream }))(request());
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE|token|database/);
  }
});

test('missing configuration, transport failures, timeouts and invalid success responses remain retryable', async () => {
  assert.equal((await proxy(() => assert.fail('must not fetch'), '')(request())).status, 503);
  for (const fetcher of [async () => { throw new TypeError('fetch failed PRIVATE'); },
    async () => new Response('<html>PRIVATE</html>'),
    async () => Response.json({ success: true, token: 'PRIVATE', quizTaker: {} }),
    async () => Response.json({ success: false, token: 'PRIVATE', quizTaker: student }),
  ]) {
    const response = await proxy(fetcher)(request());
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE|fetch failed/);
  }
  const response = await proxy(async () => { throw new DOMException('PRIVATE', 'TimeoutError'); })(request());
  assert.equal(response.status, 504);
  assert.match((await response.json()).message, /try again/);
});

function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(node => nodes(node, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
function screen(fetcher, { storageBlocked = false, search = '' } = {}) {
  const states = [], refs = [], calls = [], redirects = [], stored = [];
  let stateIndex = 0, refIndex = 0;
  const exports = {};
  new Function('require', 'exports', 'fetch', 'window', 'localStorage', pageCode)(name => {
    if (name === 'react') return { ...React,
      useState(initial) { const i = stateIndex++; if (!(i in states)) states[i] = initial; return [states[i], next => { states[i] = next; }]; },
      useRef(value) { return refs[refIndex++] ||= { current: value }; },
    };
    if (name === '@/lib/billing') return billing;
    if (name.startsWith('@/')) return { __esModule: true, default: () => null };
    return require(name);
  }, exports, async (url, options) => { calls.push({ url, options }); return fetcher(url, options); },
  { location: { search, assign: url => redirects.push(url) } },
  { setItem(key, value) { if (storageBlocked) throw new DOMException('Storage disabled', 'SecurityError'); stored.push({ key, value }); } });
  const render = () => { stateIndex = 0; refIndex = 0; return exports.default(); };
  const enter = code => nodes(render(), node => node.type === 'input' && node.props.id === 'access-code')[0].props.onChange({ target: { value: code } });
  const submit = () => nodes(render(), node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  return { render, enter, submit, calls, redirects, stored };
}

test('the browser makes one same-origin login request and still redirects if local storage is blocked', async () => {
  for (const storageBlocked of [false, true]) {
    const ui = screen(async () => Response.json({ success: true, quizTaker: student }), {
      storageBlocked, search: '?next=%2Fbilling%3Fplan%3Dscience-foundation-pro',
    });
    ui.enter('abc234xyz');
    await ui.submit();
    assert.equal(ui.calls.length, 1);
    assert.equal(ui.calls[0].url, '/api/auth/login');
    assert.equal(ui.calls[0].options.credentials, 'same-origin');
    assert(ui.calls[0].options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(ui.calls[0].options.body), { accessCode: 'ABC234XYZ' });
    assert.deepEqual(ui.redirects, ['/billing?plan=science-foundation-pro']);
    assert.equal(nodes(ui.render(), node => node.props?.role === 'alert').length, 0);
  }
});

test('invalid input and concurrent submissions cannot start duplicate sign-ins', async () => {
  let complete;
  const ui = screen(() => new Promise(resolve => { complete = resolve; }));
  ui.enter('short');
  await ui.submit();
  assert.equal(ui.calls.length, 0);
  ui.enter('ABC234XYZ');
  const pending = ui.submit();
  await ui.submit();
  assert.equal(ui.calls.length, 1);
  complete(Response.json({ success: true, quizTaker: student }));
  await pending;
  assert.deepEqual(ui.redirects, ['/dashboard']);
});

test('browser network errors show a useful retry message and unlock the login button', async () => {
  for (const error of [new TypeError('Failed to fetch'), new DOMException('aborted', 'AbortError')]) {
    const ui = screen(async () => { throw error; });
    ui.enter('ABC234XYZ');
    await ui.submit();
    const tree = ui.render();
    const message = nodes(tree, node => node.props?.role === 'alert')[0].props.children;
    assert.match(message, /try again/i);
    assert.doesNotMatch(message, /Failed to fetch|aborted/);
    assert.equal(nodes(tree, node => node.props?.type === 'submit')[0].props.disabled, false);
    assert.deepEqual(ui.redirects, []);
  }
});
