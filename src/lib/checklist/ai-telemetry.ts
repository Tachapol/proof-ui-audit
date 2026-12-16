import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type AiTaskType =
  | 'Targeted Patch'
  | 'Full Redesign'
  | 'Visual Review'
  | 'Goal Alignment'
  | 'Context Detect'
  | 'Health Check';

export type AiLogOutcome = 'ok' | 'rate_limited' | 'timeout' | 'error';

export interface AiLogEntry {
  id: string;
  timestamp: string;
  task: AiTaskType;
  provider: 'openai-compatible' | 'gemini';
  model: string;
  primaryModel?: string;
  fallbackUsed: boolean;
  status: number | null;
  outcome: AiLogOutcome;
  latencyMs: number;
  retries?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  note?: string;
}

export interface AiLogSummary {
  totalRequests: number;
  successCount: number;
  successRate: number;
  rateLimitCount: number;
  timeoutOrErrorCount: number;
  fallbackCount: number;
  totalTokens: number;
  totalCostUsd: number;
  avgLatencyMs: number;
}

export interface GatewayConfigSummary {
  hasPrimaryKey: boolean;
  gatewayUrl: string;
  primaryModel: string;
  vlmModel: string;
  fallbackModel: string;
  hasGeminiKey: boolean;
  geminiModel: string;
  retryPolicy: {
    maxRetries: number;
    baseDelayMs: number;
    backoff: string;
  };
}

export interface ModelHealthResult {
  id: string;
  role: 'Primary' | 'Fallback' | 'Gemini Fallback';
  provider: 'openai-compatible' | 'gemini';
  endpoint: string;
  configured: boolean;
  ok: boolean;
  status: number | null;
  statusLabel: string;
  latencyMs: number | null;
  checkedAt: string;
  note?: string;
}

const MAX_LOGS = 200;

function getLogFilePath(): string {
  return path.resolve(process.cwd(), '.proofui-data', 'ai-logs.json');
}

function getPrimaryGatewayCredentials(): { apiKey?: string; baseUrl: string } {
  const apiKey = (process.env.LLM_API_KEY || process.env.CPE_API_KEY)?.trim();
  const explicitBase = (
    process.env.LLM_BASE_URL ||
    process.env.LLM_API_BASE_URL ||
    process.env.CPE_API_BASE_URL
  )?.trim();
  const baseUrl =
    explicitBase ||
    (apiKey?.startsWith('xpl_')
      ? 'https://api.experientiallabs.ai/v1'
      : 'https://gateway.ai.cpe.kmutt.ac.th/v1');

  return {
    apiKey: apiKey || undefined,
    baseUrl: baseUrl.replace(/\/$/, ''),
  };
}

export function getGatewayConfigSummary(): GatewayConfigSummary {
  const { apiKey, baseUrl } = getPrimaryGatewayCredentials();
  const primaryModel = (
    process.env.LLM_MODEL ||
    process.env.CPE_MODEL ||
    'gpt-6-luna'
  ).trim();
  const vlmModel = (
    process.env.VLM_MODEL ||
    process.env.LLM_MODEL ||
    process.env.CPE_MODEL ||
    'gpt-6-luna'
  ).trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiModel = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

  return {
    hasPrimaryKey: Boolean(apiKey),
    gatewayUrl: baseUrl,
    primaryModel,
    vlmModel,
    fallbackModel: 'qwen3.8-27b',
    hasGeminiKey: Boolean(geminiKey),
    geminiModel,
    retryPolicy: {
      maxRetries: 3,
      baseDelayMs: 3000,
      backoff: 'Exponential + Jitter + Retry-After',
    },
  };
}

export function classifyAiErrorOutcome(
  status: number | null,
  errorMessage?: string
): AiLogOutcome {
  if (status === 429) return 'rate_limited';
  const msg = (errorMessage || '').toLowerCase();
  if (msg.includes('429') || msg.includes('rate limit')) return 'rate_limited';
  if (
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('timed out')
  ) {
    return 'timeout';
  }
  return 'error';
}

export async function readAiLogs(): Promise<AiLogEntry[]> {
  try {
    const raw = await readFile(getLogFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as AiLogEntry[];
  } catch {
    return [];
  }
}

let writeQueue: Promise<void> = Promise.resolve();

export async function appendAiLog(
  entry: Omit<AiLogEntry, 'id' | 'timestamp'> & { timestamp?: string }
): Promise<void> {
  const fullEntry: AiLogEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: entry.timestamp ?? new Date().toISOString(),
    ...entry,
  };

  writeQueue = writeQueue
    .then(async () => {
      const filePath = getLogFilePath();
      await mkdir(path.dirname(filePath), { recursive: true });
      const existing = await readAiLogs();
      const next = [fullEntry, ...existing].slice(0, MAX_LOGS);
      await writeFile(filePath, JSON.stringify(next, null, 2), 'utf8');
    })
    .catch(() => {
      // Never let telemetry disk errors break an audit or redesign request.
    });

  await writeQueue;
}

export async function clearAiLogs(): Promise<void> {
  writeQueue = writeQueue
    .then(async () => {
      const filePath = getLogFilePath();
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, '[]', 'utf8');
    })
    .catch(() => {});

  await writeQueue;
}

