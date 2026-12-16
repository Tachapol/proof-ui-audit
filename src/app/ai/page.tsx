'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AiLogEntry,
  AiLogSummary,
  GatewayConfigSummary,
  ModelHealthResult,
} from '@/lib/checklist/ai-telemetry';

type LogFilter = 'all' | 'errors' | 'fallbacks';

interface StatusResponse {
  logs: AiLogEntry[];
  summary: AiLogSummary;
  config: GatewayConfigSummary;
  health?: ModelHealthResult[];
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatCost(costUsd?: number): string {
  if (typeof costUsd !== 'number' || Number.isNaN(costUsd) || costUsd <= 0) return '—';
  if (costUsd < 0.001) return `$${costUsd.toFixed(5)}`;
  return `$${costUsd.toFixed(4)}`;
}

function outcomeBadge(entry: AiLogEntry) {
  if (entry.outcome === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#87E5B3] bg-[#87E5B3]/35 px-2.5 py-0.5 text-xs font-medium text-[#0E6B47]">
        <CheckCircle2 className="h-3 w-3" />
        {entry.status ? `${entry.status} OK` : 'OK'}
      </span>
    );
  }
  if (entry.outcome === 'rate_limited') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#F5C55C] bg-[#FEEAA7] px-2.5 py-0.5 text-xs font-medium text-[#8C5300]">
        <AlertTriangle className="h-3 w-3" />
        429 Rate Limit
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#F3A58A] bg-[#FED7C3] px-2.5 py-0.5 text-xs font-medium text-[#B83B24]">
      <ShieldAlert className="h-3 w-3" />
      {entry.outcome === 'timeout'
        ? 'Timeout'
        : entry.status
          ? `HTTP ${entry.status}`
          : 'Error'}
    </span>
  );
}

function healthBadge(item: ModelHealthResult) {
  if (!item.configured) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#E6DFF3] bg-[#F6F2FC] px-2.5 py-0.5 text-xs font-medium text-[#6B5B8C]">
        Not Configured
      </span>
    );
  }
  if (item.ok) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#87E5B3] bg-[#87E5B3]/35 px-2.5 py-0.5 text-xs font-medium text-[#0E6B47]">
        <CheckCircle2 className="h-3 w-3" />
        {item.statusLabel}
      </span>
    );
  }
  if (item.status === 429) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#F5C55C] bg-[#FEEAA7] px-2.5 py-0.5 text-xs font-medium text-[#8C5300]">
        <AlertTriangle className="h-3 w-3" />
        {item.statusLabel}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#F3A58A] bg-[#FED7C3] px-2.5 py-0.5 text-xs font-medium text-[#B83B24]">
      <ShieldAlert className="h-3 w-3" />
      {item.statusLabel}
    </span>
  );
}

