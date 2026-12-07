"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Award, RotateCcw } from "lucide-react";
import ExamWorkspace from "@/components/cbt/ExamWorkspace";
import SimulatorHeader from "@/components/cbt/SimulatorHeader";
import CalculatorWidget from "@/components/cbt/CalculatorWidget";
import ResultSummary, { resultScore, resultPercentage, type SubjectScore } from "@/components/cbt/ResultSummary";
import {
  Corrections,
  ScoreMeme,
  type ReviewedAnswer,
} from "@/components/cbt/CompletionReview";
import type { CbtQuestion, CbtQuestionSet } from "@/components/cbt/types";
import { isEnglishSubject } from "@/lib/registration-subjects";

type Paper = {
  id: string;
  year: number;
  subjectId: string;
  subjectTitle: string;
  questionCount: number;
  durationSeconds: number;
  version?: number;
};
type Subject = { _id: string; title: string };
type Availability = {
  accountType: string;
  years: number[];
  subjects: Subject[];
  papers: Paper[];
};
type Attempt = {
  id: string;
  year: number;
  papers: Paper[];
  startedAt: string;
  expiresAt: string | null;
  durationSeconds: number;
  totalQuestions: number;
  remainingSeconds?: number | null;
  answers: Record<string, string>;
  questionsBySet: Record<string, CbtQuestion[]>;
};
type Result = {
  id: string;
  year: number;
  papers: Paper[];
  score: number;
  totalPoints: number;
  percentage: number;
  timeTaken: number;
  subjectScores?: SubjectScore[];
  scoreOutOf400?: number;
  review: ReviewedAnswer[];
};
type PracticeMode = 'single-subject' | 'multi-subject';
type Active = { id: string; year: number; mode?: PracticeMode; paperSnapshot?: Paper[] };

