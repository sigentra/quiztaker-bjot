const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  let email: string;
  try {
    const body: unknown = await request.json();
    email = body && typeof body === 'object' && 'email' in body && typeof body.email === 'string'
      ? body.email.trim().toLowerCase() : '';
    if (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ success: false, message: 'Enter your registration email address.' }, { status: 400, headers });
    }
  } catch {
    return Response.json({ success: false, message: 'Enter your registration email address.' }, { status: 400, headers });
  }
  const base = process.env.BACKEND_URL;
  if (!base) return Response.json({ success: false, message: 'Access code reminders are temporarily unavailable. Please try again later.' }, { status: 503, headers });
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/auth/quiztaker/resend-access-code`, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }), signal: AbortSignal.timeout(20000),
    });
    const data = await response.json();
    if (typeof data?.success !== 'boolean' || typeof data?.message !== 'string') throw new Error('Invalid resend response');
    // Only forward the public confirmation, never credentials or account data.
    return Response.json({ success: data.success, message: data.message }, { status: response.status, headers });
  } catch (error) {
    console.error('Access code reminder request failed:', error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ success: false, message: 'Unable to send your access code right now. Please try again shortly.' }, { status: 502, headers });
  }
}
