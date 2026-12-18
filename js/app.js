/* ==========================================================================
   DPWH Itinerary of Travel Generator - Auth, Roles, Offline PWA + Supabase
   ========================================================================== */

const STORAGE_KEY = 'dpwh_itinerary_queue_v1';
const OUTBOX_KEY = 'dpwh_offline_outbox_v1';
const SUPABASE_CFG_KEY = 'dpwh_supabase_cfg_v1';
const USERS_KEY = 'dpwh_users_v1';
const SESSION_KEY = 'dpwh_session_v1';
const SIGNATORIES_KEY = 'dpwh_signatories_v1';
const PRINTED_LOG_KEY = 'dpwh_printed_log_v1';
const PENDING_STATUS_KEY = 'dpwh_pending_status_v1';

const DEFAULT_ADMIN = {
    id: 'USR-ADMIN-DEFAULT',
    fullName: 'System Administrator',
    username: 'admin',
    password: 'admin123',
    role: 'admin',
    isActive: true
};

let currentUser = null;
let currentMode = 'permanent';
let queueFilter = 'pending'; // 'all' | 'pending' | 'printed'
let adminSigTab = 'permanent'; // 'permanent' | 'job_order' | 'driver' | 'recommenders' | 'approvers'
let uploadedPhotoDataUrl = null;
let uploadedPhotoName = '';

let supabaseClient = null;
let realtimeChannel = null;
let deferredInstallPrompt = null;

const BTN_INACTIVE_CLASS =
    "px-3.5 py-1.5 text-xs font-bold rounded-md transition-all flex items-center gap-1.5 text-slate-300 hover:text-white";

/* --------------------------------------------------------------------------
   Storage & Outbox Helpers
   -------------------------------------------------------------------------- */

function getQueue() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function saveQueue(queue) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
        updatePendingBadge();
        return true;
    } catch {
        showToast('Local storage full. Delete old printed items or use a smaller photo.', 'error');
        return false;
    }
}

