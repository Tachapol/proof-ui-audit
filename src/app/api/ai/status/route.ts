import { NextResponse } from 'next/server';
import {
  checkModelsHealth,
  clearAiLogs,
  getGatewayConfigSummary,
  readAiLogs,
  summarizeAiLogs,
} from '@/lib/checklist/ai-telemetry';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const shouldCheck = searchParams.get('check') === '1';

  const [logs, config, health] = await Promise.all([
    readAiLogs(),
    Promise.resolve(getGatewayConfigSummary()),
    shouldCheck ? checkModelsHealth() : Promise.resolve(undefined),
  ]);

  const summary = summarizeAiLogs(logs);

  return NextResponse.json({
    logs,
    summary,
    config,
    ...(health ? { health } : {}),
  });
}

export async function POST() {
  const health = await checkModelsHealth();
  return NextResponse.json({
    health,
    checkedAt: new Date().toISOString(),
  });
}

export async function DELETE() {
  await clearAiLogs();
  return NextResponse.json({ ok: true });
}
