import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const require = createRequire(import.meta.url);
const flush = () => new Promise((resolve) => setImmediate(resolve));
const compiled = ts.transpileModule(readFileSync(new URL('../src/components/billing/BillingClient.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const plan = { id: 'science-foundation-pro', track: 'Science', name: 'Foundation Pro', level: 'pro', available: true, amount: 1000000, months: 1 };
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => nodes(child, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
async function setup(initialize) {
  const states = [], effects = [], exports = {}, redirects = [], calls = [];
  let index = 0;
  new Function('require', 'exports', 'fetch', 'window', compiled)((name) => {
    if (name === 'react') return { ...React,
      useState(initial) { const i = index++; if (!(i in states)) states[i] = initial; return [states[i], (value) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
      useEffect(callback) { effects.push(callback); }, useCallback: (callback) => callback,
    };
    if (name === 'next/link') return { default: ({ children }) => children };
    if (name === '@/lib/pricing') return { formatNaira: (value) => `NGN ${value}` };
    if (name === '@/lib/billing') return { formatExpiry: (value) => value };
    return require(name);
  }, exports, async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/plans')) return Response.json({ success: true, plans: [plan], subscription: { accountType: 'regular' }, supportWhatsappUrl: 'https://wa.me/2349164896938' });
    return initialize();
  }, { location: { assign: (url) => redirects.push(url) } });
  const render = () => { index = 0; return exports.default({ initialPlan: plan.id, cancelled: false }); };
  render(); effects[0](); await flush();
  const payButton = () => nodes(render(), (node) => node.type === 'button' && Array.isArray(node.props.children) && node.props.children.includes('Pay with Bachs'))[0];
  return { render, payButton, redirects, calls };
}
test('checkout sends only the plan ID and navigates to the approved hosted payment URL', async () => {
  const screen = await setup(() => Response.json({ success: true, authorizationUrl: 'https://checkout.bachs.io/c/test' }));
  screen.payButton().props.onClick(); await flush();
  assert.deepEqual(JSON.parse(screen.calls[1].options.body), { planId: plan.id });
  assert(screen.calls[1].options.signal);
  assert.deepEqual(screen.redirects, ['https://checkout.bachs.io/c/test']);
});
test('a completed checkout opens verification rather than another payment page', async () => {
  const reference = 'bjot-11111111-1111-4111-8111-111111111111';
  const screen = await setup(() => Response.json({ success: true, verificationRequired: true, reference }));
  screen.payButton().props.onClick(); await flush();
  assert.deepEqual(screen.redirects, [`/billing/callback?reference=${reference}`]);
});
test('checkout failures restore the button and show payment help without granting access', async () => {
  for (const initialize of [
    () => Response.json({ success: false, message: 'Provider unavailable' }, { status: 502 }),
    () => { throw new DOMException('Timeout', 'TimeoutError'); },
    () => Response.json({ success: true, authorizationUrl: 'https://untrusted.example/pay' }),
  ]) {
    const screen = await setup(initialize);
    screen.payButton().props.onClick(); await flush();
    assert.equal(screen.payButton().props.disabled, false);
    assert.equal(screen.redirects.length, 0);
    const html = renderToStaticMarkup(screen.render());
    assert.match(html, /Contact BJOT support for payment help/);
    assert.match(html, /https:\/\/wa.me\/2349164896938/);
  }
});
