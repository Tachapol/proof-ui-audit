// Run Playwright tests or a serial Vitest selection against disposable production servers.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, closeSync, existsSync, openSync, writeFileSync, appendFileSync, realpathSync } from 'node:fs';
import { access, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { availableParallelism, cpus, freemem, loadavg, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const playwright = path.join(repo, 'node_modules/@playwright/test/cli.js');
const vitest = path.join(repo, 'node_modules/vitest/vitest.mjs');
const next = path.join(repo, 'node_modules/next/dist/bin/next');
const loopback = '127.0.0.1';
const active = ({ status }) => status === 'queued' || status === 'running';
const testArgs = ['--project=chromium', '--workers=1', '--retries=0'];
const provisionedPorts = new Set();

function parseArgs(args) {
  if (args[0] === '--vitest') {
    const files = args.slice(1);
    assert(files.length > 0 && files.every((file) => /^src\/[\w/.-]+\.test\.ts$/.test(file) && path.normalize(file) === file),
      'Select Vitest files under src/ using --vitest followed by explicit paths.');
    return { vitestFiles: files };
  }
  const files = [];
  let grep;
  let checkCleanup = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--grep' && grep === undefined) {
      grep = args[++index];
      assert(grep && !grep.startsWith('--'), '--grep requires a pattern');
    } else if (arg === '--check-cleanup') {
      checkCleanup = true;
    } else {
      assert(/^tests\/[\w/.-]+\.spec\.ts(?::\d+)?$/.test(arg), `Unsupported argument: ${arg}`);
      files.push(arg);
    }
  }
  assert(files.length > 0, 'Select one or more files under tests/, optionally with :line and --grep.');
  return { files, grep, checkCleanup };
}

function discoverTests({ files, grep }) {
  const report = JSON.parse(execFileSync(process.execPath, [
    playwright, 'test', '--list', '--reporter=json', ...testArgs, ...files,
    ...(grep ? ['--grep', grep] : []),
  ], {
    cwd: repo,
    env: { ...process.env, PROOFUI_E2E_ORIGIN: `http://${loopback}:1` },
    encoding: 'utf8',
  }));
  function collect(suite, ancestors = []) {
    const items = (suite.specs ?? []).map(({ title, file, line, tags }) => ({
      file,
      line,
      title,
      grep: ['chromium', file, ...ancestors, title, ...tags].join(' '),
    }));
    for (const child of suite.suites ?? []) items.push(...collect(child, [...ancestors, child.title]));
    return items;
  }
  const tests = report.suites.flatMap((file) => collect(file));
  assert(tests.length > 0, 'Playwright found no tests in the selection.');
  return tests;
}

function startProcess(args, cwd, env, log) {
  const fd = openSync(log, 'a');
  try {
    const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
    let exited = false;
    const done = new Promise((resolve) => {
      child.once('close', (code, signal) => {
        exited = true;
        resolve({ code, signal });
      });
      child.once('error', (error) => {
        exited = true;
        resolve({ error: error.message });
      });
    });
    return { pid: child.pid, done, get exited() { return exited; } };
  } finally {
    closeSync(fd);
  }
}

function signalGroup(pid, signal) {
  if (!pid) return false;
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

function processes() {
  return execFileSync('ps', ['-axww', '-o', 'pgid=,uid=,stat=,command='], { encoding: 'utf8', timeout: 1000 })
    .split('\n').flatMap((line) => {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)/);
      if (!match || Number(match[2]) !== process.getuid() || match[3].startsWith('Z')) return [];
      return [{ group: Number(match[1]), command: match[4] }];
    });
}

function browserGroups(rows, tempDir) {
  // Playwright Chromium starts in its own process group. The private profile
  // path identifies launches owned by this scenario, including orphaned ones.
  return rows.filter(({ command }) => command.includes(`--user-data-dir=${tempDir}/`))
    .map(({ group }) => group);
}

async function stopProcesses(children, tempDirs, onInterruptSignal) {
  const groups = new Set(children.map(({ pid }) => pid).filter(Boolean));
  const signaled = new Map();
  for (let attempt = 0; attempt < 30; attempt++) {
    const rows = processes();
    for (const tempDir of tempDirs) {
      for (const group of browserGroups(rows, tempDir)) groups.add(group);
    }
    const living = new Set(rows.filter(({ group }) => groups.has(group)).map(({ group }) => group));
    if (!living.size) return;
    const signal = attempt >= 15 ? 'SIGKILL' : onInterruptSignal && attempt < 5 ? 'SIGINT' : 'SIGTERM';
    for (const group of living) {
      if (signaled.get(group) === signal) continue;
      try {
        if (signalGroup(group, signal)) onInterruptSignal?.(signal);
        signaled.set(group, signal);
      } catch (error) {
        if (error.code !== 'EPERM' || processes().some((row) => row.group === group)) throw error;
      }
    }
    await delay(200);
  }
  throw new Error('A scenario process group is still alive after teardown.');
}

