import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync(new URL('../src/components/games/GamePlay.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const question = (id) => ({ _id: id, question: `Question ${id}`, options: ['A', 'B'] });
const initial = () => ({ serverTime: new Date().toISOString(), session: {
  id: 'round', gameType: 'time-attack', status: 'active', currentScore: 0, correctAnswers: 0,
  questionsAnswered: 0, expiresAt: new Date(Date.now() + 60000).toISOString(),
  question: question('one'), upcomingQuestions: [question('two'), question('three')],
} });
function setup() {
  const data = initial();
  const states = [data, '', false, false, false, 'A', '10', 60, false];
  const refs = [];
  const effects = [];
  const requests = [];
  let index = 0, refIndex = 0;
  const exports = {};
  new Function('require', 'exports', compiled)((name) => {
    if (name === 'react') return { ...React,
      useState() { const i = index++; return [states[i], (next) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
      useRef(value) { return refs[refIndex++] ||= { current: value }; },
      useEffect(callback) { effects.push(callback); }, useCallback: (callback) => callback,
    };
    if (name === '@/lib/game-client') return { gameRequest: (path, body) => new Promise((resolve, reject) => { requests.push({ path, body, resolve, reject }); }) };
    if (name === '@/lib/games') return { getGameConfig: () => ({ name: 'Time Attack', route: '/time-attack' }) };
    if (name === './GameShell') return { default: ({ children }) => children };
    if (name === 'next/link') return { default: 'a' };
    return require(name);
  }, exports);
  function render() { index = 0; refIndex = 0; return exports.default({ sessionId: 'round' }); }
  return { data, states, requests, effects, render };
}
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(node => nodes(node, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
const submit = (tree) => nodes(tree, node => node.type === 'button' && node.props.children === 'Submit answer')[0];
const flush = () => new Promise(resolve => setImmediate(resolve));

test('Time Attack displays the preloaded question immediately and preserves a selection made during save', async () => {
  const ui = setup();
  const button = submit(ui.render());
  const saved = button.props.onClick();
  await button.props.onClick(); // A second click must not duplicate the save.
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.requests[0].body.questionId, 'one');
  assert.equal(ui.states[0].session.question._id, 'two');
  const options = nodes(ui.render(), node => node.type === 'button' && 'aria-pressed' in node.props);
  assert(options.every(option => !option.props.disabled));
  options[1].props.onClick();
  ui.requests[0].resolve({ ...ui.data, session: { ...ui.data.session, question: question('two'), questionsAnswered: 1, currentScore: 10 } });
  await saved;
  assert.equal(ui.states[5], 'B');
  assert.equal(ui.states[0].session.currentScore, 10);
  assert.equal(ui.states[3], false);
});

test('a failed save restores the submitted question and answer for retry', async () => {
  const ui = setup();
  const saved = submit(ui.render()).props.onClick();
  ui.requests[0].reject(new Error('Service busy'));
  await saved;
  assert.equal(ui.states[0].session.question._id, 'one');
  assert.equal(ui.states[5], 'A');
  assert.equal(ui.states[1], 'Service busy');
  assert.equal(ui.states[4], false);
});

test('server expiry overrides a preloaded question without awarding an optimistic score', async () => {
  const ui = setup();
  const saved = submit(ui.render()).props.onClick();
  assert.equal(ui.states[0].session.currentScore, 0);
  ui.requests[0].resolve({ ...ui.data, session: { ...ui.data.session, status: 'completed', question: null, upcomingQuestions: [] } });
  await saved;
  assert.equal(ui.states[0].session.status, 'completed');
  assert.equal(ui.states[0].session.question, null);
  assert.equal(ui.states[5], '');
});

test('Sudden Death and Scholar’s Wager wait for scoring before advancing', async () => {
  for (const gameType of ['sudden-death', 'scholars-wager']) {
    const ui = setup();
    ui.data.session.gameType = gameType;
    ui.data.session.currentScore = 100;
    const saved = submit(ui.render()).props.onClick();
    assert.equal(ui.states[0].session.question._id, 'one');
    ui.requests[0].resolve({ ...ui.data, session: { ...ui.data.session, status: 'lost', question: null } });
    await saved;
    assert.equal(ui.states[0].session.status, 'lost');
  }
});

test('the ready acknowledgement follows initial loading and runs only for an unstarted clock', async () => {
  const ui = setup();
  ui.render();
  ui.effects[0]();
  assert.equal(ui.requests[0].path, 'sessions/round?prepare=true');
  ui.requests[0].resolve({ ...ui.data, session: { ...ui.data.session, expiresAt: null } });
  await flush();
  assert.equal(ui.requests[1].path, 'sessions/round/ready');
  ui.requests[1].resolve(ui.data);
  await flush();
  assert.equal(ui.states[2], false);
  assert.equal(ui.states[0].session.expiresAt, ui.data.session.expiresAt);
});

test('Time Attack initially displays a full minute', () => {
  const ui = setup();
  ui.states[7] = null;
  const timer = nodes(ui.render(), node => node.props.role === 'timer')[0];
  assert.equal(timer.props.children, '1:00');
});

test('wagers are capped at 15 points and cannot exceed the remaining balance', () => {
  const ui = setup();
  ui.data.session.gameType = 'scholars-wager';
  ui.data.session.currentScore = 100;
  ui.data.session.goalScore = 500;
  const input = () => nodes(ui.render(), node => node.type === 'input' && node.props.type === 'number')[0];
  assert.equal(input().props.max, 15);
  input().props.onChange({ target: { value: '16' } });
  assert.equal(submit(ui.render()).props.disabled, true);
  input().props.onChange({ target: { value: '15' } });
  assert.equal(submit(ui.render()).props.disabled, false);
  ui.data.session.currentScore = 7;
  assert.equal(input().props.max, 7);
  input().props.onChange({ target: { value: '8' } });
  assert.equal(submit(ui.render()).props.disabled, true);
  input().props.onChange({ target: { value: '7' } });
  assert.equal(submit(ui.render()).props.disabled, false);
});

test('resuming a wager round clamps an older wager selection to the new maximum', async () => {
  const ui = setup();
  ui.data.session.gameType = 'scholars-wager';
  ui.data.session.currentScore = 100;
  ui.states[6] = '50';
  ui.render();
  ui.effects[0]();
  ui.requests[0].resolve(ui.data);
  await flush();
  assert.equal(ui.states[6], '15');
});
