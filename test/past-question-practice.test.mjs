import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync(new URL('../src/app/jamb-past-questions/page.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const subjects = ['Use of English', 'Physics', 'Chemistry', 'Biology'].map((title, index) => ({ _id: `subject-${index}`, title }));
const papers = subjects.map((subject) => ({ id: `paper-${subject._id}`, year: 2024, subjectId: subject._id, subjectTitle: subject.title, questionCount: 40, durationSeconds: 7200 }));

function setup({ mode = 'multi-subject', selected = [], availablePapers = papers, attempt = null, seconds = null } = {}) {
  const states = [{ years: [2024], subjects, papers: availablePapers }, [], 2024, selected, mode, attempt, null, {}, 0, 0, false, '', false, mode === 'single-subject' ? 30 : 120, seconds];
  const refs = [{ current: seconds === null ? null : Date.now() + seconds * 1000 }, { current: false }, { current: attempt }, { current: {} }];
  const effects = [];
  const calls = [];
  let next = 0, nextRef = 0;
  const exports = {};
  const workspace = () => null;
  const header = () => null;
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return Response.json({ success: true, attempt: { id: 'new-attempt', year: 2024, papers: [papers[1]], answers: {}, questionsBySet: {}, totalQuestions: 40, durationSeconds: 0, expiresAt: null } });
  };
  new Function('require', 'exports', 'fetch', compiled)((name) => {
    if (name === 'react') return { ...React,
      useState() { const index = next++; return [states[index], (value) => { states[index] = typeof value === 'function' ? value(states[index]) : value; }]; },
      useRef(value) { const index = nextRef++; return refs[index] ||= { current: value }; },
      useEffect(callback) { effects.push(callback); }, useCallback: (callback) => callback,
    };
    if (name.includes('ExamWorkspace')) return { default: workspace };
    if (name.includes('SimulatorHeader')) return { default: header };
    if (name.includes('ResultSummary')) return { default: () => null, resultScore: () => '', resultPercentage: () => 0 };
    if (name.includes('CompletionReview')) return { Corrections: () => null, ScoreMeme: () => null };
    if (name.includes('CalculatorWidget')) return { default: () => null };
    if (name.includes('registration-subjects')) return { isEnglishSubject: (title) => /^(use of english|english)$/i.test(title) };
    return require(name);
  }, exports, fetcher);
  function render() { next = 0; nextRef = 0; return exports.default(); }
  return { render, states, calls, workspace, header, effects };
}
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((node) => nodes(node, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
const button = (tree, text) => nodes(tree, (node) => node.type === 'button' && node.props.children === text)[0];

test('students can switch to one published non-English subject and configure and start timed practice', async () => {
  const screen = setup({ selected: ['subject-0', 'subject-1', 'subject-2', 'subject-3'], availablePapers: [papers[1]] });
  const mode = nodes(screen.render(), (node) => node.type === 'input' && node.props.value === 'single-subject')[0];
  mode.props.onChange();
  assert.deepEqual(screen.states[3], []);
  let tree = screen.render();
  const subjectRadios = nodes(tree, (node) => node.type === 'input' && node.props.name === 'practice-subject');
  assert.equal(subjectRadios[0].props.disabled, true);
  assert.equal(subjectRadios[1].props.disabled, false);
  subjectRadios[1].props.onChange();
  tree = screen.render();
  const start = button(tree, 'Start single-subject practice');
  assert.equal(start.props.disabled, false);
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Timer \(minutes\)/);
  assert.match(html, /Choose 1–30 minutes/);
  assert.doesNotMatch(html, /compulsory|A four-subject attempt is unavailable|Start timed practice/);
  await start.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(screen.calls[0].url, '/api/past-questions/attempts');
  assert.deepEqual(JSON.parse(screen.calls[0].options.body), { year: 2024, mode: 'single-subject', subjectIds: ['subject-1'], durationSeconds: 1800 });
  assert.equal(screen.states[5].id, 'new-attempt');
});

test('four-subject practice still requires English and clears the selection when switching modes', () => {
  const screen = setup({ mode: 'single-subject', selected: ['subject-1'] });
  nodes(screen.render(), (node) => node.type === 'input' && node.props.value === 'multi-subject')[0].props.onChange();
  assert.deepEqual(screen.states[3], []);
  assert.equal(button(screen.render(), 'Start four-subject practice').props.disabled, true);
  screen.states[3] = subjects.map((subject) => subject._id);
  assert.equal(button(screen.render(), 'Start four-subject practice').props.disabled, false);
});

test('an active workspace displays its countdown and stops accepting answers at expiry', async () => {
  const attempt = { id: 'saved-attempt', year: 2024, papers: [papers[1]],
    questionsBySet: { 'subject-1': [{ _id: 'question', options: ['A', 'B'], question: 'Example' }] }, totalQuestions: 1, answers: {} };
  const screen = setup({ mode: 'single-subject', attempt, seconds: 0 });
  const tree = screen.render();
  assert.equal(nodes(tree, (node) => node.type === screen.header)[0].props.timer, '0:00');
  nodes(tree, (node) => node.type === screen.workspace)[0].props.onAnswer('A');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(screen.calls.length, 0);
  assert.match(renderToStaticMarkup(tree), /Time is up/);
});

test('both past-question practice modes expose the calculator toggle during an attempt', () => {
  for (const mode of ['single-subject', 'multi-subject']) {
    const attempt = { id: 'saved-attempt', year: 2024, papers: mode === 'single-subject' ? [papers[1]] : papers,
      questionsBySet: {}, totalQuestions: 1, answers: {} };
    const screen = setup({ mode, attempt });
    const header = nodes(screen.render(), node => node.type === screen.header)[0];
    assert.equal(header.props.showCalculator, false);
    header.props.onCalculatorToggle();
    assert.equal(nodes(screen.render(), node => node.type === screen.header)[0].props.showCalculator, true);
  }
});

test('invalid durations disable start and a custom duration is sent to the API', async () => {
  const screen = setup({ mode: 'single-subject', selected: ['subject-1'] });
  const input = nodes(screen.render(), (node) => node.props?.id === 'practice-duration')[0];
  assert.equal(input.props.max, 30);
  for (const value of ['0', '31', '1.5', '']) {
    input.props.onChange({ target: { value } });
    assert.equal(button(screen.render(), 'Start single-subject practice').props.disabled, true);
  }
  input.props.onChange({ target: { value: '15' } });
  await button(screen.render(), 'Start single-subject practice').props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.parse(screen.calls[0].options.body).durationSeconds, 900);
});

test('expiry submits once without asking for confirmation', async () => {
  const attempt = { id: 'saved-attempt', year: 2024, papers: [papers[1]], questionsBySet: {}, totalQuestions: 1, answers: {} };
  const screen = setup({ attempt, seconds: 0 });
  screen.render();
  const previous = global.window;
  global.window = { setInterval: () => 1, clearInterval() {}, confirm() { throw new Error('Auto-submit must not ask for confirmation'); } };
  try {
    const stop = screen.effects[1]();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(screen.calls.length, 1);
    assert.equal(screen.calls[0].url, '/api/past-questions/attempts/saved-attempt/submit');
    stop();
  } finally { global.window = previous; }
});
