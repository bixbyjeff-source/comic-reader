import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { clearLog, formatLog, installGlobalErrorHandlers, logEvent } from './errorlog';
import { listComics } from './db';
import { mountLibrary } from './library';

installGlobalErrorHandlers();

const app = document.getElementById('app')!;
const standalone =
  (navigator as unknown as { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches;

app.innerHTML = `
  <main id="library"></main>
  <div id="settings" class="sheet" hidden>
    <div class="sheet-inner">
      <header><h2>Settings</h2><button id="close-settings">Done</button></header>
      <h3>Storage</h3>
      <p class="muted" id="storage">Checking…</p>
      <div class="row"><button id="persist" hidden>Protect my comics from clean-up</button></div>
      <h3>App updates</h3>
      <p class="muted">Version ${__APP_VERSION__}<br>Running as installed app: <b id="sa"></b></p>
      <p class="muted" id="update-status"></p>
      <div class="row">
        <button id="check-update">Check for updates</button>
        <button id="reload">Reload app</button>
      </div>
      <h3>Error log</h3>
      <pre id="log"></pre>
      <div class="row">
        <button id="refresh-log">Refresh</button>
        <button id="copy-log">Copy</button>
        <button id="clear-log">Clear</button>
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

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`);
async function showStorage() {
  try {
    const est = await navigator.storage.estimate();
    const persisted = (await navigator.storage.persisted?.()) ?? false;
    const comics = await listComics();
    const bytes = comics.reduce((n, c) => n + c.size, 0);
    $('storage').innerHTML =
      `Library: <b>${comics.length}</b> comic${comics.length === 1 ? '' : 's'}, ${mb(bytes)}<br>` +
      `This app is using <b>${mb(est.usage ?? 0)}</b> of about ${mb(est.quota ?? 0)} available.<br>` +
      `Protected from automatic clean-up: <b>${persisted ? 'yes' : 'not yet'}</b>`;
    $('persist').hidden = persisted || !navigator.storage.persist;
  } catch (e) {
    $('storage').textContent = 'Storage info isn’t available on this device.';
    logEvent('storage-estimate', e);
  }
}

const showLog = () => ($('log').textContent = formatLog());
const openSettings = () => { showLog(); showStorage(); $('settings').hidden = false; };
$('close-settings').onclick = () => ($('settings').hidden = true);
$('refresh-log').onclick = () => { showLog(); showStorage(); };
$('clear-log').onclick = () => { clearLog(); showLog(); };
$('copy-log').onclick = async () => {
  try { await navigator.clipboard.writeText(formatLog()); } catch (e) { logEvent('copy', e); }
};

mountLibrary($('library'), openSettings);

// Ask the browser not to clear our storage when space is low. Installed Home Screen apps
// are normally granted this; the Settings button lets you retry if it wasn't.
navigator.storage?.persist?.().catch(() => {});
$('persist').onclick = async () => {
  try { await navigator.storage.persist(); } catch (e) { logEvent('persist', e); }
  showStorage();
};

// --- Service worker + update handling -------------------------------------
let registration: ServiceWorkerRegistration | undefined;
const updateSW = registerSW({
  onNeedRefresh() { $('update').hidden = false; $('update-status').textContent = 'A new version is ready — tap Update.'; },
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    registration = reg;
    // Skip the check when offline so iOS doesn't pop up its "turn off Airplane Mode" alert.
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 60 * 60 * 1000);
  },
  onRegisterError(e) { logEvent('service-worker', e); },
});
$('do-update').onclick = () => updateSW(true);

// Settings → "Check for updates": a manual way out of ever being stuck on an old version.
$('check-update').onclick = async () => {
  const status = $('update-status');
  if (!navigator.onLine) { status.textContent = 'You’re offline. Connect to Wi-Fi and try again.'; return; }
  if (!registration) { status.textContent = 'Offline mode isn’t active in this browser, so there is nothing to update.'; return; }
  status.textContent = 'Checking…';
  try {
    await registration.update();
    await new Promise((r) => setTimeout(r, 2500)); // give a new version a moment to download
    status.textContent = $('update').hidden ? 'You’re on the latest version.' : 'A new version is ready — tap Update.';
  } catch (e) {
    logEvent('check-update', e);
    status.textContent = 'Couldn’t check for updates. Try again later.';
  }
};
$('reload').onclick = () => location.reload();

// iOS Safari's own pinch-zoom would fight the reader's pinch gesture.
document.addEventListener('gesturestart', (e) => e.preventDefault());
