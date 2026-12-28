import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  onSnapshot,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

import {
  ADMIN_EMAIL,
  LOGIN_UPDATE_INTERVAL_MS,
  MAX_CLOUD_HISTORY_DAYS,
  QUOTA_LIMIT_MESSAGE,
  firebaseConfig
} from './config.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch {
  db = initializeFirestore(app, {});
}

const STORAGE_KEY_PREFIX = 'dailytrack_cloud_cache_';
const PENDING_KEY_PREFIX = 'dailytrack_pending_sync_';
const LAST_SYNC_PREFIX = 'dailytrack_last_sync_';
const LAST_SYNC_MS_PREFIX = 'dailytrack_last_sync_ms_';
const LAST_LOGIN_PING_PREFIX = 'dailytrack_login_ping_';
const QUOTA_BLOCK_PREFIX = 'dailytrack_quota_blocked_';
const COLLAPSED_SLOTS_PREFIX = 'dailytrack_collapsed_slots_';
const LAST_UID_KEY = 'dailytrack_last_uid';
const THEME_KEY = 'dailytrack_theme';
const MAX_USER_CLOUD_HISTORY_DAYS = 90;

function getCurrentTheme() {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return ['zen', 'midnight'].includes(t) ? t : 'zen';
  } catch {
    return 'zen';
  }
}

function applyTheme(theme) {
  const valid = ['zen', 'midnight'].includes(theme) ? theme : 'zen';
  document.documentElement.setAttribute('data-theme', valid);
  const meta = document.getElementById('themeColorMeta');
  if (meta) {
    meta.setAttribute('content', valid === 'midnight' ? '#0b1120' : '#eef5f9');
  }
  try { localStorage.setItem(THEME_KEY, valid); } catch {}
}

applyTheme(getCurrentTheme());

(function injectContrastStyles() {
  if (document.getElementById('dst-contrast-fixes')) return;
  const style = document.createElement('style');
  style.id = 'dst-contrast-fixes';
  style.textContent = `
    /* Zen Airy (Light) — crisp high-contrast parity matching 25/50/75/100% satisfaction cards */
    html[data-theme="zen"] .text-rose-900 { color: #991b1b !important; }
    html[data-theme="zen"] .text-amber-900 { color: #92400e !important; }
    html[data-theme="zen"] .text-sky-900 { color: #075985 !important; }
    html[data-theme="zen"] .text-emerald-900 { color: #065f46 !important; }
    html[data-theme="zen"] .text-indigo-900,
    html[data-theme="zen"] .text-indigo-800 { color: #312e81 !important; }

    /* Midnight Blue (Dark) — restore bright readable pastel text on dark surfaces */
    html[data-theme="midnight"] .text-rose-900 { color: #fecdd3 !important; }
    html[data-theme="midnight"] .text-amber-900 { color: #fde68a !important; }
    html[data-theme="midnight"] .text-sky-900 { color: #bae6fd !important; }
    html[data-theme="midnight"] .text-emerald-900 { color: #a7f3d0 !important; }
    html[data-theme="midnight"] .text-indigo-900,
    html[data-theme="midnight"] .text-indigo-800 { color: #c7d2fe !important; }

    /* Specific Week Days highlight fix in Daylight Veil (Zen Airy) */
    html[data-theme="zen"] .peer:checked + div {
      background-color: #10b981 !important;
      border-color: #059669 !important;
      color: #022c22 !important;
    }

    /* Time picker clock icon visibility in both themes */
    html[data-theme="zen"] .dst-time-input,
    html[data-theme="zen"] input[type="time"] { color-scheme: light !important; }
    html[data-theme="midnight"] .dst-time-input,
    html[data-theme="midnight"] input[type="time"] { color-scheme: dark !important; }
  `;
  document.head.appendChild(style);
})();

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const MOTIVATION_QUOTES = [
  'Momentum is built one completed slot at a time. Keep going!',
  'Discipline beats motivation—awesome consistency!',
  'Small wins stack into extraordinary results. On to the next slot!',
  'You promised yourself, and you delivered. Proud of you!'
];

const SIGN_IN_GATE_CONFIG = {
  title: 'Sign in to Day Schedule Tracker',
  message: 'Sign in with your Google account to access your schedule.',
  footerNote: 'Note: New users require approval before accessing the app.',
  allowSignOut: false,
  subtitle: 'Sign in required'
};

const PENDING_GATE_CONFIG = {
  title: 'Waiting for Approval',
  message: 'Your request has been sent. You can enter the app once we approve you.\n\nNote: We will approve your request shortly. For faster activation, you can reach out to us at kokulwarnilesh01@gmail.com.',
  footerNote: 'You can restart the application in a few minutes — no need to wait on this page.',
  allowSignOut: false,
  hideMeta: true,
  subtitle: 'Pending approval'
};

const DEACTIVATED_GATE_CONFIG = {
  title: 'Account Deactivated',
  message: 'Your account is deactivated, please contact with Us on kokulwarnilesh01@gmail.com',
  footerNote: '',
  allowSignOut: false,
  hideMeta: true,
  hideButtons: true,
  subtitle: 'Account deactivated'
};

const BRAND_SVG_MARK = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" class="w-full h-full">
    <defs>
      <linearGradient id="gateDynGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#10b981"/>
        <stop offset="50%" stop-color="#06b6d4"/>
        <stop offset="100%" stop-color="#3b82f6"/>
      </linearGradient>
    </defs>
    <rect width="192" height="192" rx="44" fill="#0f172a"/>
    <rect x="34" y="44" width="124" height="114" rx="22" fill="#1e293b" stroke="url(#gateDynGrad)" stroke-width="9"/>
    <path d="M34 78h124" stroke="url(#gateDynGrad)" stroke-width="8" opacity="0.5"/>
    <path d="M66 30v26M126 30v26" stroke="url(#gateDynGrad)" stroke-width="10" stroke-linecap="round"/>
    <path d="M68 116l20 20 38-40" fill="none" stroke="#34d399" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