async function request<T>(
  path: string,
  method = "GET",
  body?: object,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`/api/past-questions/${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: controller.signal,
    });
    const data: { success?: boolean; message?: string } & T = await response.json();
    if (!response.ok || !data.success)
      throw new Error(data.message || "Practice service is unavailable");
    return data;
  } finally { clearTimeout(timeout); }
}

export default function JambPastQuestionsPractice() {
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [active, setActive] = useState<Active[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<PracticeMode>('multi-subject');
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [setIndex, setSetIndex] = useState(0);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [calculator, setCalculator] = useState(false);
  const [durationMinutes, setDurationMinutes] = useState(120);
  const [seconds, setSeconds] = useState<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const autoSubmitted = useRef(false);
  const attemptRef = useRef<Attempt | null>(null);
  const answersRef = useRef<Record<string, string>>({});
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const submitting = useRef(false);

  useEffect(() => {
    let current = true;
    Promise.all([
      request<Availability>("availability"),
      request<{ attempts: Active[] }>("attempts/active"),
    ])
      .then(([available, ongoing]) => {
        if (current) {
          setAvailability(available);
          setActive(ongoing.attempts);
          setYear(available.years[0] ?? null);
        }
      })
      .catch((cause: unknown) => {
        if (current)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load past papers",
          );
      });
    return () => {
      current = false;
    };
  }, []);

  const activateAttempt = (next: Attempt) => {
    const remaining = next.remainingSeconds ?? (next.expiresAt ? Math.max(0, Math.ceil((Date.parse(next.expiresAt) - Date.now()) / 1000)) : null);
    deadlineRef.current = remaining === null ? null : Date.now() + remaining * 1000;
    autoSubmitted.current = false;
    setSeconds(remaining);
    attemptRef.current = next;
    answersRef.current = next.answers || {};
    setAttempt(next);
    setAnswers(next.answers || {});
    setYear(next.year);
    setSelected(next.papers.map((paper) => paper.subjectId));
    setMode(next.papers.length === 1 ? 'single-subject' : 'multi-subject');
    setSetIndex(0);
    setQuestionIndex(0);
    setResult(null);
    setError("");
  };
  const resume = async (id: string) => {
    try {
      setBusy(true);
      setError("");
      const data = await request<{ attempt?: Attempt; result?: Result }>(
        `attempts/${id}`,
      );
      if (data.result) {
        setResult(data.result);
        setAttempt(null);
        setActive((items) => items.filter((item) => item.id !== id));
      } else if (data.attempt) activateAttempt(data.attempt);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not resume practice",
      );
    } finally {
      setBusy(false);
    }
  };
  const start = async () => {
    if (!year || selected.length !== (mode === 'single-subject' ? 1 : 4) || busy) return;
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > (mode === 'single-subject' ? 30 : 120)) {
      setError(`Choose a whole number of minutes from 1 to ${mode === 'single-subject' ? 30 : 120}.`);
      return;
    }
    try {
      setBusy(true);
      setError("");
      const data = await request<{ attempt: Attempt }>("attempts", "POST", {
        year,
        mode,
        subjectIds: selected,
        durationSeconds: durationMinutes * 60,
      });
      activateAttempt(data.attempt);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not start practice",
      );
    } finally {
      setBusy(false);
    }
  };
  const submit = useCallback(async (automatic = false) => {
    const current = attemptRef.current;
    if (!current || submitting.current) return;
    if (
      !automatic && !window.confirm(
        `Submit ${Object.values(answersRef.current).filter(Boolean).length}/${current.totalQuestions} answered questions?`,
      )
    )
      return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await saveQueue.current.catch(() => undefined);
      const data = await request<{ result: Result }>(
        `attempts/${current.id}/submit`,
        "POST",
        { answers: answersRef.current },
      );
      setResult(data.result);
      setAttempt(null);
      attemptRef.current = null;
      setActive((items) => items.filter((item) => item.id !== current.id));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not submit practice",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!attempt || deadlineRef.current === null) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil(((deadlineRef.current ?? Date.now()) - Date.now()) / 1000));
      setSeconds(remaining);
      if (remaining === 0 && !autoSubmitted.current) {
        autoSubmitted.current = true;
        void submit(true);
      }
    };
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [attempt, submit]);

  const onAnswer = (questionId: string, answer: string) => {
    const current = attemptRef.current;
    if (!current || submitting.current || (deadlineRef.current !== null && Date.now() >= deadlineRef.current)) return;
    const updated = { ...answersRef.current, [questionId]: answer };
    answersRef.current = updated;
    setAnswers(updated);
    saveQueue.current = saveQueue.current
      .catch(() => undefined)
      .then(async () => {
        const data = await request<{ result?: Result }>(`attempts/${current.id}/answers`, "PATCH", {
          answers: { [questionId]: answer },
        });
        if (data.result && attemptRef.current?.id === current.id) {
          setResult(data.result);
          setAttempt(null);
          attemptRef.current = null;
          setActive((items) => items.filter((item) => item.id !== current.id));
        }
      });
    void saveQueue.current.catch((cause: unknown) =>
      setError(
        cause instanceof Error
          ? `Answer not saved: ${cause.message}`
          : "Answer not saved",
      ),
    );
  };
  const papers =
    year === null
      ? []
      : availability?.papers.filter((paper) => paper.year === year) || [];
  const selectedPapers = attempt?.papers || [];
  const setIds = selectedPapers.map((paper) => paper.subjectId);
  const questionSets: CbtQuestionSet[] = selectedPapers.map((paper) => ({
    _id: paper.subjectId,
    title: paper.subjectTitle,
    questionCount: paper.questionCount,
    totalPoints: paper.questionCount,
  }));
  const bySet = attempt?.questionsBySet || {};
  const currentQuestions = bySet[setIds[setIndex]] || [];
  const currentQuestion = currentQuestions[questionIndex] || null;
  const globalIndex =
    setIds
      .slice(0, setIndex)
      .reduce((sum, id) => sum + (bySet[id]?.length || 0), 0) + questionIndex;

  if (result)
    return (
      <div className="portal-page">
        <SimulatorHeader mode="result" />
        <main className="mx-auto max-w-3xl px-4 py-8">
          <section className="rounded-xl border border-[#dce5df] bg-white p-8 text-center">
            <Award className="mx-auto text-[#15513e]" size={38} />
            <p className="mt-3 text-sm font-bold text-[#15513e]">
              JAMB {result.year} past questions
            </p>
            <h1 className="mt-2 text-3xl font-black">
              {resultScore(result)}
            </h1>
            <ResultSummary result={result} />
            <button
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#0d3b2e] px-5 py-3 font-bold text-white"
              onClick={() => {
                setResult(null);
                setAttempt(null);
              }}
            >
              <RotateCcw size={17} /> Practise again
            </button>
          </section>
          <ScoreMeme percentage={resultPercentage(result)} />
          <Corrections answers={result.review} />
        </main>
      </div>
    );

  if (attempt)
    return (
      <div className="portal-page">
        <SimulatorHeader
          mode="exam"
          showCalculator={calculator}
          onCalculatorToggle={() => setCalculator((value) => !value)}
          timer={seconds === null ? undefined : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
          onSubmit={() => void submit(seconds === 0)}
        />
        <div className="border-b border-[#dce5df] bg-[#edf3ef] px-4 py-2 text-center text-xs font-bold text-[#15513e]">
          {seconds === null ? 'Untimed practice' : `Time remaining: ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`} · {attempt.papers.length === 1 ? attempt.papers[0].subjectTitle : 'Four-subject mock'}
          {seconds === 0 && ' · Time is up. Submit to view your result.'}
        </div>
        {error && (
          <p
            role="alert"
            className="mx-auto mt-4 max-w-7xl rounded-lg bg-[#fff0ec] p-3 text-sm text-[#a8451f]"
          >
            {error}
          </p>
        )}
        <ExamWorkspace
          questionSets={questionSets}
          selectedIds={setIds}
          questionsBySet={bySet}
          currentSetIndex={setIndex}
          currentQuestionIndex={questionIndex}
          answers={answers}
          currentQuestion={currentQuestion}
          currentGlobalIndex={globalIndex}
          totalQuestions={attempt.totalQuestions}
          onSubjectChange={(index) => {
            setSetIndex(index);
            setQuestionIndex(0);
          }}
          onQuestionChange={setQuestionIndex}
          onAnswer={(answer) =>
            currentQuestion && onAnswer(currentQuestion._id, answer)
          }
          onPrevious={() => {
            if (questionIndex > 0) setQuestionIndex(questionIndex - 1);
            else if (setIndex > 0) {
              setSetIndex(setIndex - 1);
              setQuestionIndex((bySet[setIds[setIndex - 1]] || []).length - 1);
            }
          }}
          onNext={() => {
            if (questionIndex < currentQuestions.length - 1)
              setQuestionIndex(questionIndex + 1);
            else if (setIndex < setIds.length - 1) {
              setSetIndex(setIndex + 1);
              setQuestionIndex(0);
            }
          }}
        />
        {busy && (
          <div
            role="status"
            className="fixed inset-0 z-40 grid place-items-center bg-[#0d3b2e]/25"
          >
            <span className="rounded-lg bg-white px-5 py-4 font-bold">
              Submitting practice…
            </span>
          </div>
        )}
        {calculator && (
          <CalculatorWidget onClose={() => setCalculator(false)} />
        )}
      </div>
    );

  return (
    <div className="portal-page">
      <main className="mx-auto max-w-5xl px-4 py-8">
        <header className="rounded-xl bg-[#0d3b2e] p-6 text-white">
          <p className="text-xs font-bold uppercase tracking-widest text-[#efb948]">
            Year-specific practice
          </p>
          <h1 className="mt-2 text-3xl font-black">JAMB Past Questions</h1>
          <p className="mt-2 text-sm text-white/80">
            Practise one subject or a four-subject mock from a single year.
            Choose your timer before starting: up to 30 minutes for one subject or 120 minutes for four subjects.
          </p>
        </header>
        {error && (
          <p
            role="alert"
            className="mt-5 rounded-lg bg-[#fff0ec] p-4 text-sm text-[#a8451f]"
          >
            {error}
          </p>
        )}
        {!!active.length && (
          <section className="mt-6 rounded-xl border border-[#dce5df] bg-white p-5">
            <h2 className="font-bold">Resume practice</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {active.map((item) => (
                <button
                  key={item.id}
                  disabled={busy}
                  onClick={() => void resume(item.id)}
                  className="rounded-lg border border-[#b6cfc0] px-4 py-2 text-sm font-bold text-[#15513e] disabled:opacity-50"
                >
                  {item.year} · {item.paperSnapshot?.length === 1 ? item.paperSnapshot[0].subjectTitle : 'Four-subject mock'} · resume or view result
                </button>
              ))}
            </div>
          </section>
        )}
        <section className="mt-6 rounded-xl border border-[#dce5df] bg-white p-6">
          <fieldset className="mb-6">
            <legend className="text-sm font-bold">Practice mode</legend>
            <div className="mt-3 flex flex-wrap gap-4">
              {(['multi-subject', 'single-subject'] as const).map((choice) => <label key={choice} className="flex cursor-pointer items-center gap-2 text-sm">
                <input type="radio" name="practice-mode" value={choice} checked={mode === choice} onChange={() => { setMode(choice); setSelected([]); setDurationMinutes(choice === 'single-subject' ? 30 : 120); }} />
                {choice === 'single-subject' ? 'Single subject' : 'Four-subject mock'}
              </label>)}
            </div>
          </fieldset>
          <div className="mb-6">
            <label className="block text-sm font-bold" htmlFor="practice-duration">Timer (minutes)</label>
            <input id="practice-duration" type="number" min={1} max={mode === 'single-subject' ? 30 : 120} step={1}
              value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))}
              aria-describedby="practice-timing-rules" className="mt-2 w-32 rounded-lg border border-[#b6cfc0] p-3" />
            <p id="practice-timing-rules" className="mt-2 text-sm text-[#64726a]">Choose 1–{mode === 'single-subject' ? 30 : 120} minutes. The timer starts when you begin and keeps running if you leave. Saved answers are submitted when time runs out.</p>
          </div>
          <label className="block text-sm font-bold" htmlFor="practice-year">
            Exam year
          </label>
          <select
            id="practice-year"
            className="mt-2 w-full rounded-lg border border-[#b6cfc0] p-3 sm:w-64"
            value={year ?? ""}
            onChange={(event) => {
              setYear(Number(event.target.value));
              setSelected([]);
            }}
          >
            <option value="" disabled>
              Select a year
            </option>
            {availability?.years.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          {!availability?.years.length && (
            <p className="mt-3 text-sm text-[#64726a]">
              No JAMB past papers have been published yet.
            </p>
          )}
          {year !== null && (
            <>
              <h2 className="mt-6 font-bold">Subjects ({selected.length}/{mode === 'single-subject' ? 1 : 4})</h2>
              <p className="mt-1 text-sm text-[#64726a]">
                {mode === 'single-subject' ? 'Choose any one subject.' : 'Use of English is compulsory.'} Unavailable subjects need a published, usable paper for {year}.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {availability?.subjects.map((subject) => {
                  const paper = papers.find(
                    (item) => item.subjectId === subject._id,
                  );
                  const checked = selected.includes(subject._id);
                  return (
                    <label
                      key={subject._id}
                      className={`flex items-start gap-3 rounded-lg border p-4 ${paper ? "cursor-pointer border-[#dce5df]" : "border-slate-200 bg-slate-50 text-slate-500"}`}
                    >
                      <input
                        type={mode === 'single-subject' ? 'radio' : 'checkbox'}
                        name={mode === 'single-subject' ? 'practice-subject' : undefined}
                        className="mt-1"
                        disabled={!paper || (mode === 'multi-subject' && !checked && selected.length >= 4)}
                        checked={checked}
                        onChange={() =>
                          setSelected((items) =>
                            mode === 'single-subject' ? [subject._id] : checked
                              ? items.filter((id) => id !== subject._id)
                              : [...items, subject._id],
                          )
                        }
                      />
                      <span>
                        <strong className="block text-sm">
                          {subject.title}
                          {mode === 'multi-subject' && isEnglishSubject(subject.title)
                            ? " · compulsory"
                            : ""}
                        </strong>
                        <small>
                          {paper
                            ? `${paper.questionCount} questions available`
                            : `No published ${year} paper`}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </div>
              {mode === 'multi-subject' && (papers.length < 4 ||
              !papers.some((paper) => isEnglishSubject(paper.subjectTitle))) ? (
                <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  A four-subject attempt is unavailable for {year} until Use of
                  English and at least three other subjects are published.
                </p>
              ) : null}
              <button
                disabled={
                  busy ||
                  !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > (mode === 'single-subject' ? 30 : 120) ||
                  selected.length !== (mode === 'single-subject' ? 1 : 4) ||
                  (mode === 'multi-subject' && selected.filter((id) =>
                    isEnglishSubject(
                      availability?.subjects.find(
                        (subject) => subject._id === id,
                      )?.title || "",
                    ),
                  ).length !== 1)
                }
                onClick={() => void start()}
                className="mt-6 rounded-lg bg-[#0d3b2e] px-6 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? "Starting…" : mode === 'single-subject' ? "Start single-subject practice" : "Start four-subject practice"}
              </button>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
