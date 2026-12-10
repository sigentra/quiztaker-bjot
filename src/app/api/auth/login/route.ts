import { NextResponse } from "next/server";

const headers = { "Cache-Control": "no-store" };
const unavailable = "Sign-in is temporarily unavailable. Please try again shortly.";
const failure = (status: number, message: string) =>
  NextResponse.json({ success: false, message }, { status, headers });

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return failure(403, "Please sign in from the BJOT student portal.");
  }
  let accessCode: string;
  try {
    const body: unknown = await request.json();
    accessCode = body && typeof body === "object" && "accessCode" in body && typeof body.accessCode === "string"
      ? body.accessCode.trim().toUpperCase() : "";
    if (!/^[A-Z0-9]{9}$/.test(accessCode)) throw new Error("Invalid access code");
  } catch {
    return failure(400, "Enter your 9-character student access code.");
  }
  const backend = process.env.BACKEND_URL;
  if (!backend) return failure(503, unavailable);
  try {
    const response = await fetch(`${backend.replace(/\/$/, "")}/auth/quiztaker/login`, {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessCode }), signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) {
        return failure(response.status, "We could not verify that access code. Please try again.");
      }
      if (response.status === 403) return failure(403, "This account is inactive. Please contact BJOT support.");
      if (response.status === 429) return failure(429, "Too many sign-in attempts. Please wait a moment and try again.");
      return failure(503, unavailable);
    }
    const data = await response.json();
    if (data?.success !== true || typeof data.token !== "string" || !data.token ||
        typeof data.quizTaker?.id !== "string" || !data.quizTaker.id || typeof data.quizTaker.email !== "string") {
      return failure(502, unavailable);
    }
    // The browser only contacts the student portal. Keep its session token out
    // of browser JavaScript and set the cookie in the login response itself.
    const result = NextResponse.json({ success: true,
      quizTaker: { id: data.quizTaker.id, email: data.quizTaker.email },
    }, { headers });
    result.cookies.set("auth-token", data.token, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
      maxAge: 60 * 60 * 24 * 7, path: "/",
    });
    return result;
  } catch (error) {
    const timedOut = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
    return failure(timedOut ? 504 : 502, timedOut
      ? "Sign-in is taking longer than expected. Please try again." : unavailable);
  }
}