`;

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isAdminEmail(email) {
  const adminNorm = normalizeEmail(ADMIN_EMAIL);
  return Boolean(adminNorm) && normalizeEmail(email) === adminNorm;
}

function getDocTimestampMs(u) {
  const ts = u?.lastLoginAt || u?.createdAt || u?.deactivatedAt;
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  const parsed = new Date(ts).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function toMs(val) {
  if (!val) return 0;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (typeof val.seconds === 'number') return val.seconds * 1000;
  const num = Number(val);
  return Number.isFinite(num) ? num : (new Date(val).getTime() || 0);
}

function toLocalDateStr(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateDMY(dateStr) {
  const parts = String(dateStr || '').split('-');
  if (parts.length !== 3) return String(dateStr || '');
  const [y, m, d] = parts;
  return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
}

function buildBackupFilename(dateObj = new Date()) {
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const yyyy = dateObj.getFullYear();
  const h24 = dateObj.getHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const hh = String(h24 % 12 || 12).padStart(2, '0');
  const min = String(dateObj.getMinutes()).padStart(2, '0');
  const sec = String(dateObj.getSeconds()).padStart(2, '0');
  return `Your Day Schedule Backup ${dd}-${mm}-${yyyy} ${hh}-${min}-${sec} ${ampm}.json`;
}

function formatSyncTime(dateObj = new Date()) {
  const validDate = dateObj instanceof Date && !Number.isNaN(dateObj.getTime())
    ? dateObj
    : new Date();
  return validDate.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
}

function parseDateStr(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function daysBetween(aStr, bStr) {
  const a = parseDateStr(aStr);
  const b = parseDateStr(bStr);
  a.setHours(0, 0, 0, 0);
  b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / 86400000);
}

function time24ToMinutes(time24) {
  if (!time24 || !time24.includes(':')) return null;
  const [h, m] = time24.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function format24To12(time24) {
  const [hRaw, mRaw] = time24.split(':').map(Number);
  const period = hRaw >= 12 ? 'PM' : 'AM';
  const h12 = hRaw % 12 || 12;
  return `${h12}:${String(mRaw).padStart(2, '0')} ${period}`;
}

function parseSlotRange(label) {
  if (!label) return null;
  const parts = String(label).split(/[–-]/).map(p => p.trim());
  if (parts.length !== 2) return null;
  const to24 = str => {
    const match = str.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return '';
    let h = Number(match[1]);
    const m = Number(match[2]);
    const p = match[3].toUpperCase();
    if (p === 'PM' && h !== 12) h += 12;
    if (p === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };
  const start24 = to24(parts[0]);
  const end24 = to24(parts[1]);
  const startMin = time24ToMinutes(start24);
  const endMin = time24ToMinutes(end24);
  if (startMin === null || endMin === null) return null;
  return { startMin, endMin, start24, end24 };
}

function isTimeRangeOverlapping(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && aEnd > bStart;
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function esc(str) {
  const div = document.createElement('div');
  div.textContent = String(str ?? '');
  return div.innerHTML;
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

function setSyncBadge(online, labelOverride = null) {
  const badge = document.getElementById('syncBadge');
  const dot = document.getElementById('syncDot');
  const label = document.getElementById('syncLabel');
  if (!badge || !dot || !label) return;
  const isOnline = Boolean(online && navigator.onLine);
  label.textContent = labelOverride || (isOnline ? 'Online' : 'Offline');
  badge.className = isOnline
    ? 'inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-400'
    : 'inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/50 px-2.5 py-1 text-[11px] font-semibold text-rose-900';
  dot.className = isOnline ? 'dst-live-dot dst-live-dot-online h-1.5 w-1.5 rounded-full bg-emerald-400' : 'dst-live-dot dst-live-dot-offline h-1.5 w-1.5 rounded-full bg-rose-500';
}

let modalCloseTimer = null;
function openModal(innerHtml) {
  const overlay = document.getElementById('modalOverlay');
  const box = document.getElementById('modalBox');
  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }
  box.innerHTML = innerHtml;
  overlay.classList.remove('hidden', 'dst-modal-closing', 'dst-modal-open');
  overlay.classList.add('flex');
  void box.offsetWidth;
  overlay.classList.add('dst-modal-open');
}

function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  if (overlay.classList.contains('hidden')) return;
  overlay.classList.remove('dst-modal-open');
  overlay.classList.add('dst-modal-closing');
  if (modalCloseTimer) clearTimeout(modalCloseTimer);
  modalCloseTimer = setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.classList.remove('flex', 'dst-modal-closing');
    modalCloseTimer = null;
  }, 165);
}

function emptyState() {
  return {
    timeSlots: [],
    tasks: [],
    dailyProgress: {},
    history: {},
    lastOpenedDate: toLocalDateStr(),
    updatedAt: 0,
  };
}

function sanitizeState(raw) {
  return JSON.parse(JSON.stringify({
    timeSlots: Array.isArray(raw?.timeSlots) ? raw.timeSlots : [],
    tasks: Array.isArray(raw?.tasks) ? raw.tasks : [],
    dailyProgress: raw?.dailyProgress && typeof raw.dailyProgress === 'object' ? raw.dailyProgress : {},
    history: raw?.history && typeof raw.history === 'object' ? raw.history : {},
    lastOpenedDate: raw?.lastOpenedDate || toLocalDateStr(),
    updatedAt: toMs(raw?.updatedAt),
  }));
}

function buildCloudPayload(raw, isAdmin = false) {
  const clean = sanitizeState(raw);
  if (isAdmin) return clean;
  const daysKeep = Number(MAX_CLOUD_HISTORY_DAYS) > 0 ? Math.max(90, Number(MAX_CLOUD_HISTORY_DAYS)) : MAX_USER_CLOUD_HISTORY_DAYS;
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - daysKeep);
  const cutoffStr = toLocalDateStr(cutoffDate);
  const trimmedHistory = {};
  Object.keys(clean.history || {}).forEach(ds => {
    if (ds >= cutoffStr) trimmedHistory[ds] = clean.history[ds];
  });
  return { ...clean, history: trimmedHistory };
}

let currentAuthUser = null;
let currentProfile = null;
let isAdminUser = false;
let state = emptyState();
let adminUsers = [];
let adminLoadedOnce = false;
let adminSubTab = 'pending';
let adminFeedbackList = [];
let adminFeedbackView = false;
let feedbackFilter = 'pending';
let authResolved = false;
let lastSyncedAt = '';
let forcedDeactivatedNotice = false;
let quotaBlockedDate = '';

let listenerUid = null;
let listenerSessionId = 0;
let sessionHadProfile = false;
let initialCloudPullDone = false;
let unsubProfile = null;
let resumeSyncInFlight = false;

let currentTab = 'today';
let todayFilter = 'all';
let collapsedSlots = {};
let collapsedSlotsDate = toLocalDateStr();
let lastRenderedProgress = { date: '', score: 0, isHoliday: false, initialized: false };
let progressAnimFrame = null;
let lastCheckedTaskId = null;
let pendingTabAnimation = false;
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();

function cacheKey(userId) { return `${STORAGE_KEY_PREFIX}${userId}`; }
function pendingKey(userId) { return `${PENDING_KEY_PREFIX}${userId}`; }
function lastSyncKey(userId) { return `${LAST_SYNC_PREFIX}${userId}`; }
function lastSyncMsKey(userId) { return `${LAST_SYNC_MS_PREFIX}${userId}`; }
function loginPingKey(userId) { return `${LAST_LOGIN_PING_PREFIX}${userId}`; }
function quotaKey(userId) { return `${QUOTA_BLOCK_PREFIX}${userId}`; }
function collapsedSlotsKey(userId) { return `${COLLAPSED_SLOTS_PREFIX}${userId}`; }

function loadCollapsedSlots(userId) {
  const today = toLocalDateStr();
  collapsedSlotsDate = today;
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(collapsedSlotsKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && parsed.date === today && parsed.states && typeof parsed.states === 'object') {
      return { ...parsed.states };
    }
    localStorage.setItem(collapsedSlotsKey(userId), JSON.stringify({ date: today, states: {} }));
    return {};
  } catch {
    return {};
  }
}

function saveCollapsedSlots(userId, mapObj) {
  const today = toLocalDateStr();
  collapsedSlotsDate = today;
  if (!userId) return;
  try {
    localStorage.setItem(collapsedSlotsKey(userId), JSON.stringify({ date: today, states: mapObj || {} }));
  } catch {}
}

function ensureTodayCollapsedState(userId) {
  const today = toLocalDateStr();
  if (collapsedSlotsDate !== today) {
    collapsedSlotsDate = today;
    collapsedSlots = {};
    if (userId) saveCollapsedSlots(userId, collapsedSlots);
  }
}

function isSlotCollapsed(slotId) {
  ensureTodayCollapsedState(currentAuthUser?.uid);
  if (Object.prototype.hasOwnProperty.call(collapsedSlots, slotId)) {
    return Boolean(collapsedSlots[slotId]);
  }
  return true;
}

function isQuotaBlocked(userId) {
  const today = toLocalDateStr();
  if (quotaBlockedDate === today) return true;
  if (!userId) return false;
  try { return localStorage.getItem(quotaKey(userId)) === today; }
  catch { return false; }
}

function setQuotaBlocked(userId) {
  const today = toLocalDateStr();
  quotaBlockedDate = today;
  try { if (userId) localStorage.setItem(quotaKey(userId), today); }
  catch {}
  if (unsubProfile) { unsubProfile(); unsubProfile = null; }
  setSyncBadge(false, 'Quota limit');
  if (currentTab === 'today') render();
}

function clearQuotaBlocked(userId) {
  quotaBlockedDate = '';
  try { if (userId) localStorage.removeItem(quotaKey(userId)); }
  catch {}
}

function hasLocalCache(userId) {
  try { return Boolean(userId && localStorage.getItem(cacheKey(userId)) !== null); }
  catch { return false; }
}

function loadCachedState(userId) {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    return raw ? sanitizeState(JSON.parse(raw)) : emptyState();
  } catch {
    return emptyState();
  }
}

function loadLastSyncedAt(userId) {
  try { return localStorage.getItem(lastSyncKey(userId)) || ''; }
  catch { return ''; }
}

function loadLastSyncMs(userId) {
  try { return Number(localStorage.getItem(lastSyncMsKey(userId)) || '0'); }
  catch { return 0; }
}

function saveLastSyncMs(userId, ms) {
  try { localStorage.setItem(lastSyncMsKey(userId), String(Number(ms) || 0)); }
  catch {}
}

function saveCachedState(userId, data) {
  try {
    localStorage.setItem(cacheKey(userId), JSON.stringify(sanitizeState(data)));
    localStorage.setItem(LAST_UID_KEY, userId);
  } catch {}
}

function recordLastSync(userId, dateObj = new Date()) {
  const formatted = formatSyncTime(dateObj);
  lastSyncedAt = formatted;
  try { localStorage.setItem(lastSyncKey(userId), formatted); } catch {}
}

function setPendingSync(userId, flag) {
  try {
    if (flag) localStorage.setItem(pendingKey(userId), '1');
    else localStorage.removeItem(pendingKey(userId));
  } catch {}
}

function hasPendingSync(userId) {
  try { return localStorage.getItem(pendingKey(userId)) === '1'; }
  catch { return false; }
}

function shouldPingLogin(userId) {
  try {
    const last = Number(localStorage.getItem(loginPingKey(userId)) || '0');
    return Date.now() - last > LOGIN_UPDATE_INTERVAL_MS;
  } catch {
    return true;
  }
}

function markLoginPinged(userId) {
  try { localStorage.setItem(loginPingKey(userId), String(Date.now())); } catch {}
}

function isUserDeactivated(profile) {
  if (!profile) return false;
  return profile.status === 'deactivated' || profile.status === 'disabled' || profile.status === 'kicked';
}

function getAccessBlockReason(profile) {
  if (!profile) return null;
  if (isAdminEmail(profile.email)) return null;
  if (profile.status === 'pending') return PENDING_GATE_CONFIG;
  if (isUserDeactivated(profile)) {
    return {
      ...DEACTIVATED_GATE_CONFIG,
      allowSignOut: false,
      hideMeta: true,
      hideButtons: true
    };
  }
  if (profile.status !== 'approved') {
    return {
      title: 'Access Restricted',
      message: 'Your account is deactivated, please contact with Us on kokulwarnilesh01@gmail.com',
      footerNote: '',
      allowSignOut: false,
      hideMeta: true,
      hideButtons: true,
      subtitle: 'Account deactivated'
    };
  }
  return null;
}

function showAuthGate(cfg) {
  const gate = document.getElementById('authGate');
  gate.classList.remove('hidden');
  gate.classList.add('flex');
  document.getElementById('appContent').classList.add('hidden');
  document.getElementById('bottomNav').classList.add('hidden');
  document.getElementById('signOutBtn')?.classList.toggle('hidden', !cfg.allowSignOut);
  document.getElementById('headerSubtitle').textContent = cfg.subtitle || 'Sign in required';

  document.getElementById('gateIcon').innerHTML = BRAND_SVG_MARK;
  document.getElementById('gateTitle').textContent = cfg.title;
  const gateMsgEl = document.getElementById('gateMessage'); gateMsgEl.classList.add('whitespace-pre-line'); gateMsgEl.textContent = cfg.message;

  const meta = document.getElementById('gateMeta');
  if (currentAuthUser && !cfg.hideMeta) {
    meta.classList.remove('hidden');
    meta.textContent = `${currentAuthUser.displayName || 'User'} · ${currentAuthUser.email}`;
  } else {
    meta.classList.add('hidden');
  }

  const actions = document.getElementById('gateActions');
  const signInBtn = document.getElementById('googleSignInBtn');
  const gateSignOutBtn = document.getElementById('gateSignOutBtn');
  const hideButtons = Boolean(cfg.hideButtons);

  signInBtn.classList.toggle('hidden', hideButtons || Boolean(currentAuthUser));
  gateSignOutBtn.classList.toggle('hidden', hideButtons || Boolean(!currentAuthUser || cfg.hideMeta || !cfg.allowSignOut));
  actions.classList.toggle('hidden', signInBtn.classList.contains('hidden') && gateSignOutBtn.classList.contains('hidden'));

  const footerNote = document.getElementById('gateFooterNote');
  if (cfg.footerNote) {
    footerNote.textContent = cfg.footerNote;
    footerNote.classList.remove('hidden');
  } else {
    footerNote.textContent = '';
    footerNote.classList.add('hidden');
  }

  window.scrollTo({ top: 0 });
}

function showAppShell() {
  const gate = document.getElementById('authGate');
  gate.classList.add('hidden');
  gate.classList.remove('flex');
  document.getElementById('appContent').classList.remove('hidden');
  document.getElementById('bottomNav').classList.remove('hidden');
  document.getElementById('signOutBtn')?.classList.remove('hidden');

  const adminBtn = document.getElementById('adminNavBtn');
  const navGrid = document.getElementById('navGrid');
  if (isAdminUser) {
    adminBtn.style.display = 'flex';
    navGrid.className = 'grid grid-cols-5 h-16 items-stretch';
  } else {
    adminBtn.style.display = 'none';
    navGrid.className = 'grid grid-cols-4 h-16 items-stretch';
    if (currentTab === 'admin') currentTab = 'today';
  }
  render();
}

function cleanupListeners() {
  listenerSessionId++;
  if (unsubProfile) { unsubProfile(); unsubProfile = null; }
  listenerUid = null;
  sessionHadProfile = false;
  initialCloudPullDone = false;
}

function isTaskScheduled(task, dateStr, isHoliday) {
  if (task.deleted) return false;
  if (task.enabled === false) return false;
  const dObj = parseDateStr(dateStr);
  const dow = dObj.getDay();
  if (isHoliday) {
    if (task.skipOnHoliday) return false;
    if (task.onlyOnHoliday) return true;
  } else if (task.onlyOnHoliday) {
    return false;
  }
  const rec = task.recurrence || { type: 'daily' };
  if (rec.type === 'daily') return true;
  if (rec.type === 'days') return Array.isArray(rec.days) && rec.days.includes(dow);
  if (rec.type === 'interval') {
    const gapDays = Math.max(1, parseInt(rec.interval, 10) || 1);
    const step = gapDays + 1;
    const anchor = rec.anchor || dateStr;
    const diff = daysBetween(anchor, dateStr);
    if (diff < 0) return false;
    return diff % step === 0;
  }
  if (rec.type === 'monthday') {
    const targetDay = Math.min(31, Math.max(1, parseInt(rec.dayOfMonth, 10) || 1));
    const daysInMonth = new Date(dObj.getFullYear(), dObj.getMonth() + 1, 0).getDate();
    const effectiveDay = Math.min(targetDay, daysInMonth);
    return dObj.getDate() === effectiveDay;
  }
  return true;
}

function getRecurrenceLabel(task) {
  const rec = task.recurrence || { type: 'daily' };
  let label = 'Daily';
  if (rec.type === 'days') {
    const days = (rec.days || []).slice().sort((a, b) => a - b);
    if (days.length === 7) label = 'Daily';
    else if (days.length === 1) label = `Every ${DAY_NAMES[days[0]]}`;
    else if (days.join(',') === '1,2,3,4,5,6') label = 'Mon–Sat';
    else if (days.join(',') === '1,2,3,4,5') label = 'Weekdays';
    else label = days.map(d => DAY_NAMES[d]).join('/');
  } else if (rec.type === 'interval') {
    label = Number(rec.interval) === 1 ? 'Every 1 Day Gap' : `Every ${rec.interval} Days Gap`;
  } else if (rec.type === 'monthday') {
    const d = Math.min(31, Math.max(1, parseInt(rec.dayOfMonth, 10) || 1));
    label = `Monthly · Day ${d}`;
  }
  return label;
}

function computeMetricsFromState(targetState, dateStr) {
  const dayRec = targetState.dailyProgress?.[dateStr] || { isHoliday: false, ratings: {} };
  const isHoliday = Boolean(dayRec.isHoliday);
  const ratings = dayRec.ratings || {};
  const scheduled = (targetState.tasks || []).filter(t => isTaskScheduled(t, dateStr, isHoliday));
  const total = scheduled.reduce((s, t) => s + Number(t.points || 0), 0);
  const earned = scheduled.reduce((s, t) => {
    const r = Number(ratings[t.id] || 0);
    return s + (r > 0 ? Number(t.points || 0) * r : 0);
  }, 0);
  const items = scheduled.map(t => {
    const r = Number(ratings[t.id] || 0);
    const done = r > 0;
    return { ...t, done, rating: r, earned: done ? +(Number(t.points || 0) * r).toFixed(2) : 0 };
  });
  const score = total > 0 ? (earned / total) * 100 : 0;
  return { dateStr, isHoliday, total: +total.toFixed(2), earned: +earned.toFixed(2), score, doneCount: items.filter(i => i.done).length, items };
}

function computeMetrics(dateStr) {
  return computeMetricsFromState(state, dateStr);
}

function isSlotActiveNow(slot, nowDate = new Date()) {
  if (!slot || !slot.label) return false;
  const range = parseSlotRange(slot.label);
  if (!range) return false;
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (range.endMin > range.startMin) {
    return nowMin >= range.startMin && nowMin < range.endMin;
  }
  return nowMin >= range.startMin || nowMin < range.endMin;
}

function renderModularCheckboxHtml(done, muted = false) {
  return `
    <div class="mt-0.5 h-5 w-5 rounded-md border-2 flex items-center justify-center shrink-0 ${done ? 'bg-emerald-500 border-emerald-500 check-pop' : (muted ? 'border-slate-700 bg-slate-900' : 'border-slate-600 bg-slate-950')}">
      ${done ? '<svg class="w-3.5 h-3.5 text-slate-950" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>' : ''}
    </div>`;
}

function renderSlotGroupedDayItemsHtml(items, timeSlots = [], dayTotal = 0) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<p class="text-xs text-slate-500 text-center py-4">No tasks recorded for this day.</p>';
  }
  const slotList = Array.isArray(timeSlots) ? timeSlots : [];
  const slotMapById = new Map();
  const slotMapByName = new Map();
  slotList.forEach(s => {
    if (!s) return;
    slotMapById.set(s.id, s);
    slotMapByName.set(`${s.label} — ${s.category}`, s);
  });

  const computedTotal = Number(dayTotal) > 0
    ? Number(dayTotal)
    : items.reduce((s, x) => s + Number(x.points || 0), 0);

  const groups = {};
  items.forEach(i => {
    const matchedSlot = (i.slotId && slotMapById.get(i.slotId))
      || (i.slotName && slotMapByName.get(i.slotName))
      || null;
    const slotLabel = matchedSlot
      ? `${matchedSlot.label} — ${matchedSlot.category}`
      : (i.slotName || 'Unassigned');
    const key = matchedSlot ? matchedSlot.id : slotLabel;
    const range = parseSlotRange(String(slotLabel).split('—')[0].trim());
    const order = matchedSlot && typeof matchedSlot.order === 'number'
      ? matchedSlot.order
      : (range ? range.startMin : 999);
    if (!groups[key]) {
      groups[key] = { slotLabel, order, tasks: [] };
    }
    groups[key].tasks.push(i);
  });

  const sortedGroups = Object.values(groups).sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return String(a.slotLabel).localeCompare(String(b.slotLabel));
  });

  return sortedGroups.map(group => {
    const gDone = group.tasks.filter(t => t.done).length;
    const gTotalPts = group.tasks.reduce((s, t) => s + Number(t.points || 0), 0);
    const gEarnedPts = group.tasks.reduce((s, t) => s + (t.done ? Number(t.earned || 0) : 0), 0);
    const gTotalImpact = computedTotal > 0
      ? group.tasks.reduce((s, t) => s + (Number(t.points || 0) / computedTotal) * 100, 0)
      : 0;
    const gEarnedImpact = computedTotal > 0
      ? group.tasks.reduce((s, t) => s + (t.done ? (Number(t.earned || 0) / computedTotal) * 100 : 0), 0)
      : 0;
    const allDone = gDone === group.tasks.length && group.tasks.length > 0;

    return `
    <section class="rounded-2xl bg-slate-950/70 border border-slate-800 overflow-hidden">
      <div class="flex items-start justify-between gap-2 px-3 py-2.5 bg-slate-800/60 border-b border-slate-800">
        <div class="flex-1 min-w-0">
          <h4 class="text-[11px] font-bold tracking-wide text-slate-100 break-words leading-snug">${esc(group.slotLabel)}</h4>
          <p class="text-[10px] text-slate-400 mt-0.5">${gDone}/${group.tasks.length} done · ${+gEarnedPts.toFixed(2)}/${+gTotalPts.toFixed(2)} pts · ${gEarnedImpact.toFixed(1)}%/${gTotalImpact.toFixed(1)}% impact</p>
        </div>
        ${allDone ? '<span class="rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-2 py-0.5 text-[9px] font-bold shrink-0 mt-0.5">DONE</span>' : ''}
      </div>
      <div class="divide-y divide-slate-800/70">
        ${group.tasks.map(i => {
          const pts = +Number(i.points || 0).toFixed(2);
          const earned = +Number(i.earned || 0).toFixed(2);
          const maxImpact = computedTotal > 0
            ? ((Number(i.points || 0) / computedTotal) * 100).toFixed(1)
            : '0.0';
          const earnedImpact = computedTotal > 0 && i.done
            ? ((Number(i.earned || 0) / computedTotal) * 100).toFixed(1)
            : '0.0';
          return `
          <div class="flex items-start gap-2.5 px-3 py-2.5 text-xs">
            ${renderModularCheckboxHtml(i.done, !i.done)}
            <div class="flex-1 min-w-0">
              <p class="break-words leading-snug font-medium ${i.done ? 'text-slate-200' : 'text-slate-500'}">${esc(i.title)}</p>
              <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span class="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-emerald-400">${earned}/${pts} pts</span>
                <span class="rounded-md bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[10px] font-bold text-sky-300">${i.done ? `${earnedImpact}%/${maxImpact}% impact` : `${maxImpact}% impact`}</span>
                ${i.done && Number(i.rating || 0) > 0 ? `<span class="rounded-md border px-2 py-0.5 text-[10px] font-bold ${getSatisfactionBadgeClasses(i.rating)}">${Math.round(Number(i.rating) * 100)}% sat.</span>` : ''}
              </div>
            </div>
          </div>`;
        }).join('')}
      </div>
    </section>`;
  }).join('');
}

function lockPastDays() {
  const today = toLocalDateStr();
  let changed = false;
  Object.keys(state.dailyProgress).forEach(ds => {
    if (ds < today && !state.history[ds]) {
      const m = computeMetrics(ds);
      state.history[ds] = {
        date: ds, isHoliday: m.isHoliday, total: m.total, earned: m.earned, score: +m.score.toFixed(1),
        items: m.items.map(i => ({ id: i.id, title: i.title, slotName: i.slotName || '', points: i.points, done: i.done, rating: i.rating, earned: i.earned }))
      };
      delete state.dailyProgress[ds];
      changed = true;
    }
  });
  if (state.lastOpenedDate !== today) { state.lastOpenedDate = today; changed = true; ensureTodayCollapsedState(currentAuthUser?.uid); }
  if (changed && currentAuthUser) {
    state.updatedAt = Date.now();
    saveCachedState(currentAuthUser.uid, state);
    setPendingSync(currentAuthUser.uid, true);
  }
}

// Local-only save. Auto-sync has been completely removed.
// Cloud upload happens ONLY when the user clicks "Sync Now" (device -> cloud).
function saveState() {
  if (!currentAuthUser) return;
  const now = Date.now();
  const clean = sanitizeState({ ...state, updatedAt: now });
  state = clean;
  saveCachedState(currentAuthUser.uid, clean);
  setPendingSync(currentAuthUser.uid, true);

  if (isQuotaBlocked(currentAuthUser.uid)) {
    setSyncBadge(false, 'Quota limit');
  } else if (!navigator.onLine) {
    setSyncBadge(false, 'Offline');
  } else {
    setSyncBadge(true, 'Online');
  }
}

function mergeByIdUpdatedAt(localArr = [], cloudArr = []) {
  const map = new Map();
  cloudArr.forEach(item => { if (item && item.id) map.set(item.id, { ...item }); });
  localArr.forEach(item => {
    if (!item || !item.id) return;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, { ...item });
      return;
    }
    const lTs = Math.max(toMs(item.updatedAt), item.deleted ? toMs(item.deletedAt) : 0);
    const cTs = Math.max(toMs(prev.updatedAt), prev.deleted ? toMs(prev.deletedAt) : 0);
    if (lTs > cTs) map.set(item.id, { ...item });
    else if (cTs > lTs) map.set(item.id, { ...prev });
    else map.set(item.id, item.deleted ? { ...item } : { ...prev });
  });
  return Array.from(map.values());
}

function mergeCloudAndLocalState(localSt, cloudSt) {
  const l = sanitizeState(localSt);
  const c = sanitizeState(cloudSt);
  const mergedDays = { ...(c.dailyProgress || {}) };
  Object.keys(l.dailyProgress || {}).forEach(ds => {
    const ld = l.dailyProgress[ds];
    const cd = mergedDays[ds];
    if (!cd) {
      mergedDays[ds] = ld;
      return;
    }
    const lRatings = ld.ratings || {};
    const cRatings = cd.ratings || {};
    const lRts = ld.ratingTimestamps || {};
    const cRts = cd.ratingTimestamps || {};
    const allTaskIds = new Set([...Object.keys(cRatings), ...Object.keys(lRatings)]);
    const mergedRatings = {};
    const mergedRts = {};
    allTaskIds.forEach(tid => {
      const hasL = Object.prototype.hasOwnProperty.call(lRatings, tid);
      const hasC = Object.prototype.hasOwnProperty.call(cRatings, tid);
      if (hasL && !hasC) {
        mergedRatings[tid] = lRatings[tid];
        mergedRts[tid] = toMs(lRts[tid]) || toMs(ld.updatedAt);
      } else if (!hasL && hasC) {
        mergedRatings[tid] = cRatings[tid];
        mergedRts[tid] = toMs(cRts[tid]) || toMs(cd.updatedAt);
      } else {
        const lt = toMs(lRts[tid]) || toMs(ld.updatedAt);
        const ct = toMs(cRts[tid]) || toMs(cd.updatedAt);
        if (lt >= ct) {
          mergedRatings[tid] = lRatings[tid];
          mergedRts[tid] = lt;
        } else {
          mergedRatings[tid] = cRatings[tid];
          mergedRts[tid] = ct;
        }
      }
    });
    mergedDays[ds] = {
      ...cd,
      ...ld,
      ratings: mergedRatings,
      ratingTimestamps: mergedRts,
      updatedAt: Math.max(toMs(ld.updatedAt), toMs(cd.updatedAt), Date.now())
    };
  });
  const mergedHistory = { ...(c.history || {}), ...(l.history || {}) };
  return {
    timeSlots: mergeByIdUpdatedAt(l.timeSlots, c.timeSlots).sort((a, b) => (a.order || 99) - (b.order || 99)),
    tasks: mergeByIdUpdatedAt(l.tasks, c.tasks),
    dailyProgress: mergedDays,
    history: mergedHistory,
    lastOpenedDate: l.lastOpenedDate || c.lastOpenedDate || toLocalDateStr(),
    updatedAt: Math.max(toMs(l.updatedAt), toMs(c.updatedAt), Date.now())
  };
}

async function syncFromCloudIfNewer(reason = 'resume') {
  if (!currentAuthUser || !navigator.onLine || resumeSyncInFlight) return false;
  if (isQuotaBlocked(currentAuthUser.uid)) return false;
  if (getAccessBlockReason(currentProfile)) return false;

  resumeSyncInFlight = true;
  try {
    const uidCurrent = currentAuthUser.uid;
    const trackerRef = doc(db, 'users', uidCurrent, 'data', 'tracker');
    const snap = await getDocFromServer(trackerRef);
    if (!snap.exists()) return false;

    const cloudData = snap.data();
    const cloudMs = toMs(cloudData?.updatedAt);
    const localSyncMs = loadLastSyncMs(uidCurrent);
    const pending = hasPendingSync(uidCurrent);

    if (!pending && cloudMs > localSyncMs) {
      state = sanitizeState(cloudData);
      saveCachedState(uidCurrent, state);
      lockPastDays();
      setPendingSync(uidCurrent, false);
      saveLastSyncMs(uidCurrent, cloudMs);
      recordLastSync(uidCurrent, new Date(cloudMs));
      setSyncBadge(true, 'Online');
      if (document.getElementById('modalOverlay').classList.contains('hidden')) render();
      if (reason === 'manual') showToast('Synced latest data from cloud');
      return true;
    }

    if (pending && cloudMs > localSyncMs) {
      const merged = mergeCloudAndLocalState(state, cloudData);
      state = merged;
      saveCachedState(uidCurrent, state);
      lockPastDays();
      await setDoc(trackerRef, {
        ...buildCloudPayload(state, isAdminUser),
        updatedAt: serverTimestamp()
      });
      const nowMs = Date.now();
      setPendingSync(uidCurrent, false);
      saveLastSyncMs(uidCurrent, nowMs);
      recordLastSync(uidCurrent, new Date(nowMs));
      setSyncBadge(true, 'Online');
      if (document.getElementById('modalOverlay').classList.contains('hidden')) render();
      if (reason === 'manual') showToast('Merged & uploaded latest data');
      return true;
    }
    return false;
  } catch (err) {
    if (err?.code === 'resource-exhausted') setQuotaBlocked(currentAuthUser.uid);
    return false;
  } finally {
    resumeSyncInFlight = false;
  }
}

// Upload current device data to Firestore; if cloud is newer and this device has
// no unsynced changes, pull cloud first so a stale device cannot overwrite newer cloud data.
async function manualSyncNow() {
  if (!currentAuthUser) {
    showToast('Not signed in');
    return;
  }

  if (!navigator.onLine) {
    setSyncBadge(false, 'Offline');
    showToast('No internet — saved locally');
    return;
  }

  if (isQuotaBlocked(currentAuthUser.uid)) {
    setSyncBadge(false, 'Quota limit');
    showToast(QUOTA_LIMIT_MESSAGE);
    if (currentTab === 'today') render();
    return;
  }

  setSyncBadge(true, 'Syncing...');
  try {
    const uidCurrent = currentAuthUser.uid;
    const trackerRef = doc(db, 'users', uidCurrent, 'data', 'tracker');
    const pending = hasPendingSync(uidCurrent);
    const localSyncMs = loadLastSyncMs(uidCurrent);
    let payload = sanitizeState(state);

    if (!pending) {
      const pulled = await syncFromCloudIfNewer('manual');
      if (pulled) return;
    }

    try {
      const snap = await getDocFromServer(trackerRef);
      if (snap.exists()) {
        const cloudData = snap.data();
        const cloudMs = toMs(cloudData?.updatedAt);
        if (!pending && cloudMs > localSyncMs) {
          payload = sanitizeState(cloudData);
          state = payload;
          saveCachedState(uidCurrent, payload);
          lockPastDays();
          setPendingSync(uidCurrent, false);
          saveLastSyncMs(uidCurrent, cloudMs || Date.now());
          recordLastSync(uidCurrent, cloudMs ? new Date(cloudMs) : new Date());
          setSyncBadge(true, 'Online');
          if (currentTab === 'today' || currentTab === 'backup') render();
          showToast('Synced latest data from cloud');
          return;
        }
        if (pending && cloudMs > localSyncMs) {
          payload = mergeCloudAndLocalState(payload, cloudData);
        }
      }
    } catch {}

    const nowDate = new Date();
    const nowMs = nowDate.getTime();
    payload = sanitizeState({ ...payload, updatedAt: nowMs });
    state = payload;
    saveCachedState(uidCurrent, payload);

    await setDoc(
      trackerRef,
      { ...buildCloudPayload(payload, isAdminUser), updatedAt: serverTimestamp() }
    );
    let syncedMs = nowMs;
    try {
      const verifySnap = await getDocFromServer(trackerRef);
      if (verifySnap.exists()) {
        const sMs = toMs(verifySnap.data()?.updatedAt);
        if (sMs > syncedMs) syncedMs = sMs;
      }
    } catch {}
    clearQuotaBlocked(uidCurrent);
    setPendingSync(uidCurrent, false);
    saveLastSyncMs(uidCurrent, syncedMs);
    recordLastSync(uidCurrent, new Date(syncedMs));
    setSyncBadge(true, 'Online');
    if (currentTab === 'today' || currentTab === 'backup') render();
    showToast('Uploaded to cloud successfully');
  } catch (err) {
    const code = err?.code || 'unknown';
    if (code === 'resource-exhausted') {
      setQuotaBlocked(currentAuthUser.uid);
      showToast(QUOTA_LIMIT_MESSAGE);
    } else if (code === 'permission-denied') {
      setSyncBadge(false, 'Offline');
      showToast('Permission denied — check Firestore Rules');
    } else {
      setSyncBadge(false, 'Offline');
      showToast(`Upload failed (${code})`);
    }
  }
}

// Smart login/open sync:
// - If no local unsynced changes and cloud is newer (or no local cache), pull cloud.
// - If local has offline edits AND cloud also changed, auto-merge per item/day and push.
async function pullCloudOnceIfNoLocalCache(user, mySessionId) {
  if (initialCloudPullDone) return;
  initialCloudPullDone = true;
  if (!navigator.onLine || isQuotaBlocked(user.uid)) return;
  try {
    const trackerRef = doc(db, 'users', user.uid, 'data', 'tracker');
    const tSnap = await getDocFromServer(trackerRef);
    if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
    if (!tSnap.exists()) return;

    const cloudData = tSnap.data();
    const cloudMs = toMs(cloudData?.updatedAt);
    const localSyncMs = loadLastSyncMs(user.uid);
    const pending = hasPendingSync(user.uid);

    if (!pending && (!hasLocalCache(user.uid) || cloudMs > localSyncMs)) {
      state = sanitizeState(cloudData);
      saveCachedState(user.uid, state);
      lockPastDays();
      setPendingSync(user.uid, false);
      saveLastSyncMs(user.uid, cloudMs || Date.now());
      recordLastSync(user.uid, cloudMs ? new Date(cloudMs) : new Date());
      if (document.getElementById('modalOverlay').classList.contains('hidden')) render();
      return;
    }

    if (pending && cloudMs > localSyncMs) {
      const merged = mergeCloudAndLocalState(state, cloudData);
      state = merged;
      saveCachedState(user.uid, state);
      lockPastDays();
      await setDoc(trackerRef, { ...buildCloudPayload(state, isAdminUser), updatedAt: serverTimestamp() });
      setPendingSync(user.uid, false);
      const nowMs = Date.now();
      saveLastSyncMs(user.uid, nowMs);
      recordLastSync(user.uid, new Date(nowMs));
      if (document.getElementById('modalOverlay').classList.contains('hidden')) render();
      showToast('Offline & cloud changes merged');
    }
  } catch (err) {
    if (err?.code === 'resource-exhausted') setQuotaBlocked(user.uid);
  }
}

async function fetchAdminUsers(showToastMsg = false) {
  if (!isAdminUser || !navigator.onLine) {
    if (showToastMsg) showToast('Connect to internet to refresh users');
    return;
  }
  if (isQuotaBlocked(currentAuthUser?.uid)) {
    if (showToastMsg) showToast(QUOTA_LIMIT_MESSAGE);
    return;
  }
  try {
    const qSnap = await getDocs(collection(db, 'users'));
    adminUsers = qSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    adminLoadedOnce = true;
    if (currentTab === 'admin') render();
    if (showToastMsg) {
      const lists = getAdminTabLists(adminUsers);
      showToast(`Loaded ${lists.pending.length} pending, ${lists.allUsers.length} user(s)`);
    }
  } catch (err) {
    if (err?.code === 'resource-exhausted') setQuotaBlocked(currentAuthUser?.uid);
    if (showToastMsg) showToast(err?.code === 'resource-exhausted' ? QUOTA_LIMIT_MESSAGE : 'Could not load users');
  }
}

function getAdminTabLists(rawUsers) {
  const byEmail = new Map();
  (rawUsers || []).forEach(u => {
    const key = normalizeEmail(u.email) || `uid:${u.id}`;
    if (!byEmail.has(key)) byEmail.set(key, []);
    byEmail.get(key).push(u);
  });

  const pending = [];
  const allUsers = [];
  const duplicateDocs = [];

  byEmail.forEach((docs) => {
    const sorted = docs.slice().sort((a, b) => getDocTimestampMs(b) - getDocTimestampMs(a));
    const adminDoc = sorted.find(d => isAdminEmail(d.email));
    if (adminDoc) {
      allUsers.push(adminDoc);
      sorted.forEach(d => { if (d.id !== adminDoc.id) duplicateDocs.push(d); });
      return;
    }

    const approvedDoc = sorted.find(d => d.status === 'approved');
    if (approvedDoc) {
      allUsers.push(approvedDoc);
      sorted.forEach(d => { if (d.id !== approvedDoc.id) duplicateDocs.push(d); });
      return;
    }

    const deactivatedDoc = sorted.find(d => isUserDeactivated(d));
    if (deactivatedDoc) {
      allUsers.push(deactivatedDoc);
      sorted.forEach(d => { if (d.id !== deactivatedDoc.id) duplicateDocs.push(d); });
      return;
    }

    const pendingDocs = sorted.filter(d => d.status === 'pending');
    if (pendingDocs.length > 0) {
      pending.push(pendingDocs[0]);
      pendingDocs.slice(1).forEach(d => duplicateDocs.push(d));
    }
  });

  pending.sort((a, b) => getDocTimestampMs(b) - getDocTimestampMs(a));
  allUsers.sort((a, b) => {
    const rank = (u) => {
      if (isAdminEmail(u.email)) return 0;
      if (u.status === 'approved') return 1;
      return 2;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    return normalizeEmail(a.email).localeCompare(normalizeEmail(b.email));
  });

  return { pending, allUsers, duplicateDocs };
}

async function handleVerifiedProfile(user, profileData, mySessionId) {
  if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
  sessionHadProfile = true;
  currentProfile = profileData;
  isAdminUser = isAdminEmail(user.email);

  const block = getAccessBlockReason(currentProfile);
  if (block) {
    setSyncBadge(false, currentProfile.status === 'pending' ? 'Pending' : 'Locked');
    if (isUserDeactivated(currentProfile)) {
      forcedDeactivatedNotice = true;
      cleanupListeners();
      currentProfile = null;
      await signOut(auth).catch(() => {});
      showAuthGate(DEACTIVATED_GATE_CONFIG);
      return;
    }
    showAuthGate(block);
    return;
  }

  forcedDeactivatedNotice = false;
  if (navigator.onLine && shouldPingLogin(user.uid)) {
    markLoginPinged(user.uid);
    updateDoc(doc(db, 'users', user.uid), {
      lastLoginAt: serverTimestamp(),
      name: user.displayName || currentProfile.name || 'User',
      photoURL: user.photoURL || currentProfile.photoURL || ''
    }).catch(() => {});
  }

  setSyncBadge(navigator.onLine, isQuotaBlocked(user.uid) ? 'Quota limit' : (navigator.onLine ? 'Online' : 'Offline'));
  showAppShell();
  pullCloudOnceIfNoLocalCache(user, mySessionId);
}

async function createInitialUserProfile(user, mySessionId) {
  if (!navigator.onLine) {
    showAuthGate({
      title: 'Offline — First Login Needs Internet',
      message: 'Connect once to register for Admin approval.',
      footerNote: '',
      allowSignOut: true,
      subtitle: 'Offline'
    });
    return;
  }
  const initialStatus = isAdminEmail(user.email) ? 'approved' : 'pending';
  const payload = {
    uid: user.uid,
    name: user.displayName || 'User',
    email: normalizeEmail(user.email),
    photoURL: user.photoURL || '',
    status: initialStatus,
    disabledUntil: null,
    createdAt: serverTimestamp(),
    lastLoginAt: serverTimestamp()
  };
  try {
    await setDoc(doc(db, 'users', user.uid), payload);
    if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
    markLoginPinged(user.uid);
    sessionHadProfile = true;
    await handleVerifiedProfile(user, { id: user.uid, ...payload }, mySessionId);
  } catch (err) {
    if (err?.code === 'resource-exhausted') setQuotaBlocked(user.uid);
  }
}

async function startUserListeners(user) {
  if (listenerUid === user.uid && unsubProfile) return;
  cleanupListeners();
  listenerUid = user.uid;
  const mySessionId = listenerSessionId;

  const hadLocalOnStart = hasLocalCache(user.uid);
  state = loadCachedState(user.uid);
  collapsedSlots = loadCollapsedSlots(user.uid);
  lastSyncedAt = loadLastSyncedAt(user.uid);
  if (hadLocalOnStart) lockPastDays();
  isAdminUser = isAdminEmail(user.email);

  if (isQuotaBlocked(user.uid)) {
    setSyncBadge(false, 'Quota limit');
    if (isAdminUser || hasLocalCache(user.uid)) {
      currentProfile = currentProfile || { email: user.email, status: isAdminUser ? 'approved' : 'pending' };
      showAppShell();
    } else {
      showAuthGate({
        title: 'Daily Data Limit Exceeded',
        message: QUOTA_LIMIT_MESSAGE,
        footerNote: '',
        allowSignOut: true,
        subtitle: 'Quota limit'
      });
    }
    return;
  }

  const userRef = doc(db, 'users', user.uid);

  if (navigator.onLine) {
    showAuthGate({
      title: 'Checking account...',
      message: 'Verifying your account status. Please wait a moment.',
      footerNote: '',
      allowSignOut: false,
      hideMeta: true,
      hideButtons: true,
      subtitle: 'Verifying...'
    });
    try {
      const serverSnap = await getDocFromServer(userRef);
      if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
      if (!serverSnap.exists()) {
        await createInitialUserProfile(user, mySessionId);
      } else {
        await handleVerifiedProfile(user, { id: serverSnap.id, ...serverSnap.data() }, mySessionId);
      }
    } catch (err) {
      if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
      if (err?.code === 'resource-exhausted') {
        setQuotaBlocked(user.uid);
        if (isAdminUser || hasLocalCache(user.uid)) {
          currentProfile = { email: user.email, status: isAdminUser ? 'approved' : 'pending' };
          showAppShell();
        }
        return;
      }
      setSyncBadge(false, 'Offline');
    }
  } else {
    try {
      const cachedSnap = await getDoc(userRef);
      if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
      if (cachedSnap.exists()) {
        await handleVerifiedProfile(user, { id: cachedSnap.id, ...cachedSnap.data() }, mySessionId);
      } else {
        showAuthGate({
          title: 'Offline — First Login Needs Internet',
          message: 'Connect once to register for Admin approval.',
          footerNote: '',
          allowSignOut: true,
          subtitle: 'Offline'
        });
      }
    } catch {
      if (isAdminUser || hasLocalCache(user.uid)) {
        currentProfile = { email: user.email, status: 'approved' };
        showAppShell();
      } else {
        showAuthGate({
          title: 'Offline',
          message: 'Connect to the internet to verify your account.',
          footerNote: '',
          allowSignOut: true,
          subtitle: 'Offline'
        });
      }
    }
  }

  if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;

  unsubProfile = onSnapshot(userRef, { includeMetadataChanges: true }, async (snap) => {
    if (mySessionId !== listenerSessionId || currentAuthUser?.uid !== user.uid) return;
    if (snap.metadata.fromCache && navigator.onLine) return;

    if (!snap.exists()) {
      if (sessionHadProfile) {
        forcedDeactivatedNotice = false;
        cleanupListeners();
        currentProfile = null;
        await signOut(auth).catch(() => {});
        showAuthGate(SIGN_IN_GATE_CONFIG);
      } else if (navigator.onLine) {
        await createInitialUserProfile(user, mySessionId);
      }
      return;
    }

    await handleVerifiedProfile(user, { id: snap.id, ...snap.data() }, mySessionId);
  }, (err) => {
    if (mySessionId !== listenerSessionId) return;
    if (err?.code === 'resource-exhausted') setQuotaBlocked(user.uid);
    else setSyncBadge(false, 'Offline');
    if (isAdminUser) showAppShell();
  });
}

function calculateStreak() {
  let streak = 0;
  const today = toLocalDateStr();
  if (computeMetrics(today).score >= 80) streak++;
  const cursor = new Date();
  cursor.setDate(cursor.getDate() - 1);
  for (let i = 0; i < 365; i++) {
    const ds = toLocalDateStr(cursor);
    if (state.history[ds]?.score >= 80) { streak++; cursor.setDate(cursor.getDate() - 1); }
    else break;
  }
  return streak;
}

function getScoreBadgeClasses(pct) {
  const val = Number(pct || 0);
  if (val > 75) return 'bg-emerald-500/20 border-emerald-500/60 text-emerald-900';
  if (val > 50) return 'bg-sky-500/15 border-sky-500/50 text-sky-900';
  if (val > 25) return 'bg-amber-500/15 border-amber-500/50 text-amber-900';
  return 'bg-rose-500/15 border-rose-500/50 text-rose-900';
}

function getSatisfactionBadgeClasses(rating) {
  const pct = Math.round(Number(rating || 0) * 100);
  if (pct >= 100) return 'bg-emerald-500/20 border-emerald-500/60 text-emerald-900';
  if (pct >= 75) return 'bg-sky-500/15 border-sky-500/50 text-sky-900';
  if (pct >= 50) return 'bg-amber-500/15 border-amber-500/50 text-amber-900';
  return 'bg-rose-500/15 border-rose-500/50 text-rose-900';
}

function render() {
  if (!currentAuthUser || getAccessBlockReason(currentProfile)) return;

  const prettyDate = new Date().toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
  });
  document.getElementById('headerSubtitle').textContent = prettyDate;

  document.querySelectorAll('.nav-btn').forEach(btn => {
    const isActive = btn.dataset.tab === currentTab;
    btn.classList.toggle('text-emerald-400', isActive);
    btn.classList.toggle('text-slate-400', !isActive);
  });

  const container = document.getElementById('appContent');
  if (currentTab === 'today') container.innerHTML = renderTodayTab();
  else if (currentTab === 'calendar') container.innerHTML = renderCalendarTab();
  else if (currentTab === 'tasks') container.innerHTML = renderTasksTab();
  else if (currentTab === 'backup') container.innerHTML = renderBackupTab();
  else if (currentTab === 'admin' && isAdminUser) container.innerHTML = renderAdminTab();

  if (pendingTabAnimation) {
    pendingTabAnimation = false;
    container.classList.remove('dst-tab-enter');
    void container.offsetWidth;
    container.classList.add('dst-tab-enter');
  }

  bindTabEvents();
  syncHeaderHeightVar();
  if (currentTab === 'today') {
    runTodaySpeedometerAnimation();
  }
  lastCheckedTaskId = null;
}

function renderTodayTab() {
  const today = toLocalDateStr();
  const m = computeMetrics(today);
  ensureTodayCollapsedState(currentAuthUser?.uid);
  const targetScore = Math.max(0, Math.min(100, Number(m.score) || 0));
  const startScore = (lastRenderedProgress.initialized && lastRenderedProgress.date === today && !lastRenderedProgress.isHoliday)
    ? lastRenderedProgress.score
    : 0;
  const initScore = m.isHoliday ? 0 : startScore;
  const pctRounded = initScore.toFixed(1);
  const radius = 38;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (initScore / 100) * circ;
  const syncDisplay = lastSyncedAt || loadLastSyncedAt(currentAuthUser?.uid || '') || 'Not synced yet';
  const pendingFlag = currentAuthUser ? hasPendingSync(currentAuthUser.uid) : false;
  const quotaBannerActive = isQuotaBlocked(currentAuthUser?.uid);

  const groups = {};
  m.items.forEach(t => {
    if (todayFilter === 'remaining' && t.done) return;
    if (todayFilter === 'done' && !t.done) return;
    const slot = state.timeSlots.find(s => s.id === t.slotId);
    const key = t.slotId || 'other';
    if (!groups[key]) {
      groups[key] = {
        slotId: key,
        slotLabel: slot ? `${slot.label} — ${slot.category}` : (t.slotName || 'Unassigned'),
        order: slot ? slot.order : 999,
        tasks: []
      };
    }
    groups[key].tasks.push(t);
  });
  const sortedGroups = Object.values(groups).sort((a, b) => a.order - b.order);

  let html = `
  ${quotaBannerActive ? `
    <div class="rounded-2xl bg-amber-500/15 border border-amber-500/40 px-4 py-3 text-xs text-amber-100 leading-relaxed">
      <strong>Data Limit Notice:</strong> ${esc(QUOTA_LIMIT_MESSAGE)}
    </div>
  ` : ''}

  <div class="dst-sticky-controls space-y-2.5">
  <section class="rounded-3xl bg-gradient-to-br from-slate-900 to-slate-800/80 border border-slate-700/70 p-4 shadow-xl">
    <div class="flex items-center gap-4">
      <div class="relative h-24 w-24 shrink-0">
        <svg class="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
          <circle class="progress-ring-track" cx="48" cy="48" r="${radius}" fill="none" stroke="#1e293b" stroke-width="8" />
          <circle id="todayProgressRing" data-target-score="${targetScore}" data-start-score="${initScore}" data-circ="${circ}" data-holiday="${m.isHoliday ? '1' : '0'}" data-date="${today}" cx="48" cy="48" r="${radius}" fill="none" stroke="${m.isHoliday ? '#6366f1' : '#10b981'}" stroke-width="8"
            stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${m.isHoliday ? circ : offset}" />
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center">
          <span id="todayRingPctText" class="text-xl font-extrabold text-white leading-none">${m.isHoliday ? '🏖️' : `${Math.round(initScore)}%`}</span>
          <span class="text-[10px] font-medium ${m.isHoliday ? 'text-indigo-800' : 'text-emerald-400'} mt-1">${m.isHoliday ? 'HOLIDAY' : 'TODAY'}</span>
        </div>
      </div>
      <div class="flex-1 min-w-0">
        <div class="flex items-baseline justify-between gap-2">
          <h2 class="text-sm font-semibold text-slate-200">${m.isHoliday ? 'Holiday Mode' : "Today's Progress"}</h2>
          <span id="todayScorePctText" class="text-xs font-bold ${m.isHoliday ? 'text-indigo-800' : 'text-emerald-400'}">${m.isHoliday ? 'Locked' : `${pctRounded}%`}</span>
        </div>
        <p class="text-xs text-slate-400 mt-1">
          <span class="font-semibold text-slate-100">${m.earned} / ${m.total} pts</span>
          · ${m.doneCount}/${m.items.length} tasks
        </p>
        <div class="progress-bar-track mt-2.5 h-2.5 w-full rounded-full bg-slate-950/80 overflow-hidden">
          <div id="todayProgressBar" class="h-full rounded-full ${m.isHoliday ? 'bg-indigo-500' : 'bg-gradient-to-r from-emerald-500 to-teal-400'}" style="width:${m.isHoliday ? 0 : initScore}%"></div>
        </div>
        <div class="mt-3 flex items-center justify-between gap-2.5">
          <button type="button" id="toggleHolidayBtn" class="flex-1 inline-flex items-center justify-center text-center rounded-2xl px-4 py-2 text-[11px] leading-tight font-semibold border transition-colors ${m.isHoliday ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-900' : 'bg-slate-950/60 border-slate-700 text-slate-300 hover:border-slate-500'}">
            <span>${m.isHoliday ? '🏖️ Holiday<br/>Mode ON' : 'Mark today<br/> as Holiday'}</span>
          </button>
          <span class="shrink-0 text-[10.5px] leading-tight text-right text-slate-500">All Progress get Saved<br/>in Calendar at Midnight</span>
        </div>
      </div>
    </div>
  </section>

  <div class="space-y-1.5">
    <div class="flex flex-nowrap items-center gap-1.5">
      ${['all', 'remaining', 'done'].map(f => `
        <button type="button" data-filter="${f}" class="filter-chip rounded-full px-2.5 py-1.5 text-[11px] font-semibold capitalize whitespace-nowrap border transition-colors ${todayFilter === f ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600'}">
          ${f === 'all' ? `All (${m.items.length})` : f === 'remaining' ? `Remaining (${m.items.length - m.doneCount})` : `Done (${m.doneCount})`}
        </button>
      `).join('')}
      <button type="button" id="syncNowBtn" class="ml-auto shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap border transition-colors ${pendingFlag ? 'bg-rose-500/15 border-rose-500/50 text-rose-900' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/15'}">
        <span>↻ Sync Now</span>
      </button>
    </div>
    <p class="text-[11px] text-slate-400 px-1">
      Last cloud sync (IST): <strong class="${pendingFlag ? 'text-rose-900' : 'text-emerald-300'}">${esc(syncDisplay)}</strong>${pendingFlag ? ' · <span class="text-rose-900 font-semibold">Unsynced changes Detected — tap Sync Now</span>' : ''}
    </p>
  </div>
  ${m.isHoliday ? `<div class="rounded-2xl bg-indigo-500/15 border border-indigo-500/40 px-4 py-2.5 text-xs text-indigo-900"><strong>Holiday Mode is ON:</strong> All tasks are locked.</div>` : ''}
  </div>
  `;

  if (sortedGroups.length === 0) {
    if (m.items.length === 0) {
      html += `<div class="rounded-3xl bg-slate-900/70 border border-slate-800 p-8 text-center"><p class="text-sm font-medium text-slate-300">No tasks scheduled yet.</p><p class="text-xs text-slate-500 mt-1">Go to the <strong class="text-emerald-400">Tasks</strong> tab to add a Time Slot and Task.</p></div>`;
    } else if (todayFilter === 'done') {
      html += `<div class="rounded-3xl bg-slate-900/70 border border-slate-800 p-8 text-center"><p class="text-sm font-medium text-slate-300">No tasks completed yet.</p><p class="text-xs text-slate-500 mt-1">Check off a task in <strong class="text-emerald-400">All</strong> or <strong class="text-emerald-400">Remaining</strong> to see it here.</p></div>`;
    } else {
      html += `<div class="rounded-3xl bg-slate-900/70 border border-slate-800 p-8 text-center"><p class="text-sm font-medium text-emerald-400">All tasks completed for today!</p><p class="text-xs text-slate-500 mt-1">Great job—nothing remaining.</p></div>`;
    }
  } else {
    sortedGroups.forEach(group => {
      const isCollapsed = isSlotCollapsed(group.slotId);
      const gDone = group.tasks.filter(t => t.done).length;
      const gTotalPts = group.tasks.reduce((s, t) => s + Number(t.points || 0), 0);
      const gEarnedPts = group.tasks.reduce((s, t) => s + (t.done ? Number(t.earned || 0) : 0), 0);
      const gTotalImpact = m.total > 0 ? group.tasks.reduce((s, t) => s + (Number(t.points || 0) / m.total) * 100, 0) : 0;
      const gEarnedImpact = m.total > 0 ? group.tasks.reduce((s, t) => s + (t.done ? (Number(t.earned || 0) / m.total) * 100 : 0), 0) : 0;
      const allDone = gDone === group.tasks.length && group.tasks.length > 0;

      const slotObj = state.timeSlots.find(s => s.id === group.slotId);
      const isActiveNow = isSlotActiveNow(slotObj);
      html += `
      <section ${isActiveNow ? 'data-active-slot="true"' : ''} class="rounded-2xl bg-slate-900/90 border ${isActiveNow ? 'border-emerald-400/80 shadow-lg shadow-emerald-500/10' : 'border-slate-800/90'} overflow-hidden">
        <button type="button" data-slot-id="${esc(group.slotId)}" class="slot-toggle w-full flex items-start justify-between gap-3 px-4 py-3.5 text-left ${isActiveNow ? 'bg-emerald-950/75 active:bg-emerald-900/75' : 'bg-slate-800/60 active:bg-slate-800/80'} transition-colors">
          <div class="flex-1 min-w-0">
            <h3 class="text-xs font-bold tracking-wide text-slate-100 break-words leading-snug">${esc(group.slotLabel)}</h3>
            <p class="text-[11px] text-slate-400 mt-0.5">${gDone}/${group.tasks.length} done · ${+gEarnedPts.toFixed(2)}/${+gTotalPts.toFixed(2)} pts · ${gEarnedImpact.toFixed(1)}%/${gTotalImpact.toFixed(1)}% impact</p>
          </div>
          <div class="flex items-center gap-2 shrink-0 pt-0.5">
            ${allDone ? '<span class="rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-2 py-0.5 text-[10px] font-bold">DONE</span>' : ''}
            <svg class="w-4 h-4 text-slate-400 transition-transform ${isCollapsed ? '-rotate-90' : ''}" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" /></svg>
          </div>
        </button>
        ${!isCollapsed ? `
          <div class="dst-slot-body divide-y divide-slate-800/70 border-t border-slate-800/70 ${m.isHoliday ? 'opacity-60' : ''}">
            ${group.tasks.map(t => `
              <div role="checkbox" aria-checked="${t.done}" tabindex="0" data-task-id="${esc(t.id)}" class="task-row flex items-start gap-3.5 px-4 py-3.5 ${m.isHoliday ? 'cursor-not-allowed' : 'cursor-pointer active:bg-slate-800/60'} select-none">
                <div class="mt-0.5 h-6 w-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-all duration-200 ${t.done ? `bg-emerald-500 border-emerald-500${lastCheckedTaskId === t.id ? ' check-pop' : ''}` : 'border-slate-600 bg-slate-950'}">
                  ${t.done ? '<svg class="w-4 h-4 text-slate-950" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>' : ''}
                </div>
                <div class="flex-1 min-w-0">
                  <p class="text-[13.5px] leading-snug font-medium break-words ${t.done ? 'text-slate-500 line-through' : 'text-slate-100'}">${esc(t.title)}</p>
                  <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span class="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-emerald-400">${t.done ? `${t.earned}/${t.points} pts` : `+${t.points} pts`}</span>
                    <span class="rounded-md bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[10px] font-bold text-sky-300">${m.total > 0 ? (t.done ? `${((Number(t.earned || 0) / m.total) * 100).toFixed(1)}%/${((Number(t.points || 0) / m.total) * 100).toFixed(1)}% impact` : `${((Number(t.points || 0) / m.total) * 100).toFixed(1)}% impact`) : '0%'}</span>
                    ${t.done ? `<span class="rounded-md border px-2 py-0.5 text-[10px] font-bold ${getSatisfactionBadgeClasses(t.rating)}">${Math.round(t.rating * 100)}% sat.</span>` : ''}
                    <span class="rounded-md bg-slate-800/70 px-2 py-0.5 text-[10px] font-medium text-slate-400">${esc(getRecurrenceLabel(t))}</span>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </section>`;
    });
  }
  return html;
}

function renderCalendarTab() {
  const todayStr = toLocalDateStr();
  const firstDay = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const streak = calculateStreak();

  let monthHolidays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (state.history[ds]?.isHoliday) monthHolidays++;
    else if (ds === todayStr && computeMetrics(ds).isHoliday) monthHolidays++;
  }
  const totalLockedDays = Object.keys(state.history || {}).length;

  let cells = '';
  for (let i = 0; i < firstDay; i++) cells += `<div class="h-14 rounded-xl bg-slate-900/30"></div>`;

  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const snap = state.history[ds];
    const isToday = ds === todayStr;
    const isFuture = ds > todayStr;

    if (isToday) {
      const tm = computeMetrics(ds);
      const cls = tm.isHoliday ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-900' : getScoreBadgeClasses(tm.score);
      cells += `<button type="button" data-cal-date="${ds}" class="cal-day h-14 rounded-xl border-2 ${cls} flex flex-col items-center justify-center p-1"><span class="text-xs font-extrabold">${d}</span><span class="text-[10px] font-bold">${tm.isHoliday ? 'Holiday' : `${Math.round(tm.score)}%`}</span></button>`;
    } else if (snap) {
      const cls = snap.isHoliday ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-900' : getScoreBadgeClasses(snap.score);
      cells += `<button type="button" data-cal-date="${ds}" class="cal-day h-14 rounded-xl border ${cls} flex flex-col items-center justify-center p-1"><div class="flex items-center gap-0.5"><span class="text-xs font-bold">${d}</span><span class="text-[9px]">🔒</span></div><span class="text-[10px] font-bold">${snap.isHoliday ? 'Holiday' : `${Math.round(snap.score)}%`}</span></button>`;
    } else if (isFuture) {
      cells += `<div class="h-14 rounded-xl bg-slate-900/40 border border-slate-800/40 flex flex-col items-center justify-center"><span class="text-xs font-medium text-slate-600">${d}</span></div>`;
    } else {
      cells += `<div class="h-14 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col items-center justify-center"><span class="text-xs font-medium text-slate-400">${d}</span><span class="text-[9px] text-slate-600">—</span></div>`;
    }
  }

  let yearlyHtml = '';
  for (let m = 0; m < 12; m++) {
    let mSum = 0, mCnt = 0;
    const prefix = `${calYear}-${String(m + 1).padStart(2, '0')}-`;
    Object.keys(state.history).forEach(k => { if (k.startsWith(prefix) && !state.history[k].isHoliday) { mSum += state.history[k].score; mCnt++; } });
    if (todayStr.startsWith(prefix)) { const tm = computeMetrics(todayStr); if (!tm.isHoliday) { mSum += tm.score; mCnt++; } }
    const avg = mCnt > 0 ? Math.round(mSum / mCnt) : null;
    yearlyHtml += `<button type="button" data-jump-month="${m}" class="jump-month rounded-xl p-2 border text-center ${m === calMonth ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-slate-800 bg-slate-900/80'}"><div class="text-[10px] font-semibold text-slate-400">${MONTH_NAMES[m].slice(0, 3)}</div><div class="text-xs font-bold mt-0.5 ${avg === null ? 'text-slate-600' : avg >= 80 ? 'text-emerald-400' : avg >= 50 ? 'text-amber-400' : 'text-rose-400'}">${avg === null ? '—' : `${avg}%`}</div></button>`;
  }

  return `
  <div class="grid grid-cols-3 gap-2">
    <div class="rounded-2xl bg-slate-900 border border-slate-800 p-2.5 flex flex-col items-center justify-center text-center min-w-0"><p class="text-[9.5px] font-medium text-slate-400 leading-tight whitespace-nowrap">Current Streak (≥80%)</p><p class="text-xl font-extrabold text-emerald-400 mt-1">${streak} <span class="text-[10px] font-semibold text-slate-400">days</span></p></div>
    <div class="rounded-2xl bg-slate-900 border border-slate-800 p-2.5 flex flex-col items-center justify-center text-center min-w-0"><p class="text-[9.5px] font-medium text-slate-400 leading-tight whitespace-nowrap">${MONTH_NAMES[calMonth].slice(0, 3)} Holidays</p><p class="text-xl font-extrabold text-indigo-800 mt-1">${monthHolidays} <span class="text-[10px] font-semibold text-slate-400">days</span></p></div>
    <div class="rounded-2xl bg-slate-900 border border-slate-800 p-2.5 flex flex-col items-center justify-center text-center min-w-0"><p class="text-[9.5px] font-medium text-slate-400 leading-tight whitespace-nowrap">Locked Days</p><p class="text-xl font-extrabold text-sky-400 mt-1">${totalLockedDays} <span class="text-[10px] font-semibold text-slate-400">days</span></p></div>
  </div>
  <section class="rounded-3xl bg-slate-900/90 border border-slate-800 p-4">
    <div class="flex items-center justify-between mb-4">
      <button type="button" id="prevMonthBtn" class="h-9 w-9 rounded-xl bg-slate-800 flex items-center justify-center text-slate-200">‹</button>
      <h2 class="text-sm font-bold text-white">${MONTH_NAMES[calMonth]} ${calYear}</h2>
      <button type="button" id="nextMonthBtn" class="h-9 w-9 rounded-xl bg-slate-800 flex items-center justify-center text-slate-200">›</button>
    </div>
    <div class="grid grid-cols-7 gap-1.5 text-center mb-2">${DAY_NAMES.map(d => `<div class="text-[10px] font-semibold text-slate-500">${d}</div>`).join('')}</div>
    <div class="grid grid-cols-7 gap-1.5">${cells}</div>
  </section>
  <section class="rounded-3xl bg-slate-900/90 border border-slate-800 p-4">
    <div class="flex items-center justify-between gap-2 mb-3">
      <h3 class="text-xs font-bold text-slate-300 uppercase tracking-wider">${calYear} Yearly Overview</h3>
      <div class="flex items-center gap-1">${[calYear - 1, calYear, calYear + 1].map(y => `<button type="button" data-jump-year="${y}" class="jump-year rounded-lg px-2 py-1 text-[10px] font-bold border ${y === calYear ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300' : 'border-slate-700 bg-slate-800 text-slate-400'}">${y}</button>`).join('')}</div>
    </div>
    <div class="grid grid-cols-4 gap-2">${yearlyHtml}</div>
  </section>`;
}

function renderTasksTab() {
  const sortedSlots = state.timeSlots.filter(s => !s.deleted).slice().sort((a, b) => (a.order || 99) - (b.order || 99));
  const activeTasks = state.tasks.filter(t => !t.deleted);
  const slotCount = sortedSlots.length;
  const taskCount = activeTasks.length;
  return `
  <div class="dst-sticky-controls space-y-3">
    <div><h2 class="text-base font-bold text-white">Manage Time Slots & Tasks</h2><p class="text-xs text-slate-400">Saved locally instantly · Tap Sync Now to upload to cloud</p></div>
    <div class="grid grid-cols-2 gap-2.5">
      <div class="space-y-1">
        <button type="button" id="addTimeSlotBtn" class="w-full rounded-xl bg-slate-800 border border-slate-700 px-3 py-3 text-xs font-bold text-slate-100">+ Add Time Slot</button>
        <p class="text-center text-[11px] text-slate-400">${slotCount} ${slotCount === 1 ? 'Time Slot' : 'Time Slots'} available</p>
      </div>
      <div class="space-y-1">
        <button type="button" id="addTaskBtn" class="w-full rounded-xl bg-emerald-500 px-3 py-3 text-xs font-bold text-slate-950">+ Add Task</button>
        <p class="text-center text-[11px] text-slate-400">${taskCount} ${taskCount === 1 ? 'Task' : 'Tasks'} available</p>
      </div>
    </div>
  </div>
  <div class="space-y-3">
    ${sortedSlots.length === 0 ? `<div class="rounded-3xl bg-slate-900/70 border border-slate-800 p-8 text-center"><p class="text-sm font-medium text-slate-300">Your tracker is blank and ready!</p></div>` : sortedSlots.map(s => {
      const slotTasks = activeTasks.filter(t => t.slotId === s.id);
      return `
      <section class="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
        <div class="flex items-start justify-between gap-2 px-4 py-2.5 bg-slate-800/60 border-b border-slate-800">
          <div class="flex-1 min-w-0"><h3 class="text-[11px] font-bold text-slate-200 uppercase break-words leading-snug">${esc(s.label)} — ${esc(s.category)}</h3><p class="text-[10px] text-slate-400 mt-0.5">${slotTasks.length} tasks</p></div>
          <button type="button" data-edit-slot="${esc(s.id)}" class="edit-slot-btn h-7 w-7 rounded-lg bg-slate-900/80 border border-slate-700 text-xs text-slate-300 shrink-0">✎</button>
        </div>
        <div class="divide-y divide-slate-800/80">
          ${slotTasks.map(t => `
            <div class="flex items-start justify-between gap-3 px-4 py-3">
              <div class="min-w-0 flex-1 ${t.enabled === false ? 'opacity-45' : ''}">
                <p class="text-[13px] font-medium text-slate-100 break-words leading-snug">${esc(t.title)}</p>
                <div class="flex items-center gap-1.5 mt-1">
                  <span class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-emerald-400">${t.points} pts</span>
                  <span class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">${esc(getRecurrenceLabel(t))}</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" data-toggle-task="${esc(t.id)}" class="toggle-task-btn h-8 px-2.5 rounded-lg text-[10px] font-bold border ${t.enabled !== false ? 'border-slate-700 bg-slate-800 text-slate-300' : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'}">${t.enabled !== false ? 'ON' : 'OFF'}</button>
                <button type="button" data-edit-task="${esc(t.id)}" class="edit-task-btn h-8 w-8 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-300">✎</button>
              </div>
            </div>`).join('')}
        </div>
      </section>`;
    }).join('')}
  </div>`;
}

function renderBackupTab() {
  return `
  <section class="rounded-3xl bg-slate-900 border border-slate-800 p-5 space-y-4">
    <div class="flex items-start justify-between gap-2">
      <div>
        <h2 class="text-base font-bold text-white">Cloud Account & Backup</h2>
        <p class="text-xs text-slate-400 mt-1">Signed in as <strong class="text-slate-200">${esc(currentAuthUser?.email || '')}</strong>.</p>
      </div>
      <button type="button" id="moreSignOutBtn" class="shrink-0 rounded-full bg-slate-800 border border-slate-700 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 transition-colors">Sign Out</button>
    </div>
    <div class="rounded-2xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-[11px] text-amber-200"><strong>⏰ Backup Reminder:</strong> In Cloud latest 90 days of data stored. Please export backups regularly to keep Entire Data Safe.</div>
    <div class="grid grid-cols-2 gap-2.5">
      <button type="button" id="exportBtn" class="w-full rounded-xl bg-emerald-500 py-3 px-2 text-xs font-bold text-slate-950">Export Backup</button>
      <label class="flex items-center justify-center w-full rounded-xl bg-slate-800 border border-slate-700 py-3 px-2 text-xs font-bold text-slate-100 cursor-pointer">Import Backup<input id="importInput" type="file" accept=".json,application/json,text/plain,*/*" class="hidden" /></label>
    </div>
    <div class="pt-3 border-t border-slate-800"><button type="button" id="resetAllBtn" class="w-full rounded-xl bg-rose-500/15 border border-rose-500/50 py-3 text-xs font-bold text-rose-900">Clear All Local Data</button></div>
  </section>

  <section class="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 space-y-2.5">
    <h3 class="text-sm font-bold text-white">App Theme</h3>
    <div class="grid grid-cols-2 gap-2">
      ${[
        { id: 'zen', label: 'Daylight Veil' },
        { id: 'midnight', label: 'Midnight Blue' }
      ].map(th => `
        <button type="button" data-theme-choice="${th.id}" class="theme-choice-btn rounded-xl py-2.5 px-2 text-[11px] font-bold border transition-colors ${getCurrentTheme() === th.id ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-slate-800 text-slate-300 border-slate-700'}">${th.label}</button>
      `).join('')}
    </div>
  </section>

  <section class="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 space-y-2.5 text-xs text-slate-300 leading-relaxed">
    <h3 class="text-sm font-bold text-white">How Backup & Install Works</h3>
    <p><strong class="text-emerald-400">1. Export Backup:</strong> Saves your time slots, tasks, today's Progress and calendar history in your local Storage.</p>
    <p><strong class="text-emerald-400">2. Smart Import:</strong> If you already have active slots/tasks, importing adds <strong>only missing Calendar history</strong>. If your app is <strong>completely empty</strong>, it restores everything from backup.</p>
    <p><strong class="text-emerald-400">3. Install on Home Screen:</strong> In Chrome, tap the <strong>three dots menu (⋮)</strong> and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
  </section>

  ${!isAdminUser ? `
  <section class="rounded-3xl bg-slate-900/90 border border-slate-800 p-4">
    <button type="button" id="openFeedbackBtn" class="w-full rounded-2xl bg-sky-500/15 border border-sky-500/40 py-3 px-4 text-xs font-bold text-sky-400 hover:bg-sky-500/20 transition-colors">💬 Send Feedback / Suggestion to Admin</button>
  </section>` : ''}

  <section class="rounded-3xl bg-gradient-to-br from-slate-900 to-slate-950 border border-slate-700/80 p-5 text-[11px] text-slate-400 leading-relaxed space-y-2 shadow-lg">
    <div class="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
      <span class="font-bold text-white tracking-wide uppercase text-[10px]">Intellectual Property & License</span>
      <span class="rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">Proprietary</span>
    </div>
    <p><strong class="text-slate-200">© 2026 Nilesh Kokulwar. All Rights Reserved.</strong> Owned by Nilesh Kokulwar for personal use only. Unauthorized copying, resale, or modification is prohibited.</p>
    <div class="pt-2 border-t border-slate-800 space-y-1">
      <p class="font-bold text-amber-300 uppercase tracking-wide text-[10px]">Warning & Disclaimer</p>
      <p class="text-slate-300">If you lose any data, face any unfavorable outcome, or suffer any loss or damage while using this app, you are solely responsible. The admin and intellectual property owner are not responsible for any loss or damage in any way.</p>
    </div>
  </section>`;
}

function formatUserStatusBadge(u) {
  if (isAdminEmail(u.email)) return '<span class="rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-2 py-0.5 text-[10px] font-bold">ADMIN</span>';
  if (u.status === 'pending') return '<span class="rounded-full bg-amber-500/20 text-amber-300 px-2 py-0.5 text-[10px] font-bold">PENDING</span>';
  if (isUserDeactivated(u)) return '<span class="rounded-full bg-rose-500/15 border border-rose-500/50 text-rose-900 px-2 py-0.5 text-[10px] font-bold">DEACTIVATED</span>';
  return '<span class="rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-2 py-0.5 text-[10px] font-bold">ACTIVE</span>';
}

function formatJoiningDate(u, tData) {
  if (u?.createdAt && typeof u.createdAt.toDate === 'function') {
    return formatDateDMY(toLocalDateStr(u.createdAt.toDate()));
  }
  const histDates = Object.keys(tData?.history || {}).sort();
  if (histDates.length > 0) return formatDateDMY(histDates[0]);
  return 'N/A';
}

function renderAdminSuggestionsView() {
  const sorted = (adminFeedbackList || []).slice().sort((a, b) => getDocTimestampMs(b) - getDocTimestampMs(a));
  const pendingFb = sorted.filter(f => !f.reviewed);
  const reviewedFb = sorted.filter(f => Boolean(f.reviewed));
  const activeList = feedbackFilter === 'reviewed' ? reviewedFb : pendingFb;

  return `
  <section class="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-3">
    <div class="flex items-center justify-between gap-2">
      <button type="button" id="adminBackFromSuggestionsBtn" class="rounded-xl bg-slate-800 border border-slate-700 px-3 py-1.5 text-[11px] font-bold text-slate-200">← Back to Admin</button>
      <button type="button" id="refreshFeedbackBtn" class="rounded-xl bg-slate-800 border border-slate-700 px-3 py-1.5 text-[11px] font-bold text-emerald-400">↻ Refresh</button>
    </div>
    <h2 class="text-base font-bold text-white">User Suggestions & Feedback</h2>
    <div class="grid grid-cols-2 gap-2">
      <button type="button" data-fb-filter="pending" class="fb-filter-btn rounded-xl py-2 text-xs font-bold border ${feedbackFilter === 'pending' ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-slate-950 text-slate-300 border-slate-800'}">Pending Review (${pendingFb.length})</button>
      <button type="button" data-fb-filter="reviewed" class="fb-filter-btn rounded-xl py-2 text-xs font-bold border ${feedbackFilter === 'reviewed' ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-slate-950 text-slate-300 border-slate-800'}">Reviewed (${reviewedFb.length})</button>
    </div>
  </section>
  <div class="space-y-2.5">
    ${activeList.map(f => {
      const dt = f.createdAt?.toDate ? formatSyncTime(f.createdAt.toDate()) : (f.createdAtText || 'Just now');
      return `
      <div class="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex items-start gap-3">
        <input type="checkbox" data-fb-id="${esc(f.id)}" class="fb-review-chk mt-1 h-4 w-4 accent-emerald-500 cursor-pointer shrink-0" ${f.reviewed ? 'checked' : ''} />
        <div class="flex-1 min-w-0 space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-1">
            <p class="text-xs font-bold text-white truncate">${esc(f.name || 'User')} · <span class="font-normal text-slate-400">${esc(f.email || '')}</span></p>
            <span class="text-[10px] text-slate-400">${esc(dt)}</span>
          </div>
          <p class="text-xs text-slate-300 break-words leading-relaxed">${esc(f.message || '')}</p>
        </div>
      </div>`;
    }).join('') || `<div class="rounded-2xl bg-slate-900 border border-slate-800 p-6 text-center text-xs text-slate-400">No feedback in this list.</div>`}
  </div>`;
}

async function fetchFeedbackList(showToastMsg = false) {
  if (!isAdminUser || !navigator.onLine) return;
  try {
    const snap = await getDocs(collection(db, 'feedback'));
    adminFeedbackList = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (currentTab === 'admin' && adminFeedbackView) render();
    if (showToastMsg) showToast(`Loaded ${adminFeedbackList.length} feedback item(s)`);
  } catch {
    if (showToastMsg) showToast('Could not load feedback');
  }
}

function countWords(str) {
  const trimmed = String(str || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function openFeedbackModal() {
  const MAX_WORDS = 200;
  openModal(`
  <div class="flex items-center justify-between mb-3">
    <h3 class="text-base font-bold text-white">Send Feedback</h3>
    <button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300">✕</button>
  </div>
  <div class="flex items-center justify-between gap-2 mb-2">
    <p class="text-xs text-slate-400">Share your suggestion or issue directly with the Admin.</p>
    <span id="fbWordCounter" class="text-[11px] font-bold text-emerald-400 whitespace-nowrap shrink-0">200 words left</span>
  </div>
  <textarea id="feedbackText" rows="4" placeholder="Type your feedback here (max 200 words)..." class="w-full rounded-2xl bg-slate-950 border border-slate-700 p-3 text-xs text-white focus:outline-none focus:border-emerald-400 mb-2"></textarea>
  <div id="fbWordErr" class="hidden rounded-xl bg-rose-500/15 border border-rose-500/50 px-3 py-2 text-xs font-semibold text-rose-900 mb-3">Suggestions should be within 200 words only.</div>
  <button type="button" id="submitFeedbackBtn" class="w-full rounded-xl bg-emerald-500 py-3 text-xs font-bold text-slate-950">Submit Feedback</button>`);
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  const fbInput = document.getElementById('feedbackText');
  const fbCounter = document.getElementById('fbWordCounter');
  const fbErr = document.getElementById('fbWordErr');
  fbInput.addEventListener('input', () => {
    const used = countWords(fbInput.value);
    const remaining = MAX_WORDS - used;
    if (remaining >= 0) {
      fbCounter.textContent = `${remaining} words left`;
      fbCounter.className = 'text-[11px] font-bold text-emerald-400 whitespace-nowrap shrink-0';
      fbErr.classList.add('hidden');
    } else {
      fbCounter.textContent = `${Math.abs(remaining)} over limit`;
      fbCounter.className = 'text-[11px] font-bold text-rose-900 whitespace-nowrap shrink-0';
      fbErr.classList.remove('hidden');
    }
  });
  document.getElementById('submitFeedbackBtn').addEventListener('click', async () => {
    const msg = (fbInput.value || '').trim();
    if (!msg) { showToast('Please type your feedback'); return; }
    if (countWords(msg) > MAX_WORDS) {
      fbErr.classList.remove('hidden');
      showToast('Suggestions should be within 200 words only');
      return;
    }
    if (!navigator.onLine) { showToast('Internet required to submit feedback'); return; }
    try {
      await setDoc(doc(collection(db, 'feedback')), {
        uid: currentAuthUser?.uid || '',
        name: currentAuthUser?.displayName || currentProfile?.name || 'User',
        email: normalizeEmail(currentAuthUser?.email),
        message: msg,
        reviewed: false,
        createdAt: serverTimestamp(),
        createdAtText: formatSyncTime(new Date())
      });
      closeModal();
      showToast('Thank you! Feedback sent to Admin');
    } catch {
      showToast('Could not submit feedback');
    }
  });
}

function renderAdminTab() {
  if (adminFeedbackView) return renderAdminSuggestionsView();
  if (adminSubTab !== 'pending' && adminSubTab !== 'all') adminSubTab = 'pending';
  const { pending, allUsers, duplicateDocs } = getAdminTabLists(adminUsers);
  const list = adminSubTab === 'pending' ? pending : allUsers;

  return `
  <section class="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-3">
    <div class="flex items-center justify-between gap-2">
      <div>
        <h2 class="text-base font-bold text-white">Admin Control Centre</h2>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" id="adminSuggestionsBtn" class="rounded-xl bg-sky-500/15 border border-sky-500/40 px-2.5 py-2 text-[11px] font-bold text-sky-400">Suggestion's</button>
        <button type="button" id="adminRefreshBtn" class="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-2 text-[11px] font-bold text-emerald-400 hover:bg-emerald-500/15">↻ Refresh</button>
      </div>
    </div>
    <div class="grid grid-cols-2 gap-2">
      <button type="button" data-admin-tab="pending" class="admin-sub-btn rounded-xl py-2.5 px-2 text-xs font-bold border ${adminSubTab === 'pending' ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-slate-950 text-slate-300 border-slate-800'}">Pending Request (${pending.length})</button>
      <button type="button" data-admin-tab="all" class="admin-sub-btn rounded-xl py-2.5 px-2 text-xs font-bold border ${adminSubTab === 'all' ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-slate-950 text-slate-300 border-slate-800'}">All Users (${allUsers.length})</button>
    </div>
    ${duplicateDocs.length > 0 ? `
      <div class="flex items-center justify-between gap-2 rounded-2xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5">
        <p class="text-[11px] text-amber-200">${duplicateDocs.length} duplicate entry hidden (already superseded).</p>
        <button type="button" id="cleanDuplicatesBtn" class="rounded-lg bg-amber-500/20 border border-amber-500/40 px-2.5 py-1 text-[10px] font-bold text-amber-200 shrink-0">Clean Up</button>
      </div>
    ` : ''}
  </section>
  <div class="space-y-2.5">
    ${list.map(u => {
      const isSelf = isAdminEmail(u.email);
      const deactivated = isUserDeactivated(u);
      return `
      <div class="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-sm font-bold text-white truncate">${esc(u.name || 'User')}</p>
            <p class="text-xs text-slate-400 truncate">${esc(u.email || '')}</p>
          </div>
          ${formatUserStatusBadge(u)}
        </div>
        ${adminSubTab === 'pending' ? `
          <div class="flex flex-wrap gap-1.5">
            <button type="button" data-user-action="approve" data-uid="${esc(u.id)}" class="admin-act-btn rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[11px] font-bold text-slate-950">Approve</button>
            <button type="button" data-user-action="reject" data-uid="${esc(u.id)}" class="admin-act-btn rounded-lg bg-rose-500/15 border border-rose-500/50 px-3.5 py-1.5 text-[11px] font-bold text-rose-900">Reject</button>
          </div>
        ` : (!isSelf ? `
          <div class="flex flex-wrap gap-1.5">
            <button type="button" data-view-user="${esc(u.id)}" class="admin-view-btn rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200">View Details</button>
            ${deactivated
              ? `<button type="button" data-user-action="reactivate" data-uid="${esc(u.id)}" class="admin-act-btn rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-slate-950">Reactivate</button>`
              : `<button type="button" data-user-action="deactivate" data-uid="${esc(u.id)}" class="admin-act-btn rounded-lg bg-rose-500/15 border border-rose-500/50 px-3 py-1.5 text-[11px] font-bold text-rose-900">Deactivate</button>`}
          </div>
        ` : '')}
      </div>`;
    }).join('') || `<div class="rounded-2xl bg-slate-900 border border-slate-800 p-6 text-center text-xs text-slate-400">${adminLoadedOnce ? 'No users in this list.' : 'Tap ↻ Refresh to load users from cloud.'}</div>`}
  </div>`;
}

function openCleanDuplicatesModal(duplicateDocs) {
  openModal(`
  <h3 class="text-base font-bold text-white mb-2">Remove Duplicate Records?</h3>
  <p class="text-xs text-slate-400 mb-3">These stale Firestore user entries share an email with a newer/approved entry and are safe to delete:</p>
  <div class="space-y-1.5 max-h-[40vh] overflow-y-auto mb-4">
    ${duplicateDocs.map(d => `<div class="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-slate-300 flex items-center justify-between gap-2"><span class="truncate">${esc(d.email || d.id)}</span><span class="text-[10px] font-bold uppercase text-amber-300 shrink-0">${esc(d.status || 'unknown')}</span></div>`).join('')}
  </div>
  <div class="flex gap-2">
    <button type="button" id="cancelCleanDupBtn" class="flex-1 rounded-xl bg-slate-800 py-3 text-xs font-bold text-slate-200">Cancel</button>
    <button type="button" id="confirmCleanDupBtn" class="flex-1 rounded-xl bg-amber-500 py-3 text-xs font-bold text-slate-950">Delete Duplicates</button>
  </div>`);
  document.getElementById('cancelCleanDupBtn').addEventListener('click', closeModal);
  document.getElementById('confirmCleanDupBtn').addEventListener('click', async () => {
    closeModal();
    let deleted = 0;
    const removedIds = new Set();
    for (const d of duplicateDocs) {
      try {
        await deleteDoc(doc(db, 'users', d.id));
        removedIds.add(d.id);
        deleted++;
      } catch (err) {
        if (err?.code === 'resource-exhausted') { setQuotaBlocked(currentAuthUser?.uid); break; }
      }
    }
    adminUsers = adminUsers.filter(u => !removedIds.has(u.id));
    showToast(deleted > 0 ? `Removed ${deleted} duplicate record(s)` : 'Could not remove duplicates');
    render();
  });
}

async function openUserReadOnlyModal(targetUid) {
  if (!isAdminUser) return;
  const u = adminUsers.find(x => x.id === targetUid);
  if (!u || isAdminEmail(u.email)) return;
  try {
    const trackerRef = doc(db, 'users', targetUid, 'data', 'tracker');
    const tSnap = navigator.onLine
      ? await getDocFromServer(trackerRef).catch(() => getDoc(trackerRef))
      : await getDoc(trackerRef);
    const tData = tSnap.exists() ? sanitizeState(tSnap.data()) : emptyState();
    const todayDate = new Date();
    const todayStr = toLocalDateStr(todayDate);
    let viewYear = todayDate.getFullYear();
    let viewMonth = todayDate.getMonth();

    function renderDayDetail(ds) {
      const isToday = ds === todayStr;
      const snap = isToday ? computeMetricsFromState(tData, ds) : tData.history?.[ds];
      if (!snap) return;
      const items = Array.isArray(snap.items) ? snap.items : [];
      const doneCount = items.filter(i => i.done).length;
      const score = Number(snap.score || 0);
      const earned = +Number(snap.earned || 0).toFixed(2);
      const total = +Number(snap.total || 0).toFixed(2);
      const badgeCls = snap.isHoliday
        ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-900'
        : getScoreBadgeClasses(score);

      openModal(`
      <div class="flex items-start justify-between gap-2 mb-3">
        <div class="flex-1 min-w-0">
          <h3 class="text-base font-bold text-white break-words">${esc(u.name || 'User')}</h3>
          <p class="text-[11px] text-slate-400">${esc(formatDateDMY(ds))}${isToday ? '' : ' · 🔒 Locked Record'}</p>
        </div>
        <button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300 shrink-0">✕</button>
      </div>
      <div class="flex items-center justify-between gap-2 mb-3">
        <button type="button" id="adminBackToCalBtn" class="rounded-lg bg-slate-800 border border-slate-700 px-3 py-1.5 text-[11px] font-bold text-slate-200">← Back to Calendar</button>
        <span class="rounded-full border px-2.5 py-1 text-[11px] font-bold ${badgeCls}">${snap.isHoliday ? '🏖️ Holiday' : `${Math.round(score)}% · ${earned}/${total} pts`}</span>
      </div>
      ${snap.isHoliday ? '<div class="rounded-xl bg-indigo-500/15 border border-indigo-500/40 px-3 py-2 text-[11px] text-indigo-900 mb-3">Holiday Mode was ON for this day.</div>' : `<p class="text-[11px] text-slate-400 mb-2">${doneCount}/${items.length} tasks completed</p>`}
      <div class="space-y-2.5 max-h-[55vh] overflow-y-auto">
        ${renderSlotGroupedDayItemsHtml(items, tData.timeSlots, total)}
      </div>`);

      document.getElementById('closeModalBtn').addEventListener('click', closeModal);
      document.getElementById('adminBackToCalBtn').addEventListener('click', renderAdminCalendar);
    }

    function renderAdminCalendar() {
      const firstDay = new Date(viewYear, viewMonth, 1).getDay();
      const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
      const atCurrentMonth = viewYear === todayDate.getFullYear() && viewMonth === todayDate.getMonth();

      let cells = '';
      for (let i = 0; i < firstDay; i++) cells += `<div class="h-12 rounded-xl bg-slate-950/40"></div>`;

      for (let d = 1; d <= daysInMonth; d++) {
        const ds = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const snap = tData.history?.[ds];
        const isToday = ds === todayStr;
        const isFuture = ds > todayStr;

        if (isToday) {
          const tm = computeMetricsFromState(tData, ds);
          const cls = tm.isHoliday ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-900' : getScoreBadgeClasses(tm.score);
          cells += `<button type="button" data-admin-cal-date="${ds}" class="admin-cal-day h-12 rounded-xl border-2 ${cls} flex flex-col items-center justify-center p-0.5"><span class="text-[11px] font-extrabold leading-none">${d}</span><span class="text-[9px] font-bold mt-0.5 leading-none">${tm.isHoliday ? 'Hol' : `${Math.round(tm.score)}%`}</span></button>`;
        } else if (snap) {
          const cls = snap.isHoliday ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-900' : getScoreBadgeClasses(snap.score);
          cells += `<button type="button" data-admin-cal-date="${ds}" class="admin-cal-day h-12 rounded-xl border ${cls} flex flex-col items-center justify-center p-0.5"><div class="flex items-center gap-0.5 leading-none"><span class="text-[11px] font-bold">${d}</span><span class="text-[8px]">🔒</span></div><span class="text-[9px] font-bold mt-0.5 leading-none">${snap.isHoliday ? 'Hol' : `${Math.round(snap.score)}%`}</span></button>`;
        } else if (isFuture) {
          cells += `<div class="h-12 rounded-xl bg-slate-950/40 border border-slate-800/40 flex flex-col items-center justify-center"><span class="text-[11px] font-medium text-slate-600">${d}</span></div>`;
        } else {
          cells += `<div class="h-12 rounded-xl bg-slate-950/60 border border-slate-800/70 flex flex-col items-center justify-center"><span class="text-[11px] font-medium text-slate-500">${d}</span><span class="text-[8px] text-slate-600">—</span></div>`;
        }
      }

      openModal(`
      <div class="flex items-center justify-between gap-2 mb-3">
        <div class="min-w-0">
          <h3 class="text-base font-bold text-white truncate">${esc(u.name || 'User')}</h3>
          <p class="text-[11px] text-slate-400 truncate">${esc(u.email || '')} · Read Only</p>
          <p class="text-[10px] text-emerald-400 font-semibold mt-0.5">Joined: ${esc(formatJoiningDate(u, tData))}</p>
        </div>
        <button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300 shrink-0">✕</button>
      </div>
      <div class="flex items-center justify-between mb-3">
        <button type="button" id="adminPrevMonthBtn" class="h-8 w-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-200">‹</button>
        <h4 class="text-xs font-bold text-white">${MONTH_NAMES[viewMonth]} ${viewYear}</h4>
        <button type="button" id="adminNextMonthBtn" class="h-8 w-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center ${atCurrentMonth ? 'text-slate-600 opacity-50 cursor-not-allowed' : 'text-slate-200'}" ${atCurrentMonth ? 'disabled' : ''}>›</button>
      </div>
      <div class="grid grid-cols-7 gap-1 text-center mb-1.5">${DAY_NAMES.map(dn => `<div class="text-[10px] font-semibold text-slate-500">${dn}</div>`).join('')}</div>
      <div class="grid grid-cols-7 gap-1">${cells}</div>
      <p class="text-[11px] text-slate-400 text-center mt-3">Tap any locked day (🔒) or today to inspect tasks.</p>`);

      document.getElementById('closeModalBtn').addEventListener('click', closeModal);
      document.getElementById('adminPrevMonthBtn').addEventListener('click', () => {
        viewMonth--;
        if (viewMonth < 0) { viewMonth = 11; viewYear--; }
        renderAdminCalendar();
      });
      document.getElementById('adminNextMonthBtn')?.addEventListener('click', () => {
        if (atCurrentMonth) return;
        viewMonth++;
        if (viewMonth > 11) { viewMonth = 0; viewYear++; }
        renderAdminCalendar();
      });
      document.querySelectorAll('.admin-cal-day').forEach(btn => {
        btn.addEventListener('click', () => renderDayDetail(btn.dataset.adminCalDate));
      });
    }

    renderAdminCalendar();
  } catch (err) {
    if (err?.code === 'resource-exhausted') setQuotaBlocked(currentAuthUser?.uid);
    showToast(err?.code === 'resource-exhausted' ? QUOTA_LIMIT_MESSAGE : 'Could not load user data');
  }
}

function syncHeaderHeightVar() {
  const headerEl = document.querySelector('header');
  if (!headerEl) return;
  const h = headerEl.getBoundingClientRect().height;
  if (h > 0) {
    document.documentElement.style.setProperty('--dst-header-height', `${h}px`);
  }
}

function runTodaySpeedometerAnimation() {
  const ring = document.getElementById('todayProgressRing');
  const bar = document.getElementById('todayProgressBar');
  const ringTxt = document.getElementById('todayRingPctText');
  const scoreTxt = document.getElementById('todayScorePctText');
  if (!ring || !bar) return;

  if (progressAnimFrame) {
    cancelAnimationFrame(progressAnimFrame);
    progressAnimFrame = null;
  }

  const dateStr = ring.dataset.date || toLocalDateStr();
  const isHoliday = ring.dataset.holiday === '1';
  const target = Math.max(0, Math.min(100, Number(ring.dataset.targetScore) || 0));
  const start = Math.max(0, Math.min(100, Number(ring.dataset.startScore) || 0));
  const circ = Number(ring.dataset.circ) || (2 * Math.PI * 38);

  if (isHoliday) {
    lastRenderedProgress = { date: dateStr, score: 0, isHoliday: true, initialized: true };
    return;
  }

  const diff = Math.abs(target - start);
  if (diff < 0.05) {
    ring.setAttribute('stroke-dashoffset', String(circ - (target / 100) * circ));
    bar.style.width = `${target}%`;
    if (ringTxt) ringTxt.textContent = `${Math.round(target)}%`;
    if (scoreTxt) scoreTxt.textContent = `${target.toFixed(1)}%`;
    lastRenderedProgress = { date: dateStr, score: target, isHoliday: false, initialized: true };
    return;
  }

  const duration = Math.min(720, Math.max(360, 320 + diff * 4.5));
  const t0 = performance.now();

  function step(now) {
    const p = Math.min(1, (now - t0) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const current = start + (target - start) * eased;
    ring.setAttribute('stroke-dashoffset', String(circ - (current / 100) * circ));
    bar.style.width = `${current}%`;
    if (ringTxt) ringTxt.textContent = `${Math.round(current)}%`;
    if (scoreTxt) scoreTxt.textContent = `${current.toFixed(1)}%`;
    lastRenderedProgress = { date: dateStr, score: current, isHoliday: false, initialized: true };
    if (p < 1) {
      progressAnimFrame = requestAnimationFrame(step);
    } else {
      lastRenderedProgress = { date: dateStr, score: target, isHoliday: false, initialized: true };
      progressAnimFrame = null;
    }
  }

  progressAnimFrame = requestAnimationFrame(step);
}

let activeScrollFrame = null;
function smoothScrollToY(targetY, duration = 560) {
  if (activeScrollFrame) {
    cancelAnimationFrame(activeScrollFrame);
    activeScrollFrame = null;
  }
  const startY = window.scrollY;
  const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const clampedTarget = Math.max(0, Math.min(maxY, targetY));
  const delta = clampedTarget - startY;
  if (Math.abs(delta) < 2) return;

  const t0 = performance.now();
  let cancelled = false;
  const cancelOnInput = () => {
    cancelled = true;
    if (activeScrollFrame) {
      cancelAnimationFrame(activeScrollFrame);
      activeScrollFrame = null;
    }
    cleanup();
  };
  const cleanup = () => {
    window.removeEventListener('wheel', cancelOnInput, { passive: true });
    window.removeEventListener('touchstart', cancelOnInput, { passive: true });
  };
  window.addEventListener('wheel', cancelOnInput, { passive: true, once: true });
  window.addEventListener('touchstart', cancelOnInput, { passive: true, once: true });

  function step(now) {
    if (cancelled) return;
    const p = Math.min(1, (now - t0) / duration);
    const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    window.scrollTo(0, startY + delta * eased);
    if (p < 1) {
      activeScrollFrame = requestAnimationFrame(step);
    } else {
      activeScrollFrame = null;
      cleanup();
    }
  }

  activeScrollFrame = requestAnimationFrame(step);
}

function scrollToActiveSlotIfAny() {
  if (currentTab !== 'today') return;
  syncHeaderHeightVar();
  const activeEl = document.querySelector('[data-active-slot="true"]');
  if (!activeEl) return;
  const headerEl = document.querySelector('header');
  const stickyEl = document.querySelector('.dst-sticky-controls');
  const headerH = headerEl ? headerEl.getBoundingClientRect().height : 0;
  const stickyH = stickyEl ? stickyEl.getBoundingClientRect().height : 0;
  const gapPx = 12;
  const targetTop = activeEl.getBoundingClientRect().top + window.scrollY - (headerH + stickyH) - gapPx;
  smoothScrollToY(targetTop, 560);
}

function triggerConfettiCelebration() {
  const colors = ['#10b981', '#0ea5e9', '#f59e0b', '#f43f5e', '#8b5cf6', '#34d399'];
  for (let i = 0; i < 75; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.animationDuration = `${2.2 + Math.random() * 2.2}s`;
    piece.style.animationDelay = `${Math.random() * 0.5}s`;
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 5000);
  }
  openModal(`
  <div class="text-center py-4 space-y-3">
    <div class="text-5xl">🏆</div>
    <h3 class="text-lg font-extrabold text-white">100% Daily Milestone Achieved!</h3>
    <p class="text-xs text-slate-300 leading-relaxed">Extraordinary discipline! You completed every single scheduled task today with full dedication. Believe in yourself—this consistency builds unstoppable momentum.</p>
    <button type="button" id="closeModalBtn" class="w-full rounded-xl bg-emerald-500 py-3 text-xs font-bold text-slate-950">Keep Shining</button>
  </div>`);
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
}

function openSatisfactionModal(task) {
  const today = toLocalDateStr();
  const m = computeMetrics(today);
  const impactPct = m.total > 0 ? ((Number(task.points || 0) / m.total) * 100).toFixed(1) : '0.0';
  const options = [
    { pct: 25, val: 0.25, label: 'Just starting? Give it another honest shot!', color: 'border-rose-500/50 bg-rose-500/15 text-rose-900' },
    { pct: 50, val: 0.5, label: 'Halfway there! Push a little more.', color: 'border-amber-500/50 bg-amber-500/15 text-amber-900' },
    { pct: 75, val: 0.75, label: 'Great progress! One final push for 100%.', color: 'border-sky-500/50 bg-sky-500/15 text-sky-900' },
    { pct: 100, val: 1, label: 'Outstanding! Full dedication.', color: 'border-emerald-500/60 bg-emerald-500/20 text-emerald-900' },
  ];

  openModal(`
  <div class="flex items-center justify-between mb-3">
    <div><h3 class="text-sm font-bold text-white leading-snug">Be honest and tell yourself how satisfied are you with your efforts to complete following task</h3><p class="text-[11px] text-slate-400 mt-1">${esc(task.title)}</p></div>
    <button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300">✕</button>
  </div>
  <p class="text-xs text-slate-300 mb-3">Max: <strong class="text-emerald-400">${task.points} pts</strong> · Impact: <strong class="text-sky-300">${impactPct}%</strong></p>
  <div class="grid grid-cols-1 gap-2">
    ${options.map(opt => `<button type="button" data-sat-val="${opt.val}" class="sat-opt-btn w-full flex items-center justify-between gap-3 rounded-2xl border ${opt.color} px-4 py-3 text-left"><div><div class="text-sm font-extrabold">${opt.pct}% Satisfied</div><div class="text-[11px] opacity-95 mt-0.5">${opt.label}</div></div><div class="text-sm font-extrabold shrink-0">+${+(Number(task.points || 0) * opt.val).toFixed(2)} pts</div></button>`).join('')}
  </div>`);

  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  document.querySelectorAll('.sat-opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.satVal);
      const now = Date.now();
      if (!state.dailyProgress[today]) state.dailyProgress[today] = { isHoliday: false, ratings: {}, ratingTimestamps: {}, updatedAt: now };
      if (!state.dailyProgress[today].ratingTimestamps) state.dailyProgress[today].ratingTimestamps = {};
      state.dailyProgress[today].ratings[task.id] = val;
      lastCheckedTaskId = task.id;
      state.dailyProgress[today].ratingTimestamps[task.id] = now;
      state.dailyProgress[today].updatedAt = now;
      state.tasks = state.tasks.map(t => t.id === task.id ? { ...t, updatedAt: now } : t);

      closeModal();
      const after = computeMetrics(today);
      const slotItems = after.items.filter(i => i.slotId === task.slotId);
      saveState();
      render();
      if (after.items.length > 0 && Math.round(after.score) === 100) {
        triggerConfettiCelebration();
      } else if (slotItems.length > 0 && slotItems.every(i => i.done)) {
        if (task.slotId) {
          collapsedSlots[task.slotId] = true;
          saveCollapsedSlots(currentAuthUser?.uid, collapsedSlots);
        }
        showToast(`🎉 Slot Complete! ${MOTIVATION_QUOTES[Math.floor(Math.random() * MOTIVATION_QUOTES.length)]}`);
        render();
      } else {
        showToast(`Task Saved locally with ${Math.round(val * 100)}% Satisfaction`);
      }
    });
  });
}

function openTimeSlotFormModal(slotObj = null) {
  const isEdit = Boolean(slotObj);
  const s = slotObj || { id: uid('slot'), label: '', category: '', order: state.timeSlots.length + 1 };
  const existing = parseSlotRange(s.label);
  const initStart = existing ? existing.start24 : '06:00';
  const initEnd = existing ? existing.end24 : '06:30';
  openModal(`
  <div class="flex items-center justify-between mb-4"><h3 class="text-base font-bold text-white">${isEdit ? 'Edit Time Slot' : 'Add Time Slot'}</h3><button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300">✕</button></div>
  <form id="timeSlotForm" class="space-y-3.5">
    <div class="grid grid-cols-2 gap-2.5">
      <div><span class="block text-[10px] text-slate-400 mb-1">Start</span><input id="tsStart" type="time" required value="${initStart}" class="dst-time-input w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white" /></div>
      <div><span class="block text-[10px] text-slate-400 mb-1">End</span><input id="tsEnd" type="time" required value="${initEnd}" class="dst-time-input w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white" /></div>
    </div>
    <div id="tsErr" class="hidden rounded-xl bg-rose-500/15 border border-rose-500/50 px-3 py-2 text-xs font-semibold text-rose-900"></div>
    <div><label class="block text-xs font-semibold text-slate-300 mb-1">Title / Category</label><input id="tsCat" type="text" required value="${esc(s.category)}" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white" /></div>
    <div class="flex gap-2 pt-2">
      ${isEdit ? '<button type="button" id="tsDelBtn" class="rounded-xl bg-rose-500/15 border border-rose-500/50 px-4 py-3 text-xs font-bold text-rose-900">Delete</button>' : ''}
      <button type="submit" class="flex-1 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950">${isEdit ? 'Save Slot' : 'Add Time Slot'}</button>
    </div>
  </form>`);
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  document.getElementById('timeSlotForm').addEventListener('submit', e => {
    e.preventDefault();
    const startVal = document.getElementById('tsStart').value;
    const endVal = document.getElementById('tsEnd').value;
    const sMin = time24ToMinutes(startVal);
    const eMin = time24ToMinutes(endVal);
    const cat = document.getElementById('tsCat').value.trim();
    const err = document.getElementById('tsErr');
    if (eMin <= sMin) { err.textContent = 'End time must be after start time.'; err.classList.remove('hidden'); return; }
    const conflict = state.timeSlots.find(x => !x.deleted && !(isEdit && x.id === s.id) && (() => { const r = parseSlotRange(x.label); return r && isTimeRangeOverlapping(sMin, eMin, r.startMin, r.endMin); })());
    if (conflict) { err.textContent = `Overlaps with "${conflict.label}".`; err.classList.remove('hidden'); return; }
    const label = `${format24To12(startVal)} – ${format24To12(endVal)}`;
    const now = Date.now();
    if (isEdit) {
      const idx = state.timeSlots.findIndex(x => x.id === s.id);
      if (idx !== -1) state.timeSlots[idx] = { ...s, label, category: cat, order: sMin, updatedAt: now };
    } else {
      state.timeSlots.push({ id: s.id, label, category: cat, order: sMin, updatedAt: now });
    }
    state.timeSlots.sort((a, b) => (a.order || 99) - (b.order || 99));
    closeModal();
    showToast(isEdit ? 'Time slot updated' : 'Time slot added');
    saveState();
    render();
  });
    if (isEdit) {
      document.getElementById('tsDelBtn').addEventListener('click', () => {
        const slotTasksCount = state.tasks.filter(t => !t.deleted && t.slotId === s.id).length;
        openModal(`
          <h3 class="text-base font-bold text-white mb-2">Delete Time Slot?</h3>
          <p class="text-xs text-slate-300 mb-4 leading-relaxed">
            Do you really want to delete <strong>${esc(s.label)} — ${esc(s.category)}</strong>?
            ${slotTasksCount > 0 ? ` This will also delete <strong>${slotTasksCount}</strong> task(s) inside this slot.` : ''}
          </p>
          <div class="flex gap-2">
            <button type="button" id="cancelDelSlotBtn" class="flex-1 rounded-xl bg-slate-800 py-3 text-xs font-bold text-slate-200">Cancel</button>
            <button type="button" id="confirmDelSlotBtn" class="flex-1 rounded-xl bg-rose-500 py-3 text-xs font-bold text-white">Confirm Delete</button>
          </div>
        `);
        document.getElementById('cancelDelSlotBtn').addEventListener('click', () => openTimeSlotFormModal(s));
        document.getElementById('confirmDelSlotBtn').addEventListener('click', () => {
          const now = Date.now();
          state.timeSlots = state.timeSlots.map(x => x.id === s.id ? { ...x, deleted: true, deletedAt: now, updatedAt: now } : x);
          state.tasks = state.tasks.map(t => t.slotId === s.id ? { ...t, deleted: true, deletedAt: now, updatedAt: now } : t);
          closeModal();
          showToast('Time slot deleted');
          saveState();
          render();
        });
      });
    }
}

function openTaskFormModal(task = null) {
  const activeSlots = state.timeSlots.filter(s => !s.deleted);
  if (activeSlots.length === 0) { showToast('Create a Time Slot first!'); return; }
  const isEdit = Boolean(task);
  const t = task || {
    id: uid('task'), title: '', slotId: '', points: '', enabled: true,
    recurrence: { type: '', days: [0,1,2,3,4,5,6], interval: 2, anchor: toLocalDateStr() },
    skipOnHoliday: false, onlyOnHoliday: false
  };
  const recType = t.recurrence?.type || '';
  const recDays = t.recurrence?.days || [0,1,2,3,4,5,6];
  const initPts = isEdit ? Math.min(10, Math.max(1, Number(t.points) || 5)) : '';

  openModal(`
  <div class="flex items-center justify-between mb-4"><h3 class="text-base font-bold text-white">${isEdit ? 'Edit Task' : 'New Task'}</h3><button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300">✕</button></div>
  <form id="taskForm" novalidate class="space-y-3.5">
    <div id="tfErr" class="hidden rounded-xl bg-rose-500/15 border border-rose-500/50 px-3 py-2 text-xs font-semibold text-rose-900"></div>
    <div><label class="block text-xs font-semibold text-slate-300 mb-1">Time Slot *</label><select id="tfSlot" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white"><option value="" disabled ${!t.slotId ? 'selected' : ''}>Select the required time slot</option>${activeSlots.map(s => `<option value="${esc(s.id)}" ${t.slotId === s.id ? 'selected' : ''}>${esc(s.label)} — ${esc(s.category)}</option>`).join('')}</select></div>
    <div><label class="block text-xs font-semibold text-slate-300 mb-1">Task Name *</label><input id="tfTitle" type="text" value="${esc(t.title)}" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white" /></div>
    <div class="grid grid-cols-2 gap-3">
      <div><label class="block text-xs font-semibold text-slate-300 mb-1">Points (Max 10) *</label><input id="tfPts" type="number" min="1" max="10" value="${initPts}" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white" /></div>
      <div><label class="block text-xs font-semibold text-slate-300 mb-1">Schedule Rule *</label><select id="tfRec" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm text-white"><option value="" disabled ${!recType ? 'selected' : ''}>Select rule</option><option value="daily" ${recType === 'daily' ? 'selected' : ''}>Daily</option><option value="days" ${recType === 'days' ? 'selected' : ''}>Specific Week Days</option><option value="interval" ${recType === 'interval' ? 'selected' : ''}>Every N Days Gap</option><option value="monthday" ${recType === 'monthday' ? 'selected' : ''}>Nth Day Specific</option></select></div>
    </div>
    <div id="tfDaysWrap" class="${recType === 'days' ? '' : 'hidden'}"><div class="grid grid-cols-7 gap-1">${DAY_NAMES.map((dn, idx) => `<label class="cursor-pointer"><input type="checkbox" name="tfDay" value="${idx}" class="sr-only peer" ${recDays.includes(idx) ? 'checked' : ''} /><div class="rounded-lg border border-slate-700 bg-slate-950 py-2 text-center text-[11px] font-bold text-slate-400 peer-checked:bg-emerald-500 peer-checked:border-emerald-400 peer-checked:text-slate-950">${dn}</div></label>`).join('')}</div></div>
    <div id="tfIntWrap" class="grid grid-cols-2 gap-3 ${recType === 'interval' ? '' : 'hidden'}"><div><label class="block text-xs text-slate-300 mb-1">Every (days)</label><input id="tfInt" type="number" min="1" max="30" value="${t.recurrence?.interval || 1}" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white" /></div><div><label class="block text-xs text-slate-300 mb-1">Start Date</label><input id="tfAnc" type="date" value="${t.recurrence?.anchor || toLocalDateStr()}" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white" /></div></div>
    <div id="tfMonthDayWrap" class="${recType === 'monthday' ? '' : 'hidden'}"><label class="block text-xs text-slate-300 mb-1">Day of Every Month (1–31)</label><input id="tfMonthDay" type="number" min="1" max="31" value="${t.recurrence?.dayOfMonth || 1}" class="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white" /><p class="text-[10px] text-slate-400 mt-1">In shorter months, days 29–31 automatically run on the last valid day of that month.</p></div>
    <div class="flex gap-2 pt-2">
      ${isEdit ? '<button type="button" id="tfDelBtn" class="rounded-xl bg-rose-500/15 border border-rose-500/50 px-4 py-3 text-xs font-bold text-rose-900">Delete</button>' : ''}
      <button type="submit" class="flex-1 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950">${isEdit ? 'Save Task' : 'Add Task'}</button>
    </div>
  </form>`);
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  const ptsInput = document.getElementById('tfPts');
  ptsInput.addEventListener('input', () => {
    const val = Number(ptsInput.value);
    if (val > 10) ptsInput.value = '10';
  });
  const recSel = document.getElementById('tfRec');
  recSel.addEventListener('change', () => {
    document.getElementById('tfDaysWrap').classList.toggle('hidden', recSel.value !== 'days');
    document.getElementById('tfIntWrap').classList.toggle('hidden', recSel.value !== 'interval');
    document.getElementById('tfMonthDayWrap').classList.toggle('hidden', recSel.value !== 'monthday');
  });
  document.getElementById('taskForm').addEventListener('submit', e => {
    e.preventDefault();
    const err = document.getElementById('tfErr');
    const slotId = document.getElementById('tfSlot').value;
    const title = document.getElementById('tfTitle').value.trim();
    const rawPts = parseInt(ptsInput.value, 10);
    const rule = recSel.value;

    if (!slotId || !title || !Number.isFinite(rawPts) || rawPts < 1 || !rule) {
      err.textContent = 'Please fill all mandatory field';
      err.classList.remove('hidden');
      return;
    }

    const points = Math.min(10, Math.max(1, rawPts));
    const slot = state.timeSlots.find(s => s.id === slotId);
    const now = Date.now();
    const updated = {
      ...t, title, slotId, slotName: slot ? `${slot.label} — ${slot.category}` : '', points,
      deleted: false, deletedAt: null, updatedAt: now,
      recurrence: {
        type: rule,
        days: rule === 'days' ? Array.from(document.querySelectorAll('input[name="tfDay"]:checked')).map(x => Number(x.value)) : [0,1,2,3,4,5,6],
        interval: Math.max(1, parseInt(document.getElementById('tfInt').value, 10) || 1),
        anchor: document.getElementById('tfAnc').value || toLocalDateStr(),
        dayOfMonth: Math.min(31, Math.max(1, parseInt(document.getElementById('tfMonthDay')?.value, 10) || 1)),
      },
      skipOnHoliday: Boolean(t.skipOnHoliday),
      onlyOnHoliday: Boolean(t.onlyOnHoliday),
    };
    const idx = state.tasks.findIndex(x => x.id === t.id);
    if (idx !== -1) state.tasks[idx] = updated;
    else state.tasks.push(updated);
    closeModal();
    showToast(isEdit ? 'Task updated' : 'Task added');
    saveState();
    render();
  });
  if (isEdit) {
      document.getElementById('tfDelBtn').addEventListener('click', () => {
        openModal(`
          <h3 class="text-base font-bold text-white mb-2">Delete Task?</h3>
          <p class="text-xs text-slate-300 mb-4 leading-relaxed">
            Do you really want to delete <strong>${esc(t.title)}</strong>?
          </p>
          <div class="flex gap-2">
            <button type="button" id="cancelDelTaskBtn" class="flex-1 rounded-xl bg-slate-800 py-3 text-xs font-bold text-slate-200">Cancel</button>
            <button type="button" id="confirmDelTaskBtn" class="flex-1 rounded-xl bg-rose-500 py-3 text-xs font-bold text-white">Confirm Delete</button>
          </div>
        `);
        document.getElementById('cancelDelTaskBtn').addEventListener('click', () => openTaskFormModal(t));
        document.getElementById('confirmDelTaskBtn').addEventListener('click', () => {
          const now = Date.now();
          state.tasks = state.tasks.map(x => x.id === t.id ? { ...x, deleted: true, deletedAt: now, updatedAt: now } : x);
          closeModal();
          showToast('Task deleted');
          saveState();
          render();
        });
      });
    }
}

function openLockedSnapshotModal(ds) {
  const snap = state.history[ds];
  if (!snap) return;
  const items = Array.isArray(snap.items) ? snap.items : [];
  const total = +Number(snap.total || 0).toFixed(2);
  openModal(`
  <div class="flex items-center justify-between gap-2 mb-3">
    <div>
      <h3 class="text-base font-bold text-white">${esc(formatDateDMY(ds))}</h3>
      <p class="text-[11px] text-sky-400 font-semibold">🔒 Locked Record · Read Only</p>
    </div>
    <button type="button" id="closeModalBtn" class="h-8 w-8 rounded-lg bg-slate-800 text-slate-300 shrink-0">✕</button>
  </div>
  ${snap.isHoliday ? '<div class="rounded-xl bg-indigo-500/15 border border-indigo-500/40 px-3 py-2 text-[11px] text-indigo-900 mb-3">Holiday Mode was ON for this day.</div>' : ''}
  <div class="space-y-2.5 max-h-[55vh] overflow-y-auto">
    ${renderSlotGroupedDayItemsHtml(items, state.timeSlots, total)}
  </div>`);
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
}

function openConfirmResetModal() {
  openModal(`
  <h3 class="text-base font-bold text-white mb-2">Clear All Local Data?</h3>
  <p class="text-xs text-slate-400 mb-4">This clears your local device cache only. Your cloud backup stays untouched until you tap Sync Now.</p>
  <div class="flex gap-2">
    <button type="button" id="cancelResetBtn" class="flex-1 rounded-xl bg-slate-800 py-3 text-xs font-bold text-slate-200">Cancel</button>
    <button type="button" id="confirmResetBtn" class="flex-1 rounded-xl bg-rose-500 py-3 text-xs font-bold text-white">Clear Local</button>
  </div>`);
  document.getElementById('cancelResetBtn').addEventListener('click', closeModal);
  document.getElementById('confirmResetBtn').addEventListener('click', () => {
    state = emptyState();
    if (currentAuthUser) {
      saveCachedState(currentAuthUser.uid, state);
      setPendingSync(currentAuthUser.uid, false);
    }
    closeModal();
    showToast('Local data cleared');
    render();
  });
}

function openConfirmSignOutModal() {
  openModal(`
  <h3 class="text-base font-bold text-white mb-2">Sign Out?</h3>
  <p class="text-xs text-slate-300 mb-4 leading-relaxed">We'll miss you Striver! Stepping away delays your milestones. come back soon and stay true to your purpose.</p>
  <div class="flex gap-2">
    <button type="button" id="cancelSignOutBtn" class="flex-1 rounded-xl bg-slate-800 py-3 text-xs font-bold text-slate-200">Cancel</button>
    <button type="button" id="confirmSignOutBtn" class="flex-1 rounded-xl bg-rose-500 py-3 text-xs font-bold text-white">Sign Out</button>
  </div>`);
  document.getElementById('cancelSignOutBtn').addEventListener('click', closeModal);
  document.getElementById('confirmSignOutBtn').addEventListener('click', async () => {
    closeModal();
    await handleSignOut();
  });
}

function readFileTextRobust(file) {
  if (typeof file.text === 'function') {
    return file.text().catch(() => readWithFileReader(file));
  }
  return readWithFileReader(file);
}

function readWithFileReader(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsText(file, 'UTF-8');
  });
}

async function mergeImportedData(rawText) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  const parsed = JSON.parse(cleaned);
  const isEmpty = state.timeSlots.length === 0 && state.tasks.length === 0 && Object.keys(state.history).length === 0;
  const inHist = parsed.history || parsed.snapshots || {};
  let added = 0;
  Object.keys(inHist).forEach(ds => { if (!state.history[ds]) { state.history[ds] = inHist[ds]; added++; } });
  if (isEmpty) {
    const inSlots = Array.isArray(parsed.timeSlots) ? parsed.timeSlots : [];
    const inTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
    const normalizedSlots = [];
    const slotById = new Map();
    const slotByName = new Map();

    inSlots.forEach((s, idx) => {
      if (!s) return;
      const id = s.id || uid('slot');
      const rawName = s.name || (s.label ? `${s.label}${s.category ? ` — ${s.category}` : ''}` : '');
      const parts = String(rawName).split('—').map(p => p.trim());
      const label = s.label || parts[0] || `Slot ${idx + 1}`;
      const category = s.category || parts[1] || 'General';
      const range = parseSlotRange(label);
      const order = typeof s.order === 'number' ? s.order : (range ? range.startMin : idx + 1);
      const slotObj = { id, label, category, order };
      normalizedSlots.push(slotObj);
      slotById.set(id, slotObj);
      if (rawName) slotByName.set(rawName, slotObj);
      slotByName.set(`${label} — ${category}`, slotObj);
    });

    state.tasks = inTasks.map((t, idx) => {
      const rawSlotName = t.slotName || t.slot || '';
      let slotObj = t.slotId ? slotById.get(t.slotId) : null;
      if (!slotObj && rawSlotName) slotObj = slotByName.get(rawSlotName);
      if (!slotObj) {
        const parts = String(rawSlotName || `Slot ${idx + 1}`).split('—').map(p => p.trim());
        const label = parts[0] || 'Restored Slot';
        const category = parts[1] || 'Imported';
        const range = parseSlotRange(label);
        slotObj = {
          id: t.slotId || uid('slot'),
          label,
          category,
          order: range ? range.startMin : 900 + idx
        };
        normalizedSlots.push(slotObj);
        slotById.set(slotObj.id, slotObj);
        if (rawSlotName) slotByName.set(rawSlotName, slotObj);
      }
      return {
        ...t,
        id: t.id || uid('task'),
        slotId: slotObj.id,
        slotName: `${slotObj.label} — ${slotObj.category}`,
        points: Math.min(10, Math.max(1, Number(t.points ?? t.weight ?? 5))),
        enabled: t.enabled !== false
      };
    });

    state.timeSlots = normalizedSlots.sort((a, b) => (a.order || 99) - (b.order || 99));
    state.dailyProgress = parsed.dailyProgress || {};
    showToast(`Restored ${state.tasks.length} tasks & ${added} days`);
  } else {
    showToast(`Added ${added} missing past day(s)`);
  }
  saveState();
  render();
}

function bindTabEvents() {
  document.getElementById('syncNowBtn')?.addEventListener('click', manualSyncNow);
  document.getElementById('openFeedbackBtn')?.addEventListener('click', openFeedbackModal);
  document.querySelectorAll('.theme-choice-btn').forEach(b => b.addEventListener('click', () => { applyTheme(b.dataset.themeChoice); render(); }));
  document.getElementById('adminSuggestionsBtn')?.addEventListener('click', () => { adminFeedbackView = true; fetchFeedbackList(false); render(); });
  document.getElementById('adminBackFromSuggestionsBtn')?.addEventListener('click', () => { adminFeedbackView = false; render(); });
  document.getElementById('refreshFeedbackBtn')?.addEventListener('click', () => fetchFeedbackList(true));
  document.querySelectorAll('.fb-filter-btn').forEach(b => b.addEventListener('click', () => { feedbackFilter = b.dataset.fbFilter; render(); }));
  document.querySelectorAll('.fb-review-chk').forEach(chk => chk.addEventListener('change', async () => {
    const id = chk.dataset.fbId;
    const reviewed = Boolean(chk.checked);
    try {
      await updateDoc(doc(db, 'feedback', id), { reviewed });
      adminFeedbackList = adminFeedbackList.map(f => f.id === id ? { ...f, reviewed } : f);
      render();
    } catch {
      showToast('Could not update feedback status');
    }
  }));
  document.getElementById('adminRefreshBtn')?.addEventListener('click', () => fetchAdminUsers(true));
  document.getElementById('cleanDuplicatesBtn')?.addEventListener('click', () => {
    const { duplicateDocs } = getAdminTabLists(adminUsers);
    if (duplicateDocs.length > 0) openCleanDuplicatesModal(duplicateDocs);
  });

  document.getElementById('toggleHolidayBtn')?.addEventListener('click', () => {
    const today = toLocalDateStr();
    const now = Date.now();
    if (!state.dailyProgress[today]) state.dailyProgress[today] = { isHoliday: false, ratings: {}, updatedAt: now };
    state.dailyProgress[today].isHoliday = !state.dailyProgress[today].isHoliday;
    state.dailyProgress[today].updatedAt = now;
    showToast(state.dailyProgress[today].isHoliday ? 'Holiday Mode ON' : 'Holiday Mode OFF');
    saveState();
    render();
  });

  document.querySelectorAll('.filter-chip').forEach(b => b.addEventListener('click', () => { todayFilter = b.dataset.filter; render(); }));
  document.querySelectorAll('.slot-toggle').forEach(b => b.addEventListener('click', () => { const sid = b.dataset.slotId; collapsedSlots[sid] = !isSlotCollapsed(sid); saveCollapsedSlots(currentAuthUser?.uid, collapsedSlots); render(); }));

  document.querySelectorAll('.task-row').forEach(row => row.addEventListener('click', () => {
    const today = toLocalDateStr();
    if (state.dailyProgress[today]?.isHoliday) { showToast('Holiday Mode is ON'); return; }
    const taskId = row.dataset.taskId;
    const current = Number(state.dailyProgress[today]?.ratings?.[taskId]) || 0;
    if (current === 0) {
      const task = state.tasks.find(t => t.id === taskId);
      if (task) openSatisfactionModal(task);
    } else {
      const now = Date.now();
      if (!state.dailyProgress[today]) state.dailyProgress[today] = { isHoliday: false, ratings: {}, ratingTimestamps: {}, updatedAt: now };
      if (!state.dailyProgress[today].ratingTimestamps) state.dailyProgress[today].ratingTimestamps = {};
      state.dailyProgress[today].ratings[taskId] = 0;
      state.dailyProgress[today].ratingTimestamps[taskId] = now;
      state.dailyProgress[today].updatedAt = now;
      state.tasks = state.tasks.map(t => t.id === taskId ? { ...t, updatedAt: now } : t);
      saveState();
      render();
    }
  }));

  document.getElementById('prevMonthBtn')?.addEventListener('click', () => { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } render(); });
  document.getElementById('nextMonthBtn')?.addEventListener('click', () => { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } render(); });
  document.querySelectorAll('.jump-month').forEach(b => b.addEventListener('click', () => { calMonth = Number(b.dataset.jumpMonth); render(); }));
  document.querySelectorAll('.jump-year').forEach(b => b.addEventListener('click', () => { calYear = Number(b.dataset.jumpYear); render(); }));
  document.querySelectorAll('.cal-day').forEach(b => b.addEventListener('click', () => {
    const ds = b.dataset.calDate;
    if (ds === toLocalDateStr()) { pendingTabAnimation = true; currentTab = 'today'; render(); setTimeout(scrollToActiveSlotIfAny, 80); }
    else if (state.history[ds]) openLockedSnapshotModal(ds);
  }));

  document.getElementById('addTimeSlotBtn')?.addEventListener('click', () => openTimeSlotFormModal(null));
  document.getElementById('addTaskBtn')?.addEventListener('click', () => openTaskFormModal(null));
  document.querySelectorAll('.edit-slot-btn').forEach(b => b.addEventListener('click', () => { const s = state.timeSlots.find(x => x.id === b.dataset.editSlot); if (s) openTimeSlotFormModal(s); }));
  document.querySelectorAll('.edit-task-btn').forEach(b => b.addEventListener('click', () => { const t = state.tasks.find(x => x.id === b.dataset.editTask); if (t) openTaskFormModal(t); }));
  document.querySelectorAll('.toggle-task-btn').forEach(b => b.addEventListener('click', () => { const t = state.tasks.find(x => x.id === b.dataset.toggleTask); if (t) { t.enabled = t.enabled === false; t.updatedAt = Date.now(); saveState(); render(); } }));

  document.getElementById('exportBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = buildBackupFilename(new Date());
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Backup exported to Downloads');
  });

  document.getElementById('importInput')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await readFileTextRobust(file);
      await mergeImportedData(text);
    } catch {
      showToast('Could not read JSON — pick from Downloads/Files');
    }
    e.target.value = '';
  });

  document.getElementById('moreSignOutBtn')?.addEventListener('click', openConfirmSignOutModal);
  document.getElementById('resetAllBtn')?.addEventListener('click', openConfirmResetModal);

  document.querySelectorAll('.admin-sub-btn').forEach(b => b.addEventListener('click', () => { adminSubTab = b.dataset.adminTab; render(); }));
  document.querySelectorAll('.admin-view-btn').forEach(b => b.addEventListener('click', () => openUserReadOnlyModal(b.dataset.viewUser)));
  document.querySelectorAll('.admin-act-btn').forEach(b => b.addEventListener('click', async () => {
    if (!isAdminUser) return;
    if (isQuotaBlocked(currentAuthUser?.uid)) { showToast(QUOTA_LIMIT_MESSAGE); return; }
    const targetUid = b.dataset.uid;
    const targetUser = adminUsers.find(u => u.id === targetUid);
    const targetEmailNorm = normalizeEmail(targetUser?.email);
    const ref = doc(db, 'users', targetUid);
    const action = b.dataset.userAction;
    try {
      if (action === 'approve' || action === 'reactivate') {
        await updateDoc(ref, { status: 'approved', disabledUntil: null, deactivatedAt: null });
        const removedIds = new Set();
        if (targetEmailNorm) {
          const dupes = adminUsers.filter(
            u => u.id !== targetUid && normalizeEmail(u.email) === targetEmailNorm && u.status === 'pending'
          );
          for (const d of dupes) {
            try {
              await deleteDoc(doc(db, 'users', d.id));
              removedIds.add(d.id);
            } catch {}
          }
        }
        adminUsers = adminUsers
          .filter(u => !removedIds.has(u.id))
          .map(u => u.id === targetUid ? { ...u, status: 'approved', disabledUntil: null, deactivatedAt: null } : u);
        showToast(action === 'approve' ? 'User approved' : 'User reactivated');
      } else if (action === 'reject') {
        await deleteDoc(ref);
        const removedIds = new Set([targetUid]);
        if (targetEmailNorm) {
          const otherPending = adminUsers.filter(
            u => u.id !== targetUid && normalizeEmail(u.email) === targetEmailNorm && u.status === 'pending'
          );
          for (const d of otherPending) {
            try {
              await deleteDoc(doc(db, 'users', d.id));
              removedIds.add(d.id);
            } catch {}
          }
        }
        adminUsers = adminUsers.filter(u => !removedIds.has(u.id));
        showToast('Request rejected & removed');
      } else if (action === 'deactivate') {
        openModal(`
        <h3 class="text-base font-bold text-white mb-2">Deactivate User?</h3>
        <p class="text-xs text-slate-300 mb-4 leading-relaxed">Are you sure you want to deactivate <strong>${esc(targetUser?.name || targetUser?.email || 'this user')}</strong>? They will be signed out until you reactivate them.</p>
        <div class="flex gap-2">
          <button type="button" id="cancelDeactBtn" class="flex-1 rounded-xl bg-slate-800 py-3 text-xs font-bold text-slate-200">Cancel</button>
          <button type="button" id="confirmDeactBtn" class="flex-1 rounded-xl bg-rose-500 py-3 text-xs font-bold text-white">Confirm Deactivate</button>
        </div>`);
        document.getElementById('cancelDeactBtn').addEventListener('click', closeModal);
        document.getElementById('confirmDeactBtn').addEventListener('click', async () => {
          closeModal();
          try {
            await updateDoc(ref, { status: 'deactivated', disabledUntil: null, deactivatedAt: serverTimestamp() });
            adminUsers = adminUsers.map(u => u.id === targetUid ? { ...u, status: 'deactivated', disabledUntil: null } : u);
            showToast('User deactivated');
            render();
          } catch (err) {
            if (err?.code === 'resource-exhausted') setQuotaBlocked(currentAuthUser?.uid);
            showToast(err?.code === 'resource-exhausted' ? QUOTA_LIMIT_MESSAGE : 'Update failed — check network or quota');
          }
        });
        return;
      }
      render();
    } catch (err) {
      if (err?.code === 'resource-exhausted') setQuotaBlocked(currentAuthUser?.uid);
      showToast(err?.code === 'resource-exhausted' ? QUOTA_LIMIT_MESSAGE : 'Update failed — check network or quota');
    }
  }));
}

async function handleGoogleSignIn() {
  forcedDeactivatedNotice = false;
  currentProfile = null;
  try { await signInWithPopup(auth, googleProvider); }
  catch { showToast('Google Sign-In cancelled or failed'); }
}

async function handleSignOut() {
  cleanupListeners();
  currentProfile = null;
  isAdminUser = false;
  collapsedSlots = {};
  collapsedSlotsDate = '';
  lastRenderedProgress = { date: '', score: 0, isHoliday: false, initialized: false };
  forcedDeactivatedNotice = false;
  await signOut(auth).catch(() => {});
  showToast('Signed out');
}

document.getElementById('googleSignInBtn').addEventListener('click', handleGoogleSignIn);
document.getElementById('gateSignOutBtn').addEventListener('click', openConfirmSignOutModal);
document.getElementById('signOutBtn')?.addEventListener('click', openConfirmSignOutModal);

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const nextTab = btn.dataset.tab;
    if (nextTab !== currentTab) pendingTabAnimation = true;
    currentTab = nextTab;
    if (currentTab !== 'admin') adminFeedbackView = false;
    render();
    if (currentTab === 'today') {
      setTimeout(scrollToActiveSlotIfAny, 80);
    } else {
      smoothScrollToY(0, 380);
    }
  });
});

document.getElementById('modalOverlay').addEventListener('click', e => {
  if (e.target.id === 'modalOverlay') closeModal();
});

window.addEventListener('online', () => {
  if (isQuotaBlocked(currentAuthUser?.uid)) {
    setSyncBadge(false, 'Quota limit');
    return;
  }
  setSyncBadge(Boolean(currentAuthUser), 'Online');
  if (currentAuthUser) {
    syncFromCloudIfNewer('online');
  }
});
window.addEventListener('offline', () => setSyncBadge(false, 'Offline'));
window.addEventListener('resize', syncHeaderHeightVar);
syncHeaderHeightVar();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncFromCloudIfNewer('resume');
  }
});

setTimeout(() => {
  if (!authResolved) {
    const cachedUid = localStorage.getItem(LAST_UID_KEY);
    if (cachedUid && cachedUid === auth.currentUser?.uid) {
      state = loadCachedState(cachedUid);
      lastSyncedAt = loadLastSyncedAt(cachedUid);
      isAdminUser = isAdminEmail(auth.currentUser?.email);
      currentProfile = {
        email: auth.currentUser?.email,
        status: (isAdminUser || hasLocalCache(cachedUid)) ? 'approved' : 'pending'
      };
      if (!getAccessBlockReason(currentProfile)) showAppShell();
      else showAuthGate(PENDING_GATE_CONFIG);
    } else {
      setSyncBadge(false, 'Offline');
      showAuthGate(SIGN_IN_GATE_CONFIG);
    }
  }
}, 2500);

onAuthStateChanged(auth, (user) => {
  authResolved = true;
  currentAuthUser = user;
  if (!user) {
    cleanupListeners();
    currentProfile = null;
    isAdminUser = false;
    setSyncBadge(false, 'Offline');
    if (forcedDeactivatedNotice) {
      showAuthGate(DEACTIVATED_GATE_CONFIG);
    } else {
      showAuthGate(SIGN_IN_GATE_CONFIG);
    }
    return;
  }
  forcedDeactivatedNotice = false;
  startUserListeners(user);
});
