import { NextResponse } from 'next/server';

export function GET() {
  return NextResponse.json({ commit: process.env.RELEASE_SHA || 'unknown' }, { headers: { 'Cache-Control': 'no-store' } });
}
