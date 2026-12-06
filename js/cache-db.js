/* MotoNav Persistent Smart Cache (IndexedDB) — POIs, Speed Limits & Address Search */
(function (globalScope) {
  "use strict";

  const DB_NAME = "motonav_smart_cache_v1";
  const STORE_NAME = "kv";
  const MAX_ENTRIES = 600;
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      let settled = false;
      const done = (db) => {
        if (settled) return;
        settled = true;
        if (!db) dbPromise = null;
        resolve(db);
      };
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "k" });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (_) {}
            dbPromise = null;
          };
          done(db);
        };
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
      } catch (_) {
        done(null);
      }
    });
    return dbPromise;
  }

  async function get(key) {
    if (!key) return null;
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => { if (!settled) { settled = true; resolve(val); } };
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        tx.onabort = () => done(null);
        tx.onerror = () => done(null);
        const req = tx.objectStore(STORE_NAME).get(String(key));
        req.onsuccess = () => {
          const rec = req.result;
          if (!rec || !rec.exp || rec.exp < Date.now()) {
            done(null);
            return;
          }
          done(rec.v);
        };
        req.onerror = () => done(null);
      } catch (_) {
        done(null);
      }
    });
  }

  let writeCount = 0;

  async function pruneIfNeeded(db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const now = Date.now();
        const items = [];
        const curReq = store.openCursor();
        curReq.onsuccess = (ev) => {
          const cur = ev.target.result;
          if (cur) {
            const r = cur.value;
            if (!r || !r.exp || r.exp < now) {
              try { cur.delete(); } catch (_) {}
            } else {
              items.push({ k: r.k, ts: r.ts || 0 });
            }
            cur.continue();
          } else {
            if (items.length > MAX_ENTRIES) {
              items.sort((a, b) => a.ts - b.ts);
              const drop = items.length - Math.floor(MAX_ENTRIES * 0.8);
              for (let i = 0; i < drop; i++) {
                try { store.delete(items[i].k); } catch (_) {}
              }
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  async function put(key, value, ttlMs) {
    if (!key || value === undefined) return false;
    const db = await openDb();
    if (!db) return false;
    const now = Date.now();
    const rec = {
      k: String(key),
      v: value,
      ts: now,
      exp: now + Math.max(60000, ttlMs || 24 * 3600 * 1000)
    };
    const ok = await new Promise((resolve) => {
      let settled = false;
      const done = (res) => { if (!settled) { settled = true; resolve(res); } };
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.oncomplete = () => done(true);
        tx.onerror = () => done(false);
        tx.onabort = () => done(false);
        tx.objectStore(STORE_NAME).put(rec);
      } catch (_) {
        done(false);
      }
    });
    if (ok && (++writeCount % 25 === 0)) {
      pruneIfNeeded(db);
    }
    return ok;
  }

  async function clear() {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      let settled = false;
      const done = (res) => { if (!settled) { settled = true; resolve(res); } };
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.oncomplete = () => done(true);
        tx.onerror = () => done(false);
        tx.onabort = () => done(false);
        tx.objectStore(STORE_NAME).clear();
      } catch (_) {
        done(false);
      }
    });
  }

  globalScope.MotoNavCacheDb = { get, put, clear };
})(typeof self !== "undefined" ? self : window);
