/* ==========================================================================
   DPWH Itinerary of Travel Generator - Service Worker (Offline-First + BgSync)
   ========================================================================== */

const CACHE_NAME = 'dpwh-itinerary-pwa-v7';
const CORE_ASSETS = [
    './',
    './index.html',
    './css/style.css',
    './js/data.js',
    './js/app.js',
    './manifest.json',
    './DP_2.png'
];

const BG_DB_NAME = 'dpwh_bg_sync_db';
const BG_DB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_META = 'meta';

function openBgDb() {
    return new Promise((resolve, reject) => {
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

function idbGetAll(db, storeName) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
}

function idbGet(db, storeName, key) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
    });
}

function idbDeleteMany(db, storeName, keys) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        keys.forEach((k) => store.delete(k));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function flushBgOutbox() {
    let db;
    try {
        db = await openBgDb();
        const cfg = await idbGet(db, STORE_META, 'supabase_cfg');
        if (!cfg || !cfg.url || !cfg.anonKey) return;

        const rows = await idbGetAll(db, STORE_OUTBOX);
        if (!rows.length) return;

        const endpoint = `${cfg.url.replace(/\/$/, '')}/rest/v1/itineraries?on_conflict=id`;
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': cfg.anonKey,
                'Authorization': `Bearer ${cfg.anonKey}`,
                'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify(rows)
        });

        if (!res.ok) {
            throw new Error(`Supabase background sync failed: ${res.status}`);
        }

        const syncedIds = rows.map((r) => r.id);
        await idbDeleteMany(db, STORE_OUTBOX, syncedIds);

        const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
        clients.forEach((client) => {
            client.postMessage({ type: 'BG_SYNC_COMPLETE', syncedIds });
        });
    } finally {
        if (db) db.close();
    }
}

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return Promise.allSettled(
                CORE_ASSETS.map((url) => cache.add(url).catch(() => null))
            );
        }).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            );
        }).then(() => self.clients.claim())
    );
});

self.addEventListener('sync', (event) => {
    if (event.tag === 'sync-itineraries') {
        event.waitUntil(flushBgOutbox());
    }
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);

    // Never cache live Supabase REST / Realtime API calls
    if (url.hostname.endsWith('.supabase.co')) {
        return;
    }

    // Cache-first for local app shell files for instant loading
    if (url.origin === self.location.origin) {
        event.respondWith(
            caches.match(event.request).then((cached) => {
                if (cached) return cached;
                return fetch(event.request).then((response) => {
                    if (response && response.status === 200) {
                        const clone = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                    }
                    return response;
                }).catch(() => caches.match('./index.html'));
            })
        );
        return;
    }

    // Stale-while-revalidate for CDN assets (Tailwind, Phosphor Icons, Supabase JS)
    event.respondWith(
        caches.match(event.request).then((cached) => {
            const networkFetch = fetch(event.request).then((response) => {
                if (response && response.status === 200) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                }
                return response;
            }).catch(() => cached);

            return cached || networkFetch;
        })
    );
});
