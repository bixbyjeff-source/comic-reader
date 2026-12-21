// A tiny on-screen error log. Errors are kept in localStorage so they survive
// a crash/reload, and are shown in Settings so you can read them on the iPad.
const KEY = 'comic-reader-errorlog';
const MAX = 100;

export interface LogEntry { t: string; kind: string; msg: string }

function load(): LogEntry[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
}

export function logEvent(kind: string, err: unknown): void {
  const msg = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ''}` : String(err);
  const entries = load();
  entries.push({ t: new Date().toISOString(), kind, msg: msg.slice(0, 2000) });
  try { localStorage.setItem(KEY, JSON.stringify(entries.slice(-MAX))); } catch { /* storage full: ignore */ }
}

export const getLog = load;
export const clearLog = () => localStorage.removeItem(KEY);

export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (e) => logEvent('error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => logEvent('promise', e.reason));
}

export function formatLog(): string {
  const e = load();
  return e.length ? e.map((x) => `[${x.t}] ${x.kind}\n${x.msg}`).join('\n\n') : 'No errors logged.';
}