function getOutbox() {
    try {
        const raw = localStorage.getItem(OUTBOX_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function saveOutbox(outbox) {
    try {
        localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
        updateOutboxBadge();
    } catch {
        // Ignore
    }
}

function getLocalUsers() {
    try {
        const raw = localStorage.getItem(USERS_KEY);
        const list = raw ? JSON.parse(raw) : [];
        if (list.length === 0) {
            localStorage.setItem(USERS_KEY, JSON.stringify([DEFAULT_ADMIN]));
            return [DEFAULT_ADMIN];
        }
        return list;
    } catch {
        return [DEFAULT_ADMIN];
    }
}

function saveLocalUsers(users) {
    try {
        localStorage.setItem(USERS_KEY, JSON.stringify(users));
    } catch {
        // Ignore
    }
}

function cloneDefaultSignatories() {
    return {
        permanent: (ITINERARY_DATA.requestors.permanent || []).map((x) => ({ name: x.name, title: x.title, default: !!x.default })),
        job_order: (ITINERARY_DATA.requestors.job_order || []).map((x) => ({ name: x.name, title: x.title, default: !!x.default })),
        driver: (ITINERARY_DATA.requestors.driver || []).map((x) => ({ name: x.name, title: x.title, default: !!x.default })),
        recommenders: (ITINERARY_DATA.recommenders || []).map((x) => ({ name: x.name, title: x.title, default: !!x.default })),
        approvers: (ITINERARY_DATA.approvers || []).map((x) => ({ name: x.name, title: x.title, default: !!x.default }))
    };
}

function getSignatoriesConfig() {
    try {
        const raw = localStorage.getItem(SIGNATORIES_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                const defaults = cloneDefaultSignatories();
                return {
                    permanent: Array.isArray(parsed.permanent) && parsed.permanent.length ? parsed.permanent : defaults.permanent,
                    job_order: Array.isArray(parsed.job_order) && parsed.job_order.length ? parsed.job_order : defaults.job_order,
                    driver: Array.isArray(parsed.driver) && parsed.driver.length ? parsed.driver : defaults.driver,
                    recommenders: Array.isArray(parsed.recommenders) && parsed.recommenders.length ? parsed.recommenders : defaults.recommenders,
                    approvers: Array.isArray(parsed.approvers) && parsed.approvers.length ? parsed.approvers : defaults.approvers
                };
            }
        }
    } catch {
        // Fallback to built-in defaults
    }
    return cloneDefaultSignatories();
}

function saveLocalSignatories(cfg) {
    try {
        localStorage.setItem(SIGNATORIES_KEY, JSON.stringify(cfg));
    } catch {
        showToast('Could not save signatories to local storage.', 'error');
    }
}

function refreshAllSignatoryDropdowns() {
    const cfg = getSignatoriesConfig();
    const recPicker = document.getElementById('pickerRecommender');
    const appPicker = document.getElementById('pickerApprover');
    if (recPicker) populatePersonSelect(recPicker, cfg.recommenders);
    if (appPicker) populatePersonSelect(appPicker, cfg.approvers);
    populateRequestorDropdown();
    handleSignatoryChange();
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getLocalDateKey(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function getPrintedLog() {
    try {
        const raw = localStorage.getItem(PRINTED_LOG_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function savePrintedLog(log) {
    try {
        localStorage.setItem(PRINTED_LOG_KEY, JSON.stringify(log));
    } catch {
        // Ignore
    }
}

function recordPrintedLog(item) {
    if (!item || !item.id) return;
    const now = new Date();
    const entry = {
        id: item.id,
        printedAt: now.toISOString(),
        logDate: getLocalDateKey(now),
        mode: item.mode,
        requestorName: item.requestor ? item.requestor.name : 'Unknown',
        from: item.from || '',
        to: item.to || '',
        travelDate: item.date || '',
        printedBy: currentUser ? currentUser.fullName : 'Co-Admin'
    };
    const log = getPrintedLog().filter((e) => e.id !== item.id);
    log.unshift(entry);
    savePrintedLog(log);
}

function removePrintedLog(id) {
    const log = getPrintedLog().filter((e) => e.id !== id);
    savePrintedLog(log);
}

function getPendingStatusMap() {
    try {
        const raw = localStorage.getItem(PENDING_STATUS_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function setPendingStatus(id, status) {
    const map = getPendingStatusMap();
    map[id] = status;
    try {
        localStorage.setItem(PENDING_STATUS_KEY, JSON.stringify(map));
    } catch {
        // Ignore
    }
}

function clearPendingStatus(id) {
    const map = getPendingStatusMap();
    if (!(id in map)) return;
    delete map[id];
    try {
        localStorage.setItem(PENDING_STATUS_KEY, JSON.stringify(map));
    } catch {
        // Ignore
    }
}

async function syncPendingStatuses() {
    if (!supabaseClient || !navigator.onLine) return;
    const map = getPendingStatusMap();
    const entries = Object.entries(map);
    if (!entries.length) return;
    for (const [id, status] of entries) {
        try {
            const { error } = await supabaseClient
                .from('itineraries')
                .update({ status })
                .eq('id', id);
            if (!error) {
                clearPendingStatus(id);
            } else {
                console.error('Supabase status sync failed:', error.message || error);
            }
        } catch (err) {
            console.error('Supabase status sync error:', err);
        }
    }
}

function renderPrintedLog() {
    const container = document.getElementById('printedLogList');
    const badge = document.getElementById('printedTodayBadge');
    const dateInput = document.getElementById('printedLogDate');
    if (!container || !dateInput) return;

    if (!dateInput.value) {
        dateInput.value = getLocalDateKey();
    }
    const selectedDate = dateInput.value;
    const log = getPrintedLog();
    const filtered = log.filter((entry) => entry.logDate === selectedDate);

    if (badge) badge.innerText = `${filtered.length}`;

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="text-center py-4 px-3 text-slate-400 text-[11px] border border-dashed border-slate-200 rounded-lg">
                No printed itineraries logged for ${escapeHtml(formatDateString(selectedDate))}.
            </div>`;
        return;
    }

    container.innerHTML = filtered.map((entry) => {
        const modeInfo = ITINERARY_DATA.modes[entry.mode] || ITINERARY_DATA.modes.permanent;
        const timeStr = entry.printedAt
            ? new Date(entry.printedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
            : '';
        return `
            <div class="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="px-1.5 py-0.5 text-[9px] font-bold rounded border ${modeInfo.badgeClass}">${modeInfo.label}</span>
                        <span class="text-[11px] font-bold text-slate-800 truncate">${escapeHtml(entry.requestorName)}</span>
                    </div>
                    <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(entry.from)} - ${escapeHtml(entry.to)} • ${escapeHtml(formatDateString(entry.travelDate))}</div>
                </div>
                <div class="text-right shrink-0">
                    <div class="text-[10px] font-bold text-emerald-700">${escapeHtml(timeStr)}</div>
                    <div class="text-[9px] text-slate-400">${escapeHtml(entry.printedBy || '')}</div>
                </div>
            </div>`;
    }).join('');
}

function updatePendingBadge() {
    const queue = getQueue();
    const pendingCount = queue.filter((item) => item.status === 'pending').length;
    const badge = document.getElementById('pendingBadge');
    if (!badge) return;
    if (pendingCount > 0) {
        badge.innerText = `${pendingCount} pending`;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

const BG_DB_NAME = 'dpwh_bg_sync_db';
const BG_DB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_META = 'meta';

function openBgDb() {
    return new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) return reject(new Error('IndexedDB unavailable'));
        const req = indexedDB.open(BG_DB_NAME, BG_DB_VERSION);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
                db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_META)) {
                db.createObjectStore(STORE_META, { keyPath: 'key' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function saveBgSupabaseConfig(cfg) {
    try {
        const db = await openBgDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_META, 'readwrite');
            const store = tx.objectStore(STORE_META);
            if (cfg && cfg.url && cfg.anonKey) {
                store.put({ key: 'supabase_cfg', url: cfg.url, anonKey: cfg.anonKey });
            } else {
                store.delete('supabase_cfg');
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch {
        // Ignore if IndexedDB is unavailable
    }
}

async function enqueueBgSync(row) {
    try {
        const db = await openBgDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_OUTBOX, 'readwrite');
            tx.objectStore(STORE_OUTBOX).put(row);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
        if ('serviceWorker' in navigator && 'SyncManager' in window) {
            const reg = await navigator.serviceWorker.ready;
            await reg.sync.register('sync-itineraries');
        }
    } catch {
        // Fallback to foreground outbox sync
    }
}

async function clearBgOutboxIds(ids) {
    if (!Array.isArray(ids) || !ids.length) return;
    try {
        const db = await openBgDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_OUTBOX, 'readwrite');
            const store = tx.objectStore(STORE_OUTBOX);
            ids.forEach((id) => store.delete(id));
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch {
        // Ignore
    }
}

function updateOutboxBadge() {
    const outbox = getOutbox();
    const outboxPill = document.getElementById('outboxBadge');
    if (!outboxPill) return;
    if (outbox.length > 0) {
        outboxPill.innerText = `${outbox.length} queued offline`;
        outboxPill.classList.remove('hidden');
    } else {
        outboxPill.classList.add('hidden');
    }
}

function showToast(message, type = 'success') {
    const toast = document.getElementById('toastBanner');
    if (!toast) return;
    toast.innerText = message;
    toast.className = type === 'error'
        ? 'no-print fixed bottom-4 right-4 z-50 bg-red-600 text-white text-xs font-semibold px-4 py-2.5 rounded-lg shadow-lg transition-all'
        : 'no-print fixed bottom-4 right-4 z-50 bg-emerald-600 text-white text-xs font-semibold px-4 py-2.5 rounded-lg shadow-lg transition-all';
    toast.classList.remove('hidden');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => {
        toast.classList.add('hidden');
    }, 3400);
}

/* --------------------------------------------------------------------------
   Supabase Client, Realtime & Auto-Sync
   -------------------------------------------------------------------------- */

function getActiveSupabaseConfig() {
    if (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey) {
        return { url: SUPABASE_CONFIG.url.trim(), anonKey: SUPABASE_CONFIG.anonKey.trim() };
    }
    try {
        const saved = localStorage.getItem(SUPABASE_CFG_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed.url && parsed.anonKey) return parsed;
        }
    } catch {
        // Ignore
    }
    return { url: '', anonKey: '' };
}

function dbRowToUser(row) {
    return {
        id: row.id,
        createdAt: row.created_at,
        fullName: row.full_name,
        username: row.username,
        password: row.password,
        role: row.role,
        isActive: row.is_active !== false
    };
}

function userToDbRow(u) {
    return {
        id: u.id,
        created_at: u.createdAt || new Date().toISOString(),
        full_name: u.fullName,
        username: u.username,
        password: u.password,
        role: u.role,
        is_active: u.isActive !== false
    };
}

function dbRowToItem(row) {
    return {
        id: row.id,
        createdAt: row.created_at,
        status: row.status || 'pending',
        mode: row.mode,
        date: row.travel_date,
        from: row.origin,
        to: row.destination,
        purpose: row.purpose || '',
        createdBy: row.created_by || '',
        requestor: {
            name: row.requestor_name,
            title: row.requestor_title || '',
            raw: row.requestor_raw || `${row.requestor_name}|${row.requestor_title || ''}`
        },
        recommender: { raw: row.recommender_raw || '' },
        approver: { raw: row.approver_raw || '' },
        photoDataUrl: row.photo_data_url || null,
        photoName: row.photo_name || ''
    };
}

function itemToDbRow(item) {
    return {
        id: item.id,
        created_at: item.createdAt || new Date().toISOString(),
        status: item.status || 'pending',
        mode: item.mode,
        travel_date: item.date,
        origin: item.from,
        destination: item.to,
        purpose: item.purpose || '',
        requestor_name: item.requestor.name,
        requestor_title: item.requestor.title || '',
        requestor_raw: item.requestor.raw || '',
        recommender_raw: item.recommender ? item.recommender.raw : '',
        approver_raw: item.approver ? item.approver.raw : '',
        photo_data_url: item.photoDataUrl || null,
        photo_name: item.photoName || '',
        created_by: item.createdBy || ''
    };
}

async function initSupabase() {
    const cfg = getActiveSupabaseConfig();
    await saveBgSupabaseConfig(cfg);
    if (!cfg.url || !cfg.anonKey || !window.supabase) {
        updateNetworkStatus();
        return;
    }

    try {
        supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey);
        await fetchSupabaseUsers();
        await fetchSupabaseSignatories();
        await syncOfflineOutbox();
        await syncPendingStatuses();
        await fetchSupabaseQueue();
        subscribeRealtime();
    } catch (err) {
        console.error('Supabase init failed:', err);
        supabaseClient = null;
    }
    updateNetworkStatus();
}

async function fetchSupabaseUsers() {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { data, error } = await supabaseClient
            .from('app_users')
            .select('*')
            .order('created_at', { ascending: true });

        if (error) {
            console.error('Supabase fetch users failed:', error.message || error);
            return;
        }
        if (Array.isArray(data) && data.length > 0) {
            saveLocalUsers(data.map(dbRowToUser));
            if (currentUser && currentUser.role === 'admin') {
                renderAdminUsers();
            }
        }
    } catch (err) {
        console.error('Supabase fetch users error:', err);
    }
}


async function fetchSupabaseSignatories(showFeedback = false) {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { data, error } = await supabaseClient
            .from('app_signatories')
            .select('category, name, title, is_default, sort_order')
            .order('sort_order', { ascending: true });

        if (error) {
            console.error('Supabase fetch signatories failed:', error.message || error);
            if (showFeedback) {
                showToast('Could not refresh signatories from Supabase.', 'error');
            }
            return;
        }

        if (Array.isArray(data) && data.length > 0) {
            const grouped = { permanent: [], job_order: [], driver: [], recommenders: [], approvers: [] };
            data.forEach((row) => {
                if (grouped[row.category]) {
                    grouped[row.category].push({
                        name: row.name,
                        title: row.title || '',
                        default: !!row.is_default
                    });
                }
            });
            const merged = getSignatoriesConfig();
            Object.keys(grouped).forEach((cat) => {
                if (grouped[cat].length > 0) merged[cat] = grouped[cat];
            });
            saveLocalSignatories(merged);
            refreshAllSignatoryDropdowns();
            if (currentUser && currentUser.role === 'admin') {
                renderAdminSignatories();
            }
            if (showFeedback) {
                showToast('Signatories synced from Supabase.');
            }
        } else if (showFeedback) {
            showToast('No custom signatories in Supabase yet. Using current list.');
        }
    } catch (err) {
        console.error('Supabase fetch signatories error:', err);
    }
}

async function syncCategoryToSupabase(category, list) {
    if (!supabaseClient || !navigator.onLine) return false;
    try {
        const { error: delError } = await supabaseClient
            .from('app_signatories')
            .delete()
            .eq('category', category);

        if (delError) {
            console.error('Supabase delete signatories failed:', delError.message || delError);
            return false;
        }

        if (list.length === 0) return true;

        const rows = list.map((entry, idx) => ({
            id: `${category}_${idx}_${Date.now().toString(36)}`,
            category,
            name: entry.name,
            title: entry.title || '',
            is_default: !!entry.default,
            sort_order: idx
        }));

        const { error: insError } = await supabaseClient
            .from('app_signatories')
            .insert(rows);

        if (insError) {
            console.error('Supabase insert signatories failed:', insError.message || insError);
            return false;
        }
        return true;
    } catch (err) {
        console.error('Supabase sync signatories error:', err);
        return false;
    }
}

async function fetchSupabaseQueue() {
    if (!supabaseClient || !navigator.onLine) return;
    try {
        const { data, error } = await supabaseClient
            .from('itineraries')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) {
            console.error('Supabase fetch queue failed:', error.message || error);
            return;
        }
        if (Array.isArray(data)) {
            const pendingMap = getPendingStatusMap();
            const mapped = data.map(dbRowToItem).map((item) => {
                if (item.id in pendingMap) {
                    item.status = pendingMap[item.id];
                }
                return item;
            });
            saveQueue(mapped);
            if (currentUser && currentUser.role === 'coadmin') {
                renderCoAdminQueue();
                renderPrintedLog();
            }
            if (currentUser && currentUser.role === 'admin') {
                renderAdminStats();
            }
        }
    } catch (err) {
        console.error('Supabase fetch queue error:', err);
    }
}

function subscribeRealtime() {
    if (!supabaseClient) return;
    if (realtimeChannel) {
        supabaseClient.removeChannel(realtimeChannel);
    }

    realtimeChannel = supabaseClient
        .channel('dpwh-realtime')
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'itineraries' },
            (payload) => {
                fetchSupabaseQueue();
                if (payload.eventType === 'INSERT' && currentUser && currentUser.role === 'coadmin') {
                    const name = payload.new && payload.new.requestor_name ? payload.new.requestor_name : 'User';
                    showToast(`New itinerary received from ${name}!`);
                }
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'app_users' },
            () => {
                fetchSupabaseUsers();
            }
        )
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'app_signatories' },
            () => {
                fetchSupabaseSignatories();
            }
        )
        .subscribe();
}

async function syncOfflineOutbox() {
    if (!supabaseClient || !navigator.onLine) return;
    const outbox = getOutbox();
    if (outbox.length === 0) return;

    const rows = outbox.map(itemToDbRow);
    const { error } = await supabaseClient
        .from('itineraries')
        .upsert(rows, { onConflict: 'id' });

    if (!error) {
        await clearBgOutboxIds(rows.map((r) => r.id));
        saveOutbox([]);
        showToast(`Synced ${rows.length} offline itinerary(s) to Supabase!`);
        await fetchSupabaseQueue();
    }
}

/* --------------------------------------------------------------------------
   Authentication (Login / Logout / Role-Based View)
   -------------------------------------------------------------------------- */

function restoreSession() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (raw) {
            currentUser = JSON.parse(raw);
            renderRoleView();
            return;
        }
    } catch {
        // Ignore
    }
    showLoginPage();
}

function showLoginPage() {
    document.getElementById('loginPage').classList.remove('hidden');
    document.getElementById('appShell').classList.add('hidden');
}

async function handleLogin(event) {
    event.preventDefault();
    const username = (document.getElementById('loginUsername').value || '').trim().toLowerCase();
    const password = document.getElementById('loginPassword').value || '';
    const errEl = document.getElementById('loginError');
    errEl.classList.add('hidden');

    if (!username || !password) {
        errEl.innerText = 'Please enter your username and password.';
        errEl.classList.remove('hidden');
        return;
    }

    // Refresh users from Supabase if online
    if (supabaseClient && navigator.onLine) {
        await fetchSupabaseUsers();
    }

    const users = getLocalUsers();
    const matched = users.find(
        (u) => u.username.toLowerCase() === username && u.password === password
    );

    if (!matched) {
        errEl.innerText = 'Invalid username or password.';
        errEl.classList.remove('hidden');
        return;
    }

    if (!matched.isActive) {
        errEl.innerText = 'This account has been disabled by the Admin.';
        errEl.classList.remove('hidden');
        return;
    }

    currentUser = {
        id: matched.id,
        fullName: matched.fullName,
        username: matched.username,
        role: matched.role
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(currentUser));

    document.getElementById('loginUsername').value = '';
    document.getElementById('loginPassword').value = '';

    renderRoleView();
    showToast(`Welcome, ${currentUser.fullName}!`);
}

function handleLogout() {
    currentUser = null;
    localStorage.removeItem(SESSION_KEY);
    showLoginPage();
}

function togglePasswordVisibility() {
    const input = document.getElementById('loginPassword');
    const icon = document.getElementById('eyeIcon');
    if (input.type === 'password') {
        input.type = 'text';
        icon.className = 'ph-bold ph-eye-slash text-slate-500';
    } else {
        input.type = 'password';
        icon.className = 'ph-bold ph-eye text-slate-500';
    }
}

function renderRoleView() {
    if (!currentUser) {
        showLoginPage();
        return;
    }

    document.getElementById('loginPage').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');

    const roleLabels = {
        admin: 'Admin',
        coadmin: 'Co-Admin (Print)',
        user: 'User (Generate)'
    };

    document.getElementById('headerUserName').innerText = currentUser.fullName;
    document.getElementById('headerUserRole').innerText = roleLabels[currentUser.role] || currentUser.role;

    const adminPage = document.getElementById('adminPage');
    const workspacePage = document.getElementById('workspacePage');
    const userPane = document.getElementById('userControlPane');
    const coAdminPane = document.getElementById('coAdminPane');
    const modeTabsBar = document.getElementById('modeTabsBar');
    const btnPrintHeader = document.getElementById('btnPrintHeader');

    if (currentUser.role === 'admin') {
        adminPage.classList.remove('hidden');
        workspacePage.classList.add('hidden');
        modeTabsBar.classList.add('hidden');
        btnPrintHeader.classList.add('hidden');
        renderAdminUsers();
        renderAdminStats();
        renderAdminSignatories();
    } else if (currentUser.role === 'coadmin') {
        adminPage.classList.add('hidden');
        workspacePage.classList.remove('hidden');
        userPane.classList.add('hidden');
        coAdminPane.classList.remove('hidden');
        modeTabsBar.classList.add('hidden');
        btnPrintHeader.classList.remove('hidden');
        renderCoAdminQueue();
        renderPrintedLog();
        fetchSupabaseQueue();
    } else {
        // user role (Generator)
        adminPage.classList.add('hidden');
        workspacePage.classList.remove('hidden');
        userPane.classList.remove('hidden');
        coAdminPane.classList.add('hidden');
        modeTabsBar.classList.remove('hidden');
        btnPrintHeader.classList.add('hidden');
    }
}

/* --------------------------------------------------------------------------
   Admin Page: Account Management
   -------------------------------------------------------------------------- */

function renderAdminStats() {
    const users = getLocalUsers();
    const queue = getQueue();
    document.getElementById('statTotalUsers').innerText = users.length;
    document.getElementById('statPendingPrint').innerText = queue.filter((i) => i.status === 'pending').length;
    document.getElementById('statPrinted').innerText = queue.filter((i) => i.status === 'printed').length;
}

async function createUserAccount(event) {
    event.preventDefault();
    const fullName = (document.getElementById('newAccName').value || '').trim();
    const username = (document.getElementById('newAccUsername').value || '').trim().toLowerCase();
    const password = document.getElementById('newAccPassword').value || '';
    const role = document.getElementById('newAccRole').value;

    if (!fullName || !username || !password) {
        showToast('Please complete all account fields.', 'error');
        return;
    }

    const users = getLocalUsers();
    if (users.some((u) => u.username.toLowerCase() === username)) {
        showToast('Username already exists.', 'error');
        return;
    }

    const newUser = {
        id: 'USR-' + Date.now().toString(36).toUpperCase(),
        createdAt: new Date().toISOString(),
        fullName,
        username,
        password,
        role,
        isActive: true
    };

    users.push(newUser);
    saveLocalUsers(users);

    if (supabaseClient && navigator.onLine) {
        const { error } = await supabaseClient.from('app_users').insert([userToDbRow(newUser)]);
        if (error) {
            showToast('Saved locally, but Supabase sync failed: ' + error.message, 'error');
        } else {
            showToast(`Account "${username}" created & synced!`);
        }
    } else {
        showToast(`Account "${username}" created locally!`);
    }

    document.getElementById('newAccName').value = '';
    document.getElementById('newAccUsername').value = '';
    document.getElementById('newAccPassword').value = '';
    renderAdminUsers();
    renderAdminStats();
}

async function toggleUserActive(id) {
    const users = getLocalUsers();
    const target = users.find((u) => u.id === id);
    if (!target) return;

    if (currentUser && target.id === currentUser.id) {
        showToast('You cannot disable your own active Admin account.', 'error');
        return;
    }

    target.isActive = !target.isActive;
    saveLocalUsers(users);
    renderAdminUsers();

    if (supabaseClient && navigator.onLine) {
        await supabaseClient.from('app_users').update({ is_active: target.isActive }).eq('id', id);
    }
}

async function deleteUserAccount(id) {
    const users = getLocalUsers();
    const target = users.find((u) => u.id === id);
    if (!target) return;

    if (currentUser && target.id === currentUser.id) {
        showToast('You cannot delete your own active Admin account.', 'error');
        return;
    }

    const updated = users.filter((u) => u.id !== id);
    saveLocalUsers(updated);
    renderAdminUsers();
    renderAdminStats();

    if (supabaseClient && navigator.onLine) {
        await supabaseClient.from('app_users').delete().eq('id', id);
    }
    showToast(`Deleted account "${target.username}".`);
}

function renderAdminUsers() {
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;

    const users = getLocalUsers();
    const roleBadges = {
        admin: 'bg-purple-100 text-purple-800 border-purple-200',
        coadmin: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        user: 'bg-blue-100 text-blue-800 border-blue-200'
    };
    const roleNames = {
        admin: 'Admin',
        coadmin: 'Co-Admin (Print)',
        user: 'User (Generate)'
    };

    tbody.innerHTML = users.map((u) => {
        const badge = roleBadges[u.role] || roleBadges.user;
        const statusPill = u.isActive
            ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-100 text-emerald-700">Active</span>'
            : '<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-red-100 text-red-700">Disabled</span>';

        return `
            <tr class="border-b border-slate-100 hover:bg-slate-50 text-xs">
                <td class="py-2.5 px-3 font-bold text-slate-800">${u.fullName}</td>
                <td class="py-2.5 px-3 font-mono text-slate-600">${u.username}</td>
                <td class="py-2.5 px-3">
                    <span class="px-2 py-0.5 text-[10px] font-bold rounded border ${badge}">${roleNames[u.role] || u.role}</span>
                </td>
                <td class="py-2.5 px-3">${statusPill}</td>
                <td class="py-2.5 px-3 text-right space-x-1">
                    <button onclick="toggleUserActive('${u.id}')" class="px-2 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded">
                        ${u.isActive ? 'Disable' : 'Enable'}
                    </button>
                    <button onclick="deleteUserAccount('${u.id}')" class="px-2 py-1 text-[11px] font-semibold bg-red-50 hover:bg-red-100 text-red-600 rounded">
                        Delete
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

/* --------------------------------------------------------------------------
   Admin Page: Custom Requestors & Signatories Manager
   -------------------------------------------------------------------------- */

function setAdminSigTab(category) {
    adminSigTab = category;
    ['permanent', 'job_order', 'driver', 'recommenders', 'approvers'].forEach((key) => {
        const btn = document.getElementById(`sigTab_${key}`);
        if (!btn) return;
        btn.className = key === category
            ? 'px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-900 text-white transition'
            : 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 transition';
    });
    cancelSignatoryEdit();
    renderAdminSignatories();
}

function renderAdminSignatories() {
    const tbody = document.getElementById('adminSignatoriesTableBody');
    if (!tbody) return;

    const cfg = getSignatoriesConfig();
    const list = cfg[adminSigTab] || [];

    if (list.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4" class="py-6 text-center text-xs text-slate-400">
                    No entries yet. Use the form to add one.
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = list.map((item, index) => {
        const defaultBadge = item.default
            ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-100 text-emerald-700">Default</span>'
            : `<button type="button" onclick="setSignatoryDefault(${index})" class="px-2 py-0.5 text-[10px] font-semibold rounded bg-slate-100 hover:bg-slate-200 text-slate-600">Set Default</button>`;

        return `
            <tr class="border-b border-slate-100 hover:bg-slate-50 text-xs">
                <td class="py-2.5 px-3 font-bold text-slate-800">${escapeHtml(item.name)}</td>
                <td class="py-2.5 px-3 text-slate-600 whitespace-pre-line leading-snug">${escapeHtml(item.title)}</td>
                <td class="py-2.5 px-3">${defaultBadge}</td>
                <td class="py-2.5 px-3 text-right space-x-1 whitespace-nowrap">
                    <button type="button" onclick="editSignatoryEntry(${index})" class="px-2 py-1 text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded">
                        Edit
                    </button>
                    <button type="button" onclick="deleteSignatoryEntry(${index})" class="px-2 py-1 text-[11px] font-semibold bg-red-50 hover:bg-red-100 text-red-600 rounded">
                        Delete
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

function editSignatoryEntry(index) {
    const cfg = getSignatoriesConfig();
    const item = (cfg[adminSigTab] || [])[index];
    if (!item) return;

    document.getElementById('sigEditIndex').value = String(index);
    document.getElementById('sigInputName').value = item.name || '';
    document.getElementById('sigInputTitle').value = item.title || '';
    document.getElementById('sigInputDefault').checked = !!item.default;
    document.getElementById('sigFormTitle').innerText = 'Edit Entry';
    document.getElementById('btnSaveSigEntry').innerHTML = '<i class="ph-bold ph-floppy-disk"></i> Update Entry';
    document.getElementById('btnCancelSigEdit').classList.remove('hidden');
}

function cancelSignatoryEdit() {
    const idxInput = document.getElementById('sigEditIndex');
    if (!idxInput) return;
    idxInput.value = '';
    document.getElementById('sigInputName').value = '';
    document.getElementById('sigInputTitle').value = '';
    document.getElementById('sigInputDefault').checked = false;
    document.getElementById('sigFormTitle').innerText = 'Add Entry';
    document.getElementById('btnSaveSigEntry').innerHTML = '<i class="ph-bold ph-floppy-disk"></i> Save Entry';
    document.getElementById('btnCancelSigEdit').classList.add('hidden');
}

async function saveSignatoryEntry(event) {
    event.preventDefault();
    const name = (document.getElementById('sigInputName').value || '').trim();
    const title = (document.getElementById('sigInputTitle').value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n');
    const isDefault = !!document.getElementById('sigInputDefault').checked;
    const editIdxRaw = document.getElementById('sigEditIndex').value;

    if (!name || !title) {
        showToast('Please enter both full name and designation.', 'error');
        return;
    }

    const cfg = getSignatoriesConfig();
    const list = cfg[adminSigTab] ? [...cfg[adminSigTab]] : [];

    if (isDefault) {
        list.forEach((entry) => { entry.default = false; });
    }

    if (editIdxRaw !== '') {
        const idx = parseInt(editIdxRaw, 10);
        if (idx >= 0 && idx < list.length) {
            list[idx] = { name, title, default: isDefault };
        }
    } else {
        list.push({ name, title, default: isDefault || list.length === 0 });
    }

    cfg[adminSigTab] = list;
    saveLocalSignatories(cfg);
    refreshAllSignatoryDropdowns();
    renderAdminSignatories();
    cancelSignatoryEdit();

    const synced = await syncCategoryToSupabase(adminSigTab, list);
    if (supabaseClient && navigator.onLine) {
        showToast(synced ? 'Saved & synced to Supabase!' : 'Saved locally (Supabase sync failed — check console).', synced ? 'success' : 'error');
    } else {
        showToast('Saved locally!');
    }
}

async function setSignatoryDefault(index) {
    const cfg = getSignatoriesConfig();
    const list = cfg[adminSigTab] ? [...cfg[adminSigTab]] : [];
    if (index < 0 || index >= list.length) return;

    list.forEach((entry, idx) => { entry.default = idx === index; });
    cfg[adminSigTab] = list;
    saveLocalSignatories(cfg);
    refreshAllSignatoryDropdowns();
    renderAdminSignatories();

    const synced = await syncCategoryToSupabase(adminSigTab, list);
    if (supabaseClient && navigator.onLine && !synced) {
        showToast('Default updated locally (Supabase sync failed).', 'error');
    } else {
        showToast(`Set "${list[index].name}" as default.`);
    }
}

async function deleteSignatoryEntry(index) {
    const cfg = getSignatoriesConfig();
    const list = cfg[adminSigTab] ? [...cfg[adminSigTab]] : [];
    if (index < 0 || index >= list.length) return;

    if (list.length <= 1) {
        showToast('At least one entry must remain in this list.', 'error');
        return;
    }

    const removed = list.splice(index, 1)[0];
    if (removed.default && list.length > 0) {
        list[0].default = true;
    }

    cfg[adminSigTab] = list;
    saveLocalSignatories(cfg);
    refreshAllSignatoryDropdowns();
    renderAdminSignatories();
    cancelSignatoryEdit();

    const synced = await syncCategoryToSupabase(adminSigTab, list);
    if (supabaseClient && navigator.onLine && !synced) {
        showToast('Deleted locally (Supabase sync failed).', 'error');
    } else {
        showToast(`Deleted "${removed.name}".`);
    }
}

async function resetSignatoriesToDefault() {
    if (!confirm('Reset all requestors and signatories back to the built-in defaults?')) return;
    const defaults = cloneDefaultSignatories();
    saveLocalSignatories(defaults);
    refreshAllSignatoryDropdowns();
    renderAdminSignatories();
    cancelSignatoryEdit();

    if (supabaseClient && navigator.onLine) {
        const categories = ['permanent', 'job_order', 'driver', 'recommenders', 'approvers'];
        let allSynced = true;
        for (const cat of categories) {
            const ok = await syncCategoryToSupabase(cat, defaults[cat]);
            if (!ok) allSynced = false;
        }
        showToast(allSynced ? 'Reset to defaults & synced!' : 'Reset locally (Supabase sync failed).', allSynced ? 'success' : 'error');
    } else {
        showToast('Reset to built-in defaults.');
    }
}

/* --------------------------------------------------------------------------
   Supabase Settings Modal
   -------------------------------------------------------------------------- */

function openSupabaseModal() {
    const cfg = getActiveSupabaseConfig();
    document.getElementById('inputSbUrl').value = cfg.url || '';
    document.getElementById('inputSbKey').value = cfg.anonKey || '';
    document.getElementById('supabaseModal').classList.remove('hidden');
}

function closeSupabaseModal() {
    document.getElementById('supabaseModal').classList.add('hidden');
}

async function saveSupabaseSettings() {
    const url = document.getElementById('inputSbUrl').value.trim();
    const anonKey = document.getElementById('inputSbKey').value.trim();

    localStorage.setItem(SUPABASE_CFG_KEY, JSON.stringify({ url, anonKey }));
    await saveBgSupabaseConfig({ url, anonKey });
    closeSupabaseModal();

    if (url && anonKey) {
        await initSupabase();
        showToast('Supabase connected! Realtime sync active.');
    } else {
        supabaseClient = null;
        updateNetworkStatus();
        showToast('Supabase cleared. Running in local offline mode.');
    }
}

/* --------------------------------------------------------------------------
   Dropdown & Mode Helpers
   -------------------------------------------------------------------------- */

function populatePersonSelect(selectEl, list) {
    selectEl.innerHTML = '';
    list.forEach((item) => {
        const opt = document.createElement('option');
        const singleLineTitle = String(item.title || '').replace(/\s*\r?\n\s*/g, ', ');
        opt.value = `${item.name}|${item.title}`;
        opt.textContent = item.label || `${item.name} - ${singleLineTitle}`;
        if (item.default) opt.selected = true;
        selectEl.appendChild(opt);
    });
}

function populateTownSelects() {
    const pickerFrom = document.getElementById('pickerFrom');
    const pickerTo = document.getElementById('pickerTo');

    [pickerFrom, pickerTo].forEach((picker, index) => {
        const defaultTown = index === 0 ? ITINERARY_DATA.defaultFrom : ITINERARY_DATA.defaultTo;
        picker.innerHTML = '';
        ITINERARY_DATA.towns.forEach((town) => {
            const opt = document.createElement('option');
            opt.value = town;
            opt.textContent = town;
            if (town === defaultTown) opt.selected = true;
            picker.appendChild(opt);
        });
    });
}

function populateRequestorDropdown() {
    const picker = document.getElementById('pickerRequestor');
    const cfg = getSignatoriesConfig();
    const list = cfg[currentMode] || [];
    populatePersonSelect(picker, list);
}

function switchMode(mode) {
    const config = ITINERARY_DATA.modes[mode];
    if (!config) return;

    currentMode = mode;

    const modeButtons = {
        permanent: document.getElementById('btnModePermanent'),
        job_order: document.getElementById('btnModeJobOrder'),
        driver: document.getElementById('btnModeDriver')
    };

    Object.entries(modeButtons).forEach(([key, btn]) => {
        if (btn) {
            btn.className = key === mode ? config.btnActiveClass : BTN_INACTIVE_CLASS;
        }
    });

    document.getElementById('modeBanner').className = config.bannerClass;
    document.getElementById('modeTitle').innerText = config.title;
    document.getElementById('modeSub').innerText = config.subtitle;
    document.getElementById('modeIcon').className = config.iconClass;

    document.getElementById('labelRequestor').innerText = config.labelRequestor;
    document.getElementById('labelApprover').innerText = config.labelApprover;

    const recommenderContainer = document.getElementById('recommenderContainer');
    const sigLayoutDriver = document.getElementById('sigLayoutDriver');
    const sigLayoutStaff = document.getElementById('sigLayoutStaff');

    if (config.showRecommender) {
        recommenderContainer.classList.remove('hidden');
        sigLayoutDriver.classList.remove('hidden');
        sigLayoutStaff.classList.add('hidden');
    } else {
        recommenderContainer.classList.add('hidden');
        sigLayoutDriver.classList.add('hidden');
        sigLayoutStaff.classList.remove('hidden');
    }

    const docTitle = document.getElementById('docTitle');
    if (docTitle) docTitle.innerText = config.docTitle;

    populateRequestorDropdown();
    handleSignatoryChange();
}

/* --------------------------------------------------------------------------
   Form & Signatory Synchronization
   -------------------------------------------------------------------------- */

function formatDateString(dateVal) {
    if (!dateVal) return '';
    const parts = dateVal.split('-');
    if (parts.length === 3) {
        const year = parts[0];
        const monthIndex = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const months = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
        ];
        if (monthIndex >= 0 && monthIndex < 12) {
            return `${months[monthIndex]} ${day}, ${year}`;
        }
    }
    return dateVal;
}

function updateForm() {
    const dateVal = document.getElementById('inputDate').value;
    const formattedDate = formatDateString(dateVal);
    document.getElementById('dispDocDate').innerText = formattedDate;
    document.getElementById('dispTravelDate').innerText = formattedDate;

    const fromTown = document.getElementById('pickerFrom').value;
    const toTown = document.getElementById('pickerTo').value;
    document.getElementById('dispDestination').innerText = `${fromTown} - ${toTown}`;

    document.getElementById('dispPurpose').innerText = document.getElementById('inputPurpose').value;
}

function handleSignatoryChange() {
    const config = ITINERARY_DATA.modes[currentMode];
    const isThreeTier = config ? config.showRecommender : true;

    const reqPicker = document.getElementById('pickerRequestor');
    if (reqPicker.value) {
        const [name = '', title = ''] = reqPicker.value.split('|');
        const nameUpper = name.toUpperCase();

        if (isThreeTier) {
            document.getElementById('drvRequestorName').innerText = nameUpper;
            document.getElementById('drvRequestorTitle').innerText = title;
        } else {
            document.getElementById('stfRequestorName').innerText = nameUpper;
            document.getElementById('stfRequestorTitle').innerText = title;
        }
    }

    const recPicker = document.getElementById('pickerRecommender');
    if (recPicker.value && isThreeTier) {
        const [name = '', title = ''] = recPicker.value.split('|');
        document.getElementById('drvRecommenderName').innerText = name.toUpperCase();
        document.getElementById('drvRecommenderTitle').innerText = title;
    }

    const appPicker = document.getElementById('pickerApprover');
    if (appPicker.value) {
        const [name = '', title = ''] = appPicker.value.split('|');
        const nameUpper = name.toUpperCase();

        if (isThreeTier) {
            document.getElementById('drvApproverName').innerText = nameUpper;
            document.getElementById('drvApproverTitle').innerText = title;
        } else {
            document.getElementById('stfApproverName').innerText = nameUpper;
            document.getElementById('stfApproverTitle').innerText = title;
        }
    }
}

/* --------------------------------------------------------------------------
   Upload Picture (Compressed for Fast Offline Storage & Supabase)
   -------------------------------------------------------------------------- */

function handlePhotoUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    uploadedPhotoName = file.name;
    const reader = new FileReader();
    reader.onload = function (e) {
        const img = new Image();
        img.onload = function () {
            const maxWidth = 800;
            const scale = img.width > maxWidth ? maxWidth / img.width : 1;
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            uploadedPhotoDataUrl = canvas.toDataURL('image/jpeg', 0.72);
            renderPhotoPreview();
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function renderPhotoPreview() {
    const previewBox = document.getElementById('photoPreviewBox');
    const previewImg = document.getElementById('photoPreviewImg');
    const previewName = document.getElementById('photoPreviewName');

    if (uploadedPhotoDataUrl) {
        previewImg.src = uploadedPhotoDataUrl;
        previewName.innerText = uploadedPhotoName || 'Attached Photo';
        previewBox.classList.remove('hidden');
    } else {
        previewImg.src = '';
        previewName.innerText = '';
        previewBox.classList.add('hidden');
    }
}

function clearUploadedPhoto() {
    uploadedPhotoDataUrl = null;
    uploadedPhotoName = '';
    const input = document.getElementById('inputPhotoUpload');
    if (input) input.value = '';
    renderPhotoPreview();
}

/* --------------------------------------------------------------------------
   Build & Send Itinerary Payload (Supabase Realtime + Offline Outbox)
   -------------------------------------------------------------------------- */

function buildCurrentPayload() {
    const [reqName = '', reqTitle = ''] = (document.getElementById('pickerRequestor').value || '').split('|');
    const [recName = '', recTitle = ''] = (document.getElementById('pickerRecommender').value || '').split('|');
    const [appName = '', appTitle = ''] = (document.getElementById('pickerApprover').value || '').split('|');

    return {
        id: 'IT-' + Date.now().toString(36).toUpperCase(),
        createdAt: new Date().toISOString(),
        status: 'pending',
        mode: currentMode,
        date: document.getElementById('inputDate').value,
        from: document.getElementById('pickerFrom').value,
        to: document.getElementById('pickerTo').value,
        purpose: document.getElementById('inputPurpose').value.trim(),
        createdBy: currentUser ? currentUser.fullName : 'User',
        requestor: { name: reqName, title: reqTitle, raw: document.getElementById('pickerRequestor').value },
        recommender: { name: recName, title: recTitle, raw: document.getElementById('pickerRecommender').value },
        approver: { name: appName, title: appTitle, raw: document.getElementById('pickerApprover').value },
        photoDataUrl: uploadedPhotoDataUrl,
        photoName: uploadedPhotoName
    };
}

async function sendToCoAdminQueue() {
    const payload = buildCurrentPayload();
    const queue = getQueue();
    queue.unshift(payload);
    saveQueue(queue);

    if (supabaseClient && navigator.onLine) {
        const { error } = await supabaseClient
            .from('itineraries')
            .insert([itemToDbRow(payload)]);

        if (!error) {
            showToast(`Sent to Co-Admin in Realtime (${ITINERARY_DATA.modes[payload.mode].label})`);
            return;
        }
    }

    const outbox = getOutbox();
    outbox.push(payload);
    saveOutbox(outbox);
    await enqueueBgSync(itemToDbRow(payload));
    showToast('Saved offline! Will auto-send to Co-Admin once online.');
}

function exportItineraryFile() {
    const payload = buildCurrentPayload();
    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (payload.requestor.name || 'Itinerary').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.href = url;
    a.download = `${payload.id}_${safeName}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported .json file!');
}

function copyTransferCode() {
    const payload = buildCurrentPayload();
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(encoded).then(() => {
            showToast('Transfer Code copied!');
        }).catch(() => {
            prompt('Copy this Transfer Code:', encoded);
        });
    } else {
        prompt('Copy this Transfer Code:', encoded);
    }
}

/* --------------------------------------------------------------------------
   Co-Admin Print Queue & Import Logic
   -------------------------------------------------------------------------- */

function setQueueFilter(filter) {
    queueFilter = filter;
    ['all', 'pending', 'printed'].forEach((key) => {
        const btn = document.getElementById(`filterBtn_${key}`);
        if (!btn) return;
        btn.className = key === filter
            ? 'px-2.5 py-1 text-[11px] font-bold rounded bg-slate-900 text-white'
            : 'px-2.5 py-1 text-[11px] font-semibold rounded bg-slate-100 text-slate-600 hover:bg-slate-200';
    });
    renderCoAdminQueue();
}

function importFromFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const parsed = JSON.parse(e.target.result);
            addImportedPayload(parsed);
        } catch {
            showToast('Invalid .json itinerary file.', 'error');
        }
        event.target.value = '';
    };
    reader.readAsText(file);
}

function importFromCode() {
    const input = document.getElementById('inputImportCode');
    const raw = (input.value || '').trim();
    if (!raw) {
        showToast('Paste a Transfer Code first.', 'error');
        return;
    }
    try {
        const jsonStr = decodeURIComponent(escape(atob(raw)));
        const parsed = JSON.parse(jsonStr);
        addImportedPayload(parsed);
        input.value = '';
    } catch {
        showToast('Invalid Transfer Code.', 'error');
    }
}

async function addImportedPayload(payload) {
    if (!payload || !payload.mode || !payload.requestor) {
        showToast('Unrecognized itinerary format.', 'error');
        return;
    }
    const queue = getQueue();
    const exists = queue.some((item) => item.id === payload.id);
    if (!exists) {
        payload.status = payload.status || 'pending';
        queue.unshift(payload);
        saveQueue(queue);
        if (supabaseClient && navigator.onLine) {
            await supabaseClient.from('itineraries').upsert([itemToDbRow(payload)], { onConflict: 'id' });
        }
    }
    renderCoAdminQueue();
    showToast(`Imported itinerary for ${payload.requestor.name}`);
}

async function loadQueueItemToPreview(id, triggerPrint = false) {
    const queue = getQueue();
    const item = queue.find((q) => q.id === id);
    if (!item) return;

    switchMode(item.mode);

    document.getElementById('inputDate').value = item.date || '';
    document.getElementById('pickerFrom').value = item.from || ITINERARY_DATA.defaultFrom;
    document.getElementById('pickerTo').value = item.to || ITINERARY_DATA.defaultTo;
    document.getElementById('inputPurpose').value = item.purpose || '';

    const reqPicker = document.getElementById('pickerRequestor');
    if (item.requestor && item.requestor.raw) {
        const hasOption = Array.from(reqPicker.options).some((o) => o.value === item.requestor.raw);
        if (!hasOption) {
            const opt = document.createElement('option');
            opt.value = item.requestor.raw;
            opt.textContent = `${item.requestor.name} - ${item.requestor.title}`;
            reqPicker.appendChild(opt);
        }
        reqPicker.value = item.requestor.raw;
    }

    if (item.recommender && item.recommender.raw) {
        document.getElementById('pickerRecommender').value = item.recommender.raw;
    }
    if (item.approver && item.approver.raw) {
        document.getElementById('pickerApprover').value = item.approver.raw;
    }

    updateForm();
    handleSignatoryChange();

    if (triggerPrint) {
        item.status = 'printed';
        recordPrintedLog(item);
        setPendingStatus(item.id, 'printed');
        saveQueue(queue);
        renderCoAdminQueue();
        renderPrintedLog();
        if (supabaseClient && navigator.onLine) {
            const { error } = await supabaseClient
                .from('itineraries')
                .update({ status: 'printed' })
                .eq('id', item.id);
            if (!error) {
                clearPendingStatus(item.id);
            } else {
                console.error('Supabase mark printed failed:', error.message || error);
                showToast('Marked printed locally (Supabase update failed).', 'error');
            }
        }
        setTimeout(() => window.print(), 150);
    }
}

async function toggleItemStatus(id) {
    const queue = getQueue();
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    item.status = item.status === 'printed' ? 'pending' : 'printed';
    if (item.status === 'printed') {
        recordPrintedLog(item);
    } else {
        removePrintedLog(item.id);
    }
    setPendingStatus(item.id, item.status);
    saveQueue(queue);
    renderCoAdminQueue();
    renderPrintedLog();
    if (supabaseClient && navigator.onLine) {
        const { error } = await supabaseClient
            .from('itineraries')
            .update({ status: item.status })
            .eq('id', item.id);
        if (!error) {
            clearPendingStatus(item.id);
        } else {
            console.error('Supabase toggle status failed:', error.message || error);
            showToast('Status updated locally (Supabase sync failed).', 'error');
        }
    }
}

async function deleteQueueItem(id) {
    const queue = getQueue().filter((q) => q.id !== id);
    saveQueue(queue);
    renderCoAdminQueue();
    if (supabaseClient && navigator.onLine) {
        await supabaseClient.from('itineraries').delete().eq('id', id);
    }
}

function openPhotoModal(id) {
    const item = getQueue().find((q) => q.id === id);
    if (!item || !item.photoDataUrl) return;
    document.getElementById('modalPhotoImg').src = item.photoDataUrl;
    document.getElementById('modalPhotoCaption').innerText =
        `${item.requestor.name} — ${formatDateString(item.date)} (${item.from} - ${item.to})`;
    document.getElementById('photoModal').classList.remove('hidden');
}

function closePhotoModal() {
    document.getElementById('photoModal').classList.add('hidden');
}

function renderCoAdminQueue() {
    const container = document.getElementById('coAdminQueueList');
    if (!container) return;

    const queue = getQueue();
    const filtered = queue.filter((item) => {
        if (queueFilter === 'all') return true;
        return item.status === queueFilter;
    });

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="text-center py-8 px-4 text-slate-400 text-xs border border-dashed border-slate-300 rounded-lg">
                No itineraries in this view yet. Waiting for User submissions...
            </div>`;
        return;
    }

    container.innerHTML = filtered.map((item) => {
        const modeInfo = ITINERARY_DATA.modes[item.mode] || ITINERARY_DATA.modes.permanent;
        const isPrinted = item.status === 'printed';
        const statusBadge = isPrinted
            ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-200 text-slate-700">Printed</span>'
            : '<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800">Pending Print</span>';

        const photoBlock = item.photoDataUrl
            ? `<button onclick="openPhotoModal('${item.id}')" class="mt-2 flex items-center gap-2 text-[11px] font-semibold text-blue-600 hover:underline">
                    <img src="${item.photoDataUrl}" alt="Attachment" class="w-10 h-10 object-cover rounded border border-slate-300">
                    <span>View Uploaded Photo</span>
               </button>`
            : '';

        const senderTag = item.createdBy ? `<span class="text-[10px] text-slate-400">by ${item.createdBy}</span>` : '';

        return `
            <div class="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="px-2 py-0.5 text-[10px] font-bold rounded border ${modeInfo.badgeClass}">${modeInfo.label}</span>
                            ${statusBadge}
                            ${senderTag}
                        </div>
                        <div class="text-xs font-bold text-slate-800 mt-1">${item.requestor.name}</div>
                        <div class="text-[11px] text-slate-500">${formatDateString(item.date)} • ${item.from} - ${item.to}</div>
                    </div>
                    <button onclick="deleteQueueItem('${item.id}')" title="Delete" class="text-slate-400 hover:text-red-600 p-1">
                        <i class="ph-bold ph-trash text-sm"></i>
                    </button>
                </div>
                <p class="text-[11px] text-slate-700 line-clamp-2">${item.purpose || ''}</p>
                ${photoBlock}
                <div class="flex items-center gap-2 pt-1">
                    <button onclick="loadQueueItemToPreview('${item.id}', true)" class="flex-1 bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold py-1.5 px-2.5 rounded flex items-center justify-center gap-1">
                        <i class="ph-bold ph-printer"></i> Load & Print
                    </button>
                    <button onclick="loadQueueItemToPreview('${item.id}', false)" class="bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-semibold py-1.5 px-2.5 rounded">
                        Preview
                    </button>
                    <button onclick="toggleItemStatus('${item.id}')" class="bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-semibold py-1.5 px-2 rounded" title="Toggle Printed/Pending">
                        <i class="ph-bold ph-check-circle"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

/* --------------------------------------------------------------------------
   PWA Service Worker & Network Status
   -------------------------------------------------------------------------- */

function updateNetworkStatus() {
    const pills = [document.getElementById('netStatus'), document.getElementById('loginNetStatus')];
    pills.forEach((pill) => {
        if (!pill) return;
        if (!navigator.onLine) {
            pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-400"></span> Offline Mode';
            pill.className = 'inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-950 text-amber-300 border border-amber-700';
        } else if (supabaseClient) {
            pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> Supabase Realtime';
            pill.className = 'inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-emerald-300 border border-slate-700';
        } else {
            pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-sky-400"></span> Online (Local Mode)';
            pill.className = 'inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-sky-300 border border-slate-700';
        }
    });
}

function isAppInstalled() {
    return window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true;
}

function updateInstallButtonVisibility() {
    const btn = document.getElementById('btnInstallApp');
    if (!btn) return;
    if (isAppInstalled() || !deferredInstallPrompt) {
        btn.classList.add('hidden');
    } else {
        btn.classList.remove('hidden');
    }
}

async function handleInstallApp() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
        deferredInstallPrompt = null;
        updateInstallButtonVisibility();
        showToast('Installing app...');
    }
}

function registerPWA() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./Sw.js').catch(() => null);
        navigator.serviceWorker.addEventListener('message', (event) => {
            if (event.data && event.data.type === 'BG_SYNC_COMPLETE') {
                const syncedIds = new Set(event.data.syncedIds || []);
                const remaining = getOutbox().filter((item) => !syncedIds.has(item.id));
                saveOutbox(remaining);
                showToast(`Auto-synced ${syncedIds.size} itinerary(s) in background!`);
                fetchSupabaseQueue();
            }
        });
    }
    window.addEventListener('online', async () => {
        updateNetworkStatus();
        await fetchSupabaseUsers();
        await fetchSupabaseSignatories();
        await syncOfflineOutbox();
        await syncPendingStatuses();
        await fetchSupabaseQueue();
    });
    window.addEventListener('offline', updateNetworkStatus);
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        updateInstallButtonVisibility();
    });
    window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        updateInstallButtonVisibility();
        showToast('App installed! You can now open it from your home screen.');
    });
    updateInstallButtonVisibility();
    updateNetworkStatus();
}

/* --------------------------------------------------------------------------
   Initialization
   -------------------------------------------------------------------------- */

function initApp() {
    getLocalUsers(); // Ensure default admin exists offline
    populateTownSelects();
    const sigCfg = getSignatoriesConfig();
    populatePersonSelect(document.getElementById('pickerRecommender'), sigCfg.recommenders);
    populatePersonSelect(document.getElementById('pickerApprover'), sigCfg.approvers);
    switchMode('permanent');
    updateForm();
    updatePendingBadge();
    updateOutboxBadge();
    registerPWA();
    initSupabase();
    restoreSession();
}

window.addEventListener('DOMContentLoaded', initApp);
