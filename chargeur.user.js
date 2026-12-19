// ==UserScript==
// @name         PokéTime Companion (chargeur)
// @namespace    poketime-companion-loader
// @version      1.0.0
// @description  Charge le PokéTime Companion et le met à jour tout seul depuis GitHub (vérification d'intégrité, essai surveillé, retour automatique à la version précédente en cas de problème).
// @match        https://poketime-idle.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==
/* Le companion est gardé dans le navigateur (IndexedDB). Toutes les 30 min, le chargeur regarde s'il existe une
 * nouvelle version sur GitHub (seul site extérieur que la page du jeu autorise). Si c'est le cas, il la télécharge,
 * vérifie son empreinte SHA-256, puis le companion recharge la page à un moment sûr. La nouvelle version est « à l'essai » :
 * si elle ne se déclare pas en bonne santé dans les 20 min, le chargeur la marque comme mauvaise et revient à la précédente.
 * Rien n'est envoyé : le chargeur ne fait que télécharger. */
(function () {
  'use strict';
  const BASE = 'https://raw.githubusercontent.com/strangemind66-blip/poketime-companion/main/';
  const DBN = 'ptCompanionLoader', META = 'ptLoader.meta', W = window, MIN = 60000;
  if (W.__ptLoader) return;
  // Ancien companion encore installé directement dans Violentmonkey : on ne touche à rien (sinon deux companions).
  if (W.PTCompanion) { try { console.warn('[Chargeur companion] un companion est déjà installé dans Violentmonkey : désactive-le pour utiliser le chargeur'); } catch (e) {} return; }

  // 1) Capture immédiate de la partie : le companion, chargé de façon asynchrone, peut arriver après sa création.
  try {
    Object.defineProperty(Object.prototype, 'playerTeam', {
      configurable: true, enumerable: false,
      set(v) {
        Object.defineProperty(this, 'playerTeam', { value: v, writable: true, enumerable: true, configurable: true });
        if (!W.__PT && this && this._listeners) { W.__PT = this; try { delete Object.prototype.playerTeam; } catch (e) {} }
      },
      get() { return undefined; },
    });
  } catch (e) {}

  const meta = (() => { try { return JSON.parse(localStorage.getItem(META) || '{}'); } catch (e) { return {}; } })();
  meta.bad = Array.isArray(meta.bad) ? meta.bad : [];
  meta.log = Array.isArray(meta.log) ? meta.log : [];
  const saveMeta = () => { try { localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {} };
  const note = (t) => { meta.log = [{ t: new Date().toISOString(), txt: t }, ...meta.log].slice(0, 30); saveMeta(); try { console.info('[Chargeur companion]', t); } catch (e) {} };

  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open(DBN, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('code');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const op = async (mode, fn) => { const db = await idb(); return new Promise((res) => { const tx = db.transaction('code', mode); const st = tx.objectStore('code'); let out = null; const q = fn(st); if (q) q.onsuccess = () => { out = q.result ?? null; }; tx.oncomplete = () => { db.close(); res(out); }; tx.onerror = () => { db.close(); res(null); }; }); };
  const getCode = (v) => op('readonly', (s) => s.get(v));
  const putCode = (v, c) => op('readwrite', (s) => s.put(c, v));
  const keys = () => op('readonly', (s) => s.getAllKeys());
  const delCode = (v) => op('readwrite', (s) => s.delete(v));
  async function sha256(txt) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  const reload = () => { if (W.__ptLoaderTest) { W.__ptLoaderTest.reloads = (W.__ptLoaderTest.reloads || 0) + 1; return; } location.reload(); };
  const inject = (code, ver) => {
    const s = document.createElement('script');
    s.textContent = code + '\n//# sourceURL=poketime-companion-' + ver + '.js';
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  };

  async function fetchLatest() {
    if (W.__ptLoaderTest && W.__ptLoaderTest.fetch) return W.__ptLoaderTest.fetch();
    const t = Date.now();
    const vr = await fetch(BASE + 'version.json?t=' + t, { cache: 'no-store' });
    if (!vr.ok) return null;
    const info = await vr.json();
    if (!info || !info.version || !info.sha256) return null;
    if (info.version === meta.current || meta.bad.includes(info.version) || (meta.trial && meta.trial.version === info.version)) return null;
    const cr = await fetch(BASE + 'companion.js?t=' + t, { cache: 'no-store' });
    if (!cr.ok) return null;
    const code = await cr.text();
    if ((await sha256(code)) !== info.sha256) { note('version ' + info.version + ' : empreinte différente (fichier incomplet ?), ignorée pour l\'instant'); return null; }
    if (!code.includes("const VERSION = '" + info.version + "'")) { note('version ' + info.version + ' : numéro incohérent, ignorée'); return null; }
    return { version: info.version, code };
  }

  async function cleanup() {
    try { for (const k of (await keys()) || []) if (![meta.current, meta.previous, meta.trial && meta.trial.version].includes(k)) await delCode(k); } catch (e) {}
  }

  let checking = false;
  async function check() {
    if (checking || api.pending) return;
    checking = true;
    try {
      meta.lastCheck = Date.now(); saveMeta();
      const r = await fetchLatest();
      if (r) {
        await putCode(r.version, r.code);
        meta.trial = { version: r.version, start: 0, loads: 0 };
        api.pending = r.version;
        note('nouvelle version ' + r.version + ' téléchargée et vérifiée : installation au prochain moment sûr');
        // Si aucun companion ne tourne (ou une version sans gestion des mises à jour), on recharge nous-mêmes.
        setTimeout(() => { if (api.pending && !(W.PTCompanion && W.PTCompanion.tasks && W.PTCompanion.tasks.selfUpdate)) reload(); }, 2 * MIN);
        setTimeout(() => { if (api.pending) reload(); }, 45 * MIN);
      }
    } catch (e) { note('vérification impossible : ' + (e && e.message)); }
    checking = false;
  }

  const api = W.__ptLoader = {
    version: '1.0.0', pending: null, running: null,
    state: () => JSON.parse(JSON.stringify({ ...meta, pending: api.pending, running: api.running })),
    healthy(v) {
      if (meta.trial && meta.trial.version === v) {
        meta.previous = meta.current; meta.current = v; meta.trial = null;
        note('version ' + v + ' en bonne santé : adoptée (précédente gardée : ' + meta.previous + ')');
        cleanup();
      }
      meta.healthyAt = Date.now(); saveMeta();
    },
    checkNow: () => check(),
  };

  async function boot() {
    if (W.PTCompanion) { note('un autre companion est déjà installé dans Violentmonkey : le chargeur ne lance rien (désactive l\'ancien script)'); return; }
    let ver = meta.current, code = null;
    if (meta.trial) {
      if (meta.trial.start && (Date.now() - meta.trial.start > 20 * MIN || meta.trial.loads >= 3)) {
        note('version ' + meta.trial.version + ' pas en bonne santé : retour à ' + meta.current);
        meta.bad.push(meta.trial.version); meta.trial = null; saveMeta(); cleanup();
      } else {
        meta.trial.start = meta.trial.start || Date.now(); meta.trial.loads = (meta.trial.loads || 0) + 1; saveMeta();
        ver = meta.trial.version;
      }
    }
    code = ver ? await getCode(ver) : null;
    if (!code && meta.current && ver !== meta.current) { ver = meta.current; code = await getCode(ver); }
    if (!code && meta.previous) { ver = meta.previous; code = await getCode(ver); }
    if (!code) {
      try {
        const r = await fetchLatest();
        if (r) { await putCode(r.version, r.code); meta.current = r.version; saveMeta(); ver = r.version; code = r.code; note('première installation : version ' + r.version); }
      } catch (e) { note('téléchargement impossible : ' + (e && e.message)); }
    }
    if (!code) return;
    if (W.PTCompanion) return;
    api.running = ver;
    try { inject(code, ver); } catch (e) { note('lancement impossible de ' + ver + ' : ' + (e && e.message)); }
    // Surveillance de l'essai : sans « bonne santé » en 20 min, retour automatique à la version précédente.
    if (meta.trial && meta.trial.version === ver) {
      setTimeout(() => { if (meta.trial && meta.trial.version === ver) { note('version ' + ver + ' sans signe de bonne santé en 20 min : retour à ' + meta.current); meta.bad.push(ver); meta.trial = null; saveMeta(); reload(); } }, 20 * MIN + 5000);
    }
    setTimeout(check, 2 * MIN);
    setInterval(check, 30 * MIN);
  }
  boot();
})();
