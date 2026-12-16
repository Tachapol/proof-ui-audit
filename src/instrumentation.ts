export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.PROOFUI_PROJECT_AUDIT_ORIGIN) {
    const { startProjectWorker } = await import('./lib/project/backend/worker');
    startProjectWorker();
  }
}
