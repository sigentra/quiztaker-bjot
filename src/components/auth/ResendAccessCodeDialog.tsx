"use client";

import { CheckCircle2, Loader2, Mail, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export default function ResendAccessCodeDialog({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const confirmationButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const emailId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    emailRef.current?.focus();
    return () => {
      pending.current?.abort();
      dialog?.close();
    };
  }, []);

  useEffect(() => {
    if (confirmation) confirmationButton.current?.focus();
    else emailRef.current?.focus();
  }, [confirmation]);

  function dismiss() {
    dialogRef.current?.close();
    onClose();
  }

  async function resend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const normalized = email.trim().toLowerCase();
    if (normalized.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setError("Enter your registration email address.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setSending(true);
    setError("");
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch("/api/auth/resend-access-code", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized }), signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || data.success !== true || typeof data.message !== "string") {
        throw new Error(data.message || "Unable to send your access code. Please try again.");
      }
      setConfirmation(data.message);
    } catch (cause) {
      if (controller.signal.aborted) {
        setError("The request took too long. Please try again.");
      } else {
        setError(cause instanceof Error ? cause.message : "Unable to send your access code. Please try again.");
      }
    } finally {
      clearTimeout(timeout);
      pending.current = null;
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      className="fixed m-auto max-h-[calc(100vh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-2xl border border-[#dce5df] bg-white p-6 text-[#17231e] shadow-2xl backdrop:bg-[#101a15]/60 backdrop:backdrop-blur-sm sm:p-8"
    >
      <button type="button" onClick={dismiss} aria-label="Close resend access code dialog" className="absolute right-4 top-4 rounded-full p-2 text-[#637169] hover:bg-[#edf3ef] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#15513e]">
        <X size={20} />
      </button>
      <span className="grid size-12 place-items-center rounded-xl bg-[#e5f0eb] text-[#15513e]">
        {confirmation ? <CheckCircle2 size={24} aria-hidden="true" /> : <Mail size={24} aria-hidden="true" />}
      </span>
      <h2 id={titleId} className="mt-5 text-2xl font-black tracking-tight">{confirmation ? "Check your email" : "Resend access code"}</h2>
      <p id={descriptionId} className="mt-3 text-sm leading-6 text-[#64726a]">
        {confirmation || "Enter the email address you used to register. We’ll email your student access code so you can sign in."}
      </p>
      {confirmation ? (
        <div className="mt-6">
          <p role="status" className="sr-only">Your access code request has been received.</p>
          <button ref={confirmationButton} type="button" onClick={dismiss} className="w-full rounded-lg bg-[#074634] px-4 py-3 text-sm font-bold text-white hover:bg-[#0b5a44]">Back to login</button>
          <button type="button" onClick={() => { setConfirmation(""); setEmail(""); }} className="mt-3 w-full rounded-lg px-4 py-2 text-sm font-bold text-[#15513e] hover:bg-[#edf3ef]">Use a different email</button>
        </div>
      ) : (
        <form onSubmit={(event) => void resend(event)} className="mt-5">
          <label htmlFor={emailId} className="mb-2 block text-sm font-bold">Registration email</label>
          <input ref={emailRef} id={emailId} type="email" name="email" autoComplete="email" inputMode="email" required maxLength={255}
            value={email} disabled={sending} onChange={(event) => { setEmail(event.target.value); setError(""); }}
            placeholder="you@example.com" aria-invalid={Boolean(error)}
            className="w-full rounded-lg border border-[#c9d8cf] bg-[#f4f7f5] px-3 py-3 text-base outline-none focus:border-[#15513e] focus:ring-2 focus:ring-[#d9eee4] disabled:opacity-60" />
          {error && <p role="alert" className="mt-3 rounded-lg bg-[#fff1ee] p-3 text-sm text-[#b33c2b]">{error}</p>}
          <button type="submit" disabled={sending} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#074634] px-4 py-3 text-sm font-bold text-white hover:bg-[#0b5a44] disabled:opacity-60">
            {sending ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" />Sending…</> : "Send access code"}
          </button>
        </form>
      )}
    </dialog>
  );
}
