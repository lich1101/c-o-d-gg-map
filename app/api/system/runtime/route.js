import { NextResponse } from 'next/server';
import { requireSystemConfigViewApi } from '../../../../lib/route-guards.js';
import { runtimeConfig } from '../../../../lib/runtime-config.js';

export async function GET() {
  const auth = await requireSystemConfigViewApi();
  if (auth.error) return auth.error;
  return NextResponse.json({ config: runtimeConfig() });
}