export default function AiStatusPage() {
  const [data, setData] = useState<StatusResponse | null>(null);
  const [health, setHealth] = useState<ModelHealthResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [filter, setFilter] = useState<LogFilter>('all');
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async (withHealthCheck = false) => {
    try {
      setErrorMsg(null);
      if (withHealthCheck) setCheckingHealth(true);
      const res = await fetch(`/api/ai/status${withHealthCheck ? '?check=1' : ''}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: StatusResponse = await res.json();
      setData(json);
      if (json.health) {
        setHealth(json.health);
        setLastCheckedAt(new Date().toISOString());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load AI status');
    } finally {
      setLoading(false);
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  const handleCheckNow = async () => {
    setCheckingHealth(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/status', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: { health: ModelHealthResult[]; checkedAt: string } = await res.json();
      setHealth(json.health);
      setLastCheckedAt(json.checkedAt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Health check failed');
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleClearLogs = async () => {
    setClearing(true);
    try {
      const res = await fetch('/api/ai/status', { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadStatus(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear logs');
    } finally {
      setClearing(false);
    }
  };

  const handleExportJson = () => {
    if (!data) return;
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            summary: data.summary,
            config: data.config,
            health,
            logs: data.logs,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proofui-ai-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredLogs = useMemo(() => {
    const logs = data?.logs ?? [];
    if (filter === 'errors') {
      return logs.filter((l) => l.outcome !== 'ok' || l.status === 429);
    }
    if (filter === 'fallbacks') {
      return logs.filter((l) => l.fallbackUsed);
    }
    return logs;
  }, [data?.logs, filter]);

  const summary = data?.summary;
  const config = data?.config;

  return (
    <div className="min-h-screen bg-[#FBF9FF] text-[#1E1633]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Top bar */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href="/"
              className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-[#7052B8] hover:text-[#5F43A3]"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Workspace
            </Link>
            <h1 className="text-2xl font-bold tracking-tight text-[#1E1633] sm:text-3xl">
              AI Status &amp; Telemetry
            </h1>
            <p className="mt-1 text-sm text-[#5E5278]">
              Live gateway health, model fallback tracking, rate-limit diagnostics, and request logs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadStatus(false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E6DFF3] bg-white px-3.5 py-2 text-sm font-medium text-[#3B2E58] shadow-xs transition hover:bg-[#F5F0FF] disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh Logs
            </button>
            <button
              type="button"
              onClick={() => void handleCheckNow()}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#7052B8] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#5F43A3] disabled:opacity-60"
            >
              <Activity className={`h-4 w-4 ${checkingHealth ? 'animate-pulse' : ''}`} />
              {checkingHealth ? 'Checking Models...' : 'Check Now'}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mb-6 rounded-xl border border-[#F3A58A] bg-[#FED7C3]/60 px-4 py-3 text-sm text-[#B83B24]">
            {errorMsg}
          </div>
        )}

        {/* Section 1: Live Model Health Check */}
        <section className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#1E1633]">
              <Zap className="h-4 w-4 text-[#7052B8]" />
              Live Model Health Check
            </h2>
            {lastCheckedAt && (
              <span className="text-xs text-[#6B5B8C]">
                Last checked: {formatTime(lastCheckedAt)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {health.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-[#E6DFF3] bg-white p-6 text-sm text-[#6B5B8C]">
                {checkingHealth ? 'Probing configured AI models...' : 'Click "Check Now" to probe models.'}
              </div>
            ) : (
              health.map((item) => (
                <div
                  key={`${item.role}-${item.id}`}
                  className="rounded-2xl border border-[#E6DFF3] bg-white p-4 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7052B8]">
                        {item.role}
                      </span>
                      <h3 className="mt-0.5 font-mono text-base font-bold text-[#1E1633]">
                        {item.id}
                      </h3>
                    </div>
                    {healthBadge(item)}
                  </div>

                  <div className="mt-3 flex items-center justify-between text-xs text-[#5E5278]">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-[#7052B8]" />
                      {item.latencyMs !== null ? `${item.latencyMs} ms` : '—'}
                    </span>
                    <span className="truncate max-w-[180px]" title={item.endpoint}>
                      {item.provider}
                    </span>
                  </div>

                  {item.note && (
                    <p className="mt-2 truncate rounded-lg bg-[#FBF9FF] px-2.5 py-1.5 text-xs text-[#6B5B8C]" title={item.note}>
                      {item.note}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Section 2: Usage & Reliability Summary */}
        <section className="mb-6">
          <h2 className="mb-3 text-base font-semibold text-[#1E1633]">
            Usage &amp; Reliability Summary
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-[#E6DFF3] bg-white p-4">
              <div className="text-xs font-medium text-[#6B5B8C]">Total Requests</div>
              <div className="mt-1 text-2xl font-bold text-[#1E1633]">
                {summary?.totalRequests ?? 0}
              </div>
              <div className="mt-1 text-xs text-[#6B5B8C]">
                Avg {summary?.avgLatencyMs ?? 0} ms
              </div>
            </div>

            <div className="rounded-2xl border border-[#87E5B3] bg-[#87E5B3]/25 p-4">
              <div className="text-xs font-medium text-[#0E6B47]">Success Rate</div>
              <div className="mt-1 text-2xl font-bold text-[#0E6B47]">
                {summary?.successRate ?? 0}%
              </div>
              <div className="mt-1 text-xs text-[#0E6B47]/80">
                {summary?.successCount ?? 0} succeeded
              </div>
            </div>

            <div className="rounded-2xl border border-[#F5C55C] bg-[#FEEAA7]/45 p-4">
              <div className="text-xs font-medium text-[#8C5300]">429 / Timeout / Err</div>
              <div className="mt-1 text-2xl font-bold text-[#8C5300]">
                {(summary?.rateLimitCount ?? 0) + (summary?.timeoutOrErrorCount ?? 0)}
              </div>
              <div className="mt-1 text-xs text-[#8C5300]/80">
                {summary?.rateLimitCount ?? 0} rate-limited · {summary?.timeoutOrErrorCount ?? 0} other
              </div>
            </div>

            <div className="rounded-2xl border border-[#E6DFF3] bg-white p-4">
              <div className="text-xs font-medium text-[#6B5B8C]">Fallbacks Triggered</div>
              <div className="mt-1 text-2xl font-bold text-[#7052B8]">
                {summary?.fallbackCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-[#6B5B8C]">
                Qwen / Gemini switch
              </div>
            </div>

            <div className="col-span-2 rounded-2xl border border-[#E6DFF3] bg-white p-4 sm:col-span-1">
              <div className="text-xs font-medium text-[#6B5B8C]">Tokens &amp; Cost</div>
              <div className="mt-1 text-2xl font-bold text-[#1E1633]">
                {(summary?.totalTokens ?? 0).toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-[#6B5B8C]">
                Est. {formatCost(summary?.totalCostUsd)}
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Active Gateway & Retry Configuration */}
        {config && (
          <section className="mb-6 rounded-2xl border border-[#E6DFF3] bg-white p-5 shadow-xs">
            <div className="mb-3 flex items-center gap-2">
              <Server className="h-4 w-4 text-[#7052B8]" />
              <h2 className="text-base font-semibold text-[#1E1633]">
                Active Gateway &amp; Retry Configuration
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-xl bg-[#FBF9FF] px-3.5 py-2.5">
                <div className="text-xs text-[#6B5B8C]">Gateway Base URL</div>
                <div className="mt-0.5 truncate font-mono text-xs font-semibold text-[#1E1633]" title={config.gatewayUrl}>
                  {config.gatewayUrl}
                </div>
              </div>
              <div className="rounded-xl bg-[#FBF9FF] px-3.5 py-2.5">
                <div className="text-xs text-[#6B5B8C]">Models (Primary / VLM / Fallback)</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#1E1633]">
                  {config.primaryModel} · {config.vlmModel} · {config.fallbackModel}
                </div>
              </div>
              <div className="rounded-xl bg-[#FBF9FF] px-3.5 py-2.5">
                <div className="text-xs text-[#6B5B8C]">Credentials &amp; Retry Policy</div>
                <div className="mt-0.5 text-xs font-medium text-[#1E1633]">
                  Primary Key: {config.hasPrimaryKey ? 'Configured' : 'Missing'} · Gemini:{' '}
                  {config.hasGeminiKey ? config.geminiModel : 'Not Set'} · Max{' '}
                  {config.retryPolicy.maxRetries} retries ({config.retryPolicy.backoff})
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Section 4: AI Request & Fallback Logs Table */}
        <section className="rounded-2xl border border-[#E6DFF3] bg-white shadow-xs">
          <div className="flex flex-col gap-3 border-b border-[#E6DFF3] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-2 text-base font-semibold text-[#1E1633]">
                AI Request &amp; Fallback Logs
              </h2>
              {(['all', 'errors', 'fallbacks'] as const).map((tab) => {
                const active = filter === tab;
                const label =
                  tab === 'all'
                    ? `All (${data?.logs.length ?? 0})`
                    : tab === 'errors'
                      ? 'Errors / 429'
                      : 'Fallbacks';
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? 'bg-[#7052B8] text-white'
                        : 'bg-[#F6F2FC] text-[#5E5278] hover:bg-[#EBE3F9]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                disabled={!data || data.logs.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6DFF3] bg-white px-3 py-1.5 text-xs font-medium text-[#3B2E58] transition hover:bg-[#F5F0FF] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => void handleClearLogs()}
                disabled={clearing || !data || data.logs.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3A58A] bg-[#FED7C3]/40 px-3 py-1.5 text-xs font-medium text-[#B83B24] transition hover:bg-[#FED7C3]/80 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Logs
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            {filteredLogs.length === 0 ? (
              <div className="px-5 py-12 text-center text-sm text-[#6B5B8C]">
                No AI request logs recorded yet. Run an optimization, redesign, or context detection to populate telemetry.
              </div>
            ) : (
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="border-b border-[#E6DFF3] bg-[#FBF9FF] text-xs font-semibold uppercase tracking-wider text-[#6B5B8C]">
                  <tr>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Task</th>
                    <th className="px-4 py-3">Model</th>
                    <th className="px-4 py-3">Outcome</th>
                    <th className="px-4 py-3 text-right">Latency</th>
                    <th className="px-4 py-3 text-right">Retries</th>
                    <th className="px-4 py-3 text-right">Tokens / Cost</th>
                    <th className="px-4 py-3">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAF8]">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#FBF9FF]">
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-[#5E5278]">
                        {formatTime(log.timestamp)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-[#1E1633]">
                        {log.task}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-[#1E1633]">
                            {log.model}
                          </span>
                          {log.fallbackUsed && (
                            <span className="rounded-md bg-[#EFE7FC] px-1.5 py-0.5 text-[10px] font-semibold text-[#5F43A3]">
                              Fallback
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{outcomeBadge(log)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-[#3B2E58]">
                        {log.latencyMs} ms
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-[#3B2E58]">
                        {log.retries ?? 0}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-[#3B2E58]">
                        {typeof log.totalTokens === 'number'
                          ? `${log.totalTokens.toLocaleString()} (${formatCost(log.costUsd)})`
                          : '—'}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-3 text-xs text-[#6B5B8C]" title={log.note}>
                        {log.note || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
