import { NextResponse } from 'next/server';
import { buildOpenApiSpec } from '@/lib/openapi';

export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  return NextResponse.json(buildOpenApiSpec(origin), {
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
