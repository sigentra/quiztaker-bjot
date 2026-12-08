import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';

const require = createRequire(import.meta.url);
function compile(file) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
}
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(node => nodes(node, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
function component(file, fetcher = async () => Response.json({ success: true, message: 'Check your inbox and spam folder.' })) {
  const states = [], refs = [], effects = [], calls = [];
  let stateIndex = 0, refIndex = 0, idIndex = 0, closed = 0;
  const exports = {};
  const dialog = () => null;
  new Function('require', 'exports', 'fetch', compiled[file])((name) => {
    if (name === 'react') return { ...React,
      useState(initial) { const i = stateIndex++; if (!(i in states)) states[i] = initial; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
      useRef(value) { return refs[refIndex++] ||= { current: value }; },
      useId: () => `test-id-${idIndex++}`, useEffect: callback => effects.push(callback),
    };
    if (name.endsWith('ResendAccessCodeDialog')) return { __esModule: true, default: dialog };
    if (name.startsWith('@/')) return { __esModule: true, default: () => null, billingReturn: () => null, billingAuthLink: () => '/register' };
    return require(name);
  }, exports, async (url, options) => { calls.push({ url, options }); return fetcher(url, options); });
  return { calls, states, refs, effects, dialog, get closed() { return closed; },
    render() { stateIndex = 0; refIndex = 0; idIndex = 0; effects.length = 0; return exports.default({ onClose: () => { closed++; } }); } };
}
const login = '../src/app/login/page.tsx';
const dialog = '../src/components/auth/ResendAccessCodeDialog.tsx';
const route = '../src/app/api/auth/resend-access-code/route.ts';
const compiled = Object.fromEntries([login, dialog, route].map(file => [file, compile(file)]));
const event = { preventDefault() {} };

test('the login link opens an inline dialog and closing it preserves the entered access code', () => {
  const ui = component(login);
  let tree = ui.render();
  nodes(tree, node => node.type === 'input' && node.props.id === 'access-code')[0].props.onChange({ target: { value: 'ABC234XYZ' } });
  nodes(tree, node => node.type === 'button' && node.props.children === 'Resend access code')[0].props.onClick();
  tree = ui.render();
  const popup = nodes(tree, node => node.type === ui.dialog)[0];
  assert(popup);
  assert.equal(ui.calls.length, 0);
  let focused = false;
  ui.refs[0].current = { focus() { focused = true; } };
  popup.props.onClose();
  assert(focused, 'closing the dialog returns focus to the resend trigger');
  tree = ui.render();
  assert.equal(nodes(tree, node => node.type === ui.dialog).length, 0);
  assert.equal(nodes(tree, node => node.type === 'input')[0].props.value, 'ABC234XYZ');
});

test('the dialog submits a normalized email, blocks duplicate submissions, and displays confirmation', async () => {
  let complete;
  const ui = component(dialog, () => new Promise(resolve => { complete = resolve; }));
  let tree = ui.render();
  nodes(tree, node => node.type === 'input')[0].props.onChange({ target: { value: '  Student@Example.COM ' } });
  tree = ui.render();
  const form = nodes(tree, node => node.type === 'form')[0];
  form.props.onSubmit(event);
  form.props.onSubmit(event);
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].url, '/api/auth/resend-access-code');
  assert.deepEqual(JSON.parse(ui.calls[0].options.body), { email: 'student@example.com' });
  assert(nodes(ui.render(), node => node.props?.type === 'submit')[0].props.disabled);
  complete(Response.json({ success: true, message: 'Check your inbox and spam folder.' }));
  await new Promise(resolve => setImmediate(resolve));
  tree = ui.render();
  assert.equal(nodes(tree, node => node.type === 'h2')[0].props.children, 'Check your email');
  assert.equal(nodes(tree, node => node.type === 'form').length, 0);
  nodes(tree, node => node.type === 'button' && node.props.children === 'Back to login')[0].props.onClick();
  assert.equal(ui.closed, 1);
});

test('invalid email and SMTP failures remain in the dialog and permit retry', async () => {
  const ui = component(dialog, async () => Response.json({ success: false, message: 'Please try again shortly.' }, { status: 503 }));
  nodes(ui.render(), node => node.type === 'input')[0].props.onChange({ target: { value: 'invalid' } });
  nodes(ui.render(), node => node.type === 'form')[0].props.onSubmit(event);
  assert.equal(ui.calls.length, 0);
  assert(nodes(ui.render(), node => node.props?.role === 'alert').length);
  nodes(ui.render(), node => node.type === 'input')[0].props.onChange({ target: { value: 'student@example.com' } });
  nodes(ui.render(), node => node.type === 'form')[0].props.onSubmit(event);
  await new Promise(resolve => setImmediate(resolve));
  const tree = ui.render();
  assert.equal(nodes(tree, node => node.props?.role === 'alert')[0].props.children, 'Please try again shortly.');
  assert.equal(nodes(tree, node => node.props?.type === 'submit')[0].props.disabled, false);
});

test('the modal focuses its email field, handles Escape, closes, and aborts pending work on unmount', () => {
  const ui = component(dialog);
  let opened = 0, focused = 0, closed = 0, aborted = 0;
  const tree = ui.render();
  let open = false;
  ui.refs[0].current = { showModal() { opened++; open = true; }, close() { if (open) closed++; open = false; } };
  ui.refs[1].current = { focus() { focused++; } };
  ui.refs[2].current = { abort() { aborted++; } };
  const cleanup = ui.effects[0]();
  assert.equal(opened, 1); assert.equal(focused, 1);
  tree.props.onCancel(event);
  assert.equal(ui.closed, 1);
  cleanup();
  assert.equal(closed, 1); assert.equal(aborted, 1);
});

function proxy(fetcher, base = 'https://backend.example/api/') {
  const exports = {};
  new Function('exports', 'fetch', 'process', compiled[route])(exports, fetcher, { env: { BACKEND_URL: base } });
  return exports.POST;
}
const request = body => new Request('https://students.example/api/auth/resend-access-code', { method: 'POST', body: JSON.stringify(body) });
test('the public proxy uses the server backend URL and forwards only the confirmation', async () => {
  const post = proxy(async (url, options) => {
    assert.equal(url, 'https://backend.example/api/auth/quiztaker/resend-access-code');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(JSON.parse(options.body), { email: 'student@example.com' });
    return Response.json({ success: true, message: 'Check your email.', accessCode: 'PRIVATE', token: 'PRIVATE' });
  });
  const res = await post(request({ email: ' Student@Example.com ' }));
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await res.json(), { success: true, message: 'Check your email.' });
});

test('proxy validation, missing configuration, malformed upstream, and network errors return safe responses', async () => {
  const post = proxy(() => assert.fail('Must not contact backend'));
  assert.equal((await post(request({ email: 'invalid' }))).status, 400);
  assert.equal((await post(new Request('https://students.example/api/auth/resend-access-code', { method: 'POST', body: '{broken' }))).status, 400);
  assert.equal((await proxy(() => assert.fail('Must not fetch'), '')(request({ email: 'student@example.com' }))).status, 503);
  for (const fetcher of [async () => new Response('not json'), async () => Response.json({}), async () => { throw new Error('network'); }]) {
    const res = await proxy(fetcher)(request({ email: 'student@example.com' }));
    assert.equal(res.status, 502);
    assert.match((await res.json()).message, /try again/);
  }
});
