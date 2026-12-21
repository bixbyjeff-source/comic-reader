import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { clearLog, formatLog, installGlobalErrorHandlers, logEvent } from './errorlog';

installGlobalErrorHandlers();

const app = document.getElementById('app')!;
const standalone =
  (navigator as unknown as { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches;

app.innerHTML = `
  <main class="hello">
    <div class="logo">📚</div>
    <h1>Comic Reader</h1>
    <p>Milestone A: the app shell is working.</p>
    <p class="status" id="status"></p>
    <button id="open-settings">Settings</button>
  </main>
  <div id="settings" class="sheet" hidden>
    <div class="sheet-inner">
      <header><h2>Settings</h2><button id="close-settings">Done</button></header>
      <h3>About</h3>
      <p class="muted">Version ${__APP_VERSION__}<br>Running as installed app: <b id="sa"></b></p>
      <h3>Error log</h3>
      <pre id="log"></pre>
      <div class="row">
        <button id="refresh-log">Refresh</button>
        <button id="copy-log">Copy</button>
        <button id="clear-log">Clear</button>
        <button id="test-err">Add test error</button>
      </div>
    </div>
  </div>
  <div id="update" class="toast" hidden>
    A new version is available.
    <button id="do-update">Update</button>
  </div>
`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
$('sa').textContent = standalone ? 'yes' : 'no (open from the Home Screen icon)';
$('status').textContent = navigator.onLine ? 'Online' : 'Offline (and still working!)';
addEventListener('online', () => ($('status').textContent = 'Online'));
addEventListener('offline', () => ($('status').textContent = 'Offline (and still working!)'));

const showLog = () => ($('log').textContent = formatLog());
$('open-settings').onclick = () => { showLog(); $('settings').hidden = false; };
$('close-settings').onclick = () => ($('settings').hidden = true);
$('refresh-log').onclick = showLog;
$('clear-log').onclick = () => { clearLog(); showLog(); };
$('test-err').onclick = () => { logEvent('test', new Error('This is a test error')); showLog(); };
$('copy-log').onclick = async () => {
  try { await navigator.clipboard.writeText(formatLog()); } catch (e) { logEvent('copy', e); }
};

// --- Service worker + update handling -------------------------------------
// When a new version is deployed, the browser downloads it in the background.
// It waits until you tap "Update", then the app reloads on the new version.
const updateSW = registerSW({
  onNeedRefresh() { $('update').hidden = false; },
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    // Look for a new version at launch (here), whenever the app returns to the
    // foreground, and hourly if left open.
    // Skip the check when offline so iOS doesn't pop up its "turn off Airplane Mode" alert.
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 60 * 60 * 1000);
  },
  onRegisterError(e) { logEvent('service-worker', e); },
});
$('do-update').onclick = () => updateSW(true);
