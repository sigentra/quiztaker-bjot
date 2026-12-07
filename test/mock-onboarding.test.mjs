import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const flush = () => new Promise((resolve) => setImmediate(resolve));
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => nodes(child, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
function load(file, fetcher = async () => Response.json({}), props = {}) {
  const states = [], refs = [], effects = [];
  let stateIndex = 0, refIndex = 0;
  const instructions = () => null;
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const react = { ...React,
    useState(initial) { const i = stateIndex++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (value) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
    useRef(initial) { return refs[refIndex++] ||= { current: initial }; },
    useEffect(callback) { effects.push(callback); }, useCallback: (callback) => callback,
  };
  new Function('require', 'exports', 'fetch', code)((name) => {
    if (name === 'react') return react;
    if (name === 'next/navigation') return { useParams: () => ({ quizId: 'quiz' }), useRouter: () => ({ push() {} }) };
    if (name === 'next/image') return () => null;
    if (name.endsWith('/ExamInstructions')) return { __esModule: true, default: instructions };
    if (name.includes('registration-subjects')) return { isEnglishSubject: (title) => title === 'English', validRegistrationCombination: (ids) => ids.length === 4 };
    if (name.startsWith('@/') || name === './ExamErrorDialog') return new Proxy({ default: () => null }, { get(target, prop) { return target[prop] || (() => null); } });
    return require(name);
  }, exports, fetcher);
  return { instructions, effects, render() { stateIndex = 0; refIndex = 0; effects.length = 0; return exports.default(props); } };
}
const exam = { id: 'quiz', title: 'Mock', instructions: 'Read the passage first.\nAnswer every question.', durationHours: 0,
  durationMinutes: 30, durationSeconds: 0, studentSelectsSubjects: false, looseFocus: false, displayCalculator: true,
  questionSets: [{ id: 'english', title: 'English', order: 1, questionCount: 1, totalPoints: 1 }], totalPoints: 1 };

test('assigned single-subject exams and saved subject orders require instruction acceptance before starting', async () => {
  for (const selectedQuestionSetOrder of [null, [1]]) {
    const calls = [];
    const screen = load('../src/app/assigned-quiz/[quizId]/page.tsx', async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/quiz/quiz')) return Response.json({ success: true, quiz: exam, assignmentStatus: 'not-started', selectedQuestionSetOrder });
      if (url.includes('/question-set/')) return Response.json({ success: true, questionSet: { questions: [] } });
      return Response.json({ success: true, remainingSeconds: 1800 });
    });
    screen.render(); screen.effects[1](); await flush();
    let tree = screen.render();
    const review = nodes(tree, (node) => node.type === screen.instructions)[0];
    assert.equal(review.props.instructions, exam.instructions);
    assert.equal(review.props.durationSeconds, 1800);
    const start = () => nodes(tree, (node) => node.type === 'button' && node.props.children === 'Start Quiz')[0];
    assert.equal(start().props.disabled, true);
    assert.equal(calls.length, 1, 'loading the quiz must not start its timer');
    review.props.onAccept(true); tree = screen.render();
    assert.equal(start().props.disabled, false);
    await start().props.onClick();
    assert(calls.some((call) => call.url.endsWith('/start')));
  }
});

test('assigned fixed-subject retakes review instructions and keep their existing order', async () => {
  const calls = [];
  const screen = load('../src/app/assigned-quiz/[quizId]/page.tsx', async (url) => {
    calls.push(url);
    if (url.endsWith('/quiz/quiz')) return Response.json({ success: true, quiz: exam, assignmentStatus: 'completed', selectedQuestionSetOrder: [1] });
    if (url.includes('/question-set/')) return Response.json({ success: true, questionSet: { questions: [] } });
    return Response.json({ success: true, remainingSeconds: 1800 });
  });
  screen.render(); screen.effects[1](); await flush();
  let tree = screen.render();
  nodes(tree, (node) => node.type === screen.instructions)[0].props.onAccept(true);
  tree = screen.render();
  await nodes(tree, (node) => node.type === 'button' && node.props.children === 'Start Quiz')[0].props.onClick();
  assert(calls.some((url) => url.endsWith('/start')));
  assert(!calls.some((url) => url.endsWith('/set-question-order')));
});

test('running assigned exams resume without a new acceptance step', async () => {
  const calls = [];
  const screen = load('../src/app/assigned-quiz/[quizId]/page.tsx', async (url) => {
    calls.push(url);
    if (url.endsWith('/quiz/quiz')) return Response.json({ success: true, quiz: exam, assignmentStatus: 'in-progress', selectedQuestionSetOrder: [1] });
    if (url.includes('/question-set/')) return Response.json({ success: true, questionSet: { questions: [] } });
    return Response.json({ success: true, remainingSeconds: 600 });
  });
  screen.render(); screen.effects[1](); await flush();
  assert(calls.some((url) => url.endsWith('/start')));
  assert.equal(nodes(screen.render(), (node) => node.type === screen.instructions).length, 0);
});

test('public mock selection displays instructions and requires fresh acceptance when the mock changes', async () => {
  const ids = ['english', 'physics', 'chemistry', 'biology'];
  const mocks = ['mock-1', 'mock-2'].map((id) => ({ ...exam, id, questionSetIds: ids, durationSeconds: 1800 }));
  const calls = [];
  const screen = load('../src/components/public-exams/PublicExam.tsx', async (url) => {
    calls.push(url);
    return Response.json({ questionSets: ids.map((_id) => ({ _id, title: _id })), mocks });
  }, { mode: 'mock' });
  screen.render(); screen.effects[0](); await flush();
  let tree = screen.render();
  const choices = nodes(tree, (node) => node.type === 'button' && 'aria-pressed' in node.props);
  choices[0].props.onClick(); tree = screen.render();
  const start = () => nodes(tree, (node) => node.type === 'button' && node.props.children === 'Start test')[0];
  assert.equal(start().props.disabled, true);
  const review = nodes(tree, (node) => node.type === screen.instructions)[0];
  assert.equal(review.props.instructions, exam.instructions);
  review.props.onAccept(true); tree = screen.render();
  assert.equal(start().props.disabled, false);
  choices[1].props.onClick(); tree = screen.render();
  assert.equal(start().props.disabled, true);
  assert.equal(calls.length, 1);
});

test('instructions render safely with explicit focus, calculator, timer and retake rules', () => {
  const screen = load('../src/components/ExamInstructions.tsx', undefined, { instructions: '<script>bad()</script>\nRead carefully.',
    durationSeconds: 7200, looseFocus: false, displayCalculator: false, publicMock: true, multipleAttempts: false,
    accepted: false, onAccept() {} });
  const html = renderToStaticMarkup(screen.render());
  assert.match(html, /120 minutes/);
  assert.match(html, /Switching tabs or windows submits your exam immediately/);
  assert.match(html, /calculator is disabled/);
  assert.match(html, /Only one attempt per device and email/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});
