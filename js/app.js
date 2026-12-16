/* ==========================================================================
   DPWH Itinerary of Travel Generator - Offline-First PWA + Supabase Realtime
   ========================================================================== */

const STORAGE_KEY = 'dpwh_itinerary_queue_v1';
const OUTBOX_KEY = 'dpwh_offline_outbox_v1';
const SUPABASE_CFG_KEY = 'dpwh_supabase_cfg_v1';

let currentMode = 'permanent';
let currentRole = 'user'; // 'user' | 'coadmin'
let queueFilter = 'pending'; // 'all' | 'pending' | 'printed'
let uploadedPhotoDataUrl = null;
let uploadedPhotoName = '';

let supabaseClient = null;
let realtimeChannel = null;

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
        // Ignore storage quota errors
    }
}

function updatePendingBadge() {
    const queue = getQueue();
    const pendingCount = queue.filter((item) => item.status === 'pending').length;
    const badge = document.getElementById('pendingBadge');
    if (!badge) return;
    if (pendingCount > 0) {
        badge.innerText = pendingCount;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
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
        photo_name: item.photoName || ''
    };
}

async function initSupabase() {
    const cfg = getActiveSupabaseConfig();
    if (!cfg.url || !cfg.anonKey || !window.supabase) {
        updateNetworkStatus();
        return;
    }

    try {
        supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey);
        await syncOfflineOutbox();
        await fetchSupabaseQueue();
        subscribeRealtime();
    } catch {
        supabaseClient = null;
    }
    updateNetworkStatus();
}

async function fetchSupabaseQueue() {
    if (!supabaseClient || !navigator.onLine) return;
    const { data, error } = await supabaseClient
        .from('itineraries')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

    if (!error && Array.isArray(data)) {
        const mapped = data.map(dbRowToItem);
        saveQueue(mapped);
        if (currentRole === 'coadmin') {
            renderCoAdminQueue();
        }
    }
}

function subscribeRealtime() {
    if (!supabaseClient) return;
    if (realtimeChannel) {
        supabaseClient.removeChannel(realtimeChannel);
    }

    realtimeChannel = supabaseClient
        .channel('itineraries-realtime')
        .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'itineraries' },
            (payload) => {
                fetchSupabaseQueue();
                if (payload.eventType === 'INSERT' && currentRole === 'coadmin') {
                    const name = payload.new && payload.new.requestor_name ? payload.new.requestor_name : 'User';
                    showToast(`New itinerary received from ${name}!`);
                }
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
        saveOutbox([]);
        showToast(`Synced ${rows.length} offline itinerary(s) to Supabase!`);
        await fetchSupabaseQueue();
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
   Role Switcher: User (Generator) vs Co-Admin (Printer)
   -------------------------------------------------------------------------- */

function switchRole(role) {
    currentRole = role;
    const btnUser = document.getElementById('btnRoleUser');
    const btnCoAdmin = document.getElementById('btnRoleCoAdmin');
    const userPane = document.getElementById('userControlPane');
    const coAdminPane = document.getElementById('coAdminPane');
    const modeTabsBar = document.getElementById('modeTabsBar');

    if (role === 'user') {
        btnUser.className = "px-3 py-1.5 text-xs font-bold rounded-md bg-blue-600 text-white shadow flex items-center gap-1.5";
        btnCoAdmin.className = "px-3 py-1.5 text-xs font-bold rounded-md text-slate-300 hover:text-white flex items-center gap-1.5";
        userPane.classList.remove('hidden');
        coAdminPane.classList.add('hidden');
        modeTabsBar.classList.remove('hidden');
    } else {
        btnCoAdmin.className = "px-3 py-1.5 text-xs font-bold rounded-md bg-emerald-600 text-white shadow flex items-center gap-1.5";
        btnUser.className = "px-3 py-1.5 text-xs font-bold rounded-md text-slate-300 hover:text-white flex items-center gap-1.5";
        userPane.classList.add('hidden');
        coAdminPane.classList.remove('hidden');
        modeTabsBar.classList.add('hidden');
        renderCoAdminQueue();
        fetchSupabaseQueue();
    }
}

/* --------------------------------------------------------------------------
   Dropdown & Mode Helpers
   -------------------------------------------------------------------------- */

function populatePersonSelect(selectEl, list) {
    selectEl.innerHTML = '';
    list.forEach((item) => {
        const opt = document.createElement('option');
        opt.value = `${item.name}|${item.title}`;
        opt.textContent = item.label || `${item.name} - ${item.title}`;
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
    const list = ITINERARY_DATA.requestors[currentMode] || [];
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

    // Offline or Supabase unavailable: store in Offline Outbox for auto-sync
    const outbox = getOutbox();
    outbox.push(payload);
    saveOutbox(outbox);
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
        saveQueue(queue);
        renderCoAdminQueue();
        if (supabaseClient && navigator.onLine) {
            supabaseClient.from('itineraries').update({ status: 'printed' }).eq('id', item.id);
        }
        setTimeout(() => window.print(), 150);
    }
}

async function toggleItemStatus(id) {
    const queue = getQueue();
    const item = queue.find((q) => q.id === id);
    if (!item) return;
    item.status = item.status === 'printed' ? 'pending' : 'printed';
    saveQueue(queue);
    renderCoAdminQueue();
    if (supabaseClient && navigator.onLine) {
        await supabaseClient.from('itineraries').update({ status: item.status }).eq('id', item.id);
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

        return `
            <div class="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="px-2 py-0.5 text-[10px] font-bold rounded border ${modeInfo.badgeClass}">${modeInfo.label}</span>
                            ${statusBadge}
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
    const pill = document.getElementById('netStatus');
    if (!pill) return;
    if (!navigator.onLine) {
        pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-400"></span> Offline Mode';
        pill.className = 'hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-950 text-amber-300 border border-amber-700';
    } else if (supabaseClient) {
        pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> Supabase Realtime';
        pill.className = 'hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-emerald-300 border border-slate-700';
    } else {
        pill.innerHTML = '<span class="w-2 h-2 rounded-full bg-sky-400"></span> Online (Local Mode)';
        pill.className = 'hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-800 text-sky-300 border border-slate-700';
    }
}

function registerPWA() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js').catch(() => null);
    }
    window.addEventListener('online', async () => {
        updateNetworkStatus();
        await syncOfflineOutbox();
        await fetchSupabaseQueue();
    });
    window.addEventListener('offline', updateNetworkStatus);
    updateNetworkStatus();
}

/* --------------------------------------------------------------------------
   Initialization
   -------------------------------------------------------------------------- */

function initApp() {
    populateTownSelects();
    populatePersonSelect(document.getElementById('pickerRecommender'), ITINERARY_DATA.recommenders);
    populatePersonSelect(document.getElementById('pickerApprover'), ITINERARY_DATA.approvers);
    switchMode('permanent');
    updateForm();
    updatePendingBadge();
    updateOutboxBadge();
    registerPWA();
    initSupabase();
}

window.addEventListener('DOMContentLoaded', initApp);
