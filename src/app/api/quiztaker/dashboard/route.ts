import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';

const baseUrl = process.env.BACKEND_URL || "http://localhost:5004/api";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("auth-token")?.value;

    if (!token) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const response = await fetch(`${baseUrl}/quiztaker/dashboard`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      credentials: "include",
      cache: "no-store",
     
    });

    const data = await response.json();
    if (!response.ok) return NextResponse.json({ success: false,
      message: typeof data.message === 'string' ? data.message : 'Unable to load your dashboard. Please try again.',
    }, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(data);
  } catch (error) {
    console.error('Dashboard API error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch dashboard data' },
      { status: 500 }
    );
  }
}
