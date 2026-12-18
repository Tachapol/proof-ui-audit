import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runScenario } from './verify-isolated-playwright.mjs';

// Keep a test runner, a separate Chromium process group and a listener alive
// until the harness escalates. A regular Playwright run usually exits on SIGINT.
const stubbornRunner = `
  import { chromium } from ${JSON.stringify(new URL('../node_modules/playwright/index.mjs', import.meta.url).href)};
  import { writeFile, rename } from 'node:fs/promises';
  import { createServer } from 'node:net';

  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => {});
  const listener = createServer((socket) => socket.end());
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launchServer({
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  });

  const file = process.argv[1];
  await writeFile(file + '.tmp', JSON.stringify({
    runnerPid: process.pid,
    browserPid: browser.process().pid,
    runnerPort: listener.address().port,
    origin: process.env.PROOFUI_E2E_ORIGIN,
  }));
  await rename(file + '.tmp', file);
`;

async function readReadyRecord(file) {
  const deadline = performance.now() + 20_000;
  do {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(100);
  } while (performance.now() < deadline);
  throw new Error('Stubborn runner did not start. See the scenario logs.');
}

function processIsLive(pid) {
  try {
    const state = execFileSync('ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' }).trim();
    return Boolean(state) && !state.startsWith('Z');
  } catch (error) {
    if (error.status === 1 && !error.stdout.trim()) return false;
    throw error;
  }
}

function groupIsLive(group) {
  assert(Number.isInteger(group) && group > 0);
  return execFileSync('ps', ['-ax', '-o', 'pgid=,stat='], { encoding: 'utf8' })
    .split('\n').some((row) => {
      const [pgid, state] = row.trim().split(/\s+/);
      return Number(pgid) === group && !state.startsWith('Z');
    });
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port, signal: AbortSignal.timeout(2000) });
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
    socket.once('error', reject);
  });
}

test('interruption escalates and closes the test runner, detached Chromium, and server listeners', { timeout: 40_000 }, async () => {
  const dir = await mkdtemp(path.join(await realpath(tmpdir()), 'proofui-interruption-test-'));
  const readyFile = path.join(dir, 'ready.json');
  const controller = new AbortController();
  const scenario = runScenario(
    dir,
    { title: 'Stubborn test runner', file: 'fixture.spec.ts', line: 1, grep: 'fixture' },
    controller.signal,
    ['--input-type=module', '--eval', stubbornRunner, readyFile],
  );
  let ready;
  let verified = false;
  try {
    ready = await Promise.race([
      readReadyRecord(readyFile),
      scenario.then((report) => { throw new Error(`Scenario exited before interruption: ${report.error}`); }),
    ]);
    const serverPort = Number(new URL(ready.origin).port);
    assert(processIsLive(ready.runnerPid));
    assert(processIsLive(ready.browserPid));
    assert.equal((await fetch(ready.origin + '/api/projects', { signal: AbortSignal.timeout(2000) })).status, 200);
    await connect(ready.runnerPort);

    controller.abort(new Error('Verification interrupted.'));
    const report = await Promise.race([
      scenario,
      delay(12_000, undefined, { ref: false }).then(() => { throw new Error('Interrupted scenario did not exit in time.'); }),
    ]);

    assert.equal(report.error, 'Verification interrupted.');
    assert.deepEqual(report.interruptionSignals, ['SIGINT', 'SIGTERM', 'SIGKILL']);
    assert.equal(report.drainError, undefined);
    assert.equal(report.teardownError, undefined);
    assert.deepEqual(report.finalJobs, []);
    assert(!groupIsLive(ready.runnerPid), 'Runner process group still live');
    assert(!groupIsLive(ready.browserPid), 'Chromium process group still live');
    assert(!groupIsLive(report.serverPid), 'Next process group still live');
    await assert.rejects(connect(ready.runnerPort), { code: 'ECONNREFUSED' });
    await assert.rejects(connect(serverPort), { code: 'ECONNREFUSED' });
    await assert.rejects(access(path.join(dir, 'runtime')), { code: 'ENOENT' });
    verified = true;
  } finally {
    controller.abort();
    if (!verified && ready) {
      // Avoid leaking the intentionally stubborn fixture if teardown regresses.
      for (const pid of [ready.runnerPid, ready.browserPid]) {
        if (processIsLive(pid)) process.kill(-pid, 'SIGKILL');
      }
    }
    if (verified) await rm(dir, { recursive: true, force: true });
    else console.error(`Interruption diagnostics: ${dir}`);
  }
});