export function summarizeAiLogs(logs: AiLogEntry[]): AiLogSummary {
  const totalRequests = logs.length;
  if (totalRequests === 0) {
    return {
      totalRequests: 0,
      successCount: 0,
      successRate: 0,
      rateLimitCount: 0,
      timeoutOrErrorCount: 0,
      fallbackCount: 0,
      totalTokens: 0,
      totalCostUsd: 0,
      avgLatencyMs: 0,
    };
  }

  let successCount = 0;
  let rateLimitCount = 0;
  let timeoutOrErrorCount = 0;
  let fallbackCount = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let totalLatency = 0;

  for (const log of logs) {
    if (log.outcome === 'ok') successCount += 1;
    if (log.outcome === 'rate_limited' || log.status === 429) rateLimitCount += 1;
    if (log.outcome === 'timeout' || log.outcome === 'error') {
      timeoutOrErrorCount += 1;
    }
    if (log.fallbackUsed) fallbackCount += 1;
    if (typeof log.totalTokens === 'number') totalTokens += log.totalTokens;
    if (typeof log.costUsd === 'number') totalCostUsd += log.costUsd;
    totalLatency += log.latencyMs;
  }

  return {
    totalRequests,
    successCount,
    successRate: Math.round((successCount / totalRequests) * 100),
    rateLimitCount,
    timeoutOrErrorCount,
    fallbackCount,
    totalTokens,
    totalCostUsd,
    avgLatencyMs: Math.round(totalLatency / totalRequests),
  };
}

async function probeOpenAICompatibleModel(
  modelId: string,
  role: 'Primary' | 'Fallback',
  apiKey: string | undefined,
  baseUrl: string
): Promise<ModelHealthResult> {
  const checkedAt = new Date().toISOString();
  const endpoint = `${baseUrl}/chat/completions`;
  if (!apiKey) {
    return {
      id: modelId,
      role,
      provider: 'openai-compatible',
      endpoint,
      configured: false,
      ok: false,
      status: null,
      statusLabel: 'Not Configured',
      latencyMs: null,
      checkedAt,
      note: 'Missing LLM_API_KEY / CPE_API_KEY',
    };
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0,
        max_tokens: 8,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
      signal: AbortSignal.timeout(15000),
    });

    const latencyMs = Date.now() - startedAt;
    if (response.ok) {
      return {
        id: modelId,
        role,
        provider: 'openai-compatible',
        endpoint,
        configured: true,
        ok: true,
        status: response.status,
        statusLabel: `${response.status} OK`,
        latencyMs,
        checkedAt,
      };
    }

    const errText = await response.text().catch(() => '');
    const statusLabel =
      response.status === 429
        ? '429 Rate Limited'
        : `HTTP ${response.status}`;
    return {
      id: modelId,
      role,
      provider: 'openai-compatible',
      endpoint,
      configured: true,
      ok: false,
      status: response.status,
      statusLabel,
      latencyMs,
      checkedAt,
      note: errText.slice(0, 140) || undefined,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout =
      message.toLowerCase().includes('timeout') ||
      message.toLowerCase().includes('aborted');
    return {
      id: modelId,
      role,
      provider: 'openai-compatible',
      endpoint,
      configured: true,
      ok: false,
      status: null,
      statusLabel: isTimeout ? 'Timeout' : 'Network Error',
      latencyMs,
      checkedAt,
      note: message.slice(0, 140),
    };
  }
}

async function probeGeminiModel(
  modelId: string,
  apiKey: string | undefined
): Promise<ModelHealthResult> {
  const checkedAt = new Date().toISOString();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`;
  if (!apiKey) {
    return {
      id: modelId,
      role: 'Gemini Fallback',
      provider: 'gemini',
      endpoint,
      configured: false,
      ok: false,
      status: null,
      statusLabel: 'Not Configured',
      latencyMs: null,
      checkedAt,
      note: 'GEMINI_API_KEY not set',
    };
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Reply with OK.' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 8 },
      }),
      signal: AbortSignal.timeout(15000),
    });

    const latencyMs = Date.now() - startedAt;
    if (response.ok) {
      return {
        id: modelId,
        role: 'Gemini Fallback',
        provider: 'gemini',
        endpoint,
        configured: true,
        ok: true,
        status: response.status,
        statusLabel: `${response.status} OK`,
        latencyMs,
        checkedAt,
      };
    }

    const errText = await response.text().catch(() => '');
    return {
      id: modelId,
      role: 'Gemini Fallback',
      provider: 'gemini',
      endpoint,
      configured: true,
      ok: false,
      status: response.status,
      statusLabel:
        response.status === 429
          ? '429 Rate Limited'
          : `HTTP ${response.status}`,
      latencyMs,
      checkedAt,
      note: errText.slice(0, 140) || undefined,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout =
      message.toLowerCase().includes('timeout') ||
      message.toLowerCase().includes('aborted');
    return {
      id: modelId,
      role: 'Gemini Fallback',
      provider: 'gemini',
      endpoint,
      configured: true,
      ok: false,
      status: null,
      statusLabel: isTimeout ? 'Timeout' : 'Network Error',
      latencyMs,
      checkedAt,
      note: message.slice(0, 140),
    };
  }
}

export async function checkModelsHealth(): Promise<ModelHealthResult[]> {
  const { apiKey, baseUrl } = getPrimaryGatewayCredentials();
  const config = getGatewayConfigSummary();

  const probes: Array<Promise<ModelHealthResult>> = [
    probeOpenAICompatibleModel(config.primaryModel, 'Primary', apiKey, baseUrl),
    probeOpenAICompatibleModel(config.fallbackModel, 'Fallback', apiKey, baseUrl),
    probeGeminiModel(config.geminiModel, process.env.GEMINI_API_KEY?.trim()),
  ];

  return Promise.all(probes);
}