async function waitForTestProcess(child, signal) {
  let interrupt;
  const interrupted = new Promise((resolve) => {
    interrupt = () => resolve();
    signal.addEventListener('abort', interrupt, { once: true });
    if (signal.aborted) interrupt();
  });
  try {
    return await Promise.race([child.done, interrupted]);
  } finally {
    signal.removeEventListener('abort', interrupt);
  }
}

async function nextPort() {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, loopback, resolve);
  });
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
  if (provisionedPorts.has(port)) return nextPort();
  provisionedPorts.add(port);
  return port;
}

function monitorHost(log) {
  const totals = () => cpus().reduce(({ idle, total }, { times }) => ({
    idle: idle + times.idle,
    total: total + Object.values(times).reduce((sum, ticks) => sum + ticks, 0),
  }), { idle: 0, total: 0 });
  let previous = totals();
  const sample = (phase) => {
    const current = totals();
    const elapsed = current.total - previous.total;
    appendFileSync(log, JSON.stringify({
      at: new Date().toISOString(),
      phase,
      loadAverage: loadavg(),
      availableCpuCount: availableParallelism(),
      cpuBusyPercent: elapsed > 0 ? Math.round(100 * (1 - (current.idle - previous.idle) / elapsed)) : null,
      freeMemoryBytes: freemem(),
      totalMemoryBytes: totalmem(),
    }) + '\n');
    previous = current;
  };
  sample('start');
  const timer = setInterval(() => sample('sample'), 5000);
  return () => { clearInterval(timer); sample('end'); };
}

async function until(read, timeoutMs, description, signal) {
  const deadline = performance.now() + timeoutMs;
  do {
    signal?.throwIfAborted();
    const result = await read(Math.max(1, deadline - performance.now()));
    if (result) return result;
    await delay(250, undefined, { signal });
  } while (performance.now() < deadline);
  throw new Error(`Timed out waiting for ${description}.`);
}

