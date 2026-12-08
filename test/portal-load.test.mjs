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
const headerCode = compile('../src/components/layout/StudentHeader.tsx');
const routeCode = compile('../src/app/api/quiztaker/dashboard/route.ts');
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(node => nodes(node, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}

test('student navigation does not preload protected pages or their membership/database requests', () => {
  const exports = {};
  const Link = () => null;
  new Function('require', 'exports', headerCode)(name => {
    if (name === 'react') return { ...React, useEffect() {}, useSyncExternalStore: () => 'Scholar' };
    if (name === 'next/navigation') return { usePathname: () => '/dashboard' };
    if (name === 'next/link') return { __esModule: true, default: Link };
    if (name.endsWith('.module.css')) return { __esModule: true, default: {} };
    if (name === '@/components/PortalLogo') return { __esModule: true, default: () => null };
    return require(name);
  }, exports);
  const links = nodes(exports.StudentHeader({}), node => node.type === Link);
  assert(links.length >= 10);
  assert(links.some(link => link.props.href === '/study-hub'));
  assert(links.every(link => link.props.prefetch === false));
});

test('dashboard proxy preserves a retryable 503 without dropping authentication or exposing database details', async () => {
  const exports = {};
  let calls = 0;
  new Function('require', 'exports', 'fetch', 'process', routeCode)(name => name === 'next/headers'
    ? { cookies: async () => ({ get: () => ({ value: 'test-auth-token' }) }) } : require(name), exports,
    async (_url, options) => {
      calls++;
      assert.equal(options.headers.Authorization, 'Bearer test-auth-token');
      return Response.json({ success: false, message: 'Service busy. Please try again.', error: 'private database details' }, { status: 503 });
    }, { env: { BACKEND_URL: 'https://backend.example/api' } });
  const response = await exports.GET();
  assert.equal(calls, 1);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { success: false, message: 'Service busy. Please try again.' });
});
