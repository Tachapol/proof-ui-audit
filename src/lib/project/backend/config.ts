export function projectAuditOrigin(): string | undefined {
  const configured = process.env.PROOFUI_PROJECT_AUDIT_ORIGIN;
  if (!configured) return undefined;
  const url = new URL(configured);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PROOFUI_PROJECT_AUDIT_ORIGIN must be the HTTP origin of the local server on 127.0.0.1.');
  }
  return url.origin;
}
