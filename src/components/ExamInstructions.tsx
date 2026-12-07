"use client";

type Props = {
  instructions?: string | null;
  durationSeconds: number;
  looseFocus: boolean;
  displayCalculator: boolean;
  multipleAttempts?: boolean;
  publicMock?: boolean;
  accepted: boolean;
  onAccept: (accepted: boolean) => void;
  disabled?: boolean;
};

export default function ExamInstructions({ instructions, durationSeconds, looseFocus, displayCalculator,
  multipleAttempts, publicMock = false, accepted, onAccept, disabled }: Props) {
  return <section aria-label="Exam instructions and rules" className="my-6 rounded-xl border border-[#c9d8cf] bg-[#f4f7f5] p-5 text-[#17231e]">
    <h2 className="text-lg font-bold">Instructions and rules</h2>
    {instructions?.trim() && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6">{instructions}</p>}
    <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6">
      <li>You have {Math.ceil(durationSeconds / 60)} minutes. The timer starts when you start the exam. Your exam is submitted when time runs out.</li>
      <li>Read each question carefully, select your answer, and check your responses before submitting.</li>
      <li>{looseFocus ? 'You may switch tabs or windows during this exam.' : 'Stay on this page. Switching tabs or windows submits your exam immediately.'}</li>
      <li>{displayCalculator ? 'The built-in calculator is available during this exam.' : 'The built-in calculator is disabled for this exam.'}</li>
      {publicMock && <li>{multipleAttempts ? 'Retakes are allowed. Your first attempt counts for your grade.' : 'Only one attempt per device and email is allowed for this mock.'}</li>}
      <li>Make sure your internet connection is stable before you start.</li>
    </ul>
    <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm font-semibold">
      <input type="checkbox" checked={accepted} disabled={disabled} onChange={(event) => onAccept(event.target.checked)} className="mt-1" />
      I have read and agree to the instructions and rules.
    </label>
  </section>;
}