async function request(origin, route, { status = 200, timeoutMs = 5000, body } = {}) {
  const start = performance.now();
  const response = await fetch(origin + route, {
    redirect: 'error',
    signal: AbortSignal.timeout(Math.ceil(timeoutMs)),
    ...(body !== undefined && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  });
  const data = await response.text();
  assert.equal(response.status, status, `${route} HTTP status`);
  return { data, ms: Math.round(performance.now() - start) };
}

async function prewarm(origin, marker, nonce, server, signal) {
  // The private marker avoids accidentally probing a different listener if
  // another local process claims the ephemeral port before Next binds it.
  await until(async (left) => {
    assert(!server.exited, 'Production server exited before readiness. See server.log.');
    const reply = await request(origin, marker, { timeoutMs: Math.min(left, 2000) }).catch(() => null);
    return reply?.data === nonce;
  }, 30_000, 'the owned server', signal);

  const timings = {};
  for (const [route, status] of [
    ['/', 200], ['/studio', 200], ['/project-map', 200],
    ['/api/projects', 200], ['/api/sandbox/render', 400],
  ]) {
    signal.throwIfAborted();
    const { data, ms } = await request(origin, route, { status });
    timings[route] = ms;
    if (route === '/api/projects') assert.deepEqual(JSON.parse(data).projects, [], 'Storage must start empty');
  }
  const worker = await until(async (left) => {
    const { data } = await request(origin, '/api/projects/worker', { timeoutMs: Math.min(left, 5000) });
    const { worker } = JSON.parse(data);
    return worker.status === 'ready' && worker.phase === 'idle' && worker;
  }, 30_000, 'a ready, idle worker', signal);
  return { timings, worker };
}

async function listJobs(origin, timeoutMs = 5000) {
  const start = performance.now();
  const remaining = () => Math.max(1, timeoutMs - (performance.now() - start));
  const { data } = await request(origin, '/api/projects', { timeoutMs: remaining() });
  const jobs = [];
  for (const { projectId } of JSON.parse(data).projects) {
    const { data: workspace } = await request(origin, `/api/projects/${projectId}`, { timeoutMs: remaining() });
    jobs.push(...JSON.parse(workspace).project.jobs.map(({ jobId, status }) => ({ projectId, jobId, status })));
  }
  return jobs;
}

async function drainJobs(origin, report, verifyCleanup) {
  const deadline = performance.now() + 30_000;
  const remaining = () => {
    const ms = deadline - performance.now();
    assert(ms > 0, 'Timed out draining unfinished audit jobs.');
    return ms;
  };
  const unfinished = (await listJobs(origin, Math.min(5000, remaining()))).filter(active);
  report.cancellationRequested = unfinished;
  if (verifyCleanup) assert(unfinished.length > 0, 'Cleanup probe must leave a real active job.');
  for (const { projectId, jobId } of unfinished) {
    await request(origin, `/api/projects/${projectId}/jobs/${jobId}/cancel`, {
      body: {}, timeoutMs: Math.min(5000, remaining()),
    });
  }
  report.finalJobs = await until(async () => {
    const jobs = await listJobs(origin, Math.min(5000, remaining()));
    return jobs.some(active) ? false : jobs;
  }, remaining(), 'terminal job states');
  if (verifyCleanup) assert(report.finalJobs.some(({ status }) => status === 'cancelled'));
}

async function leaveUnfinishedJob(origin, signal) {
  const { data } = await request(origin, '/api/projects', {
    status: 201,
    body: {
      projectName: 'Verification harness cleanup probe',
      pages: Array.from({ length: 5 }, (_, index) => ({
        filename: `page-${index}.html`,
        routePath: `/page-${index}.html`,
        html: '<!doctype html><html lang="en"><title>Cleanup probe</title><main>Test page</main></html>',
      })),
    },
  });
  const { projectId, revision } = JSON.parse(data);
  const { data: submitted } = await request(origin, `/api/projects/${projectId}/jobs`, {
    status: 202, body: { revisionId: revision.revisionId, idempotencyKey: randomUUID() },
  });
  const { jobUrl } = JSON.parse(submitted);
  await until(async (left) => {
    const { data } = await request(origin, jobUrl, { timeoutMs: Math.min(left, 5000) });
    return JSON.parse(data).job.status === 'running';
  }, 10_000, 'the cleanup probe to start an audit', signal);
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function runScenario(dir, test, signal, testCommandOverride) {
  const started = Date.now();
  const runtime = path.join(dir, 'runtime');
  const tempDir = path.join(runtime, 'server-tmp');
  const testTempDir = path.join(runtime, 'test-tmp');
  const dataDir = path.join(runtime, 'projects');
  await Promise.all([tempDir, testTempDir, dataDir].map((directory) => mkdir(directory, { recursive: true })));
  const port = await nextPort();
  const origin = `http://${loopback}:${port}`;
  const env = {
    ...process.env,
    TMPDIR: tempDir,
    TMP: tempDir,
    TEMP: tempDir,
    NEXT_TELEMETRY_DISABLED: '1',
    PROOFUI_E2E_ORIGIN: origin,
    PROOFUI_TEST_AUDIT_ORIGIN: origin,
    PROOFUI_PROJECT_AUDIT_ORIGIN: origin,
    PROOFUI_PROJECT_DATA_DIR: dataDir,
  };
  const nonce = randomUUID();
  const marker = `/${nonce}.txt`;
  const report = { test, origin, dataDir, startedAt: new Date(started).toISOString() };
  const finishHost = monitorHost(path.join(dir, 'host.jsonl'));
  const children = [];
  let ownedServerReady = false;
  let testProcessStopped = true;

  try {
    await Promise.all([
      cp(path.join(repo, '.next'), path.join(runtime, '.next'), {
        recursive: true, mode: constants.COPYFILE_FICLONE,
        filter: (file) => file !== path.join(repo, '.next/cache'),
      }),
      cp(path.join(repo, 'public'), path.join(runtime, 'public'), {
        recursive: true, filter: (file) => file !== path.join(repo, 'public/screenshots'),
      }),
      ...['node_modules', 'package.json', 'next.config.mjs'].map((file) =>
        symlink(path.join(repo, file), path.join(runtime, file))),
      // Some Vitest suites read frozen inputs relative to their working directory.
      ...(test?.vitestFiles ? ['src', 'artifacts', 'docs'].map((directory) =>
        symlink(path.join(repo, directory), path.join(runtime, directory), 'dir')) : []),
    ]);
    await writeFile(path.join(runtime, 'public', marker), nonce);
    signal.throwIfAborted();
    const server = startProcess([next, 'start', '-H', loopback, '-p', String(port)], runtime, env, path.join(dir, 'server.log'));
    children.push(server);
    report.serverPid = server.pid;
    report.prewarm = await prewarm(origin, marker, nonce, server, signal);
    ownedServerReady = true;
    signal.throwIfAborted();

    if (test) {
      const args = test.vitestFiles ? [
        vitest, 'run', '--root', repo, '--config', path.join(repo, 'vitest.config.ts'),
        '--no-file-parallelism', '--no-cache', ...test.vitestFiles,
      ] : [
        playwright, 'test', '--config', path.join(repo, 'playwright.config.ts'),
        ...testArgs, `/${escapeRegExp(test.file)}$:${test.line}`,
        '--grep', `^${escapeRegExp(test.grep)}$`,
        '--reporter=list,json', '--output', path.join(dir, 'playwright-artifacts'),
      ];
      const runnerName = test.vitestFiles ? 'vitest' : 'playwright';
      const testProcess = startProcess(testCommandOverride ?? args, runtime, {
        ...env,
        TMPDIR: testTempDir, TMP: testTempDir, TEMP: testTempDir,
        PLAYWRIGHT_JSON_OUTPUT_FILE: path.join(dir, 'playwright.json'),
      }, path.join(dir, `${runnerName}.log`));
      children.push(testProcess);
      testProcessStopped = false;
      try {
        report[runnerName] = await waitForTestProcess(testProcess, signal);
      } finally {
        // Stop the test group and its browsers before draining the server queue.
        const sent = signal.aborted ? new Set() : undefined;
        try {
          await stopProcesses([testProcess], [testTempDir], sent && ((name) => sent.add(name)));
        } finally {
          if (sent) report.interruptionSignals = [...sent];
        }
        testProcessStopped = true;
      }
      signal.throwIfAborted();
      assert.equal(report[runnerName].code, 0, `Test run did not pass. See ${runnerName}.log.`);
      if (!test.vitestFiles) {
        const { stats } = JSON.parse(await readFile(path.join(dir, 'playwright.json'), 'utf8'));
        report.playwright.stats = stats;
        assert.equal(stats.expected + stats.skipped + stats.unexpected + stats.flaky, 1, 'Expected exactly one test in this scenario.');
        assert.equal(stats.expected, 1, 'The selected test was skipped.');
      }
    } else {
      await leaveUnfinishedJob(origin, signal);
    }
  } catch (error) {
    report.error = error.message;
  } finally {
    try {
      if (ownedServerReady && testProcessStopped) await drainJobs(origin, report, !test);
      if (!testProcessStopped) report.drainError = 'Test processes did not stop before the queue drain.';
    } catch (error) {
      report.drainError = error.message;
    }
    try {
      await stopProcesses(children, [tempDir, testTempDir]);
      await rm(runtime, { recursive: true, force: true });
    } catch (error) {
      report.teardownError = error.message;
    } finally {
      finishHost();
      report.durationMs = Date.now() - started;
      await writeFile(path.join(dir, 'scenario.json'), JSON.stringify(report, null, 2) + '\n');
    }
  }

  console.log(`${test?.title ?? 'Unfinished-job cleanup probe'}: ${report.error || report.drainError || report.teardownError || 'passed'} (${report.durationMs} ms)`);
  return report;
}

async function main() {
  assert.notEqual(process.platform, 'win32', 'This harness requires POSIX process groups.');
  const options = parseArgs(process.argv.slice(2));
  await access(path.join(repo, '.next/BUILD_ID')).catch(() => { throw new Error('Run npm run build in this worktree first.'); });
  for (const file of options.vitestFiles ?? []) await access(path.join(repo, file));
  const tests = options.vitestFiles
    ? [{ title: 'Serial Vitest selection', vitestFiles: options.vitestFiles }]
    : discoverTests(options);
  const runDir = await mkdtemp(path.join(await realpath(tmpdir()), 'proofui-controlled-'));
  writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    buildId: (await readFile(path.join(repo, '.next/BUILD_ID'), 'utf8')).trim(),
    tests,
  }, null, 2) + '\n');
  console.log(`Logs: ${runDir}`);

  const abort = new AbortController();
  const interrupt = () => abort.abort(new Error('Verification interrupted.'));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const scenarios = options.checkCleanup ? [null, ...tests] : tests;
    for (const [index, test] of scenarios.entries()) {
      abort.signal.throwIfAborted();
      const dir = path.join(runDir, String(index + 1).padStart(2, '0'));
      const report = await runScenario(dir, test, abort.signal);
      if (report.error || report.drainError || report.teardownError) process.exitCode = 1;
      if (report.drainError || report.teardownError || (!test && report.error)) break;
    }
    abort.signal.throwIfAborted();
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
