// ==UserScript==
// @name         PokéTime Companion
// @namespace    poketime-companion
// @version      3.6.11
// @description  Companion de PokéTime Idle : décide avec un horizon (histoire d'abord), mesure, prévoit, explique chaque choix, et automatise le reste du jeu.
// @match        https://poketime-idle.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==
/* Écrit pour le build 388 (décembre 2026). Les appels passent par les méthodes
 * publiques de l'instance du jeu ; chaque appel est vérifié avant exécution.
 * Rien n'est envoyé aux serveurs communautaires (events, votes, sync). */
(function () {
  'use strict';
  const VERSION = '3.6.11';
  const W = window;
  // Un seul pilote à la fois : l'ancien « Autopilot » et le Companion se bloquent mutuellement.
  if (W.__PTAutopilotLoaded || W.__PTCompanionLoaded) {
    // Deux scripts installés : celui chargé en premier tourne, l'autre est bloqué. On le dit à l'écran, pas seulement dans la console.
    const other = W.__PTCompanionVersion || (W.__PTCompanionLoaded ? 'plus ancienne' : 'Autopilot');
    console.warn('[Companion] un autre pilote est déjà chargé (' + other + ') : la ' + VERSION + ' ne démarre pas');
    const warn = () => { if (!document.body || other === VERSION) return; const d = document.createElement('div');
      d.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#7a1d1d;color:#fff;font:600 13px system-ui,sans-serif;padding:10px 14px;border-radius:8px;box-shadow:0 4px 18px #000a;max-width:90vw';
      d.textContent = 'PokéTime Companion : deux scripts sont installés. La version ' + other + ' tourne, la ' + VERSION + ' est bloquée. Désactive ou supprime l\'ancienne dans Violentmonkey, puis recharge la page.';
      d.onclick = () => d.remove(); document.body.appendChild(d); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', warn); else warn();
    return;
  }
  W.__PTAutopilotLoaded = W.__PTCompanionLoaded = true;
  W.__PTCompanionVersion = VERSION;

  // ---------- 1. Capture de l'instance du jeu ----------
  // Le constructeur du jeu fait `this.playerTeam = []` : un accesseur posé sur
  // Object.prototype reçoit l'instance au moment où la partie est lancée.
  let game = null;
  try {
    Object.defineProperty(Object.prototype, 'playerTeam', {
      configurable: true,
      enumerable: false,
      set(v) {
        Object.defineProperty(this, 'playerTeam', { value: v, writable: true, enumerable: true, configurable: true });
        if (!game && this && this._listeners) {
          game = this;
          W.__PT = this;
          try { delete Object.prototype.playerTeam; } catch (e) {}
          onGame();
        }
      },
      get() { return undefined; },
    });
  } catch (e) { console.warn('[Companion] hook impossible', e); }
  // Chargé par le chargeur automatique, le companion peut arriver après la création de la partie :
  // il la reprend alors là où le chargeur (ou le jeu) l'a rangée.
  {
    let n = 0;
    const late = setInterval(() => {
      if (game || ++n > 600) { clearInterval(late); return; }
      const g = W.__PT || (W.Creature && W.Creature._resonanceGameRef);
      if (g && Array.isArray(g.playerTeam) && Array.isArray(g.storage) && g._listeners) {
        game = g; W.__PT = g;
        try { delete Object.prototype.playerTeam; } catch (e) {}
        clearInterval(late);
        onGame();
      }
    }, 1000);
  }

  // ---------- 2. Réglages ----------
  const KEY = 'ptCompanion.v2';
  const DEFAULTS = {
    running: true,
    tasks: {
      offlineReport: true, autoFight: true, quests: true, rewards: true, christmas: true,
      expeditions: true, expeditionLaunch: true, farms: true, eggs: true, vitamins: true, boosts: true,
      upgrades: true, mastery: true, cerveau: true, arenaWatch: true, towerQuickClear: false,
      prestige: true, tower: true, backup: true, autoExport: true, selfUpdate: true,
      capture: true, balls: true, evolve: true, tokenShop: true, towerShop: true, dustShop: true, ultimate: true, questActions: true, towerRelics: true, modals: true, team: true, pensionOpt: true,
      wings: true, genetics: true, natures: true, movesets: true, heldItems: true, economy: true, ctLearning: true, radar: true, growth: true, xmasField: true, megaField: true, typedField: true, rocketStake: true, rocketBank: true, rocketCasino: true, porygon: true, recycler: true, martExtras: true,
    },
    pins: { zone: null },    // forçages du joueur (zone épinglée)
    autoExportDiagH: 2,      // export automatique du diagnostic (heures, 0 = jamais) — lu par le suivi programmé
    autoExportSaveH: 6,      // export automatique de la sauvegarde (heures, 0 = jamais)
    focusDur: 0,             // durée appliquée au prochain focus choisi (min, 0 = jusqu'à nouvel ordre)
    focus: 'auto',           // focus choisi dans le panneau : auto, histoire, puissance, argent, pokedex, rocket, evenement
    captureNew: true,        // cibler les espèces jamais capturées
    captureDupes: true,      // cibler les doublons de l'équipe (fragments de prestige, meilleurs IV)
    captureRare: true,       // chromatiques, vagabonds, légendaires : Master Ball si aucune Ball ordinaire n'atteint 95 %
    captureMinRate: 60,      // Ball la moins chère qui atteint ce % de réussite
    minBalls: 15,            // stock minimum de Balls (Poké + Super + Hyper)
    ctMinGain: 10,           // n'apprendre une attaque que si elle améliore le jeu d'attaques d'au moins 10 %
    ballHours: 1,            // stock visé = consommation mesurée sur 1 h (au moins minBalls, au plus ballMax)
    ballMax: 60,             // plafond du stock de Balls (elles s'achètent en Pokédollars)
    useRocketBank: true,     // puiser dans la banque Rocket pour un achat rentable
    shardKeepTop: 30,        // familles protégées du recycleur : équipe, pension, favoris, prestigés + N meilleurs potentiels
    shardKeepOther: 5,       // shards gardés pour les autres familles
    towerRuns: true,         // lancer la Tour même sans Pilote de reliques (la tâche Reliques choisit)
    towerMinGain: 3,         // run de Tour seulement si ≥ 3 étages de plus que le record sont attendus (ou quête de Tour)
    verbose: false,
    userIdleMs: 15000,       // ne touche pas aux fenêtres si le joueur a cliqué/tapé il y a moins de 15 s
    fightSlots: 2,           // places d'équipe gardées aux plus forts du moment (le reste = meilleur potentiel)
    trainSlots: 2,           // (non utilisé : les places hors combat vont toutes au meilleur potentiel)
    moneyReservePct: 0,      // part de l'argent gardée en réserve avant d'acheter une amélioration
    masteryOrder: ['fighter', 'economist', 'collector'],
    upgradeWeights: {},      // multiplicateur perso de la valeur d'une amélioration, ex. { prizeMoney: 2 } (1 = valeur calculée, 0 = jamais)
    tokenReserve: 0,         // jetons de quête à garder
    dustReserve: 0,          // poussière à garder
    masterReserve: 3,
    sideQuestSharePct: 15,   // quêtes secondaires (hors histoire) : au plus 15 % du temps sur l'heure écoulée hors de la zone de farm
    sideQuestRichMin: 60,    // quête « très rentable » si sa récompense vaut au moins 60 min de farm : budget plus large
    towerMarksMode: true,    // runs de Tour pour les Marques quand un achat rentable de la boutique de la Tour est à portée
    towerTicketStock: 15,    // au-delà de ce stock de Tickets de Combat, on en dépense même sans achat à portée        // Master Balls gardées en réserve (achetées aux jetons, 100 ×1,1 par achat, plafond 400)
    eggOrder: ['legendary', 'epic', 'rare', 'common'],
  };
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || '{}');
      return { ...DEFAULTS, ...s, tasks: { ...DEFAULTS.tasks, ...(s.tasks || {}) } };
    } catch (e) { return JSON.parse(JSON.stringify(DEFAULTS)); }
  }
  const S = loadSettings();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

  // ---------- 3. Utilitaires ----------
  const logs = [];
  function log(msg) {
    const t = new Date().toLocaleTimeString();
    logs.unshift(`${t} ${msg}`);
    if (logs.length > 300) logs.pop();
    renderLog();
  }
  const fn = (name) => game && typeof game[name] === 'function';
  const call = (name, ...a) => (fn(name) ? game[name](...a) : undefined);
  const uf = () => (game && game.unlockedFeatures) || {};
  function inSpecialMode() {
    const g = game;
    return !!(g.towerState?.isActive || g.arenaState?.active || g.subwayState?.isActive ||
      g.championsTowerState?.isActive || g.dynamaxCombat?.active);
  }
  const num = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const fl = (v) => Math.max(0, Number(v) || 0); // sans arrondi (pourcentages, multiplicateurs)
  const MIN = 60000;

  // Zone courante : variable globale du jeu (lecture seule), sinon le sélecteur.
  function curZone() {
    const z = Number(W.currentZone);
    if (Number.isFinite(z) && z > 0) return z;
    return Number(document.getElementById('zoneSelect')?.value) || 0;
  }
  // Zones de la région courante, dans l'ordre du sélecteur du jeu.
  function zoneChain() {
    const sel = document.getElementById('zoneSelect');
    if (!sel) return [];
    return [...sel.options].map((o) => Number(o.value)).filter((z) => Number.isFinite(z) && z > 0);
  }
  const mastered = (z) => !!call('isZoneMastered', z);
  const unlocked = (z) => !!call('isZoneUnlocked', z);
  // Combat de rival en cours : rival « global » (isRival) ou rival de zone (isZoneRival, quêtes d'histoire et Team Rocket).
  const rivalFight = () => !!(game.gymTrainerState?.active && (game.gymTrainerState.isRival || game.gymTrainerState.isZoneRival));
  const busy = () => inSpecialMode() || rivalFight() || !!game.gymTrainerState?.active && !!game.gymTrainerState.isFarmThreat || !!game.rivalState?.loseSpamActive;
  const winsLosses = () => ({ w: num(game.stats?.combatsWon), l: num(game.stats?.combatsLost) });
  function zoneSig(z) {
    const p = game.zoneProgress?.[z];
    if (!p) return '';
    const tiers = Object.values(p.pokemonTiers || {}).reduce((a, b) => a + num(b), 0);
    return [tiers, num(p.bossesDefeated), num(p.epicsDefeated), num(p.trainersDefeated)].join('/');
  }
  // Blocages temporaires (zones trop dures, arènes perdues…) avec délai qui double.
  // 3.5.1 : gardés dans le stockage du navigateur, pour qu'un rechargement de la page ne relance pas tout de suite un essai perdu.
  const BLK_KEY = 'ptCompanion.blocages';
  const blocks = (() => {
    try {
      const o = JSON.parse(localStorage.getItem(BLK_KEY) || '{}') || {}, now = Date.now(), r = {};
      for (const [k, v] of Object.entries(o)) if (v && Number(v.until) > now) r[k] = { n: Math.max(0, Number(v.n) || 0), until: Number(v.until) };
      return r;
    } catch (e) { return {}; }
  })();
  function block(key, baseMin, maxMin) {
    const b = blocks[key] || (blocks[key] = { n: 0, until: 0 });
    b.n++;
    const mins = Math.min(maxMin, baseMin * 2 ** (b.n - 1));
    b.until = Date.now() + mins * MIN;
    try { const now = Date.now(), o = {}; for (const [k, v] of Object.entries(blocks)) if (v && v.until > now) o[k] = { n: v.n, until: v.until }; localStorage.setItem(BLK_KEY, JSON.stringify(o)); } catch (e) {}
    return mins;
  }
  // ---------- Boîte noire (3.5.1) ----------
  // Le nom de la tâche en cours est écrit au début de chaque passage et effacé à la fin : si la page est fermée ou rechargée
  // pendant un passage (page figée), le chargement suivant le voit. Un battement par seconde repère les gels dont la page
  // repart seule ; les « tâches longues » du navigateur (Chrome) sont attribuées au companion ou au jeu.
  const BB = { k: 'ptCompanion.boite', gels: [], st: {}, runs: [], longues: [], lt: { n: 0, ms: 0, comp: 0 }, beat: Date.now(), vis: true, curS: '', since: Date.now() };
  function bbGel(o) {
    BB.gels.unshift(o);
    if (BB.gels.length > 20) BB.gels.length = 20;
    try { localStorage.setItem(BB.k, JSON.stringify({ gels: BB.gels })); } catch (e) {}
  }
  try {
    const o = JSON.parse(localStorage.getItem(BB.k) || 'null');
    if (o && Array.isArray(o.gels)) BB.gels = o.gels.slice(0, 20);
    const cur = localStorage.getItem(BB.k + '.cur') || '', beat = localStorage.getItem(BB.k + '.beat') || '';
    const t0 = performance.timeOrigin ? Math.round(performance.timeOrigin) : Date.now();
    const bp = beat.split('|');
    if (cur) {
      const cp = cur.split('|'), at = Number(cp[1]) || t0;
      bbGel({ t: new Date(at).toISOString(), quoi: 'page précédente fermée ou rechargée PENDANT la tâche « ' + cp[0] + ' » du companion (commencée ' + Math.round((t0 - at) / 1000) + ' s avant le rechargement)', version: cp[2] || '?', source: 'companion' });
    } else if (bp[0] !== 'ferme' && Number(bp[0]) > 0 && bp[1] === '1' && t0 - Number(bp[0]) > 15000) {
      bbGel({ t: new Date(Number(bp[0])).toISOString(), quoi: 'page précédente sans battement pendant ' + Math.round((t0 - Number(bp[0])) / 1000) + ' s avant le rechargement, sans tâche du companion en cours', version: bp[2] || '?', source: 'jeu ou navigateur' });
    }
    localStorage.setItem(BB.k + '.cur', '');
  } catch (e) {}
  function bbRun(id, f) {
    const a = performance.now(), prev = BB.curS;
    BB.curS = id + '|' + Date.now() + '|' + VERSION;
    try { localStorage.setItem(BB.k + '.cur', BB.curS); } catch (e) {}
    try { return f(); } finally {
      const ms = performance.now() - a;
      BB.curS = prev;
      try { localStorage.setItem(BB.k + '.cur', prev); } catch (e) {}
      const s = BB.st[id] || (BB.st[id] = { n: 0, ms: 0, max: 0, lent: 0 });
      s.n++; s.ms += ms; if (ms > s.max) s.max = ms; if (ms > 300) s.lent++;
      if (ms > 20) { BB.runs.push({ id, a, b: a + ms }); if (BB.runs.length > 300) BB.runs.splice(0, BB.runs.length - 300); }
    }
  }
  function bbInit() {
    try {
      if (W.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes('longtask')) {
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) {
            if (e.duration < 200) continue;
            const a = e.startTime, b = a + e.duration, ids = {};
            let comp = 0;
            for (const r of BB.runs) { const ov = Math.min(b, r.b) - Math.max(a, r.a); if (ov > 0) { comp += ov; ids[r.id] = (ids[r.id] || 0) + Math.round(ov); } }
            BB.lt.n++; BB.lt.ms += e.duration; BB.lt.comp += Math.min(comp, e.duration);
            BB.longues.unshift({ t: new Date((performance.timeOrigin || 0) + a).toISOString().slice(11, 19), ms: Math.round(e.duration), companionMs: Math.round(Math.min(comp, e.duration)), taches: ids });
            if (BB.longues.length > 30) BB.longues.length = 30;
          }
        }).observe({ type: 'longtask', buffered: true });
      }
    } catch (e) {}
    setInterval(() => {
      const now = Date.now(), vis = document.visibilityState !== 'hidden', gap = now - BB.beat;
      if (gap > 5000 && vis && BB.vis) {
        const a = performance.now() - gap, ids = {};
        let comp = 0;
        for (const r of BB.runs) if (r.b > a) { const ov = r.b - Math.max(a, r.a); comp += ov; ids[r.id] = (ids[r.id] || 0) + Math.round(ov); }
        bbGel({ t: new Date(BB.beat).toISOString(), quoi: 'page figée ' + Math.round(gap / 1000) + ' s puis repartie', companionMs: ids, version: VERSION, source: comp > gap * 0.5 ? 'companion' : 'jeu ou navigateur (ou ordinateur en veille)' });
      }
      BB.beat = now; BB.vis = vis;
      try { localStorage.setItem(BB.k + '.beat', now + '|' + (vis ? 1 : 0) + '|' + VERSION); } catch (e) {}
    }, 1000);
    W.addEventListener('pagehide', () => { try { localStorage.setItem(BB.k + '.beat', 'ferme|' + Date.now() + '|' + VERSION); } catch (e) {} });
  }
  function bbDiag() {
    const taches = Object.entries(BB.st).sort((x, y) => y[1].max - x[1].max).slice(0, 15)
      .map(([id, s]) => ({ tache: id, passages: s.n, moyMs: Math.round(s.ms / s.n * 10) / 10, maxMs: Math.round(s.max), plusDe300ms: s.lent }));
    return {
      depuis: new Date(BB.since).toISOString(),
      gels: BB.gels,
      tachesLonguesNavigateur: BB.lt.n ? { nombre: BB.lt.n, totalSec: Math.round(BB.lt.ms / 1000), partCompanionPct: Math.round(100 * BB.lt.comp / Math.max(1, BB.lt.ms)), dernieres: BB.longues.slice(0, 15) } : 'aucune de plus de 200 ms (ou navigateur sans mesure « longtask »)',
      tachesCompanion: taches,
    };
  }
  const blocked = (key) => (blocks[key]?.until || 0) > Date.now();
  // Ferme les fenêtres que le jeu ouvre après certaines actions (fiche Pokémon…).
  function closeCreatureModal() { if (fn('closeCreatureModal')) try { game.closeCreatureModal(); } catch (e) {} }
  function storyQuests() {
    return (game.quests || []).filter((q) => q && String(q.id).startsWith('story_') && q.accepted && !q.completed);
  }
  // Badges de la région : les 8 clés qui précèdent le badge de Maître dans game.badges.
  function regionBadgeCount(region) {
    const master = call('getMasterBadgeForRegion', region);
    const keys = Object.keys(game.badges || {});
    const i = keys.indexOf(master);
    if (!master || i < 8) return null;
    const block8 = keys.slice(i - 8, i);
    if (block8.some((k) => k.startsWith('maitre_'))) return null;
    return { got: block8.filter((k) => game.badges[k]).length, master: !!game.badges[master] };
  }

  // Prochaine arène de la région : la première dont le badge manque (données du jeu), sinon la Ligue.
  function nextArena(rb) {
    const ids = [], zoneOf = {};
    for (const z of zoneChain()) { const a = call('getArenaIdForGymZone', z); if (a != null && !ids.includes(a)) { ids.push(a); zoneOf[a] = z; } }
    if (!ids.length) return null;
    ids.sort((a, b) => Number(a) - Number(b));
    let id;
    if (DB.arenas && fn('hasBadge')) {
      const missing = ids.filter((a) => { const d = DB.arenas[a]; return d && d.badge && !game.hasBadge(d.badge); });
      // Ordre réel du jeu : celle dont le badge requis est déjà obtenu (Unys : Drayden 40 avant Marlon 39).
      const reqOk = (a) => { const rb2 = DB.arenas[a]?.requiredBadge; return !rb2 || game.hasBadge(rb2); };
      id = missing.find((a) => call('isArenaUnlocked', a)) ?? missing.find(reqOk) ?? missing[0];
    }
    else { if (!rb) return null; id = rb.got < 8 ? ids[rb.got] : undefined; }
    if (id != null) return { id, zone: zoneOf[id], e4: false };
    const region = call('getCurrentRegionId') || game.currentRegion, master = call('getMasterBadgeForRegion', region);
    if (master && fn('hasBadge') ? game.hasBadge(master) : (!rb || rb.got < 8 || rb.master)) return null;
    const e4 = call('getEliteFourArenaIdForCurrentRegion');
    return e4 ? { id: e4, zone: null, e4: true } : null;
  }
  // Ce qui empêche le défi, dans l'ordre où le jeu le vérifie ('' = prêt).
  // Puissance de combat (stats du compte), pour juger les progrès entre deux défis d'arène.
  // = stats de combat du compte (ce que le jeu utilise vraiment en combat) : PV/5 + Atq + Atq Spé + Déf + Déf Spé + Vit.
  let spMemo = { t: 0, v: 0 };
  function squadPower() {
    if (Date.now() - spMemo.t < 60000) return spMemo.v;
    accMemo.t = 0;
    spMemo = { t: Date.now(), v: AS('hp') / 5 + AS('attack') + AS('spattack') + AS('defense') + AS('spdefense') + AS('speed') };
    return spMemo.v;
  }
  // Ce qui empêche le défi : prérequis du jeu, puis prévision mesurée du cerveau ('' = prête).
  function arenaBlocker(a) {
    const pre = arenaPrereq(a);
    if (pre) return pre;
    const f = arenaForecast(a.id);
    return f.ready ? '' : 'pas encore : ' + f.note;
  }
  function arenaTrainers(z) {
    const p = game.zoneProgress?.[z] ?? game.zoneProgress?.[String(z)];
    return p ? num(p.trainersDefeated) : null;
  }

  // Rivaux de zone (données du jeu) : battu = zonesDefeated[zone] ou zonesDefeated[clé du rival].
  const rivalZone = (z) => (DB.rivals ? Object.values(DB.rivals).find((x) => x && Number(x.zoneId) === Number(z)) : null);
  function rivalDefeated(z) {
    const d = game.rivalState?.zonesDefeated || {}, r = rivalZone(z);
    return !!(d[String(z)] || (r && d[r.rivalKey]));
  }
  // Même règle que le jeu : un rival lié à une quête d'histoire n'apparaît que pendant cette quête,
  // sinon il apparaît une fois sa zone maîtrisée (ou sous contrat Team Rocket).
  // 3.6.0 — Rival de zone sous Résonance : on attend le haut du palier (sans essai de référence) ou +20 % de puissance au plafond.
  function rivalResoWait(z) {
    try {
      const rs = resoArenaState();
      if (!rs || regionOfZone(z) !== rs.R) return '';
      const b = BR(), last = fl((b.rpw || {})['r:' + z]), pw = resoPwNow(rs), top = resoBandTop(rs);
      // Pas encore de référence pour ce rival : un premier essai la donne (la défaite ne coûte rien).
      if (!last) return '';
      return pw >= last * 1.2 || (top && pw > last * 1.02) ? '' : 'Résonance : puissance ×' + (pw / last).toFixed(2) + ' depuis le dernier essai';
    } catch (e) { return ''; }
  }
  function rivalAvailable(z) {
    const r = rivalZone(z);
    if (!r || rivalDefeated(z)) return false;
    const key = String(r.rivalKey || '');
    if ((game.quests || []).some((q) => q && q.accepted && !q.completed && (String(q.specialParams?.rivalKey || '') === key) && key)) return true;
    const sq = r.unlockWhenStoryQuest ? String(r.unlockWhenStoryQuest) : '';
    if (sq) return (game.quests || []).some((q) => q && String(q.id) === sq && q.accepted && !q.completed && !q.claimed);
    return !!call('isZoneMastered', Number(z));
  }

  // Met la sélection du Radar à jour : retire ce qui n'est plus voulu, ajoute ce qui manque (le jeu bascule une espèce à la fois).
  function applyRadar(want, getCur, toggle, nm) {
    const cur = () => (getCur() || []).map(nm).filter(Boolean);
    const now = cur();
    if (now.length === want.length && want.every((x) => now.includes(x))) return false;
    for (const x of now) if (!want.includes(x)) { try { toggle(x); } catch (e) {} }
    for (const x of want) if (!cur().includes(x)) { try { toggle(x); } catch (e) {} }
    return true;
  }

  // Niveau max atteint (le jeu ne donne plus d'XP à ce Pokémon tant qu'il n'a pas fait son prestige).
  const atMaxLevel = (c) => (typeof c.isAtMaxLevel === 'function' ? !!c.isAtMaxLevel() : num(c.level) >= 100 + num(c.prestige) * 10);
  const teamPower = (c) => Number(call('calculateIndividualScore', c)) || 0;
  // Tête d'équipe pour le farm : le combattant prend 100 % de l'XP (Multi Exp : +50 % partagés entre les autres non maxés).
  // On met donc en tête le plus fort qui peut encore monter, s'il vaut au moins 60 % du plus fort de l'équipe.
  function farmLeadIndex(team) {
    let best = -1, bestXp = -1;
    team.forEach((c, i) => {
      if (!c) return;
      if (best < 0 || teamPower(c) > teamPower(team[best])) best = i;
      if (!atMaxLevel(c) && (bestXp < 0 || teamPower(c) > teamPower(team[bestXp]))) bestXp = i;
    });
    if (best < 0) return -1;
    if (bestXp >= 0 && atMaxLevel(team[best]) && teamPower(team[bestXp]) >= 0.6 * teamPower(team[best])) return bestXp;
    return best;
  }
  // Avant un combat qui compte (arène, Ligue, rival) : le plus fort en tête, peu importe l'XP.
  function strongestFirst(useMatch = true) {
    const t = game.playerTeam || [];
    let best = 0;
    // Adversaires connus (arène, rival de zone) : le meilleur match-up mène ; sinon le plus fort.
    const opp = useMatch ? opponents() : null, sc = enemyScale();
    const sco = (c) => (opp && !/^sauvages/.test(opp.ctx) ? matchScore(c, opp, sc) : teamPower(c));
    t.forEach((c, i) => { if (c && sco(c) > sco(t[best])) best = i; });
    if (best > 0 && fn('reorderTeam')) { try { game.reorderTeam(best, 0); } catch (e) {} }
  }

  // Espèces déjà capturées (Pokédex), pour ne plus recapturer une espèce qu'on a fait évoluer.
  let caughtCache = { t: 0, s: new Set() };
  function caughtNames() {
    if (Date.now() - caughtCache.t < 30000) return caughtCache.s;
    const s = new Set(ownedNames());
    for (const [k, v] of Object.entries(game.pokedex || {})) if (v && (v.caught || num(v.count) > 0)) s.add(String(k).split('_')[0]);
    caughtCache = { t: Date.now(), s };
    return s;
  }
  // Quêtes « Spécialiste {type} » : types de dégâts demandés par les quêtes acceptées.
  let QT_SET = new Set();
  const questTypes = () => [...new Set(activeQuests().filter((q) => q.trackingKey === 'typedDamageDealtDuringQuest' && q.specialParams?.requiredType)
    .map((q) => String(q.specialParams.requiredType).toLowerCase()))];
  function knownMoves(c) {
    let u = [];
    try { u = (call('getUnlockedMovesForCreature', c.name) || []).map(mvName); } catch (e) {}
    return [...new Set([...u, ...equipped(c)])];
  }
  const hasTypeMove = (c, t) => !!DB.moves && knownMoves(c).some((n) => { const mv = moveDef(n); return usableMove(mv) && String(mv.type).toLowerCase() === t; });
  function monoOk(q) {
    const t = String(q.specialParams?.requiredType || '').toLowerCase();
    return !!t && [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])].some((c) => c && hasTypeMove(c, t));
  }

  // ---------- 3d. Tour : choix des reliques et du butin (étages de boss, tous les 10 étages) ----------
  // Valeurs du jeu par rareté [commune, rare, épique, légendaire].
  const RELICS = {
    vampirism: [0.01, 0.02, 0.03, 0.04], power_band: [0.04, 0.08, 0.15, 0.25], mystic_specs: [0.04, 0.08, 0.15, 0.25],
    focus_barrier: [0.1, 0.2, 0.35, 0.5], stone_wall: [0.04, 0.08, 0.15, 0.25], aegis_veil: [0.04, 0.08, 0.15, 0.25],
    vitality_burst: [0.2, 0.35, 0.5, 1], lucky_charm: [0.03, 0.06, 0.1, 0.15], swift_boots: [0.08, 0.16, 0.25, 0.4],
    spike_armor: [0.05, 0.1, 0.2, 0.25], predator_instinct: [0.1, 0.2, 0.3, 0.4], shadow_cloak: [0.05, 0.1, 0.15, 0.25],
    executioner: [0.1, 0.2, 0.3, 0.4], golem_heart: [0.05, 0.1, 0.2, 0.3], regeneration_ring: [0.01, 0.02, 0.03, 0.05],
    armor_breaker: [0.05, 0.1, 0.2, 0.3], first_blood: [0.2, 0.4, 0.6, 0.8], brutal_rhythm: [0.1, 0.2, 0.3, 0.4], // brutal_rhythm : plafond
    ultimate_overclock: [0.01, 0.02, 0.03, 0.04], triumph_prime: [1, 1, 1, 1],
  };
  const RAR_I = { common: 0, rare: 1, epic: 2, legendary: 3 };
  // Butin d'objets, en « Marques du Triomphe équivalentes » (estimation de leur utilité pour la progression).
  // Échelle : une run à l'étage ~50 rapporte ~65 Marques ; un étage de plus ≈ Marques de l'étage + 2 (XP d'équipe/pension, butin de boss).
  const TOWER_LOOT = {
    pv_plus: 3, proteine: 3, fer: 3, calcium: 3, zinc: 3, carbos: 3, super_bonbon: 6,
    pokeball: 0.3, greatball: 0.5, hyperball: 0.6, hatch_capsule_common: 2, hatch_capsule_rare: 4, hatch_capsule_epic: 8, hatch_capsule_legendary: 20,
    star_piece: 2, comet_shard: 4, time_dust_1h: 3, time_dust_3h: 8, time_dust_6h: 15,
    talent_reroll: 8, talent_choice: 60, prism_iv: 15, tm_eraser: 2,
  };
  const VITAMINS = new Set(['pv_plus', 'proteine', 'fer', 'calcium', 'zinc', 'carbos']);
  // Difficulté de la Tour : stats ennemies ×(1 + 0,165·étage)·1,0255^étage ; dégâts ET PV montent, donc un gain de
  // puissance g (en rapport de force) rapporte ≈ ln(1+g) / ln(1,085) étages de plus.
  const FLOOR_STEP = Math.log(1.085);
  function towerCtx() {
    const ts = game.towerState || {}, b = ts.buffs || {};
    const team = (game.playerTeam || []).filter(Boolean);
    let ph = 0, tot = 0, st = 0, mv = 0;
    team.forEach((c, i) => {
      const w = (Number(call('calculateIndividualScore', c)) || 1) * (i === 0 ? 2 : 1);
      ph += (mainCategory(c).main === 'attack' ? 1 : 0) * w; tot += w;
      for (const n of equipped(c)) { const d = moveDef(n); if (!usableMove(d)) continue; mv++; if (d.status || d.statusChance) st++; }
    });
    let hp = 1;
    try { const mx = Number(game.getPlayerMaxHp?.()) || 0; if (mx > 0) hp = Math.max(0, Math.min(1, team.reduce((a, c) => a + (Number(c.mainAccountCurrentHp) || 0), 0) / (mx * Math.max(1, team.length)))); } catch (e) {}
    const F = num(ts.currentFloor), T = Math.max(num(game.towerRecord) + 3, F + 10);
    const marks = 1 + T / 100 + Math.min(3, num(b.triumph_marks_flat));
    return { b, F, T, p: tot ? ph / tot : 0.5, s: mv ? st / mv : 0, hp, marks, vitQuest: activeQuests().some((q) => /vitamin/i.test(q.trackingKey || q.title || '')) };
  }
  // Gain relatif de rapport de force (attaque × survie) apporté par une relique, compte tenu des reliques déjà prises.
  function relicGain(key, rar, x) {
    const v = (RELICS[key] || [])[RAR_I[rar] ?? 0] || 0, b = x.b;
    switch (key) {
      case 'power_band': return x.p * v / (Number(b.attack_mult) || 1);
      case 'mystic_specs': return (1 - x.p) * v / (Number(b.spattack_mult) || 1);
      case 'armor_breaker': { const a = Number(b.armor_break_pct) || 0, e = Math.max(0, Math.min(v, 0.75 - a)); return (4 - 3 * a) / (4 - 3 * a - 3 * e) - 1; }
      case 'lucky_charm': return 0.25 * v / (1 + 0.25 * (0.05 + (Number(b.crit_chance) || 0)));
      case 'swift_boots': return 0.8 * v / (Number(b.speed_mult) || 1);
      case 'executioner': return fl(b.execute_percent) > 0 ? 0 : 0.45 * v;
      case 'first_blood': return 0.08 * Math.max(0, v - fl(b.first_blood_bonus));
      case 'predator_instinct': return x.s * v / (1 + x.s * fl(b.status_dmg_bonus));
      case 'brutal_rhythm': { const g0 = fl(b.brutal_rhythm_gain), c0 = fl(b.brutal_rhythm_cap), cur = 0.5 * Math.min(c0, g0 * 10), nw = 0.5 * Math.min(Math.max(c0, v), (g0 + v / 10) * 10); return x.p * (nw - cur) / (1 + cur); }
      case 'ultimate_overclock': return 2 * Math.max(0, Math.min(v, 0.1 - fl(b.ult_charge_bonus)));
      case 'spike_armor': return 0.5 * Math.max(0, Math.min(v, 0.25 - fl(b.reflect_percent)));
      case 'vampirism': return 1.5 * v / (1 + 1.5 * fl(b.lifesteal));
      case 'regeneration_ring': return 5 * v / (1 + 5 * fl(b.regen_percent));
      case 'golem_heart': return v / (Number(b.max_hp_mult) || 1);
      case 'stone_wall': { const m = Number(b.defense_mult) || 1; return 0.5 * 3 * v / (1 + 3 * m); }
      case 'aegis_veil': { const m = Number(b.spdefense_mult) || 1; return 0.5 * 3 * v / (1 + 3 * m); }
      case 'focus_barrier': return 0.6 * Math.max(0, Math.min(v, 1 - fl(b.combat_shield_pct)));
      case 'shadow_cloak': return fl(b.dodge_chance) > 0 ? 0 : v / (1 - v);
      case 'vitality_burst': return 0.5 * Math.min(v, 1 - x.hp) / Math.max(0.15, x.hp);
      default: return 0;
    }
  }
  // Valeur d'une carte en Marques équivalentes : étages gagnés × (Marques + XP par étage), Prime = Marques sur les étages restants.
  function towerCardValue(card, x) {
    const d = card.dataset || {};
    if (d.itemKey) {
      let v = (TOWER_LOOT[d.itemKey] ?? 2) * Math.max(1, num(d.itemAmount) || 1);
      if (x.vitQuest && VITAMINS.has(d.itemKey)) v *= 3;
      return { label: 'butin ' + d.itemKey + (num(d.itemAmount) > 1 ? ' ×' + d.itemAmount : ''), v };
    }
    const key = d.key, rar = d.relicRarity || d.rarity || 'common';
    if (key === 'triumph_prime') return { label: 'triumph_prime', v: Math.max(0, Math.min(1, 3 - fl(x.b.triumph_marks_flat))) * Math.max(0, x.T - x.F) };
    const g = relicGain(key, rar, x);
    return { label: key + ' (' + rar + ')', v: (Math.log(1 + Math.max(0, g)) / FLOOR_STEP) * (x.marks + 2), g };
  }

  // ---------- 3b. Quêtes : ce qu'il faut capturer, où, et actions spéciales ----------
  function ownedNames() {
    const s = new Set();
    for (const k of ['playerTeam', 'storage', 'pension']) for (const c of (game[k] || [])) if (c && c.name) s.add(c.name);
    for (const e of (game.activeExpeditions || [])) for (const c of (e.squadData || [])) if (c && c.name) s.add(c.name);
    return s;
  }
  // Espèces possédées au sens des quêtes Pokédex du jeu (équipe, stockage, pension, expéditions, emplacement ultime).
  function ownedAll() { const s = new Set(ownedNames()); const u = game.ultimateSlot; if (u && !u.isEnemy && u.name) s.add(u.name); return s; }
  const dexNo = (s) => num(DB.dex?.[s]);
  // Espèces du Pokédex national 1..max qui ne sont plus (ou pas encore) possédées. Une capture d'une espèce déjà possédée
  // fusionne et une évolution remplace l'espèce : chaque évolution fait perdre l'espèce de départ (cause des 8 manquants à 251).
  function missingOwned(max) {
    if (!DB.dex || !(max > 0)) return [];
    const own = ownedAll(), ownNo = new Set([...own].map(dexNo)), seen = new Set(), out = [];
    for (const [s, n] of Object.entries(DB.dex)) { if (!(n >= 1 && n <= max) || ownNo.has(n) || seen.has(n)) continue; seen.add(n); out.push(s); }
    return out;
  }
  function dexOwnedMissing() {
    let max = 0;
    for (const q of activeQuests()) if (q.trackingKey === 'uniqueSpeciesOwned') max = Math.max(max, num(q.specialParams?.maxNationalDex) || num(q.target));
    return { max, missing: missingOwned(max) };
  }
  // Index espèce → zones (tables d'apparition du jeu), pour savoir où (re)capturer.
  let poolIdx = null;
  function zonesOf(s) {
    if (!poolIdx && DB.pools) { poolIdx = {}; for (const [z, l] of Object.entries(DB.pools)) for (const e of (l || [])) if (e && e.name) (poolIdx[e.name] || (poolIdx[e.name] = new Set())).add(Number(z)); }
    return poolIdx?.[s] ? [...poolIdx[s]] : [];
  }
  const recapturable = (s) => { try { const o = new Set(openWildZones()); return zonesOf(s).some((z) => o.has(z)); } catch (e) { return false; } };
  // Légendaires vagabonds (table du jeu) : rencontres aléatoires dans leur région, pas dans les tables de zones.
  const ROAMERS = { kanto: ['Zapdos', 'Moltres', 'Articuno'], johto: ['Raikou', 'Entei', 'Suicune'], hoenn: ['Latias', 'Latios'], sinnoh: ['Cresselia', 'Mesprit'] };
  const roamRegion = (s) => Object.keys(ROAMERS).find((r) => ROAMERS[r].includes(s)) || null;
  function evoKeep(c, opt) {
    if (S.keepSpecies === false) return '';
    const to = opt.evolves_to;
    if (!to || mineAll().some((x) => x !== c && x.name === c.name)) return ''; // une autre fiche de l'espèce reste
    const dmq = dexOwnedMissing();
    if (dmq.max > 0 && dexNo(c.name) > 0 && dexNo(c.name) <= dmq.max) return 'gardé : quête Pokédex « posséder ' + dmq.max + ' » en cours, ' + c.name + ' compte pour elle';
    if (activeQuests().some((q) => q.trackingKey === 'evolutionCount' || q.trackingKey === 'evolution_fusion')) return '';
    let seen = null; try { seen = dexDiscovered(); } catch (e) {}
    if (seen && !seen.has(to)) return ''; // nouvelle entrée du Pokédex : gain définitif
    // Fusion (forme évoluée déjà possédée) : on perdrait l'espèce pour quelques fragments, puis on la recapturerait en boucle.
    const own = ownedAll(), fusion = own.has(to), recap = recapturable(c.name);
    if (fusion) return 'gardé : l\'évoluer en ' + to + ' (déjà possédé) ferait disparaître ' + c.name + (recap ? '' : ', introuvable à l\'état sauvage');
    if (!fusion && !recap && recapturable(to)) return 'gardé : ' + c.name + ' ne se trouve pas à l\'état sauvage, ' + to + ' se capture';
    return '';
  }
  function prestigeFocus() {
    const qs = activeQuests().filter((q) => q.trackingKey === 'maxPrestige');
    if (!qs.length) return null;
    const goal = Math.max(...qs.map((q) => num(q.specialParams?.minPrestige) || 3));
    const best = mineAll().slice().sort((a, b) => num(b.prestige) - num(a.prestige) || num(b.level) - num(a.level))[0];
    if (!best || num(best.prestige) >= goal) return null;
    const p = num(best.prestige);
    let left = 0;
    for (let k = p; k < goal; k++) left += k + 1;
    return { c: best, goal, p, needLv: 100 + p * 10, next: p + 1, left };
  }
  function eggNeeds() {
    try { return dexOwnedMissing().missing.filter((s) => !recapturable(s)); } catch (e) { return []; }
  }
  function eggPriority() {
    const order = S.eggOrder.slice();
    const rs = [...new Set(eggNeeds().map((s) => String(call('getNaturalRarity', s) || '').toLowerCase()).filter((r) => order.includes(r)))];
    return rs.length ? [...rs, ...order.filter((r) => !rs.includes(r))] : order;
  }
  // ---------- Expéditions (code du jeu, 16/12) ----------
  // Niveau de mission L (débloqué par l'XP de la mission : 3 critique, 2 normal, 1 échec) : difficulté ×d, butin ×r,
  // chances d'objets/œufs/jetons ×c. Taux de réussite = Σ puissance de l'escouade ÷ (difficulté × d), borné à [0,1 ; 2].
  // Taux > 1 : critique avec probabilité (taux − 1) → argent ×2, chances d'objets ×1,5. Taux < 1 : échec avec
  // probabilité (1 − taux) → argent ×0,25, aucun objet, œuf ni jeton.
  const EXP_LV = { 1: [0, 1, 1, 1], 2: [5, 1.15, 1.12, 1.05], 3: [12, 1.3, 1.24, 1.1], 4: [22, 1.45, 1.38, 1.15], 5: [35, 1.6, 1.52, 1.2],
    6: [50, 1.75, 1.66, 1.25], 7: [68, 1.9, 1.8, 1.3], 8: [88, 2.05, 1.94, 1.35], 9: [115, 2.2, 2.08, 1.4], 10: [150, 2.35, 2.22, 1.45] };
  function expMastery(id) {
    const m = game.expeditionMissionMastery?.[id] || {}, xp = num(m.xp);
    let max = 1;
    for (let l = 1; l <= 10; l++) if (xp >= EXP_LV[l][0]) max = l;
    return { xp, max, active: Math.max(1, Math.min(max, num(m.activeLevel) || 1)) };
  }
  // Valeur d'une mission par rapport au niveau 1 réussi : surtout le butin rare (Pierres de prestige, œufs, objets, jetons),
  // l'argent des expéditions étant minuscule à côté du farm.
  function expValue(rate, L) {
    const r = Math.max(0.1, Math.min(2, rate)), pc = Math.max(0, r - 1), pf = Math.max(0, 1 - r), pn = 1 - pc - pf;
    const [, , rm, cm] = EXP_LV[L];
    const wm = S.focus === 'argent' ? 0.6 : 0.15;
    return wm * rm * (0.25 * pf + pn + 2 * pc) + (1 - wm) * Math.min(1.5 * cm, cm * (pn + 1.5 * pc));
  }
  function expBest(rateAt, max) {
    let best = 1, bv = -1;
    for (let L = 1; L <= max; L++) { const v = expValue(rateAt(L), L); if (v > bv * 1.005) { bv = v; best = L; } }
    return { L: best, v: bv };
  }
  function expSetLevel(id, L) {
    const m = expMastery(id);
    if (m.active === L) return true;
    if (!fn('adjustExpeditionMissionLevel') || L > m.max) return false;
    try { game.adjustExpeditionMissionLevel(id, L - m.active); } catch (e) {}
    return expMastery(id).active === L;
  }
  // Valeur par heure d'une expédition (en minutes de farm équivalentes), pour choisir lesquelles lancer.
  const SN = { t: 0, v: 0 };
  function stoneNeed() {
    if (Date.now() - SN.t < 5 * MIN) return SN.v;
    SN.t = Date.now(); SN.v = 0;
    try {
      const o = objectives();
      const want = (o?.collection?.todo || []).reduce((a, t) => a + num(t.stones), 0) + num(o?.prestige?.need);
      SN.v = Math.max(0, want - num(game.items?.prestige_stone));
    } catch (e) {}
    return SN.v;
  }
  function expWorth(d) {
    const rp = d?.rewardPool || {}, h = Math.max(0.25, fl(d?.duration) / 3600);
    const y = h >= 8 ? 2.1 : h >= 5 ? 1.7 : h >= 3 ? 1.4 : h >= 2 ? 1.2 : 1, cb = Math.min(0.45, (y - 1) * 0.6);
    const mpm = Math.max(1000, (ECO.incomeH || 2e7) / 60);
    const ITEM = { prestige_stone: 20 * (1 + Math.min(3, stoneNeed() / 6)), talent_choice: 60, talent_reroll: 8, masterball: 120, comet_shard: 10, star_piece: 3, tm_eraser: 3, prism_iv: 15 };
    const EGG = { common: 0.5, rare: 2, epic: 6, legendary: 40 };
    if (S.focus === 'pokedex') for (const k in EGG) EGG[k] *= 2;
    let v = rp.pokedollars ? (fl(rp.pokedollars.min) + fl(rp.pokedollars.max)) / 2 * y / mpm : 0;
    for (const [k, it] of Object.entries(rp.items || {})) v += Math.min(1, fl(it.chance) * (1 + cb)) * fl(it.amount) * (ITEM[k] ?? (k.startsWith('ct_') ? 4 : 2));
    for (const [k, it] of Object.entries(rp.eggs || {})) v += Math.min(1, fl(it.chance) * (1 + cb)) * fl(it.amount) * (EGG[k] ?? 2);
    if (rp.tokens) v += Math.min(1, fl(rp.tokens.chance) * (1 + cb)) * (fl(rp.tokens.min) + fl(rp.tokens.max)) / 2 * y * 0.3;
    if (rp.shards) v += fl(rp.shards.chance) * fl(rp.shards.amount) * y * 1;
    return v / h;
  }
  // Réglage du niveau de chaque mission en cours (le jeu relance automatiquement au même niveau actif) :
  //  - taux mesuré sous le plafond (< 200 %) → puissance exacte de l'escouade → meilleur niveau calculé ;
  //  - taux au plafond → on ne connaît qu'un minimum : on monte d'un niveau pour mesurer, sans jamais redescendre en dessous.
  const BIOME_LV = [[0, 0], [8, 0.05], [22, 0.1], [45, 0.15], [75, 0.2], [112, 0.24], [155, 0.28], [203, 0.32], [256, 0.36], [315, 0.4]];
  function biomeOf(id) { return DB.biomes?.[id] || null; }
  function biomeCut(id) {
    const b = biomeOf(id), xp = fl(game.expeditionMastery?.[b]);
    let cut = 0;
    for (const [x, c] of BIOME_LV) if (xp >= x) cut = c;
    cut += fl(call('getMasteryBonus', 'expedition_time_reduction')) + fl(call('getAccountTalentBonus', 'expedition_time_reduction'));
    return Math.min(0.9, cut);
  }
  // Valeur d'UNE mission au niveau 1 réussie (minutes de farm équivalentes) ; expWorth la ramène à l'heure (durée de base).
  function expRunValue(d) { return expWorth(d) * Math.max(0.25, fl(d?.duration) / 3600); }
  // Meilleure escouade possible du stockage pour une mission (score individuel du jeu, conditions de type/talent).
  function expSquadRate(d, id) {
    const size = Math.max(1, num(d?.teamSize) || 1), D = fl(d?.difficulty) || 100;
    const ok = (c) => c && !(fn('isCreatureRocketLocked') && game.isCreatureRocketLocked(c)) && (!fn('meetsExpeditionRequirements') || game.meetsExpeditionRequirements(c, d));
    const sc = (game.storage || []).filter(ok).map((c) => fl(call('calculateIndividualScore', c, d))).sort((a, b) => b - a).slice(0, size);
    if (sc.length < size) return 0;
    return sc.reduce((a, b) => a + b, 0) / D;
  }
  // Valeur par heure attendue : butin de la mission × (niveau optimal, réussite/critique/échec) ÷ durée réelle.
  function expPlanValue(d, id, S1) {
    if (!d) return 0;
    const m = expMastery(id), r1 = S1 != null ? S1 : expSquadRate(d, id);
    if (!(r1 > 0)) return 0;
    const b = expBest((l) => r1 / EXP_LV[l][1], m.max);
    const h = Math.max(0.1, fl(d.duration) / 3600 * (1 - biomeCut(id)));
    return expRunValue(d) * b.v / h;
  }
  function expTune() {
    if (!DB.expeds || !game.expeditionMissionMastery && !(game.activeExpeditions || []).length) return [];
    const mem = BR().exp || (BR().exp = {}), out = [];
    const seen = new Set();
    for (const e of (game.activeExpeditions || [])) {
      const id = e && e.expeditionId, d = id && DB.expeds[id];
      if (!d || seen.has(id)) continue;
      seen.add(id);
      const D = fl(d.difficulty) || 100, L0 = Math.max(1, num(e.missionMasteryLevel) || 1), snap = fl(e.successRateSnapshot) || 0;
      const key = (e.squadData || []).map((c) => c && c.uid).sort().join(',');
      let k = mem[id];
      if (!k || k.key !== key) k = mem[id] = { key, exact: 0, lb: 0, at: Date.now() };
      if (snap > 0 && snap < 1.995) k.exact = snap * D * EXP_LV[L0][1];
      else if (snap >= 1.995) { const lbNow = 2 * D * EXP_LV[L0][1]; if (lbNow > k.exact) k.exact = 0; k.lb = Math.max(k.lb, lbNow); }
      const m = expMastery(id);
      let L;
      if (k.exact > 0) L = expBest((l) => k.exact / (D * EXP_LV[l][1]), m.max).L;
      else if (k.lb > 0) { const lvlLb = expBest((l) => k.lb / (D * EXP_LV[l][1]), m.max).L; L = Math.min(m.max, Math.max(lvlLb, L0 + 1)); }
      else continue;
      k.L = L;
      if (L !== m.active && expSetLevel(id, L)) out.push((d.name || id) + ' niv. ' + m.active + ' → ' + L + (k.exact > 0 ? ' (taux ' + Math.round(100 * Math.min(2, k.exact / (D * EXP_LV[L][1]))) + ' %)' : ' (au plafond de 200 % : essai du niveau suivant)'));
    }
    return out;
  }
  // ---------- Maîtrise du joueur (code du jeu, 16/12) ----------
  // 3 branches de 60 paliers ; coût par palier : 1 pt (1-20), 2 pts (21-40), 3 pts (41-60). Les points viennent des succès :
  // ils sont rares, donc chaque point va au palier qui rapporte le plus pour la progression ACTUELLE, quitte à en
  // mettre de côté pour atteindre un palier clé (5e couveuse, 4e expédition…) plutôt que de les éparpiller.
  const MAST_TIERS = { fighter: ['damage_mult','damage_reduction','ult_charge_mult','damage_mult','finisher_damage_mult','crit_chance','damage_reduction','damage_mult','ult_charge_mult','combat_start_ult','crit_chance','damage_mult','damage_reduction','ult_charge_mult','arena_specialist','crit_chance','damage_mult','damage_reduction','crit_chance','finisher_damage_mult','ult_charge_mult','damage_mult','boss_hunter','hp_mult','tower_specialist','ignore_defense_pct','damage_mult','damage_reduction','crit_chance','mode_master','ult_charge_mult','damage_mult','boss_hunter','damage_mult','ult_persist_charge','damage_reduction','crit_chance','arena_specialist','ult_charge_mult','auto_prestige_alloc','boss_hunter','ignore_defense_pct','mega_evolution_duration_bonus_ms','mega_gauge_required_reduction','mega_overdrive','synergy_damage_mult','lifesteal_mult','status_proc_mult','debuff_duration_mult','z_power_double_use','stat_boost_duration_mult','passive_gain_boost_duration_mult','crit_damage_mult','revenge_damage_mult','auto_dynamax_epic','switch_in_shield','low_hp_damage_mult','ko_streak_damage_mult','auto_dynamax_boss','overkill'],
    collector: ['capture_chance','rare_spawn_mult','capture_gold_mult','capture_chance','extra_capture_slot','shiny_chance','rare_spawn_mult','egg_rare_chance','capture_gold_mult','pokedex_radar','shiny_chance','capture_chance','rare_spawn_mult','capture_chance','egg_curator','shiny_chance','rare_spawn_mult','capture_chance','shiny_chance','pokedex_radar_plus','egg_rare_chance','autocatch_capture_bonus','duplicate_value','capture_chance','regional_focus','rare_spawn_mult','capture_chance','shiny_chance','rare_spawn_mult','autocatch_great_ball','capture_gold_mult','egg_rare_chance','capture_chance','rare_spawn_mult','autocatch_hyper_ball','shiny_chance','pokedex_radar_elite','capture_gold_mult','autocatch_master_ball','speed_capture','capture_attempt_bonus','incubator_extra_slot','shiny_pity_accel','egg_hatch_batch','roamer_spawn_mult','egg_hatch_boost_duration_mult','legendary_spawn_mult','legendary_capture_bonus','shiny_chance','pension_optimizer','egg_rare_chance','manual_capture_bonus','berry_production_time_reduction','egg_shiny_chance','collection_synergy_resonance','legendary_capture_bonus','rare_spawn_mult','shiny_chance','egg_rare_chance','chromatic_resonance'],
    economist: ['pokedollars_mult','dust_mult','recycle_efficiency','pokedollars_mult','market_extra_slot','upgrade_cost_reduction','dust_mult','pokedollars_mult','expedition_reward_mult','rocket_gps_mult','upgrade_cost_reduction','pokedollars_mult','upgrade_cost_reduction','expedition_reward_mult','rocket_cashback','pokedollars_mult','pokedollars_mult','recycle_efficiency','upgrade_cost_reduction','rocket_gps_mult','expedition_reward_mult','pokedollars_mult','dust_mult','recycle_efficiency','rocket_insurance_token','expedition_reward_mult','pokedollars_mult','upgrade_cost_reduction','recycle_efficiency','poke_mart_epicerie_bundle','dust_mult','expedition_reward_mult','pokedollars_mult','dust_mult','rocket_insurance_streak','upgrade_cost_reduction','expedition_time_reduction','expedition_reward_mult','recycle_efficiency','auto_expedition_relaunch','rocket_cashback','quest_token_mult','combat_ticket_drop_mult','weekly_challenge_reward_mult','expedition_extra_slot','daily_login_bonus_mult','triumph_marks_mult','talent_reroll_save_chance','biome_mastery_xp_mult','mass_prestige','time_dust_yield_mult','rocket_auto_spin_bonus','miltank_milk_speed_mult','pasture_feed_xp_bonus','berry_production_time_reduction','pokedollars_mult','dust_mult','recycle_efficiency','expedition_reward_mult','time_dust_yield_mult'] };
  const mastCost = (lvl) => (lvl <= 20 ? 1 : lvl <= 40 ? 2 : 3);
  // Valeur d'un palier pour la progression actuelle (échelle : 1 ≈ +3 % de dégâts).
  function mastCtx() {
    const rf = (() => { try { return !!renfort(); } catch (e) { return false; } })();
    const legQ = (() => { try { return captureNeeds().some((n) => n.roamer || (n.species || []).some((s) => /legendary/i.test(String(call('getNaturalRarity', s) || '')))) || Object.values(DB.story || {}).some((d) => !(game.completedStoryQuests || []).includes(d.id) && /beasts|lugia|hooh|lati|rayquaza|cave_origin/.test(d.id)); } catch (e) { return false; } })();
    const eggQ = (() => { try { return eggNeeds().length > 0; } catch (e) { return false; } })();
    return { rf, legQ, eggQ, adv: !uf().autoFightAdvanced };
  }
  function mastNodeValue(type, ctx) {
    const { rf, legQ, eggQ } = ctx;
    const lockedFeat = () => ctx.adv;
    const combat = rf ? 2 : 1;
    const V = {
      damage_mult: 0.7 * combat, damage_reduction: 0.6 * combat, crit_chance: 0.6 * combat, crit_damage_mult: 1.2 * combat, ignore_defense_pct: 1.4 * combat,
      synergy_damage_mult: 1 * combat, lifesteal_mult: 0.9 * combat, low_hp_damage_mult: 0.7 * combat, ko_streak_damage_mult: 0.6 * combat, revenge_damage_mult: 0.5 * combat,
      switch_in_shield: 0.6 * combat, overkill: 0.6 * combat, hp_mult: 0.8 * combat, ult_charge_mult: 0.4 * combat, boss_hunter: 0.8, arena_specialist: 1 * combat,
      status_proc_mult: 0.4, debuff_duration_mult: 0.3, mega_evolution_duration_bonus_ms: 0.4, mega_gauge_required_reduction: 0.4, mega_overdrive: 0.4,
      stat_boost_duration_mult: 0.3, passive_gain_boost_duration_mult: 0.5, z_power_double_use: 0.1, auto_dynamax_epic: 0.1, auto_dynamax_boss: 0.1,
      capture_attempt_bonus: 0.5, incubator_extra_slot: eggQ ? 9 : 5, shiny_pity_accel: 0.3, egg_hatch_batch: eggQ ? 1.5 : 0.8, roamer_spawn_mult: legQ ? 3 : 0.5,
      egg_hatch_boost_duration_mult: 0.3, legendary_spawn_mult: legQ ? 3 : 0.6, legendary_capture_bonus: legQ ? 5 : 1, shiny_chance: 0.2, pension_optimizer: 0.3,
      egg_rare_chance: 0.4, manual_capture_bonus: 0.05, berry_production_time_reduction: 0.05, egg_shiny_chance: 0.2, collection_synergy_resonance: 0.8, rare_spawn_mult: 0.3, chromatic_resonance: 0.2,
      rocket_cashback: 0.3, quest_token_mult: 1, combat_ticket_drop_mult: 0.3, weekly_challenge_reward_mult: 0.5, expedition_extra_slot: 4, daily_login_bonus_mult: 0.2,
      triumph_marks_mult: lockedFeat() ? 1.5 : 0.8, talent_reroll_save_chance: 0.3, biome_mastery_xp_mult: 0.3, mass_prestige: 0.2, time_dust_yield_mult: 0.3,
      rocket_auto_spin_bonus: 0.2, miltank_milk_speed_mult: 0.1, pasture_feed_xp_bonus: 0.1, pokedollars_mult: 0.5, dust_mult: 0.3, recycle_efficiency: 0.2,
      expedition_reward_mult: 0.3, upgrade_cost_reduction: 0.4,
    };
    return V[type] ?? 0.3;
  }
  // Plan : pour chaque branche, le meilleur rapport valeur / coût jusqu'à un palier (on peut viser plusieurs paliers d'un coup).
  function masteryPlan() {
    const plans = [], ctx = mastCtx();
    for (const b of S.masteryOrder) {
      const tiers = MAST_TIERS[b];
      const lvl = num(call('getMasteryBranchLevel', b));
      let cost = 0, val = 0, best = null;
      for (let k = lvl + 1; k <= Math.min(60, tiers.length); k++) {
        cost += mastCost(k); val += mastNodeValue(tiers[k - 1], ctx);
        const r = val / cost;
        if (!best || r > best.ratio * 1.02) best = { branch: b, from: lvl, to: k, cost, val, ratio: r, nodes: tiers.slice(lvl, k) };
        if (k - lvl >= 8) break;
      }
      if (best) plans.push(best);
    }
    plans.sort((x, y) => y.ratio - x.ratio);
    return plans;
  }
  const REGION_OF_DEX = (n) => (n <= 151 ? 'kanto' : n <= 251 ? 'johto' : n <= 386 ? 'hoenn' : n <= 493 ? 'sinnoh' : n <= 649 ? 'unova' : n <= 721 ? 'kalos' : n <= 809 ? 'alola' : n <= 905 ? 'galar' : 'paldea');
  function speciesTypes(n) {
    let p = W.POKEMON_PRIMARY_TYPES?.[n];
    if (!p && fn('findTypeForPokemon')) try { p = game.findTypeForPokemon(n); } catch (e) {}
    const t = [p, W.POKEMON_SECONDARY_TYPES?.[n]].flat().filter(Boolean);
    return t.map((x) => String(x).toLowerCase());
  }
  const reachCache = {};
  function reachable(z) {
    const c = reachCache[z];
    if (c && Date.now() - c.t < 10 * MIN) return c.v;
    let v = [];
    try { v = (call('getReachablePokemonInZone', z) || []).map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean); } catch (e) {}
    reachCache[z] = { t: Date.now(), v };
    return v;
  }
  const activeQuests = () => (game.quests || []).filter((q) => q && q.accepted && !q.completed && !q.claimed);
  // Besoins de capture des quêtes actives : espèces précises, type, ou « n'importe quoi ».
  function captureNeeds() {
    const out = [];
    for (const q of activeQuests()) {
      if (blocked('q:' + q.id)) continue;
      const sp = q.specialParams || {}, tk = q.trackingKey || '';
      const done = new Set(sp.capturedSpecies || []);
      if (Array.isArray(sp.captureRequirements) && sp.captureRequirements.length) {
        const prog = sp.captureRequirementsProgress || {}, bests = sp.captureRequirementsBestIv || {};
        sp.captureRequirements.forEach((r, i) => {
          if (!r || !r.requiredSpecies || done.has(r.requiredSpecies) || num(prog[i]) >= Math.max(1, num(r.count) || 1)) return;
          out.push({ q, species: [r.requiredSpecies], zone: num(r.requiredZone) || num(sp.requiredZone), filter: ivFilter(r, bests[i]), quality: ivQuality(r, bests[i]) });
        });
      } else if (tk === 'creature_captured') {
        const s = q.requiredSpecies || sp.requiredSpecies || sp.species || sp.obtainSpecies;
        out.push({ q, species: s ? [s, ...(Array.isArray(sp.lineCaptureSpecies) ? sp.lineCaptureSpecies : [])] : null, zone: num(sp.requiredZone), filter: ivFilter(sp, sp.bestCaptureAttempt), quality: ivQuality(sp, sp.bestCaptureAttempt) });
      } else if (tk === 'multi_species_captured') {
        out.push({ q, species: (sp.requiredSpeciesList || []).filter((x) => !done.has(x)), zone: num(sp.requiredZone), allowed: sp.allowedZoneIds });
      } else if (tk === 'typedSpeciesCaptured') {
        out.push({ q, type: String(sp.requiredType || '').toLowerCase(), done, zone: 0 });
      } else if (['newTypesDuringQuest', 'creaturesObtained', 'manualCaptures', 'creature_captured_any'].includes(tk)) {
        out.push({ q, species: null, zone: 0 });
      } else if (tk === 'uniqueSpeciesOwned' && DB.dex) {
        // Pokédex « posséder » : le Pokédex « vu/capturé » ne suffit pas, il faut détenir l'espèce. Zone ouverte (toutes régions)
        // où les espèces manquantes pèsent le plus ; la région actuelle est préférée.
        const miss = missingOwned(num(sp.maxNationalDex) || num(q.target));
        if (miss.length) {
          const set = new Set(miss);
          let best = 0, bz = 0;
          for (const z of openWildZones()) {
            const w = poolW(z), tot = Object.values(w).reduce((a, b) => a + b, 0);
            if (!tot) continue;
            const h = Object.entries(w).filter(([k]) => set.has(k)).reduce((a, [, b]) => a + b, 0) / tot * (regionOfZone(z) === curRegion() ? 1.5 : 1);
            if (h > best) { best = h; bz = z; }
          }
          if (bz) out.push({ q, species: miss.filter((x) => zonesOf(x).includes(bz)), zone: bz, dexOwned: miss.length });
        }
      } else if (['uniqueSpeciesOwned', 'pokedexUniqueDiscovered'].includes(tk)) {
        out.push({ q, newOnly: true, zone: 0 });
      } else if (tk === 'fusion_completed') {
        // Chaque capture d'une espèce déjà possédée (même variante) déclenche une fusion.
        out.push({ q, ownedOnly: true, zone: 0 });
      }
    }
    for (const n of missionCaptureNeeds()) out.push(n);
    // Zone imposée dans une autre région (ex. quête classique « Capture de qualité » en Kanto) : le trajet se fait par la région.
    // Vagabonds : la quête se fait en restant dans leur région (Encens d'errant, capture des rencontres rares).
    for (const n of out) if (n.species && n.species.length && !n.zone && n.species.every((x) => roamRegion(x))) {
      n.roamer = roamRegion(n.species[0]);
      if (n.roamer !== curRegion()) { const z = openWildZones().find((x) => regionOfZone(x) === n.roamer); if (z) n.zone = z; }
    }
    for (const n of out) if (n.species && n.species.length && !n.zone && !n.roamer) {
      try {
        const chain = new Set(zoneChain());
        const zs = [...new Set(n.species.flatMap((s) => zonesOf(s)))];
        if (zs.some((z) => chain.has(z) && unlocked(z))) continue;
        const open = new Set(openWildZones());
        const w = (z) => { const p = DB.pools?.[z] || []; const t = p.reduce((a, e) => a + (Number(e.weight) || 0), 0) || 1; return p.filter((e) => n.species.includes(e.name)).reduce((a, e) => a + (Number(e.weight) || 0), 0) / t; };
        const cand = zs.filter((z) => open.has(z)).sort((a, b) => w(b) - w(a));
        if (cand.length) n.zone = cand[0];
      } catch (e) {}
    }
    for (const n of out) if (!n.region && n.zone > 0) { const r = regionOfZone(n.zone); if (r && r !== curRegion()) n.region = r; }
    return out;
  }
  // Pour un besoin, la meilleure zone débloquée de la région où l'obtenir (null = zone actuelle convient).
  function zoneForNeed(n) {
    if (n.roamer && !n.zone) return -2; // vagabond de la région actuelle : pas de zone à imposer
    // Mission avec une zone précise, éventuellement dans une autre région (la tâche Zones fait le trajet).
    if (n.region && n.zone) return regionOpen(n.region) && unlocked(n.zone) && !blocked('z:' + n.zone) ? n.zone : -1;
    const chain = zoneChain(), cz = curZone();
    const ok = (z) => chain.includes(z) && unlocked(z) && !blocked('z:' + z);
    const fits = (z) => {
      if (n.allowed && n.allowed.length && !n.allowed.includes(z)) return false;
      const r = reachable(z);
      if (n.species) return n.species.some((s) => r.includes(s));
      if (n.type) return r.some((s) => !n.done.has(s) && speciesTypes(s).includes(n.type));
      if (n.newOnly) { const own = caughtNames(); return r.some((s) => !own.has(s)); }
      if (n.ownedOnly) { const own = ownedNames(); return r.some((s) => own.has(s)); }
      return r.length > 0;
    };
    if (n.zone) return ok(n.zone) ? n.zone : -1;
    // Zone où la cible est la plus fréquente (poids d'apparition du jeu, ligne de pêche comprise si accessible),
    // plutôt que la première trouvée. La zone actuelle est gardée si elle vaut au moins 80 % de la meilleure.
    const own = n.newOnly ? caughtNames() : n.ownedOnly ? ownedNames() : null;
    const hit = (s) => n.species ? n.species.includes(s) : n.type ? !n.done.has(s) && speciesTypes(s).includes(n.type) : n.newOnly ? !own.has(s) : n.ownedOnly ? own.has(s) : true;
    const share = (z) => {
      const r = reachable(z), pool = DB.pools?.[z] || DB.pools?.[String(z)] || [];
      let tot = 0, h = 0;
      for (const e of pool) { if (!e || !e.name || !r.includes(e.name)) continue; const w = Number(e.weight) || 1; tot += w; if (hit(e.name)) h += w; }
      if (!tot) return r.length ? r.filter(hit).length / r.length : 0;
      return h / tot;
    };
    const cands = chain.filter((x) => ok(x) && fits(x)).map((x) => [x, share(x)]).sort((a, b) => b[1] - a[1]);
    if (!cands.length) return -1;
    const atCz = cands.find((c) => c[0] === cz);
    return atCz && atCz[1] >= 0.8 * cands[0][1] ? cz : cands[0][0];
  }
  // Maîtrise de zone : chaque victoire contre une espèce sauvage monte son palier de +1 jusqu'à T10 (maxTier) ;
  // la zone est maîtrisée quand toutes ses espèces non légendaires sont au palier max. Les goulets d'étranglement
  // sont les espèces avec le plus de paliers restants par rapport à leur fréquence d'apparition (poids).
  // Toutes les espèces (hors légendaires) de la zone sont au palier max : farmer là ne fait plus avancer la maîtrise.
  // 3.4.7 : le jeu exige aussi requiredBosses / requiredEpics (table des zones). Une zone sans espèce de maîtrise
  // (villes, ruines de Bonville : excludeFromZoneMastery) n'est jamais maîtrisée par le jeu et ne bloque rien.
  const masteryPool = (z) => (DB.pools?.[z] || DB.pools?.[String(z)] || []).filter((e) => e && e.name && !e.excludeFromZoneMastery);
  const masteryExcluded = (z) => new Set((DB.pools?.[z] || DB.pools?.[String(z)] || []).filter((e) => e && e.name && e.excludeFromZoneMastery).map((e) => e.name));
  function elitesLeft(z) {
    const d = DB.zones?.[z] || DB.zones?.[String(z)] || {}, p = game.zoneProgress?.[z] || game.zoneProgress?.[String(z)] || {};
    return { boss: Math.max(0, num(d.requiredBosses) - num(p.bossesDefeated)), epic: Math.max(0, num(d.requiredEpics) - num(p.epicsDefeated)) };
  }
  const tiersDone = (z) => {
    try {
      if (DB.pools && (DB.pools[z] || DB.pools[String(z)]) && !masteryPool(z).length) return true;
      const el = elitesLeft(z);
      return reachable(z).length > 0 && masteryTargets(z).length === 0 && !el.boss && !el.epic;
    } catch (e) { return false; }
  };
  function masteryTargets(z = curZone()) {
    const zp = game.zoneProgress?.[z] || game.zoneProgress?.[String(z)];
    const maxT = num(DB.zones?.[z]?.maxTier) || 10;
    const tiers = zp?.pokemonTiers || {};
    const w = {};
    for (const e of (DB.pools?.[z] || DB.pools?.[String(z)] || [])) if (e && e.name) w[e.name] = (w[e.name] || 0) + (Number(e.weight) || 1);
    const tot = Object.values(w).reduce((a, b) => a + b, 0) || 1;
    const out = [], excl = masteryExcluded(z);
    for (const sp of reachable(z)) {
      if (excl.has(sp)) continue;
      let rar = null;
      try { rar = game.getNaturalRarity?.(sp); } catch (e) {}
      if (rar === 'legendary') continue;
      const t = num(tiers[sp]), left = maxT - t;
      if (left <= 0) continue;
      const wt = w[sp] || 1;
      // victoires attendues avant de finir cette espèce (sans radar) = paliers restants ÷ part d'apparition
      out.push({ s: sp, t, left, part: wt / tot, cout: left / (wt / tot) });
    }
    return out.sort((a, b) => b.cout - a.cout);
  }
  // Espèces à cibler dans la zone actuelle, par priorité.
  function wantedHere() {
    const r = reachable(curZone()), own = ownedNames(), want = [];
    const add = (s, why) => { if (s && r.includes(s) && !want.some((w) => w.s === s)) want.push({ s, why }); };
    for (const n of captureNeeds()) {
      if (n.zone && n.zone !== curZone()) continue;
      if (n.species) n.species.forEach((s) => add(s, 'quête'));
      else if (n.type) r.filter((s) => !n.done.has(s) && speciesTypes(s).includes(n.type)).sort((a, b) => own.has(a) - own.has(b)).forEach((s) => add(s, 'quête type ' + n.type));
      else if (n.ownedOnly) {
        // Fusions : espèces déjà possédées, les plus communes d'abord (petites stats de base = rencontres fréquentes, capture facile).
        const bst = (x) => Object.values(W.POKEMON_BASE_STATS?.[x] || {}).reduce((a, b) => a + (Number(b) || 0), 0) || 999;
        r.filter((x) => own.has(x)).sort((a, b) => bst(a) - bst(b)).forEach((x) => add(x, 'quête fusion'));
      }
      else r.slice().sort((a, b) => own.has(a) - own.has(b)).forEach((s) => add(s, 'quête capture'));
    }
    for (const s of TASKS.ctLearning?.st?.naturalWant || []) add(s, 'attaque naturelle à débloquer');
    try { const lf = labWantFams(); if (lf.size) r.filter((s) => lf.has(labFam(s))).forEach((s) => add(s, 'labo génétique')); } catch (e) {}
    if (S.captureNew) { const caught = caughtNames(); r.filter((s) => !caught.has(s)).forEach((s) => add(s, 'nouvelle espèce')); }
    if (S.captureNew) { const have = ownedAll(); r.filter((s) => !have.has(s)).forEach((s) => add(s, 'espèce à reposséder (Pokédex « posséder », collections)')); }
    if (S.captureDupes) {
      // doublons utiles : même espèce qu'un membre de l'équipe proche du niveau max (fragments pour le prestige, meilleurs IV)
      for (const c of game.playerTeam || []) if (c && num(c.level) >= 0.7 * (100 + num(c.prestige) * 10)) add(c.name, 'doublon pour prestige');
      for (const c of game.playerTeam || []) if (c) add(c.name, 'doublon (IV/fragments)');
      // 3.6.0 — Résonance : natifs de la zone dont la famille a moins de 30 fragments (chaque prestige d'un natif en coûte 1 à 4).
      try {
        const rsC = resoState();
        if (rsC) for (const s of r) {
          if (!nativeOf(s, rsC.R)) continue;
          if (num(game.shards?.[labFam(s)]) < 30) add(s, 'natif : fragments de prestige (Résonance)');
        }
      } catch (e) {}
    }
    return want;
  }
  const BALLS = ['pokeball', 'greatball', 'hyperball', 'masterball'];
  const ballCount = () => BALLS.slice(0, 3).reduce((a, b) => a + num(game.items?.[b]), 0);

  // Dernière action réelle du joueur (clic, touche) : le script ne ferme pas une fenêtre qu'il est en train d'utiliser.
  let lastUserInput = 0;
  for (const ev of ['pointerdown', 'keydown', 'wheel']) W.addEventListener(ev, (e) => { if (e.isTrusted && !e.composedPath().some((n) => n && n.id === 'pt-autopilot')) lastUserInput = Date.now(); }, true);

  // ---------- 4. Tâches ----------
  // période en ms ; chaque tâche renvoie éventuellement un texte à journaliser
  // ---------- Achats : tables de coûts du jeu (build 388) et poids de rentabilité ----------
  // Boutiques à jetons et à Marques : score = poids / coût (meilleur abordable, sauf s'il vaut moins de la moitié du meilleur).
  // Les améliorations en Pokédollars utilisent upgradeValue() (section Économie) : gain réel d'un niveau ÷ prix.
  const TOKEN_SHOP = { // jetons de quête
    permanentXP: { w: 5, lvl: (pb) => num(pb.tokenPermanentXpLevel), cost: [300, 450, 675, 1010, 1515, 2275, 3410, 5115, 7675, 11500, 17250, 25875, 38810, 58215, 87325, 130990, 196485, 294730, 442095, 663145] },
    pensionSlot: { w: 6, lvl: (pb) => num(pb.tokenPensionSlotLevel), cost: [300, 450, 675, 1010, 1515, 2275, 3410, 5115, 7675, 11500, 17250, 25875, 38810, 58215, 87325, 130990, 196485, 294730, 442095, 663145] },
    permanentPensionXP: { w: 1.5, lvl: (pb) => Math.round((Number(pb.pensionXp) || 0) / 0.01), cost: [250, 375, 550, 850, 1250, 1900, 2850, 4300, 6450, 9700, 14550, 21825, 32740, 49110, 73665, 110498, 165747, 248621, 372932, 559398] },
    offlineCombatCap: { w: 0.4, lvl: (pb) => num(pb.offlineCombatCap), cost: [500, 750, 1125, 1700, 2550, 3800, 5700, 8550, 12800, 19200, 28800, 43200, 64800, 97200, 145800] },
  };
  const TOWER_SHOP = { // Marques du Triomphe
    relicAutoPilotUnlock: { w: 60, feature: 'towerRelicAuto', cost: [400] }, // nécessaire aux vraies ascensions auto
    teamContribution: { w: 1, lvl: (pb) => Math.round((Number(pb.team_contribution) || 0) / 0.01), cost: ([100, 210, 330, 460, 600, 750, 910, 1080, 1260, 1450, 1650, 1860, 2080, 2310, 2550, 2800, 3060, 3330, 3610, 3900, 4200, 4510, 4830, 5160, 5500, 5850, 6210, 6580, 6960, 7350, 7750, 8160, 8580, 9010, 9450, 9900, 10360, 10830, 11310, 11800, 12300, 12810, 13330, 13860, 14400, 14950, 15510, 16080, 16660, 17250]) },
    bossMarkBonus: { w: 6, lvl: (pb) => num(pb.boss_mark_bonus), cost: [150, 300, 500, 750, 1000] },
    pensionSlot: { w: 5, lvl: (pb) => num(pb.towerPensionSlotLevel), geo: [600, 1.2] },
    permanentXP: { w: 2, lvl: (pb) => num(pb.towerPermanentXpLevel), geo: [220, 1.1] },
    towerCombatSpeedUnlock: { w: 3, lvl: (pb) => num(pb.tower_combat_speed), cost: [500, 1000, 2000, 4000, 8000] },
    relicDoublePick: { w: 3, lvl: (pb) => num(pb.boss_relic_pick_bonus), cost: [1200] },
    towerBatchRuns: { w: 0, lvl: (pb) => num(pb.tower_batch_runs), cost: [400, 600, 900, 1350, 2025, 3000, 4500, 6750, 10100] },
    ascentMemory: { w: 0.5, lvl: (pb) => Math.round((Number(pb.tower_start_pct) || 0) / 0.01), cost: [100, 210, 330, 460, 600, 750, 910, 1080, 1260, 1450, 1650, 1860, 2080, 2310, 2550, 2800, 3060, 3330, 3610, 3900, 4200, 4510, 4830, 5160, 5500, 5850, 6210, 6580, 6960, 7350] },
    autoFightAdvancedUnlock: { w: 40, feature: 'autoFightAdvanced', cost: [15000] },
    towerPensionUnlock: { w: 30, feature: 'towerPensionXp', cost: [50000] },
    relicReroll: { w: 1, lvl: (pb) => num(pb.relic_reroll), cost: [400, 800] },
    towerCombatXp: { w: 1, lvl: (pb) => Math.round((Number(pb.tower_combat_xp_bonus) || 0) / 0.01), cost: [2500, 5250, 8250, 11500, 15000, 18750, 22750, 27000, 31500, 36250, 41250, 46500, 52000, 57750, 63750, 70000, 76500, 83250, 90250, 97500] },
  };
  function shopEntries(table) {
    const pb = game.permanentBoosts || {};
    const out = [];
    for (const [key, d] of Object.entries(table)) {
      if (d.feature) { if (uf()[d.feature]) continue; }
      const lvl = d.feature ? 0 : d.lvl(pb);
      let cost;
      if (d.geo) cost = Math.floor(d.geo[0] * d.geo[1] ** lvl);
      else { if (lvl >= d.cost.length) continue; cost = d.cost[lvl]; }
      out.push({ key, lvl, cost, w: d.w });
    }
    return out;
  }
  // Choix « rentable » : meilleur poids/coût abordable, sauf s'il est bien moins bon que le meilleur global.
  function pickBest(cands, budget) {
    const ok = cands.filter((c) => c.cost > 0 && c.w > 0 && !blocked('buy:' + c.key));
    if (!ok.length) return null;
    const r = (c) => c.w / c.cost;
    ok.sort((a, b) => r(b) - r(a));
    const top = ok[0];
    const aff = ok.find((c) => c.cost <= budget);
    if (!aff) return null;
    if (aff !== top && r(aff) < r(top) * 0.5) return null; // on épargne pour le meilleur achat
    return aff;
  }
  // Les tables suivent la version 388 du jeu ; si un prix change, l'achat échoue sans dépense
  // et l'article est mis en pause 30 min à 4 h. Achat générique vérifié par la baisse de la monnaie ; échec => pause de l'article.
  function buyChecked(c, money, doBuy) {
    const before = money();
    try { doBuy(c.key); } catch (e) {}
    const spent = before - money();
    if (spent > 0) return spent;
    block('buy:' + c.key, 30, 240);
    return 0;
  }
  const savingQuest = () => activeQuests().some((q) => q.special === 'savings');
  // Valeur d'une récompense de quête, en minutes de farm de zone. Argent : au revenu horaire mesuré.
  // Jeton de quête ≈ 0,5 min (ils ne s'obtiennent que par les quêtes). Œufs : selon le stock en attente (un œuf de plus
  // ne vaut rien si 60 attendent déjà une couveuse) ; légendaire 30 min. Objets rares : forfait. Ces poids sont des choix.
  const ITEM_MIN = { prism_iv: 30, talent_choice: 40, talent_reroll: 8, time_dust_1h: 15, time_dust_3h: 40, time_dust_6h: 80, masterball: 12, prestige_stone: 10, lucky_egg: 20 };
  function questValueMin(q) {
    const r = (q && q.rewards) || {}, inc = Math.max(1, ECO.incomeH || 500000);
    let v = (Number(r.pokedollars) || 0) / inc * 60 + (Number(r.tokens) || 0) * 0.5;
    const per = { legendary: 30, epic: 5, rare: 1, common: 0.2 };
    for (const [k, n] of Object.entries(r.eggs || {})) v += (Number(n) || 0) * (k !== 'legendary' && num(game.eggs?.[k]) >= 10 ? 0 : (per[k] || 0));
    for (const [k, n] of Object.entries(r.items || {})) v += (Number(n) || 0) * (ITEM_MIN[k] ?? 2);
    return v;
  }
  // Argent disponible = porte-monnaie + banque Rocket (l'épargne y rapporte des intérêts, on retire juste avant d'acheter).
  const rocketBankOn = () => S.useRocketBank !== false && uf().teamRocketTab && fn('rocketWithdraw') && !blocked('bank');
  const bankBal = () => (rocketBankOn() ? num(game.teamRocketState?.bank?.balance) : 0);
  const cashAll = () => (Number(game.pokedollars) || 0) + bankBal();
  function ensureCash(cost) {
    const w = Number(game.pokedollars) || 0;
    if (w >= cost) return true;
    const need = Math.min(bankBal(), Math.ceil(cost - w) + 1);
    if (need <= 0) return false;
    try { game.rocketWithdraw(need); } catch (e) {}
    if ((Number(game.pokedollars) || 0) <= w) { block('bank', 10, 60); return false; }
    return (Number(game.pokedollars) || 0) >= cost;
  }
  const BALL_POWER = { pokeball: 1, greatball: 1.5, hyperball: 2 };
  // Une offre de Balls achetable existe-t-elle au PokéMart ? (sinon inutile de bloquer les améliorations)
  function ballsBuyable() {
    if (!fn('getPokeMartOfferItems')) return false;
    return (call('getPokeMartOfferItems') || []).some((o) => o && o.item && BALL_POWER[o.item.itemId] &&
      !(Number(o.item.dustCost) > 0) && !(o.item.costItems || []).length && !call('isPokeMartOfferSoldOut', o.key));
  }

  // ---------- 3c. Stratégie : tables du jeu (attaques, objets tenus, talents), natures ----------
  // Formule du jeu (build de décembre 2026) : dégâts = Atk × (puissance/100) × multiplicateurs × Atk / (Atk + 3 × Déf + 1).
  // STAB ×1,5 ; efficacité : window.TYPE_EFFECTIVENESS (×1,5 / ×0,75 / ×0) ; plus de PP = dégâts ×0,5.
  const NATURES = { // [stat augmentée de 10 %, stat réduite de 10 %] (identifiants internes du jeu)
    Hardi: [null, null], Docile: [null, null], Pudique: [null, null], Bizarre: [null, null], 'Sérieux': [null, null],
    Solo: ['attack', 'defense'], Brave: ['attack', 'speed'], Rigide: ['attack', 'spattack'], Mauvais: ['attack', 'spdefense'],
    Malin: ['defense', 'attack'], 'Assuré': ['defense', 'speed'], Malpoli: ['defense', 'spattack'], 'Lâche': ['defense', 'spdefense'],
    Timide: ['speed', 'attack'], 'Pressé': ['speed', 'defense'], Jovial: ['speed', 'spattack'], 'Naïf': ['speed', 'spdefense'],
    Modeste: ['spattack', 'attack'], Doux: ['spattack', 'defense'], Discret: ['spattack', 'speed'], Foufou: ['spattack', 'spdefense'],
    Calme: ['spdefense', 'attack'], Gentil: ['spdefense', 'defense'], Prudent: ['spdefense', 'spattack'], Malveillant: ['spdefense', 'speed'],
  };
  // Valeur d'un talent pour un Pokémon de l'équipe (affichage seulement : aucune relance automatique).
  const TALENT_W = {
    aura: 0.9, mentor: 0.6, robustesse: 0.5, elu: 0.5, maitre: 0.5, sniper: 0.4, vampire: 0.35, berserker: 0.35,
    phoenix: 0.3, second_souffle: 0.3, technicien: 0.3, opportuniste: 0.3, metabolisme: 0.25, acharnement: 0.25,
    force_brute: 0.25, intouchable: 0.25, catalyseur_supreme: 0.2, abri: 0.2, vengeance: 0.2, ohko: 0.2, muraille: 0.2,
    regeneration: 0.2, collecteur: 0.2, vertige: 0.15, dernier_rempart: 0.15, dernier_elan: 0.15, sentinelle: 0.15,
    carapace: 0.15, piegeur: 0.15, adrenaline: 0.15, charmeur: 0.15, derniere_volonte: 0.1, courant_alternatif: 0.1,
    ecran_poudre: 0.1, cran: 0.1, reflexion: 0.1, mediateur: 0.1, catalyseur: 0.1, epineux: 0.1, prospecteur: 0.1,
    instinct_maternel: 0.1, sans_repos: 0.05, antivax: 0.05,
  };
  const HELD_RESTRICT = { black_sludge: 'poison' };
  // Talents d'ÉQUIPE : cumulés depuis n'importe quel membre (même hors combat), valeurs mesurées dans le moteur du jeu
  // pour 1, 2, 3… porteurs ; un membre « élu » multiplie ces bonus par 1,3.
  const STACK = {
    aura: [0.1, 0.17, 0.22, 0.25, 0.27, 0.28], maitre: [0.2, 0.35, 0.45, 0.5, 0.53, 0.55], mentor: [0.25, 0.4, 0.5, 0.55, 0.58, 0.6],
    collecteur: [0.5, 0.75, 0.9, 1, 1.05, 1.1], catalyseur: [0.025, 0.045, 0.06, 0.07, 0.075, 0.08], catalyseur_supreme: [0.05, 0.08, 0.1, 0.11, 0.115, 0.12],
  };
  // Talents de COMBAT : seulement quand le porteur est le Pokémon actif. Gain moyen estimé sur les dégâts/la survie.
  const ACTIVE_T = {
    berserker: 0.22, acharnement: 0.18, sniper: 0.09, vampire: 0.1, phoenix: 0.1, second_souffle: 0.08, intouchable: 0.1, abri: 0.04,
    metabolisme: 0.05, vengeance: 0.08, ohko: 0.1, vertige: 0.06, opportuniste: 0.12, technicien: 0.1, force_brute: 0.1, carapace: 0.04,
    regeneration: 0.06, dernier_rempart: 0.05, dernier_elan: 0.03, courant_alternatif: 0.04, reflexion: 0.03, robustesse: 0.08,
    sentinelle: 0.03, derniere_volonte: 0.02, adrenaline: 0.04, epineux: 0.02, cran: 0.02, mediateur: 0.02, sans_repos: 0.01, ecran_poudre: 0.02,
  };
  const SYN_KEYS = { attack: 'attack_mult', spattack: 'spattack_mult', defense: 'defense_mult', spdefense: 'spdefense_mult', speed: 'speed_mult', hp: 'max_hp_mult' };
  function synOf(members) {
    const neutral = { attack_mult: 1, spattack_mult: 1, defense_mult: 1, spdefense_mult: 1, max_hp_mult: 1, exp_mult: 1, speed_mult: 1, heal_mult: 0, pokedollars_mult: 0 };
    if (!DB.synEval) return neutral;
    try { return DB.synEval(members.filter(Boolean).map((c) => ({ name: c.name, type: c.type, secondaryType: c.secondaryType })), game) || neutral; } catch (e) { return neutral; }
  }
  const stackOf = (members, t, over) => {
    let n = 0, elu = false;
    for (const c of members) { const tal = over && over.c === c ? over.t : c?.passiveTalent; if (tal === t) n++; if (tal === 'elu') elu = true; }
    return n ? (STACK[t][Math.min(n, 6) - 1] || 0) * (elu && t !== 'elu' ? 1.3 : 1) : 0;
  };
  // Tables internes du jeu, retrouvées par leur forme dans les modules déjà chargés (les noms de fichiers changent à chaque build).
  const DB = { moves: null, def: null, held: null, talents: null, arenas: null, consts: null, evos: null, rivals: null, megas: null, expeds: null, state: 'à charger' };
  async function loadTables() {
    if (DB.state === 'chargement' || DB.state === 'ok') return;
    DB.state = 'chargement';
    const urls = [...new Set(performance.getEntriesByType('resource').map((e) => e.name)
      .filter((u) => u.startsWith(location.origin + '/assets/') && /\.js(\?|$)/.test(u)))];
    for (const u of urls) {
      // pas d'arrêt anticipé : les rivaux sont répartis dans plusieurs tables (une par génération), on les fusionne
      let mod;
      try { mod = await import(u); } catch (e) { continue; }
      for (const v of Object.values(mod)) {
        // Fonction du jeu qui fusionne une attaque avec sa précision et ses effets (stats, statut, recharge).
        if (!DB.def && typeof v === 'function' && v.length === 1 && /\.Charge\|\|/.test(String(v))) {
          try { const d = v('Tonnerre'); if (d && d.power > 0 && d.type) DB.def = v; } catch (e) {}
          continue;
        }
        // Évaluateur de synergies du jeu (fonction pure : membres → multiplicateurs), utilisé pour noter des équipes candidates.
        if (typeof v === 'function') {
          const sv = String(v);
          if (!DB.synEval && sv.includes('paldea_academy_spirit') && sv.includes('pokedollars_mult')) DB.synEval = v;
          if (!DB.synList && sv.includes('regionalTypesOnly===!0') && sv.includes('push({id')) DB.synList = v;
          // 3.5.0 — Résonance : plafond de la région (game, région) et progression plafonnée d'un Pokémon (créature, game, options).
          if (!DB.resoCap && v.length === 2 && sv.includes('fallbackCap') && sv.includes('anchorCount')) DB.resoCap = v;
          if (!DB.resoProg && v.length === 3 && sv.includes('resonanceActive') && sv.includes('capped')) DB.resoProg = v;
          // 3.6.2 — Battle Subway : condition du jour du wagon (fonction pure du jeu : équipe → { met, current, target, description }).
          if (!DB.subwayCond && sv.length < 400 && sv.includes('e?.playerTeam') && sv.includes('Date.now()') && !sv.includes('loadouts') && /^function \w+\(e,t=Date\.now\(\)\)/.test(sv)) DB.subwayCond = v;
          continue;
        }
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
        try {
          const ks = Object.keys(v);
          const s = v[ks[0]];
          if (!DB.dex && v.Bulbasaur === 1 && v.Celebi === 251) DB.dex = v;
          if (!DB.biomes && v.explore_forest === 'FOREST' && v.mine_cave === 'CAVE') DB.biomes = v;
          if (ks.length > 5) { const vs = Object.values(v); if (vs.every((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id.startsWith('story_') && 'trackingKey' in x)) Object.assign(DB.story || (DB.story = {}), v); }
          if (!DB.moves && ks.length > 300 && s && typeof s === 'object' && 'power' in s && 'category' in s && 'type' in s) DB.moves = v;
          else if (!DB.held && v.leftovers && v.leftovers.effect && v.life_orb) DB.held = v;
          else if (!DB.talents && v.robustesse && v.robustesse.description && v.mentor) DB.talents = v;
          else if (!DB.arenas && v['1'] && v['1'].championName && 'badge' in v['1'] && 'requiredZone' in v['1']) DB.arenas = v;
          else if (!DB.consts && v.SHOP_COSTS && v.STAB_MULTIPLIER) DB.consts = v;
          // Espèces à méga-évolution (table du jeu : nom → forme Méga) et définitions d'expéditions (durée en s).
          else if (!DB.megas && v.Venusaur && v.Venusaur.megaFormName && v.Charizard) DB.megas = v;
          else if (!DB.expeds && v.explore_forest && v.explore_forest.duration != null) DB.expeds = v;
          else if (!DB.zones && v['1'] && Array.isArray(v['1'].levelRange) && 'maxTier' in v['1']) DB.zones = v;
          else if (Array.isArray(s) && ks.length > 30 && (() => { const a = Object.values(v).find((x) => Array.isArray(x) && x.length); return a && a[0] && typeof a[0] === 'object' && 'weight' in a[0] && 'name' in a[0]; })() && (!DB.pools || ks.length > Object.keys(DB.pools).length)) DB.pools = v;
          else if (s && typeof s === 'object' && s.rivalKey && 'zoneId' in s) for (const x of Object.values(v)) { if (x && x.zoneId != null) (DB.rivals || (DB.rivals = {}))[x.zoneId] = x; }
          else if (!DB.evos && v.Bulbasaur && (v.Bulbasaur.evolves_to || v.Bulbasaur[0]?.evolves_to)) DB.evos = v;
        } catch (e) {}
      }
    }
    DB.state = DB.moves ? 'ok' : 'introuvable';
    log('Tables du jeu : attaques ' + (DB.moves ? Object.keys(DB.moves).length + (DB.def ? ' (avec effets)' : ' (sans effets)') : 'absentes') +
      ', objets tenus ' + (DB.held ? Object.keys(DB.held).length : 'absents') + ', talents ' + (DB.talents ? Object.keys(DB.talents).length : 'absents') + ', arènes ' + (DB.arenas ? Object.keys(DB.arenas).length : 'absentes') + ', prix des CT ' + (DB.consts?.SHOP_COSTS?.TOKEN_CT ? 'ok' : 'absents') + ', évolutions ' + (DB.evos ? 'ok' : 'absentes') + ', rivaux ' + (DB.rivals ? Object.keys(DB.rivals).length : 'absents') + ', rencontres par zone ' + (DB.pools ? Object.keys(DB.pools).length : 'absentes') + ', synergies ' + (DB.synEval ? 'ok' : 'absentes'));
  }
  const mvName = (m) => (typeof m === 'string' ? m : m && (m.name || m.id));
  const equipped = (c) => (Array.isArray(c.currentMoves) ? c.currentMoves : []).map(mvName).filter(Boolean);
  const defCache = new Map();
  function moveDef(n) {
    if (!DB.moves || !DB.moves[n]) return null;
    if (!defCache.has(n)) { let d = null; try { d = DB.def ? DB.def(n) : null; } catch (e) {} defCache.set(n, d && d.name === DB.moves[n].name ? d : DB.moves[n]); }
    return defCache.get(n);
  }
  // PP par défaut du jeu quand l'attaque n'en précise pas.
  const ppOf = (mv) => (typeof mv.pp === 'number' ? Math.max(1, mv.pp) : (p => (p >= 130 ? 5 : p >= 110 ? 8 : p >= 90 ? 10 : p >= 70 ? 15 : p >= 50 ? 20 : 30))(Number(mv.power) || 50));
  const ownTypes = (c) => [c.type, c.secondaryType].filter(Boolean).map((x) => String(x).toLowerCase());
  function effMult(mt, types) {
    let m = 1;
    for (const t of types) { const v = W.TYPE_EFFECTIVENESS?.[mt]?.[t]; if (v != null && Number.isFinite(Number(v))) m *= Number(v); }
    return m;
  }
  const usableMove = (mv) => !!(mv && Number(mv.power) > 1 && !mv.requiresAllOtherMovesExhausted && !mv.variableHpPowerMode && !mv.retaliationMultiplier);
  function moveQual(mv) {
    let q = 1;
    q *= Math.min(1, 0.6 + ppOf(mv) / 40); // peu de PP = risque de tomber à 50 % de dégâts
    q *= Math.min(100, Number(mv.accuracy) || 100) / 100;
    if (mv.selfStatusOnHit) q *= 0.55; // recharge (Embourbé) : une action sur deux
    for (const ch of mv.statChanges || []) {
      const k = Math.abs(Number(ch.stages) || 0) * (Number(ch.chance) || 0);
      if (ch.target === 'self') q *= Number(ch.stages) < 0 ? 1 - 0.06 * k : 1 + 0.03 * k;
      else if (Number(ch.stages) < 0) q *= 1 + 0.03 * k;
    }
    if (mv.status && mv.statusTarget !== 'self') q *= 1 + 0.1 * (Number(mv.statusChance) || 0);
    if (mv.recoil) q *= 1 - 0.5 * Number(mv.recoil);
    if (mv.requiresHpAbove) q *= 0.7;
    if (mv.drain) q *= 1 + 0.2 * Number(mv.drain);
    return q;
  }
  // Échelle des stats ennemies de la zone, déduite de l'ennemi en cours (stats réelles / stats de base de son espèce).
  let scaleMemo = null;
  function enemyScale() {
    const e = game.currentEnemy, b = e && baseStatsOf(e.name);
    if (e && b && !e.isBoss && !game.arenaState?.active && !game.towerState?.isActive && !game.gymTrainerState?.active) {
      const r = (k, bk = k) => fl(e[k]) / (Number(b[bk]) || 0);
      const sc = { def: r('defense'), spd: r('spdefense'), atk: r('attack'), spa: r('spattack'), hp: r('maxHp', 'hp'), spe: r('speed'), z: curZone() };
      if (Object.values(sc).every((v) => Number.isFinite(v) && v > 0)) scaleMemo = sc;
    }
    return scaleMemo && scaleMemo.z === curZone() ? scaleMemo : scaleMemo; // la dernière mesure reste une bonne approximation
  }
  // Attaques probables d'un adversaire : celles imposées (arène), sinon le répertoire par défaut de l'espèce.
  const oppMovesCache = new Map();
  function oppMoves(n, fixed) {
    if (fixed && fixed.length) return fixed.map(moveDef).filter(usableMove);
    if (!oppMovesCache.has(n)) {
      let pool = [];
      try { pool = (typeof W.getDefaultMovesPool === 'function' ? W.getDefaultMovesPool(n) || [] : []).map(mvName).map(moveDef).filter(usableMove); } catch (e) {}
      const st = speciesTypes(n);
      pool.sort((a, b) => Number(b.power) * (st.includes(String(b.type).toLowerCase()) ? 1.5 : 1) - Number(a.power) * (st.includes(String(a.type).toLowerCase()) ? 1.5 : 1));
      oppMovesCache.set(n, pool.slice(0, 4));
    }
    return oppMovesCache.get(n);
  }
  function baseStatsOf(n) {
    const T = W.POKEMON_BASE_STATS || {};
    if (!n) return null;
    if (T[n]) return T[n];
    const w = String(n).split(' ');
    for (let k = w.length - 1; k > 0; k--) { const a = w.slice(0, k).join(' '), b = w.slice(w.length - k).join(' '); if (T[a]) return T[a]; if (T[b]) return T[b]; }
    if (T[w.join('-')]) return T[w.join('-')];
    return { hp: 75, attack: 75, defense: 75, spattack: 75, spdefense: 75, speed: 75 };
  }
  const oppOf = (n, w, m = 1, fixed = null) => ({ n, w, m, types: speciesTypes(n), b: baseStatsOf(n), moves: oppMoves(n, fixed) });
  // Adversaires par objectif : le prochain badge (arène / Conseil 4), le rival de la zone, les sauvages de la zone.
  const zoneLvl = (z) => { const zl = DB.zones?.[z]?.levelRange; return zl ? (Number(zl[0]) + Number(zl[1])) / 2 : 0; };
  // Zone de Ligue (ex. 44 « Plateau Indigo ») : sa maîtrise attend la victoire contre la Ligue, aucun farm ne l'obtient.
  function leagueGated(z) {
    const d = DB.zones?.[z] || DB.zones?.[String(z)];
    if (!d || !d.leagueId) return false;
    let def = null;
    try { def = game.getEliteFourDefinition?.(d.leagueId); } catch (e) {}
    return !(def?.rewardBadge && fn('hasBadge') && game.hasBadge(def.rewardBadge));
  }
  const normW = (v) => { const tot = v.list.reduce((a, e) => a + e.w, 0) || 1; v.list.forEach((e) => { e.w /= tot; }); return v; };
  function badgeOpp(onlyReady, raw) {
    try {
      const a = nextArena(regionBadgeCount(call('getCurrentRegionId')));
      if (a && a.e4) {
        // Ligue : 4 + 1 dresseurs à la suite (données du jeu : trainers[].team, niveaux par Pokémon).
        let d = null;
        try { d = game.getEliteFourDefinition?.(a.id); } catch (e) {}
        const tr = Array.isArray(d?.trainers) ? d.trainers : [];
        const why = raw ? '' : arenaBlocker(a);
        if (!tr.length || (onlyReady && why)) return null;
        const zl = zoneLvl(curZone()), list = [];
        let lvMax = 0;
        for (const t of tr) for (const m of (t.team || [])) {
          const n = typeof m === 'string' ? m : m && m.name;
          if (!n) continue;
          const lv = Number(m.level) || 50; lvMax = Math.max(lvMax, lv);
          list.push(oppOf(n, 1, zl ? Math.max(1, lv / zl) : 1.3, t.fixedMovesets?.[n]));
        }
        if (!list.length) return null;
        return normW({ ctx: 'Ligue (' + (d.name || a.id) + ')', id: a.id, ready: !why, why, level: lvMax, list });
      }
      const d = a && DB.arenas?.[a.id];
      if (!a || !d || !Array.isArray(d.fixedTeam) || !d.fixedTeam.length) return null;
      const why = raw ? '' : arenaBlocker(a);
      if (onlyReady && why) return null;
      const zl = zoneLvl(curZone());
      const m = zl && d.teamLevel ? Math.max(1, Number(d.teamLevel) / zl) : 1.3;
      return normW({ ctx: 'badge ' + (d.badge || a.id) + ' (' + (d.championName || 'arène ' + a.id) + ')', id: a.id, ready: !why, why, level: Number(d.teamLevel) || 0,
        list: d.fixedTeam.map((n) => oppOf(n, 1, m, d.fixedMovesets?.[n])) });
    } catch (e) { return null; }
  }
  function rivalOpp() {
    const cz = curZone(), r = rivalZone(cz);
    if (!r || rivalDefeated(cz) || blocked('r:' + cz) || blocked('q:rival_' + cz) || !Array.isArray(r.teamArchetypes) || rivalResoWait(cz)) return null;
    let info = null;
    try { info = call('getRivalZoneInfoForCurrentZone'); } catch (e) {}
    if (!info || info.available === false) return null; // rival pas encore présent (ordre de l'histoire) : on ne prépare rien
    const zl = zoneLvl(cz);
    const m = (Number(r.statMultiplier) || 1.2) * (zl ? (zl + num(r.levelOffset)) / zl : 1);
    const list = [];
    for (const g of r.teamArchetypes) { const p = (g.picks || []).filter(Boolean); for (const n of p) list.push(oppOf(n, g.pickOne ? 1 / p.length : 1, m)); }
    return list.length ? normW({ ctx: 'rival ' + (r.displayName || r.rivalKey), list }) : null;
  }
  function zoneOpp(cz = curZone()) {
    const w = {};
    for (const e of (DB.pools?.[cz] || [])) if (e && e.name) w[e.name] = (w[e.name] || 0) + (Number(e.weight) || 1);
    let boost = [];
    try { boost = (game.getZoneRadarTargets?.() || []).map(mvName); } catch (e) {}
    let mult = 3;
    try { mult = game.getPokedexRadarConfig?.()?.weightMult || 3; } catch (e) {}
    return normW({ ctx: 'sauvages zone ' + cz, list: reachable(cz).map((n) => oppOf(n, (w[n] || 1) * (boost.includes(n) ? mult : 1))).filter((e) => e.types.length) });
  }
  // Contexte du moment (attaques, objets tenus) : arène défiable, sinon rival de la zone, sinon sauvages.
  let oppMemo = { t: 0, v: null };
  function opponents() {
    if (oppMemo.v && Date.now() - oppMemo.t < 30000) return oppMemo.v;
    const v = badgeOpp(true) || rivalOpp() || zoneOpp();
    oppMemo = { t: Date.now(), v };
    return v;
  }
  function enemiesHere() { return opponents().list; }
  // Dégâts qu'un adversaire inflige à c avec une attaque (même formule que le jeu : Atk·(puissance/100)·Atk/(Atk+3·Déf+1)).
  function oppDmg(e, mv, c, sc) {
    const sp = mv.category === 'special';
    const A = (Number(sp ? e.b?.spattack : e.b?.attack) || 50) * (sc ? (sp ? sc.spa : sc.atk) : 1) * (e.m || 1);
    const D = AS(sp ? 'spdefense' : 'defense');
    let d = (Number(mv.power) / 100) * A * A / (A + 3 * D + 1);
    if (e.types.includes(String(mv.type).toLowerCase())) d *= 1.5;
    return d * effMult(String(mv.type).toLowerCase(), ownTypes(c)) * Math.min(100, Number(mv.accuracy) || 100) / 100;
  }
  // Rapport de force de c contre un adversaire : (dégâts infligés / PV adverses) ÷ (dégâts reçus / ses PV), corrigé par la vitesse.
  // Valeur = ln(1 + rapport) : un très bon match-up compte, mais sans écraser le reste.
  function matchup(c, e, sc, moves) {
    if (!e.b) return 0;
    if (!sc) {
      // Pas encore d'ennemi mesuré : match-up de types seul (meilleure attaque pondérée par STAB et efficacité, dans les deux sens).
      let o = 0, i = 0;
      for (const mv of moves) o = Math.max(o, Number(mv.power) * (ownTypes(c).includes(String(mv.type).toLowerCase()) ? 1.5 : 1) * effMult(String(mv.type).toLowerCase(), e.types) * AS(mv.category === 'special' ? 'spattack' : 'attack'));
      for (const t of e.types) i = Math.max(i, 70 * 1.5 * effMult(t, ownTypes(c)));
      return o > 0 ? Math.log(1 + Math.min(50, o / Math.max(1, i * 50))) : 0;
    }
    let off = 0;
    for (const mv of moves) { const d = moveDmg(c, mv, e, sc); if (d > off) off = d; }
    if (off <= 0) return 0;
    const hpE = (Number(e.b.hp) || 50) * (sc ? sc.hp : 1) * (e.m || 1);
    let inc = 0;
    const em = e.moves.length ? e.moves : e.types.map((t) => ({ type: t, power: 70, category: num(e.b.spattack) > num(e.b.attack) ? 'special' : 'physical' }));
    for (const mv of em) { const d = oppDmg(e, mv, c, sc); if (d > inc) inc = d; }
    const hpC = num(c.maxHp) > 0 ? num(c.maxHp) : AS('hp');
    const spF = Math.max(0.5, Math.min(2, Math.sqrt(AS('speed') / Math.max(1, (Number(e.b.speed) || 50) * (sc ? sc.spe : 1) * (e.m || 1)))));
    const ratio = inc > 0 ? (off / hpE) * hpC / inc * spF : 1000;
    return Math.log(1 + Math.min(1e9, ratio));
  }
  const movesMemo = new Map();
  function movesFor(c) {
    const k = c.uid ?? c.name, h = movesMemo.get(k);
    if (h && Date.now() - h.t < 2 * MIN) return h.v;
    const v = knownMoves(c).map(moveDef).filter(usableMove);
    movesMemo.set(k, { t: Date.now(), v });
    return v;
  }
  // Score d'un Pokémon contre tous les adversaires prévus (pondérés).
  function matchScore(c, opp = opponents(), sc = enemyScale()) {
    const mv = movesFor(c);
    return opp.list.reduce((a, e) => a + e.w * matchup(c, e, sc, mv), 0);
  }
  // Efficacité absolue de farm : temps pour battre un sauvage (PV adverses ÷ dégâts par action ÷ vitesse), avec les stats
  // actuelles, alourdi si le Pokémon risque le K.O. avant d'avoir gagné. Le niveau ne compte qu'à travers les stats.
  function farmTime(c, e, sc, moves) {
    if (!e.b) return Infinity;
    let off = 0;
    for (const mv of moves) { const d = moveDmg(c, mv, e, sc); if (d > off) off = d; }
    if (off <= 0) return Infinity;
    const spC = AS('speed');
    if (!sc) return 1 / (off * spC);
    const hpE = (Number(e.b.hp) || 50) * sc.hp * (e.m || 1), spE = Math.max(1, (Number(e.b.speed) || 50) * sc.spe * (e.m || 1));
    let inc = 0;
    const em = e.moves.length ? e.moves : e.types.map((t) => ({ type: t, power: 70, category: num(e.b.spattack) > num(e.b.attack) ? 'special' : 'physical' }));
    for (const mv of em) { const d = oppDmg(e, mv, c, sc); if (d > inc) inc = d; }
    const tKill = hpE / (off * spC), tDie = inc > 0 ? (num(c.maxHp) > 0 ? num(c.maxHp) : AS('hp')) / (inc * spE) : Infinity;
    return tDie >= tKill ? tKill : tKill * Math.pow(tKill / tDie, 2); // perdre = combats ratés, soins, changements
  }
  // Par adversaire : [poids, temps pour le battre, temps pour tomber, part d'attaque et de défense dans les dégâts], aux stats du moment.
  function farmParts(c, opp, sc = enemyScale()) {
    const mv = movesFor(c), out = [];
    for (const e of opp.list) {
      if (!e.b || !sc) return null;
      let off = 0, bm = null;
      for (const m of mv) { const d = moveDmg(c, m, e, sc); if (d > off) { off = d; bm = m; } }
      if (!bm) return null;
      const sp = bm.category === 'special', A = AS(sp ? 'spattack' : 'attack'), D = fl(sp ? e.b.spdefense * sc.spd : e.b.defense * sc.def) * (e.m || 1);
      let inc = 0, im = null;
      const em = e.moves.length ? e.moves : e.types.map((t) => ({ type: t, power: 70, category: num(e.b.spattack) > num(e.b.attack) ? 'special' : 'physical' }));
      for (const m of em) { const d = oppDmg(e, m, c, sc); if (d > inc) { inc = d; im = m; } }
      const isp = im && im.category === 'special', eA = fl(isp ? e.b.spattack * sc.spa : e.b.attack * sc.atk) * (e.m || 1), aD = AS(isp ? 'spdefense' : 'defense');
      const hpE = (Number(e.b.hp) || 50) * sc.hp * (e.m || 1), spE = Math.max(1, (Number(e.b.speed) || 50) * sc.spe * (e.m || 1));
      out.push({ w: e.w, sp, isp, A, D, eA, aD, tk: hpE / (off * AS('speed')), td: inc > 0 ? AS('hp') / (inc * spE) : Infinity });
    }
    return out;
  }
  // Temps moyen par combat si les stats du compte étaient multipliées par r(stat).
  function partsCost(parts, r, dmg = 1) {
    let s = 0;
    const ra = r('attack'), rs = r('spattack'), rd = r('defense'), rq = r('spdefense'), rh = r('hp'), rv = r('speed');
    for (const p of parts) {
      const a = p.sp ? rs : ra, d = p.isp ? rq : rd;
      const tk = p.tk / (dmg * rv * a * a * (p.A + 3 * p.D + 1) / (a * p.A + 3 * p.D + 1));
      const td = p.td * rh * (p.eA + 3 * d * p.aD + 1) / (p.eA + 3 * p.aD + 1);
      s += p.w * tk * (1 + 4 * Math.pow(tk / td, 2)); // une victoire à bout de souffle coûte aussi (PV entamés pour la suivante)
    }
    return s;
  }
  function farmCost(c, opp = zoneOpp(), sc = enemyScale()) {
    const mv = movesFor(c);
    return opp.list.reduce((a, e) => a + e.w * farmTime(c, e, sc, mv), 0);
  }
  // Combattants de farm : groupe qui minimise le temps moyen par sauvage (chaque sauvage pris par le plus rapide du groupe).
  function farmPick(cands, opp, k) {
    const sc = enemyScale();
    const T = new Map();
    for (const c of cands) { const mv = movesFor(c); T.set(c, opp.list.map((e) => farmTime(c, e, sc, mv))); }
    const best = opp.list.map(() => Infinity), out = [];
    const cost = (b) => opp.list.reduce((a, e, j) => a + e.w * Math.min(b[j], 1e12), 0);
    for (let i = 0; i < k; i++) {
      let pick = null, val = cost(best);
      for (const c of cands) {
        if (out.includes(c)) continue;
        const v = cost(best.map((b, j) => Math.min(b, T.get(c)[j])));
        if (v < val) { val = v; pick = c; }
      }
      if (!pick) break;
      out.push(pick);
      T.get(pick).forEach((x, j) => { best[j] = Math.min(best[j], x); });
    }
    return { out, temps: opp.list.map((e, j) => ({ adv: e.n, part: Math.round(e.w * 100) + ' %', plusRapide: out.find((c) => T.get(c)[j] === best[j])?.name || null })) };
  }
  // Le même Pokémon à son niveau max actuel (stats calculées par le jeu : IV, nature, rareté, prestige…).
  const potMemo = new Map();
  function atPotential(c) {
    const k = c.uid ?? c;
    const hit = potMemo.get(k);
    if (hit && Date.now() - hit.t < 10 * MIN && hit.lvl === num(c.level)) return hit.v;
    let v = c;
    try {
      if (typeof c.calculatePersonalStats === 'function') {
        const lvl = typeof c.getMaxLevel === 'function' ? c.getMaxLevel() : 100 + num(c.prestige) * 10;
        const st = c.calculatePersonalStats({ game, progress: { level: lvl, prestige: num(c.prestige) } })?.values || {};
        if (Number(st.attack) > 0) v = { name: c.name, type: c.type, secondaryType: c.secondaryType, currentMoves: c.currentMoves,
          maxHp: st.hp, attack: st.attack, spattack: st.spattack, defense: st.defense, spdefense: st.spdefense, speed: st.speed };
      }
    } catch (e) {}
    potMemo.set(k, { t: Date.now(), lvl: num(c.level), v });
    return v;
  }
  // Choix glouton d'un groupe qui couvre le mieux une liste d'adversaires : chaque adversaire compte
  // pour le meilleur membre face à lui (le jeu fait entrer le suivant après un K.O. / change de Pokémon).
  function coverPick(cands, opp, k, stats = (c) => c, bonus = () => 1) {
    const sc = enemyScale();
    const V = new Map();
    for (const c of cands) { const x = stats(c), mv = movesFor(c); V.set(c, opp.list.map((e) => matchup(x, e, sc, mv) * bonus(c))); }
    const best = opp.list.map(() => 0), out = [];
    for (let i = 0; i < k; i++) {
      let pick = null, gain = 0;
      for (const c of cands) {
        if (out.includes(c)) continue;
        const v = V.get(c);
        const g = opp.list.reduce((a, e, j) => a + e.w * Math.max(0, v[j] - best[j]), 0) + 1e-6 * v.reduce((a, b) => a + b, 0);
        if (g > gain) { gain = g; pick = c; }
      }
      if (!pick) break;
      out.push(pick);
      V.get(pick).forEach((x, j) => { best[j] = Math.max(best[j], x); });
    }
    const cover = opp.list.reduce((a, e, j) => a + e.w * best[j], 0);
    return { out, cover, perOpp: opp.list.map((e, j) => ({ adv: e.n, meilleur: +best[j].toFixed(2) })) };
  }
  // En combat, le jeu utilise les stats du COMPTE (playerMainStats, vérifié dans son code et testé) pour l'attaquant comme
  // pour le défenseur : le Pokémon actif n'apporte que ses types (STAB), ses attaques, son talent et son objet.
  // Les stats propres des Pokémon ne servent qu'à faire grandir ces stats du compte à chaque seconde.
  let accMemo = { t: 0, v: null };
  function acc() {
    if (accMemo.v && Date.now() - accMemo.t < 20000) return accMemo.v;
    let v = null;
    try { v = game.getEffectiveStats?.() || game.playerMainStats; } catch (e) { v = game.playerMainStats; }
    accMemo = { t: Date.now(), v: v || {} };
    return accMemo.v;
  }
  // Stats de combat du compte : getEffectiveStats (boosts compris), jamais en dessous des stats de base du compte
  // (vu le 15/12 : getEffectiveStats a renvoyé des valeurs 10⁷ fois trop petites pendant des heures).
  const AS = (k) => { const kk = k === 'maxHp' ? 'hp' : k; return Math.max(1, Number(acc()[kk]) || 0, Number(game.playerMainStats?.[kk]) || 0); };

  // ---------- Objectifs prioritaires (1.10.0) : histoire d'abord, puis événement, puis maîtrise de zone ----------
  const PKS = [['maxHp', 'hp'], ['attack', 'attack'], ['spattack', 'spattack'], ['defense', 'defense'], ['spdefense', 'spdefense'], ['speed', 'speed']];
  // Apport d'un Pokémon à la croissance passive du compte (même mesure que l'optimiseur d'équipe) : ses stats rapportées
  // à celles du compte, + une part de sa marge de progression (faible en pension : elle ne reçoit que 5 % de l'XP).
  function growthVal(c, potShare = 0.1) {
    if (!c) return 0;
    const p = potShare > 0 ? atPotential(c) : c;
    return PKS.reduce((a, [ck, ak]) => { const cur = fl(c[ck]), po = Math.max(cur, fl(p[ck])); return a + (cur + potShare * (po - cur)) / AS(ak); }, 0);
  }
  // Événement de Noël du jeu : du 8 décembre 2026 au 3 janvier 2027 inclus.
  const XMAS_END = Date.UTC(2027, 0, 4);
  const xmasActive = () => { const t = Date.now(); return fn('claimChristmasQuest') && t >= Date.UTC(2026, 11, 8) && t < XMAS_END; };
  let dexMemo = { t: 0, s: new Set() };
  function dexDiscovered() {
    if (Date.now() - dexMemo.t < 60000) return dexMemo.s;
    const s = new Set();
    for (const v of Object.values(game.pokedex || {})) if (v && v.discovered && v.name) s.add(v.name);
    dexMemo = { t: Date.now(), s };
    return s;
  }
  const rocketOrExp = (c) => (fn('isCreatureRocketLocked') && game.isCreatureRocketLocked(c)) || (fn('isUidInActiveExpeditions') && c.uid != null && game.isUidInActiveExpeditions(c.uid));
  const allMine = () => [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])].filter((c) => c && !rocketOrExp(c));
  // Pokédex : une espèce absente qu'on obtient en faisant évoluer un Pokémon déjà possédé (niveau à atteindre, sans objet).
  // Ex. Bulbizarre niv. 1 → Herbizarre au niv. 16 : il suffit de le mettre en équipe (XP partagée).
  function dexEvoPlan() {
    if (!DB.evos) return null;
    const seen = dexDiscovered();
    let best = null;
    for (const c of allMine()) {
      const d = DB.evos[c.name];
      if (!d) continue;
      const opts = Array.isArray(d) ? d : (Array.isArray(d.options) && d.options.length ? d.options : [d]);
      for (const o of opts) {
        if (!o) continue;
        const to = o.evolves_to ?? d.evolves_to;
        if (o.level == null && d.level == null) continue; // évolution par objet / condition : pas un objectif de niveau
        const lv = Number(o.level ?? d.level);
        if (!to || seen.has(to) || !(lv > 0) || o.condition || o.conditionItem) continue;
        const need = lv - num(c.level);
        if (need <= 0 || need > 60) continue; // déjà au niveau : la tâche Évolutions s'en charge
        if (!best || need < best.need) best = { c, to, lv, need };
      }
    }
    return best;
  }
  // Bonus de collection (Pokédex) : actif quand TOUS les membres sont possédés avec au moins 1 prestige (vérifié en jeu).
  // On vise la collection la moins chère à activer : niveaux à monter jusqu'au max + Pierres de prestige.
  function collectionPlan() {
    if (!uf().collectionSubTab || !fn('getCollectionBonusDetails')) return null;
    let det = [];
    try { det = game.getCollectionBonusDetails() || []; } catch (e) { return null; }
    const mine = allMine();
    let best = null;
    for (const col of det) {
      if (!col || col.isActive || !Array.isArray(col.members) || !col.members.length) continue;
      if (col.members.some((m) => m.status === 'missing')) continue;
      const todo = [];
      let ok = true, cost = 0;
      for (const m of col.members) {
        if (m.status === 'ok') continue;
        const cands = mine.filter((c) => c.name === m.name && (!m.shinyRequired || c.isShiny));
        if (!cands.length) { ok = false; break; }
        const c = cands.sort((a, b) => (num(b.prestige) - num(a.prestige)) || (num(b.level) - num(a.level)))[0];
        const need = Math.max(0, 100 + num(c.prestige) * 10 - num(c.level));
        todo.push({ c, name: c.name, need, stones: num(c.prestige) + 1 });
        cost += need + 15 * (num(c.prestige) + 1);
      }
      if (!ok || !todo.length) continue;
      if (!best || cost < best.cost) best = { id: col.id, name: col.name, todo, cost, effet: col.nextEffectSummary };
    }
    return best;
  }
  // Noël : « Chasseur Glacial » (2 500 ennemis de type Glace) et « Esprit Combattif » (2 500 victoires avec un Pokémon de Noël
  // sur le terrain, vérifié dans le code du jeu). Route : la zone où la part de Glace est la plus forte, Radar compris.
  function xmasPlan() {
    const xs = game.christmasQuestState;
    if (!xs || !xmasActive()) return null;
    const P = xs.progress || {}, C = xs.claimed || {};
    const ice = !C.xmas_ice_defeats && num(P.xmas_ice_defeats) < 2500;
    const wins = !C.xmas_active_wins && num(P.xmas_active_wins) < 2500;
    if (!ice && !wins) return null;
    const out = { ice, wins, glace: num(P.xmas_ice_defeats) + '/2500', victoires: num(P.xmas_active_wins) + '/2500', zone: null };
    if (ice && DB.pools) {
      let cfg = null;
      try { cfg = game.getPokedexRadarConfig?.(); } catch (e) {}
      const mult = cfg?.hasRadar ? Number(cfg.weightMult) || 1 : 1, slots = cfg?.hasRadar ? num(cfg.maxSelect) : 0;
      const cands = [];
      for (const z of zoneChain()) {
        if (!unlocked(z) || blocked('z:' + z) || call('getArenaIdForGymZone', z) != null) continue;
        const r = reachable(z);
        if (!r.length) continue;
        const w = {};
        for (const e of (DB.pools[z] || DB.pools[String(z)] || [])) if (e && e.name && r.includes(e.name)) w[e.name] = (w[e.name] || 0) + (Number(e.weight) || 1);
        let rar = (n) => { try { return game.getNaturalRarity?.(n); } catch (e) { return null; } };
        const iceSp = Object.keys(w).filter((n) => speciesTypes(n).includes('ice') && rar(n) !== 'legendary').sort((a, b) => w[b] - w[a]);
        if (!iceSp.length) continue;
        const sel = iceSp.slice(0, slots);
        const tot = Object.entries(w).reduce((a, [n, x]) => a + x * (sel.includes(n) ? mult : 1), 0);
        const iw = iceSp.reduce((a, n) => a + w[n] * (sel.includes(n) ? mult : 1), 0);
        cands.push({ z, part: iw / tot, cibles: sel, lvl: zoneLvl(z) });
      }
      cands.sort((a, b) => b.part - a.part);
      if (cands.length) {
        // à part de Glace presque égale (≥ 80 %), la zone la plus basse : combats plus courts
        const pick = cands.filter((x) => x.part >= cands[0].part * 0.8).sort((a, b) => (a.lvl || 0) - (b.lvl || 0))[0];
        const left = 2500 - num(P.xmas_ice_defeats), wins = left / pick.part, perH = ECO.combatsH || 400;
        const hLeft = (XMAS_END - Date.now()) / 3600000;
        out.zone = { z: pick.z, part: Math.round(pick.part * 100) + ' %', cibles: pick.cibles };
        out.eta = Math.round(wins) + ' victoires ≈ ' + (wins / perH).toFixed(1) + ' h de farm';
        // réalisable si ça tient dans un quart du temps restant de l'événement (marge pour les sessions de jeu)
        if (wins / perH > hLeft * 0.25) { out.zone.irrealisable = true; out.zone.raison = 'trop long avant la fin de l\'événement'; }
      }
    }
    return out;
  }
  const OBJ = { t: 0, v: {} };
  function objectives() {
    if (Date.now() - OBJ.t < 60000) return OBJ.v;
    const v = {};
    try { v.dex = dexEvoPlan(); } catch (e) {}
    try { v.collection = collectionPlan(); } catch (e) {}
    try { v.xmas = xmasPlan(); } catch (e) {}
    OBJ.t = Date.now(); OBJ.v = v;
    return v;
  }
  // ---------- 3f. Missions : un plan précis par quête active ----------
  // Méga-évolution, dégâts d'un type, légendaires, séries de victoires. Chaque plan dit où aller (zone, éventuellement
  // dans une autre région), quoi capturer (avec un filtre sur les IV si besoin), qui mettre dans l'équipe et qui sur le terrain.
  const IVK = ['ivHP', 'ivAttack', 'ivSpAttack', 'ivDefense', 'ivSpDefense', 'ivSpeed'];
  const IVFR = { ivHP: 'PV', ivAttack: 'Attaque', ivSpAttack: 'Atq. Spé.', ivDefense: 'Défense', ivSpDefense: 'Déf. Spé.', ivSpeed: 'Vitesse' };
  // IV d'un Pokémon sauvage dans le jeu : floor(random^5 × 32) (vérifié dans le code) → chance qu'un IV donné vaille 31.
  const P31 = 1 - Math.pow(31 / 32, 1 / 5);
  const regionKeys = () => Object.keys(W.REGIONS || {});
  const regionOfZone = (z) => regionKeys()[Math.floor(Number(z) / 100)] || null; // 1-99 Kanto, 101-199 Johto, 201-299 Hoenn…
  const curRegion = () => call('getCurrentRegionId') || game.currentRegion;
  const regionOpen = (r) => !!r && (r === curRegion() || (typeof W._isRegionUnlocked === 'function' && !!W._isRegionUnlocked(game, r)));
  const isArenaZone = (z) => call('getArenaIdForGymZone', z) != null;
  const mineAll = () => [...(game.playerTeam || []), ...(game.storage || []), ...(game.pension || [])].filter(Boolean);
  // Entrée « normale » d'une espèce : celle où fusionnent les captures et les évolutions (ni chromatique, ni obscure, ni d'événement).
  const plainOf = (s) => mineAll().filter((c) => c.name === s && !c.isShiny && !c.isShadow && !c.eventForm).sort((a, b) => num(b.level) - num(a.level))[0] || null;
  const gaugeReq = () => { try { return Number(game.getMegaGaugeRequired()) || 100; } catch (e) { return 100; } };
  function poolW(z) {
    const w = {};
    for (const e of (DB.pools?.[z] || DB.pools?.[String(z)] || [])) if (e && e.name) w[e.name] = (w[e.name] || 0) + (Number(e.weight) || 1);
    return w;
  }
  function radarCfg() {
    try { const c = game.getPokedexRadarConfig?.(); if (c && c.hasRadar) return { slots: num(c.maxSelect), mult: Number(c.weightMult) || 1 }; } catch (e) {}
    return { slots: 0, mult: 1 };
  }
  // Part des rencontres d'une zone qui tombent sur l'ensemble « set », radar compris (il cible les plus fréquentes du lot).
  function shareOf(z, set, rc = radarCfg()) {
    const w = poolW(z), tot = Object.values(w).reduce((a, b) => a + b, 0);
    if (!tot) return 0;
    const ins = Object.keys(w).filter((s) => set.has(s)).sort((a, b) => w[b] - w[a]);
    const extra = ins.slice(0, rc.slots).reduce((a, s) => a + w[s] * (rc.mult - 1), 0);
    return (ins.reduce((a, s) => a + w[s], 0) + extra) / (tot + extra);
  }
  // Zones de Pokémon sauvages ouvertes, toutes régions accessibles (cache 10 min : le test d'ouverture est appelé zone par zone).
  let openZMemo = { t: 0, v: [] };
  function openWildZones() {
    if (Date.now() - openZMemo.t < 10 * MIN) return openZMemo.v.filter((z) => !blocked('z:' + z));
    const out = [];
    for (const k of Object.keys(DB.pools || {})) {
      const z = Number(k);
      if (!Number.isFinite(z) || z <= 0) continue;
      const r = regionOfZone(z);
      try { if (!regionOpen(r) || !unlocked(z) || isArenaZone(z) || leagueGated(z)) continue; } catch (e) { continue; }
      out.push(z);
    }
    openZMemo = { t: Date.now(), v: out };
    return out.filter((z) => !blocked('z:' + z));
  }
  function evoSteps(s) {
    const d = DB.evos?.[s];
    if (!d) return [];
    const list = Array.isArray(d) ? d : d.options ? d.options : [d];
    return list.filter((o) => o && o.evolves_to).map((o) => ({ to: o.evolves_to, level: o.level, cond: o.condition || o.conditionItem || null }));
  }
  // Lignée qui mène à « target » par simple montée de niveau : [{ s: cible }, { s: pré-évolution, lv: niveau pour évoluer }, …].
  const lineMemo = new Map();
  function levelLine(target) {
    if (lineMemo.has(target)) return lineMemo.get(target);
    const line = [{ s: target, lv: null }];
    let cur = target;
    for (let g = 0; g < 4; g++) {
      const pre = Object.keys(DB.evos || {}).find((s) => evoSteps(s).some((o) => o.to === cur && o.level != null && !o.cond));
      if (!pre || line.some((x) => x.s === pre)) break;
      line.push({ s: pre, lv: Number(evoSteps(pre).find((o) => o.to === cur).level) });
      cur = pre;
    }
    lineMemo.set(target, line);
    return line;
  }
  const legMemo = new Map();
  const isLegendSp = (s) => {
    if (!legMemo.has(s)) { let v = false; try { v = String(game.getNaturalRarity(s)).toLowerCase() === 'legendary'; } catch (e) {} legMemo.set(s, v); }
    return legMemo.get(s);
  };
  const perMin = () => Math.max(5, (ECO.combatsH || 1200) / 60);

  // « Éveil Méga » : une espèce à méga-évolution avec 6 IV à 31 ET Pokérus V en même temps, puis une méga-évolution en combat.
  //  - IV : capturer un sauvage de la lignée qui a 31 dans une stat manquante ; il fusionne avec l'entrée de son espèce
  //    (meilleur IV par stat), puis l'évolution fusionne avec la cible (vérifié dans le code : processFusion).
  //  - Pokérus : se propage dans l'équipe à chaque instant, chaque recontamination +1 niveau (max V, -1 niveau après 48 h sans) ;
  //    la gemme se débloque à la contamination suivante où les deux conditions sont réunies.
  //  - Combat : jauge +1 par tour sur le terrain, 100 requis ; puis méga-évolution (option du jeu « méga auto » ou appel direct).
  function megaPlan() {
    const q = activeQuests().find((x) => x.trackingKey === 'mega_evolution_used');
    if (!q || !DB.megas || num(game.stats?.megaEvolutionsUsed) >= 1) return null;
    const ready = mineAll().filter((c) => c.megaStoneUnlocked && DB.megas[c.name] && !rocketOrExp(c)).sort((a, b) => num(b.megaGauge) - num(a.megaGauge))[0];
    if (ready) return { q, phase: 'combat', c: ready, sig: 'g' + num(ready.megaGauge), note: ready.name + ' : gemme débloquée, jauge ' + num(ready.megaGauge) + '/' + gaugeReq() + ' (+1 par tour sur le terrain)' };
    const rc = radarCfg(), cpm = perMin(), zones = openWildZones(), here = curRegion();
    let best = null;
    for (const sp of Object.keys(DB.megas)) {
      const c = plainOf(sp);
      if (!c || rocketOrExp(c)) continue;
      const line = levelLine(sp);
      const miss = IVK.filter((k) => num(c[k]) < 31);
      const covered = new Set(), pending = [];
      for (const st of line.slice(1)) {
        const e = plainOf(st.s);
        if (!e) continue;
        const has = miss.filter((k) => num(e[k]) >= 31 && !covered.has(k));
        if (has.length) { has.forEach((k) => covered.add(k)); pending.push({ c: e, lv: st.lv, stats: has }); }
      }
      const left = miss.filter((k) => !covered.has(k));
      const hunt = new Set(line.map((x) => x.s));
      let zone = null, zt = 0;
      if (left.length) {
        // Rencontres de la lignée nécessaires pour tirer un 31 dans chacune des stats manquantes.
        let enc = 0;
        for (let i = 1; i <= left.length; i++) enc += 1 / (1 - Math.pow(1 - P31, i));
        zt = Infinity;
        for (const z of zones) {
          const sh = shareOf(z, hunt, rc);
          if (sh <= 0) continue;
          // Une capture de pré-évolution doit encore monter de niveau pour évoluer : on compte ~6 s par niveau en équipe.
          const w = poolW(z), dom = line.map((x, i) => [i, w[x.s] || 0]).sort((a, b) => b[1] - a[1])[0][0];
          const lv = line.slice(1, dom + 1).reduce((a, x) => a + x.lv, 0);
          const t = enc / (sh * cpm) + lv * 0.1 + (regionOfZone(z) !== here ? 2 : 0);
          if (t < zt) { zt = t; zone = z; }
        }
        if (!zone) continue;
      }
      const pkOk = num(c.pokerusLevel) >= 5 && num(c.pokerusUntil) > Date.now();
      const cost = zt + (pkOk ? 0 : (5 - num(c.pokerusLevel)) * 5) + pending.reduce((a, p) => a + Math.max(0, p.lv - num(p.c.level)) * 0.1, 0);
      if (!best || cost < best.cost) best = { cost, c, left, miss, pending, zone, hunt };
    }
    if (!best) return { q, phase: 'aucun', note: 'aucune espèce à méga-évolution possédée ni chassable dans une zone ouverte' };
    const b = best;
    const useful = (e) => !!e && b.hunt.has(e.name) && b.left.some((k) => num(e[k]) >= 31);
    const phase = b.left.length ? 'chasse' : b.pending.length ? 'évolution' : 'pokérus';
    const ivTxt = (b.miss.length ? b.miss.map((k) => IVFR[k] + ' ' + num(b.c[k])).join(', ') : 'IV 6/6') + (b.pending.length ? ' — en attente d\'évolution : ' + b.pending.map((p) => p.c.name + ' niv. ' + num(p.c.level) + '/' + p.lv + ' (' + p.stats.map((k) => IVFR[k]).join(', ') + ' à 31)').join(', ') : '');
    return {
      q, phase, c: b.c, zone: b.zone, region: b.zone ? regionOfZone(b.zone) : null, species: [...b.hunt], useful,
      train: b.pending.filter((p) => num(p.c.level) < p.lv).map((p) => p.c),
      sig: b.left.length + '/' + b.pending.map((p) => p.c.name + p.c.level).join(',') + '/' + num(b.c.pokerusLevel),
      minutes: Math.round(b.cost),
      note: b.c.name + ' niv. ' + b.c.level + ' : ' + ivTxt + ' ; Pokérus ' + num(b.c.pokerusLevel) + '/5' +
        (b.left.length ? ' ; chasse en zone ' + b.zone + ' (' + regionOfZone(b.zone) + ') : ' + [...b.hunt].join('/') + ' avec 31 en ' + b.left.map((k) => IVFR[k]).join(' ou ') + ', ~1 sur ' + Math.round(1 / (1 - Math.pow(1 - P31, b.left.length))) : ''),
    };
  }
  // « Spécialiste {type} » : seul le Pokémon sur le terrain inflige les dégâts, avec une attaque de ce type qui touche
  // (0 dégât contre un type immunisé : Sol contre Vol, etc.). Zone d'arène ou zone qui résiste → détour par la meilleure zone maîtrisée.
  function typedPlan() {
    const q = activeQuests().find((x) => x.trackingKey === 'typedDamageDealtDuringQuest' && x.specialParams?.requiredType);
    if (!q) return null;
    const t = String(q.specialParams.requiredType).toLowerCase();
    const eqT = (c) => equipped(c).some((n) => { const mv = moveDef(n); return usableMove(mv) && String(mv.type).toLowerCase() === t; });
    const users = (game.playerTeam || []).filter((c) => c && eqT(c));
    // Membres qui CONNAISSENT une attaque de ce type : le mieux classé (puissance) la reçoit d'office (tâche Attaques).
    const pw = (c) => Number(call('calculateIndividualScore', c)) || 0;
    const capable = (game.playerTeam || []).filter((c) => c && hasTypeMove(c, t)).sort((a, b) => pw(b) - pw(a));
    const avgEff = (z) => { const w = poolW(z); let s = 0, n = 0; for (const [sp, x] of Object.entries(w)) { s += x * effMult(t, speciesTypes(sp)); n += x; } return n ? s / n : 0; };
    const cz = curZone(), here = isArenaZone(cz) || inSpecialMode() ? 0 : avgEff(cz);
    let zone = null;
    if (here < 0.75) {
      const c = zoneChain().filter((z) => unlocked(z) && !blocked('z:' + z) && !isArenaZone(z) && !leagueGated(z) && mastered(z) && Object.keys(poolW(z)).length)
        .map((z) => [z, avgEff(z)]).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      if (c && c[1] > here) zone = c[0];
    }
    return { q, t, users, capable, lead: capable[0] || null, zone, here: +here.toFixed(2), sig: String(num(q.current)),
      note: 'type ' + t + ' : ' + (users.length ? users.map((c) => c.name).join(', ') + ' (attaque équipée)' : capable.length ? capable[0].name + ' (attaque à équiper)' : 'aucun membre d\'équipe ne connaît d\'attaque ' + t) + ', efficacité moyenne ici ×' + here.toFixed(2) + (zone ? ' → zone ' + zone : '') };
  }
  // « Éleveur légendaire » : chaque Pokémon de rareté légendaire obtenu compte, doublons compris (capture → fusion).
  function legendPlan() {
    const q = activeQuests().find((x) => x.special === 'legendary_counter' || x.trackingKey === 'legendariesObtainedDuringQuest');
    if (!q) return null;
    const rc = radarCfg(), cpm = perMin(), here = curRegion();
    let best = null;
    for (const z of openWildZones()) {
      const legs = Object.keys(poolW(z)).filter(isLegendSp);
      if (!legs.length) continue;
      const sh = shareOf(z, new Set(legs), rc);
      const t = 1 / Math.max(1e-6, sh * cpm) + (regionOfZone(z) !== here ? 2 : 0);
      if (!best || t < best.t) best = { z, legs, sh, t };
    }
    if (!best) return { q, note: 'aucune zone ouverte avec un légendaire sauvage (œufs légendaires seulement)' };
    return { q, zone: best.z, region: regionOfZone(best.z), species: best.legs, sig: String(num(q.current)),
      note: best.legs.join('/') + ' en zone ' + best.z + ' (' + regionOfZone(best.z) + ') : ' + (best.sh * 100).toFixed(1) + ' % des rencontres radar compris, ~1 toutes les ' + best.t.toFixed(1) + ' min' };
  }
  // « Série de victoires » / « Domination totale » : une défaite (ou un K.O. dans l'équipe) remet à zéro → zone maîtrisée sûre.
  function streakPlan() {
    const q = activeQuests().find((x) => x.trackingKey === 'perfectWins' || x.trackingKey === 'winStreak');
    if (!q) return null;
    const p = S.qProg?.[q.id];
    if (!p || Date.now() - p.t < 10 * MIN) return { q, note: 'progresse dans la zone actuelle' };
    const z = zoneChain().slice().reverse().find((x) => unlocked(x) && !blocked('z:' + x) && !isArenaZone(x) && mastered(x) && Object.keys(poolW(x)).length);
    return { q, zone: z || null, sig: String(num(q.current)), note: 'bloquée depuis ' + Math.round((Date.now() - p.t) / MIN) + ' min → zone maîtrisée ' + z };
  }
  const MIS = { t: 0, v: {} };
  function missionPlan() {
    if (Date.now() - MIS.t < 30000) return MIS.v;
    const v = {};
    for (const [k, f] of [['mega', megaPlan], ['typed', typedPlan], ['legend', legendPlan], ['streak', streakPlan]]) {
      try { v[k] = f(); } catch (e) { v[k] = null; errLog.unshift({ t: new Date().toISOString(), tache: 'missions/' + k, msg: String(e && e.message), stack: String(e && e.stack).slice(0, 600) }); }
    }
    MIS.t = Date.now(); MIS.v = v;
    return v;
  }
  const missionRefresh = () => { MIS.t = 0; };
  // Besoins de capture des missions (ajoutés à captureNeeds) : zone précise, éventuellement dans une autre région.
  function missionCaptureNeeds() {
    const m = missionPlan(), out = [];
    if (m.mega && m.mega.phase === 'chasse' && m.mega.zone) out.push({ q: m.mega.q, species: m.mega.species, zone: m.mega.zone, region: m.mega.region, filter: m.mega.useful, sig: m.mega.sig, mission: 'méga-évolution' });
    if (m.legend && m.legend.zone) out.push({ q: m.legend.q, species: m.legend.species, zone: m.legend.zone, region: m.legend.region, sig: m.legend.sig, mission: 'légendaires' });
    return out;
  }
  // Besoins de zone sans capture.
  function missionZoneNeeds() {
    const m = missionPlan(), out = [];
    // Dégâts typés : quelques coups suffisent en général, on passe avant l'arène (retour aussitôt après).
    if (m.typed && m.typed.zone && m.typed.capable.length) out.push({ q: m.typed.q, z: m.typed.zone, pri: 0.5, sig: m.typed.sig });
    if (m.streak && m.streak.zone) out.push({ q: m.streak.q, z: m.streak.zone, sig: m.streak.sig });
    // Méga-évolution : une fois la gemme débloquée, n'importe quelle zone maîtrisée de la région convient (jauge au tour).
    return out;
  }
  // Pokémon que les missions veulent dans l'équipe (méga : la cible pour le Pokérus puis le combat, les pré-évolutions à monter).
  function missionTeam() {
    const m = missionPlan().mega;
    if (!m || !m.c || m.phase === 'aucun') return [];
    return [m.c, ...(m.train || [])];
  }
  // Changements automatiques de Pokémon (avantage/désavantage de type) coupés : le Pokémon de la mission doit rester sur le terrain.
  function missionHold() {
    const m = missionPlan();
    return !!((m.mega && m.mega.phase === 'combat') || (m.typed && m.typed.users.length));
  }
  // Le Pokémon de Noël doit rester SUR LE TERRAIN : les changements automatiques du jeu (avantage / désavantage de type)
  // le feraient sortir. Coupés pendant le farm de l'événement, rétablis tels quels ensuite (arène, rival, Ligue…).
  function autoSwitchHold(on) {
    const g = game;
    if (!g) return;
    if (on) {
      if (!S.autoSwitchSaved) { S.autoSwitchSaved = { adv: !!g.autoSwitchAdvantage, dis: !!g.autoSwitchDisadvantage }; save(); }
      g.autoSwitchAdvantage = false; g.autoSwitchDisadvantage = false;
    } else if (S.autoSwitchSaved) {
      g.autoSwitchAdvantage = S.autoSwitchSaved.adv; g.autoSwitchDisadvantage = S.autoSwitchSaved.dis;
      delete S.autoSwitchSaved; save();
    }
  }
  // Valeur réelle d'un niveau de l'amélioration Pension : +1 place ET +1 % de transfert pour tous les pensionnaires
  // (gains passifs = 10 % (+ bonus) des stats de l'équipe + L % de celles de la pension, vérifié dans le code du jeu).
  let penUpMemo = { t: 0, L: -1, v: 0 };
  function pensionUpgradeValue(L) {
    if (penUpMemo.L === L && Date.now() - penUpMemo.t < 5 * MIN) return penUpMemo.v;
    let v = 0.3 / (1 + L);
    try {
      const val = (c) => growthVal(c, 0.15);
      const rate = L * 0.01, tc = 0.1 + fl(game.permanentBoosts?.team_contribution);
      const T = (game.playerTeam || []).reduce((a, c) => a + val(c), 0), pen = game.pension || [];
      const P = pen.reduce((a, c) => a + val(c), 0), inPen = new Set(pen);
      const next = Math.max(0, ...(game.storage || []).filter((c) => c && !inPen.has(c)).map(val));
      const cur = tc * T + rate * P;
      if (cur > 0) v = (tc * T + (rate + 0.01) * (P + next)) / cur - 1;
    } catch (e) {}
    penUpMemo = { t: Date.now(), L, v };
    return v;
  }
  function moveDmg(c, mv, e, sc) {
    const sp = mv.category === 'special';
    const A = AS(sp ? 'spattack' : 'attack');
    const D = sc && e.b ? (sp ? Number(e.b.spdefense) * sc.spd : Number(e.b.defense) * sc.def) * (e.m || 1) : NaN;
    const share = Number.isFinite(D) && D > 0 ? A / (A + 3 * D + 1) : 0.25;
    let d = (Number(mv.power) / 100) * A * share;
    if (ownTypes(c).includes(String(mv.type).toLowerCase())) d *= 1.5;
    if (QT_SET.has(String(mv.type).toLowerCase())) d *= 1.6; // quête « Spécialiste {type} » en cours
    return d * effMult(String(mv.type).toLowerCase(), e.types) * moveQual(mv);
  }
  // Valeur d'un jeu d'attaques : pour chaque ennemi de la zone, meilleure attaque + 35 % de la deuxième (relais quand les PP baissent).
  function setValue(c, names, E, sc) {
    if (!E.length) return 0;
    let tot = 0, wt = 0;
    for (const e of E) {
      const d = names.map((n) => { const mv = moveDef(n); return usableMove(mv) ? moveDmg(c, mv, e, sc) : 0; }).sort((a, b) => b - a);
      const w = e.w ?? 1 / E.length;
      tot += w * ((d[0] || 0) + 0.35 * (d[1] || 0)); wt += w;
    }
    return wt ? tot / wt : 0;
  }
  function bestMoveset(c, cands, E, sc) {
    let set = [];
    while (set.length < 4) {
      let best = null, bv = setValue(c, set, E, sc);
      for (const n of cands) { if (set.includes(n)) continue; const v = setValue(c, [...set, n], E, sc); if (v > bv + 1e-9) { bv = v; best = n; } }
      if (!best) break;
      set.push(best);
    }
    // Places restantes : meilleure attaque seule (réserve de PP).
    for (const n of cands.slice().sort((a, b) => setValue(c, [b], E, sc) - setValue(c, [a], E, sc))) { if (set.length >= 4) break; if (!set.includes(n)) set.push(n); }
    for (let pass = 0; pass < 2; pass++) { // échanges un-pour-un tant que ça améliore
      for (let i = 0; i < set.length; i++) for (const n of cands) {
        if (set.includes(n)) continue;
        const t = set.slice(); t[i] = n;
        if (setValue(c, t, E, sc) > setValue(c, set, E, sc) * 1.001) set = t;
      }
    }
    return set;
  }
  // Catégorie offensive réelle : puissance cumulée des attaques équipées, sinon la meilleure stat d'attaque.
  function mainCategory(c) {
    let ph = 0, sp = 0;
    for (const n of equipped(c)) { const mv = moveDef(n); if (!usableMove(mv)) continue; if (mv.category === 'special') sp += Number(mv.power); else ph += Number(mv.power); }
    if (ph + sp > 0) return { main: ph >= sp ? 'attack' : 'spattack', mixed: Math.min(ph, sp) / (ph + sp) > 0.3 };
    return { main: AS('attack') >= AS('spattack') ? 'attack' : 'spattack', mixed: false };
  }
  function natureScore(nat, cat) {
    const n = NATURES[nat];
    if (!n) return -1;
    const other = cat.main === 'attack' ? 'spattack' : 'attack';
    const w = { [cat.main]: 1, [other]: cat.mixed ? 0.5 : 0.02, speed: 0.6, hp: 0.35, defense: 0.25, spdefense: 0.25 };
    return (n[0] ? w[n[0]] : 0) - (n[1] ? w[n[1]] : 0);
  }
  // Rôles : les fightSlots plus forts combattent, les autres s'entraînent (Œuf Chance).
  function teamRoles() {
    const t = (game.playerTeam || []).filter(Boolean);
    const plan = TASKS.team?.st?.roles;
    if (plan && Date.now() - plan.t < 10 * MIN) return (c) => (plan.train.has(c) ? 'train' : 'fight');
    const power = (c) => Number(call('calculateIndividualScore', c)) || 0;
    const fight = new Set(t.slice().sort((a, b) => power(b) - power(a)).slice(0, Math.max(1, num(S.fightSlots ?? 2))));
    return (c) => (fight.has(c) ? 'fight' : 'train');
  }
  function heldScore(item, c, role, E, sc) {
    const r = HELD_RESTRICT[item] || DB.held?.[item]?.restrict_type;
    if (r && !ownTypes(c).includes(r)) return -1;
    if (item === 'lucky_egg') return role === 'train' ? 0.6 : 0.02;
    const cat = mainCategory(c), phys = cat.main === 'attack';
    const ult = activeQuests().some((q) => /ultimate/i.test(q.trackingKey || ''));
    // part des dégâts par type d'attaque, et part super efficace, sur la zone
    const share = {}; let tot = 0, se = 0;
    for (const n of equipped(c)) {
      const mv = moveDef(n); if (!usableMove(mv)) continue;
      const t = String(mv.type).toLowerCase();
      for (const e of E) { const d = moveDmg(c, mv, e, sc); share[t] = (share[t] || 0) + d; tot += d; if (effMult(t, e.types) > 1) se += d; }
    }
    const fx = DB.held?.[item]?.effect || {};
    if (fx.type_damage_bonus && fx.type) return Number(fx.type_damage_bonus) * (tot ? (share[fx.type] || 0) / tot : 0);
    const S0 = {
      metronome_band: 0.35, punching_glove: phys ? 0.25 : 0, muscle_band: phys ? 0.2 : 0, wise_glasses: phys ? 0 : 0.2,
      choice_band: phys && !ult ? 0.18 : 0, choice_specs: !phys && !ult ? 0.18 : 0, life_orb: 0.18, choice_scarf: 0.19,
      expert_belt: 0.2 * (tot ? se / tot : 0), leftovers: 0.08, shell_bell: 0.06, bright_powder: 0.06, focus_sash: 0.05,
      flame_orb: 0.05, black_sludge: 0.06, weakness_policy: 0.05, loaded_dice: 0.05, assault_vest: ult ? 0 : 0.04,
      rocky_helmet: 0.04, quick_claw: 0.04, scope_lens: 0.03, clear_amulet: 0.03, terrain_extender: 0.03, blunder_policy: 0.02,
    };
    return S0[item] ?? 0;
  }
  // Gain d'une nouvelle attaque : meilleur jeu de 4 avec elle ÷ sans elle, 60 % zone actuelle + 40 % tous types (une CT est permanente).
  const GENERIC_E = ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'].map((t) => ({ n: t, types: [t], b: null }));
  function moveGain(c, base, mv, E, sc) {
    const tries = [base.length < 4 ? [...base, mv] : null, ...base.map((_, i) => { const t = base.slice(); t[i] = mv; return t; })].filter(Boolean);
    const ratio = (EE, scale) => {
      const v0 = setValue(c, base, EE, scale);
      const v1 = Math.max(...tries.map((t) => setValue(c, t, EE, scale)));
      return v0 > 0 ? v1 / v0 : (v1 > 0 ? 2 : 1);
    };
    const rG = ratio(GENERIC_E, null);
    if (!E.length) return rG - 1;
    return 0.6 * (ratio(E, sc) - 1) + 0.4 * (rG - 1);
  }
  // Famille d'évolution (pré-évolutions comprises) : capturer n'importe quel membre peut débloquer une attaque naturelle.
  function familyOf(name) {
    const ev = DB.evos;
    if (!ev) return [name];
    if (!DB.evoGraph) {
      const g = new Map();
      const link = (a, b) => { if (!a || !b) return; (g.get(a) || g.set(a, new Set()).get(a)).add(b); (g.get(b) || g.set(b, new Set()).get(b)).add(a); };
      for (const [from, d] of Object.entries(ev)) for (const x of [d, ...((d && d.options) || [])].flat()) link(from, x && (x.evolves_to || x.evolvesTo));
      DB.evoGraph = g;
    }
    const seen = new Set([name]), q = [name];
    while (q.length) for (const n of DB.evoGraph.get(q.shift()) || []) if (!seen.has(n)) { seen.add(n); q.push(n); }
    return [...seen];
  }
  const isHeldKey = (k) => !!(DB.held ? DB.held[k] : (HELD_RESTRICT[k] || ['leftovers', 'life_orb', 'lucky_egg', 'choice_band', 'choice_specs', 'choice_scarf', 'muscle_band', 'wise_glasses', 'expert_belt', 'metronome_band', 'punching_glove'].includes(k)));

  // ---------- Économie : revenus mesurés, valeur réelle des améliorations, Balls au meilleur prix ----------
  // Effets par niveau (textes du jeu) : XP +10 %, gains +2,5 %, réapparition −50 ms, critique +1 %, œufs +0,5 pt,
  // incubation +20 %, fragments +2 pt, pension +1 place, Balls recyclées 2,5 %, chromatique +5 %.
  const ECO = { spentMoney: 0, t: 0, earned: null, combats: null, balls: null, incomeH: 0, combatsH: 0, ballsH: 0, bought: 0, plan: [], saving: '' };
  function ecoSample() {
    const now = Date.now();
    let earned = Number(game.stats?.totalPokedollarsEarned);
    if (!Number.isFinite(earned)) earned = (Number(game.pokedollars) || 0) + ECO.spentMoney; // repli : argent + dépenses du script
    const combats = num(game.stats?.combatsWon);
    const balls = ballCount() - ECO.bought; // les Balls achetées par le script ne comptent pas comme « non consommées »
    if (ECO.t && now - ECO.t >= 4 * MIN) {
      const h = (now - ECO.t) / 3600000;
      const ema = (old, v) => (old ? old * 0.6 + v * 0.4 : v);
      if (Number.isFinite(earned) && ECO.earned != null && earned >= ECO.earned) ECO.incomeH = ema(ECO.incomeH, (earned - ECO.earned) / h);
      if (ECO.combats != null && combats >= ECO.combats) ECO.combatsH = ema(ECO.combatsH, (combats - ECO.combats) / h);
      if (ECO.balls != null) ECO.ballsH = ema(ECO.ballsH, Math.max(0, ECO.balls - balls) / h);
    }
    if (!ECO.t || now - ECO.t >= 4 * MIN) Object.assign(ECO, { t: now, earned: Number.isFinite(earned) ? earned : null, combats, balls });
  }
  // Gain relatif d'un niveau de plus, pondéré par l'importance de l'axe (XP = 1, argent = 1, débit de combat = 2,5…).
  function upgradeValue(k, L) {
    const cycle = ECO.combatsH > 0 ? 3600 / ECO.combatsH : 4; // secondes par combat, mesurées
    const thr = 2.5; // un combat plus court = plus d'XP, d'argent, d'œufs et de fragments
    const slots = Math.max(1, num(call('getMaxIncubatorSlots')) || 1);
    // Goulot des œufs : beaucoup d'œufs en attente = couveuses/vitesse utiles ; aucun œuf = c'est le taux d'œufs qui manque.
    const backlog = Object.values(game.eggs || {}).reduce((x, y) => x + num(y), 0);
    const hatchF = backlog > slots ? 1 : backlog > 0 ? 0.6 : 0.25, dropF = backlog > slots * 3 ? 0.3 : 1;
    const V = {
      expBoost: 0.10 / (1 + 0.10 * L),
      prizeMoney: 0.025 / (1 + 0.025 * L),
      respawn: (0.05 / cycle) * thr,
      critMastery: 0.0025 * thr * 0.5,
      eggDrop: (0.005 / (0.05 + 0.005 * L)) * 0.5 * dropF,
      incubatorSlots: 0, // achat refusé par le jeu (buyUpgrade l'exclut)
      incubationSpeed: (0.2 / (1 + 0.2 * L)) * 0.4 * hatchF,
      pension: pensionUpgradeValue(L),
      shardBonus: (0.02 / (0.1 + 0.02 * L)) * 0.3,
      staminaRegen: 0.02, second_chance: 0.006, recycle: 0.0025,
      shinyHunt: (0.05 / (1 + 0.05 * L)) * 0.1,
      offlineCombatCap: 0.01, ultimateSlotTransfer: 0.005,
    }[k] || 0;
    const rfU = (k === 'critMastery' || k === 'second_chance') && num(renfort()?.defaites) >= 3 ? 3 : 1;
    const fU = FOCUS_UPG[fxFocus()]?.[k] || 1;
    return V * rfU * fU * (Number(S.upgradeWeights?.[k] ?? 1) || 0);
  }
  function moneyPlan() {
    const cands = [];
    for (const [k, u] of Object.entries(game.upgrades || {})) {
      if (!u || u.dustCosts || (u.maxLevel && u.level >= u.maxLevel) || blocked('buy:' + k)) continue;
      if (k === 'incubationSpeed' && !(game.incubators || []).some(Boolean) && num(game.upgrades.incubatorSlots?.level) === 0) continue;
      const cost = Number(call('getUpgradeCost', k));
      const v = upgradeValue(k, num(u.level));
      if (!Number.isFinite(cost) || cost <= 0 || v <= 0) continue;
      cands.push({ key: k, lvl: num(u.level), cost, v, r: v / cost });
    }
    return cands.sort((a, b) => b.r - a.r);
  }
  // Achat maintenant, ou épargne pour le meilleur ? On épargne si le meilleur est bien plus rentable et atteignable en moins de 3 h.
  function pickMoney(cands, budget) {
    const best = cands[0];
    const aff = cands.find((c) => c.cost <= budget);
    if (!best || !aff) { ECO.saving = best ? best.key + ' (' + etaTxt(best.cost - budget) + ')' : ''; return null; }
    if (aff === best) { ECO.saving = ''; return aff; }
    const eta = ECO.incomeH > 0 ? (best.cost - budget) / ECO.incomeH : (aff.r >= best.r * 0.5 ? Infinity : 0);
    if (aff.r >= best.r * 0.6 || eta > 3) { ECO.saving = ''; return aff; }
    ECO.saving = best.key + ' niv. ' + (best.lvl + 1) + ' (' + etaTxt(best.cost - budget) + ')';
    return null;
  }
  function etaTxt(missing) {
    if (!(ECO.incomeH > 0)) return 'revenu non mesuré';
    const m = Math.round((missing / ECO.incomeH) * 60);
    return m < 60 ? m + ' min' : Math.round(m / 6) / 10 + ' h';
  }
  // Balls : la boutique à jetons vend 5 Poké Balls pour 2 jetons (PokéMart : 1 350 à 1 500 ₽ pièce).
  const TOKEN_BALLS = { pokeball: { cost: 2, n: 5, share: 0.6 }, greatball: { cost: 5, n: 5, share: 0.3 }, hyperball: { cost: 12, n: 5, share: 0.1 } };
  const ballTarget = () => Math.min(Math.max(num(S.minBalls), num(S.ballMax) || 60), Math.max(num(S.minBalls), Math.ceil(ECO.ballsH * (Number(S.ballHours) || 1))));
  const ballTokenNeed = () => 0; // la boutique à jetons ne vend pas de Balls (filtre du jeu)

  // =====================================================================================================
  // 7. CERVEAU : où jouer et quoi viser, avec un horizon
  // -----------------------------------------------------------------------------------------------------
  // Chaque option est notée par un rang (ce qu'elle débloque sur le chemin de l'histoire) puis par une valeur.
  // Le cerveau prend un ENGAGEMENT (une zone, une arène, une mission) avec une durée minimale et des conditions
  // de sortie. Il ne le remet en cause que :
  //   - quand l'engagement est terminé (objectif atteint, impasse mesurée, budget épuisé) ;
  //   - quand une option de rang supérieur apparaît (arène prête, rival, quête d'histoire) ;
  //   - après la durée minimale, si une option de même rang vaut au moins 25 % de plus.
  // Chaque décision est écrite dans le journal avec ses raisons et les alternatives écartées.
  // =====================================================================================================
  const BR = () => S.brain || (S.brain = { eng: null, journal: [], arena: {}, home: null });
  const fmtN = (v) => { v = Number(v) || 0; const a = Math.abs(v); return a >= 1e12 ? (v / 1e12).toFixed(2) + ' T' : a >= 1e9 ? (v / 1e9).toFixed(2) + ' G' : a >= 1e6 ? (v / 1e6).toFixed(2) + ' M' : a >= 1e3 ? (v / 1e3).toFixed(1) + ' k' : String(Math.round(v)); };
  const fmtMin = (m) => (!Number.isFinite(m) ? '—' : m < 1 ? '< 1 min' : m < 90 ? Math.round(m) + ' min' : (m / 60).toFixed(1) + ' h');
  const pkName = (n) => { try { return game.getLocalizedPokemonName?.(n) || n; } catch (e) { return n; } };
  // Indices de combat du compte (le jeu combat avec les stats du compte) :
  // attaque = la meilleure des deux attaques ; endurance = PV × moyenne des défenses (survie ∝ PV et ∝ défense).
  const offIdx = () => Math.max(AS('attack'), AS('spattack'));
  const defIdx = () => AS('hp') * (AS('defense') + AS('spdefense')) / 2;
  // Mêmes indices sur les stats de BASE du compte (sans ailes ni boosts temporaires) : la prévision d'arène ne doit pas osciller avec eux.
  const PMS = (k) => Math.max(1, Number(game.playerMainStats?.[k]) || 0);
  const offBase = () => Math.max(PMS('attack'), PMS('spattack'));
  const defBase = () => PMS('hp') * (PMS('defense') + PMS('spdefense')) / 2;
  const regionOrder = () => Object.keys(W.REGIONS || {});
  const masterOf = (r) => call('getMasterBadgeForRegion', r);
  const regionDone = (r) => { const m = masterOf(r); return !!(m && fn('hasBadge') && game.hasBadge(m)); };
  // ---------- Résonance régionale (3.5.0) ----------
  // Règle du jeu : dans une région sans badge Maître (Johto et suivantes), les membres de l'équipe non natifs sont ramenés
  // au plafond = moyenne des 6 meilleurs niveaux simulés des natifs possédés (équipe, pension, stockage).
  // Natif = l'espèce ET la base de sa famille appartiennent à la région (numéro national).
  const REGION_DEX = [['kanto', 151], ['johto', 251], ['hoenn', 386], ['sinnoh', 493], ['unova', 649], ['kalos', 721], ['alola', 809], ['galar', 905], ['paldea', 1025]];
  const regionOfDexNo = (n) => { for (const [r, m] of REGION_DEX) if (n >= 1 && n <= m) return r; return null; };
  const baseDexMemo = new Map();
  const nativeMemo = new Map();
  function nativeOf(name, R) {
    // Fonction du jeu quand la Résonance est active dans R : un Pokémon fictif très haut n'est plafonné que s'il n'est pas natif.
    if (DB.resoProg && resoRegion() === R) {
      const k = R + '|' + name;
      if (!nativeMemo.has(k)) { try { nativeMemo.set(k, !DB.resoProg({ name, prestige: 60, level: 1, isEnemy: false }, game, { inPlayerTeam: true })?.capped); } catch (e) { nativeMemo.set(k, null); } }
      const v = nativeMemo.get(k);
      if (v != null) return v;
    }
    const n = num(DB.dex?.[name]);
    if (!n || regionOfDexNo(n) !== R) return false;
    if (!baseDexMemo.has(name)) { let mn = n; try { for (const f of familyOf(name)) { const k = num(DB.dex?.[f]); if (k > 0 && k < mn) mn = k; } } catch (e) {} baseDexMemo.set(name, mn); }
    return regionOfDexNo(baseDexMemo.get(name)) === R;
  }
  const simLv = (P, L) => { let s = num(L); for (let i = 0; i < num(P); i++) s += 100 + 10 * i; return s; };
  const simToPL = (s) => { let o = Math.max(1, Math.floor(s)), t = 0; for (let g2 = 0; g2 < 200; g2++) { const r = 100 + 10 * t; if (o <= r) return { prestige: t, level: o }; o -= r; t++; } return { prestige: t, level: o }; };
  function resoRegion() {
    const R = curRegion();
    if (!R || R === 'kanto') return null;
    const m = masterOf(R);
    return m && fn('hasBadge') && !game.hasBadge(m) ? R : null;
  }
  const RESO = { t: 0, R: null, v: null };
  // Région à entraîner : celle où l'on est en Résonance, sinon la région « maison » si son badge Maître manque
  // (pendant un détour, les natifs de la maison restent en équipe : pas de va-et-vient d'équipe).
  // Objets gardés pour nourrir Écrémeuh et pour l'arbre à baies (demandes de la ferme : quantités 1 ou 2).
  const FARM_STOCK = { super_potion: 6, full_restore: 3, attaque_plus: 4, defense_plus: 4, pv_plus: 2, proteine: 2, calcium: 2, super_bonbon: 2, vitesse_plus: 2 };
  function farmKeep(k) {
    if (!FARM_STOCK[k] || !(game.badges?.maitre_unova || uf().miltankFarm)) return 0;
    const done = game.completedStoryQuests || [];
    return done.includes('story_kalos_miltank_pasture') ? Math.min(2, FARM_STOCK[k]) : FARM_STOCK[k];
  }
  // Zone d'un légendaire demandé par une quête d'histoire à IV élevé, où l'on se trouve : combat dur, équipe la plus forte.
  function hardHunt() {
    try { const z = curZone(); return captureNeeds().some((x) => String(x.q?.id).startsWith('story_') && x.zone === z && num(x.q.specialParams?.minIvPercent) >= 80); } catch (e) { return false; }
  }
  // Zone sauvage lente : moins de 10 victoires/min mesurées (levé au-dessus de 20). Mémorisé par zone, sans aller-retour.
  function hardZone() {
    try {
      const z = curZone(), r = ZR[z], b = BR();
      if (call('getArenaIdForGymZone', z) != null) return false;
      const H = b.hardZ || (b.hardZ = {}), wm = r && r.ms >= 2 * MIN ? r.wins / r.ms * MIN : null;
      if (wm != null && wm < 10) { if (!H[z]) H[z] = Date.now(); } else if (wm != null && wm > 20) delete H[z];
      return !!H[z];
    } catch (e) { return false; }
  }
  function resoTarget() {
    const R = resoRegion();
    if (R) return R;
    const h = BR().home;
    if (!h || h === 'kanto') return null;
    try {
      const z = curZone(), r = ZR[z], b = BR();
      const wm = r && r.ms >= 2 * MIN ? r.wins / r.ms * MIN : null;
      if (b.noTrain !== z) b.noTrain = null;
      if (wm != null && wm < 15) b.noTrain = z; else if (wm != null && wm > 30) b.noTrain = null;
      if (b.noTrain === z || hardHunt()) return null;
    } catch (e) {}
    const m = masterOf(h);
    return m && fn('hasBadge') && !game.hasBadge(m) ? h : null;
  }
  function resoState(R = resoTarget()) {
    if (!R) return null;
    if (RESO.R === R && Date.now() - RESO.t < 60000 && RESO.v) return RESO.v;
    const all = [...(game.playerTeam || []), ...(game.storage || []), ...(game.pension || [])].filter((c) => c && !c.isEnemy && nativeOf(c.name, R));
    all.sort((a, b) => simLv(b.prestige, b.level) - simLv(a.prestige, a.level));
    const top = all.slice(0, 6);
    let sim = top.length ? Math.floor(top.reduce((a, c) => a + simLv(c.prestige, c.level), 0) / top.length) : 1;
    let src = 'companion';
    if (DB.resoCap) { try { const g2 = DB.resoCap(game, R); if (g2 && num(g2.simulatedLevel) > 0) { sim = num(g2.simulatedLevel); src = 'jeu'; } } catch (e) {} }
    const v = { R, natives: all, top, sim, cap: simToPL(sim), src };
    RESO.t = Date.now(); RESO.R = R; RESO.v = v;
    return v;
  }
  // 3.6.0 — Puissance d'arène d'un Pokémon ramené au plafond (mesuré : stats ≈ (L × (1 + 0,24 P) + 13) × constante).
  const capPw = (P, L) => num(L) * (1 + 0.24 * num(P)) + 13;
  // Résonance active pour l'arène / la Ligue de la région où l'on est (l'arène suivante est toujours dans la région courante).
  function resoArenaState() { const R = resoRegion(); const rs = R ? resoState(R) : null; return rs && rs.top.length >= 6 ? rs : null; }
  function resoPwNow(rs = resoArenaState()) { return rs ? capPw(rs.cap.prestige, rs.cap.level) : 0; }
  // Haut du palier : les 6 ancres sont au niveau max de leur prestige (le plafond ne peut plus monter sans prestige).
  function resoBandTop(rs) { return !!rs && rs.top.length >= 6 && rs.top.every((c) => atMaxLevel(c) || (fn('isUidInActiveExpeditions') && c.uid != null && game.isUidInActiveExpeditions(c.uid)) || (fn('isCreatureRocketLocked') && game.isCreatureRocketLocked(c))); }
  // Stats d'arène réelles (fonction du jeu), plafond compris pour les non-natifs.
  function arenaStats(c) {
    try {
      const pr = DB.resoProg ? DB.resoProg(c, game, { inPlayerTeam: true }) : null;
      if (typeof c.previewPersonalStats === 'function') return c.previewPersonalStats({ game, progress: pr && pr.capped ? pr : undefined });
    } catch (e) {}
    return { hp: num(c.maxHp), attack: num(c.attack), spattack: num(c.spattack), defense: num(c.defense), spdefense: num(c.spdefense), speed: num(c.speed) };
  }
  // Équipe d'arène sous Résonance : dégâts × endurance contre chaque adversaire (pondéré), stats d'arène réelles.
  function resoArenaPick(opp, k, filter) {
    const pool = [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])].filter((c) => c && !c.isEnemy && filter(c));
    const best = new Map();
    for (const c of pool) { const b = best.get(c.name); if (!b || simLv(c.prestige, c.level) > simLv(b.prestige, b.level)) best.set(c.name, c); }
    const raw = (c) => num(c.maxHp) + num(c.attack) + num(c.spattack) + num(c.defense) + num(c.spdefense) + num(c.speed);
    const cand = [...best.values()].sort((a, b) => raw(b) - raw(a)).slice(0, 80);
    const list = (opp.list || []).filter((e) => e && (e.types || []).length);
    const scoreVs = (c, S, e) => {
      let off = 0;
      for (const mv of movesFor(c)) {
        const sp = mv.category === 'special';
        const d = Number(mv.power) * (ownTypes(c).includes(String(mv.type).toLowerCase()) ? 1.5 : 1) * effMult(String(mv.type).toLowerCase(), e.types) * (sp ? S.spattack : S.attack) * moveQual(mv);
        if (d > off) off = d;
      }
      let inc = 0;
      for (const t of e.types) inc = Math.max(inc, effMult(t, ownTypes(c)));
      const surv = num(S.hp) * (num(S.defense) + num(S.spdefense)) / 2 / Math.max(0.25, inc);
      return off * surv * Math.sqrt(Math.max(1, num(S.speed)));
    };
    const rows = cand.map((c) => { const S = arenaStats(c); const v = list.map((e) => scoreVs(c, S, e)); return { c, v, tot: v.reduce((a, x, j) => a + x * (list[j].w ?? 1), 0) }; })
      .filter((r) => r.tot > 0).sort((a, b) => b.tot - a.tot);
    const out = rows.slice(0, k);
    if (out.length && list.length) { let li = 0; out.forEach((r, i) => { if (r.v[0] > out[li].v[0]) li = i; }); if (li > 0) out.unshift(out.splice(li, 1)[0]); }
    return { out: out.map((r) => r.c), perOpp: [], focus: [], changed: [], score: 0 };
  }
  // Région « maison » = celle où l'histoire avance : la première région ouverte dont le badge de Maître manque.
  function homeRegion() {
    const ord = regionOrder(), cur = curRegion();
    const open = ord.filter((r) => regionOpen(r));
    // 3.4.8 : une quête d'histoire de la chaîne principale qui demande une zone (ex. Route Victoire en 344) garde sa région comme
    // maison, même après le badge Maître (la suite de l'histoire d'Unys n'arrive qu'après la fin de celle de Sinnoh).
    let sh = null;
    try {
      for (const q of storyQuests()) {
        const id = String(q.id), z = num(q.specialParams?.requiredZone);
        if (!z || /census/.test(id) || num(q.specialParams?.minIvPercent) >= 80 || /captur/i.test(q.trackingKey || '')) continue;
        const r = regionOfZone(z);
        if (r && open.includes(r) && (!sh || ord.indexOf(r) < ord.indexOf(sh))) sh = r;
      }
    } catch (e) {}
    const h = sh || open.find((r) => !regionDone(r)) || open[open.length - 1] || cur;
    BR().home = h;
    return h;
  }
  function arenaName(a) {
    if (!a) return '';
    if (a.e4) { try { const d = game.getEliteFourDefinition?.(a.id); return d?.name || 'la Ligue'; } catch (e) { return 'la Ligue'; } }
    const d = DB.arenas?.[a.id];
    return d ? (d.championName || 'arène ' + a.id) + ' (badge ' + (d.badge || '?') + ')' : 'arène ' + a.id;
  }
  // Ce qui empêche le défi, dans l'ordre où le jeu le vérifie ('' = rien côté jeu).
  function arenaPrereq(a) {
    if (!a.e4 && a.zone && unlocked(a.zone) && !call('isArenaUnlocked', a.id)) {
      const rb = DB.arenas?.[a.id]?.requiredBadge, td = num(arenaTrainers(a.zone));
      if (td < 10 && (!rb || call('hasBadge', rb))) return 'dresseurs de l\'arène battus ' + td + '/10';
    }
    if (a.e4 ? !call('isEliteFourUnlocked', a.id) : !call('isArenaUnlocked', a.id)) return 'verrouillée (badge précédent ou zone à maîtriser)';
    const key = call('getArenaStoryQuestKey', a.id);
    if (key && fn('hasReachedStoryQuest') && !game.hasReachedStoryQuest(key)) return 'quête d\'histoire « ' + key + ' » pas encore atteinte';
    if (!a.e4 && a.zone) { const td = arenaTrainers(a.zone); if (td != null && td < 10) return 'dresseurs de l\'arène battus ' + td + '/10'; }
    return '';
  }

  // ---------- Arène : mesure en direct, impasses, prévision ----------
  // Dégâts infligés mesurés à la source (le jeu appelle recordDamageDealt pour chaque coup du joueur).
  const AM = { on: false };
  function hookDamage() {
    if (!fn('recordDamageDealt') || game.__cpDmgHook) return;
    const orig = game.recordDamageDealt;
    game.recordDamageDealt = function (att, mv, kind, amt) {
      try { if (AM.on && att && !att.isEnemy) { const a = Math.max(0, Number(amt) || 0); AM.dmg += a; if (AM.opp) AM.opp.dmg += a; } } catch (e) {}
      return orig.apply(this, arguments);
    };
    game.__cpDmgHook = true;
  }
  // Appelée chaque seconde. Retourne un message quand il se passe quelque chose.
  function arenaWatch() {
    const as = game.arenaState, now = Date.now();
    if (!as?.active) return AM.on ? arenaEnded() : arenaLateWin();
    const team = (as.championTeam || []).filter(Boolean), idx = num(as.currentChampionIndex);
    if (!AM.on) {
      const eng = BR().eng;
      Object.assign(AM, { on: true, id: as.arenaId, at: now, dmg: 0, total: team.reduce((a, c) => a + fl(c.maxHp), 0), n: team.length, maxIdx: idx, frac: 0, O: offIdx(), D: defIdx(), opp: null, stale: null, aborted: false,
        Ob: offBase(), Db: defBase(), bh: (() => { try { return battleHp(7); } catch (er) { return 0; } })(),
        ours: !!(eng && eng.kind === 'arene' && eng.launched), team: (game.playerTeam || []).filter(Boolean).map((c) => c.name), uids: (game.playerTeam || []).filter(Boolean).map((c) => c.uid), duel: [] });
    }
    const e = team.includes(game.currentEnemy) ? game.currentEnemy : team[idx]; // le jeu combat avec l'objet de championTeam
    if (!e) return '';
    if (!AM.opp || AM.opp.obj !== e) {
      if (AM.opp) AM.duel.push({ adv: AM.opp.name, s: Math.round((now - AM.opp.start) / 1000), degats: Math.round(AM.opp.dmg), pvRestants: 0 });
      AM.opp = { obj: e, name: e.name, maxHp: fl(e.maxHp), talent: e.passiveTalent || null, start: now, dmg: 0, hp: [] };
    }
    AM.maxIdx = Math.max(AM.maxIdx, idx);
    AM.opp.hp.push([now, fl(e.currentHp)]);
    if (AM.opp.hp.length > 300) AM.opp.hp.shift();
    let removed = 0;
    team.forEach((c, i) => { if (i < idx) removed += fl(c.maxHp); else if (i === idx) removed += Math.max(0, fl(c.maxHp) - fl(c.currentHp)); });
    AM.frac = AM.total ? removed / AM.total : 0;
    // Impasse : en 90 s, l'adversaire n'a pas perdu 1 % de ses PV et il lui en reste plus de 15 %.
    // (Typiquement Régénération : +3 % des PV max par seconde ; si nos dégâts sont en dessous, le combat ne finit jamais.)
    const win = AM.opp.hp.filter(([t]) => now - t <= 90000);
    const age = (now - AM.opp.start) / 1000;
    if (!AM.aborted && age > 100 && win.length > 30) {
      const drop = win[0][1] - win[win.length - 1][1], left = fl(e.currentHp) / Math.max(1, AM.opp.maxHp);
      if (drop <= AM.opp.maxHp * 0.01 && left > 0.15) {
        const gross = AM.opp.dmg / Math.max(1, age);                    // nos dégâts bruts par seconde
        const netRate = (fl(AM.opp.hp[0][1]) - fl(e.currentHp)) / Math.max(1, age);
        const heal = AM.opp.talent === 'regeneration' ? 0.03 * AM.opp.maxHp : Math.max(0, gross - netRate);
        // Soins réels (Régénération, attaques de soin) : il faut les dépasser de 25 %. Sinon, combat juste trop lent :
        // il faut finir l'adversaire en 10 min.
        const need = gross <= 0 ? Infinity : heal > 0.05 * gross ? Math.max(1.05, 1.25 * heal / gross)
          : Math.max(1.05, (fl(e.currentHp) / Math.max(1e-9, netRate)) / 600);
        AM.stale = { name: e.name, gross, heal, need, talent: AM.opp.talent };
        AM.aborted = true;
        try { game.loseArena('Abandon'); } catch (er) {}
        return 'Arène ' + AM.id + ' : impasse contre ' + pkName(e.name) + (AM.opp.talent === 'regeneration' ? ' (Régénération 3 %/s)' : '') +
          ' — nos dégâts ' + fmtN(gross) + '/s, ses soins ' + fmtN(heal) + '/s. Abandon : il faudra ' + (Number.isFinite(need) ? '×' + need.toFixed(2) + ' de dégâts' : 'des attaques qui le touchent');
      }
    }
    return '';
  }
  // Badge reçu juste après la fin du combat (fenêtre de victoire) : on corrige la mémoire de l'arène.
  function arenaLateWin() {
    const w = AM.winCheck;
    if (!w) return '';
    if (Date.now() > w.until) { AM.winCheck = null; return ''; }
    if (!(fn('hasBadge') && game.hasBadge(w.badge))) return '';
    AM.winCheck = null;
    const L = BR().arena[w.id];
    if (L && L.last && !L.last.won) {
      L.last.won = true; L.last.frac = 1; L.calib = 1; L.streak = 0;
      const h = (L.hist || [])[(L.hist || []).length - 1];
      if (h) { h.won = true; h.killer = null; h.frac = 1; }
      save();
    }
    OPT.t = 0;
    return 'Arène ' + w.id + ' : badge reçu après la fin du combat, victoire enregistrée';
  }
  function arenaEnded() {
    const id = AM.id, b = BR();
    AM.on = false;
    const d = DB.arenas?.[id];
    let e4d = null;
    if (/elite_four/.test(String(id))) try { e4d = game.getEliteFourDefinition?.(id); } catch (e) {}
    const badge = e4d?.rewardBadge || d?.badge;
    const won = !!(badge && fn('hasBadge') && game.hasBadge(badge));
    AM.winCheck = !won && badge ? { id, badge, until: Date.now() + 2 * MIN } : null;
    const L = b.arena[id] || (b.arena[id] = { tries: 0 });
    L.tries++;
    if (AM.opp) { const h = AM.opp.hp[AM.opp.hp.length - 1]; AM.duel.push({ adv: AM.opp.name, s: Math.round((Date.now() - AM.opp.start) / 1000), degats: Math.round(AM.opp.dmg), pvRestants: h ? Math.round(100 * h[1] / Math.max(1, AM.opp.maxHp)) + ' %' : '?' }); }
    L.last = { at: Date.now(), won, frac: won ? 1 : AM.frac, reached: AM.maxIdx + 1, n: AM.n, O: AM.O, D: AM.D, stale: AM.stale, opp: AM.opp && AM.opp.name, min: (Date.now() - AM.at) / MIN,
      ours: AM.ours, equipe: AM.team, duel: AM.duel, hpT: AM.total, Ob: AM.Ob, Db: AM.Db, bh: AM.bh };
    // Recalage amorti : moyenne géométrique avec le précédent, plancher ×0,2 (une défaite malchanceuse ne bloque plus l'arène).
    const sameLead = !L.best || !(L.best.uids || []).length || String((AM.uids || [])[0]) === String(L.best.uids[0]);
    if (!won && fl(L.lastPred) > 0 && sameLead) { const rr = Math.min(1, Math.max(0.05, fl(AM.frac) / fl(L.lastPred))); L.calib = Math.max(0.2, Math.min(1, Math.sqrt((fl(L.calib) || 1) * rr))); }
    if (won) L.calib = 1;
    L.lastPred = 0;
    L.hist = (L.hist || []).concat([{ ours: !!AM.ours, at: Date.now(), won, uids: AM.uids || [], killer: won ? null : (AM.stale?.name || (AM.opp && AM.opp.name) || null), reached: AM.maxIdx + 1, frac: L.last.frac, stale: !!AM.stale, rpw: (fl(L.rpw) && Date.now() - fl(L.freeRetryAt) < 30 * MIN ? fl(L.rpw) : resoPwNow()) || 0 }]).slice(-8);
    L.last.rpw = L.hist[L.hist.length - 1].rpw;
    L.streak = won ? 0 : num(L.streak) + 1;
    if (!won && AM.ours && !AM.stale && fl(L.last.frac) > fl(bestRef(L)?.frac)) L.best = Object.assign({}, L.last, { uids: (AM.uids || []).slice() });
    FC.clear();
    OPT.t = 0;
    const eng = b.eng;
    if (eng && eng.kind === 'arene') eng.done = won ? 'gagnée' : AM.stale ? 'impasse' : 'perdue';
    save();
    if (won) return 'Arène ' + id + ' gagnée en ' + fmtMin(L.last.min) + ' !';
    const f = arenaForecast(id);
    return 'Arène ' + id + ' perdue (' + Math.round(L.last.frac * 100) + ' % des PV adverses retirés, ' + L.last.reached + '/' + L.last.n + ' adversaires). ' + f.note;
  }
  // Prévision : la part des PV adverses retirée croît comme (nos dégâts) × (notre endurance).
  // Après une impasse, seule compte la croissance des dégâts face aux soins de l'adversaire.
  // PV de l'équipe qui combattra : les plus robustes par espèce (même règle que la tâche Équipe pour une arène).
  function battleHp(n = 7) {
    const best = new Map();
    for (const c of mineAll()) { if (!c || c.isEgg) continue; const b = best.get(c.name); if (!b || num(c.maxHp) > num(b.maxHp)) best.set(c.name, c); }
    return [...best.values()].map((c) => num(c.maxHp)).sort((a, b) => b - a).slice(0, n).reduce((a, b) => a + b, 0) * 0.85;
  }
  const FC = new Map();
  function arenaLosses(id) { const L = BR().arena[id]; return (L?.hist || []).filter((h) => !h.won && h.uids && h.uids.length); }
  function focusOpp(opp, id) {
    const L = BR().arena[id], loss = arenaLosses(id).slice(-3);
    if (!opp || !loss.length) return opp;
    const killers = new Set(loss.map((h) => h.killer).filter(Boolean)), reached = num(L?.last?.reached) || 1;
    const list = opp.list.map((e, i) => Object.assign({}, e, { w: e.w * (killers.has(e.n) ? 4 : i >= reached ? 1.3 : 1) }));
    const tot = list.reduce((a, e) => a + e.w, 0) || 1;
    list.forEach((e) => { e.w /= tot; });
    return Object.assign({}, opp, { list, killers: [...killers] });
  }
  function arenaPick(opp, k, filter = () => true) {
    const best = new Map();
    for (const c of mineAll()) { if (!c || !filter(c)) continue; const b = best.get(c.name); if (!b || num(c.maxHp) > num(b.maxHp)) best.set(c.name, c); }
    const hpRef = Math.max(1, ...[...best.values()].map((c) => num(c.maxHp)));
    const surv = (c) => Math.sqrt(Math.min(1, num(c.maxHp) / hpRef));
    const cands = [...best.values()].filter((c) => num(c.maxHp) >= 0.2 * hpRef);
    const fo = focusOpp(opp, opp.id);
    const r = coverPick(cands, fo, k, (c) => c, surv);
    // Équipe déjà perdante ? on remplace le membre le moins utile contre le bloqueur.
    const sc = enemyScale(), killE = fo.list.filter((e) => (fo.killers || []).includes(e.n));
    const vsK = (c) => killE.reduce((a, e) => a + matchup(c, e, sc, movesFor(c)) * surv(c), 0);
    const same = (uids) => uids.length === r.out.length && r.out.every((c) => uids.includes(c.uid));
    let guard = 0;
    while (killE.length && arenaLosses(opp.id).some((h) => same(h.uids)) && guard++ < 3) {
      const weak = r.out.slice().sort((a, b) => vsK(a) - vsK(b))[0];
      const repl = cands.filter((c) => !r.out.includes(c)).sort((a, b) => vsK(b) - vsK(a))[0];
      if (!weak || !repl) break;
      r.out[r.out.indexOf(weak)] = repl; r.changed = (r.changed || []).concat([pkName(weak.name) + ' → ' + pkName(repl.name)]);
    }
    r.score = teamCover(r.out, fo, surv);
    r.vsKiller = killE.length ? Math.max(0, ...r.out.map(vsK)) : null;
    r.focus = fo.killers || [];
    return r;
  }
  function teamCover(team, fo, surv) {
    const sc = enemyScale();
    return fo.list.reduce((a, e) => a + e.w * Math.max(0, ...team.map((c) => matchup(c, e, sc, movesFor(c)) * surv(c))), 0);
  }
  // Après une défaite : une équipe nettement mieux adaptée (+15 % de couverture pondérée sur le bloqueur, et différente de
  // toutes les équipes perdantes) autorise un nouvel essai tout de suite ; sinon il faut se renforcer.
  // Meilleur essai de l'arène (le plus de PV adverses retirés, avec notre équipe). Reconstitué depuis l'historique si besoin
  // (les stats au début de ce combat sont alors celles du dernier essai : prévision un peu prudente).
  function bestRef(L) {
    if (!L || !L.last || L.last.won) return null;
    if (!L.best) {
      const h = (L.hist || []).filter((x) => x && x.ours && !x.won && !x.stale && (x.uids || []).length).sort((a, b) => fl(b.frac) - fl(a.frac))[0];
      if (!h || !L.last.ours) return null;
      let bh = 0;
      try { bh = battleHp(7); } catch (er) {}
      L.best = Object.assign({}, L.last, { at: h.at, frac: h.frac, reached: h.reached, uids: h.uids.slice(), stale: null, Ob: L.last.Ob || L.last.O, Db: L.last.Db || L.last.D, bh: L.last.bh || bh, reconstitue: true });
    }
    return L.best;
  }
  // Équipe du meilleur essai (au moins 30 % des PV adverses), si au moins 5 de ses Pokémon sont disponibles.
  function bestTeam(id, filter = () => true) {
    const L = BR().arena?.[id], bb = bestRef(L);
    if (!bb || fl(bb.frac) < 0.3) return null;
    // Les deux derniers essais avec cette équipe (même tête) ont fait moins de la moitié de son score : on alterne avec l'équipe du modèle.
    const h2 = (L.hist || []).slice(-2);
    if (h2.length === 2 && h2.every((h) => !h.won && (h.uids || [])[0] === (bb.uids || [])[0] && fl(h.frac) < 0.5 * fl(bb.frac))) return null;
    const byUid = new Map(mineAll().map((c) => [c.uid, c]));
    const out = (bb.uids || []).map((u) => byUid.get(u)).filter((c) => c && filter(c));
    return out.length >= Math.min(5, (bb.uids || []).length) ? out : null;
  }
  function retryWithNewTeam(id) {
    if (FC.has(id) && Date.now() - FC.get(id).t < 60000) return FC.get(id).v;
    // Une équipe a déjà fait ses preuves en combat réel : pas de « nouvelle équipe » tirée du modèle de couverture.
    if (bestTeam(id)) { FC.set(id, { t: Date.now(), v: null }); return null; }
    let v = null;
    try {
      const opp = badgeOpp(false, true);
      const loss = arenaLosses(id);
      if (opp && opp.id === id && loss.length) {
        const size = Math.max(1, (game.playerTeam || []).filter(Boolean).length);
        const r = arenaPick(opp, size);
        const fo = focusOpp(opp, id);
        const all = mineAll(), byUid = new Map(all.map((c) => [c.uid, c]));
        const hpRef = Math.max(1, ...all.map((c) => num(c.maxHp)));
        const surv = (c) => Math.sqrt(Math.min(1, num(c.maxHp) / hpRef));
        const old = Math.max(1e-9, ...loss.slice(-5).map((h) => teamCover(h.uids.map((u) => byUid.get(u)).filter(Boolean), fo, surv)));
        const gain = r.score / old;
        v = { ok: gain >= 1.15 && num(BR().arena[id]?.streak) < 3, gain, team: r.out.map((c) => pkName(c.name) + ' niv. ' + c.level), focus: r.focus, changed: r.changed || [] };
      }
    } catch (e) { v = null; }
    FC.set(id, { t: Date.now(), v });
    return v;
  }
  const RF = { t: 0, v: null };
  function renfort() {
    if (Date.now() - RF.t < 60000) return RF.v;
    RF.t = Date.now(); RF.v = null;
    try {
      const a = nextArena(regionBadgeCount(curRegion()));
      const L = a && BR().arena[a.id];
      if (!a || !L || num(L.streak) < 2 || L.last?.won) return null;
      const nt = retryWithNewTeam(a.id);
      if (nt && nt.ok) return null;
      const opp = badgeOpp(false, true);
      if (!opp) return null;
      const fo = focusOpp(opp, a.id), sc = enemyScale();
      const killE = fo.list.filter((e) => (fo.killers || []).includes(e.n));
      const best = new Map();
      for (const c of mineAll()) { const b = best.get(c.name); if (!b || num(c.maxHp) > num(b.maxHp)) best.set(c.name, c); }
      const hpRef = Math.max(1, ...[...best.values()].map((c) => num(c.maxHp)));
      // Contres : les meilleurs contre le bloqueur à PV égaux (types, attaques) ; ceux qui manquent de PV montent de niveau en équipe.
      const fit = (c) => (killE.length ? killE : fo.list).reduce((s, e) => s + matchup(Object.assign(Object.create(Object.getPrototypeOf(c)), c, { maxHp: hpRef }), e, sc, movesFor(c)), 0);
      const counters = [...best.values()].sort((x, y) => fit(y) - fit(x)).slice(0, 4);
      const weakTypes = [...new Set(killE.flatMap((e) => Object.keys(W.TYPE_EFFECTIVENESS || {}).filter((t) => effMult(t, e.types) >= 2)))];
      RF.v = { id: a.id, nom: arenaName(a), defaites: num(L.streak), bloqueur: (fo.killers || []).map(pkName), opp: fo,
        contres: counters.map((c) => ({ c, nom: pkName(c.name), niv: c.level, pv: num(c.maxHp), aMonter: num(c.maxHp) < 0.8 * hpRef })), typesUtiles: weakTypes };
    } catch (e) { RF.v = null; }
    return RF.v;
  }
  function arenaForecast(id) {
    const L = BR().arena[id];
    // 3.6.0 — Résonance : la puissance d'arène suit le plafond (pas les stats du compte).
    const rsF = resoArenaState();
    if (rsF && rsF.top.length >= 6 && !(L && L.last && L.last.won)) {
      const pw = resoPwNow(rsF), top = resoBandTop(rsF), since = L && L.last ? Date.now() - fl(L.last.at) : Infinity;
      const H = ((L && L.hist) || []).filter((h) => h && fl(h.rpw) > 0 && !h.won);
      const lastR = H[H.length - 1], bestR = H.filter((h) => fl(h.frac) > 0).sort((a, b) => fl(b.frac) - fl(a.frac))[0];
      const pred = bestR ? fl(bestR.frac) * Math.pow(pw / fl(bestR.rpw), 2.5) : null;
      let ok = false, why;
      const capTxt = 'plafond P' + rsF.cap.prestige + ' L' + rsF.cap.level;
      if (since < 10 * MIN) why = 'dernier essai il y a moins de 10 min';
      else if (pred != null && pred >= 1.1) { ok = true; why = 'prévision ' + Math.round(pred * 100) + ' % des PV adverses (' + capTxt + ')'; }
      else if (!lastR) {
        // Pas d'essai de référence mesuré (aucun essai, ou essai d'une version précédente) : la défaite ne coûte rien,
        // un essai toutes les 2 h au plus donne la référence qui manque.
        const ref = since >= 2 * 60 * MIN;
        ok = top || ref;
        why = top ? 'haut du palier atteint (' + capTxt + ', 6 ancres au niveau max) : essai' : ref ? 'pas d\'essai de référence mesuré depuis ' + (Number.isFinite(since) ? fmtMin(since / MIN) : 'toujours') + ' (' + capTxt + ') : essai pour mesurer' : 'on attend le haut du palier ou 2 h depuis le dernier essai (' + capTxt + ')';
      }
      else if (pw >= fl(lastR.rpw) * 1.2) { ok = true; why = 'puissance au plafond ×' + (pw / fl(lastR.rpw)).toFixed(2) + ' depuis le dernier essai (' + capTxt + ')'; }
      else if (top && pw > fl(lastR.rpw) * 1.02) { ok = true; why = 'haut du palier atteint (' + capTxt + ')'; }
      else why = 'puissance au plafond ×' + (pw / fl(lastR.rpw)).toFixed(2) + ' depuis le dernier essai (' + capTxt + ')' + (pred != null ? ', prévision ' + Math.round(pred * 100) + ' %' : '') + ' : on attend +20 % ou le haut du palier';
      return { ready: ok, ratio: pred != null ? pred / 1.1 : null, note: '[Résonance] ' + why };
    }
    if (!L || !L.last || L.last.won) return { ready: true, ratio: null, note: 'premier essai' };
    // 3.4.2 : un recalage obtenu avec une autre tête d'équipe que celle du meilleur essai ne compte pas (effacé une fois).
    if (!L.m342) { L.m342 = 1; const hl = (L.hist || [])[(L.hist || []).length - 1], b0 = bestRef(L); if (b0 && hl && (hl.uids || [])[0] !== (b0.uids || [])[0]) delete L.calib; }
    const bb = bestRef(L), x = bb && fl(bb.frac) >= 0.3 && fl(bb.frac) > fl(L.last.frac) ? bb : L.last, gO = x.Ob ? offBase() / Math.max(1, x.Ob) : offIdx() / Math.max(1, x.O), gD = x.Db ? defBase() / Math.max(1, x.Db) : defIdx() / Math.max(1, x.D);
    if (!x.won && x.ours) {
      const nt = retryWithNewTeam(id);
      if (nt && nt.ok) return { ready: true, ratio: nt.gain, note: 'Après la défaite contre ' + (nt.focus.map(pkName).join(', ') || 'l\'adversaire') + ' : nouvelle équipe mieux adaptée (couverture ×' + nt.gain.toFixed(2) + ') — ' + nt.team.join(', ') };
    }
    if (x.ours && !x.hpT && !x.won) return { ready: true, ratio: null, note: 'Dernier essai avec une équipe mal composée (Pokémon de bas niveau, corrigé en 2.3.1) : nouvel essai avec les spécimens les plus robustes.' };
    if (!x.ours && Date.now() - fl(L.freeRetryAt) > 6 * 3600e3) return { ready: true, ratio: null, note: 'Le dernier essai a été lancé hors du companion (équipe non préparée) : il ne sert pas de référence, nouvel essai avec l\'équipe alignée sur le champion.' };
    let pred, need, note;
    if (x.stale) {
      pred = gO; need = x.stale.need;
      note = 'Impasse contre ' + pkName(x.stale.name) + ' : dégâts ×' + (Number.isFinite(need) ? need.toFixed(2) : '∞') + ' requis, ×' + gO.toFixed(2) + ' acquis depuis.';
    } else {
      // PV de notre équipe comparés à ceux de notre équipe au dernier essai (avant 3.4.0 : aux PV de l'équipe adverse).
      const gH = x.bh ? Math.min(3, Math.max(0.5, battleHp(7) / Math.max(1, x.bh))) : x.hpT ? battleHp(7) / Math.max(1, x.hpT) : 1;
      pred = x.frac * gO * gD * Math.min(20, gH); need = 1.15; L.prRaw = pred;
      if (fl(L.calib) > 0 && fl(L.calib) < 1) pred *= fl(L.calib);
      try {
        const now = Date.now(), fc = L.fc || (L.fc = []), r = pred / need;
        if (!fc.length || now - fc[fc.length - 1][0] > 10 * MIN) { fc.push([now, r]); if (fc.length > 60) fc.splice(0, fc.length - 60); }
        const win = fc.filter((p) => now - p[0] < 24 * 60 * MIN && p[0] >= x.at && p[1] > 0);
        if (win.length >= 4 && r < 1 && (win[win.length - 1][0] - win[0][0]) > 3600e3) {
          // pente de ln(prévision) en fonction du temps (moindres carrés), puis temps pour atteindre 1
          const xs = win.map((p) => (p[0] - win[0][0]) / 3600e3), ys = win.map((p) => Math.log(p[1]));
          const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
          let sxy = 0, sxx = 0;
          xs.forEach((xv, i) => { sxy += (xv - mx) * (ys[i] - my); sxx += (xv - mx) ** 2; });
          const g = sxx > 0 ? sxy / sxx : 0, yNow = my + g * (xs[xs.length - 1] - mx);
          L.eta = g > 0.005 ? Math.max(0, -yNow / g) : null;
          L.etaPente = g;
        } else L.eta = r >= 1 ? 0 : L.eta ?? null;
      } catch (er) {}
      note = (L.eta != null && L.eta > 0 ? '[prête dans ≈ ' + fmtMin(L.eta * 60) + ' au rythme actuel] ' : '') + (fl(L.calib) > 0 && fl(L.calib) < 1 ? '[recalée ×' + fl(L.calib).toFixed(2) + ' sur les défaites réelles] ' : '') + 'Prévision : ' + Math.round(pred * 100) + ' % des PV adverses (visé 115 %) — dégâts ×' + gO.toFixed(2) + ', endurance ×' + gD.toFixed(2) + ' depuis le dernier essai.';
    }
    // Filet de sécurité : 8 h après, on retente si la prévision n'est pas loin (le modèle peut se tromper).
    const late = Date.now() - x.at > 8 * 60 * MIN && pred >= need * 0.85;
    let ok = pred >= need;
    try {
      const fc = (L.fc || []).filter((p) => Date.now() - p[0] < 3 * 60 * MIN);
      if (ok && fc.length >= 3) {
        const med = fc.slice(-3).map((p) => p[1]).sort((a, b) => a - b)[1];
        if (med < 0.9) { ok = false; note = '[prévision instable : médiane récente ' + Math.round(med * 100) + ' %, on attend qu\'elle se confirme] ' + note; }
      }
      if (ok) L.readyUntil = Date.now() + 15 * MIN;
      else if (Date.now() < fl(L.readyUntil) && pred >= need * 0.8) ok = true;
    } catch (er) {}
    // Essai rapproché : la meilleure équipe a déjà retiré plus de 60 % des PV adverses et la prévision atteint 75 % de l'objectif.
    // Un essai dure moins d'une minute et les résultats varient beaucoup : on retente toutes les 30 min.
    try {
      // Une défaite ne coûte rien (Alban, 21/12) et l'issue varie du tout au tout d'un essai à l'autre : on retente toutes les 10 min.
      if (!ok && !late && !x.stale && bb && fl(bb.frac) >= 0.5 && Date.now() - fl(L.last.at) > 10 * MIN) {
        ok = true; note = '[essai rapproché : le meilleur essai a retiré ' + Math.round(fl(bb.frac) * 100) + ' % des PV adverses, une défaite ne coûte rien : un essai toutes les 10 min] ' + note;
      }
    } catch (er) {}
    // Défi déjà décidé, pas encore lancé : on le tient 3 min (préparation de l'équipe), même si la prévision repasse juste sous le seuil.
    try {
      const eg = BR().eng;
      if (!ok && !late && eg && eg.kind === 'arene' && eg.aId === id && !eg.launched && Date.now() - fl(eg.at) < 3 * MIN && pred >= need * 0.6) {
        ok = true; note = '[défi décidé : maintenu pendant la préparation] ' + note;
      }
    } catch (er) {}
    return { ready: ok || late, ratio: Number.isFinite(need) ? pred / need : 0, note, gO, gD };
  }

  // ---------- Débit des zones (mesuré) ----------
  const ZR = (() => { const b = BR(); return b.zr || (b.zr = {}); })();
  let zrSaved = 0;
  let zrLast = null;
  function zoneRateTick() {
    const z = curZone(), now = Date.now(), m = num(game.stats?.totalPokedollarsEarned), w = num(game.stats?.combatsWon);
    if (busy() || game.gymTrainerState?.active) { zrLast = null; return; }
    if (zrLast && zrLast.z === z && now - zrLast.t < 120000) {
      const r = ZR[z] || (ZR[z] = { money: 0, wins: 0, ms: 0, at: now });
      // mémoire ~30 min, y compris le temps passé ailleurs (une mesure de la veille ne vaut plus rien)
      const k = Math.pow(0.5, (now - Math.min(zrLast.t, r.at || zrLast.t)) / (30 * MIN));
      r.money = r.money * k + (m - zrLast.m); r.wins = r.wins * k + (w - zrLast.w); r.ms = r.ms * k + (now - zrLast.t); r.at = now;
    }
    zrLast = { z, t: now, m, w };
    if (now - zrSaved > 5 * MIN) { zrSaved = now; save(); }
  }
  const zoneRate = (z) => { const r = ZR[z]; return r && r.ms > 5 * MIN && Date.now() - (r.at || 0) < 6 * 60 * MIN ? { moneyH: r.money / r.ms * 3600000, winsH: r.wins / r.ms * 3600000 } : null; };

  // ---------- Options ----------
  // Rangs : 11 zone épinglée · 10 arène prête · 9 quête d'histoire / dresseurs d'arène · 8 rival · 7 mission d'histoire
  //         · 6.5 retour de détour · 6 région suivante, événement, dégâts typés · 5 maîtrise de la zone frontière
  //         · 3-4.9 quêtes secondaires (selon valeur/temps) · 2 série de victoires · 1 farm
  // ---------- Laboratoire génétique ----------
  // Règles du jeu (build 388) : cuve chromatique (variante chromatique, stats ×1,25) et cuve ombre (PV ×1,25, ATQ ×1,4,
  // DEF ×1,1, VIT ×1,25) ; coût en Poussière d'essence 100 / 500 / 2 500 / 10 000 selon la rareté ; progression à 100 %
  // (75 % au niveau 5 pour une famille déjà mutée) : éclats de la famille (catalyse, 1 %/éclat, 50 max), capture d'un
  // membre de la famille +1, éclosion +1, Tour +2 (+2 à la 1re action de chaque type dès le niveau 2) ; niveaux aux
  // expériences 1 / 4 / 13 / 40 / 121 : préchauffage 1 emplacement, protocole, ADN (3 relances d'IV gratuites), 3 emplacements,
  // mémoire. Une espèce obscure nouvelle au Pokédex multiplie les gains passifs par 1,0015 (définitif).
  const LAB = { fn: null, t: 0, err: '', last: [], reserve: 0, fams: new Set(), cands: {} };
  const LAB_COST = { common: 100, rare: 500, epic: 2500, legendary: 10000 };
  const LAB_LV = [1, 4, 13, 40, 121];
  const LAB_NOM = { shadow: 'ombre', chromatic: 'chromatique' };
  const labLevel = (n) => { const i = LAB_LV.findIndex((x) => (n || 0) < x); return i === -1 ? LAB_LV.length : i; };
  const labFam = (name) => { try { return W.POKETIME?.getShardKey?.(name) || name; } catch (e) { return name; } };
  const labFind = (uid) => [...(game.storage || []), ...(game.playerTeam || []), ...(game.pension || [])].find((c) => c && String(c.uid) === String(uid)) || null;
  // Pokémon modèle d'une cuve ou d'un préchauffage (le faire évoluer le ferait disparaître et bloquerait la cuve).
  const labBusyUid = (uid) => {
    const st = game.specialIncubatorState;
    if (!st || uid == null) return false;
    const u = String(uid);
    return [st.shadow?.creatureUid, st.chromatic?.creatureUid, ...(st.preheats || []).map((p) => p && p.creatureUid)].some((x) => x != null && String(x) === u);
  };
  // Expérience qui compte pour l'aventure : nouvelle espèce obscure, demandée par une quête, ou premier chromatique d'une espèce de l'équipe/pension.
  function labValuable(vat, name) {
    if (!name) return false;
    let shadow = false, shiny = false;
    for (const e of Object.values(game.pokedex || {})) if (e && e.name === name) { if (e.hasShadow || num(e.shadowCount) > 0) shadow = true; if (e.hasShiny || num(e.shinyCount) > 0) shiny = true; }
    if (vat === 'shadow' && !shadow) return true;
    try { if (labQuestValue(name, vat) > 0) return true; } catch (e) {}
    if (vat === 'chromatic' && !shiny) return [...(game.playerTeam || []), ...(game.pension || [])].some((c) => c && c.name === name);
    return false;
  }
  // Prix du vœu en attente à la boutique de poussière (Patch, Prisme, Pilule) : les expériences sans valeur le laissent de côté.
  const dustWishCost = () => num(TASKS.dustShop?.st?.wishCost);
  const labLog = (t) => { LAB.last = [{ t: Date.now(), txt: t }, ...LAB.last].slice(0, 30); };
  // Fonctions du module du laboratoire (catalyse, ADN, préchauffage) : reconnues à leur code, quel que soit le build.
  async function labFns() {
    if (LAB.fn || Date.now() - LAB.t < 10 * MIN) return LAB.fn;
    LAB.t = Date.now();
    try {
      const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n) && n.startsWith(location.origin));
      const order = [...urls.filter((u) => /teamSynergyEvaluation/.test(u)), ...urls.filter((u) => !/teamSynergyEvaluation/.test(u))];
      const F = {};
      for (const u of order) {
        let m;
        try { m = await import(u); } catch (e) { continue; }
        for (const v of Object.values(m)) {
          if (typeof v !== 'function') continue;
          let s = '';
          try { s = Function.prototype.toString.call(v); } catch (e) { continue; }
          if (!F.cat && s.includes('special_incubator_catalyst')) F.cat = v;
          else if (!F.prev && s.includes('catalystShardsSpent') && s.includes('protectedShards')) F.prev = v;
          else if (!F.dna && s.includes('special_incubator_dna')) F.dna = v;
          else if (!F.unpre && s.includes('special_incubator_preheat_cancel')) F.unpre = v;
          else if (!F.pre && s.includes('"special_incubator_preheat"')) F.pre = v;
          else if (!F.xfer && s.includes('preheats.find') && s.includes('logAlreadyVariant')) F.xfer = v;
        }
        if (F.cat && F.prev && F.dna && F.pre && F.xfer) break;
      }
      LAB.fn = F;
      LAB.err = F.cat ? '' : 'catalyse introuvable dans ce build (le reste fonctionne)';
    } catch (e) { LAB.err = String((e && e.message) || e); }
    return LAB.fn;
  }
  // Captures/h d'un membre de la famille, dans la meilleure zone ouverte (tables d'apparition × victoires/h mesurées).
  const labRateMemo = {};
  function labFamRate(fam) {
    const m = labRateMemo[fam];
    if (m && Date.now() - m.t < 10 * MIN) return m.v;
    let best = { z: null, rate: 0 };
    let zones = [];
    try { zones = openWildZones(); } catch (e) {}
    const cz = curZone();
    for (const z of new Set([cz, ...zones])) {
      const pool = DB.pools?.[z] || DB.pools?.[String(z)] || [];
      let tot = 0, hit = 0;
      for (const e of pool) { if (!e || !e.name) continue; const w = Number(e.weight) || 1; tot += w; if (labFam(e.name) === fam) hit += w; }
      if (!hit || !tot) continue;
      const rate = (hit / tot) * (zoneRate(z)?.winsH || 2500) * 0.5 * (z === cz ? 1.15 : 1) * (regionOfZone(z) === regionOfZone(cz) ? 1.3 : 1);
      if (rate > best.rate) best = { z, rate };
    }
    const ms = LAB.meas?.[fam];
    if (ms && best.z != null && ms.z === best.z && Date.now() - ms.t < 3 * 60 * MIN && ms.n >= 2) best = { ...best, rate: Math.max(1, ms.rate), mesure: true };
    labRateMemo[fam] = { t: Date.now(), v: best };
    return best;
  }
  // Familles dont les éclats servent ailleurs (équipe, pension, favoris, prestigés) : la catalyse leur laisse 100 éclats.
  function labKeepFams() {
    const s = new Set();
    for (const c of [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || []).filter((x) => x && (x.isFavorite || num(x.prestige) > 0))]) if (c && c.name) s.add(labFam(c.name));
    return s;
  }
  function labQuestValue(name, vat) {
    let v = 0;
    for (const q of activeQuests()) {
      const k = String(q.trackingKey || ''), sp = q.specialParams || {};
      const wantVar = vat === 'chromatic' ? /shin/i.test(k + JSON.stringify(sp)) : /shadow|obscur/i.test(k + JSON.stringify(sp));
      if (!wantVar) continue;
      v += (q.requiredSpecies === name || sp.requiredSpecies === name) ? 150 : 30;
    }
    return v;
  }
  function labCands(vat) {
    const st = game.specialIncubatorState || {};
    const dexShadow = new Set(), dexShiny = new Set();
    for (const e of Object.values(game.pokedex || {})) if (e && e.name) {
      if (e.hasShadow || num(e.shadowCount) > 0) dexShadow.add(e.name);
      if (e.hasShiny || num(e.shinyCount) > 0) dexShiny.add(e.name);
    }
    const teamNames = new Set([...(game.playerTeam || []), ...(game.pension || [])].filter(Boolean).map((c) => c.name));
    const keepF = labKeepFams(), level = labLevel(num(st.completedExperiments));
    const busy = new Set([st.chromatic?.creatureUid, st.shadow?.creatureUid, ...(st.preheats || []).map((p) => p.creatureUid)].filter(Boolean).map(String));
    const out = [], seen = new Set();
    (game.storage || []).forEach((c, i) => {
      if (!c || !c.uid || !c.name || c.specialIncubatorVat || busy.has(String(c.uid)) || seen.has(c.name)) return;
      if (vat === 'chromatic' ? c.isShiny : c.isShadow) return;
      seen.add(c.name);
      const fam = labFam(c.name);
      let rar = c.rarity || 'common';
      try { rar = game.getPokemonBaseDefinition?.(c.name)?.rarity || rar; } catch (e) {}
      const cost = LAB_COST[rar] ?? 100;
      const goal = level >= 5 && (st.mutatedFamilies || []).includes(fam) ? 75 : 100;
      const usable = Math.max(0, num(game.shards?.[fam]) - (keepF.has(fam) ? 100 : 0));
      const cat = (game.protectedShards || []).includes(fam) ? 0 : Math.min(50, usable);
      const fr = labFamRate(fam);
      const rest = Math.max(0, goal - cat);
      // Une famille d'une autre région coûte deux changements de région : pénalité de 3 min, pour regrouper les expériences.
      const away = fr.z != null && regionOfZone(fr.z) && regionOfZone(fr.z) !== curRegion();
      const hours = (rest <= 0 ? 0.05 : fr.rate > 0 ? rest / fr.rate : Infinity) + (away ? 0.05 : 0);
      if (!Number.isFinite(hours)) return;
      let value = 10;
      const why = [];
      if (vat === 'shadow') {
        if (!dexShadow.has(c.name)) { value += 100; why.push('nouvelle espèce obscure au Pokédex (gains passifs ×1,0015 pour toujours)'); }
        else { value += 10; why.push('fusion dans l\'obscur existant (meilleurs IV, éclats, poussière)'); }
      } else if (!dexShiny.has(c.name)) { value += 25; why.push('premier chromatique de l\'espèce'); }
      else { value += 8; why.push('fusion dans le chromatique existant (meilleurs IV)'); }
      if (teamNames.has(c.name)) { value += 25; why.push('espèce de ton équipe ou de la pension'); }
      const qv = labQuestValue(c.name, vat);
      if (qv) { value += qv; why.push('demandé par une quête'); }
      why.push(cat + ' % par les éclats, reste ' + rest + ' % ≈ ' + fmtMin(hours * 60) + (fr.z != null ? ' (captures en zone ' + fr.z + ')' : ''));
      const valuable = (vat === 'shadow' ? !dexShadow.has(c.name) : (!dexShiny.has(c.name) && teamNames.has(c.name))) || qv > 0;
      if (!valuable) why.push('faible valeur pour l\'aventure : pas de détour, poussière laissée au vœu de la boutique');
      out.push({ idx: i, uid: String(c.uid), name: c.name, fam, rar, cost, goal, cat, rate: fr.rate, zone: fr.z, hours, value, valuable, score: value / (0.25 + hours) / (1 + cost / 1500), why });
    });
    return out.sort((a, b) => b.score - a.score);
  }
  const labDustFree = () => num(game.essenceDust) - num(S.dustReserve);
  // Travail de capture en cours : la cuve (ou le préchauffage) la plus avancée dont la famille se capture quelque part.
  // Objectif d'une cuve : 75 % au niveau 5 pour une famille déjà mutée, sinon 100 %.
  function labGoal(st, vat) {
    const j = st && st[vat], tpl = j && labFind(j.creatureUid);
    if (!tpl) return 100;
    return labLevel(num(st.completedExperiments)) >= 5 && (st.mutatedFamilies || []).includes(labFam(tpl.name)) ? 75 : 100;
  }
  function labWork() {
    const st = game.specialIncubatorState;
    if (!st?.unlocked || !S.tasks.genetics) return null;
    let best = null;
    for (const vat of ['shadow', 'chromatic']) {
      const j = st[vat];
      if (!j) continue;
      const tpl = labFind(j.creatureUid);
      if (!tpl) continue;
      const fam = labFam(tpl.name);
      const goal = labGoal(st, vat);
      if (num(j.progress) >= goal) continue;
      const fr = labFamRate(fam);
      if (!fr.rate || fr.z == null) continue;
      const w = { vat, fam, name: tpl.name, z: fr.z, rate: fr.rate, prog: num(j.progress), goal, valuable: labValuable(vat, tpl.name) };
      if (!best || (w.valuable && !best.valuable) || (w.valuable === best.valuable && w.prog > best.prog)) best = w;
    }
    return best;
  }
  function labWantFams() {
    const st = game.specialIncubatorState, s = new Set();
    if (!st?.unlocked || !S.tasks.genetics) return s;
    for (const vat of ['shadow', 'chromatic']) { const j = st[vat]; const tpl = j && labFind(j.creatureUid); if (tpl && num(j.progress) < 100) s.add(labFam(tpl.name)); }
    for (const p of st.preheats || []) { const tpl = labFind(p.creatureUid); if (tpl && num(p.contributions?.capture) < 10) s.add(labFam(tpl.name)); }
    return s;
  }
  const OPT = { t: 0, v: [], notes: [] };
  // Meilleur rang disponible dans la région maison au dernier calcul fait sur place (hors détours vers une autre région).
  const HOMEB = { t: 0, tier: null, region: null };
  // ---------- Chemin de l'aventure (objectif : quêtes du Prof. Chen) ----------
  // Pour chaque étape d'histoire en cours : état, ce qui la bloque, temps estimé. L'étape bloquante la plus longue
  // est le « chemin critique » : c'est elle qui oriente l'Auto (puissance quand une arène manque de puissance…).
  const SP = { t: 0, v: [] };
  function storyPath() {
    if (Date.now() - SP.t < 30000) return SP.v;
    const out = [], b = BR(), opts = OPT.v || [];
    const capN = {};
    try { for (const n of captureNeeds()) capN[String(n.q.id)] = n; } catch (e) {}
    const a = (() => { try { return nextArena(regionBadgeCount(curRegion())); } catch (e) { return null; } })();
    for (const q of storyQuests()) {
      const id = String(q.id), k = String(q.trackingKey || '');
      const st = { id, titre: q.title || id, etat: 'en attente', bloque: '', etaH: null, prog: num(q.current ?? q.progress) + '/' + num(q.target) };
      const isBadge = /badgesEarned|elite|champion|league/i.test(k + id) && a;
      const opt = opts.find((o) => o.id === 'q:' + id || (isBadge && o.kind === 'arene'));
      if (b.eng && (b.eng.id === 'q:' + id || b.eng.qid === q.id || (isBadge && b.eng.kind === 'arene'))) st.etat = 'en cours';
      else if (opt) st.etat = 'prête';
      if (blocked('q:' + id) || (isBadge && blocked('q:arena:' + a.id))) { st.etat = 'mise de côté'; const j = (b.journal || []).find((x) => x.id === 'q:' + id || (isBadge && x.kind === 'arene')); if (j && j.resultat) st.bloque = j.resultat; }
      if (isBadge) {
        const pre = arenaPrereq(a);
        if (pre) { st.etat = 'bloquée'; st.bloque = pre; }
        else {
          const f = arenaForecast(a.id), L = BR().arena?.[a.id] || {};
          st.titre += ' — ' + arenaName(a);
          if (f.ready) { st.etaH = 0; if (st.etat === 'en attente') st.etat = 'prête'; }
          else {
            st.etat = st.etat === 'en cours' ? st.etat : 'bloquée';
            st.bloque = 'puissance : prévision ' + Math.round((f.ratio || 0) * 100) + ' % des PV adverses (visé 100 %)' + (num(L.streak) ? ', ' + num(L.streak) + ' défaite(s)' : '');
            st.etaH = L.eta != null && L.eta > 0 ? L.eta : null;
            st.besoin = 'puissance';
          }
        }
      } else if (capN[id]) {
        const n = capN[id];
        let z = null;
        try { z = zoneForNeed(n); } catch (e) {}
        if (z === -2) { st.bloque = 'vagabond : rencontre aléatoire dans sa région'; st.besoin = 'chance'; }
        else if (!(z > 0)) { st.etat = 'bloquée'; st.bloque = 'aucune zone ouverte pour ' + (n.species ? n.species.join('/') : n.type || 'la cible'); st.besoin = 'progression'; }
        else {
          const pool = DB.pools?.[z] || DB.pools?.[String(z)] || [];
          const tot = pool.reduce((s, e) => s + (Number(e.weight) || 1), 0) || 1;
          const hit = pool.filter((e) => e && (n.species ? n.species.includes(e.name) : n.type ? speciesTypes(e.name).includes(n.type) : true)).reduce((s, e) => s + (Number(e.weight) || 1), 0);
          const perH = hit / tot * (zoneRate(z)?.winsH || 2500) * 0.5;
          const rest = Math.max(1, num(q.target) - num(q.current ?? q.progress));
          st.etaH = n.quality ? null : perH > 0 ? rest / perH : null;
          st.bloque = n.quality ? 'qualité d\'IV : ' + n.quality : '';
          st.zone = z; st.besoin = 'capture';
        }
      } else if (!opt && st.etat === 'en attente') st.bloque = 'pas encore d\'action possible (condition du jeu, zone ou rival à venir)';
      out.push(st);
    }
    // Étape critique : bloquée la plus longue, sinon la première non prête.
    const crit = out.filter((s) => s.etat === 'bloquée' || s.etat === 'mise de côté').sort((x, y) => (y.etaH ?? 1e9) - (x.etaH ?? 1e9))[0] || out.find((s) => s.etat !== 'prête' && s.etat !== 'en cours');
    if (crit) crit.critique = true;
    SP.t = Date.now(); SP.v = out;
    return out;
  }
  // Bilan des 24 dernières heures, tiré du journal des décisions.
  function audit24() {
    const j = (BR().journal || []).filter((x) => Date.now() - x.t < 24 * 60 * MIN).slice().reverse();
    const by = { histoire: 0, quetes: 0, labo: 0, farm: 0, autre: 0 };
    let arenaTries = 0, done = 0;
    j.forEach((x, i) => {
      const end = i + 1 < j.length ? j[i + 1].t : Date.now(), d = Math.max(0, end - x.t) / MIN;
      const story = x.story ?? /^(Défier|Retour en|Maîtriser la zone|Région|Rival .*\(zone)/.test(String(x.quoi || ''));
      const c = story ? 'histoire' : x.kind === 'labo' ? 'labo' : x.kind === 'farm' || /^Farmer|^Mesurer/.test(x.quoi) ? 'farm' : x.kind === 'capture' || x.kind === 'mission' || x.kind === 'rival' || x.kind === 'evenement' ? 'quetes' : 'autre';
      by[c] += d;
      if (x.kind === 'arene' || /^Défier/.test(x.quoi)) arenaTries++;
      if (story && /objectif atteint|victoire|badge/.test(String(x.resultat || ''))) done++;
    });
    const tot = Object.values(by).reduce((a, b2) => a + b2, 0) || 1;
    return { minutes: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.round(v)])), partHistoire: Math.round(by.histoire / tot * 100), essaisArene: arenaTries, etapesHistoireTerminees: done };
  }
  const FOCUS = {
    auto: { ico: '⚖️', nom: 'Auto', desc: 'Équilibre : histoire d\'abord, puis maîtrise des zones, quêtes (budget limité) et farm.' },
    histoire: { ico: '📜', nom: 'Histoire', desc: 'Quêtes du Prof. Chen, arènes, Ligue, rivaux et captures de l\'histoire d\'abord ; quêtes secondaires et missions Rocket en pause.' },
    puissance: { ico: '💪', nom: 'Puissance', desc: 'Farm de la zone qui donne le plus de victoires (XP) par heure ; achats orientés XP, critique, seconde chance et pension. Arène/Ligue seulement quand la prévision est prête.' },
    argent: { ico: '💰', nom: 'Argent', desc: 'Farm de la zone qui rapporte le plus de ₽/h ; achats orientés gains ; expéditions jugées surtout sur l\'argent. Arène/Ligue seulement quand la prévision est prête.' },
    pokedex: { ico: '📖', nom: 'Pokédex', desc: 'Captures et quêtes de capture d\'abord (temps alloué ×4) ; achats orientés œufs, éclosion et chromatiques.' },
    rocket: { ico: '🚀', nom: 'Rocket', desc: 'Missions Team Rocket d\'abord (captures, rivaux, objectifs).' },
    evenement: { ico: '🎄', nom: 'Événement', desc: 'Quêtes d\'événement limitées dans le temps d\'abord.' },
  };
  const FOCUS_UPG = {
    puissance: { expBoost: 2, critMastery: 2, second_chance: 2, respawn: 1.5, pension: 1.5 },
    argent: { prizeMoney: 3, respawn: 1.5 },
    pokedex: { eggDrop: 2, incubationSpeed: 2, shinyHunt: 2 },
  };
  function curFocus() {
    if (S.focus && S.focus !== 'auto' && fl(S.focusUntil) > 0 && Date.now() > fl(S.focusUntil)) {
      const old = FOCUS[S.focus]?.nom || S.focus;
      S.focus = 'auto'; S.focusUntil = 0; save(); OPT.t = 0;
      try { log('Focus « ' + old + ' » terminé (durée écoulée) : retour en Auto'); } catch (e) {}
    }
    return FOCUS[S.focus] ? S.focus : 'auto';
  }
  // Effets d'arrière-plan (zone de farm, achats) : en Auto, si l'arène/la Ligue est bloquée faute de puissance
  // (au moins 2 défaites et prévision pas prête), le companion se comporte comme en focus Puissance.
  const AFX = { t: 0, v: 'auto', why: '' };
  function fxFocus() {
    const f = curFocus();
    if (f !== 'auto') return f;
    if (Date.now() - AFX.t > 60000) {
      AFX.t = Date.now(); AFX.v = 'auto'; AFX.why = '';
      try {
        const rf = renfort();
        if (rf) { AFX.v = 'puissance'; AFX.why = rf.nom + ' bloquée (' + rf.defaites + ' défaites)'; }
        else {
          const a = nextArena(regionBadgeCount(curRegion()));
          if (a && !arenaPrereq(a)) {
            const f = arenaForecast(a.id);
            if (f && !f.ready && f.ratio != null && f.ratio < 0.8) { AFX.v = 'puissance'; AFX.why = arenaName(a) + ' : il manque de la puissance (prévision ' + Math.round(f.ratio * 100) + ' %)'; }
          }
        }
      } catch (e) {}
    }
    return AFX.v;
  }
  function focusCat(o) {
    if (o.kind === 'epingle') return 'pin';
    if (o.kind === 'evenement' || (o.q && /EVENT/i.test(String(o.q.questType || '')))) return 'evenement';
    if (o.q && isRocketQ(o.q)) return 'rocket';
    if (o.q ? String(o.q.id).startsWith('story_') : ['arene', 'dresseurs', 'region', 'retour', 'frontiere', 'histoire'].includes(o.kind)) return 'histoire';
    if (o.kind === 'farm') return 'farm';
    if (o.kind === 'rival') return 'rival';
    return 'side';
  }
  function applyFocus(out) {
    const f = curFocus();
    if (f === 'auto') return;
    const tag = FOCUS[f].ico + ' focus ' + FOCUS[f].nom;
    for (const o of out) {
      const c = focusCat(o), t0 = o.tier;
      if (c === 'pin' || o.kind === 'arene') continue; // un défi prêt dure 1 à 3 min et débloque la suite : toujours pris
      if (f === 'histoire') { if (c === 'side' || c === 'rocket') o.tier = Math.min(o.tier, 0.8); else if (c === 'histoire') o.tier = Math.min(10.9, o.tier + 0.5); }
      else if (f === 'puissance' || f === 'argent') { if (c === 'farm' && !String(o.id).startsWith('mesure:')) o.tier = 9.6; else if (c === 'side' || c === 'rocket') o.tier = Math.min(o.tier, 0.8); }
      else if (f === 'pokedex') { if (c === 'side' && (o.kind === 'capture' || o.kind === 'mission' || o.kind === 'labo')) o.tier = 9.6 + Math.min(0.3, (o.score || 0) / 1000); }
      else if (f === 'rocket') { if (c === 'rocket') o.tier = 9.7; }
      else if (f === 'evenement') { if (c === 'evenement') o.tier = 9.8; }
      if (o.tier !== t0) o.why = (o.why || []).concat([tag + (o.tier > t0 ? ' : passe devant' : ' : en pause')]);
    }
  }
  function setFocus(k) {
    if (!FOCUS[k]) return;
    const dur = k === 'auto' ? 0 : num(S.focusDur);
    S.focus = k; S.focusAt = Date.now(); S.focusUntil = dur ? Date.now() + dur * MIN : 0; AFX.t = 0; HOMEB.t = 0; save();
    endEng('focus « ' + FOCUS[k].nom + ' »'); OPT.t = 0; last.cerveau = 0;
    log('Focus : ' + FOCUS[k].nom + (S.focusUntil ? ' pendant ' + fmtMin(num(S.focusDur)) : '') + (k === 'auto' ? '' : ' — ' + FOCUS[k].desc));
  }
  function options(force) {
    if (!force && Date.now() - OPT.t < 20000) return OPT.v;
    const out = [], notes = [], cz = curZone(), chain = zoneChain(), here = curRegion(), home = homeRegion(), away = here !== home;
    const ok = (z) => unlocked(z) && !blocked('z:' + z);
    const farmable = (z) => call('getArenaIdForGymZone', z) == null && (!fn('getReachablePokemonInZone') || reachable(z).length > 0);
    const add = (o) => { if (o && o.z != null && !blocked('q:' + o.id)) out.push(o); };
    if (S.pins?.zone) add({ id: 'pin:' + S.pins.zone, kind: 'epingle', tier: 11, z: S.pins.zone, label: 'Zone ' + S.pins.zone + ' épinglée par toi', why: ['tu as épinglé cette zone : le companion y reste jusqu\'à ce que tu la libères'] });
    if (!away) {
      // Arène / Ligue suivante.
      const a = nextArena(regionBadgeCount(here));
      if (a && S.tasks.cerveau) {
        const pre = arenaPrereq(a);
        if (!pre) {
          const f = arenaForecast(a.id);
          if (f.ready) add({ id: 'arena:' + a.id, kind: 'arene', tier: 10, a, z: a.zone ?? cz, label: 'Défier ' + arenaName(a), why: [f.note, 'débloque la suite de l\'histoire'] });
          else {
            notes.push({ k: 'arena', txt: arenaName(a) + ' : pas encore. ' + f.note, ratio: f.ratio });
            const rf = renfort();
            if (rf && rf.id === a.id) notes.push({ k: 'arena', txt: 'Renforcement pour ' + rf.nom + ' (' + rf.defaites + ' défaites de suite, bloqué par ' + (rf.bloqueur.join(', ') || '?') + ') : ' +
              [rf.contres.filter((x) => x.aMonter).length ? 'niveaux en équipe pour ' + rf.contres.filter((x) => x.aMonter).map((x) => x.nom + ' (' + x.pv + ' PV)').join(', ') : '',
               'attaques et CT choisies contre l\'arène' + (rf.typesUtiles.length ? ' (types efficaces : ' + rf.typesUtiles.join(', ') + ')' : ''),
               rf.defaites >= 3 ? 'améliorations Coup critique et Seconde chance prioritaires' : '',
               'Boosts lancés au défi',
               !uf().autoFightAdvanced ? 'Marques de la Tour mises de côté pour le Combat auto avancé (' + Math.floor(num(game.triumphMarks)) + '/15000)' : ''].filter(Boolean).join(' · ') });
          }
        } else if (/dresseurs/.test(pre) && a.zone && ok(a.zone)) {
          add({ id: 'trainers:' + a.id, kind: 'dresseurs', tier: 9, z: a.zone, label: 'Battre les 10 dresseurs de ' + arenaName(a), why: ['le défi du champion exige 10 dresseurs battus (' + pre.replace(/\D+/g, ' ').trim() + ')'], sig: () => String(arenaTrainers(a.zone)) });
        } else notes.push({ k: 'arena', txt: arenaName(a) + ' : ' + pre });
      }
      // Quêtes d'histoire qui demandent une zone (boss, rival scénarisé…).
      let capIds = new Set();
      try { capIds = new Set(captureNeeds().map((n) => String(n.q.id))); } catch (er) {}
      for (const q of storyQuests()) {
        if (capIds.has(String(q.id)) || (/captur/i.test(q.trackingKey || '') && blocked('q:' + q.id))) continue;
        const rz = num(q.specialParams?.requiredZone);
        const isRivalQ = q.trackingKey === 'rival_zone_defeated';
        if (rz && !/badge|elite_four/i.test(q.trackingKey || '') && ok(rz) && !(isRivalQ && (blocked('r:' + rz) || rivalResoWait(rz)))) add({ id: 'q:' + q.id, kind: isRivalQ ? 'rival' : 'histoire', tier: 9, z: rz, q, label: q.title || q.id, why: ['quête d\'histoire : ' + String(q.description || q.title || '').replace('{zoneName}', 'zone ' + rz)].concat(isRivalQ ? ['défi du rival de la zone ' + rz + ' (bouton « VS » de la zone)'] : []), sig: () => String(q.progress ?? q.current) });
      }
      // Missions Rocket « guerre de territoire » : battre le rival d'une zone précise.
      for (const q of activeQuests().filter((x) => isRocketQ(x) && x.trackingKey === 'rival_zone_defeated')) {
        const rz = num(q.specialParams?.requiredZone);
        if (!rz) continue;
        if (ok(rz) && rivalAvailable(rz) && !blocked('r:' + rz) && !rivalResoWait(rz)) add({ id: 'q:' + q.id, kind: 'rival', tier: 8, z: rz, region: regionOfZone(rz), q, label: 'Mission Rocket : ' + (q.title || 'rival') + ' (zone ' + rz + ')', why: ['mission Team Rocket : battre le rival de la zone ' + rz, 'la mission Rocket suivante n\'arrive qu\'après celle-ci'] });
        else notes.push({ k: 'rocket', txt: 'Mission Rocket « ' + (q.title || q.id) + ' » : rival de la zone ' + rz + (ok(rz) ? ' pas encore disponible' : ' (zone pas encore ouverte)') + ' — reprise automatique' });
      }
      // Rivaux de zone non battus (récompenses, parfois requis par l'histoire).
      if (DB.rivals && !game.rivalState?.disabled) for (const x of Object.values(DB.rivals)) {
        const z = Number(x && x.zoneId);
        if (chain.includes(z) && ok(z) && rivalAvailable(z) && !blocked('r:' + z) && !rivalResoWait(z)) add({ id: 'rival:' + z, kind: 'rival', tier: 8, z, label: 'Rival ' + (x.displayName || x.rivalKey) + ' (zone ' + z + ')', why: ['rival présent et pas encore battu'] });
      }
      // Événement de Noël : ennemis Glace.
      const xo = objectives().xmas;
      if (xo?.ice && xo.zone && !xo.zone.irrealisable && ok(xo.zone.z)) add({ id: 'event:xmas', kind: 'evenement', tier: 6, z: xo.zone.z, label: 'Noël : ennemis Glace ' + xo.glace, why: ['quête d\'événement limitée dans le temps'] });
      // Région suivante.
      if (regionDone(here) && !chain.some((z) => ok(z) && farmable(z) && !mastered(z) && !leagueGated(z))) {
        const nx = regionOrder().slice(regionOrder().indexOf(here) + 1).find((r) => regionOpen(r));
        if (nx) add({ id: 'region:' + nx, kind: 'region', tier: 6, region: nx, z: cz, label: 'Passer en ' + nx, why: ['région ' + here + ' terminée'] });
      }
    } else {
      // Si la maison n'offrait rien de mieux que ce détour (vérifié sur place il y a moins de 15 min), le retour ne le coupe pas :
      // sinon c'est un aller-retour toutes les 3 min (labo en Hoenn ↔ farm en Sinnoh, 19/12). Au-delà de 15 min : rang 6,5.
      const hbMax = /^puissance:/.test(String(BR().eng?.id || '')) || String(BR().eng?.qid || '').startsWith('story_') || /^q:story_/.test(String(BR().eng?.id || '')) ? 60 : 15;
      const hb = HOMEB.region === home && Date.now() - HOMEB.t < hbMax * MIN ? HOMEB.tier : null;
      const rt = hb == null ? 6.5 : Math.min(6.5, Math.max(1.05, hb + 0.05));
      add({ id: 'home:' + home, kind: 'retour', tier: rt, region: home, z: cz, label: 'Retour en ' + home, why: ['détour terminé, l\'histoire continue en ' + home]
        .concat(rt < 6.5 ? ['à la maison, rien de mieux que ce détour (vérifié il y a ' + fmtMin((Date.now() - HOMEB.t) / MIN) + ') : retour à la fin du détour, ou dans ' + hbMax + ' min au plus'] : []) });
    }
    // Missions et captures (histoire, Team Rocket, classiques) : zone précise, éventuellement dans une autre région.
    for (const n of captureNeeds()) {
      if (!n.zone && !n.species && !n.type) continue;
      const z = zoneForNeed(n);
      if (z === -2) { notes.push({ k: 'capture', txt: '« ' + (n.q.title || n.q.id) + ' » : ' + n.species.map(pkName).join('/') + ' sont des vagabonds de ' + n.roamer + ' (rencontre aléatoire) — Encens d\'errant utilisé dès qu\'il y en a, capture prioritaire, la progression continue en attendant' }); continue; }
      if (!(z > 0)) {
        if (String(n.q.id).startsWith('story_') || isRocketQ(n.q)) notes.push({ k: 'capture', txt: (isRocketQ(n.q) ? 'Mission Rocket « ' : '« ') + (n.q.title || n.q.id) + ' » : ' + (n.species ? n.species.map(pkName).join('/') : 'cible') + (n.zone ? ' en zone ' + n.zone + ' (pas encore ouverte)' : ' n\'apparaît dans aucune zone ouverte') + ' — reprise automatique dès qu\'elle s\'ouvre' + (isRocketQ(n.q) ? '. La Team Rocket ne donne aucune autre mission avant (non abandonnable)' : '') });
        continue;
      }
      const story = String(n.q.id).startsWith('story_'), rocket = !story && isRocketQ(n.q), region = n.region || null;
      const sp0 = (q) => q.specialParams || {};
      if (away && (region || regionOfZone(z)) !== here) continue;
      const v = story || rocket ? 0 : questValueMin(n.q);
      const sp = n.q.specialParams || {};
      // 3.4.7 : quêtes d'histoire hors de la chaîne principale (le recensement ne débloque rien) et légendaires à seuil
      // d'IV élevé (dizaines de captures) : après les quêtes qui ouvrent la suite.
      const sideStory = story && /census/.test(String(n.q.id));
      const ivHeavy = story && num(sp0(n.q).minIvPercent) >= 80;
      add({ id: 'q:' + n.q.id, kind: n.mission || rocket ? 'mission' : 'capture', tier: story ? (sideStory ? 4.5 : ivHeavy ? 6 : n.mission ? 7 : 9) : rocket ? 7.5 : Math.min(4.9, 3 + v / 120), score: v, z, region, q: n.q,
        label: (n.mission ? n.mission + ' : ' : rocket ? 'Mission Rocket : ' : 'Capture : ') + (n.species ? n.species.map(pkName).join('/') : n.type || 'espèces') + ' (zone ' + z + ')',
        why: [(n.q.title || n.q.id) + (story ? ' (histoire)' : rocket ? ' (Team Rocket : la mission suivante n\'arrive qu\'après celle-ci)' : ' — vaut ≈ ' + Math.round(v) + ' min de farm'), ...(n.quality ? [n.quality + ' — seules les captures qui relèvent une stat sont faites'] : [])],
        side: !story && !rocket, sig: n.sig != null ? () => String(n.sig) : () => String(n.q.progress ?? n.q.current) + '/' + (sp.capturedSpecies || []).length + '/' + (sp.bestCaptureAttempt?.ivPercent ?? '') + '/' + JSON.stringify(sp.captureRequirementsProgress || {}) + JSON.stringify(sp.captureRequirementsBestIv || {}),
        patience: n.mission === 'méga-évolution' ? 60 : n.quality ? 45 : 20 });
    }
    // 3.6.7 — Légendaire à IV élevé dans une zone trop lente : gagner d'abord en puissance là où ça va vite.
    try {
      const n = captureNeeds().find((x) => String(x.q?.id).startsWith('story_') && num(x.q.specialParams?.minIvPercent) >= 80 && x.zone && unlocked(x.zone));
      const r = n && ZR[n.zone];
      const wm = r && r.ms >= 3 * MIN && Date.now() - (r.at || 0) < 180 * MIN ? r.wins / r.ms * MIN : null;
      const seule = !storyQuests().some((q) => q !== n?.q && q.accepted && !q.completed && !/census/.test(String(q.id)) && !(num(q.specialParams?.minIvPercent) >= 80));
      if (n && BR().huntV !== 1) { BR().huntV = 1; delete ZR[n.zone]; }
      if (wm != null && wm < 5 && BR().huntV === 1 && ZR[n.zone] && seule) {
        const lv = (z) => { const d = DB.zones?.[z]; return Array.isArray(d?.levelRange) ? (num(d.levelRange[0]) + num(d.levelRange[1])) / 2 : 0; };
        let best = null;
        for (const k of Object.keys(ZR)) {
          const z = Number(k), x = ZR[k], w = x && x.ms >= MIN ? x.wins / x.ms * MIN : 0;
          if (z === n.zone || !ok(z) || !farmable(z) || w < 2 * wm || w < 25 || w > 300 || Date.now() - (x.at || 0) > 7 * 24 * 60 * MIN) continue;
          const v = w * lv(z);
          if (!best || v > best.v) best = { z, v, w };
        }
        if (best) {
          const rg = regionOfZone(best.z);
          add({ id: 'puissance:' + best.z, kind: 'entrainement', tier: 6.05, z: best.z, region: rg && rg !== here ? rg : null, label: 'Gagner en puissance en zone ' + best.z + ' avant ' + (n.species || []).map(pkName).join('/'),
            why: ['zone ' + n.zone + ' trop lente (' + wm.toFixed(1) + ' victoires/min) : ici ≈ ' + best.w.toFixed(0) + '/min, le compte monte bien plus vite', 'nouvelle mesure de la zone ' + n.zone + ' toutes les 3 h, capture dès 5 victoires/min'] });
        }
      }
    } catch (er) {}
    try {
      const lw = labWork();
      // Loin de la maison : enchaîner sur un détour labo dans une autre région seulement si la maison n'offrait rien de mieux
      // que le labo au dernier passage sur place (il y a moins de 15 min). Sinon, retour d'abord (l'histoire passe avant).
      const hbL = HOMEB.region === home && Date.now() - HOMEB.t < 15 * MIN ? HOMEB.tier : null;
      if (lw && !(away && regionOfZone(lw.z) !== here && !(hbL != null && hbL < 2.4))) {
        const reg = regionOfZone(lw.z);
        const st = game.specialIncubatorState;
        add({ id: 'labo:' + lw.vat, kind: 'labo', tier: lw.valuable ? 2.4 : 0.9, score: 0, z: lw.z, region: reg && reg !== here ? reg : null,
          label: 'Labo génétique : famille ' + pkName(lw.fam) + ' (cuve ' + LAB_NOM[lw.vat] + ' ' + lw.prog + '/' + lw.goal + ' %) — zone ' + lw.z,
          why: ['chaque capture d\'un membre de la famille fait avancer la cuve (≈ ' + Math.round(lw.rate) + ' captures/h ici, reste ≈ ' + fmtMin((lw.goal - lw.prog) / lw.rate * 60) + ')',
            lw.valuable ? 'expérience qui compte (nouvelle espèce obscure, quête ou premier chromatique d\'un membre) : passe avant le farm, après l\'histoire et les quêtes'
              : 'expérience de faible valeur (fusion d\'une espèce déjà obtenue) : seulement si on passe par là, le farm à la maison rapporte plus'],
          sig: () => String(st?.[lw.vat]?.progress), patience: 15 });
      }
    } catch (er) {}
    for (const n of missionZoneNeeds()) {
      if (away && regionOfZone(n.z) !== here) continue;
      const typed = n.pri === 0.5;
      add({ id: 'q:' + n.q.id, kind: 'mission', tier: typed ? 6 : 2, z: n.z, q: n.q, label: (n.q.title || 'mission') + ' (zone ' + n.z + ')', why: [typed ? 'quelques coups du bon type suffisent : détour court' : 'série en cours : zone sûre'], sig: () => String(n.sig), side: true });
    }
    // 3.6.2 — Battle Subway : un wagon de 7 combats (stats brutes). Quête d'histoire d'Unys, puis de Kalos.
    try {
      if (uf().subwayTab && fn('startSubwayRun') && DB.subwayCond) for (const q of game.quests || []) {
        if (!q || !q.accepted || q.completed || q.trackingKey !== 'subway_battles_won') continue;
        const story = String(q.id).startsWith('story_');
        add({ id: 'subway:' + q.id, kind: 'subway', tier: story ? 9 : 2, z: curZone(), q,
          label: 'Battle Subway : gagner un wagon de 7 combats (' + num(q.current) + '/' + Math.max(1, num(q.target) || 7) + ')',
          why: [(story ? 'quête d\'histoire' : 'quête') + ' : 7 dresseurs à la suite avec les stats brutes (la Résonance ne s\'applique pas)',
            'équipe choisie pour remplir la condition du jour du wagon, puis la plus puissante possible'] });
        break;
      }
    } catch (er) {}
    if (!away) {
      // Zone frontière : sa maîtrise ouvre la suite.
      // Une zone dont toutes les espèces sont au palier max n'a plus rien à gagner au farm : si une zone plus loin est ouverte
      // et pas maîtrisée, c'est elle la frontière (zone 325 des ruines de Bonville, 21/12 : Zarbi T10, non « maîtrisée »).
      const frs = chain.filter((z) => ok(z) && farmable(z) && !mastered(z) && !leagueGated(z));
      const fr = frs.find((z) => !tiersDone(z));
      if (fr != null) {
        let eta = null;
        try { eta = TASKS.radar?.st?.eta; } catch (e) {}
        const el = elitesLeft(fr), onlyElites = (el.boss || el.epic) && !masteryTargets(fr).length;
        const elTxt = [el.boss ? el.boss + ' boss' : '', el.epic ? el.epic + ' épique' + (el.epic > 1 ? 's' : '') : ''].filter(Boolean).join(' et ');
        // Région de l'histoire pas terminée : ouvrir la suite passe avant les légendaires à IV élevé (rang 6), sauf si l'arène
        // attend seulement la puissance (Résonance) : l'entraînement et les chasses reprennent alors leur rang.
        let mainQ = !regionDone(here);
        try { const an = mainQ && nextArena(regionBadgeCount(here)); if (an && /Résonance|pas encore/.test(String(arenaBlocker(an) || '')) && !/pas encore atteinte/.test(String(arenaBlocker(an)))) mainQ = false; } catch (e) {}
        add({ id: 'frontier:' + fr, kind: 'frontiere', tier: mainQ ? 6.2 : 5, z: fr, label: 'Maîtriser la zone ' + fr + (elTxt ? ' (reste ' + elTxt + ' à vaincre)' : ''),
          why: ['zone frontière : sa maîtrise ouvre les zones et l\'arène suivantes' + (eta && eta.zone === fr ? ' (≈ ' + eta.duree + ')' : ''),
            ...(elTxt ? ['le jeu exige aussi ' + elTxt + ' vaincu(s) dans la zone (apparition au hasard, ≈ 1 boss pour 80 victoires)'] : [])],
          sig: () => zoneSig(fr), patience: onlyElites ? 45 : 20 });
      }
      // 3.6.2/3.6.5 — Résonance : arène ou Ligue bloquée seulement par la puissance au plafond (niveaux des natifs) → les natifs
      // montent dans la zone où l'XP tombe le plus vite (victoires/min × niveau moyen des sauvages, mesurés), TOUTES RÉGIONS
      // (3.6.5 : la Fight Area de Sinnoh donne ≈ 1,8 × l'XP de la zone 409 d'Unys). La frontière est remesurée au plus tard toutes
      // les 3 h. Bonus 1,3 aux zones pas encore maîtrisées d'une région où une quête attend une zone fermée (Sinnoh : Shaymin,
      // Battle Zone) : l'entraînement y ouvre aussi la suite.
      try {
        const rsT = resoArenaState();
        const aT = rsT && !resoBandTop(rsT) ? nextArena(regionBadgeCount(here)) : null;
        if (aT && /Résonance/.test(String(arenaBlocker(aT) || ''))) {
          const Z = (z) => DB.zones?.[z] || {};
          const lvMid = (z) => { const d = Z(z); return Array.isArray(d.levelRange) ? (num(d.levelRange[0]) + num(d.levelRange[1])) / 2 : 0; };
          const xpMin = (z, maxAgeH) => {
            const r = ZR[z];
            if (!r || r.ms < MIN || Date.now() - (r.at || 0) > maxAgeH * 60 * MIN || !lvMid(z)) return null;
            const wm = r.wins / r.ms * MIN;
            return wm > 0 && wm < 300 ? wm * lvMid(z) : null;
          };
          const frZ = fr != null ? fr : curZone();
          const frV = xpMin(frZ, 3), frMul = num(Z(frZ).multiplier);
          // Régions où une quête active attend une zone pas encore ouverte.
          const waitR = new Set();
          try { for (const n of captureNeeds()) { const zs = [n.zone, ...(n.allowed || [])].filter((z) => z > 0); if (zs.length && !zs.some(unlocked)) { const rg = Z(zs[0]).regionId; if (rg) waitR.add(rg); } } } catch (e) {}
          const cand = Object.keys(DB.zones || {}).map(Number).filter((z) => z !== frZ && unlocked(z) && !blocked('z:' + z) && farmable(z) && lvMid(z) > 0 && Z(z).regionId && Z(z).regionId !== 'kanto' && (!frMul || !num(Z(z).multiplier) || num(Z(z).multiplier) <= 0.5 * frMul));
          const bonus = (z) => (waitR.has(Z(z).regionId) && !mastered(z) ? 1.3 : 1);
          let bestT = null;
          for (const z of cand) { const v = xpMin(z, 24); if (v != null && (!bestT || v * bonus(z) > bestT.v * bonus(bestT.z))) bestT = { z, v }; }
          // Mesures : jusqu'à 3 zones connues, puis 2 zones plus hautes que la meilleure (plus d'XP par victoire possible).
          const measured = cand.filter((z) => xpMin(z, 24) != null).length;
          if (frV != null) {
            const lvRef = bestT ? lvMid(bestT.z) : 0;
            const pool = cand.filter((z) => xpMin(z, 24) == null && !blocked('q:reso-mesure:' + z) && (measured < 3 ? true : lvMid(z) > lvRef + 3))
              .sort((a, b) => (bonus(b) - bonus(a)) || lvMid(b) - lvMid(a));
            if (pool.length && (measured < 3 || !BR().trainMes || BR().trainMes < 2)) {
              const z = pool[0], rg = Z(z).regionId;
              add({ id: 'reso-mesure:' + z, kind: 'entrainement', tier: 5.4, z, region: rg !== here ? rg : null, label: 'Mesurer la zone ' + z + ' pour l\'entraînement des natifs (Résonance)',
                why: ['l\'arène / la Ligue attend la puissance au plafond : on cherche la zone où l\'XP tombe le plus vite (' + measured + ' zones mesurées)'], patience: 5 });
            }
          }
          if (bestT && frV != null && bestT.v >= 2.5 * frV) {
            const rg = Z(bestT.z).regionId;
            const o = { id: 'reso-train:' + bestT.z, kind: 'entrainement', tier: 5.5, z: bestT.z, region: rg !== here ? rg : null, label: 'Entraîner les natifs (Résonance) en zone ' + bestT.z + (rg !== here ? ' (' + rg + ')' : ''),
              why: ['l\'arène / la Ligue attend seulement la puissance au plafond (' + rsT.cap.prestige + ' L' + rsT.cap.level + ') : ce sont les niveaux des natifs qui la font monter',
                'XP ≈ ' + fmtN(bestT.v) + '/min ici contre ' + fmtN(frV) + '/min en zone ' + frZ + ' (victoires/min × niveau des sauvages, mesurés)' + (bonus(bestT.z) > 1 ? ' ; ouvre aussi des zones attendues par une quête' : '')] };
            add(o);
            BR().trainOpt = { at: Date.now(), o };
          }
        }
      } catch (er) {}
      // Farm : la zone maîtrisée qui rapporte le plus (mesuré) — à défaut, la plus avancée.
      const farms = chain.filter((z) => ok(z) && farmable(z) && (mastered(z) || leagueGated(z) || tiersDone(z)));
      if (farms.length) {
        const met = (z) => { const r = zoneRate(z); return r ? (fxFocus() === 'puissance' ? r.winsH : r.moneyH) : null; };
        const best = farms.map((z) => [z, met(z)]).sort((x, y) => (y[1] ?? -1) - (x[1] ?? -1) || y[0] - x[0]);
        const measured = best.filter((x) => x[1] != null);
        const top = measured.length && measured[0][0] !== farms[farms.length - 1] && measured[0][1] > 1.15 * (met(farms[farms.length - 1]) ?? Infinity) ? measured[0][0] : farms[farms.length - 1];
        const r = zoneRate(top);
        for (const z of farms.slice(-3)) if (z !== top && !zoneRate(z)) add({ id: 'mesure:' + z, kind: 'farm', tier: 1.1, z, label: 'Mesurer le rendement de la zone ' + z, why: ['rendement inconnu ou mesuré il y a plus de 6 h : ≈ 12 min de mesure pour farmer ensuite la zone la plus rentable'] });
        add({ id: 'farm:' + top, kind: 'farm', tier: 1, z: top, label: 'Farmer la zone ' + top, why: [r ? 'rapporte ' + fmtN(r.moneyH) + ' ₽/h et ' + Math.round(r.winsH) + ' victoires/h (mesuré)' : 'zone maîtrisée la plus avancée'] });
      }
    } else {
      // 3.6.5 — En détour d'entraînement dans une autre région : l'option décidée à la maison reste valable 45 min
      // (la Résonance et l'arène se calculent dans la région maison).
      try {
        const T = BR().trainOpt;
        if (T && T.o && Date.now() - T.at < 45 * MIN && (T.o.region || home) === here) add({ ...T.o, region: null });
      } catch (er) {}
    }
    for (const q of activeQuests().filter(isRocketQ)) {
      const how = { rocket_spins: 'tours de casino', rocket_precision_gambler: 'tours gagnants au casino', rocket_staking_completed: 'sessions de staking encaissées',
        rocket_clean_exit: 'stakings encaissés d\'affilée (encaissement au premier contrôle)', rocket_double_or_nothing: 'tours de casino pendant un staking',
        rocket_loan_cycle: 'prêts Rocket remboursés', totalRocketBankInterestGained: 'intérêts de la banque Rocket', rocketTrustLevelMax: 'confiance Rocket (captures, quêtes, tours, stakings)',
        rocket_net_rj_window: 'jetons nets en 1 h : casino en pause, le staking accumule' }[q.trackingKey];
      if (how) notes.push({ k: 'rocket', txt: 'Mission Rocket « ' + (q.title || q.id) + ' » ' + num(q.current) + '/' + num(q.target) + ' : avance toute seule (' + how + ')' });
    }
    for (const l of (BR().loops || []).filter((x) => Date.now() - x.t < 4 * 60 * MIN).slice(0, 3)) notes.push({ k: 'boucle', txt: 'Boucle évitée : « ' + l.quoi + ' » (' + l.issue + ') mis de côté ' + l.pause + ', reprise automatique ensuite' });
    applyFocus(out);
    out.sort((x, y) => y.tier - x.tier || (y.score || 0) - (x.score || 0));
    if (!away) {
      const hb = out.find((o) => o.kind !== 'retour' && !(o.region && o.region !== here) && regionOfZone(o.z) === here);
      HOMEB.t = Date.now(); HOMEB.region = here; HOMEB.tier = hb ? hb.tier : 0;
    }
    OPT.t = Date.now(); OPT.v = out; OPT.notes = notes;
    return out;
  }

  // ---------- Engagements ----------
  const HOLD = { entrainement: 10, labo: 3, arene: 0, dresseurs: 0, histoire: 0, rival: 0, mission: 3, capture: 3, evenement: 5, region: 0, retour: 0, frontiere: 10, farm: 10, epingle: 0 };
  function journal(entry) {
    const b = BR();
    b.journal.unshift({ t: Date.now(), ...entry });
    if (b.journal.length > 80) b.journal.length = 80;
  }
  function startEng(o, alts) {
    const b = BR(), now = Date.now();
    b.eng = { id: o.id, kind: o.kind, tier: o.tier, score: o.score || 0, label: o.label, why: o.why || [], z: o.z, region: o.region || null, qid: o.q ? String(o.q.id) : null,
      aId: o.a ? o.a.id : null, side: !!o.side, at: now, minUntil: now + (HOLD[o.kind] ?? 5) * MIN, sig: o.sig ? o.sig() : '', sigAt: now, patience: o.patience || 20, done: null, spent: 0 };
    journal({ id: o.id, kind: o.kind, story: !!(o.q ? String(o.q.id).startsWith('story_') : ['arene', 'dresseurs', 'histoire', 'region', 'retour', 'frontiere'].includes(o.kind)), quoi: o.label, pourquoi: o.why || [], alternatives: (alts || []).filter((x) => x.id !== o.id).slice(0, 3).map((x) => x.label) });
    save();
    return 'Décision : ' + o.label;
  }
  function endEng(outcome) {
    const b = BR(), e = b.eng;
    if (!e) return;
    const j = b.journal.find((x) => x.t === e.at);
    if (j) j.resultat = outcome + ' (' + fmtMin((Date.now() - e.at) / MIN) + ')';
    try {
      if (!/^(remplacé|objectif atteint|réévaluation|focus|zone épinglée|zone libérée|arrivé|victoire|gagné|capturé|obtenu|badge)/.test(String(outcome))) {
        const same = b.journal.filter((x) => Date.now() - x.t < 20 * MIN && x.quoi === e.label && String(x.resultat || '').replace(/ \(.*\)$/, '') === String(outcome));
        if (same.length >= 3) {
          const m = block('q:' + e.id, 30, 240);
          b.loops = [{ t: Date.now(), quoi: e.label, issue: String(outcome), pause: m + ' min' }, ...(b.loops || [])].slice(0, 20);
          log('Boucle détectée : « ' + e.label + ' » s\'est terminé 3 fois de la même façon (' + outcome + ') : mis de côté ' + m + ' min');
        }
      }
    } catch (er) {}
    b.eng = null;
    save();
  }
  // L'engagement en cours est-il terminé ? (objectif atteint, plus d'actualité, impasse, budget)
  function engDone(e, opts) {
    if (e.done) return e.done;
    let o = opts.find((x) => x.id === e.id && (e.kind !== 'labo' || x.z === e.z));
    if (e.kind === 'labo') {
      // L'autre cuve, dans la même zone, prend le relais sans quitter la zone.
      if (!o) {
        o = opts.find((x) => x.kind === 'labo' && x.z === e.z) || null;
        if (o) { e.id = o.id; e.label = o.label; e.sig = o.sig ? o.sig() : ''; e.sigAt = Date.now(); }
      }
      if (o) e.gone = 0;
      else {
        // Cuve vide ou à son objectif (75 % ou 100 %) : la tâche Labo l'extrait et la relance (toutes les 30 s). On garde la zone 2 min au plus.
        const st = game.specialIncubatorState;
        const relance = !!st?.unlocked && ['shadow', 'chromatic'].some((v) => !st[v] || num(st[v].progress) >= labGoal(st, v));
        // Une fois la grâce commencée, elle tient même si la cuve vient d'être relancée (la liste d'options a 20 s de cache).
        if ((relance || e.gone) && Date.now() - (e.gone || (e.gone = Date.now())) < 2 * MIN) return null;
      }
    }
    if (!o) return 'objectif atteint ou plus d\'actualité';
    if (o.sig) {
      const s = o.sig(), now = Date.now();
      if (s !== e.sig) { e.sig = s; e.sigAt = now; }
      if (curZone() === e.z && now - e.sigAt > e.patience * MIN) {
        if (e.kind === 'frontiere') block('z:' + e.z, 60, 60);
        else if (e.qid) block('q:' + e.qid, 60, 240);
        return 'aucun progrès depuis ' + e.patience + ' min : mis de côté';
      }
    }
    if (e.side && e.qid) {
      const q = (game.quests || []).find((x) => x && String(x.id) === e.qid);
      const fx = curFocus() === 'pokedex' ? 4 : 1;
      const v = q ? questValueMin(q) : 0, budget = Math.max(5 * fx, Math.min(45 * fx, v / 2 * fx)) * MIN;
      if (e.spent > budget) { block('q:' + e.qid, 120, 480); return 'budget de ' + fmtMin(budget / MIN) + ' épuisé (vaut ≈ ' + Math.round(v) + ' min de farm)'; }
    }
    return null;
  }
  function decide() {
    const b = BR(), now = Date.now();
    let opts = options(!b.eng);
    let e = b.eng;
    if (e) {
      const d = engDone(e, opts);
      if (d) { endEng(d); e = null; opts = options(true); }
    }
    const best = opts[0];
    if (!best) return '';
    if (!e) return startEng(best, opts);
    if (best.id === e.id) return '';
    const cur = opts.find((x) => x.id === e.id);
    const preempt = best.tier >= 8 && best.tier > e.tier;                         // événement important : on y va tout de suite
    const better = now >= e.minUntil && (best.tier > e.tier || (best.tier === e.tier && (best.score || 0) > 1.25 * ((cur && cur.score) || e.score || 0) && (best.score || 0) > 0));
    if (preempt || better) { endEng('remplacé par « ' + best.label + ' »'); return startEng(best, opts); }
    return '';
  }

  // ---------- Exécution de l'engagement ----------
  function goZone(z) {
    if (z == null || curZone() === z) return '';
    const from = curZone();
    call('changeZone', z);
    last.radar = 0;
    return curZone() === z ? 'Zone ' + from + ' → ' + z : '';
  }
  function execEng() {
    const b = BR(), e = b.eng;
    if (!e) return '';
    if (e.side && curZone() === e.z) e.spent += 5000;
    // 3.4.8 : au plus un changement de région toutes les 3 min (le diagnostic de 18h41 montrait un aller-retour toutes les 5 s).
    const regionWait = () => { const lr = num(b.lastRegionAt); return e.kind !== 'arene' && Date.now() - lr < 3 * MIN; };
    if (e.kind === 'region' || e.kind === 'retour') {
      if (curRegion() !== e.region && regionWait()) return '';
      if (curRegion() !== e.region) { b.lastRegionAt = Date.now(); call('changeRegion', e.region); if (curRegion() === e.region) { e.done = 'arrivé'; OPT.t = 0; return 'Région → ' + e.region; } e.done = 'refusé par le jeu'; block('q:' + e.id, 30, 120); }
      else e.done = 'arrivé';
      return '';
    }
    if (e.region && e.region !== curRegion()) {
      if (regionWait()) return '';
      b.lastRegionAt = Date.now();
      call('changeRegion', e.region);
      OPT.t = 0;
      if (curRegion() === e.region) return 'Région → ' + e.region + ' (' + e.label + ')';
      e.done = 'changement de région refusé'; block('q:' + e.id, 30, 120);
      return '';
    }
    if (e.kind === 'arene') return execArena(e);
    if (e.kind === 'rival') return execRival(e);
    if (e.kind === 'dresseurs') return execTrainers(e);
    if (e.kind === 'subway') return execSubway(e);
    return goZone(e.z);
  }
  // 3.6.2 — Battle Subway : équipe qui remplit la condition du jour (recherche locale sur les 60 plus puissants, une espèce
  // une fois), puis la plus puissante avec stats brutes. Sans évaluateur trouvé : l'équipe la plus puissante, le jeu dira non.
  function subwayTeam() {
    const pw = (c) => Number(call('calculateIndividualScore', c)) || 0;
    const locked = (c) => (fn('isCreatureRocketLocked') && game.isCreatureRocketLocked(c)) || (fn('isUidInActiveExpeditions') && c.uid != null && game.isUidInActiveExpeditions(c.uid));
    const by = new Map();
    for (const c of [...(game.playerTeam || []), ...(game.storage || []), ...(game.pension || [])]) { if (!c || locked(c)) continue; const b = by.get(c.name); if (!b || pw(c) > pw(b)) by.set(c.name, c); }
    const cands = [...by.values()].sort((a, b) => pw(b) - pw(a)).slice(0, 60);
    const size = Math.max(1, (game.playerTeam || []).filter(Boolean).length);
    let cur = cands.slice(0, size);
    if (!DB.subwayCond) return { ok: cur.length > 0, team: cur, cond: null };
    const ev = (t) => { try { const g2 = Object.create(game); Object.defineProperty(g2, 'playerTeam', { value: t, configurable: true }); return DB.subwayCond(g2) || null; } catch (e) { return null; } };
    const dist = (r) => (!r ? 99 : r.met ? 0 : Number.isFinite(Number(r.current)) && Number.isFinite(Number(r.target)) ? Math.max(1, Math.abs(Number(r.current) - Number(r.target))) : 1);
    const sc = (t) => t.reduce((s, c) => s + pw(c), 0);
    let r = ev(cur), d = dist(r);
    // 1) Atteindre la condition : meilleur échange ou retrait (équipe réduite), à égalité le plus puissant.
    for (let pass = 0; pass < 8 && d > 0; pass++) {
      let best = null;
      const consider = (t) => { const r2 = ev(t), d2 = dist(r2); if (d2 < d && (!best || d2 < best.d || (d2 === best.d && sc(t) > best.s))) best = { t, r: r2, d: d2, s: sc(t) }; };
      for (let i = 0; i < cur.length; i++) {
        for (const c of cands) { if (cur.includes(c)) continue; const t = cur.slice(); t[i] = c; consider(t); }
        if (cur.length > 1) consider(cur.filter((_, j) => j !== i));
      }
      if (!best) break;
      cur = best.t; r = best.r; d = best.d;
    }
    if (d > 0) return { ok: false, team: cur, cond: r };
    // 2) Puissance, la condition restant remplie : compléter l'équipe puis améliorer membre par membre.
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const c of cands) { if (cur.length >= size) break; if (cur.includes(c)) continue; const t = [...cur, c], r2 = ev(t); if (r2 && r2.met) { cur = t; r = r2; moved = true; } }
      for (let i = 0; i < cur.length; i++) for (const c of cands) {
        if (cur.includes(c) || pw(c) <= pw(cur[i])) continue;
        const t = cur.slice(); t[i] = c; const r2 = ev(t);
        if (r2 && r2.met) { cur = t; r = r2; moved = true; }
      }
      if (!moved) break;
    }
    return { ok: true, team: cur, cond: r };
  }
  function applyTeamExact(t) {
    for (const c of t) {
      const team = game.playerTeam || [];
      if (team.includes(c)) continue;
      const zone = (game.storage || []).includes(c) ? 'storage' : (game.pension || []).includes(c) ? 'pension' : null;
      if (!zone) continue;
      const si = game[zone].indexOf(c), ti = team.findIndex((x) => x && !t.includes(x));
      if (ti >= 0) call('swapCreatures', { src: 'team', i: ti }, { zone, i: si });
      else if (zone === 'storage') call('moveToTeam', si);
    }
    for (let i = (game.playerTeam || []).length - 1; i >= 0; i--) {
      const x = game.playerTeam[i];
      if (x && !t.includes(x) && game.playerTeam.length > 1) call('moveToStorage', i);
    }
    const now = game.playerTeam || [];
    return t.every((c) => now.includes(c));
  }
  function execSubway(e) {
    const ss = game.subwayState || {};
    if (ss.isActive) { e.launched = true; return ''; }
    if (e.launched) {
      const q = (game.quests || []).find((x) => x && String(x.id) === e.qid);
      if (!q || q.completed) { e.done = 'gagné : wagon terminé'; return ''; }
      e.done = 'wagon perdu (la quête repart à 0/7)';
      block('q:' + e.id, 30, 120);
      return '';
    }
    if (game.towerState?.isActive || game.arenaState?.active || game.gymTrainerState?.active || call('isTeamRosterEditLocked')) return '';
    const p = subwayTeam();
    if (!p.ok) { e.done = 'aucune équipe ne remplit la condition du jour' + (p.cond?.description ? ' (' + p.cond.description + ')' : ''); block('q:' + e.id, 60, 240); return ''; }
    const placed = applyTeamExact(p.team);
    call('startSubwayRun');
    if (game.subwayState?.isActive) {
      e.launched = true;
      e.why = [...(e.why || []).slice(0, 2), 'condition du jour : ' + (p.cond?.label || 'inconnue') + (p.cond?.description ? ' — ' + p.cond.description : '')];
      return 'Battle Subway lancé : ' + p.team.map((c) => pkName(c.name) + ' niv. ' + c.level).join(', ');
    }
    e.done = placed ? 'départ refusé par le jeu (condition du jour ou tickets)' : 'équipe du wagon pas mise en place';
    block('q:' + e.id, 30, 240);
    return '';
  }
  function execArena(e) {
    const a = nextArena(regionBadgeCount(curRegion()));
    if (!a || a.id !== e.aId) { e.done = 'arène plus d\'actualité'; return ''; }
    if (game.arenaState?.active) return '';
    // Équipe alignée sur le champion par la tâche Équipe avant de lancer (jamais un essai à vide).
    const plan = TASKS.team?.st?.plan;
    const prepared = !S.tasks.team || (plan && plan.arene === a.id && plan.t >= (e.prepAt || 0));
    if (!prepared) {
      if (!e.prepAt) e.prepAt = Date.now();
      if (Date.now() - e.prepAt > 3 * MIN) e.prepAt = Date.now();
      oppMemo.t = 0; last.team = 0;
      try { TASKS.team.run(); } catch (er) {}
      return '';
    }
    {
      // Défaite sans coût : quand le meilleur essai a dépassé 50 %, la même équipe peut retenter après 10 min (au lieu de 30).
      const winMin = fl(bestRef(BR().arena?.[a.id])?.frac) >= 0.5 ? 10 : 30;
      const recent = arenaLosses(a.id).filter((h) => Date.now() - h.at < winMin * MIN);
      const uids = (game.playerTeam || []).filter(Boolean).map((c) => c.uid);
      const same = !resoArenaState() && recent.some((h) => h.uids.length === uids.length && uids.every((u) => h.uids.includes(u)));
      if (same || recent.length >= 3) {
        block('q:' + e.id, same ? 10 : 30, 120);
        e.done = same ? 'équipe identique à une équipe déjà battue il y a moins de ' + winMin + ' min : pas de nouvel essai' : '3 défaites en ' + winMin + ' min : pause, renforcement';
        return arenaName(a) + ' : ' + e.done;
      }
    }
    autoSwitchHold(false);
    try { const bo = TASKS.boosts?.fireAll?.(); if (bo) log('Boosts pour l\'arène : ' + bo); } catch (er) {}
    // Équipe du meilleur essai : même Pokémon en tête que ce jour-là (le modèle de match-up ne sait pas départager ici).
    {
      const bb = !resoArenaState() && bestTeam(a.id) ? bestRef(BR().arena?.[a.id]) : null, lead = bb && (bb.uids || [])[0];
      const li = lead ? (game.playerTeam || []).findIndex((c) => c && String(c.uid) === String(lead)) : -1;
      if (li > 0 && fn('reorderTeam')) { try { game.reorderTeam(li, 0); } catch (er) {} }
      else if (li < 0) strongestFirst();
    }
    const r = call('startArena', a.id, a.zone ?? undefined);
    if (r === false || !game.arenaState?.active) { e.done = 'refusée par le jeu'; block('q:' + e.id, 2, 10); return 'Arène ' + a.id + ' refusée par le jeu'; }
    e.launched = true;
    try { const LL = BR().arena[a.id] || (BR().arena[a.id] = { tries: 0 }); LL.rpw = resoPwNow(); LL.freeRetryAt = Date.now(); LL.prRaw = 0; arenaForecast(a.id); LL.lastPred = fl(LL.prRaw) || 0; } catch (er) {}
    return 'Défi lancé : ' + arenaName(a) + ' (équipe : ' + (game.playerTeam || []).filter(Boolean).map((c) => pkName(c.name)).join(', ') + ')';
  }
  function execRival(e) {
    const z = e.z;
    if (curZone() !== z) return goZone(z);
    if (rivalFight()) { e.fighting = true; return ''; }
    if (e.fighting) {
      e.fighting = false;
      if (rivalDefeated(z)) { e.done = 'battu'; return 'Rival de la zone ' + z + ' battu !'; }
      const m = block('r:' + z, 15, 120);
      e.done = 'défaite, nouvel essai dans ' + m + ' min';
      return 'Rival de la zone ' + z + ' : défaite';
    }
    const info = call('getRivalZoneInfoForCurrentZone');
    if (!info || info.available === false) { block('r:' + z, 10, 60); e.done = 'rival absent'; return ''; }
    autoSwitchHold(false);
    strongestFirst();
    call('startRivalZoneBattle', z);
    if (rivalFight()) { e.fighting = true; try { const b = BR(); (b.rpw || (b.rpw = {}))['r:' + z] = resoPwNow(); } catch (er) {} return 'Rival défié en zone ' + z; }
    block('r:' + z, 2, 10);
    e.done = 'défi refusé';
    return '';
  }
  // Message du rival « Défier » (une fois) : accepté s'il ne gâche rien.
  function rivalToast() {
    const rs = game.rivalState || {};
    if (rs.disabled) return '';
    const btn = document.querySelector('.toast-rival .rival-challenge-btn');
    if (btn && btn.offsetParent !== null && !rs.challengeUsed && !rs.loseSpamActive && !inSpecialMode() && !rivalFight()) {
      strongestFirst(false);
      btn.click();
      return 'Rival : défi accepté depuis son message';
    }
    return '';
  }
  // Après un engagement perdu en zone d'arène (défaite), le jeu nous y laisse : la prochaine exécution nous ramène.
  // Trop de défaites dans une zone de farm : on la met de côté (10 min, doublé) et on réévalue.
  let lossMemo = { z: 0, w: 0, l: 0 };
  // Dresseurs d'arène : l'équipe est alignée sur la zone dès l'arrivée (la tâche Équipe ne passe que toutes les 2 min),
  // et les défaites d'avant l'alignement ne comptent pas pour le garde-fou.
  function execTrainers(e) {
    const align = () => {
      e.teamAt = Date.now();
      oppMemo.t = 0; last.team = 0;
      try { TASKS.team.run(); } catch (er) {}
      lossMemo = { z: 0, w: 0, l: 0 };
    };
    if (curZone() !== e.z) {
      const r = goZone(e.z);
      if (curZone() === e.z) align();
      return r;
    }
    if (!e.teamAt) align();
    return '';
  }
  function lossGuard() {
    const cz = curZone(), wl = winsLosses();
    if (lossMemo.z !== cz) { lossMemo = { z: cz, w: wl.w, l: wl.l }; return ''; }
    const dw = wl.w - lossMemo.w, dl = wl.l - lossMemo.l;
    if (dl >= 4 && dl > dw && !mastered(cz)) {
      const m = block('z:' + cz, 10, 120);
      lossMemo = { z: 0, w: 0, l: 0 };
      const e = BR().eng;
      if (e && e.z === cz) e.done = 'trop de défaites (zone mise de côté ' + m + ' min)';
      OPT.t = 0;
      return 'Zone ' + cz + ' : trop de défaites, mise de côté ' + m + ' min';
    }
    if (dw + dl > 200) lossMemo = { z: cz, w: wl.w, l: wl.l };
    return '';
  }
  // Zone frontière (utile au radar : ne cibler que la maîtrise quand on y est).
  const BRAIN = { get gate() { const e = BR().eng; return e && e.kind === 'frontiere' ? e.z : 0; } };

  // Mission de la Team Rocket : une seule à la fois, non abandonnable ; la suivante n'arrive qu'après celle-ci.
  function isRocketQ(q) { return !!q && (q.questType === 'TEAM_ROCKET' || String(q.id).startsWith('rocket_')); }
  // Quêtes de capture « qualité » : le jeu garde, stat par stat, le meilleur IV des captures faites PENDANT la quête
  // (dans la zone demandée). Une capture n'est utile que si elle relève une de ces stats (ou apporte le 31 demandé).
  const minKey = (k) => 'min' + k.charAt(0).toUpperCase() + k.slice(1);
  function ivRule(r) {
    if (!r) return null;
    const pct = num(r.minIvPercent), any = num(r.minAnyIvStat), per = IVK.filter((k) => num(r[minKey(k)]) > 0);
    return pct > 0 || any > 0 || per.length ? { pct, any, per } : null;
  }
  function ivFilter(r, best) {
    const R = ivRule(r);
    if (!R) return undefined;
    const b = best || {};
    return (e) => {
      if (!e) return false;
      if (R.any > 0 && IVK.some((k) => num(e[k]) >= R.any)) return true;
      if (R.pct > 0 && IVK.some((k) => num(e[k]) > num(b[k]))) return true;
      return R.per.some((k) => num(b[k]) < num(r[minKey(k)]) && num(e[k]) > num(b[k]));
    };
  }
  function ivQuality(r, best) {
    const R = ivRule(r);
    if (!R) return '';
    const b = best || {}, sum = IVK.reduce((a, k) => a + num(b[k]), 0), pct = Math.round(sum / 186 * 1000) / 10;
    const parts = [];
    if (R.pct > 0) parts.push('IV cumulés des captures ' + pct + ' % / ' + R.pct + ' % requis');
    if (R.any > 0) parts.push('meilleur IV ' + Math.max(0, ...IVK.map((k) => num(b[k]))) + ' / ' + R.any + ' requis');
    const FR = { ivHP: 'PV', ivAttack: 'Atq', ivDefense: 'Déf', ivSpAttack: 'Atq. Spé', ivSpDefense: 'Déf. Spé', ivSpeed: 'Vit' };
    for (const k of R.per) parts.push(FR[k] + ' ' + num(b[k]) + '/' + num(r[minKey(k)]));
    return parts.join(', ');
  }
  // ---------- Fenêtres et notifications : moteur événementiel ----------
  // Le jeu ouvre des fenêtres (dialogues du Prof Chen, fin de quête, Pokémon Obscur, œufs, déblocages, capture…) et des
  // notifications. Un observateur du DOM les voit apparaître : elles sont traitées en ≈ 0,2 s au lieu d'attendre le cycle
  // des tâches. Trois familles :
  //   · informations / récompenses → validées tout de suite (bouton principal, jamais un lien externe) ;
  //   · fenêtres de choix (nature, objet, CT, prestige…) → laissées aux tâches qui les ouvrent, fermées si oubliées ;
  //   · fenêtres ouvertes par toi → jamais touchées tant que tu es actif (15 s sans clic).
  const POP = { hist: [], unknown: [], seen: new WeakMap(), tries: new WeakMap(), userMade: new WeakSet(), obs: null, timer: 0, lastScan: 0,
    nar: null, cap: { enemy: null, at: 0, lastThrow: 0, stale: 0 }, lastClaim: 0, n: 0, open: new Set() };
  const POP_NEVER = new Set(['captureModal', 'multiTabLockOverlay', 'multiTabLockBanner', 'saveSlotBootModal', 'saveManagerModal', 'relicModal',
    'subwayStationModal', 'narrativeOverlay', 'starterModal', 'pt-companion', 'pt-autopilot', 'dpsLiveOverlay', 'battleZoneMasteredBanner', 'toastContainer', 'toastContainerLeft']);
  // Fenêtres de choix : ouvertes par une tâche du companion (ou par toi) ; on ne les ferme que si elles restent oubliées.
  const POP_CHOICE = new Set(['creatureSelectModal', 'evolutionChoiceOverlay', 'itemSelectOverlay', 'naturePickerModal', 'forgetMoveModal', 'teachCTModal',
    'pickCreatureForCTModal', 'prismIvConfirmModal', 'talentActionModal', 'prestigeConfirmModal', 'bulkPrestigeModal', 'autoPrestigeOverlay',
    'dynamaxUpgradeModal', 'confirmDeleteExpeditionModal', 'confirmMoveAllPensionToStorageModal', 'loadoutManagerModal', 'pensionOptimizationModal',
    'rocketCasinoOverlay', 'rocketContractSelectOverlay', 'studioConfirmDialog', 'chooseEggModal', 'talentChoiceModal']);
  // Informations et récompenses : rien à décider, on valide.
  const POP_AUTO = new Set(['offlineModal', 'eliteFourVictoryModal', 'towerCompletionModal', 'dailyLoginModal', 'subwayCompletionModal',
    'rocketShadowRewardModal', 'eggHatchModal', 'evolutionModal', 'megaStoneUnlockOverlay', 'ultimateSlotUnlockOverlay', 'masteryFeatureIntroOverlay',
    'gameConceptModal', 'whatsNewModal', 'tierListVoteModal', 'collectionBonusModal', 'questCompletionModal', 'autoEggHatchMiniModal']);
  const popVis = (e) => {
    if (!e || !e.isConnected) return false;
    const r = e.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(e);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  };
  const popTxt = (e, sel) => ((sel ? e.querySelector(sel) : e)?.textContent || '').replace(/\s+/g, ' ').trim();
  const popLabel = (b) => popTxt(b).slice(0, 40);
  const popName = (m) => m.id || String(m.className).split(' ')[0] || m.tagName.toLowerCase();
  function popRecord(kind, name, detail, action) {
    POP.hist.unshift({ t: Date.now(), kind, name, detail: String(detail || '').slice(0, 160), action: String(action || '').slice(0, 60) });
    if (POP.hist.length > 80) POP.hist.length = 80;
    POP.n++;
  }
  // Ce que montre la fenêtre, en une ligne (pour l'historique).
  function popDescribe(m) {
    if (m.id === 'rocketShadowRewardModal') {
      return 'Pokémon Obscur obtenu : ' + popTxt(m, '.rocket-shadow-name') + ' (' + popTxt(m, '.rocket-shadow-rarity-badge').replace(/★/g, '').trim().toLowerCase() + ')';
    }
    // Évolution : « Fusion évolutive ! Axoloto a été absorbé par Maraiste. +1 Éclats » (le texte est dans la boîte de dialogue).
    if (m.id === 'evolutionModal') return [...m.querySelectorAll('.evolution-dialog-text')].map((x) => popTxt(x)).filter(Boolean).join(' ').slice(0, 140) || 'Évolution';
    const h = popTxt(m, 'h2') || popTxt(m, 'h3') || popTxt(m, '.stats-header') || popTxt(m, '[class*="title"]') || popTxt(m).slice(0, 100);
    return h.slice(0, 120);
  }
  // Bouton à cliquer : jamais un lien externe (wiki, Discord…), jamais un « refuser / supprimer ».
  const POP_BAD = /wiki|discord|http|open(?!.*close)|share|link|refuse|delete|supprim|abandon|reset|prestige(?!.*close)/i;
  function popButtons(m) {
    return [...m.querySelectorAll('button, [data-action]')].filter((b) => b !== m && popVis(b) && !b.disabled && b.tagName !== 'A' &&
      b.getAttribute('data-action') !== 'stopPropagation' && !b.hasAttribute('data-action-stop'));
  }
  function popPrimary(btns) {
    const da = (b) => b.getAttribute('data-action') || '';
    const ok = (b) => !POP_BAD.test(da(b) + ' ' + popLabel(b));
    return btns.find((b) => ok(b) && /claim|collect|récup|recup/i.test(da(b) + ' ' + b.id + ' ' + b.className + ' ' + popLabel(b))) ||
      btns.find((b) => ok(b) && /^(ok|continuer|valider|compris|c'est parti|récupérer|tout récupérer|super|génial|merci|parfait|d'accord|let's go|got it|continue)/i.test(popLabel(b))) ||
      btns.find((b) => ok(b) && /^(confirm|continue|accept|ok|dismiss)/i.test(da(b)));
  }
  function popClose(m, btns) {
    return btns.find((b) => /^(close|hide|dismiss|cancel)/i.test(b.getAttribute('data-action') || '')) ||
      [...m.querySelectorAll('.stats-close, .js-close-modal, .modal-close, .close-btn, [aria-label*="ermer"], [aria-label*="lose"]')].find((b) => popVis(b)) ||
      btns.find((b) => /^[×✕✖xX]$|^fermer$|^annuler$|^plus tard$|^close$|^later$/i.test(popLabel(b)));
  }
  const userIdle = () => Date.now() - lastUserInput >= S.userIdleMs;

  // 1) Capture : lancer dès que la fenêtre est prête, puis dès que l'animation du lancer précédent est finie.
  function popCapture() {
    const m = document.getElementById('captureModal');
    if (!m || !m.classList.contains('show')) { POP.cap.stale = 0; return ''; }
    // Fenêtre de capture restée affichée alors que le combat a repris : fermée au bout de 5 s.
    if (game.combatState !== 'capture') {
      const c = POP.cap;
      if (!c.stale) { c.stale = Date.now(); popSchedule(5100); return ''; }
      if (Date.now() - c.stale > 5000) { c.stale = 0; try { W.__closeCaptureModal ? W.__closeCaptureModal() : m.classList.remove('show'); } catch (e) {} return 'Fenêtre de capture orpheline fermée'; }
      return '';
    }
    POP.cap.stale = 0;
    if (!S.tasks.capture) return '';
    const btns = [...m.querySelectorAll('[data-action="tryCapture"]')];
    if (!btns.length) return '';
    const now = Date.now(), c = POP.cap;
    if (c.enemy !== game.currentEnemy) { c.enemy = game.currentEnemy; c.at = now; c.lastThrow = 0; }
    if (now - c.at < 150) { popSchedule(160); return ''; }
    // Lancer en cours : la Ball (.flying-ball) vole, rebondit, tremble (≈ 0,9 s par secousse) puis se brise ou se verrouille.
    // Dès qu'elle a disparu, le lancer suivant est possible (vérifié : relance 0,1 s après la fin de l'animation).
    if (m.querySelector('.flying-ball') && now - c.lastThrow < 8000) { popSchedule(200); return ''; }
    if (c.lastThrow && now - c.lastThrow < 300) { popSchedule(310); return ''; }
    const r = TASKS.capture.throwBall();
    c.lastThrow = now;
    popSchedule(400);
    return r || '';
  }
  // 2) Dialogues du Prof Chen (quêtes d'histoire, missions Rocket, « Mission accomplie », intros) : page suivante tout de suite.
  function popNarrative() {
    const nar = document.querySelector('#narrativeOverlay.narrative-open');
    if (!nar || !popVis(nar)) { POP.nar = null; return ''; }
    const now = Date.now();
    const title = popTxt(nar, '#narrativeTitle') || popTxt(nar, '#narrativeSpeaker');
    const key = title + '|' + popTxt(nar, '#narrativeText').slice(0, 120) + '|' + popTxt(nar, '#narrativeActionsContainer');
    let st = POP.nar;
    if (!st || st.key !== key) {
      const fresh = !st || st.title !== title;
      st = POP.nar = { key, title, at: now, n: 0, user: now - lastUserInput < 1500, pages: fresh ? 1 : (st.pages || 1) + 1 };
      if (fresh) popRecord('dialogue', title || 'Dialogue', popTxt(nar, '#narrativeText').slice(0, 140), '');
    }
    // Ouvert juste après un de tes clics : 2,5 s pour lire ; sinon 0,2 s (le temps que la page s'affiche).
    if (now - st.at < (st.user ? 2500 : 200)) { popSchedule(st.user ? 600 : 220); return ''; }
    if (st.n >= 6) { const skip = nar.querySelector('#narrativeSkipBtn'); if (skip && popVis(skip)) { skip.click(); return 'Dialogue « ' + title.slice(0, 50) + ' » passé (bloqué)'; } return ''; }
    st.n++;
    const box = nar.querySelector('#narrativeActionsContainer');
    const btn = box && (box.querySelector('.narrative-primary-cta') || box.querySelector('.narrative-continue-btn') || box.querySelector('.narrative-next-btn') || box.querySelector('button'));
    if (btn && popVis(btn)) { btn.click(); popSchedule(220); return S.verbose ? 'Dialogue « ' + title.slice(0, 50) + ' » → ' + popLabel(btn) : ''; }
    const starter = nar.querySelector('#narrativeExtraContainer .narrative-starter-btn');
    if (starter && popVis(starter)) { starter.click(); popRecord('choix', title, popLabel(starter), 'premier choix'); return 'Choix proposé : ' + popLabel(starter) + ' (premier choix)'; }
    const skip = nar.querySelector('#narrativeSkipBtn');
    if (skip && popVis(skip)) { skip.click(); return 'Dialogue « ' + title.slice(0, 50) + ' » passé'; }
    return '';
  }
  // 3) Toutes les autres fenêtres, de la plus haute à la plus basse : une action par passage.
  const POP_SEL = '.modal.show, .modal-overlay.show, .stats-modal.show:not(.relic-modal-passive), .quest-completion-modal.show, .choice-modal.show, ' +
    '.compact-popup.show, .js-modal-overlay.show, dialog[open], body > [id$="Overlay"], body > [role="dialog"][aria-modal="true"]';
  function popWindows() {
    const now = Date.now();
    const st = document.getElementById('starterModal');
    if (st && st.classList.contains('show') && popVis(st)) {
      const b = st.querySelector('.narrative-starter-btn, [data-action="selectStarter"]');
      if (b) { b.click(); popRecord('choix', 'Starter', popLabel(b), 'premier choix'); return 'Starter choisi : ' + popLabel(b) + ' (premier choix)'; }
    }
    const list = [...document.querySelectorAll(POP_SEL)].filter((m) => !POP_NEVER.has(m.id) && !m.closest('#saveSlotBootModal, #saveManagerModal, .save-slot-boot-modal, #pt-companion') && popVis(m))
      .sort((a, b) => (Number(getComputedStyle(b).zIndex) || 0) - (Number(getComputedStyle(a).zIndex) || 0));
    // Le jeu réutilise les mêmes fenêtres (Pokémon Obscur, évolution, œuf…) : il les cache puis les réaffiche.
    // Dès qu'une fenêtre n'est plus visible, son historique (première vue, tentatives) repart de zéro.
    const vis = new Set(list);
    for (const m of POP.open || []) if (!vis.has(m)) { POP.seen.delete(m); POP.tries.delete(m); POP.userMade.delete(m); }
    POP.open = vis;
    for (const m of list) {
      if (m.id === 'creatureSelectModal' && S.tasks.expeditionLaunch) continue;
      if (!POP.seen.has(m)) { POP.seen.set(m, now); if (now - lastUserInput < 1500) POP.userMade.add(m); }
      const age = now - POP.seen.get(m), mine = POP.userMade.has(m), name = popName(m);
      const auto = POP_AUTO.has(m.id) || m.classList.contains('quest-completion-modal') || /egg-hatch|evolution-modal|unlock-modal|feature-intro/i.test(String(m.className));
      const choice = POP_CHOICE.has(m.id);
      // Délai avant d'agir : information 0,25 s (2,5 s si tu viens de l'ouvrir) · choix oublié 30 s · le reste 3 s (si tu l'as ouvert : 15 s sans clic).
      const wait = auto ? (mine ? 2500 : 250) : choice ? 30000 : 3000;
      if (age < wait) { popSchedule(Math.min(wait - age + 30, 1000)); continue; }
      if (!auto && mine && !userIdle()) continue;
      if (choice && !userIdle()) continue;
      const n = (POP.tries.get(m) || 0) + 1; POP.tries.set(m, n);
      const btns = popButtons(m);
      const desc = n === 1 ? popDescribe(m) : '';
      if (auto) {
        if (m.id === 'dailyLoginModal' && n === 1) call('claimDailyLoginReward');
        const p = popPrimary(btns);
        if (p && n <= 2) { p.click(); popRecord(m.id === 'rocketShadowRewardModal' ? 'obscur' : 'récompense', name, desc, popLabel(p) || p.getAttribute('data-action')); popSchedule(250); return 'Fenêtre ' + (desc || name) + ' → ' + (popLabel(p) || 'validée'); }
      }
      const c = popClose(m, btns);
      if (c && n <= 3) { c.click(); if (n === 1) popRecord(auto ? 'information' : choice ? 'choix oublié' : 'fenêtre', name, desc, 'fermée'); popSchedule(250); return 'Fenêtre ' + (desc || name) + ' fermée'; }
      const fnName = 'close' + name.charAt(0).toUpperCase() + name.slice(1);
      if (n <= 4 && fn(fnName)) { call(fnName); popSchedule(250); return 'Fenêtre ' + name + ' fermée (' + fnName + ')'; }
      if (n <= 5) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); popSchedule(300); continue; }
      if (n === 6) {
        m.classList.remove('show');
        // Fenêtre inconnue : gardée pour le diagnostic (structure, boutons) afin d'écrire son traitement.
        POP.unknown.unshift({ t: new Date().toISOString(), id: m.id, cls: String(m.className).slice(0, 120), titre: popDescribe(m), boutons: btns.map((b) => (b.getAttribute('data-action') || '') + '|' + popLabel(b)).slice(0, 8) });
        if (POP.unknown.length > 15) POP.unknown.length = 15;
        popRecord('inconnue', name, desc, 'masquée');
        return 'Fenêtre ' + name + ' masquée de force (inconnue : visible dans le diagnostic)';
      }
    }
    return '';
  }
  // 4) Notifications : celles qui restent affichées pour toujours (chromatique, succès, obscur…) sont notées puis retirées après 6 s.
  function popToasts() {
    const now = Date.now();
    for (const t of document.querySelectorAll('#toastContainer .toast, #toastContainerLeft .toast')) {
      if (t.dataset.removing === 'true' || t.classList.contains('toast-rival')) continue;
      if (!POP.seen.has(t)) {
        POP.seen.set(t, now);
        const type = (String(t.className).match(/toast-(shiny|shadow|legendary|achievement|warning|christmas|success|error)/) || [])[1];
        if (t.dataset.permanent === '1' || /shiny|shadow|legendary|achievement|christmas/.test(type || '') || (type === 'warning' && /rocket|mission|quête/i.test(popTxt(t))))
          popRecord('notification', popTxt(t, '.toast-title') || type || 'notification', popTxt(t, '.toast-message'), '');
      }
      if (t.dataset.permanent === '1' && now - POP.seen.get(t) > 6000) {
        const x = t.querySelector('.toast-close');
        if (x) x.click(); else if (W.toast && typeof W.toast.remove === 'function') W.toast.remove(t);
      } else if (t.dataset.permanent === '1') popSchedule(6100 - (now - POP.seen.get(t)));
    }
  }
  // 5) Quête terminée : récompense réclamée tout de suite (le dialogue qui suit est traité au passage suivant).
  function popClaim() {
    if (!S.tasks.quests || Date.now() - POP.lastClaim < 800 || busy()) return '';
    const q = (game.quests || []).find((x) => x && x.accepted && x.completed && !x.claimed);
    if (!q) return '';
    POP.lastClaim = Date.now();
    call('claimQuestReward', q.id);
    popSchedule(250);
    return q.claimed ? 'Quête « ' + (q.title || q.id) + ' » : récompense récupérée' : '';
  }
  function popScan() {
    POP.timer = 0;
    if (!game || !S.running || !S.tasks.modals) return '';
    POP.lastScan = Date.now();
    let r = '';
    try {
      r = bbRun('fenetres', () => popCapture() || popNarrative() || popWindows() || popClaim() || '');
      popToasts();
    } catch (e) {
      errLog.unshift({ t: new Date().toISOString(), tache: 'fenetres', msg: String(e && e.message), stack: String(e && e.stack).slice(0, 600) });
      if (errLog.length > 50) errLog.pop();
    }
    if (r) { log(r); TASKS.modals.lastMsg = r; TASKS.modals.lastAt = Date.now(); }
    return r;
  }
  function popSchedule(ms) {
    const at = Date.now() + Math.max(0, ms | 0);
    if (POP.timer && POP.timerAt <= at) return;
    if (POP.timer) clearTimeout(POP.timer);
    POP.timerAt = at;
    POP.timer = setTimeout(popScan, Math.max(0, ms | 0));
  }
  function popInit() {
    if (POP.obs || !W.MutationObserver || !document.body) return;
    // Le combat modifie le DOM en continu : un passage au plus toutes les 150 ms, sans lire le détail des mutations.
    POP.obs = new W.MutationObserver(() => { popSchedule(Math.max(0, 150 - (Date.now() - POP.lastScan))); });
    POP.obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open', 'style'] });
    popSchedule(100);
  }

  const TASKS = {
    cerveau: {
      label: 'Cerveau : choisit où jouer (arène, histoire, rivaux, missions, maîtrise, farm), s\'engage, explique et réajuste', every: 5000,
      run() {
        hookDamage();
        zoneRateTick();
        const out = [];
        const lg = lossGuard(); if (lg) out.push(lg);
        // 3.6.2 — Battle Subway : arrêt en station (4/7) → on repart (sinon la run reste figée en attente).
        if (game.subwayState?.isActive) {
          const e = BR().eng; if (e && e.kind === 'subway') e.launched = true;
          if (game.subwayState.atStation && fn('continueSubwayFromStation')) { try { game.continueSubwayFromStation(); out.push('Battle Subway : station 4/7, on repart'); } catch (er) {} }
          return out.join(' · ');
        }
        if (game.arenaState?.active || game.towerState?.isActive || game.subwayState?.isActive || game.championsTowerState?.isActive || game.dynamaxCombat?.active) return out.join(' · ');
        // Combat de rival (ou menace de la ferme) en cours : on attend. Les dresseurs d'une zone d'arène, eux, n'empêchent pas de partir.
        const gts = game.gymTrainerState;
        if (gts?.active && !gts.isFarmThreat && game.combatState === 'waiting') {
          const sig = (gts.trainerName || '') + '|' + (game.currentEnemy?.name || '') + '|' + num(game.currentEnemy?.currentHp);
          const st8 = this.st || (this.st = {}), W8 = st8.w8 || (st8.w8 = { sig: '', at: 0 });
          if (W8.sig !== sig) { W8.sig = sig; W8.at = Date.now(); }
          else if (Date.now() - W8.at > 60000) {
            W8.at = Date.now();
            const z = curZone();
            try { game.changeZone(z); } catch (e) {}
            if (!game.gymTrainerState?.active) { const e = BR().eng; if (e && e.kind === 'rival') e.done = 'combat figé, abandonné'; return 'Combat de ' + (gts.trainerName || 'dresseur') + ' figé depuis 60 s : abandonné (zone ' + z + ' rechargée)'; }
          }
        } else if (this.st && this.st.w8) this.st.w8.sig = '';
        if (rivalFight() || (gts?.active && gts.isFarmThreat) || game.rivalState?.loseSpamActive) { const e = BR().eng; if (e && e.kind === 'rival' && rivalFight()) e.fighting = true; return out.join(' · '); }
        const rt = rivalToast(); if (rt) return rt;
        const d = decide(); if (d) out.push(d);
        const x = execEng(); if (x) out.push(x);
        return out.join(' · ');
      },
    },
    arenaWatch: {
      label: 'Arène en direct : dégâts mesurés, impasse détectée (adversaire qui se soigne plus vite qu\'on ne frappe), apprentissage', every: 1000,
      run() { hookDamage(); return arenaWatch(); },
    },
    towerQuickClear: {
      label: 'Quick Clear de la Tour : utilise un ticket quand il y en a (désactivé par défaut, tu le gères)', every: 10 * MIN,
      run() {
        if (busy() || !fn('quickClearTower') || num(game.towerQuickClearTickets) < 1) return '';
        const t0 = num(game.towerQuickClearTickets);
        try { game.quickClearTower(); } catch (e) { return ''; }
        return num(game.towerQuickClearTickets) < t0 ? 'Tour : Quick Clear utilisé (reste ' + num(game.towerQuickClearTickets) + ' ticket(s))' : '';
      },
    },
    modals: {
      label: 'Fenêtres et notifications : dialogues, fins de quête, Pokémon Obscur, œufs, déblocages et captures traités dès leur apparition (≈ 0,2 s)', every: 1000,
      run() {
        popInit();
        // Filet de sécurité : l'observateur déclenche normalement les passages ; on en force un si rien n'est passé depuis 1,5 s.
        if (Date.now() - POP.lastScan > 1500) popScan();
        return '';
      },
    },
    offlineReport: {
      label: 'Valider le rapport hors ligne', every: 2000,
      run() {
        const m = document.getElementById('offlineModal');
        const b = document.getElementById('offlineClaimBtn');
        if (m && m.classList.contains('show') && b && !b.disabled) { b.click(); return 'Rapport hors ligne récupéré'; }
      },
    },
    autoFight: {
      label: 'Combat auto + attaques optimales', every: 5000,
      run() {
        const out = [];
        if (uf().autoMode && !game.autoSelectEnabled) { call('toggleAutoMaster'); out.push('combat auto activé'); }
        if (uf().autoMode && !uf().autoFightAdvanced && game.optimalMoveSelection === false && fn('toggleOptimalMoveSelection')) {
          call('toggleOptimalMoveSelection'); out.push('attaques optimales activées');
        }
        // « Mode XP » du Combat Auto Avancé : priorité aux Pokémon qui peuvent encore monter. Activé une seule fois :
        // si tu le décoches ensuite dans le jeu, le script respecte ton choix.
        const ao = game.autoFightAdvancedOptions;
        if (uf().autoFightAdvanced && ao && typeof ao === 'object' && !S.xpModeApplied) {
          if (ao.preferXpEligible !== true) {
            ao.preferXpEligible = true;
            try { game.syncAutoAdvancedPresetUI?.(); } catch (e) {}
            try { game.saveGame?.(); } catch (e) {}
            out.push('« Mode XP » du Combat Auto Avancé activé');
          }
          S.xpModeApplied = true; save();
        }
        return out.join(', ');
      },
    },
    quests: {
      label: 'Quêtes : accepter, récupérer, libérer le tableau (10 max) des quêtes impossibles, objets utiles aux quêtes', every: 4000,
      run() {
        const out = [];
        for (const q of (game.quests || []).slice()) {
          if (!q || !q.id) continue;
          // claimQuestReward ne vérifie pas l'état : on ne l'appelle que sur une quête terminée
          if (q.accepted && q.completed && !q.claimed) { call('claimQuestReward', q.id); out.push('quête ' + q.id); }
        }
        // Tableau des quêtes classiques limité à 10 : une quête impossible bloque l'arrivée de nouvelles.
        const VIT = ['pv_plus', 'proteine', 'fer', 'calcium', 'zinc', 'carbos'].reduce((a, k) => a + num(game.items?.[k]), 0);
        const isClassic = (q) => q.questType !== 'STORY' && q.questType !== 'TEAM_ROCKET' && !String(q.id).startsWith('story_') && !String(q.id).startsWith('rocket_');
        const classic = (game.quests || []).filter((q) => q && isClassic(q)).length;
        const prog = S.qProg || (S.qProg = {});
        const now = Date.now();
        const needOf = (q) => captureNeeds().find((n) => n.q === q);
        const hopeless = (q) => {
          const left = num(q.target) - num(q.current);
          if (q.trackingKey === 'vitaminUsed') return left > VIT && num(game.permanentBoosts?.tower_item_drop_chance) === 0 ? 'vitamines : ' + VIT + ' dans le sac pour ' + left + ' à utiliser, aucune source' : '';
          if (q.special === 'monotype' && !monoOk(q)) return 'aucun Pokémon ne connaît d\'attaque de type ' + (q.specialParams?.requiredType || '?');
          const n = q.accepted && needOf(q);
          if (n && zoneForNeed(n) === -1) return 'aucune zone ouverte ne contient l\'espèce demandée';
          if ((blocks['q:' + q.id]?.n || 0) >= 3) return 'aucun progrès après 3 tentatives';
          return '';
        };
        for (const q of (game.quests || []).slice()) {
          if (!q || !q.id || q.claimed || q.completed || !isClassic(q)) continue;
          const p = prog[q.id];
          if (!p || p.cur !== num(q.current)) prog[q.id] = { cur: num(q.current), t: now };
          const why = hopeless(q);
          if (!why) continue;
          // On ne libère la place que si le tableau est presque plein et la quête bloquée depuis 30 min (une zone peut s'ouvrir).
          // Nouvelle quête déjà impossible : refusée tout de suite. Quête acceptée : place libérée si le tableau est presque plein
          // et qu'elle n'a pas bougé depuis 30 min (une zone peut s'ouvrir entre-temps).
          if (q.accepted && (classic < 9 || now - prog[q.id].t < 30 * MIN)) continue;
          if (q.accepted && fn('abandonQuest')) {
            call('abandonQuest', q.id);
            const okBtn = document.querySelector('#studioConfirmDialog [data-confirm-ok]');
            if (okBtn) okBtn.click();
            out.push('abandon « ' + (q.title || q.id) + ' » (' + why + ')');
          }
          else if (!q.accepted && fn('refuseQuest')) { call('refuseQuest', q.id); out.push('refus « ' + (q.title || q.id) + ' » (' + why + ')'); }
          delete prog[q.id];
        }
        for (const q of (game.quests || []).slice()) {
          if (q && q.id && !q.accepted && !q.claimed && (q.special !== 'monotype' || monoOk(q))) { call('acceptQuest', q.id); if (q.accepted) out.push('acceptée ' + q.id); }
        }
        // Objets qui servent une quête en cours : Charme Chroma (quête chromatiques), Encens d'errant (quête légendaire).
        const useFor = (tk, item, re) => {
          if (!activeQuests().some((q) => tk.test(q.trackingKey || '')) || num(game.items?.[item]) <= 0 || blocked('use:' + item)) return;
          if ((game.activeBoosts || []).some((b) => b && re.test(JSON.stringify(b)))) return;
          const n0 = num(game.items[item]);
          call('useItem', item, 1);
          if (num(game.items?.[item]) < n0) out.push(item + ' utilisé'); else block('use:' + item, 30, 240);
        };
        useFor(/shin/i, 'shiny_charm_30m', /shiny/i);
        useFor(/legendar/i, 'roamer_incense_30m', /roamer|incense/i);
        if (captureNeeds().some((n) => n.roamer)) useFor(/./, 'roamer_incense_30m', /roamer|incense/i);
        // Événement de Noël : les Pokémon de Noël arrivent comme vagabonds → Encens d'errant tant qu'il manque des espèces.
        const xs = game.christmasQuestState;
        const xmasCollect = xs && Object.keys(xs.progress || {}).filter((k) => /^xmas_collect/.test(k) && !xs.claimed?.[k]);
        if (xs && fn('claimChristmasQuest') && (xmasCollect.length || (!xs.claimed?.xmas_collect_all_4 && (xs.capturedSpecies || []).length < 4)) &&
            num(game.items?.roamer_incense_30m) > 0 && !blocked('use:roamer_incense_30m') && !busy() &&
            !(game.activeBoosts || []).some((b) => b && /roamer|incense/i.test(JSON.stringify(b)))) {
          const n0 = num(game.items.roamer_incense_30m);
          call('useItem', 'roamer_incense_30m', 1);
          if (num(game.items?.roamer_incense_30m) < n0) out.push('Encens d\'errant (Pokémon de Noël : ' + (xmasCollect.length ? xmasCollect.join(', ') : (xs.capturedSpecies || []).length + '/4') + ')'); else block('use:roamer_incense_30m', 30, 240);
        }
        if (out.length) save();
        return out.length ? 'Quêtes : ' + out.join(', ') : '';
      },
    },
    rewards: {
      label: 'Succès, défis hebdo, connexion du jour', every: 30000,
      run() {
        const out = [];
        const r1 = call('claimAllAchievements'); if (r1) out.push('succès');
        const r2 = call('claimAllWeeklyChallenges'); if (r2) out.push(r2 + ' défi(s) hebdo');
        const r3 = call('claimWeeklyCompletionBonus'); if (r3) out.push('bonus hebdo');
        call('claimDailyLoginReward'); // vérifie lui-même qu'une récompense est disponible
        return out.length ? 'Récupéré : ' + out.join(', ') : '';
      },
    },
    christmas: {
      label: 'Événement de Noël (quêtes et paliers)', every: 60000,
      run() {
        const out = [];
        // Toutes les quêtes que le jeu suit, y compris celles des vagues suivantes (ex. xmas_collect_birds le 21/12).
        const xs = game.christmasQuestState || {};
        const ids = new Set(['xmas_first_catch', 'xmas_active_wins', 'xmas_ice_defeats', 'xmas_collect_all_4', ...Object.keys(xs.progress || {}), ...Object.keys(xs.claimed || {})]);
        for (const id of ids) {
          if (xs.claimed?.[id]) continue;
          if (call('claimChristmasQuest', id) === true) out.push(id);
        }
        for (const id of ['xmas_comm_1', 'xmas_comm_2', 'xmas_comm_3', 'xmas_comm_4']) {
          if (call('claimChristmasCommunityMilestone', id) === true) out.push(id);
        }
        return out.length ? 'Noël : ' + out.join(', ') : '';
      },
    },
    expeditions: {
      label: 'Expéditions : relance au niveau optimal, remplacement des missions faibles, tri des missions disponibles', every: 20000,
      st: {},
      run() {
        if (!uf().expeditionsTab) return;
        const now = Date.now();
        const tuned = expTune();
        const act = game.activeExpeditions || [];
        const done = act.map((e, i) => [e, i]).filter(([e]) => e && now >= (e.endTime || 0));
        let n = 0, rot = [];
        if (done.length) {
          // Meilleure mission disponible (valeur par heure avec la meilleure escouade du stockage).
          // Chaque mission disponible ne remplace qu'une seule expédition (la meilleure d'abord).
          const pool = DB.expeds ? (game.availableExpeditions || []).filter(Boolean).map((ex) => { const id = ex.defId ?? ex.expeditionId, d = DB.expeds[id]; return { v: expPlanValue(d, id), name: d?.name || id }; }).sort((a, b) => b.v - a.v) : [];
          const freeSlots = Math.max(0, (num(call('getMaxExpeditionSlots')) || 3) - act.length);
          pool.splice(0, freeSlots); // les emplacements déjà libres prendront d'abord les meilleures
          const quest = activeQuests().some((q) => q.trackingKey === 'expeditionLaunched');
          for (const [e, i] of done.sort((a, b) => b[1] - a[1])) {
            const id = e.expeditionId, d = DB.expeds?.[id];
            const L0 = Math.max(1, num(e.missionMasteryLevel) || 1), snap = fl(e.successRateSnapshot) || 0;
            const S1 = snap > 0 && snap < 1.995 ? snap * EXP_LV[L0][1] : snap >= 1.995 ? 2 * EXP_LV[L0][1] : null;
            const cur = d ? expPlanValue(d, id, S1) : 0;
            if (!quest && d && pool.length && pool[0].v > cur * 1.25 && fn('claimExpedition')) {
              if (call('claimExpedition', i) !== false) { rot.push((d.name || id) + ' → ' + pool.shift().name); continue; }
            }
            if (fn('relaunchExpedition')) { if (call('relaunchExpedition', i)) n++; }
            else { n += num(call('claimAndRelaunchAllExpeditions')); break; }
          }
        }
        // Missions disponibles : la liste est pleine à 6 et une nouvelle n'arrive que toutes les 5 min s'il y a de la place.
        // On retire la plus faible quand elle vaut moins de la moitié des meilleures, pour laisser venir mieux (1 retrait / 6 min).
        let drop = '';
        try {
          const av = (game.availableExpeditions || []).filter(Boolean);
          if (DB.expeds && av.length >= 6 && fn('deleteAvailableExpedition') && Date.now() - (this.st.dropAt || 0) > 6 * MIN && !activeQuests().some((q) => q.trackingKey === 'expeditionLaunched')) {
            const vals = av.map((ex) => [ex, expPlanValue(DB.expeds[ex.defId ?? ex.expeditionId], ex.defId ?? ex.expeditionId)]).sort((a, b) => a[1] - b[1]);
            const top = vals.slice(-3).map((x) => x[1]), ref = top.reduce((a, b) => a + b, 0) / Math.max(1, top.length);
            const [wEx, wV] = vals[0];
            if (wV < 0.5 * ref) { this.st.dropAt = Date.now(); game.deleteAvailableExpedition(wEx.uid); drop = 'mission retirée : ' + (DB.expeds[wEx.defId ?? wEx.expeditionId]?.name || wEx.defId) + ' (valeur ' + wV.toFixed(1) + ' contre ' + ref.toFixed(1) + ')'; }
          }
        } catch (er) {}
        const txt = [n ? n + ' expédition(s) relancée(s)' : '', rot.length ? 'remplacée(s) : ' + rot.join(', ') : '', tuned.length ? 'niveaux : ' + tuned.join(', ') : '', drop].filter(Boolean).join(' · ');
        return txt ? 'Expéditions : ' + txt : '';
      },
    },
    expeditionLaunch: {
      label: 'Expéditions : lancer les nouvelles (meilleure équipe du stockage)', every: 45000,
      run() {
        if (!uf().expeditionsTab || !fn('showCreatureSelectForExpedition')) return;
        if (document.querySelector('.modal-overlay.show')) return; // le joueur a une fenêtre ouverte
        const max = num(call('getMaxExpeditionSlots')) || 3;
        if ((game.activeExpeditions || []).length >= max) return;
        const avail = (game.availableExpeditions || []).slice();
        if (DB.expeds) { const pv = new Map(avail.map((x) => [x, expPlanValue(DB.expeds[x?.defId ?? x?.expeditionId], x?.defId ?? x?.expeditionId)])); avail.sort((a, b) => pv.get(b) - pv.get(a)); }
        // Quête « lancer N expéditions » : les plus courtes d'abord (plus de lancements par heure).
        if (DB.expeds && activeQuests().some((q) => q.trackingKey === 'expeditionLaunched')) {
          const dur = (x) => num(DB.expeds[x?.defId ?? x?.expeditionId]?.duration) || 1e9;
          avail.sort((a, b) => dur(a) - dur(b));
        }
        for (const ex of avail) {
          const key = 'exp:' + ex.uid;
          if (!ex || ex.uid == null || blocked(key)) continue;
          // Même chemin que le bouton « Choisir l'équipe » : la liste est déjà triée par le jeu, meilleur score en tête.
          call('showCreatureSelectForExpedition', ex.uid, ex.defId ?? ex.expeditionId ?? ex.id);
          const modal = document.getElementById('creatureSelectModal');
          if (!modal) { block(key, 30, 240); continue; }
          const sm = (modal.querySelector('#squadCount')?.parentElement?.textContent || '').match(/\/\s*(\d+)/);
          const size = sm ? Number(sm[1]) : 1;
          const items = [...modal.querySelectorAll('#squadList [data-action="toggleSquadSelection"]')];
          if (items.length < size) {
            modal.querySelector('[data-action="closeCreatureSelectModal"]')?.click();
            document.getElementById('creatureSelectModal')?.remove();
            block(key, 30, 240);
            continue;
          }
          items.slice(0, size).forEach((el) => el.click());
          let lvTxt = '';
          try {
            const id = ex.defId ?? ex.expeditionId ?? ex.id, d = DB.expeds?.[id];
            const squad = (game.tempSquad || []).map((i) => game.storage?.[i]).filter(Boolean);
            if (d && squad.length && fn('calculateTeamSuccessRate')) {
              const D = fl(d.difficulty) || 100, m = expMastery(id);
              const rateAt = (l) => fl(game.calculateTeamSuccessRate(squad, Object.assign({}, d, { difficulty: Math.max(1, Math.floor(D * EXP_LV[l][1])) })));
              const b = expBest(rateAt, m.max);
              if (expSetLevel(id, b.L)) lvTxt = ', niveau ' + b.L + '/' + m.max + ' (réussite ' + Math.round(100 * Math.min(2, rateAt(b.L))) + ' %)';
            }
          } catch (er) {}
          const go = modal.querySelector('[data-action="finalizeSquadStart"]');
          const before = (game.activeExpeditions || []).length;
          if (go && !go.disabled) go.click();
          document.getElementById('creatureSelectModal')?.remove();
          if ((game.activeExpeditions || []).length > before) return 'Expédition lancée (' + size + ' Pokémon' + lvTxt + ')';
          block(key, 30, 240);
          return;
        }
      },
    },
    farms: {
      label: 'Ferme Écrémeuh, baies, Poké Pelago', every: 60000,
      run() {
        const out = [];
        if (uf().berryTree) { const n = call('claimBerryTreeHarvest'); if (n) out.push(n + ' baie(s)'); }
        if (uf().pokePelago) { const n = call('claimAllPokePelago'); if (n) out.push('Pelago'); }
        if (uf().miltankFarm) {
          const t = (this._milkAt = this._milkAt || 0);
          if (Date.now() - t > 10 * 60000) { this._milkAt = Date.now(); const n = call('claimMiltankFarmMilk'); if (n) out.push(n + ' lait'); }
        }
        for (const k of ['feed', 'berries', 'fetiche']) { try { const r = this[k](); if (r) out.push(r); } catch (e) { this.err = k + ' : ' + (e && e.message); } }
        return out.join(', ');
      },
      // Nourrir : XP par point de satiété (6/h), relance de la demande si l'objet manque ou rapporte trop peu.
      feed() {
        const st = game.miltankFarmState;
        if (!st || !st.unlocked || !fn('feedMiltankFarm') || !fn('selectPastureMiltank')) return '';
        const out = [], XP = { common: 1, medium: 1, rare: 2, premium: 4 }, SAT = { common: 18, medium: 25, rare: 35, premium: 50 };
        if (!(st.pastureCreatures || []).some((c) => c && !c.isShiny) && fn('assignMiltankToPasture') && !blocked('farm:assign')) {
          const L = (game.storage || []).map((c, i) => [c, i]).filter(([c]) => c && c.name === 'Miltank' && !c.isShiny && !c.isShadow && !c.isFavorite);
          if (L.length >= 2) {
            L.sort((a, b) => num(a[0].prestige) - num(b[0].prestige) || num(a[0].level) - num(b[0].level));
            if (call('assignMiltankToPasture', 'storage', L[0][1])) out.push('Écrémeuh niv. ' + L[0][0].level + ' au pâturage'); else block('farm:assign', 30, 240);
          }
        }
        const sel = st.selectedPastureUid, pend = !(game.completedStoryQuests || []).includes('story_kalos_miltank_pasture');
        const herd = (st.pastureEntries || []).filter((e) => e && e.uid).sort((a, b) => num(b.level) - num(a.level) || num(b.xp) - num(a.xp));
        for (const e of herd) {
          game.selectPastureMiltank(e.uid);
          for (let i = 0; i < 12 && !blocked('farm:talent'); i++) {
            const rk = (t) => num(e.talentRanks?.[t]);
            const t = rk('care') < 7 ? 'care' : rk('production') < 10 ? 'production' : 'milk_potency';
            const had = Object.values(e.talentRanks || {}).reduce((a, b) => a + num(b), 0);
            if (num(e.level) <= had || !call('investMiltankFarmTalent', t)) break;
            out.push('talent ' + t);
          }
          for (let i = 0; i < 12; i++) {
            const q = e.currentRequest;
            if (!q) break;
            const cap = 100 + 10 * (num(e.talentRanks?.care) >= 7 ? 1 : 0), room = cap - Math.floor(Number(e.satiety) || 0);
            if (room < 18) break;
            // Hors réserve de la ferme (objets d'évolution, tenus…) : seulement s'il en reste au moins 5 après le repas.
            const have = num(game.items?.[q.itemKey]) >= num(q.qty) + (!FARM_STOCK[q.itemKey] ? 5 : q.itemKey === 'super_potion' && !pend && !(game.completedStoryQuests || []).includes('story_kalos_berry_harvest') ? 2 : 0), weak = pend && num(st.requestRerollCountToday) < 3 && XP[q.category] / SAT[q.category] < 0.05;
            if (have && !weak) {
              if (room < (SAT[q.category] || 50)) break;
              const lv = num(e.level);
              if (!call('feedMiltankFarm')) break;
              out.push('Écrémeuh nourrie (' + q.itemKey + ')' + (num(e.level) > lv ? ', niveau ' + num(e.level) : ''));
              continue;
            }
            // Relance : 5 000 ₽ doublés à chaque fois dans la journée ; jamais plus de 0,2 % de l'argent.
            // Tant que la quête du niveau 3 est ouverte, les relances vont à la plus avancée.
            const cost = pend && e !== herd[0] ? Infinity : 5000 * Math.pow(2, num(st.requestRerollCountToday));
            if (fn('rerollMiltankFarmRequest') && cost <= 0.002 * (Number(game.pokedollars) || 0) && call('rerollMiltankFarmRequest', e.uid)) { out.push('demande relancée'); continue; }
            if (have && room >= SAT[q.category] && call('feedMiltankFarm')) { out.push('Écrémeuh nourrie (' + q.itemKey + ')'); continue; }
            break;
          }
        }
        if (sel && sel !== st.selectedPastureUid) game.selectPastureMiltank(sel);
        return [...new Set(out)].join(', ');
      },
      // Arbre à baies : chaque essai révèle, emplacement par emplacement, les objets justes. On teste une fois chaque objet à chaque place.
      berries() {
        const ask = (k) => activeQuests().some((q) => q.trackingKey === k);
        if (!(uf().berryTree || ask('berry_recipe_unlocked') || ask('berry_tree_claim'))) return '';
        const T = game.miltankFarmState?.berryTree, it = (k) => num(game.items?.[k]), out = [];
        if (!T) return '';
        const known = T.unlockedBerryKeys || [];
        if (!T.pendingCombine && fn('setBerryCombineSlot') && fn('tryBerryTreeCombination') && !blocked('berry:combine')) {
          const seen = [new Set(), new Set(), new Set()], bad = (this.badBerry = this.badBerry || new Set());
          for (const c of T.attemptedCombinations || []) String(c).split('|').forEach((x, i) => { if (x && seen[i]) seen[i].add(x); });
          // Objets offerts par le Professeur pour la première recette, puis ceux que l'on a en nombre.
          const gift = known.length ? [] : ['pokeball', 'super_potion', 'vitesse_plus'];
          const pool = Object.keys(game.items || {}).filter((k) => !bad.has(k) && !/^ct_|_berry$|masterball/.test(k) && it(k) >= 5 + farmKeep(k)).sort((a, b) => it(b) - it(a));
          const pick = [null, null, null], used = {};
          for (let s = 0; s < 3; s++) {
            const L = [...(gift[s] ? [gift[s]] : []), ...gift, ...pool];
            const k = L.find((x) => !seen[s].has(x) && !bad.has(x) && it(x) > num(used[x]));
            if (k) { pick[s] = k; used[k] = num(used[k]) + 1; }
          }
          if (pick.some(Boolean)) {
            call('clearBerryCombineDraft');
            for (let s = 0; s < 3; s++) if (pick[s] && !call('setBerryCombineSlot', s + ':' + pick[s])) { bad.add(pick[s]); pick[s] = null; }
            if (pick.some(Boolean)) { if (call('tryBerryTreeCombination')) out.push('essai de recette ' + pick.map((x) => x || '—').join(' + ')); else block('berry:combine', 10, 60); }
          }
        }
        if (known.length && !T.activeCrop && fn('plantBerryTreeCrop') && !blocked('berry:plant')) {
          const ok = known.filter((k) => { const R = T.revealedSlotsByBerry?.[k] || [], n = {}; R.forEach((x) => { n[x] = num(n[x]) + 1; }); return R.length && R.every((x) => x && it(x) >= n[x] + ((game.completedStoryQuests || []).includes('story_kalos_berry_harvest') ? farmKeep(x) : 0)); }).sort((a, b) => it(a) - it(b));
          if (ok.length) { if (call('plantBerryTreeCrop', ok[0])) out.push(ok[0] + ' plantée'); else block('berry:plant', 5, 60); }
        }
        const mode = known.length >= 45 && game.feticheState?.speciesKey ? 'fetiche' : known.length >= 25 ? 'loop' : null;
        if (mode && T.autoPlantMode !== mode && fn('setBerryAutoPlantMode') && !blocked('berry:auto')) { if (call('setBerryAutoPlantMode', mode)) out.push('replantation auto'); else block('berry:auto', 60, 480); }
        if (fn('claimBerryTreeHarvest') && !uf().berryTree) { const n = call('claimBerryTreeHarvest'); if (n) out.push(n + ' baie(s)'); }
        return out.join(', ');
      },
      // Fétiche : espèce de base capturée, non légendaire, dont la dernière évolution par niveau a les meilleures stats (choix fait une seule fois).
      fetiche() {
        if (!uf().fetiche || !fn('chooseFeticheSpecies')) return '';
        if (!game.feticheState?.speciesKey) {
          if (blocked('fetiche:choix') || !DB.evos) return '';
          const val = (s) => { let x = s, g = 0; while (g++ < 4) { const o = evoSteps(x).find((v) => v.level != null && !v.cond && v.level <= 100); if (!o) break; x = o.to; } const b = baseStatsOf(x); return b ? [fl(b.hp) * 0.5 + fl(b.attack) + fl(b.spattack ?? b.attack) + fl(b.defense) + fl(b.spdefense ?? b.defense) + fl(b.speed), x] : [0, x]; };
          const evolved = new Set(Object.keys(DB.evos).flatMap((s) => evoSteps(s).map((o) => o.to)));
          const L = [...new Set(Object.values(game.pokedex || {}).filter((p) => p && p.caught && p.name).map((p) => p.name))]
            .filter((s) => !evolved.has(s) && W.POKEMON_BASE_STATS?.[s] && !/legendary/i.test(String(call('getNaturalRarity', s) || ''))).map((s) => [s, ...val(s)]).sort((a, b) => b[1] - a[1]);
          for (const [s, , f] of L.slice(0, 6)) if (call('chooseFeticheSpecies', s)) return 'Fétiche choisi : ' + s + (f !== s ? ' (deviendra ' + f + ')' : '');
          block('fetiche:choix', 30, 240);
          return '';
        }
        if (fn('fillFetiche') && !blocked('fetiche:repas') && Object.keys(game.items || {}).some((k) => /_berry$/.test(k) && num(game.items[k]) > 0)) {
          if (call('fillFetiche')) return 'Fétiche nourri';
          block('fetiche:repas', 10, 30);
        }
        return '';
      },
    },
    eggs: {
      label: 'Œufs : éclore et remplir les couveuses', every: 3000,
      run() {
        const max = num(call('getMaxIncubatorSlots'));
        if (!max) return;
        const out = [];
        for (let i = 0; i < max; i++) {
          if (game.incubators?.[i] && call('isIncubatorReady', i)) { call('openIncubatorEgg', i, { silent: true }); out.push('éclosion ' + (i + 1)); }
          if (game.incubators?.[i] == null) {
            const r = eggPriority().find((k) => num(game.eggs?.[k]) > 0);
            if (r && call('placeEggInIncubator', i, r)) out.push(r + ' → couveuse ' + (i + 1));
          }
          if (fn('isAutoIncubationUnlockedForSlot') && game.isAutoIncubationUnlockedForSlot(i) &&
              game.autoIncubation?.slotSettings?.[i] && !game.autoIncubation.slotSettings[i].enabled) {
            call('setAutoIncubationEnabled', i, true); out.push('incubation auto ' + (i + 1));
          }
        }
        // Incubation automatique du jeu : même ordre de rareté que le companion.
        const pri = eggPriority();
        let priSet = 0;
        for (const ss of (game.autoIncubation?.slotSettings || [])) {
          if (ss && Array.isArray(ss.priorityOrder) && ss.priorityOrder.length === pri.length && pri.every((r) => ss.priorityOrder.includes(r)) && ss.priorityOrder.join() !== pri.join()) {
            ss.priorityOrder = pri.slice(); priSet++;
          }
        }
        if (priSet) out.push('priorité des couveuses : ' + pri.join(' > ') + (eggNeeds().length ? ' (Pokédex : ' + eggNeeds().join(', ') + ')' : ''));
        // Accélérateurs : capsules d'éclosion (ouvrent un œuf du sac) et Charme Ovale quand les œufs s'accumulent.
        for (const r of ['legendary', 'epic', 'rare', 'common']) {
          const cap = 'hatch_capsule_' + r;
          if (num(game.items?.[cap]) > 0 && num(game.eggs?.[r]) > 0 && !blocked('use:' + cap)) {
            const n0 = num(game.items[cap]);
            call('useItem', cap, 1);
            if (num(game.items?.[cap]) < n0) out.push('capsule ' + r); else block('use:' + cap, 30, 240);
          }
        }
        const backlog = Object.values(game.eggs || {}).reduce((a, b) => a + num(b), 0);
        const charmOn = (game.activeBoosts || []).some((b) => b && /egg|hatch/i.test(String(b.boostType || b.type || b.itemKey || b.key || '')));
        if (backlog >= 2 * max && !charmOn && num(game.items?.hatch_charm_1h) > 0 && !blocked('use:hatch_charm_1h')) {
          const n0 = num(game.items.hatch_charm_1h);
          call('useItem', 'hatch_charm_1h', 1);
          if (num(game.items?.hatch_charm_1h) < n0) out.push('Charme Ovale (éclosions ×2 pendant 1 h)'); else block('use:hatch_charm_1h', 30, 240);
        }
        return out.length ? 'Œufs : ' + out.join(', ') : '';
      },
    },
    vitamins: {
      label: 'Utiliser les vitamines permanentes', every: 30000,
      run() {
        const out = [];
        for (const k of ['miaouss_statuette', 'star_piece', 'comet_shard']) {
          const n = num(game.items?.[k]);
          if (n > 0 && !blocked('use:' + k)) { const n0 = n; for (let j = 0; j < n0; j++) call('useItem', k, 1); if (num(game.items?.[k]) < n0) out.push((n0 - num(game.items?.[k])) + '× ' + k); else block('use:' + k, 60, 480); }
        }
        for (const k of ['pv_plus', 'proteine', 'fer', 'calcium', 'zinc', 'carbos', 'super_bonbon', 'moomoo_milk']) {
          const n = num(game.items?.[k]) - farmKeep(k);
          if (n > 0 && call('useItem', k, n)) out.push(n + '× ' + k);
        }
        return out.length ? 'Utilisé : ' + out.join(', ') : '';
      },
    },
    boosts: {
      label: 'Boosts temporaires (+15 %, 10 min) : un par stat hors quête ; tous, un par un, si une quête en demande', every: 15000,
      run() {
        // Les 8 boosts de stat du jeu (effet { stat, value, duration }) ; potions (« toutes stats ») seulement pour une quête.
        const STAT = ['attaque_plus', 'attaque_speciale_plus', 'vitesse_plus', 'muscle_plus', 'pv_plus_boost', 'defense_plus', 'defense_speciale_plus', 'garde_plus'];
        const POTIONS = ['super_potion', 'potion_max', 'full_restore'];
        const quest = activeQuests().some((q) => q.trackingKey === 'statBoostUsed');
        const active = new Set();
        for (const b of game.activeBoosts || []) if (b) for (const v of [b.itemKey, b.key, b.id, b.type, b.stat]) if (v) active.add(String(v));
        const statOf = { attaque_plus: 'attack', muscle_plus: 'attack', attaque_speciale_plus: 'spattack', vitesse_plus: 'speed', pv_plus_boost: 'hp', defense_plus: 'defense', garde_plus: 'defense', defense_speciale_plus: 'spdefense' };
        const use = (k) => { const n = num(game.items?.[k]); call('useItem', k, 1); return num(game.items?.[k]) < n; };
        if (quest) {
          // Quête « utiliser N boosts » : un boost par passage (le jeu compte chaque utilisation).
          const k = [...STAT, ...POTIONS].find((x) => num(game.items?.[x]) > 0 && !blocked('boost:' + x));
          if (!k) return;
          if (use(k)) return 'Boost (quête) : ' + k + ' — reste ' + [...STAT, ...POTIONS].reduce((a, x) => a + num(game.items?.[x]), 0);
          block('boost:' + k, 2, 10);
          return;
        }
        // En farm, +15 % de stats ne change presque rien (les sauvages tombent déjà vite). Tant qu'une arène ou la Ligue
        // attend que l'équipe se renforce, on garde jusqu'à 3 boosts de chaque sorte pour le défi (utilisés au lancement).
        const keep = this.reserve() ? 3 : 0;
        const out = [];
        for (const k of STAT) {
          if (num(game.items?.[k]) <= Math.max(keep, farmKeep(k)) || active.has(k) || active.has(statOf[k]) || blocked('boost:' + k)) continue;
          if (use(k)) { out.push(k); active.add(statOf[k]); } else block('boost:' + k, 2, 10);
        }
        return out.length ? 'Boost : ' + out.join(', ') : '';
      },
      reserve() {
        try {
          const a = nextArena(regionBadgeCount(call('getCurrentRegionId') || game.currentRegion));
          const L = a && BR().arena[a.id];
          return !!(L && L.last && !L.last.won);
        } catch (e) { return false; }
      },
      fireAll() {
        const STAT = ['attaque_plus', 'attaque_speciale_plus', 'vitesse_plus', 'muscle_plus', 'pv_plus_boost', 'defense_plus', 'defense_speciale_plus', 'garde_plus'];
        const statOf = { attaque_plus: 'attack', muscle_plus: 'attack', attaque_speciale_plus: 'spattack', vitesse_plus: 'speed', pv_plus_boost: 'hp', defense_plus: 'defense', garde_plus: 'defense', defense_speciale_plus: 'spdefense' };
        const active = new Set();
        for (const b of game.activeBoosts || []) if (b) for (const v of [b.itemKey, b.key, b.id, b.type, b.stat]) if (v) active.add(String(v));
        const out = [];
        for (const k of STAT) {
          if (num(game.items?.[k]) <= 0 || active.has(k) || active.has(statOf[k])) continue;
          const n = num(game.items[k]);
          call('useItem', k, 1);
          if (num(game.items?.[k]) < n) { out.push(k); active.add(statOf[k]); }
        }
        return out.join(', ');
      },
    },
    economy: {
      label: 'Économie : mesure du revenu, des combats et de la consommation de Balls (sert aux achats)', every: 60000,
      run() { ecoSample(); },
    },
    upgrades: {
      label: 'Améliorations (Pokédollars) : gain réel par niveau ÷ prix, épargne si un meilleur achat arrive vite', every: 10000,
      run() {
        if (!uf().shopTab || savingQuest()) return;
        // Balls d'abord, seulement si le stock est bas ET que les jetons ne peuvent pas les payer.
        if (S.tasks.balls && ballCount() < S.minBalls && ballsBuyable()) return;
        const out = [];
        const money = () => Number(game.pokedollars) || 0;
        // Banque Rocket : 1 à 5 %/h d'intérêts, moins qu'une bonne amélioration → on y puise pour acheter.
        const bank = () => (S.useRocketBank !== false && uf().teamRocketTab && fn('rocketWithdraw') && !blocked('bank') ? num(game.teamRocketState?.bank?.balance) : 0);
        for (let guard = 0; guard < 10; guard++) {
          const budget = money() * (1 - S.moneyReservePct / 100) + bank();
          const cands = moneyPlan();
          ECO.plan = cands.slice(0, 8);
          const best = pickMoney(cands, budget);
          if (!best) break;
          if (best.cost > money()) {
            const need = Math.min(num(game.teamRocketState?.bank?.balance), Math.ceil(best.cost - money()) + 1), before = money();
            try { game.rocketWithdraw(need); } catch (e) {}
            if (money() <= before) { block('bank', 10, 60); break; }
            out.push('retrait banque Rocket ' + need.toLocaleString() + ' ₽');
          }
          if (fn('canAffordUpgrade') && !game.canAffordUpgrade(best.key)) break;
          const spent = buyChecked(best, money, (k) => game.buyUpgrade(k));
          if (!spent) break;
          ECO.spentMoney += spent;
          out.push(best.key + ' niv. ' + game.upgrades[best.key].level);
        }
        return out.length ? 'Amélioration : ' + out.join(', ') : '';
      },
    },
    tokenShop: {
      label: 'Boutique à jetons : bonus permanents (XP, pension) au meilleur rapport', every: 60000,
      run() {
        if (!fn('buyShopItem')) return;
        const money = () => Number(game.questTokens) || 0;
        const out = [];
        // CT Surf : seulement quand l'histoire la réclame (le jeu ne la propose qu'à ce moment).
        if (!game.items?.ct_Surf && !game.items?.surfboard && money() >= 250 && !blocked('buy:ct_Surf') &&
            fn('isTokenShopItemAllowed') && storyQuests().some((q) => /surf/i.test(q.id))) {
          if (buyChecked({ key: 'ct_Surf', lvl: 0 }, money, (k) => game.buyShopItem(k))) out.push('CT Surf (à apprendre)');
        }
        // Master Ball : 100 jetons, ×1,1 à chaque achat (vérifié en jeu ; à la Poussière elle coûte 5 000 ×1,1).
        // Depuis le 9/12, seule la Master Ball garantit un légendaire/vagabond : on garde une petite réserve.
        if (num(game.items?.masterball) < num(S.masterReserve) && !blocked('buy:masterball_token')) {
          const c = Math.floor(100 * Math.pow(1.1, num(game.tokenShopState?.purchaseCounts?.masterball_token)));
          if (c <= 400 && money() >= c + num(S.tokenReserve)) {
            const m0 = num(game.items?.masterball);
            try { game.buyShopItem('masterball_token'); } catch (e) {}
            if (num(game.items?.masterball) > m0) out.push('Master Ball (' + c + ' jetons)'); else block('buy:masterball_token', 30, 240);
          }
        }
        for (let guard = 0; guard < 5; guard++) {
          const best = pickBest(shopEntries(TOKEN_SHOP), money() - num(S.tokenReserve) - ballTokenNeed() - num(TASKS.ctLearning?.st?.reserve));
          if (!best || !buyChecked(best, money, (k) => game.buyShopItem(k))) break;
          out.push(best.key + ' niv. ' + (best.lvl + 1));
        }
        return out.length ? 'Jetons : ' + out.join(', ') : '';
      },
    },
    towerShop: {
      label: 'Boutique de la Tour (Marques) : contribution d\'équipe, pilote de reliques…', every: 60000,
      run() {
        if (!fn('buyTowerShopItem') || !uf().towerTab) return;
        const money = () => Number(game.triumphMarks) || 0;
        const out = [];
        const saveAdv = !uf().autoFightAdvanced && !!renfort();
        this.st = this.st || {};
        this.st.epargne = saveAdv ? 'Combat auto avancé : ' + Math.floor(money()) + '/15000 Marques' : '';
        for (let guard = 0; guard < 5; guard++) {
          const best = saveAdv ? (money() >= 15000 ? shopEntries(TOWER_SHOP).find((e) => e.key === 'autoFightAdvancedUnlock') : null) : pickBest(shopEntries(TOWER_SHOP), money());
          const sp = best && buyChecked(best, money, (k) => game.buyTowerShopItem(k));
          if (!sp) break;
          if (S.towerRunStart) S.towerRunStart.spent = num(S.towerRunStart.spent) + sp;
          out.push(best.key + (TOWER_SHOP[best.key].feature ? '' : ' niv. ' + (best.lvl + 1)));
        }
        return out.length ? 'Tour : ' + out.join(', ') : '';
      },
    },
    porygon: {
      label: 'Module Porygon-Z : réglé pour les Pokémon rares (Master Ball au dernier essai, nouvelles espèces chromatiques, événement, vagabonds, légendaire demandé par une quête)', every: 60000,
      st: { last: '' },
      run() {
        if (!game.hasAutoCatcher) return '';
        let a = null;
        // normalizeAutoCatcherSettings() rend une copie : on la lance pour normaliser, puis on règle l'objet du jeu lui-même.
        try { if (fn('normalizeAutoCatcherSettings')) game.normalizeAutoCatcherSettings(); } catch (e) {}
        a = game.autoCatcherSettings;
        if (!a || typeof a !== 'object') return '';
        const isLeg = (s) => /legend|myth/i.test(String(call('getNaturalRarity', s) || ''));
        // Légendaire demandé par une quête active, dans la zone où l'on est. Avec exigence d'IV aussi (3.6.6) : le jeu garde la
        // meilleure valeur de chaque stat d'une capture à l'autre, donc chaque capture rapproche du seuil.
        let legHere = null;
        try {
          const cz = curZone();
          const n = captureNeeds().find((x) => (x.species || []).some(isLeg) && (!x.zone || x.zone === cz) && (x.zone === cz || (x.allowed || []).includes(cz)));
          if (n) legHere = (n.species || []).find(isLeg);
        } catch (e) {}
        // Quête d'histoire de capture d'un légendaire en cours : le stock lui est réservé (événement et vagabonds : autres Balls).
        let legStory = false;
        try { legStory = captureNeeds().some((x) => String(x.q?.id).startsWith('story_') && (x.species || []).some(isLeg) && x.zone && unlocked(x.zone)); } catch (e) {}
        const want = {
          enabled: true, catchShiny: true, catchEvent: true, catchRoamer: true, catchLegendary: true,
          eventShinyOnly: false, roamerShinyOnly: false, legendaryShinyOnly: false,
          minCatchChancePct: Math.max(0, Math.min(100, num(S.captureMinRate ?? 60))),
          useMasterballActiveTargets: false,
          useMasterballShiny: true, masterballNewShinyOnly: true,
          useMasterballEvent: !legStory, useMasterballRoamer: !legStory,
          useMasterballLegendary: !!legHere,
          masterballLastAttemptOnly: true,
        };
        const changed = [];
        for (const [k, v] of Object.entries(want)) if (a[k] !== v) { a[k] = v; changed.push(k + '=' + v); }
        if (changed.length) { try { game.updateAutoCatcherUI?.(); game.saveGame?.(); } catch (e) {} }
        const sig = 'MB:' + num(game.items?.masterball) + (legHere ? ' légendaire visé : ' + legHere : '');
        this.st.report = { masterBalls: num(game.items?.masterball), legendaireVise: legHere, chanceMin: want.minCatchChancePct };
        if (!changed.length) return '';
        this.st.last = sig;
        return 'Porygon-Z réglé (' + changed.join(', ') + ')' + (legHere ? ' — Master Ball autorisée pour ' + pkName(legHere) + ' (quête)' : '');
      },
    },
    dustShop: {
      label: 'Poussière : pierres de prestige si besoin, Patch/Prisme/Pilule à la demande de la croissance, puis Auto-Clic des couveuses', every: 60000,
      st: { wish: '' },
      run() {
        const money = () => Number(game.essenceDust) || 0;
        const out = [];
        // 0) 3.4.7 — Poussières d'Ombre et Chromatiques (labo débloqué) : contributions puis échanges répétables du jeu.
        try { this.st.variant = this.variantDust(out, money); } catch (e) { this.st.variant = 'erreur : ' + e.message; }
        // 1) Pierres de prestige (PokéMart, payées en poussière) pour les Pokémon prêts au prestige.
        const all = [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])].filter(Boolean);
        const ready = all.filter((c) => num(c.level) >= 100 + num(c.prestige) * 10).length;
        let keep = num(S.dustReserve) + num(LAB.reserve);
        const pfs = prestigeFocus();
        if (((ready && num(game.items?.prestige_stone) < Math.min(3, ready)) || (pfs && num(game.items?.prestige_stone) < pfs.next)) && fn('getPokeMartOfferItems')) {
          keep += 300; // on garde de quoi payer une pierre quand elle revient en rayon
          const o = (call('getPokeMartOfferItems') || []).find((x) => x?.item?.itemId === 'prestige_stone' && Number(x.item.dustCost) > 0);
          if (o && money() >= Number(o.item.dustCost) && !call('isPokeMartOfferSoldOut', o.key) &&
              buyChecked({ key: o.key, lvl: 0 }, money, (k) => game.buyPokeMartItem(k))) out.push('Pierre de prestige');
        }
        // 2) Achats à la demande, prix ×1,1 à chaque achat (vérifié en jeu) : seulement quand la croissance a une cible
        //    rentable et aucun exemplaire en stock. Priorité Patch > Prisme > Pilule ; on économise pour le premier vœu.
        if (fn('buyDustItem')) {
          const W = TASKS.growth?.st?.want || {}, pc = game.dustShopPurchaseCounts || {};
          const cost = (k, base) => Math.floor(base * Math.pow(1.1, num(pc[k])));
          const wishes = [];
          if (W.patch && W.patch.gain >= 1.05 && num(game.talentChoices) <= 0) wishes.push(['talent_choice', 5000, 'Patch Talent (' + W.patch.name + ' → ' + W.patch.talent + ', +' + Math.round((W.patch.gain - 1) * 100) + ' %)']);
          if (W.prism && num(game.items?.prism_iv) <= 0) wishes.push(['prism_iv_shop', 5000, 'Prisme d\'optimisation (' + W.prism.name + ', IV ' + W.prism.iv + '/186)']);
          if (W.pill && W.pill.gain >= 1.03 && num(game.talentRerolls) <= 0) wishes.push(['talent_reroll', 1000, 'Pilule Talent (' + W.pill.name + ')']);
          const w = wishes[0];
          if (w && !blocked('dust:' + w[0])) {
            const c = cost(w[0], w[1]);
            if (money() >= c + keep) {
              const d0 = money();
              try { game.buyDustItem(w[0]); } catch (e) {}
              if (money() < d0) out.push(w[2] + ' : ' + c + ' poussière'); else block('dust:' + w[0], 30, 240);
            } else keep += c;
            this.st.wish = w[2] + ' — ' + Math.floor(money()) + '/' + c;
            this.st.wishCost = c;
          } else { this.st.wish = ''; this.st.wishCost = 0; }
        }
        // 3) Auto-Clic des couveuses (accélère tous les œufs, sans clic manuel).
        const u = game.upgrades?.incubatorAutoClick;
        if (u && Array.isArray(u.dustCosts) && num(u.level) < num(u.maxLevel) && (game.incubators || []).some(Boolean) && fn('buyDustItem')) {
          const c = num(u.dustCosts[num(u.level) + 1]);
          if (c > 0 && money() >= c + keep &&
              buyChecked({ key: 'incubatorAutoClick', lvl: num(u.level) }, money, (k) => game.buyDustItem(k))) out.push('Auto-Clic niv. ' + u.level);
        }
        return out.length ? 'Poussière : ' + out.join(', ') : '';
      },
      variantDust(out, money) {
        // 3.4.8 : chaque achat de la boutique de poussière sauvegarde toute la partie (saveGame immédiat dans le jeu).
        // La 3.4.7 en enchaînait une dizaine d'un coup chaque minute → jeu figé chez Alban après son F5 (21/12 vers 19h).
        // Désormais : au plus 2 achats par passage (≤ 2 sauvegardes par minute), et pause de 30 min si un achat prend plus de 400 ms.
        if (game.specialIncubatorState?.unlocked !== true || !fn('buyDustItem') || S.variantDust === false) return 'inactif';
        if (Date.now() < num(this.st.slowUntil)) return 'en pause (achat trop lent) jusqu\'à ' + new Date(this.st.slowUntil).toLocaleTimeString();
        const sh = () => num(game.shadowDust), sy = () => num(game.shinyDust), pc = () => game.dustShopPurchaseCounts || {};
        let budget = 2;
        const buyOne = (id, have) => {
          if (budget <= 0 || blocked('dust:' + id)) return false;
          budget--;
          const d0 = have(), t0 = Date.now();
          try { game.buyDustItem(id); } catch (e) {}
          const dt = Date.now() - t0;
          this.st.lastMs = dt;
          if (dt > 400) { this.st.slowUntil = Date.now() + 30 * MIN; budget = 0; log('Poussière : achat lent (' + dt + ' ms), échanges en pause 30 min'); }
          if (have() < d0) return true;
          block('dust:' + id, 30, 240);
          return false;
        };
        const SHR = num(S.shadowReserve ?? 500), SYR = num(pc().shiny_contribution) >= 5 ? 20 : 130;
        // a) Contribution des variantes (+1 point de taux par niveau pour chaque Pokémon Ombre / Chromatique, équipe et pension).
        const VAR = [['shadow_contribution', sh, [2, 4, 8, 16, 32], 'Contribution Ombre'], ['shiny_contribution', sy, [4, 8, 16, 32, 64], 'Contribution Chromatique']];
        for (const [id, have, costs, nom] of VAR) {
          const lv = num(pc()[id]);
          if (lv < costs.length && have() >= costs[lv] && buyOne(id, have)) out.push(nom + ' niv. ' + (lv + 1));
        }
        const keep = num(S.dustReserve) + num(LAB.reserve) + num(this.st.wishCost);
        const toEssence = (need) => { if (money() < need && sh() >= 1 + SHR && buyOne('shadow_dust_to_essence', sh)) { out.push('2 500 Poussière d\'Essence (Ombre)'); return true; } return false; };
        // b) Module Porygon-Z (accord d'Alban, 21/12) : une seule fois ; ses filtres restent ceux du jeu.
        if (!game.hasAutoCatcher && S.autoCatcherBuy !== false) {
          if (money() >= 10000 && budget > 0 && !blocked('dust:auto_catcher')) {
            budget--;
            try { game.buyDustItem('auto_catcher'); } catch (e) {}
            if (game.hasAutoCatcher) out.push('Module Porygon-Z (auto-capture)'); else block('dust:auto_catcher', 30, 240);
          } else toEssence(10000);
        }
        // c) Encens d'errant tant qu'une quête de collection de Noël reste à faire (2 en stock au plus).
        const xs = game.christmasQuestState || {};
        const birds = Object.keys(xs.progress || {}).some((k) => /^xmas_collect/.test(k) && !xs.claimed?.[k]);
        if (birds && num(game.items?.roamer_incense_30m) < 2) {
          if (money() >= 25000 + keep) { if (buyOne('roamer_incense_30m_shop', money)) out.push('Encens d\'errant (Noël)'); }
          else toEssence(25000 + keep);
        }
        // d) Pierres de prestige : stock visé = besoin des objectifs + Pokémon au niveau max, au moins 20, au plus 100.
        const all = [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])].filter(Boolean);
        const readyNeed = all.filter((c) => num(c.level) >= 100 + num(c.prestige) * 10).reduce((a, c) => a + num(c.prestige) + 1, 0);
        const stones = () => num(game.items?.prestige_stone);
        const stoneGoal = Math.min(100, Math.max(20, stoneNeed() + stones() + readyNeed));
        if (stones() < stoneGoal && sh() >= 3 + SHR && buyOne('shadow_dust_to_prestige_stone', sh)) out.push('Pierre de prestige (Ombre)');
        // e) Prisme : 5 Chromatiques plutôt que l'achat en essence, quand la croissance en veut un.
        const W = TASKS.growth?.st?.want || {};
        if (W.prism && num(game.items?.prism_iv) <= 0 && sy() >= 5 + SYR && buyOne('shiny_dust_to_prism_iv', sy)) out.push('Prisme (Chromatiques)');
        // f) Vœu de la croissance (Patch, Pilule…) : l'essence manquante vient de l'Ombre, un échange à la fois.
        if (num(this.st.wishCost) > 0) toEssence(keep + 1);
        return (game.hasAutoCatcher ? 'Porygon-Z ✓, ' : '') + 'Ombre ' + sh() + ', Chromatiques ' + sy() + ', Pierres ' + stones() + '/' + stoneGoal + (this.st.lastMs != null ? ', dernier achat ' + this.st.lastMs + ' ms' : '');
      },
    },
    mastery: {
      label: 'Investir les points de maîtrise', every: 15000,
      run() {
        const out = [];
        // Focus régional : œufs (+35 % de poids pour la région choisie, où que l'on soit) — région des espèces du Pokédex
        // qui ne sortent que des œufs ; sinon la région où l'on joue (le bonus sauvage n'y vaut que dans la région choisie).
        if (num(call('getMasteryBonus', 'regional_focus')) > 0 || fl(call('getMasteryBonus', 'regional_focus')) > 0) {
          let want = curRegion();
          const need = eggNeeds();
          if (need.length && DB.dex) {
            const cnt = {};
            need.forEach((s) => { const r = REGION_OF_DEX(num(DB.dex[s])); cnt[r] = (cnt[r] || 0) + 1; });
            want = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
          }
          const cur = call('getRegionalFocusRegionId');
          if (want && cur !== want && fn('setMasteryRegionalFocus')) { try { game.setMasteryRegionalFocus(want); } catch (e) {} if (call('getRegionalFocusRegionId') === want) out.push('Focus régional → ' + want); }
        }
        const plans = masteryPlan();
        this.st = this.st || {};
        this.st.plan = plans.map((p) => ({ branche: p.branch, de: p.from, vers: p.to, cout: p.cost, valeurParPoint: +p.ratio.toFixed(2), paliers: p.nodes }));
        for (let guard = 0; guard < 20 && plans.length; guard++) {
          const pts = call('getMasteryPoints');
          if (!pts || pts.available <= 0) break;
          const p = masteryPlan()[0];
          if (!p) break;
          const c = Number(call('getMasteryInvestmentCost', p.branch));
          // Pas assez pour le prochain palier de la meilleure branche : on garde les points (pas de dispersion).
          if (!(c > 0) || c > pts.available) { this.st.attente = p.branch + ' ' + (p.from + 1) + ' (' + c + ' pt, ' + pts.available + ' dispo)'; break; }
          const before = num(call('getMasteryBranchLevel', p.branch));
          call('investMasteryPoint', p.branch, 1);
          if (num(call('getMasteryBranchLevel', p.branch)) === before) break;
          out.push(p.branch + ' ' + (before + 1) + ' (' + MAST_TIERS[p.branch][before] + ')');
          this.st.attente = '';
        }
        return out.length ? 'Maîtrise : ' + out.join(', ') : '';
      },
    },
    prestige: {
      label: 'Prestige auto au niveau max (équipe, pension, stockage) + jetons', every: 30000,
      spend(c, i, loc) {
        // Rendement décroissant par stat : on met chaque jeton dans la stat la moins investie.
        if (num(c.prestigeTokens) <= 0 || c.autoPrestigeStat || !fn('spendPrestigeToken')) return 0;
        // Les stats du Pokémon ne servent qu'à la croissance du compte : on suit la catégorie d'attaque de l'ÉQUIPE
        // (celle que le compte utilise en combat), pas celle du Pokémon lui-même.
        let ph = 0, tot = 0;
        (game.playerTeam || []).filter(Boolean).forEach((m, k) => { const w = k === 0 ? 2 : 1; ph += (mainCategory(m).main === 'attack' ? w : 0); tot += w; });
        const off = tot ? (ph * 2 >= tot ? 'attack' : 'spattack') : (AS('attack') >= AS('spattack') ? 'attack' : 'spattack');
        const prio = [off, 'speed', 'hp', 'defense', 'spdefense', off === 'attack' ? 'spattack' : 'attack'];
        let n = 0;
        for (let g2 = 0; g2 < 20 && num(c.prestigeTokens) > 0; g2++) {
          const pb = c.prestigeBonuses || {};
          const stat = prio.slice(0, 5).sort((a, b) => num(pb[a]) - num(pb[b]) || prio.indexOf(a) - prio.indexOf(b))[0];
          const t = num(c.prestigeTokens);
          game.spendPrestigeToken(i, loc, stat);
          if (num(c.prestigeTokens) >= t) break;
          n++;
        }
        if (n) closeCreatureModal();
        return n;
      },
      run() {
        if (busy()) return;
        const out = [];
        const stones = () => num(game.items?.prestige_stone);
        // Les Pierres de prestige sont rares : d'abord les Pokémon qui activent un bonus de collection (objectif d'histoire,
        // bonus permanent) ; les autres seulement avec les pierres en trop, et jamais pour un Pokémon qui dort au stockage
        // (sauf s'il est un des meilleurs candidats de la pension).
        const col = objectives().collection;
        const colSet = new Set((col?.todo || []).map((t) => t.c));
        const reserve = () => (col?.todo || []).filter((t) => colSet.has(t.c) && num(t.c.prestige) < 1).reduce((a, t) => a + t.stones, 0);
        const penWant = TASKS.pensionOpt?.st?.top || new Set();
        const pf = prestigeFocus();
        // 3.5.0 — Résonance : les natifs de la région au niveau max passent en premier (chaque prestige relève le plafond).
        const rsP = resoState();
        const anchorSet = new Set(rsP ? rsP.natives : []);
        // 3.6.0 — Palier du plafond : un natif dont le niveau simulé max reste sous le haut du palier du plafond passe tout de suite ;
        // les autres attendent que le palier soit épuisé (puissance d'arène maximale atteinte et défi perdu, ou aucune arène en attente).
        const bandTopSim = rsP ? simLv(rsP.cap.prestige, 100 + 10 * num(rsP.cap.prestige)) : 0;
        let bandDone = true;
        if (rsP) try {
          const a0 = nextArena(regionBadgeCount(call('getCurrentRegionId')));
          if (a0 && a0.id != null && resoRegion() === rsP.R) {
            const top = resoBandTop(rsP), pwP = resoPwNow(rsP), bb2 = BR();
            if (top) { if (!bb2.bandTopAt) bb2.bandTopAt = Date.now(); } else bb2.bandTopAt = 0;
            const LA = BR().arena?.[a0.id], hl = (LA?.hist || []).slice(-1)[0];
            const lostHere = !!hl && !hl.won && fl(hl.rpw) > 0 && fl(hl.rpw) >= pwP * 0.98;
            // Arène verrouillée (quête, dresseurs…) : un rival de la région perdu à cette puissance ou 45 min au haut du palier suffisent.
            let pre = '';
            try { pre = arenaPrereq(a0); } catch (e) {}
            const rivalLost = Object.entries(bb2.rpw || {}).some(([k, v]) => /^r:/.test(k) && fl(v) >= pwP * 0.98 && !rivalDefeated(num(k.slice(2))) && regionOfZone(num(k.slice(2))) === rsP.R);
            const since = bb2.bandTopAt ? Date.now() - bb2.bandTopAt : 0;
            bandDone = top && (lostHere || (!!pre && (rivalLost || since > 45 * MIN)) || since > 90 * MIN);
          }
        } catch (e) {}
        const natHold = (c) => !!rsP && rsP.top.length >= 6 && simLv(c.prestige, 100 + 10 * num(c.prestige)) >= bandTopSim && !bandDone;
        const natReserve = rsP ? rsP.top.filter((c) => !natHold(c) && num(c.level) >= 0.9 * (100 + 10 * num(c.prestige)) && !blocked('p:' + (c.uid || c.name))).reduce((a, c) => a + num(c.prestige) + 1, 0) : 0;
        for (const pass of [0, 1]) for (const loc of ['team', 'pension', 'storage']) {
          const list = (loc === 'team' ? game.playerTeam : game[loc]) || [];
          for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (!c) continue;
            const isCol = colSet.has(c), isPf = !!pf && pf.c === c, hold = anchorSet.has(c) && natHold(c) && !isCol && !isPf, isAnchor = anchorSet.has(c) && !hold;
            if (pass === 0 && !isCol && !isPf && !isAnchor) continue;
            const key = 'p:' + (c.uid || c.name);
            const p = num(c.prestige);
            const allowed = hold ? false : isAnchor ? pass === 0 : isPf || isCol ? pass === 0 && (isCol || !rsP || stones() - natReserve >= p + 1) : (loc !== 'storage' || penWant.has(c.uid)) && stones() - reserve() - (pf ? pf.next : 0) - natReserve >= p + 1;
            if (allowed && num(c.level) >= 100 + p * 10 && !blocked(key) && stones() >= 1) {
              call('prestigeCreature', i, loc);
              closeCreatureModal();
              if (num(c.prestige) > p) { out.push((c.name || 'Pokémon') + ' P' + c.prestige + (isCol ? ' (collection ' + col.name + ')' : isAnchor ? ' (natif : plafond de Résonance)' : '')); OBJ.t = 0; RESO.t = 0; }
              else block(key, 10, 60); // fragments ou pierres insuffisants
            }
            if (pass === 1 && this.spend(c, i, loc)) out.push('jetons ' + (c.name || ''));
          }
        }
        return out.length ? 'Prestige : ' + out.join(', ') : '';
      },
    },
    tower: {
      label: 'Tour de Combat (Quick Clear laissé au joueur) : run si le record doit monter d\'au moins 3 étages, pour une quête de Tour atteignable, ou pour les Marques quand un achat rentable de la boutique est à portée (1 ticket = 1 run complète)', every: 60000,
      st: { lastRun: 0 },
      // Étages gagnés attendus : la difficulté monte d'environ ×1,085 par étage (stats ennemies ≈ +4,2 %/étage, PV et dégâts),
      // la puissance d'équipe compte deux fois (attaque et survie).
      expectedGain() {
        const team = (game.playerTeam || []).filter(Boolean);
        const power = team.reduce((a, c) => a + (Number(call('calculateIndividualScore', c)) || 0), 0);
        // Quête de Tour : étages qui manquent au record pour la valider (0 si la quête ne demande pas un record).
        const tq = activeQuests().filter((q) => q.id === 'story_tower_climb' || /tower/i.test(q.trackingKey || ''));
        const need = tq.reduce((m, q) => Math.max(m, /record/i.test(q.trackingKey || '') ? num(q.target) - num(game.towerRecord) : 1), 0);
        const quest = tq.length > 0;
        const L = S.towerLast;
        if (!num(game.towerRecord)) return { power, gain: 99, quest, need, raison: 'aucun record' };
        if (!L || !(L.power > 0)) { S.towerLast = { power, record: num(game.towerRecord), at: Date.now() }; save(); return { power, gain: 0, quest, need, raison: 'référence enregistrée (puissance actuelle = record actuel)' }; }
        const gain = (2 * Math.log(Math.max(1e-9, power / L.power))) / Math.log(1.085) + (num(L.record) - num(game.towerRecord));
        return { power: Math.round(power), ref: Math.round(L.power), gain, quest, need };
      },
      // Filet de sécurité : une run qui n'avance plus (choix de relique jamais fait, fenêtre cachée…) bloque tout le jeu.
      watchdog() {
        const ts = game.towerState;
        if (!ts?.isActive) { this.st.wd = null; return; }
        const f = num(ts.currentFloor), now = Date.now();
        if (!this.st.wd || this.st.wd.f !== f) { this.st.wd = { f, at: now, step: 0 }; return; }
        const idle = now - this.st.wd.at;
        if (idle > 2 * MIN && this.st.wd.step === 0) {
          // 1) On rend le choix des reliques au pilote du jeu (il choisit seul, même fenêtre cachée).
          const rs = game.towerRelicAutoSettings;
          if (rs && uf().towerRelicAuto) rs.enabled = true;
          this.st.wd.step = 1; this.st.relicFallbackUntil = now + 30 * MIN;
          return 'Tour bloquée à l\'étage ' + f + ' depuis 2 min : choix des reliques rendu au pilote du jeu';
        }
        if (idle > 5 * MIN && this.st.wd.step === 1) {
          // 2) Toujours rien : on sort de la Tour en gardant les gains (même chose que le bouton « Quitter »).
          this.st.wd.step = 2;
          try { if (fn('confirmLeaveTower')) game.confirmLeaveTower(); else call('endTowerRun', true); } catch (e) {}
          this.st.lastRun = Date.now(); S.towerLastRunAt = Date.now(); save();
          return 'Tour bloquée à l\'étage ' + f + ' depuis 5 min : run arrêtée (gains gardés), retour au farm';
        }
      },
      // Marques par étage (code du jeu) : 1 + étage/100 (en moyenne) + bonus fixe de relique (max 3)
      // + bonus de boss tous les 10 étages (amélioration « Bonus de Marques de boss »).
      expectedMarks() {
        const H = (S.towerMarksHist || []).filter((x) => x > 0);
        if (H.length) return { m: H.reduce((a, b) => a + b, 0) / H.length, src: 'mesuré sur ' + H.length + ' run(s)' };
        const F = Math.max(10, Math.floor(num(game.towerRecord) * 0.95)), bb = num(game.permanentBoosts?.boss_mark_bonus);
        let m = 0;
        for (let y = 1; y <= F; y++) m += 1 + y / 100 + (y % 10 === 0 ? bb : 0);
        return { m, src: 'estimé (record ' + num(game.towerRecord) + ')' };
      },
      // Prochain achat de la boutique de la Tour, au même critère que la tâche Boutique (meilleur poids/coût).
      marksTarget() {
        const c = shopEntries(TOWER_SHOP).filter((x) => x.cost > 0 && x.w > 0 && !blocked('buy:' + x.key)).sort((a, b) => b.w / b.cost - a.w / a.cost)[0];
        if (!c) return null;
        return { key: c.key, lvl: c.lvl, cost: c.cost, need: Math.max(0, c.cost - (Number(game.triumphMarks) || 0)) };
      },
      // Bilan d'une run terminée : Marques réellement gagnées (sert à l'estimation suivante).
      closeRun() {
        const r = S.towerRunStart;
        if (!r || game.towerState?.isActive) return;
        S.towerRunStart = null;
        const got = (Number(game.triumphMarks) || 0) - r.marks + num(r.spent);
        if (got > 0) { S.towerMarksHist = [got, ...(S.towerMarksHist || [])].slice(0, 5); }
        save();
        return 'Tour terminée (' + r.mode + ') : +' + Math.max(0, got) + ' Marques en ' + Math.round((Date.now() - r.at) / MIN) + ' min, record ' + num(game.towerRecord);
      },
      run() {
        const w = this.watchdog();
        if (w) return w;
        // 3.4.7 : vitesse de combat au maximum acheté (×2 à ×6, étages déjà battus seulement ; l'issue ne change pas).
        if (game.towerState?.isActive && S.towerSpeedMax !== false && fn('toggleTowerCombatSpeed') && fn('getMaxTowerCombatSpeed')) {
          const mx = num(call('getMaxTowerCombatSpeed'));
          let k = 0;
          while (mx > 1 && (Number(game.towerCombatSpeed) || 1) < mx && k++ < 6) call('toggleTowerCombatSpeed');
          if (k) this.st.speed = 'vitesse ×' + (Number(game.towerCombatSpeed) || 1) + ' / ×' + mx;
        }
        const fin = this.closeRun();
        if (fin) { this.st.lastEnd = fin; return fin; }
        if (!uf().towerTab || busy()) return;
        if (num(game.combatTickets) <= 0) return;
        this.st.lastRun = Math.max(this.st.lastRun || 0, num(S.towerLastRunAt));
        // Une vraie run bloque le farm de zone : on ne la lance que si elle doit battre nettement le record
        // (équipe plus forte depuis la dernière run) ou si une quête demande des étages de Tour.
        if ((uf().towerRelicAuto || S.towerRuns !== false) && Date.now() - this.st.lastRun > 30 * MIN) {
          const est = this.expectedGain();
          this.st.est = est;
          // Sans quête : seulement si le record doit monter d'au moins 3 étages. Avec une quête de record (ex. Étage 100) :
          // seulement si l'équipe peut atteindre l'étage demandé ; sinon chaque run (étage 1 → record) bloque le farm pour rien.
          const recordRun = est.quest ? est.gain >= Math.max(1, est.need || 0) - 0.25 : est.gain >= (Number(S.towerMinGain) || 3);
          // Mode Marques. Une run coûte 1 Ticket de Combat (vérifié en jeu) : les tickets sont la vraie limite, donc chaque
          // ticket sert une run complète (jusqu'à la défaite, là où les étages rapportent le plus). On ne dépense un ticket que si
          // les Marques débloquent un achat rentable dans 1 à 3 runs, ou si le stock de tickets dépasse S.towerTicketStock.
          // Plus tard, l'équipe monte plus haut et chaque ticket rapporte plus : inutile de les brûler sans achat en vue.
          let marksRun = false, why = '';
          if (!recordRun && S.towerMarksMode !== false) {
            const tgt = this.marksTarget(), em = this.expectedMarks(), tk = num(game.combatTickets);
            this.st.marks = { cible: tgt, parRun: Math.round(em.m), source: em.src, tickets: tk };
            const holdZone = storyQuests().some((q) => num(q.specialParams?.requiredZone) === curZone() && !blocked('q:' + q.id));
            const incense = (game.activeBoosts || []).some((b) => b && /roamer|incense/i.test(JSON.stringify(b)));
            const runsNeeded = tgt && tgt.need > 0 ? Math.ceil(tgt.need / Math.max(1, em.m)) : 0;
            const gateZ = num(BRAIN.gate);
            if (gateZ && gateZ === curZone()) this.st.marks.attente = 'maîtrise de la zone ' + gateZ + ' d\'abord (elle ouvre la suite)';
            else if (holdZone) this.st.marks.attente = 'quête d\'histoire dans cette zone';
            else if (incense) this.st.marks.attente = 'Encens d\'errant actif';
            else if (tgt && tgt.need > 0 && runsNeeded <= Math.min(3, tk)) { marksRun = true; why = tgt.key + ' (' + tgt.cost + ' Marques, encore ' + tgt.need + ')'; }
            else if (tk >= num(S.towerTicketStock || 15)) { marksRun = true; why = 'stock de ' + tk + ' tickets'; }
          }
          if (!recordRun && !marksRun) return;
          this.st.lastRun = Date.now(); S.towerLastRunAt = Date.now();
          S.towerRunStart = { marks: Number(game.triumphMarks) || 0, at: Date.now(), mode: recordRun ? 'record' : 'Marques', spent: 0 };
          S.towerLast = { power: est.power, record: num(game.towerRecord), at: Date.now() };
          save();
          call('startTowerRun');
          if (!game.towerState?.isActive) { S.towerRunStart = null; save(); return; }
          return recordRun ? 'Tour : run lancée (' + (est.quest ? 'quête de Tour, ' : '') + '≈ +' + est.gain.toFixed(1) + ' étages attendus)'
            : 'Tour : run pour les Marques → ' + why + ', ≈ ' + Math.round(this.expectedMarks().m) + ' Marques par run';
        }
      },
    },
    capture: {
      label: 'Captures : cibles des quêtes, nouvelles espèces, doublons utiles + lancer de Balls', every: 1500,
      st: { lastTargets: 0, why: '' },
      throwBall() {
        const btns = [...document.querySelectorAll('#captureModal [data-action="tryCapture"]')];
        if (!btns.length) return;
        const info = btns.map((b, i) => ({
          b, i,
          key: b.getAttribute('data-arg') || '',
          name: (b.querySelector('.capture-ball-name')?.textContent || '').trim(),
          rate: Number(((b.querySelector('.capture-ball-rate')?.textContent || '').match(/[\d.,]+/) || ['0'])[0].replace(',', '.')),
          count: num((b.querySelector('.ball-count-badge')?.textContent || '').replace(/\D/g, '')),
        })).filter((x) => x.count > 0 && !x.b.disabled);
        if (!info.length) { call('skipCapture'); return 'Plus de Balls : capture abandonnée'; }
        const e = game.currentEnemy || {};
        const needed = captureNeeds().some((n) => n.species && n.species.includes(e.name));
        // Mission avec filtre (méga-évolution : un 31 dans une stat qui manque) : sinon, on laisse partir et on garde les Balls.
        const mf = captureNeeds().filter((n) => n.filter && n.species && n.species.includes(e.name));
        if (mf.length && !mf.some((n) => n.filter(e)) && !e.isShiny && !e.isRoaming && !/legend/i.test(String(e.rarity))) {
          const other = captureNeeds().some((n) => !n.filter && n.species && n.species.includes(e.name)) || (S.captureNew && !caughtNames().has(e.name));
          if (!other) { call('skipCapture'); return S.verbose ? 'Capture passée : ' + e.name + ' (ses IV n\'améliorent pas le meilleur essai de la quête)' : ''; }
        }
        const ivTag = mf.length ? ' [IV ' + IVK.map((k) => num(e[k])).join('/') + ']' : '';
        // Rencontres exceptionnelles : chromatique, légendaire vagabond (Sulfura, Électhor…), légendaire, ou espèce de quête légendaire.
        // Seulement 3 lancers : on ne prend pas de risque, Master Ball si aucune Ball ordinaire n'atteint 95 %.
        let rare = S.captureRare !== false && !!(e.isShiny || e.isRoaming || /legend/i.test(String(e.rarity)));
        // Pokémon d'événement (forme « christmas » etc.) : ce sont des vagabonds (vérifié dans le code du jeu).
        // Espèce d'événement déjà obtenue et pas chromatique : doublon, on ne sacrifie pas de Master Ball.
        const evForm = e.eventForm ? String(e.eventForm) : '';
        if (rare && evForm && !e.isShiny && !needed) {
          const got = (game.christmasQuestState?.capturedSpecies || []).map((x) => String(x).toLowerCase());
          if (evForm === 'christmas' && got.includes(String(e.name || '').toLowerCase())) rare = false;
        }
        const isMaster = (x) => /master/i.test(x.key || x.name);
        const ordinary = info.filter((x) => !isMaster(x));
        // Depuis le 9/12 : 3 lancers par rencontre (game.captureAttemptsUsed = lancers déjà faits), puis fuite
        // (sauf lancer bonus « Seconde chance »). La Master Ball s'achète à prix croissant (×1,1) : on la garde pour le dernier lancer.
        const used = Math.max(0, num(game.captureAttemptsUsed));
        const last = used >= 2 || !!game.reflexActive;
        const bestOrd = ordinary.slice().sort((a, b) => b.rate - a.rate)[0];
        let pick;
        if (rare) {
          // Légendaire déjà possédé (quête « Éleveur légendaire », fusion) : pas de Master Ball, la meilleure Ball ordinaire.
          const dupLeg = !e.isShiny && !e.isRoaming && ownedNames().has(e.name);
          pick = ordinary.find((x) => x.rate >= 95) || (!last && bestOrd && bestOrd.rate > 0 ? bestOrd : null) || (dupLeg ? bestOrd : info.find(isMaster)) || bestOrd;
        } else {
          if (!ordinary.length) { call('skipCapture'); return; }
          // Coût attendu par capture = prix unitaire ÷ taux (PokéMart : Poké 1 350, Super 4 050, Hyper 10 125 ₽).
          // Espèce recherchée (quête, nouvelle espèce) au dernier lancer : la meilleure Ball, pour ne pas la laisser fuir.
          const price = (x) => { const k = String(x.key || x.name).toLowerCase(); return /hyper|ultra/.test(k) ? 10125 : /great|super/.test(k) ? 4050 : 1350; };
          pick = (last && needed ? bestOrd : null) || ordinary.filter((x) => x.rate > 0).sort((a, b) => price(a) / a.rate - price(b) / b.rate)[0] || ordinary[0];
        }
        if (!pick) { call('skipCapture'); return; }
        pick.b.click();
        return 'Capture : ' + (e.name || '?') + (evForm ? ' (événement ' + evForm + ')' : '') + ivTag + ' avec ' + (pick.name || 'Ball') + ' (' + pick.rate + ' %, lancer ' + (used + 1) + ')';
      },
      run() {
        if (game.combatState === 'capture' && document.querySelector('#captureModal [data-action="tryCapture"]')) return S.tasks.modals ? '' : this.throwBall();
        if (busy() || Date.now() - this.st.lastTargets < 10000) return;
        this.st.lastTargets = Date.now();
        // Option du jeu « Pause sur rare » : sans elle, un vagabond/chromatique vaincu part sans fenêtre de capture.
        if (game.pauseOnRare === false && S.captureRare !== false) { game.pauseOnRare = true; log('Option « Pause sur rare » réactivée (sinon les vagabonds ne se capturent pas)'); }
        const max = Math.max(1, num(call('_getCaptureMaxSlots')) || 1);
        const want = ballCount() > 0 ? wantedHere().slice(0, max) : [];
        const tg = (game.captureTargets || []).slice();
        const names = want.map((w) => w.s);
        let changed = false;
        for (const s of tg) if (!names.includes(s)) { call('toggleCaptureTarget', s); changed = true; }
        for (const s of names) if (!(game.captureTargets || []).includes(s)) { call('toggleCaptureTarget', s); changed = true; }
        const wantMode = names.length ? 2 : 0;
        if ((game.captureMode === 2) !== (wantMode === 2)) { call('toggleCaptureMode'); changed = true; }
        const w = document.getElementById('captureTargetWrapper');
        if (w && w.classList.contains('show') && Date.now() - lastUserInput >= S.userIdleMs) { w.classList.remove('show'); w.style.display = 'none'; }
        const why = want.map((x) => x.s + ' (' + x.why + ')').join(', ');
        this.st.why = why || 'aucune';
        if (changed) return 'Cibles de capture : ' + (why || 'aucune');
      },
    },
    balls: {
      label: 'Balls au PokéMart (la boutique à jetons n\'en vend pas) : stock = 1 h de consommation, entre minBalls et ballMax', every: 60000,
      run() {
        if (savingQuest() || !uf().shopTab || !fn('getPokeMartOfferItems')) return;
        const T = ballTarget(), stock = ballCount();
        if (stock >= T) return;
        const money = () => Number(game.pokedollars) || 0;
        const offers = (call('getPokeMartOfferItems') || []).filter((o) => o && o.item && BALL_POWER[o.item.itemId] &&
          !(Number(o.item.dustCost) > 0) && !(o.item.costItems || []).length);
        const unit = (o) => o.item.cost / (o.item.amount || 1); // la Poké Ball reste la moins chère par capture (voir le lancer)
        offers.sort((a, b) => unit(a) - unit(b));
        const cap = stock === 0 ? 0.5 : stock < S.minBalls ? 0.3 : 0.1;
        const out = [];
        for (const o of offers) {
          if (o.item.cost > cashAll() * cap || call('isPokeMartOfferSoldOut', o.key) || !ensureCash(o.item.cost)) continue;
          const before = ballCount();
          const spent = buyChecked({ key: o.key, lvl: 0 }, money, (k) => game.buyPokeMartItem(k));
          if (spent) { ECO.spentMoney += spent; ECO.bought += Math.max(0, ballCount() - before); out.push(o.item.name || o.key); }
          if (ballCount() >= T) break;
        }
        return out.length ? 'Balls : ' + out.join(', ') + ' — stock ' + ballCount() + '/' + T : '';
      },
    },
    ultimate: {
      label: 'Attaque ultime : la lancer dès qu\'elle est prête (compte pour les quêtes)', every: 1000,
      run() {
        if (game.autoUltimate && game.autoSelectEnabled && !activeQuests().some((q) => q.trackingKey === 'ultimateUsedManual')) return;
        const b = document.getElementById('ultimateButton');
        if (b && b.classList.contains('ready') && !b.disabled && game.combatState === 'fighting') {
          const n = num(game.stats?.ultimateUsed);
          b.click();
          if (num(game.stats?.ultimateUsed) > n) return S.verbose ? 'Ultime lancée' : '';
        }
      },
    },
    questActions: {
      label: 'Quêtes à action unique (ordre d\'équipe, attaques, recycleur, amélioration pension…)', every: 20000,
      run() {
        if (busy()) return;
        const out = [];
        for (const q of activeQuests()) {
          const tk = q.trackingKey || '';
          if (blocked('qa:' + q.id)) continue;
          if (tk === 'active_pokemon_drag' && (game.playerTeam || []).length >= 2) {
            call('reorderTeam', 1, 0); out.push('Pokémon de tête changé');
          } else if (tk === 'move_drag' && fn('onMoveDrop')) {
            const c = game.playerTeam?.[0], mv = c && c.currentMoves;
            if (Array.isArray(mv) && mv.length >= 2) {
              const name = (m) => (typeof m === 'string' ? m : m && (m.name || m.id));
              const ev = (moveName) => ({ preventDefault() {}, dataTransfer: { getData: () => JSON.stringify({ location: 'team', creatureIndex: 0, moveName }) } });
              game.onMoveDrop(ev(name(mv[1])), 0, 'team', name(mv[0]));
              closeCreatureModal(); out.push('attaques réordonnées');
            }
          } else if (tk === 'recyclerUsed' && uf().recyclerSubTab) {
            const keep = new Set((game.playerTeam || []).map((c) => c && c.name));
            const k = Object.keys(game.shards || {}).filter((x) => num(game.shards[x]) > 0 && !keep.has(x)).sort((a, b) => num(game.shards[b]) - num(game.shards[a]))[0];
            if (k) { call('recycleShards', k, 'common', 1); out.push('1 fragment recyclé (' + k + ')'); }
          } else if (tk === 'pensionUpgradeBought' && uf().shopTab) {
            call('buyUpgrade', 'pension'); out.push('amélioration pension');
          } else if (tk === 'vitaminUsed') {
            TASKS.vitamins.run.call(TASKS.vitamins);
          } else continue;
          block('qa:' + q.id, 5, 30);
        }
        return out.length ? 'Quête : ' + out.join(', ') : '';
      },
    },
    towerRelics: {
      label: 'Tour : choisit la meilleure relique ou le meilleur butin (valeur en Marques : étages gagnés, Prime Triomphale, objets), relance si tout est faible', every: 1000,
      st: { log: [] },
      run() {
        // Le pilote du jeu (priorités fixes) choisirait à notre place : on le laisse aux runs groupées et on prend la main en direct.
        const rs = game.towerRelicAutoSettings;
        if (rs && typeof rs === 'object') {
          if (rs.enabled && uf().towerRelicAuto && Date.now() > num(TASKS.tower?.st?.relicFallbackUntil)) rs.enabled = false;
          if (!this.st.prioSet) {
            const x = towerCtx();
            rs.prioritySlots = [{ key: 'triumph_prime', minRarity: 'legendary' }, { key: x.p >= 0.5 ? 'power_band' : 'mystic_specs', minRarity: 'common' },
              { key: 'armor_breaker', minRarity: 'common' }, { key: 'golem_heart', minRarity: 'common' }];
            rs.skipItemLoot = false;
            this.st.prioSet = true;
          }
        }
        const grid = document.getElementById('relicOptionsGrid');
        if (!grid || !game.towerState?.isActive) return;
        const cards = [...grid.querySelectorAll('.relic-card')].filter((c) => c.offsetParent !== null);
        if (!cards.length) return;
        const sig = cards.map((c) => c.dataset.key || c.dataset.itemKey).join('|') + '@' + num(game.towerState.currentFloor) + '#' + num(game.towerState.relicRerollsRemaining);
        if (this.st.sig === sig && Date.now() - this.st.at < 4000) return;
        this.st.sig = sig; this.st.at = Date.now();
        const x = towerCtx();
        const scored = cards.map((c) => ({ c, ...towerCardValue(c, x) })).sort((a, b) => b.v - a.v);
        const best = scored[0];
        // Relance : tout est faible (moins d'un demi-étage) et il reste des relances.
        const rr = document.querySelector('.relic-reroll-btn');
        if (rr && num(game.towerState.relicRerollsRemaining) > 0 && best.v < 0.5 * (x.marks + 2)) {
          rr.click();
          return 'Tour étage ' + x.F + ' : relance (' + scored.map((o) => o.label + ' ' + o.v.toFixed(1)).join(', ') + ')';
        }
        best.c.click();
        const line = 'étage ' + x.F + ' : ' + best.label + ' (' + best.v.toFixed(1) + ') plutôt que ' + scored.slice(1).map((o) => o.label + ' ' + o.v.toFixed(1)).join(', ');
        this.st.log = [line, ...this.st.log].slice(0, 20);
        return 'Tour ' + line;
      },
    },
    evolve: {
      label: 'Évolutions : fait évoluer dès que possible (niveau atteint, ou objet d\'évolution déjà dans le sac), sans perdre une espèce irremplaçable', every: 30000,
      st: { kept: {} },
      run() {
        if (busy() || !fn('getAvailableEvolutionOptions') || !fn('evolveCreature') || Date.now() - lastUserInput < S.userIdleMs) return;
        const out = [];
        for (const loc of ['team', 'pension', 'storage']) {
          const list = () => (loc === 'team' ? game.playerTeam : game[loc]) || [];
          if (loc === 'team') this.st.kept = {};
          for (let i = list().length - 1; i >= 0; i--) {
            const c = list()[i];
            if (!c || blocked('evo:' + c.uid) || labBusyUid(c.uid)) continue; // modèle d'une cuve ou d'un préchauffage : on n'y touche pas
            let opts = [];
            try { opts = call('getAvailableEvolutionOptions', c) || []; } catch (e) {}
            // Sans objet d'abord ; objet seulement s'il est déjà dans le sac (jamais acheté pour ça).
            const opt = opts.find((o) => o && !o.requiredItem) || opts.find((o) => o && o.requiredItem && num(game.items?.[o.requiredItem]) > 0);
            if (!opt) continue;
            if (loc === 'team' && list().length <= 1) continue;
            const keep = evoKeep(c, opt);
            if (keep) { (this.st.kept || (this.st.kept = {}))[c.name] = keep; continue; }
            const before = c.name, n = list().length;
            try { game.evolveCreature(i, loc, opt); } catch (e) {}
            try { W.__closeEvolutionModal && W.__closeEvolutionModal(); } catch (e) {}
            closeCreatureModal();
            if (c.name !== before || list().length !== n) out.push(before + ' → ' + opt.evolves_to + (list().length !== n ? ' (fusion)' : ''));
            else block('evo:' + c.uid, 30, 240);
          }
        }
        // La fenêtre d'évolution s'ouvre avec un léger retard : on la ferme ensuite.
        if (out.length) [2500, 6000].forEach((ms) => setTimeout(() => { try { W.__closeEvolutionModal && W.__closeEvolutionModal(); } catch (e) {} }, ms));
        return out.length ? 'Évolution : ' + out.join(', ') : '';
      },
    },
    team: {
      label: 'Équipe : combattants choisis sur types et attaques (les stats de combat sont celles du compte), autres places pour la croissance du compte (stats des membres), alignement sur le champion quand l\'arène est défiable', every: 2 * MIN,
      st: { why: '', cands: [] },
      // Potentiel = somme des stats que le Pokémon aura à son niveau max actuel (100 + 10 × prestige),
      // calculée par le jeu lui-même (IV, nature, rareté, prestige, chromatique, synergies, bonus du compte).
      potential(c) {
        try {
          if (typeof c.calculatePersonalStats === 'function') {
            const lvl = typeof c.getMaxLevel === 'function' ? c.getMaxLevel() : 100 + num(c.prestige) * 10;
            const v = c.calculatePersonalStats({ game, progress: { level: lvl, prestige: num(c.prestige) } })?.values || {};
            const sum = ['hp', 'attack', 'spattack', 'defense', 'spdefense', 'speed'].reduce((a, k) => a + (Number(v[k]) || 0), 0);
            if (sum > 0) return sum;
          }
        } catch (e) {}
        const b = W.POKEMON_BASE_STATS?.[c.name] || {};
        const base = ['hp', 'attack', 'spattack', 'defense', 'spdefense', 'speed'].reduce((a, k) => a + (Number(b[k]) || 0), 0) || 1;
        const rm = Number(W.RARITY_MULTIPLIERS?.[c.rarity] ?? W.RARITY_MULTIPLIERS?.[String(c.rarity).toUpperCase()]) || 1;
        return base * 10 * rm * (1 + 0.25 * num(c.prestige)) * (c.isShiny ? 1.25 : 1);
      },
      retry() { last.team = Date.now() - this.every + 30000; }, // réessayer dans 30 s
      run() {
        if (busy() || call('isTeamRosterEditLocked') || Date.now() - lastUserInput < 60000) return this.retry();
        const power = (c) => Number(call('calculateIndividualScore', c)) || 0;
        const locked = (c) => (fn('isCreatureRocketLocked') && game.isCreatureRocketLocked(c)) ||
          (fn('isUidInActiveExpeditions') && c.uid != null && game.isUidInActiveExpeditions(c.uid));
        const potCache = new Map();
        const pot = (c) => { if (!potCache.has(c)) potCache.set(c, this.potential(c)); return potCache.get(c); };
        const out = [];
        // 1) Remplir les places libres avec le meilleur potentiel du stockage.
        for (let k = 0; k < 8; k++) {
          const st = game.storage || [];
          let bi = -1;
          st.forEach((c, i) => { if (c && !locked(c) && (bi < 0 || pot(c) > pot(st[bi]))) bi = i; });
          if (bi < 0) break;
          const n = (game.playerTeam || []).length, name = st[bi].name;
          call('moveToTeam', bi);
          if ((game.playerTeam || []).length === n) break;
          out.push(name + ' ajouté');
        }
        const team = game.playerTeam || [], size = team.length;
        if (!size) return out.join(', ');
        // La pension compte aussi : un Pokémon qui s'y entraîne (ex. Arcanine niv. 86) peut être le meilleur contre un champion.
        const pool = [...team, ...(game.storage || []), ...(game.pension || [])].filter((c) => c && !locked(c));
        // Une espèce une seule fois (les doublons servent de fragments, pas de place d'équipe).
        const bestFight = new Map();
        for (const c of pool) { const k = c.name, b = bestFight.get(k); if (!b || num(c.maxHp) > num(b.maxHp)) bestFight.set(k, c); }
        const hpRef = Math.max(1, ...[...bestFight.values()].map((c) => num(c.maxHp)));
        const survB = (c) => Math.sqrt(Math.min(1, num(c.maxHp) / hpRef));
        const bestOf = new Map();
        for (const c of pool) { const k = c.name; if (!bestOf.has(k) || pot(c) > pot(bestOf.get(k)) || (c.isFavorite && !bestOf.get(k).isFavorite)) bestOf.set(k, c); }
        const want = [];
        pool.filter((c) => c.isFavorite).forEach((c) => want.length < size && !want.includes(c) && want.push(c));
        // Plan par objectif (zone et badge) plutôt que Pokémon par Pokémon.
        const fight = Math.min(num(S.fightSlots ?? 2), size);
        const maxP = Math.max(1, ...pool.map(power));
        const able = [...bestOf.values()].filter((c) => power(c) >= 0.25 * maxP); // assez solides pour combattre maintenant
        const badge = badgeOpp(false), zone = zoneOpp(), rival = rivalOpp();
        const plan = { t: Date.now() };
        const train = new Set();
        if (badge && badge.ready) {
          // 2a) Arène défiable : toute l'équipe = la meilleure couverture de l'équipe du champion, avec les stats actuelles.
          const rsA = resoArenaState();
          const bt = rsA ? null : bestTeam(badge.id, (c) => !locked(c));
          const r = rsA ? resoArenaPick(badge, size - want.length, (c) => !locked(c)) : bt ? { out: bt.filter((c) => !want.includes(c)).slice(0, Math.max(0, size - want.length)), perOpp: [], focus: [], changed: [], score: 0 } : arenaPick(badge, size - want.length, (c) => !locked(c));
          if (bt) plan.meilleurEssai = 'équipe du meilleur essai (' + Math.round(100 * fl(BR().arena[badge.id]?.best?.frac)) + ' % des PV adverses)';
          if (r.focus?.length) plan.cibleApresDefaite = r.focus.map(pkName);
          if (r.changed?.length) plan.remplacements = r.changed;
          plan.pvEquipe = r.out.reduce((s, c) => s + num(c.maxHp), 0);
          r.out.forEach((c) => { if (want.length < size && !want.includes(c)) want.push(c); });
          plan.objectif = badge.ctx + ' — prête à défier'; plan.arene = badge.id; plan.equipe = r.out.map((c) => c.name); plan.couverture = r.perOpp;
          plan.puissancePrevue = Math.round(r.out.reduce((s, c) => s + power(c), 0));
        } else if (rival) {
          const r = coverPick([...bestFight.values()].filter((c) => num(c.maxHp) >= 0.2 * hpRef), rival, size - want.length, (c) => c, survB);
          r.out.forEach((c) => { if (want.length < size && !want.includes(c)) want.push(c); });
          plan.objectif = rival.ctx; plan.equipe = r.out.map((c) => c.name);
        } else {
          // 2b) Farm de la zone : les combattants qui battent le mieux ses sauvages (pondérés par leur fréquence, radar compris).
          const rz = farmPick(able, zone, Math.max(0, fight - want.length));
          rz.out.forEach((c) => { if (want.length < fight && !want.includes(c)) want.push(c); });
          plan.zone = { adversaires: zone.ctx, combattants: rz.out.map((c) => c.name + ' niv. ' + c.level), parAdversaire: rz.temps };
          // 2c) Prochain badge : les stats de combat sont celles du compte, donc inutile d'entraîner une escouade à l'avance ;
          //     on note seulement quels Pokémon couvrent le champion (types, attaques) pour le jour du défi.
          if (badge) {
            const rb = coverPick([...bestOf.values()], badge, Math.min(size, 4));
            plan.badge = { objectif: badge.ctx, bloque: badge.why, contres: rb.out.map((c) => c.name), couverture: +rb.cover.toFixed(2), detail: rb.perOpp };
          }
        }
        // 3) Le reste : croissance du compte. Les gains passifs par seconde = somme des stats des membres de l'équipe
        //    (+ part de la pension) : on prend ceux qui y contribuent le plus, stats actuelles + 30 % de leur marge de
        //    progression (ils gagnent des niveaux en équipe). Chaque stat est pesée par rapport à celle du compte.
        const KS = [['maxHp', 'hp'], ['attack', 'attack'], ['spattack', 'spattack'], ['defense', 'defense'], ['spdefense', 'spdefense'], ['speed', 'speed']];
        const grow = (c) => { const p = atPotential(c); return KS.reduce((a, [ck, ak]) => { const cur = fl(c[ck]), po = Math.max(cur, fl(p[ck])); return a + (cur + 0.3 * (po - cur)) / AS(ak); }, 0); };
        const gMemo = new Map(); const g2 = (c) => { if (!gMemo.has(c)) gMemo.set(c, grow(c)); return gMemo.get(c); };
        [...bestOf.values()].sort((a, b) => g2(b) - g2(a)).forEach((c) => { if (want.length < size && !want.includes(c)) want.push(c); });
        pool.slice().sort((a, b) => g2(b) - g2(a)).forEach((c) => { if (want.length < size && !want.includes(c)) want.push(c); });
        want.forEach((c, i) => { if (i >= fight && !atMaxLevel(c) && !(badge && badge.ready)) train.add(c); });
        // 3b) Quêtes « Spécialiste {type} » : au moins un membre capable d'infliger ce type (à la place d'un « potentiel »).
        const questPick = new Set();
        for (const t of questTypes()) {
          const already = want.find((c) => hasTypeMove(c, t));
          if (already) { questPick.add(already); continue; }
          const cand = pool.filter((c) => !want.includes(c) && hasTypeMove(c, t)).sort((a, b) => power(b) - power(a))[0];
          if (!cand) continue;
          for (let k = want.length - 1; k >= fight; k--) if (!want[k].isFavorite && !questPick.has(want[k])) { want[k] = cand; questPick.add(cand); break; }
        }
        // 3b-bis) Événement « Esprit Combattif de Noël » : 2 500 victoires avec un Pokémon de Noël SUR LE TERRAIN
        //   (vérifié dans le code : seul le combattant actif compte). On garde le meilleur Pokémon de Noël dans l'équipe.
        let xmasPick = null;
        {
          const xs = game.christmasQuestState;
          if (xs && !xs.claimed?.xmas_active_wins && num(xs.progress?.xmas_active_wins) < 2500 && fn('claimChristmasQuest')) {
            xmasPick = want.find((c) => c.eventForm === 'christmas') ||
              pool.filter((c) => c && c.eventForm === 'christmas').sort((a, b) => power(b) - power(a))[0] || null;
            if (xmasPick && !want.includes(xmasPick)) {
              for (let k = want.length - 1; k >= 0; k--) if (!want[k].isFavorite && !questPick.has(want[k])) { want[k] = xmasPick; break; }
            }
            if (xmasPick && want.includes(xmasPick)) questPick.add(xmasPick); else xmasPick = null;
          }
        }
        // 3b-ter) Objectifs d'histoire qui demandent des niveaux (pas pendant une arène, la Ligue ou un rival) :
        //   évolution vers une espèce absente du Pokédex, Pokémon à monter au niveau max pour le prestige qui active
        //   un bonus de collection. En équipe, ils reçoivent l'XP partagée (20× plus qu'en pension).
        const objSet = new Set();
        const hard = hardHunt(), tough = !hard && !(badge && badge.ready) && !rival && hardZone();
        if (hard || tough) plan.combatPur = true;
        if (!(badge && badge.ready) && !rival && !hard && !tough) {
          const ob = objectives();
          const picks = [];
          const lvUp = (ob.collection?.todo || []).filter((t) => t.need > 0).sort((a, b) => a.need - b.need)[0];
          if (lvUp) picks.push(lvUp.c);
          if (ob.dex) picks.push(ob.dex.c);
          const pf = prestigeFocus();
          if (pf && num(pf.c.level) < pf.needLv) picks.unshift(pf.c); // quête de prestige : le pilote prend l'XP d'équipe
          const rf = renfort();
          if (rf) rf.contres.filter((x) => x.aMonter && !atMaxLevel(x.c)).slice(0, 3).reverse().forEach((x) => picks.unshift(x.c)); // renforcement : les contres montent en équipe
          const mset = new Set(missionTeam());
          // 3.5.0 — Résonance : les natifs pas encore au niveau max s'entraînent dans les places hors combat
          // (le plafond de toute l'équipe en arène, Ligue et dresseurs suit leurs niveaux simulés).
          // 3.6.0 : ils passent juste après les missions, avant les autres objectifs (pilote de prestige, renforts, Pokédex).
          const rs = resoState();
          if (rs) {
            const room = Math.max(0, size - fight - mset.size);
            const tr = rs.natives.slice(0, 8).filter((c) => !locked(c) && !atMaxLevel(c) && !mset.has(c)).slice(0, room);
            picks.unshift(...tr);
            plan.resonance = { region: rs.R, plafond: 'P' + rs.cap.prestige + ' L' + rs.cap.level, entrainement: tr.map((c) => c.name + ' P' + num(c.prestige) + ' L' + num(c.level)) };
          }
          picks.unshift(...mset);
          for (const c of picks) {
            if (!c || locked(c) || (atMaxLevel(c) && !mset.has(c)) || objSet.has(c)) continue;
            if (!want.includes(c)) for (let k = want.length - 1; k >= fight; k--) if (!want[k].isFavorite && !questPick.has(want[k]) && !objSet.has(want[k])) { want[k] = c; break; }
            if (want.includes(c)) objSet.add(c);
          }
          if (objSet.size) plan.objectifs = [...objSet].map((c) => c.name + ' niv. ' + c.level);
        }
        // 3c) Optimiseur d'équipe COMPLÈTE (au lieu de Pokémon par Pokémon) : note = combat × croissance^0,35 × argent^0,3 × XP^0,15.
        //   combat : synergies (multiplient les stats du compte), talent « maître » d'équipe, efficacité du meilleur combattant
        //            contre les adversaires du moment (sauvages pondérés, ou équipe du champion quand l'arène est défiable) ;
        //   croissance : stats des membres (gains passifs) × synergies × aura ; argent : collecteur + synergies ; XP : mentor + synergies.
        let optApplied = false;
        const optOpp = badge && badge.ready ? badge : rival || zone;
        const effMemo = new Map();
        // Chasse au légendaire : c'est lui qu'il faut battre (les autres sauvages de la zone tombent de toute façon).
        let huntOpp = null;
        if (hard) { const sp = captureNeeds().filter((x) => x.zone === curZone()).flatMap((x) => x.species || []); const l = zone.list.filter((e) => sp.includes(e.n)); if (l.length) huntOpp = { ctx: 'légendaire de quête', list: l }; }
        const leadBase = (c) => {
          if (!effMemo.has(c)) effMemo.set(c, optOpp === zone ? 1 / Math.max(1e-12, farmCost(c, huntOpp || zone)) : Math.exp(matchScore(c, optOpp)));
          return effMemo.get(c);
        };
        const synCur = synOf(team);
        const partMemo = new Map();
        const partsOf = (c) => { if (!partMemo.has(c)) partMemo.set(c, farmParts(c, huntOpp || zone)); return partMemo.get(c); };
        const teamScore = (members, over) => {
          const syn = synOf(members), r = (k) => (Number(syn[SYN_KEYS[k]]) || 1) / (Number(synCur[SYN_KEYS[k]]) || 1);
          const tal = (c) => (over && over.c === c ? over.t : c.passiveTalent);
          let best = null, bestE = 0;
          if (hard || tough) {
            // Combat pur : le meilleur combattant (celui qui mène) + un tiers du suivant (relais après un K.-O.).
            const mt = 1 + 0.85 * stackOf(members, 'maitre', over), v = [];
            for (const c of members) { const p = partsOf(c); if (p && p.length) v.push(1 / Math.max(1e-30, partsCost(p, r, mt * (1 + (ACTIVE_T[tal(c)] || 0))))); }
            if (v.length) { v.sort((a, b) => b - a); return v[0] + (v[1] || 0) / 3; }
          }
          for (const c of members) { const e = leadBase(c) * (1 + (ACTIVE_T[tal(c)] || 0)); if (e > bestE) { bestE = e; best = c; } }
          if (!best) return 0;
          const cat = mainCategory(best).main;
          const maitre = stackOf(members, 'maitre', over), aura = stackOf(members, 'aura', over);
          const C = bestE * r(cat) * (1 + 0.85 * maitre) * Math.sqrt(r('hp') * (r('defense') + r('spdefense')) / 2) * Math.sqrt(r('speed'));
          if (hard || tough) return bestE * r(cat) * (1 + 0.85 * maitre) * r('hp') * (r('defense') + r('spdefense')) / 2 * Math.sqrt(r('speed'));
          let G = 0;
          for (const [ck, ak] of KS) { let sum = 0; for (const c of members) sum += fl(c[ck]); G += sum / AS(ak) * r(ak); }
          G *= 1 + aura;
          const money = 1 + stackOf(members, 'collecteur', over) + (Number(syn.pokedollars_mult) || 0);
          const xp = (Number(syn.exp_mult) || 1) * (1 + stackOf(members, 'mentor', over));
          return C * Math.pow(Math.max(1e-9, G), 0.35) * Math.pow(money, 0.3) * Math.pow(xp, 0.15);
        };
        this.teamScore = teamScore;
        if (!((badge && badge.ready) || rival)) try {
          const locked = new Set([...want.filter((c) => c.isFavorite), ...questPick, ...objSet]);
          // Combat pur : on part de l'équipe en place et on ne la change que pour un gain net (≥ 15 %).
          let cur = (hard || tough) && team.filter(Boolean).length === size ? team.slice(0, size) : want.slice(0, size);
          const cands = [...bestOf.values()].sort((a, b) => g2(b) - g2(a)).slice(0, 45);
          for (const c of [...bestOf.values()]) if ((STACK[c.passiveTalent] || c.passiveTalent === 'elu') && !cands.includes(c)) cands.push(c);
          let score = teamScore(cur);
          const start = score;
          for (let pass = 0; pass < 3; pass++) {
            let improved = false;
            for (let i = 0; i < cur.length; i++) {
              if (locked.has(cur[i])) continue;
              let bestC = null, bestS = score;
              for (const c of cands) {
                if (cur.includes(c) || cur.some((m) => m.name === c.name)) continue;
                const trial = cur.slice(); trial[i] = c;
                const sc = teamScore(trial);
                if (sc > bestS * 1.0001) { bestS = sc; bestC = c; }
              }
              if (bestC) { cur[i] = bestC; score = bestS; improved = true; }
            }
            if (!improved) break;
          }
          const syn = synOf(cur);
          plan.optimiseur = { gain: +(score / Math.max(1e-12, start)).toFixed(3), equipe: cur.map((c) => c.name + (c.passiveTalent ? ' [' + c.passiveTalent + ']' : '')),
            synergies: DB.synList ? (() => { try { return DB.synList(cur.map((c) => ({ name: c.name, type: c.type, secondaryType: c.secondaryType })), game).map((x) => x.id); } catch (e) { return null; } })() : null,
            multiplicateurs: syn };
          // On ne bouscule l'équipe que pour un vrai gain (+3 %), pour éviter les va-et-vient.
          if (score > start * (hard || tough ? 1.15 : 1.03) || ((hard || tough) && team.filter(Boolean).length === size)) { if ((hard || tough) && score <= start * 1.15) cur = team.slice(0, size); want.splice(0, want.length, ...cur); optApplied = true; }
        } catch (e) {
          // Optimiseur en échec : on garde le choix classique (étapes 1-3) plutôt que de bloquer la tâche Équipe.
          plan.optimiseur = { erreur: String(e && e.message) };
          errLog.unshift({ t: new Date().toISOString(), tache: 'team/optimiseur', msg: String(e && e.message), stack: String(e && e.stack).slice(0, 600) });
        }
        try {
          if (!(badge && badge.ready) && !rival && typeof this.teamScore === 'function') {
            const curTeam = team.filter(Boolean);
            const forced = [...questPick, ...objSet, ...(xmasPick ? [xmasPick] : []), ...want.filter((c) => c.isFavorite)];
            const sNow = this.teamScore(curTeam), sNew = this.teamScore(want.slice(0, size).filter(Boolean));
            plan.stabilite = { noteActuelle: +sNow.toPrecision(4), notePlan: +sNew.toPrecision(4) };
            if (curTeam.length === size && !forced.some((c) => !curTeam.includes(c)) && sNew <= sNow * (hard || tough ? 1.15 : 1.03)) {
              want.splice(0, want.length, ...curTeam);
              plan.stabilite.decision = 'équipe actuelle conservée (le plan ne la bat pas de 3 %)';
            }
          }
        } catch (e) {}
        const planned = new Set(want.slice(0, size));
        // 4) Échanges équipe ↔ stockage (gain de potentiel > 5 % pour éviter les va-et-vient).
        for (let ti = 0; ti < team.length; ti++) {
          const cur = team[ti];
          if (!cur || want.includes(cur) || cur.isFavorite) continue;
          const cand = [...(game.storage || []).map((c, i) => [c, i, 'storage']), ...(game.pension || []).map((c, i) => [c, i, 'pension'])]
            .filter(([c]) => c && want.includes(c) && !team.includes(c))
            .sort((x, y) => (planned.has(y[0]) - planned.has(x[0])) || pot(y[0]) - pot(x[0]))[0];
          if (!cand) continue;
          const [inc, si, zone] = cand;
          // Échange défait aussitôt (par le jeu ou autre chose) : on ne le répète pas en boucle.
          const sk = 'sw:' + inc.uid + '>' + cur.uid, swaps = this.st.swaps || (this.st.swaps = {});
          if (blocked(sk)) continue;
          if (swaps[sk] && Date.now() - swaps[sk] < 10 * MIN) {
            block(sk, 30, 240); delete swaps[sk];
            this.st.undone = [new Date().toLocaleTimeString().slice(0, 5) + ' ' + inc.name + ' ⇄ ' + cur.name, ...(this.st.undone || [])].slice(0, 8);
            continue;
          }
          if (!(questPick.has(inc) || objSet.has(inc) || optApplied && planned.has(inc) || planned.has(inc) && (g2(inc) > g2(cur) * 1.05 || want.indexOf(inc) < fight) || pot(inc) > pot(cur) * 1.05 && g2(inc) >= g2(cur))) continue;
          if (call('swapCreatures', { src: 'team', i: ti }, { zone, i: si })) { swaps[sk] = Date.now(); out.push(inc.name + ' ⇄ ' + cur.name + (zone === 'pension' ? ' (depuis la pension)' : '')); }
        }
        // 5) Tête d'équipe pour le farm : le plus fort qui peut encore gagner de l'XP (voir farmLeadIndex).
        const t2 = game.playerTeam || [];
        let lead = farmLeadIndex(t2);
        // Farm : le combattant le plus efficace dans l'absolu (temps moyen par sauvage avec ses stats actuelles), qu'il soit
        // haut niveau ou bas niveau super efficace. À efficacité quasi égale (≤ 5 %), celui qui peut encore gagner de l'XP.
        if (!(badge && badge.ready) && !rival) {
          const costs = t2.map((c) => (c ? farmCost(c, zone) : Infinity));
          const bestC = Math.min(...costs);
          if (Number.isFinite(bestC)) {
            const near = t2.map((c, i) => [c, i]).filter(([c, i]) => c && costs[i] <= bestC * 1.05);
            const pick = near.find(([c]) => !atMaxLevel(c)) || near.sort((a, b) => costs[a[1]] - costs[b[1]])[0];
            if (pick) lead = pick[1];
            plan.tete = t2[lead] && { nom: t2[lead].name, niv: t2[lead].level, tempsMoyenRelatif: +(costs[lead] / bestC).toFixed(2), comparaison: t2.map((c, i) => c && c.name + ' ×' + (costs[i] / bestC).toFixed(2)).filter(Boolean) };
          }
        } else lead = t2.reduce((bi, c, i) => (c && (bi < 0 || matchScore(c) > matchScore(t2[bi])) ? i : bi), -1);
        // Une quête de type en cours : son Pokémon mène (c'est le combattant actif qui inflige les dégâts), s'il tient la route.
        const qp = t2.map((c, i) => [c, i]).filter(([c]) => c && questPick.has(c)).sort((a, b) => power(b[0]) - power(a[0]))[0];
        if (qp && power(qp[0]) >= 0.5 * Math.max(1, ...t2.filter(Boolean).map(power))) lead = qp[1];
        // Pokémon de Noël en tête pendant le farm de zone (pas pour une arène ou un rival : là, le meilleur match-up mène).
        // Les stats de combat sont celles du compte : il gagne les combats d'une zone maîtrisée aussi bien qu'un autre.
        // Priorité aux quêtes d'événement : il mène pendant tout le farm (les stats de combat sont celles du compte).
        if (xmasPick && t2.includes(xmasPick) && !(badge && badge.ready) && !rival) {
          lead = t2.indexOf(xmasPick);
          plan.noel = { tete: xmasPick.name, victoires: num(game.christmasQuestState?.progress?.xmas_active_wins) + '/2500' };
        }
        // Méga-évolution : le Pokémon à gemme débloquée mène (jauge +1 par tour passé sur le terrain).
        const mm = missionPlan().mega;
        if (mm && mm.phase === 'combat' && t2.includes(mm.c) && !(badge && badge.ready) && !rival) { lead = t2.indexOf(mm.c); plan.mega = mm.note; }
        const leadC = t2[lead];
        if (lead > 0 && !activeQuests().some((q) => q.trackingKey === 'active_pokemon_drag')) {
          call('reorderTeam', lead, 0);
        }
        autoSwitchHold(!!((xmasPick && leadC === xmasPick) || missionHold()) && !(badge && badge.ready) && !rival);
        this.st.roles = { t: Date.now(), train: new Set(t2.filter((c) => c && train.has(c))) };
        this.st.plan = plan;
        this.st.why = t2.map((c) => c && c.name + ' (pot. ' + Math.round(pot(c)) + ', actuel ' + Math.round(power(c)) + ')').join(', ');
        this.st.cands = pool.slice().sort((a, b) => pot(b) - pot(a)).slice(0, 20)
          .map((c) => ({ nom: c.name, niv: c.level, rarete: c.rarity, prestige: c.prestige, potentiel: Math.round(pot(c)), actuel: Math.round(power(c)), equipe: t2.includes(c), favori: !!c.isFavorite }));
        return out.length ? 'Équipe : ' + out.join(', ') : '';
      },
    },
    xmasField: {
      label: 'Noël : remettre le Pokémon de Noël SUR LE TERRAIN (« Esprit Combattif » ne compte que le Pokémon qui combat au moment de la victoire)', every: 5000,
      st: { retours: 0, dernier: '' },
      run() {
        // Actif seulement quand la tâche Équipe l'a mis en tête pour l'événement (changements de type coupés).
        if (!S.autoSwitchSaved || busy() || game.combatState === 'capture') return;
        const xs = game.christmasQuestState;
        if (!xs || xs.claimed?.xmas_active_wins || num(xs.progress?.xmas_active_wins) >= 2500) return;
        const team = game.playerTeam || [];
        const i = team.findIndex((c) => c && c.eventForm === 'christmas');
        if (i < 0 || game.activeCreatureIndex === i) return;
        const c = team[i];
        // Le jeu le sort quand il n'a plus de PP (changement « endurance », laissé actif : sans PP il ne ferait plus de dégâts).
        // Dès qu'il en a de nouveau, on le remet en jeu.
        if (fn('creatureHasUsableMoves') && !game.creatureHasUsableMoves(c, 3)) return;
        try { if (typeof c.isAlive === 'function' && !c.isAlive()) return; } catch (e) {}
        try { game.setActiveCreature(i); } catch (e) { return; }
        if (game.activeCreatureIndex === i) {
          this.st.retours++;
          this.st.dernier = new Date().toLocaleTimeString().slice(0, 5);
          return S.verbose ? 'Noël : ' + c.name + ' revient sur le terrain' : '';
        }
      },
    },
    megaField: {
      label: 'Méga-évolution : le Pokémon dont la gemme est débloquée reste sur le terrain (jauge +1 par tour), méga-évolution dès la jauge pleine', every: 3000,
      run() {
        const m = missionPlan().mega;
        if (!m || m.phase !== 'combat' || busy() || game.combatState === 'capture') return;
        const team = game.playerTeam || [], i = team.indexOf(m.c), c = m.c;
        if (i < 0 || c._megaStatsSourceName) return;
        if (game.autoMega === false) game.autoMega = true;
        if (num(game.activeCreatureIndex) === i) {
          if (num(c.megaGauge) >= gaugeReq() && game.combatState === 'fighting' && fn('activateMegaEvolution')) {
            try { game.activateMegaEvolution(); } catch (e) {}
            if (c._megaStatsSourceName || num(game.stats?.megaEvolutionsUsed) >= 1) { missionRefresh(); return 'Méga-évolution : ' + c.name + ' !'; }
          }
          return;
        }
        if (fn('creatureHasUsableMoves') && !game.creatureHasUsableMoves(c, 3)) return;
        try { if (typeof c.isAlive === 'function' && !c.isAlive()) return; } catch (e) {}
        try { game.setActiveCreature(i); } catch (e) {}
      },
    },
    typedField: {
      label: 'Quête « Spécialiste {type} » : le Pokémon qui a une attaque équipée de ce type passe sur le terrain quand elle touche l\'ennemi (seul le combattant actif compte)', every: 3000,
      st: { n: 0 },
      run() {
        const p = missionPlan().typed;
        if (!p || !p.users.length || busy() || game.combatState === 'capture') return;
        const e = game.currentEnemy;
        if (!e || !e.type) return;
        const et = [e.type, e.secondaryType].filter(Boolean).map((x) => String(x).toLowerCase());
        if (effMult(p.t, et) <= 0) return; // ennemi immunisé à ce type : inutile de changer
        const team = game.playerTeam || [];
        if (p.users.includes(team[num(game.activeCreatureIndex)])) return;
        const alive = (c) => { try { return typeof c.isAlive !== 'function' || c.isAlive(); } catch (er) { return false; } };
        const cand = p.users.map((c) => [c, team.indexOf(c)]).find(([c, i]) => i >= 0 && alive(c) && (!fn('creatureHasUsableMoves') || game.creatureHasUsableMoves(c, 3)));
        if (!cand) return;
        try { game.setActiveCreature(cand[1]); } catch (er) { return; }
        if (num(game.activeCreatureIndex) === cand[1]) { this.st.n++; return S.verbose ? 'Spécialiste ' + p.t + ' : ' + cand[0].name + ' sur le terrain' : ''; }
      },
    },
    pensionOpt: {
      label: 'Pension : pensionnaires choisis sur leur apport réel au compte (stats rapportées à celles du compte, comme pour l\'équipe), places libres remplies', every: 5 * MIN,
      st: { log: [], top: new Set(), report: null },
      run() {
        if (busy() || call('isTeamRosterEditLocked') || Date.now() - lastUserInput < 60000) { last.pensionOpt = Date.now() - this.every + 30000; return; }
        const slots = num(call('getPensionSlots'));
        if (slots <= 0) return;
        // L'optimiseur du jeu additionne les stats brutes (les PV écrasent tout). Ici : chaque stat compte pour ce qu'elle
        // fait grandir le compte (stat ÷ stat du compte), + 15 % de la marge de progression (la pension reçoit 5 % de l'XP).
        const val = (c) => growthVal(c, 0.15);
        const ob = objectives();
        const forTeam = new Set([ob.dex?.c, ...(ob.collection?.todo || []).map((t) => t.c)].filter(Boolean));
        const free = () => (game.storage || []).map((c, i) => [c, i]).filter(([c]) => c && !rocketOrExp(c) && !forTeam.has(c)).sort((a, b) => val(b[0]) - val(a[0]));
        const out = [];
        // 1) places libres
        for (let k = 0; k < 10 && (game.pension || []).length < slots; k++) {
          const best = free()[0];
          if (!best || call('canMoveToPension', false, best[1]) === false) break;
          const n0 = (game.pension || []).length;
          call('moveToPension', best[1]);
          if ((game.pension || []).length === n0) break;
          out.push('+ ' + best[0].name);
        }
        // 2) le meilleur du stockage remplace le plus faible pensionnaire (gain ≥ 5 %, favoris jamais sortis)
        for (let k = 0; k < 10; k++) {
          const pen = (game.pension || []).map((c, i) => [c, i]).filter(([c]) => c && !c.isFavorite && !rocketOrExp(c));
          const worst = pen.sort((a, b) => val(a[0]) - val(b[0]))[0], best = free()[0];
          if (!worst || !best || val(best[0]) <= val(worst[0]) * 1.05) break;
          const sk = 'pen:' + best[0].uid + '>' + worst[0].uid;
          if (blocked(sk)) break;
          if (!call('swapCreatures', { src: 'pension', i: worst[1] }, { zone: 'storage', i: best[1] })) { block(sk, 30, 240); break; }
          out.push(best[0].name + ' ⇄ ' + worst[0].name);
        }
        const all = allMine().filter((c) => !(game.playerTeam || []).includes(c)).sort((a, b) => val(b) - val(a));
        this.st.top = new Set(all.slice(0, slots + 3).map((c) => c.uid));
        const rate = fl(call('getPensionTransferRate')), tc = 0.1 + fl(game.permanentBoosts?.team_contribution);
        const pen = (game.pension || []).filter(Boolean);
        const P = pen.reduce((a, c) => a + val(c), 0), T = (game.playerTeam || []).filter(Boolean).reduce((a, c) => a + val(c), 0);
        const sortedPen = pen.slice().sort((a, b) => val(a) - val(b));
        this.st.report = {
          places: pen.length + '/' + slots, transfertPension: Math.round(rate * 100) + ' %', transfertEquipe: Math.round(tc * 100) + ' %',
          partDesGainsPassifs: Math.round(rate * P / Math.max(1e-12, rate * P + tc * T) * 100) + ' %',
          plusFaible: sortedPen[0] && sortedPen[0].name + ' niv. ' + sortedPen[0].level,
          meilleurDuStockage: (free()[0] || [])[0]?.name || null,
          valeurAmeliorationPension: '+' + (pensionUpgradeValue(num(game.upgrades?.pension?.level)) * 100).toFixed(1) + ' % de gains passifs',
        };
        if (out.length) this.st.log = [new Date().toLocaleTimeString().slice(0, 5) + ' ' + out.join(', '), ...this.st.log].slice(0, 10);
        return out.length ? 'Pension : ' + out.join(', ') : '';
      },
    },
    natures: {
      label: 'Stratégie : nature optimale (+ attaque utilisée, − attaque inutile) pour l\'équipe', every: 2 * MIN,
      run() {
        if (busy() || Date.now() - lastUserInput < 60000 || !fn('getUnlockedNaturesForCreature') || !fn('equipNatureForCreature')) return;
        const out = [];
        const team = game.playerTeam || [];
        for (let i = 0; i < team.length; i++) {
          const c = team[i];
          if (!c || blocked('nat:' + c.uid)) continue;
          let list = [];
          try { list = game.getUnlockedNaturesForCreature(c.name) || []; } catch (e) {}
          if (list.length < 2) continue;
          const cat = mainCategory(c), cur = c.nature || 'Hardi';
          const best = list.filter((n) => NATURES[n]).sort((a, b) => natureScore(b, cat) - natureScore(a, cat))[0];
          if (!best || best === cur || natureScore(best, cat) < natureScore(cur, cat) + 0.1) continue;
          try { game.equipNatureForCreature(i, 'team', best); } catch (e) {}
          closeCreatureModal();
          if (c.nature === best) out.push(c.name + ' : ' + cur + ' → ' + best);
          else block('nat:' + c.uid, 60, 480);
        }
        return out.length ? 'Nature : ' + out.join(', ') : '';
      },
    },
    movesets: {
      label: 'Stratégie : 4 meilleures attaques contre les Pokémon de la zone (types, STAB, catégorie, PP)', every: 2 * MIN,
      st: { plan: [] },
      run() {
        if (!DB.moves) { loadTables(); return; }
        if (busy() || Date.now() - lastUserInput < 60000 || !fn('getUnlockedMovesForCreature') || !fn('equipMoveForCreature') || !fn('forgetEquippedMove')) return;
        QT_SET = new Set(questTypes());
        const E = enemiesHere();
        if (!E.length) return;
        const sc = enemyScale();
        const out = [], plan = [];
        const team = game.playerTeam || [];
        const tp = missionPlan().typed;
        for (let i = 0; i < team.length; i++) {
          const c = team[i];
          if (!c) continue;
          const cur = equipped(c);
          let unl = [];
          try { unl = (game.getUnlockedMovesForCreature(c.name) || []).map(mvName).filter(Boolean); } catch (e) {}
          // « Charge » ne s'équipe pas ; on la garde seulement si elle est déjà équipée.
          const cands = [...new Set([...unl, ...cur])].filter((n) => usableMove(moveDef(n)) && (n !== 'Charge' || cur.includes(n)));
          if (!cands.length) continue;
          let best = bestMoveset(c, cands, E, sc);
          // Quête « Spécialiste {type} » : le membre désigné garde une attaque de ce type même si l'adversaire du moment y est immunisé.
          const forceT = tp && tp.lead === c ? cands.filter((n) => String(moveDef(n)?.type).toLowerCase() === tp.t).sort((a, b) => Number(moveDef(b).power) - Number(moveDef(a).power))[0] : null;
          const needT = !!forceT && !cur.includes(forceT);
          if (forceT && !best.includes(forceT)) best = [...best.slice(0, 3), forceT];
          const vCur = setValue(c, cur, E, sc), vBest = setValue(c, best, E, sc);
          plan.push({ nom: c.name, actuel: cur, conseille: best, gain: vCur > 0 ? Math.round((vBest / vCur - 1) * 100) + ' %' : 'n/a' });
          // On ne touche pas : Pokémon en plein combat, bloqué par un objet Choix, en pause, ou gain < 8 %.
          if (c.heldItem === 'choice_band' || c.heldItem === 'choice_specs' || (blocked('mv:' + c.uid) && !needT)) continue;
          if (c === game.currentPlayerCreature && game.combatState === 'fighting') continue;
          if (!(vBest > vCur * 1.08) && !needT) continue;
          const add = best.filter((n) => !cur.includes(n));
          const rem = cur.filter((n) => !best.includes(n)).sort((a, b) => setValue(c, [a], E, sc) - setValue(c, [b], E, sc));
          let ok = true;
          for (const n of add) {
            if (equipped(c).length >= 4) {
              const r = rem.shift();
              if (!r) { ok = false; break; }
              try { game.forgetEquippedMove(i, 'team', r); } catch (e) {}
              if (equipped(c).includes(r)) { ok = false; break; }
            }
            try { game.equipMoveForCreature(i, 'team', n); } catch (e) {}
            if (!equipped(c).includes(n)) { ok = false; break; }
          }
          closeCreatureModal();
          block('mv:' + c.uid, 30, 30); // pas plus d'un changement toutes les 30 min par Pokémon
          if (ok) out.push(c.name + ' : ' + best.join(', ') + ' (+' + Math.round((vBest / Math.max(vCur, 1e-9) - 1) * 100) + ' %)');
          else { block('mv:' + c.uid, 120, 480); out.push(c.name + ' : changement d\'attaques refusé par le jeu, pause 2 h'); }
        }
        this.st.plan = plan;
        return out.length ? 'Attaques : ' + out.join(' ; ') : '';
      },
    },
    heldItems: {
      label: 'Stratégie : objets tenus selon le rôle (combat : dégâts ; entraînement : Œuf Chance)', every: 3 * MIN,
      st: { plan: [] },
      run() {
        if (busy() || Date.now() - lastUserInput < 60000 || !fn('equipItem')) return;
        if (!DB.held && DB.state === 'à charger') loadTables();
        const team = (game.playerTeam || []).filter(Boolean);
        if (!team.length) return;
        const E = enemiesHere(), sc = enemyScale(), role = teamRoles();
        const locked = (k) => fn('isRocketStakingItemLocked') && game.isRocketStakingItemLocked(k);
        // Stock disponible = sac + objets déjà tenus par l'équipe.
        const pool = {};
        for (const [k, n] of Object.entries(game.items || {})) if (num(n) > 0 && isHeldKey(k) && !locked(k)) pool[k] = num(n);
        for (const c of team) if (c.heldItem && !locked(c.heldItem)) pool[c.heldItem] = (pool[c.heldItem] || 0) + 1;
        const pairs = [];
        for (const c of team) for (const k of Object.keys(pool)) { const s = heldScore(k, c, role(c), E, sc); if (s > 0) pairs.push({ c, k, s }); }
        pairs.sort((a, b) => b.s - a.s);
        const target = new Map(), left = { ...pool };
        for (const p of pairs) if (!target.has(p.c) && left[p.k] > 0) { target.set(p.c, p.k); left[p.k]--; }
        this.st.plan = team.map((c) => ({ nom: c.name, role: role(c), tenu: c.heldItem || null, conseille: target.get(c) || null }));
        // Changements utiles seulement (écart de score > 0,04), objet actuel verrouillé = on n'y touche pas.
        const pending = team.filter((c) => {
          const t = target.get(c);
          if (!t || t === c.heldItem || (c.heldItem && locked(c.heldItem)) || blocked('held:' + c.uid)) return false;
          const curS = c.heldItem ? heldScore(c.heldItem, c, role(c), E, sc) : 0;
          return heldScore(t, c, role(c), E, sc) > curS + 0.04;
        });
        const out = [];
        for (let pass = 0; pass < 3 && pending.length; pass++) {
          for (let j = pending.length - 1; j >= 0; j--) {
            const c = pending[j], t = target.get(c), idx = (game.playerTeam || []).indexOf(c);
            if (idx < 0) { pending.splice(j, 1); continue; }
            if (num(game.items?.[t]) <= 0) continue; // encore tenu par un autre membre : prochain passage
            const before = c.heldItem;
            try { game.equipItem(t, idx, 'team'); } catch (e) {}
            closeCreatureModal();
            if (c.heldItem === t) out.push(c.name + ' : ' + (before || 'rien') + ' → ' + t);
            else block('held:' + c.uid, 60, 480);
            pending.splice(j, 1);
          }
          // Échange croisé (A veut l'objet de B et inversement) : on libère un objet pour débloquer.
          if (pending.length && pass < 2) {
            const c = pending[0], holder = pending.find((x) => x !== c && x.heldItem === target.get(c));
            const hi = (game.playerTeam || []).indexOf(holder);
            if (holder && hi >= 0 && fn('unequipItem')) { try { game.unequipItem(hi, 'team'); } catch (e) {} closeCreatureModal(); }
          }
        }
        return out.length ? 'Objets tenus : ' + out.join(', ') : '';
      },
    },
    ctLearning: {
      label: 'Stratégie : apprendre les attaques utiles (CT achetées en jetons ou déjà dans le sac, attaques naturelles via captures)', every: 5 * MIN,
      st: { plan: [], naturalWant: new Set(), reserve: 0 },
      run() {
        if (!DB.moves) { loadTables(); return; }
        if (busy() || Date.now() - lastUserInput < 60000 || !fn('teachCTToCreature') || !fn('getUnlockedMovesForCreature') || typeof W.canLearnCT !== 'function') return;
        const team = (game.playerTeam || []).filter(Boolean);
        if (!team.length) return;
        const rfE = renfort();
        const E = rfE ? rfE.opp.list : enemiesHere(), sc = enemyScale();
        const ctCost = {}; // la boutique à jetons ne vend pas de CT (filtre du jeu) : CT du sac seulement
        QT_SET = new Set(questTypes());
        const minG = activeQuests().some((q) => q.trackingKey === 'use_tm') ? -0.05 : (Number(S.ctMinGain) || 10) / 100;
        const tokens = () => Number(game.questTokens) || 0;
        // CT connues : boutique à jetons + celles déjà dans le sac.
        const cts = new Set(Object.keys(game.items || {}).filter((k) => k.startsWith('ct_') && num(game.items[k]) > 0));
        const role = teamRoles();
        const cands = [], natural = new Set(), plan = [];
        for (const c of team) {
          let unl = [];
          try { unl = (game.getUnlockedMovesForCreature(c.name) || []).map(mvName); } catch (e) {}
          const known = new Set([...unl, ...equipped(c)]);
          const pool = [...known].filter((n) => usableMove(moveDef(n)) && (n !== 'Charge' || equipped(c).includes(n)));
          const base = bestMoveset(c, pool, E.length ? E : GENERIC_E, E.length ? sc : null);
          const w = role(c) === 'fight' ? 1 : 0.6; // les combattants d'abord
          // CT compatibles avec la famille et pas encore connues
          for (const ct of cts) {
            if (blocked('ct:' + c.uid + ':' + ct)) continue;
            let mv = '';
            try { mv = fn('resolveMoveNameFromCtItemKey') ? game.resolveMoveNameFromCtItemKey(ct) : ''; } catch (e) {}
            if (!mv || known.has(mv) || !usableMove(moveDef(mv))) continue;
            let ok = false;
            try { ok = !!W.canLearnCT(c.name, mv); } catch (e) {}
            if (!ok) continue;
            const g = moveGain(c, base, mv, E, sc);
            if (g < minG) continue;
            const owned = num(game.items?.[ct]) > 0;
            const cost = owned ? 0 : num(ctCost[ct]);
            if (!owned && !cost) continue;
            cands.push({ c, ct, mv, g, cost, score: (g * w) / Math.max(1, cost) + (owned ? 1 : 0) });
          }
          // Attaques naturelles de l'espèce, débloquées à 10 % par capture d'un membre de la famille
          let nat = [];
          try { nat = typeof W.getDefaultMovesPool === 'function' ? W.getDefaultMovesPool(c.name) || [] : []; } catch (e) {}
          const best = nat.map(mvName).filter((n) => n && !known.has(n) && usableMove(moveDef(n)))
            .map((n) => ({ n, g: moveGain(c, base, n, E, sc) })).sort((a, b) => b.g - a.g)[0];
          if (best && best.g >= (Number(S.ctMinGain) || 10) / 100) for (const s of familyOf(c.name)) natural.add(s);
          plan.push({ nom: c.name, naturelle: best ? best.n + ' (+' + Math.round(best.g * 100) + ' %)' : null });
        }
        this.st.naturalWant = natural;
        cands.sort((a, b) => b.score - a.score);
        this.st.plan = plan.map((p) => ({ ...p, ct: cands.filter((x) => x.c.name === p.nom).slice(0, 3).map((x) => x.mv + ' (+' + Math.round(x.g * 100) + ' %, ' + (x.cost ? x.cost + ' jetons' : 'dans le sac') + ')') }));
        const pick = cands[0];
        this.st.reserve = 0;
        if (!pick) return;
        const budget = tokens() - num(S.tokenReserve) - ballTokenNeed();
        if (pick.cost > budget) { this.st.reserve = pick.cost; return; } // les jetons sont gardés pour cette CT
        const { c, ct, mv } = pick;
        if (pick.cost) {
          if (fn('isTokenShopItemAllowed') && !game.isTokenShopItemAllowed(ct)) { block('ct:' + c.uid + ':' + ct, 360, 360); return; }
          if (!buyChecked({ key: ct, lvl: 0 }, tokens, (k) => game.buyShopItem(k))) { block('ct:' + c.uid + ':' + ct, 360, 360); return; }
        }
        const i = (game.playerTeam || []).indexOf(c);
        if (i < 0) return;
        // Place libre : on retire d'abord l'attaque la moins utile (gratuit) pour éviter la Gomme CT du remplacement.
        if (equipped(c).length >= 4 && fn('forgetEquippedMove')) {
          const cur = equipped(c);
          const EE = E.length ? E : GENERIC_E;
          const worst = cur.map((a) => ({ a, v: setValue(c, cur.filter((x) => x !== a), EE, E.length ? sc : null) })).sort((x, y) => y.v - x.v)[0].a;
          try { game.forgetEquippedMove(i, 'team', worst); } catch (e) {}
          closeCreatureModal();
        }
        try { game.teachCTToCreature(i, 'team', ct, null); } catch (e) {}
        for (const id of ['teachCTModal', 'pickCreatureForCTModal']) document.getElementById(id)?.remove();
        closeCreatureModal();
        let unl = [];
        try { unl = (game.getUnlockedMovesForCreature(c.name) || []).map(mvName); } catch (e) {}
        if (unl.includes(mv) || equipped(c).includes(mv)) {
          delete blocks['mv:' + c.uid]; // le module Attaques peut réorganiser tout de suite
          return 'CT : ' + c.name + ' apprend ' + mv + ' (+' + Math.round(pick.g * 100) + ' %' + (pick.cost ? ', ' + pick.cost + ' jetons' : '') + ')';
        }
        block('ct:' + c.uid + ':' + ct, 360, 360);
        return 'CT : ' + mv + ' refusée par le jeu pour ' + c.name + ', pause 6 h';
      },
    },
    radar: {
      label: 'Radar Pokédex : cibler les espèces utiles (quêtes, attaques naturelles, nouvelles espèces, doublons d\'équipe), zone et œufs', every: 20000,
      st: { zone: [], eggs: [] },
      run() {
        if (!fn('getPokedexRadarConfig') || !fn('toggleZoneRadarTarget')) return;
        let cfg = null;
        try { cfg = game.getPokedexRadarConfig(); } catch (e) {}
        if (!cfg || !cfg.hasRadar || !(cfg.maxSelect > 0)) return;
        if (Date.now() - lastUserInput < S.userIdleMs) return;
        const nm = (x) => (typeof x === 'string' ? x : x && (x.name || x.species || x.id));
        const out = [];
        // Radar de zone : mêmes priorités que les cibles de capture (la sélection du jeu repart à zéro à chaque changement de zone).
        const zc = (game.pokedexRadarState?.candidates || []).map(nm).filter(Boolean);
        if (zc.length) {
          // 1) besoins de quête ; 2) maîtrise de zone (espèces pas encore T10, les plus longues à finir d'abord) ; 3) le reste.
          const wh = wantedHere().filter((w) => zc.includes(w.s));
          const mt = masteryTargets().filter((m) => zc.includes(m.s));
          this.st.mastery = mt.slice(0, 8).map((m) => m.s + ' T' + m.t + ' (' + Math.round(m.part * 100) + ' % des rencontres)');
          const want = [];
          const push = (s, why) => { if (want.length < cfg.maxSelect && !want.some((x) => x.s === s)) want.push({ s, why }); };
          const xo = objectives().xmas;
          if (xo?.ice && xo.zone && xo.zone.z === curZone()) (xo.zone.cibles || []).filter((s) => zc.includes(s)).forEach((s) => push(s, 'Noël : type Glace'));
          // Zone frontière (sa maîtrise ouvre la suite) : les espèces qui ralentissent le plus la maîtrise passent avant les quêtes.
          const gateHere = num(BRAIN.gate) === curZone();
          if (!gateHere) wh.filter((w) => String(w.why).startsWith('quête')).forEach((w) => push(w.s, w.why));
          mt.forEach((m) => push(m.s, 'maîtrise T' + m.t + '→T' + (m.t + m.left)));
          // Zone frontière pas encore maîtrisée : chaque espèce ajoutée au radar dilue celles qui manquent. On ne garde que les
          // quêtes qui demandent une espèce précise (pas « n'importe quelle capture », ni un type, ni une fusion).
          const gateFocus = gateHere && mt.length > 0;
          if (gateHere) wh.filter((w) => (gateFocus ? w.why === 'quête' : String(w.why).startsWith('quête'))).forEach((w) => push(w.s, w.why));
          // Estimation du nombre de victoires avant maîtrise, radar compris (simulation, toutes les 5 min).
          if (mt.length && Date.now() - num(this.st.etaAt) > 5 * MIN) {
            this.st.etaAt = Date.now();
            const mult = Number(cfg.weightMult) || 3, slots = cfg.maxSelect, z = curZone();
            const wAll = {}; for (const e of (DB.pools?.[z] || DB.pools?.[String(z)] || [])) if (e && e.name) wAll[e.name] = (wAll[e.name] || 0) + (Number(e.weight) || 1);
            const tot = Object.values(wAll).reduce((a, b) => a + b, 0) || 1;
            let sum = 0; const N = 60;
            for (let t = 0; t < N; t++) {
              const left = Object.fromEntries(mt.map((m) => [m.s, m.left])); let n = 0;
              while (n < 20000 && Object.values(left).some((x) => x > 0)) {
                n++;
                const sel = Object.keys(left).filter((k) => left[k] > 0).sort((a, b) => left[b] / (wAll[b] || 1) - left[a] / (wAll[a] || 1)).slice(0, slots);
                let r = Math.random() * (tot + sel.reduce((a, k) => a + (wAll[k] || 1) * (mult - 1), 0));
                for (const [k, w0] of Object.entries(wAll)) { const ww = w0 * (sel.includes(k) ? mult : 1); if (r < ww) { if (left[k] > 0) left[k]--; break; } r -= ww; }
              }
              sum += n;
            }
            const wins = Math.round(sum / N), perH = ECO.combatsH || 400;
            this.st.eta = { zone: z, victoiresRestantes: wins, duree: (wins / perH).toFixed(1) + ' h au rythme de ' + Math.round(perH) + ' victoires/h' };
          }
          if (!gateFocus) wh.forEach((w) => push(w.s, w.why));
          this.st.zone = want.map((w) => w.s + ' (' + w.why + ')');
          if (applyRadar(want.map((w) => w.s), () => game.getZoneRadarTargets?.() || [], (x) => game.toggleZoneRadarTarget(x), nm)) out.push('zone : ' + (this.st.zone.join(', ') || 'aucune cible'));
        }
        // Radar d'œufs : nouvelles espèces d'abord, puis doublons de l'équipe (fusion = meilleurs IV), puis familles à attaque naturelle.
        // Espèces du Pokédex qui ne sortent que des œufs : si le radar d'œufs ne les propose pas, nouveau tirage (gratuit, 3/jour).
        {
          const need = eggNeeds(), est = game.pokedexEggRadarState || {};
          const cand = (est.candidates || []).map(nm);
          const d = new Date(), today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
          const used = est.refreshDayKey === today ? num(est.refreshCountToday) : 0;
          if (need.length && !need.some((s) => cand.includes(s)) && used < 3 && fn('refreshEggRadarManually') && Date.now() - (this.st.eggRefAt || 0) > 10 * MIN) {
            this.st.eggRefAt = Date.now();
            const before = JSON.stringify(est.candidates || []);
            try { game.refreshEggRadarManually(); } catch (e) {}
            if (JSON.stringify(game.pokedexEggRadarState?.candidates || []) !== before) out.push('radar d\'œufs retiré (gratuit ' + (used + 1) + '/3) pour chercher ' + need.join(', '));
          }
        }
        const ec = (game.pokedexEggRadarState?.candidates || []).map(nm).filter(Boolean);
        if (ec.length && fn('toggleEggRadarTarget')) {
          const own = caughtNames(), have = ownedAll(), team = new Set((game.playerTeam || []).filter(Boolean).map((c) => c.name));
          const dm = new Set(dexOwnedMissing().missing);
          const nat = TASKS.ctLearning?.st?.naturalWant || new Set();
          const rank = (x) => (!own.has(x) ? 0 : dm.has(x) ? 1 : !have.has(x) && !recapturable(x) ? 2 : team.has(x) ? 3 : nat.has(x) ? 4 : 9);
          const why = ['nouvelle espèce', 'espèce à reposséder (quête Pokédex)', 'espèce perdue, introuvable à l\'état sauvage', 'doublon d\'équipe (IV)', 'attaque naturelle'];
          const want = ec.filter((x) => rank(x) < 9).sort((a, b) => rank(a) - rank(b)).slice(0, cfg.maxSelect);
          this.st.eggs = want.map((x) => x + ' (' + why[rank(x)] + ')');
          if (applyRadar(want, () => game.getEggRadarTargets?.() || [], (x) => game.toggleEggRadarTarget(x), nm)) out.push('œufs : ' + (this.st.eggs.join(', ') || 'aucune cible'));
        }
        return out.length ? 'Radar ' + out.join(' ; ') : '';
      },
    },
    growth: {
      label: 'Croissance du compte : Poussières temporelles sous Ailes (gains ×2, vérifié en jeu), Prisme d\'optimisation, Pilule et Patch Talent choisis par l\'optimiseur d\'équipe', every: 30000,
      st: { log: [], want: {} },
      run() {
        if (Date.now() - lastUserInput < S.userIdleMs) return;
        const out = [];
        const want = this.st.want;
        delete want.prism;
        const it = (k) => num(game.items?.[k]);
        const use = (k) => { const n0 = it(k); try { game.useItem(k, 1); } catch (e) {} return it(k) < n0; };
        // 1) Poussière temporelle = 1 h/3 h/6 h de gains passifs AU RYTHME ACTUEL : chaque Aile active double sa stat.
        const DUST = ['time_dust_6h', 'time_dust_3h', 'time_dust_1h'];
        if (fn('useItem') && DUST.some((k) => it(k) > 0) && !blocked('dust')) {
          const STATS = ['attack', 'spattack', 'defense', 'spdefense', 'speed', 'hp'];
          for (const st of STATS) {
            let m = 1;
            try { m = Number(game.getPassiveGainSpeedMultiplier(st)) || 1; } catch (e) {}
            if (m <= 1 && it('turbo_passive_' + st) > 0 && use('turbo_passive_' + st)) out.push('Aile ' + st);
          }
          const before = { ...(game.playerMainStats || {}) };
          let used = 0;
          for (const k of DUST) for (let n = 0; n < 50 && it(k) > 0; n++) { if (!use(k)) { block('dust', 10, 60); break; } used++; }
          if (used) {
            const pct = Math.round(100 * (num(game.playerMainStats?.attack) - num(before.attack)) / Math.max(1, num(before.attack)));
            out.push(used + ' Poussière(s) temporelle(s) : +' + pct + ' % d\'Attaque du compte');
          }
        }
        // 2) Prisme d'optimisation : relance les IV en gardant les meilleurs → sur le membre durable (équipe ou pension)
        //    qui gagne le plus : grosses stats au niveau max × IV encore faibles.
        if (it('prism_iv') <= 0 && fn('showPrismIvConfirmModal')) {
          // Pas de Prisme en stock : on note s'il y aurait une cible rentable (achat à la Poussière, voir dustShop).
          const ivs = (c) => ['ivHP', 'ivAttack', 'ivSpAttack', 'ivDefense', 'ivSpDefense', 'ivSpeed'].reduce((a, k) => a + num(c[k]), 0);
          const c = [...(game.playerTeam || []), ...(game.pension || [])].filter((x) => x && ivs(x) < 150 && (x.rarity === 'legendary' || x.rarity === 'epic'))[0];
          if (c) want.prism = { name: c.name, iv: ivs(c) };
        }
        if (it('prism_iv') > 0 && fn('showPrismIvConfirmModal') && !blocked('prism') && !busy()) {
          const ivs = (c) => ['ivHP', 'ivAttack', 'ivSpAttack', 'ivDefense', 'ivSpDefense', 'ivSpeed'].reduce((a, k) => a + num(c[k]), 0);
          const KS = [['maxHp', 'hp'], ['attack', 'attack'], ['spattack', 'spattack'], ['defense', 'defense'], ['spdefense', 'spdefense'], ['speed', 'speed']];
          const val = (c) => { const p = atPotential(c); return KS.reduce((a, [ck, ak]) => a + fl(p[ck]) / AS(ak), 0) * (186 - ivs(c)) / 186; };
          const cands = [...(game.playerTeam || []).map((c, i) => [c, i, 'team']), ...(game.pension || []).map((c, i) => [c, i, 'pension'])]
            .filter(([c]) => c && ivs(c) < 170).sort((a, b) => val(b[0]) - val(a[0]));
          const pick = cands[0];
          if (pick) want.prism = { name: pick[0].name, iv: ivs(pick[0]) };
          if (pick) {
            const [c, i, loc] = pick, iv0 = ivs(c);
            try { game.showPrismIvConfirmModal(i, loc); } catch (e) {}
            const b = document.querySelector('#prismIvConfirmModal .prism-iv-confirm-submit');
            if (b) {
              b.click();
              setTimeout(() => { document.querySelector('#prismIvConfirmModal .prism-iv-confirm-cancel')?.click(); try { game.closePrismIvConfirmModal?.(); } catch (e) {} }, 400);
              out.push('Prisme sur ' + c.name + ' (IV ' + iv0 + ' → ' + ivs(c) + '/186)');
            } else block('prism', 30, 240);
            block('prism', 5, 5);
          }
        }
        // 3) Talents : chaque talent possible est noté par l'optimiseur d'équipe (talents d'équipe cumulés, talent de combat
        //    du meilleur combattant, croissance…). Pilule (tirage au hasard dans la liste de la rareté) : seulement si
        //    l'espérance du tirage dépasse le talent actuel de 3 %. Patch (choix) : le meilleur talent, s'il gagne 3 %.
        const ts = TASKS.team?.teamScore, team = (game.playerTeam || []).filter(Boolean);
        // Sans Pilule ni Patch en stock, l'évaluation (coûteuse) ne sert qu'à savoir s'il faut en acheter : toutes les 10 min.
        const haveT = num(game.talentRerolls) > 0 || num(game.talentChoices) > 0;
        if (ts && DB.talents && team.length && !busy() && (haveT || Date.now() - num(this.st.evalT) > 600000)) {
          this.st.evalT = Date.now();
          delete want.pill; delete want.patch;
          const pool = (r) => Object.keys(DB.talents).filter((k) => DB.talents[k]?.rarity === r);
          const base = ts(team);
          const evalM = (m, list) => list.map((t) => [t, ts(team, { c: m, t }) / Math.max(1e-12, base)]);
          if (fn('useTalentReroll') && !blocked('pill')) {
            let bestM = null, bestG = 1.03;
            for (const m of team) {
              if (!m.passiveTalent || (m.rarity !== 'epic' && m.rarity !== 'legendary')) continue;
              const vals = evalM(m, pool(m.rarity).filter((t) => t !== m.passiveTalent));
              const exp = vals.reduce((a, [, v]) => a + v, 0) / Math.max(1, vals.length);
              if (exp > bestG) { bestG = exp; bestM = m; }
            }
            if (bestM) want.pill = { name: bestM.name, gain: bestG };
            if (bestM && num(game.talentRerolls) > 0) {
              const old = bestM.passiveTalent, idx = game.playerTeam.indexOf(bestM);
              try { game.useTalentReroll(idx, 'team'); } catch (e) {}
              out.push('Pilule Talent sur ' + bestM.name + ' : ' + old + ' → ' + bestM.passiveTalent + ' (gain espéré +' + Math.round((bestG - 1) * 100) + ' %)');
              block('pill', 10, 10);
            }
          }
          if (fn('applyTalentChoice') && !blocked('patch')) {
            let best = null;
            for (const m of team) {
              if (!m.passiveTalent || (m.rarity !== 'epic' && m.rarity !== 'legendary')) continue;
              const list = m.rarity === 'legendary' ? Object.keys(DB.talents) : pool('epic');
              for (const [t, v] of evalM(m, list)) if (t !== m.passiveTalent && v > 1.03 && (!best || v > best.v)) best = { m, t, v };
            }
            if (best) want.patch = { name: best.m.name, talent: best.t, gain: best.v };
            if (best && num(game.talentChoices) > 0) {
              const old = best.m.passiveTalent;
              try { game.applyTalentChoice(best.t, game.playerTeam.indexOf(best.m), 'team'); } catch (e) {}
              out.push('Patch Talent sur ' + best.m.name + ' : ' + old + ' → ' + best.m.passiveTalent + ' (+' + Math.round((best.v - 1) * 100) + ' %)');
              block('patch', 10, 10);
            }
          }
        }
        if (out.length) { this.st.log = [new Date().toLocaleTimeString() + ' ' + out.join(', '), ...this.st.log].slice(0, 20); accMemo.t = 0; }
        return out.length ? 'Croissance : ' + out.join(', ') : '';
      },
    },
    rocketBank: {
      label: 'Team Rocket, banque : l\'argent qui attend un achat dort à la banque (intérêts = niveau de confiance %/h), intérêts réinvestis, moitié des gains de combat versée directement', every: 60000,
      run() {
        const tr = game.teamRocketState, bank = tr?.bank;
        if (!uf().teamRocketTab || !bank || !fn('rocketDeposit') || S.useRocketBank === false) return;
        const out = [];
        if (!bank.autoInjectInterests) { if (fn('setRocketBankAutoInjectInterests')) call('setRocketBankAutoInjectInterests', true); else bank.autoInjectInterests = true; out.push('intérêts réinvestis'); }
        if (!bank.autoInjectCombatHalf) { if (fn('setRocketBankAutoInjectCombatHalf')) call('setRocketBankAutoInjectCombatHalf', true); else bank.autoInjectCombatHalf = true; out.push('½ des gains de combat → banque'); }
        // Quête « Cycle requin » : seuls les remboursements prélevés sur les gains de combat comptent (50 % retenus, vérifié dans
        // le code). On emprunte juste ce qu'il reste à rembourser (taxe 5 % − 1 % par niveau de confiance) ; les combats remboursent.
        const loanQ = activeQuests().find((q) => q.trackingKey === 'rocket_loan_cycle');
        if (loanQ && !(tr.loan?.active && num(tr.loan.remainingDebt) > 0) && fn('takeRocketLoan') && fn('getRocketLoanCap')) {
          let tax = 0.05;
          try { tax = Number(game.getRocketLoanTaxRate(tr.trustLevel)) || 0.05; } catch (e) {}
          const amt = Math.floor(Math.min(num(call('getRocketLoanCap')), Math.max(0, num(loanQ.target) - num(loanQ.current)) / (1 + tax) + 1));
          if (amt >= 1000) { try { if (game.takeRocketLoan(amt)) out.push('prêt de ' + amt.toLocaleString() + ' ₽ pour « ' + (loanQ.title || 'Cycle requin') + ' » (taxe ' + Math.round(tax * 100) + ' %, remboursé par les combats)'); } catch (e) {} }
        }
        if (savingQuest() || (tr.loan?.active && num(tr.loan.remainingDebt) > 0)) return out.length ? 'Rocket banque : ' + out.join(', ') : '';
        // Garde au porte-monnaie ~10 min de revenus (Balls, petits achats) ; le reste va à la banque, jusqu'à son plafond.
        const keep = Math.max(50000, (ECO.incomeH || 0) / 6);
        const capRoom = (fn('getRocketBankBalanceCap') ? num(call('getRocketBankBalanceCap')) : Infinity) - num(bank.balance);
        const amt = Math.floor(Math.min(capRoom, (Number(game.pokedollars) || 0) - keep));
        if (amt >= 10000) {
          const before = num(bank.balance);
          try { game.rocketDeposit(amt); } catch (e) {}
          if (num(bank.balance) > before) out.push('dépôt ' + amt.toLocaleString() + ' ₽ (solde ' + Math.floor(num(bank.balance)).toLocaleString() + ' ₽, ' + num(tr.trustLevel || 1) + ' %/h)');
        }
        return out.length ? 'Rocket banque : ' + out.join(', ') : '';
      },
    },
    rocketStake: {
      label: 'Team Rocket, staking : objet le plus rentable parmi les offres (doublons sans valeur), arrêt calculé avant chaque contrôle de vol (gain attendu > risque × (jetons + objet))', every: 1000,
      st: { log: [] },
      itemValueRJ(k) {
        // Valeur d'un objet en jetons Rocket : prix PokéMart converti (1 jeton ≈ casinoValue ₽), sinon selon sa catégorie de staking.
        const cat = (() => { try { return game.getRocketStakingCategory(k); } catch (e) { return 'common'; } })();
        const base = { common: 2000, uncommon: 5000, rare: 20000, legendary: 60000 }[cat] || 5000;
        const rate = TASKS.rocketCasino?.rjValue?.() || 0;
        let price = 0;
        try { for (const o of call('getPokeMartOfferItems') || []) if (o?.item?.itemId === k && !(o.item.dustCost > 0)) price = o.item.cost / (o.item.amount || 1); } catch (e) {}
        const v = price && rate ? price / rate : base;
        // Un objet utile à l'équipe (objet tenu, évolution réclamée) vaut plus.
        return v * (isHeldKey(k) ? 3 : 1);
      },
      // Valeur en jetons des 25 points de confiance perdus en cas de vol (tant que le niveau 5 n'est pas atteint).
      // Un staking propre fait gagner ~25/60 h sur chaque passage de niveau restant ; chaque niveau ajoute +1 %/h
      // d'intérêts sur le solde bancaire. Petit solde → presque rien ; gros solde → le script sécurise davantage.
      trustValueRJ() {
        const tr = game.teamRocketState || {}, lvl = Math.max(1, num(tr.trustLevel) || 1);
        if (lvl >= 5) return 0;
        const rate = TASKS.rocketCasino?.rjValue?.() || 0;
        if (!rate) return 0;
        return (25 / 60) * (5 - lvl) * 0.01 * num(tr.bank?.balance) / rate;
      },
      run() {
        if (!uf().teamRocketTab || !fn('startRocketStake') || !fn('recoverRocketStake')) return;
        const st = game.teamRocketState?.staking;
        if (!st) return;
        const ses = st.activeSession;
        const now = Date.now();
        if (ses) {
          // Onglet caché : le navigateur ralentit le script, on encaisse plutôt que de laisser passer des contrôles sans décision.
          const hidden = document.visibilityState === 'hidden';
          const left = num(ses.nextPhaseEndAt) - now;
          if (!hidden && left > 2500) return;
          let r = 95;
          try { r = Number(game.getRocketStealRiskPercent(num(ses.tier) || 1, ses)) || 95; } catch (e) {}
          r /= 100;
          const gps = Number(ses.currentGps) || Number(ses.baseGps) || 0;
          const A = num(ses.accruedRJ) + gps * Math.max(0, left) / 1000;
          const Gnext = gps * 2.5 * 10; // palier suivant : ×2 à ×3 pendant ~10 s
          const V = this.itemValueRJ(ses.itemKey), X = this.trustValueRJ();
          // Quête « Sortie propre » (N stakings d'affilée sans vol) : un vol remet la série à zéro → on n'accepte que le
          // premier contrôle (1 % de risque), puis on encaisse avant le suivant (2 à 3 %, puis ×2 à ×3 par palier).
          const cleanQ = activeQuests().some((q) => q.trackingKey === 'rocket_clean_exit');
          const go = !hidden && (cleanQ ? r <= 0.015 : (1 - r) * Gnext > 1.25 * r * (A + V + X));
          if (go) return;
          const rj = Math.floor(num(ses.accruedRJ)), tier = num(ses.tier);
          try { game.recoverRocketStake(); } catch (e) {}
          if (!game.teamRocketState.staking.activeSession) {
            const line = (ses.itemName || ses.itemKey) + ' : palier ' + tier + ', +' + rj.toLocaleString() + ' jetons (risque suivant ' + Math.round(r * 100) + ' %)';
            this.st.log = [line, ...this.st.log].slice(0, 20);
            return 'Rocket staking encaissé — ' + line;
          }
          return;
        }
        if (st.lastStealFeedback && fn('dismissRocketStealFeedback')) call('dismissRocketStealFeedback');
        if (document.visibilityState === 'hidden' || blocked('stake')) return;
        let offers = [];
        try { offers = game.getRocketStakeableOfferItems(now) || []; } catch (e) {}
        const PROTECT = /master|prestige|prism|time_dust|hatch_|exp_share|talent|^ct_|tm_eraser|shiny|mega|dynite|old_rod|surfboard|scope|statuette|lucky_egg|choice|life_orb|leftovers/;
        const need = TASKS.martExtras?.st?.need || new Set();
        const cands = offers.map((o) => (typeof o === 'string' ? { key: o } : o)).filter((o) => o && typeof o.key === 'string' && !PROTECT.test(o.key) && !need.has(o.key) &&
          num(game.items?.[o.key]) >= (isHeldKey(o.key) ? 3 : 2))
          .map((o) => { let g = Number(o.baseGps) || 0; try { g = g || Number(game.getRocketStakingBaseGps(o.key)) || 0; } catch (e) {} return { key: o.key, g, v: this.itemValueRJ(o.key) }; })
          // Une session rapporte ≈ 1 000 × gain/s de base ; une sur deux environ finit volée.
          .map((o) => ({ ...o, score: 1000 * o.g - 0.45 * o.v })).filter((o) => o.score > 0).sort((a, b) => b.score - a.score);
        if (!cands.length) { this.st.noCand = Date.now(); return; }
        if (game.startRocketStake(cands[0].key)) return 'Rocket : staking lancé avec ' + cands[0].key + ' (' + cands[0].g + ' jetons/s de base)';
        block('stake', 5, 15);
      },
    },
    rocketCasino: {
      label: 'Team Rocket, casino : tous les jetons Rocket en tours à 1 ligne (même gain par jeton, 8× plus de tours pour la confiance et les quêtes)', every: 3000,
      // Valeur d'un jeton en ₽ : gain moyen en argent d'un tour (≈ 0,56 × gain de base) ÷ son coût.
      rjValue() {
        let S1 = 0;
        try { S1 = Number(game.computeRocketCasinoScaledPokedollars(1)) || 0; } catch (e) {}
        return S1 ? (0.56 * S1) / 4000 : 0;
      },
      run() {
        const tr = game.teamRocketState;
        if (!uf().teamRocketTab || !tr || !fn('handleRocketCasinoSpin')) return;
        // Récompense « Pokémon Obscur » : fermer la fenêtre pour ne pas bloquer le jeu.
        const sh = document.getElementById('rocketShadowRewardModal');
        if (sh && sh.offsetParent !== null && fn('closeRocketShadowRewardModal')) call('closeRocketShadowRewardModal');
        // Mission « Course de marge » : ce sont les jetons NETS (solde − solde au début de la fenêtre d'1 h) qui comptent → pas de tour.
        if (activeQuests().some((q) => q.trackingKey === 'rocket_net_rj_window')) return;
        // Quête « Quitte ou double » : seuls les tours joués PENDANT un staking comptent → jetons gardés jusqu'à la prochaine session.
        if (activeQuests().some((q) => q.trackingKey === 'rocket_double_or_nothing') && !tr.staking?.activeSession && S.tasks.rocketStake &&
            Date.now() - num(TASKS.rocketStake?.st?.noCand) > 5 * MIN) return;
        // 1 ligne par tour : même rendement par jeton que 8 lignes, mais 8 fois plus de tours (confiance +1 et quêtes « tours » par tour).
        let cost = 500;
        if (game.upgrades?.casinoRoyal) cost = Math.floor(cost * (1 - num(game.upgrades.casinoRoyal.level) * 0.05));
        let n = 0;
        const items0 = { ...(game.items || {}) };
        while (num(tr.rj) >= cost && n < 40) {
          const before = num(tr.rj);
          try { game.handleRocketCasinoSpin(1); } catch (e) {}
          if (num(tr.rj) >= before) { block('spin', 5, 30); break; }
          n++;
        }
        if (!n) return;
        const won = Object.keys(game.items || {}).filter((k) => num(game.items[k]) > num(items0[k])).map((k) => k + ' +' + (num(game.items[k]) - num(items0[k])));
        return 'Rocket casino : ' + n + ' tour(s)' + (won.length ? ' — ' + won.join(', ') : '') + ' (reste ' + Math.floor(num(tr.rj)).toLocaleString() + ' jetons)';
      },
    },
    recycler: {
      label: 'Recycleur : shards inutiles → poussière (garde équipe, pension, favoris, prestigés et meilleurs potentiels)', every: 10 * MIN,
      run() {
        if (!uf().recyclerSubTab || !fn('recycleShards') || !fn('getNaturalRarity') || !DB.evos) return;
        if (activeQuests().some((q) => /shard/i.test(q.trackingKey || ''))) return; // une quête compte les shards
        const pool = [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])].filter(Boolean);
        const pot = (c) => { try { return TASKS.team.potential(c); } catch (e) { return 0; } };
        const top = pool.slice().sort((a, b) => pot(b) - pot(a)).slice(0, num(S.shardKeepTop) || 30);
        const keep = new Set();
        for (const c of [...(game.playerTeam || []), ...(game.pension || []), ...top, ...pool.filter((x) => num(x.prestige) > 0 || x.isFavorite)]) for (const n of familyOf(c.name)) keep.add(n);
        const prot = new Set([...(game.protectedShards || []), 'Ditto']);
        const rsK = (() => { try { return resoState(); } catch (e) { return null; } })();
        let dust = 0;
        const out = [];
        for (const [k, v] of Object.entries(game.shards || {})) {
          const have = num(v), reserve = keep.has(k) || (rsK && nativeOf(k, rsK.R)) ? Infinity : LAB.fams.has(k) ? Math.max(60, num(S.shardKeepOther ?? 5)) : num(S.shardKeepOther ?? 5);
          if (prot.has(k) || have <= reserve) continue;
          let rar = null;
          try { rar = game.getNaturalRarity(k); } catch (e) {}
          if (!['common', 'rare', 'epic'].includes(rar)) continue; // jamais les shards légendaires
          const qty = have - reserve, before = num(game.essenceDust);
          try { game.recycleShards(k, rar, qty); } catch (e) {}
          const got = num(game.essenceDust) - before;
          if (got > 0) { dust += got; out.push(qty + ' ' + k); }
        }
        return dust ? 'Recycleur : ' + out.join(', ') + ' → +' + dust + ' poussière' : '';
      },
    },
    genetics: {
      label: 'Laboratoire génétique : choix des modèles, catalyse aux éclats, préchauffage, 3 relances ADN, extraction', every: 30000,
      run() {
        const st = game.specialIncubatorState;
        if (!st || !st.unlocked || !fn('startSpecialIncubator')) return;
        if (!LAB.fn) { labFns(); return; }
        const F = LAB.fn, out = [];
        const level = () => labLevel(num(st.completedExperiments));
        const catalyse = (vat) => {
          const j = st[vat];
          if (!j || !F.prev || !F.cat) return;
          const p = F.prev(game, j);
          if (!p || !(p.max > 0)) return;
          const keep = labKeepFams().has(p.family) ? 100 : 0;
          const n = Math.min(p.max, Math.max(0, p.stock - keep));
          if (n > 0 && F.cat(game, vat, p, n)) { out.push(n + ' éclats ' + pkName(p.family) + ' → +' + n + ' %'); labLog('catalyse ' + LAB_NOM[vat] + ' : ' + n + ' éclats ' + p.family); }
        };
        let reserve = 0;
        const cands = {};
        for (const vat of ['shadow', 'chromatic']) {
          let j = st[vat];
          if (j) {
            const tpl = labFind(j.creatureUid);
            const goal = tpl && level() >= 5 && (st.mutatedFamilies || []).includes(labFam(tpl.name)) ? 75 : 100;
            if (num(j.progress) >= goal) {
              if (level() >= 3 && F.dna) { let k = 0; while (k++ < 5 && F.dna(game, vat)) {} }
              const name = tpl?.name || '?';
              if (call('claimSpecialIncubator', vat)) {
                out.push('extraction ' + LAB_NOM[vat] + ' : ' + name);
                labLog('extraction ' + LAB_NOM[vat] + ' : ' + name + ' (expérience n° ' + num(st.completedExperiments) + ')');
                Object.keys(labRateMemo).forEach((k) => delete labRateMemo[k]);
              }
            } else catalyse(vat);
          }
          j = st[vat];
          cands[vat] = labCands(vat);
          if (!j) {
            const ph = (st.preheats || []).find((x) => x.vat === vat);
            const tpl = ph && labFind(ph.creatureUid);
            if (ph && tpl && F.xfer) {
              let rar = tpl.rarity || 'common';
              try { rar = game.getPokemonBaseDefinition?.(tpl.name)?.rarity || rar; } catch (e) {}
              const cost = LAB_COST[rar] ?? 100;
              if (labDustFree() - (labValuable(vat, tpl.name) ? 0 : dustWishCost()) >= cost) {
                if (F.xfer(game, String(ph.creatureUid))) { out.push('préchauffage transféré : ' + tpl.name); labLog('transfert ' + LAB_NOM[vat] + ' : ' + tpl.name); catalyse(vat); }
              } else reserve += cost;
            } else {
              const best = cands[vat][0];
              if (best) {
                if (labDustFree() - (best.valuable ? 0 : dustWishCost()) >= best.cost) {
                  if (call('startSpecialIncubator', vat, best.idx)) {
                    out.push('cuve ' + LAB_NOM[vat] + ' : ' + best.name);
                    labLog('lancement ' + LAB_NOM[vat] + ' : ' + best.name + ' — ' + best.why.join(' ; '));
                    catalyse(vat);
                    cands[vat] = labCands(vat);
                  }
                } else if (best.valuable) reserve += best.cost;
              }
            }
          } else if (level() >= 1 && F.pre) {
            // Préchauffage gratuit (jusqu'à 10 % par activité) du modèle suivant, de préférence de la même zone.
            const slots = level() >= 4 ? 3 : 1;
            if ((st.preheats || []).length < slots && !(st.preheats || []).some((x) => x.vat === vat)) {
              const cur = labFind(j.creatureUid), curRate = cur ? labFamRate(labFam(cur.name)) : null;
              // Même famille que la cuve en cours : chaque capture fait avancer les deux ; même zone : pas de détour.
              const curFam = cur && labFam(cur.name);
              const bonus = (x) => (x.fam === curFam ? 2 : 1) * (curRate && x.zone === curRate.z ? 1.5 : 1);
              const list = cands[vat].filter((x) => x.uid !== String(j.creatureUid));
              const pick = list.slice(0, 12).sort((a, b) => b.score * bonus(b) - a.score * bonus(a))[0];
              if (pick && F.pre(game, vat, pick.uid)) { out.push('préchauffage : ' + pick.name); labLog('préchauffage ' + LAB_NOM[vat] + ' : ' + pick.name); }
            }
          }
        }
        try {
          LAB.meas = LAB.meas || {}; LAB.track = LAB.track || {};
          for (const vat of ['shadow', 'chromatic']) {
            const jj = st[vat], tpl = jj && labFind(jj.creatureUid);
            if (!jj || !tpl) { delete LAB.track[vat]; continue; }
            const act = num(jj.progress) - num(jj.catalystShardsSpent), now = Date.now(), cz = curZone(), fam = labFam(tpl.name);
            const p = LAB.track[vat];
            if (p && p.uid === jj.creatureUid && p.z === cz && now - p.t >= 3 * MIN) {
              const rate = Math.max(0, act - p.act) / ((now - p.t) / 3600e3);
              const m = LAB.meas[fam];
              LAB.meas[fam] = m && m.z === cz ? { z: cz, t: now, n: m.n + 1, rate: m.rate * 0.6 + rate * 0.4 } : { z: cz, t: now, n: 1, rate };
              if (num(jj.progress) < 100) delete labRateMemo[fam];
              LAB.track[vat] = { uid: jj.creatureUid, z: cz, t: now, act };
            } else if (!p || p.uid !== jj.creatureUid || p.z !== cz) LAB.track[vat] = { uid: jj.creatureUid, z: cz, t: now, act };
          }
        } catch (er) {}
        LAB.reserve = Math.min(2500, reserve);
        LAB.cands = cands;
        LAB.fams = new Set(['shadow', 'chromatic'].flatMap((v) => (cands[v] || []).slice(0, 4).map((x) => x.fam)));
        return out.length ? 'Labo : ' + out.join(' · ') : '';
      },
    },
    wings: {
      label: 'Ailes : une Aile active en permanence pour chaque stat (gains passifs ×2), Charme Chroma en focus Pokédex', every: 60000,
      run() {
        if (!fn('useItem') || !fn('getPassiveGainSpeedMultiplier')) return;
        const it = (k) => num(game.items?.[k]);
        const dust = ['time_dust_1h', 'time_dust_3h', 'time_dust_6h'].some((k) => it(k) > 0);
        const out = [];
        for (const st of ['hp', 'attack', 'spattack', 'defense', 'spdefense', 'speed']) {
          const k = 'turbo_passive_' + st;
          if (it(k) <= (dust ? 2 : 0) || blocked('use:' + k)) continue;
          let m = 1;
          try { m = Number(game.getPassiveGainSpeedMultiplier(st)) || 1; } catch (e) {}
          if (m > 1) continue;
          const n0 = it(k);
          call('useItem', k, 1);
          if (it(k) < n0) out.push(st); else block('use:' + k, 30, 240);
        }
        if (curFocus() === 'pokedex' && it('shiny_charm_30m') > 0 && !blocked('use:shiny_charm_30m') && !(game.activeBoosts || []).some((b) => b && /shiny/i.test(JSON.stringify(b)) && (!b.endTime || fl(b.endTime) > Date.now()))) {
          const n0 = it('shiny_charm_30m');
          call('useItem', 'shiny_charm_30m', 1);
          if (it('shiny_charm_30m') < n0) out.push('Charme Chroma'); else block('use:shiny_charm_30m', 30, 240);
        }
        return out.length ? 'Ailes activées : ' + out.join(', ') : '';
      },
    },
    martExtras: {
      label: 'PokéMart : CT aléatoire et objets d\'évolution réclamés par tes Pokémon', every: 5 * MIN,
      run() {
        if (savingQuest() || !uf().shopTab || !fn('getPokeMartOfferItems') || !fn('buyPokeMartItem')) return;
        const money = () => Number(game.pokedollars) || 0;
        const need = new Set();
        this.st = this.st || {};
        this.st.need = need;
        // Objets d'évolution (pierres, Peau Métal…) demandés par un Pokémon possédé dont l'évolution n'est pas encore capturée.
        const caught = caughtNames();
        if (DB.evos) for (const c of [...(game.playerTeam || []), ...(game.pension || []), ...(game.storage || [])]) {
          const o = c && DB.evos[c.name];
          if (!o) continue;
          for (const opt of (Array.isArray(o.options) && o.options.length ? o.options : [o])) {
            const item = opt.conditionItem || opt.condition, to = opt.evolves_to || o.evolves_to;
            if (typeof item === 'string' && to && !caught.has(to) && num(game.items?.[item]) <= 0) need.add(item);
          }
        }
        const out = [];
        for (const o of call('getPokeMartOfferItems') || []) {
          if (!o || !o.item || Number(o.item.dustCost) > 0 || (o.item.costItems || []).length || blocked('buy:' + o.key) || call('isPokeMartOfferSoldOut', o.key)) continue;
          const id = o.item.itemId, share = id === '__ct_random__' ? 0.15 : need.has(id) ? 0.25 : 0;
          if (!share || o.item.cost > cashAll() * share || !ensureCash(o.item.cost)) continue;
          const spent = buyChecked({ key: o.key, lvl: 0 }, money, (k) => game.buyPokeMartItem(k));
          if (spent) { ECO.spentMoney += spent; out.push(o.item.name || id); }
        }
        return out.length ? 'PokéMart : ' + out.join(', ') : '';
      },
    },
    selfUpdate: {
      label: 'Mises à jour automatiques (avec le chargeur) : nouvelle version installée à un moment sûr, bonne santé signalée', every: 60000,
      st: {},
      run() {
        const L = W.__ptLoader;
        if (!L) return;
        const now = Date.now(), st = this.st;
        st.since = st.since || now;
        st.gap = Math.max(st.gap || 0, st.prev ? now - st.prev : 0); st.prev = now;
        if (st.reloading) return;
        // Bonne santé : partie captée et pilote actif depuis 2 min, le cerveau a tourné sans erreur, presque pas d'erreurs.
        const brainOk = !S.tasks.cerveau || (!!last.cerveau && !(TASKS.cerveau.errs > 0));
        const why = st.ok ? 'signalée' : !game ? 'partie pas encore captée' : now - st.since <= 2 * MIN ? 'moins de 2 min de fonctionnement' : errLog.length >= 5 ? errLog.length + ' erreurs depuis le chargement' : !brainOk ? 'le cerveau n\'a pas encore tourné sans erreur' : 'ok';
        if (!st.ok && why === 'ok') {
          st.ok = true;
          try { L.healthy && L.healthy(VERSION); } catch (e) {}
          log('Companion ' + VERSION + ' en bonne santé (signalé au chargeur)');
        }
        try { localStorage.setItem('ptCompanion.sante', JSON.stringify({ version: VERSION, pageChargee: performance.timeOrigin ? new Date(performance.timeOrigin).toISOString() : null, debut: new Date(st.since).toISOString(), dernier: new Date(now).toISOString(), plusLongTrouSec: Math.round(st.gap / 1000), erreurs: errLog.length, cache: document.visibilityState === 'hidden', etat: why, derniereErreur: errLog[0] ? errLog[0].tache + ' : ' + errLog[0].msg : null })); } catch (e) {}
        if (L.pending && L.pending !== VERSION) {
          st.wait = st.wait || now;
          const safe = !inSpecialMode() && !rivalFight() && !game.gymTrainerState?.active;
          if ((safe || now - st.wait > 30 * MIN) && document.visibilityState !== 'hidden') {
            st.reloading = true;
            try { game.saveGame?.({ reason: 'companion_update', immediate: true }); } catch (e) {}
            try { save(); } catch (e) {}
            log('Mise à jour : ' + VERSION + ' → ' + L.pending + ', rechargement de la page dans 3 s');
            setTimeout(() => {
              // Reprise directe de la partie (clé du jeu lui-même), sans passer par l'écran de choix de sauvegarde.
              try { sessionStorage.setItem('poketime.autoBootSlot.v1', JSON.stringify({ slotId: activeSlot(), expiresAt: Date.now() + 30000 })); } catch (e) {}
              location.reload();
            }, 3000);
            return 'Rechargement pour la version ' + L.pending;
          }
          return 'Version ' + L.pending + ' prête : installation au prochain moment sûr (pas de combat spécial en cours, onglet du jeu visible)';
        }
      },
    },
    autoExport: {
      label: 'Export automatique : diagnostic toutes les 2 h et sauvegarde toutes les 6 h dans Téléchargements (suivi programmé)', every: 5 * MIN,
      run() {
        const now = Date.now(), b = BR(), out = [];
        b.exp = b.exp || {};
        if (!b.exp.diag) b.exp.diag = now - Math.max(0, num(S.autoExportDiagH) * 60 - 15) * MIN; // premier export ≈ 15 min après le chargement
        if (!b.exp.save) b.exp.save = now - Math.max(0, num(S.autoExportSaveH) * 60 - 20) * MIN;
        if (num(S.autoExportDiagH) > 0 && now - b.exp.diag >= num(S.autoExportDiagH) * 60 * MIN) {
          b.exp.diag = now;
          try { exportDiag(true); out.push('diagnostic'); } catch (e) {}
        }
        if (num(S.autoExportSaveH) > 0 && now - b.exp.save >= num(S.autoExportSaveH) * 60 * MIN && fn('exportSaveFile') && !busy()) {
          b.exp.save = now;
          try { call('exportSaveFile'); out.push('sauvegarde'); } catch (e) {}
        }
        if (out.length) save();
        return out.length ? 'Export automatique : ' + out.join(' + ') : '';
      },
    },
    backup: {
      label: 'Copie de la sauvegarde toutes les 30 min (navigateur)', every: 30 * MIN,
      run() {
        const slot = localStorage.getItem('creatureGameSave.activeSlot') || '1';
        const k = 'creatureGameSave.slot.' + String(slot).replace(/\D/g, '');
        const data = localStorage.getItem(k);
        if (!data) return;
        const req = indexedDB.open('ptAutopilotBackups', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('b', { autoIncrement: true });
        req.onsuccess = () => {
          const db = req.result, tx = db.transaction('b', 'readwrite'), os = tx.objectStore('b');
          os.add({ ts: Date.now(), key: k, build: game.appBuild, data });
          // on garde les 12 dernières copies (6 h)
          os.getAllKeys().onsuccess = (e) => { const ks = e.target.result; ks.slice(0, Math.max(0, ks.length - 12)).forEach((x) => os.delete(x)); };
          tx.oncomplete = () => db.close();
        };
        return 'Copie de sauvegarde (' + k + ')';
      },
    },
  };

  // ---------- 5. Planificateur ----------
  const last = {};
  const errLog = [];
  let errors = 0, errSince = Date.now();
  const activeSlot = () => { let n = 1; try { n = Number(localStorage.getItem('creatureGameSave.activeSlot')) || 1; } catch (e) {} return n >= 1 && n <= 3 ? n : 1; };
  // Écran « choix de sauvegarde » après un rechargement automatique : on continue la partie active si personne n'agit.
  const BOOT = { seen: 0, done: false };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) W.addEventListener(ev, (e) => { if (e.isTrusted) BOOT.seen = Date.now(); }, true);
  function bootContinue() {
    if (game || BOOT.done || !S.running) return;
    const m = document.getElementById('saveSlotBootModal');
    if (!m || !m.classList.contains('show')) { BOOT.seen = 0; return; }
    const nav = (() => { try { return performance.getEntriesByType('navigation')[0]?.type; } catch (e) { return ''; } })();
    if (nav !== 'reload') return;
    if (!BOOT.seen) { BOOT.seen = Date.now(); return; }
    if (Date.now() - BOOT.seen < 45000) return;
    const b = m.querySelector('.save-slot-card.is-filled[data-slot-id="' + activeSlot() + '"] [data-action="continue"]');
    if (!b || b.disabled) return;
    BOOT.done = true;
    log('Écran de choix de sauvegarde après rechargement : partie de l\'emplacement ' + activeSlot() + ' reprise');
    b.click();
  }
  function tick() {
    if (!game) { try { bootContinue(); } catch (e) {} }
    if (!game || !S.running) return;
    const now = Date.now();
    if (now - errSince > 60 * MIN) { errors = 0; errSince = now; } // le compteur repart à zéro chaque heure
    for (const [id, t] of Object.entries(TASKS)) {
      if (!S.tasks[id]) continue;
      if (now - (last[id] || 0) < t.every) continue;
      last[id] = now;
      try {
        const t0 = Date.now();
        const r = bbRun(id, () => t.run.call(t));
        t.errs = 0;
        // 3.4.8 : garde-fou contre les tâches qui figent le jeu (deux passages de plus de 1,5 s d'affilée → pause 30 min).
        const dt = Date.now() - t0;
        if (dt > 1500) {
          t.slow = (t.slow || 0) + 1;
          errLog.unshift({ t: new Date().toISOString(), tache: id, msg: 'passage lent : ' + dt + ' ms' });
          if (errLog.length > 50) errLog.pop();
          if (t.slow >= 2 && id !== 'cerveau') { last[id] = now + 30 * MIN - t.every; t.slow = 0; log('Tâche ' + id + ' en pause 30 min (passages de plus de 1,5 s)'); }
        } else t.slow = 0;
        if (r) { log(r); t.lastMsg = r; t.lastAt = now; }
      } catch (e) {
        errors++;
        // Une tâche qui échoue 5 fois de suite est mise en pause 30 min : elle ne fait pas tomber tout le pilote.
        t.errs = (t.errs || 0) + 1;
        if (t.errs >= 5) { last[id] = now + 30 * MIN - t.every; t.errs = 0; log('Tâche ' + id + ' en pause 30 min (erreurs répétées)'); }
        log('Erreur ' + id + ' : ' + (e && e.message));
        console.warn('[Companion]', id, e);
        errLog.unshift({ t: new Date().toISOString(), tache: id, msg: String(e && e.message), stack: String(e && e.stack).slice(0, 600) });
        if (errLog.length > 50) errLog.pop();
        if (errors > 50) { S.running = false; save(); log('Trop d\'erreurs (plus de 50 en 1 h) : pilote arrêté'); renderPanel(); }
      }
    }
  }

  // ---------- 6. Panneau latéral (onglets Plan · Décisions · Domaines · Réglages) ----------
  let root = null, bodyEl = null, headEl = null, renderQueued = false;
  const UI = { tab: 'plan', open: {} };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hhmm = (t) => new Date(t).toLocaleTimeString().slice(0, 5);
  const ago = (t) => fmtMin((Date.now() - t) / MIN);
  // Domaines = tâches regroupées par thème (l'interrupteur coupe la tâche, le cerveau en tient compte).
  const GROUPS = [
    ['Progression', ['cerveau', 'arenaWatch', 'team', 'megaField', 'typedField', 'xmasField', 'evolve', 'prestige', 'mastery']],
    ['Combat', ['autoFight', 'ultimate', 'movesets', 'natures', 'heldItems', 'ctLearning', 'boosts', 'vitamins', 'wings']],
    ['Captures et œufs', ['capture', 'balls', 'radar', 'eggs', 'genetics', 'recycler', 'farms']],
    ['Quêtes et récompenses', ['quests', 'questActions', 'rewards', 'christmas', 'expeditions', 'expeditionLaunch', 'offlineReport', 'modals']],
    ['Économie et croissance', ['economy', 'upgrades', 'growth', 'pensionOpt', 'tokenShop', 'dustShop', 'martExtras']],
    ['Team Rocket', ['rocketStake', 'rocketBank', 'rocketCasino']],
    ['Tour de Combat', ['tower', 'towerQuickClear', 'towerShop', 'towerRelics']],
    ['Sécurité', ['backup', 'autoExport', 'selfUpdate']],
  ];
  const short = (t) => String(t.label || '').split(/ : | \(/)[0];
  const KIND = { arene: 'Arène', dresseurs: 'Dresseurs d\'arène', histoire: 'Histoire', rival: 'Rival', mission: 'Mission', capture: 'Capture', evenement: 'Événement', region: 'Région', retour: 'Retour', frontiere: 'Maîtrise', farm: 'Farm', epingle: 'Épinglé' };
  function renderLog() {
    if (renderQueued || !root) return;
    renderQueued = true;
    setTimeout(() => { renderQueued = false; renderHead(); if (UI.tab !== 'reglages') renderBody(); }, 400);
  }
  function renderHead() {
    if (!headEl) return;
    const e = game && S.brain?.eng;
    headEl.querySelector('.dot').className = 'dot ' + (!game ? 'wait' : S.running ? 'on' : 'off');
    headEl.querySelector('.now').textContent = !game ? 'en attente de la partie' : !S.running ? 'en pause' : e ? (KIND[e.kind] || e.kind) + ' · ' + e.label : 'réflexion…';
    headEl.querySelector('[data-a=run]').textContent = S.running ? 'Pause' : 'Reprendre';
    const fxEl = root && root.querySelector('.fx');
    if (fxEl) {
      const f = curFocus(), fx = fxFocus();
      const left = fl(S.focusUntil) > 0 ? Math.max(0, fl(S.focusUntil) - Date.now()) : 0;
      const k = f + '|' + fx + '|' + num(S.focusDur) + '|' + Math.ceil(left / MIN);
      if (fxEl.dataset.k !== k) {
        fxEl.dataset.k = k;
        fxEl.innerHTML = Object.entries(FOCUS).map(([id, x]) => `<button data-a="f:${id}" class="${id === f ? 'sel' : ''}" title="${esc(x.desc)}">${x.ico} ${esc(x.nom)}</button>`).join('') +
          `<div class="fdur">Durée : ${[[0, '∞'], [30, '30 min'], [60, '1 h'], [120, '2 h'], [240, '4 h']].map(([m, t]) => `<button data-a="fd:${m}" class="${num(S.focusDur) === m ? 'sel' : ''}">${t}</button>`).join('')}</div>` +
          `<div class="fd">${esc(FOCUS[f].desc)}${left ? ' <b>· encore ' + fmtMin(left / MIN) + '</b>' : ''}${f === 'auto' && fx !== 'auto' ? ' <b>· ' + FOCUS[fx].ico + ' ' + FOCUS[fx].nom + ' automatique : ' + esc(AFX.why) + '</b>' : ''}</div>`;
      }
    }
  }
  function sec(title, html, cls = '') { return `<section class="${cls}"><h3>${title}</h3>${html}</section>`; }
  function planTab() {
    if (!game) return '<p class="mut">La partie n\'est pas encore lancée.</p>';
    const b = BR(), e = b.eng, opts = OPT.v || [], notes = OPT.notes || [];
    let h = '';
    // Cap : prochaine étape de l'histoire.
    try {
      const a = nextArena(regionBadgeCount(curRegion()));
      const sq = storyQuests()[0];
      let cap = a ? 'Prochain badge : ' + esc(arenaName(a)) : sq ? esc(sq.title) : 'Région ' + esc(curRegion()) + ' terminée';
      let gauge = '';
      if (a) {
        const pre = arenaPrereq(a), f = arenaForecast(a.id);
        if (pre) cap += `<div class="mut">${esc(pre)}</div>`;
        else if (f.ratio != null) gauge = `<div class="bar"><i style="width:${Math.min(100, Math.round(f.ratio * 100))}%"></i></div><div class="mut">${esc(f.note)}</div>`;
        else gauge = '<div class="mut">Prête : premier essai dès que l\'équipe est alignée.</div>';
      }
      h += sec('Cap · ' + esc(homeRegion()), `<div class="big">${cap}</div>${gauge}`, 'cap');
    } catch (er) {}
    try {
      const sp = storyPath();
      if (sp.length) {
        const ico = { 'en cours': '▶', 'prête': '✓', 'bloquée': '⛔', 'mise de côté': '⏸', 'en attente': '…' };
        const au = audit24();
        h += sec('Chemin de l\'aventure (quêtes du Prof. Chen)', '<ul class="qs">' + sp.map((s) => `<li>${ico[s.etat] || ''} <b>${esc(s.titre)}</b>${s.critique ? ' <span class="ko">chemin critique</span>' : ''}
          <div class="mut">${esc(s.etat)} · ${esc(s.prog)}${s.etaH != null ? ' · ≈ ' + fmtMin(s.etaH * 60) : ''}${s.bloque ? ' · ' + esc(s.bloque) : ''}</div></li>`).join('') + '</ul>' +
          `<div class="mut">24 h : ${au.partHistoire} % du temps sur l'histoire · ${au.essaisArene} essai(s) d'arène · ${au.etapesHistoireTerminees} étape(s) d'histoire terminée(s)</div>`);
      }
    } catch (er) {}
    // Engagement en cours.
    if (e) {
      const left = e.minUntil - Date.now();
      h += sec('En cours', `<div class="big">${esc(e.label)}</div><ul>${e.why.map((w) => '<li>' + esc(w) + '</li>').join('')}</ul>
        <div class="mut">${KIND[e.kind] || e.kind} · depuis ${ago(e.at)}${left > 0 ? ' · engagement minimum encore ' + fmtMin(left / MIN) : ''}${e.side ? ' · budget utilisé ' + fmtMin(e.spent / MIN) : ''}</div>
        <div class="row"><button data-a="rethink">Réévaluer maintenant</button>
        <button data-a="pin">${S.pins?.zone ? 'Libérer la zone ' + S.pins.zone : 'Épingler la zone ' + curZone()}</button></div>`);
    } else h += sec('En cours', '<p class="mut">Aucun engagement (pause, combat spécial ou rien à faire).</p>');
    // Ensuite.
    const nx = opts.filter((o) => !e || o.id !== e.id).slice(0, 5);
    if (nx.length) h += sec('Ensuite, par ordre de priorité', '<ol>' + nx.map((o) => `<li>${esc(o.label)} <span class="mut">· rang ${o.tier}</span></li>`).join('') + '</ol>');
    // Points d'attention.
    const att = notes.map((n) => n.txt);
    try { for (const m of manualQuests()) att.push('À faire à la main : « ' + (m.titre || m.id) + ' » (' + m.progression + ')'); } catch (er) {}
    if (att.length) h += sec('Points d\'attention', '<ul>' + att.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>', 'warn');
    // Missions.
    try {
      const mp = missionPlan(), mNote = {};
      for (const v of Object.values(mp)) if (v && v.q) mNote[String(v.q.id)] = v.note;
      const qs = activeQuests();
      if (qs.length) h += sec('Quêtes actives (' + qs.length + ')', '<ul class="qs">' + qs.map((q) => {
        const p = num(q.target) ? Math.min(100, Math.round(num(q.current ?? q.progress) / num(q.target) * 100)) : 0;
        const ok = HANDLED.has(q.trackingKey) && !blocked('q:' + q.id);
        return `<li><b>${esc(q.title || q.id)}</b> <span class="${ok ? 'ok' : 'ko'}">${ok ? 'géré' : blocked('q:' + q.id) ? 'mis de côté' : 'non géré'}</span>
          <div class="bar sm"><i style="width:${p}%"></i></div><div class="mut">${esc(num(q.current ?? q.progress) + ' / ' + num(q.target))}${mNote[String(q.id)] ? ' · ' + esc(mNote[String(q.id)]) : ''}</div></li>`;
      }).join('') + '</ul>');
    } catch (er) {}
    // Économie.
    try {
      const r = zoneRate(curZone());
      h += sec('Rendement', `<div class="mut">Revenu ${ECO.incomeH > 0 ? fmtN(ECO.incomeH) + ' ₽/h' : 'en mesure'}${r ? ' · zone ' + curZone() + ' : ' + fmtN(r.moneyH) + ' ₽/h, ' + Math.round(r.winsH) + ' victoires/h' : ''}${ECO.saving ? ' · épargne : ' + esc(ECO.saving) : ''}</div>
        <div class="mut">Attaque du compte ${fmtN(offIdx())} · PV ${fmtN(AS('hp'))} · Déf. moy. ${fmtN((AS('defense') + AS('spdefense')) / 2)}</div>`);
    } catch (er) {}
    return h;
  }
  function decisionsTab() {
    const j = (S.brain?.journal || []);
    let h = j.length ? j.slice(0, 40).map((x, i) => {
      const open = UI.open['j' + x.t];
      return `<div class="dec" data-o="j${x.t}"><div><span class="mut">${hhmm(x.t)}</span> <b>${esc(x.quoi)}</b>${x.resultat ? ' <span class="mut">→ ' + esc(x.resultat) + '</span>' : i === 0 ? ' <span class="ok">en cours</span>' : ''}</div>
        ${open ? `<ul>${(x.pourquoi || []).map((w) => '<li>' + esc(w) + '</li>').join('')}</ul>${x.alternatives?.length ? '<div class="mut">Écartées : ' + x.alternatives.map(esc).join(' · ') + '</div>' : ''}` : ''}</div>`;
    }).join('') : '<p class="mut">Aucune décision pour l\'instant.</p>';
    const KP = { dialogue: '💬', obscur: '🟣', 'récompense': '🎁', information: 'ℹ️', notification: '🔔', choix: '👉', 'choix oublié': '⏹', 'fenêtre': '🗔', inconnue: '❓' };
    try {
      const pm = progressMap();
      if (pm.length) h += `<details ${UI.open.pm ? 'open' : ''} data-d="pm"><summary>Carte de progression : ${pm.length} étapes, ${pm.filter((x) => !x.ok).length} obstacle(s) prévu(s)</summary>` +
        pm.map((x) => `<div class="dec">${x.ok ? '✅' : '⚠️'} <b>${esc(x.titre)}</b>${x.actif ? ' <span class="ok">en cours</span>' : ''} <span class="mut">→ ${esc(x.verdict)}</span></div>`).join('') + '</details>';
    } catch (er) {}
    h += `<details ${UI.open.pop ? 'open' : ''} data-d="pop"><summary>Fenêtres et notifications traitées (${POP.n})</summary>` +
      (POP.hist.length ? POP.hist.slice(0, 40).map((x) => `<div class="dec"><span class="mut">${hhmm(x.t)}</span> ${KP[x.kind] || '•'} <b>${esc(x.detail || x.name)}</b>${x.action ? ' <span class="mut">→ ' + esc(x.action) + '</span>' : ''}</div>`).join('') : '<p class="mut">Rien pour l\'instant.</p>') + '</details>';
    h += `<details ${UI.open.log ? 'open' : ''} data-d="log"><summary>Journal des actions (${logs.length})</summary><pre>${esc(logs.slice(0, 120).join('\n'))}</pre></details>`;
    return h;
  }
  function domainsTab() {
    let h = '';
    for (const [g, ids] of GROUPS) {
      const rows = ids.filter((id) => TASKS[id]).map((id) => {
        const t = TASKS[id];
        return `<label class="dom"><input type="checkbox" data-t="${id}" ${S.tasks[id] ? 'checked' : ''}><span><b>${esc(short(t))}</b>
          <span class="mut">${t.lastAt ? hhmm(t.lastAt) + ' · ' + esc(String(t.lastMsg).slice(0, 110)) : esc(String(t.label).slice(short(t).length + 3, 140))}</span></span></label>`;
      }).join('');
      h += sec(g, rows);
    }
    if (game) {
      const team = (game.playerTeam || []).filter(Boolean);
      h += sec('Verrouiller dans l\'équipe', '<p class="mut">Un Pokémon verrouillé (favori du jeu) n\'est jamais retiré de l\'équipe ni de la pension.</p>' +
        team.map((c, i) => `<label class="dom"><input type="checkbox" data-fav="${i}" ${c.isFavorite ? 'checked' : ''}><span>${esc(pkName(c.name))} <span class="mut">niv. ${c.level} · P${num(c.prestige)}</span></span></label>`).join(''));
    }
    return h;
  }
  function settingsTab() {
    return sec('Fonctionnement', `<label class="dom"><input type="checkbox" data-s="running" ${S.running ? 'checked' : ''}><span>Companion actif</span></label>
      <label class="dom"><input type="checkbox" data-t="towerQuickClear" ${S.tasks.towerQuickClear ? 'checked' : ''}><span>Le companion utilise le Quick Clear de la Tour <span class="mut">(décoché : tu le gères)</span></span></label>`) +
      sec('Réglages', `<label class="num">Réserve d'argent avant achats <input type="number" min="0" max="95" data-n="moneyReservePct" value="${S.moneyReservePct}"> %</label>
      <label class="num">Part du temps pour les quêtes secondaires <input type="number" min="0" max="60" data-n="sideQuestSharePct" value="${S.sideQuestSharePct}"> %</label>
      <label class="num">Stock de Balls minimum <input type="number" min="0" max="500" data-n="minBalls" value="${S.minBalls}"></label>`) +
      sec('Sauvegardes et diagnostic', `<div class="row"><button data-a="export">Exporter la sauvegarde</button><button data-a="dl">Dernière copie auto</button><button data-a="diag">Exporter un diagnostic</button></div>`) +
      sec('Remise à zéro', `<div class="row"><button data-a="forget">Oublier l'apprentissage (arènes, journal)</button></div><p class="mut">Le companion recommence à mesurer comme au premier jour.</p>`);
  }
  function renderBody() {
    if (!bodyEl) return;
    const tabs = { plan: planTab, decisions: decisionsTab, domaines: domainsTab, reglages: settingsTab };
    let h = '';
    try { h = tabs[UI.tab](); } catch (e) { h = '<p class="ko">Erreur d\'affichage : ' + esc(e.message) + '</p>'; }
    const y = bodyEl.scrollTop;
    bodyEl.innerHTML = h;
    bodyEl.scrollTop = y;
    root.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('sel', b.dataset.tab === UI.tab));
  }
  function onClick(ev) {
    const el = ev.target.closest('[data-a],[data-tab],[data-o],[data-d]');
    if (!el) return;
    if (el.dataset.tab) { UI.tab = el.dataset.tab; renderBody(); return; }
    if (el.dataset.o && !ev.target.closest('button')) { UI.open[el.dataset.o] = !UI.open[el.dataset.o]; renderBody(); return; }
    if (el.dataset.d) { setTimeout(() => { UI.open[el.dataset.d] = el.open; }, 0); return; }
    const a = el.dataset.a;
    if (a === 'run') { S.running = !S.running; errors = 0; save(); log(S.running ? 'Reprise' : 'Pause'); renderHead(); }
    else if (a === 'fold') { S.collapsed = !S.collapsed; save(); mountShell(); }
    else if (a === 'rethink') { endEng('réévaluation demandée'); OPT.t = 0; last.cerveau = 0; log('Réévaluation demandée'); }
    else if (a === 'pin') { S.pins = S.pins || {}; S.pins.zone = S.pins.zone ? null : curZone(); endEng(S.pins.zone ? 'zone épinglée par toi' : 'zone libérée'); OPT.t = 0; last.cerveau = 0; save(); log(S.pins.zone ? 'Zone ' + S.pins.zone + ' épinglée' : 'Zone libérée'); }
    else if (a && a.startsWith('f:')) { setFocus(a.slice(2)); renderHead(); }
    else if (a && a.startsWith('fd:')) { S.focusDur = num(a.slice(3)); if (S.focus !== 'auto') S.focusUntil = S.focusDur ? Date.now() + S.focusDur * MIN : 0; save(); renderHead(); }
    else if (a === 'export') call('exportSaveFile');
    else if (a === 'dl') downloadLastBackup();
    else if (a === 'diag') exportDiag();
    else if (a === 'forget') { S.brain = null; BR(); save(); log('Apprentissage effacé'); }
    renderBody();
  }
  function onChange(ev) {
    const el = ev.target;
    if (el.dataset.t) { S.tasks[el.dataset.t] = el.checked; save(); OPT.t = 0; }
    else if (el.dataset.s) { S[el.dataset.s] = el.checked; if (el.dataset.s === 'running') errors = 0; save(); renderHead(); }
    else if (el.dataset.n) { const v = Number(el.value); if (Number.isFinite(v)) { S[el.dataset.n] = v; save(); } }
    else if (el.dataset.fav != null) { const c = (game.playerTeam || [])[Number(el.dataset.fav)]; if (c) { c.isFavorite = el.checked; try { game.updateTeamDisplay?.(); } catch (e) {} log((el.checked ? 'Verrouillé : ' : 'Déverrouillé : ') + pkName(c.name)); } }
  }
  const CSS = `:host{all:initial}
    *{box-sizing:border-box}
    .p{position:fixed;top:64px;right:0;bottom:12px;z-index:2147483647;width:370px;display:flex;flex-direction:column;font:12.5px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;color:#e8ebf2;background:#151a24f2;border:1px solid #2c3446;border-right:0;border-radius:10px 0 0 10px;box-shadow:-4px 0 24px #0009}
    .p.c{width:auto;bottom:auto}
    .hd{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#1d2433;border-radius:10px 0 0 0;cursor:default}
    .p.c .hd{border-radius:10px 0 0 10px;cursor:pointer}
    .dot{width:9px;height:9px;border-radius:50%;flex:none}.dot.on{background:#3ecf8e;box-shadow:0 0 6px #3ecf8e}.dot.off{background:#e5534b}.dot.wait{background:#d4a72c}
    .ttl{font-weight:700;letter-spacing:.2px}.now{flex:1;min-width:0;color:#b8c0d0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .p.c .now,.p.c .tabs,.p.c .bd,.p.c .fx,.p.c [data-a=run]{display:none}
    .fx{display:flex;flex-wrap:wrap;gap:3px;padding:6px 8px 2px;background:#1d2433}.fx button{padding:2px 6px;font-size:11.5px}
    .fx button.sel{background:#3e7bfa;border-color:#3e7bfa;color:#fff;font-weight:600}.fx .fd{flex-basis:100%;color:#8a95ab;font-size:11px;padding:2px 2px 0}
    .fdur{flex-basis:100%;display:flex;gap:3px;align-items:center;color:#8a95ab;font-size:11px;margin-top:2px}.fdur button{padding:1px 6px;font-size:10.5px}
    button{font:inherit;color:#e8ebf2;background:#2b3448;border:1px solid #3a4560;border-radius:6px;padding:3px 9px;cursor:pointer}button:hover{background:#35405a}
    .tabs{display:flex;gap:2px;padding:6px 8px 0;background:#1d2433}.tabs button{flex:1;border-radius:6px 6px 0 0;border-bottom:0;background:#232b3c}.tabs button.sel{background:#151a24;color:#fff;font-weight:600}
    .bd{flex:1;overflow:auto;padding:8px 12px 12px}
    section{margin:0 0 12px}h3{margin:0 0 5px;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:#8a95ab}
    .big{font-size:14px;font-weight:600;margin-bottom:3px}.mut{color:#8a95ab;font-size:11.5px}
    ul,ol{margin:4px 0;padding-left:18px}li{margin:2px 0}
    .row{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
    .bar{height:7px;background:#2a3244;border-radius:4px;overflow:hidden;margin:4px 0}.bar i{display:block;height:100%;background:linear-gradient(90deg,#3e7bfa,#3ecf8e)}.bar.sm{height:4px}
    .cap{background:#1b2232;border:1px solid #2c3650;border-radius:8px;padding:8px}
    .warn ul{color:#f0c36b}
    .ok{color:#3ecf8e;font-size:11px}.ko{color:#e5534b;font-size:11px}
    .qs{list-style:none;padding:0}.qs li{margin:0 0 7px}
    .dec{padding:6px 8px;border:1px solid #273046;border-radius:7px;margin:0 0 6px;cursor:pointer}.dec:hover{border-color:#3a4766}
    .dom{display:flex;gap:8px;align-items:flex-start;padding:4px 0;border-bottom:1px solid #20283a;cursor:pointer}.dom input{margin-top:3px}.dom span{display:flex;flex-direction:column}
    .num{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:5px 0}.num input{width:64px;background:#0f131b;color:#e8ebf2;border:1px solid #3a4560;border-radius:5px;padding:2px 4px}
    pre{white-space:pre-wrap;font:11px ui-monospace,Consolas,monospace;color:#b8c0d0;background:#0f131b;border-radius:6px;padding:6px;max-height:280px;overflow:auto}
    details summary{cursor:pointer;color:#8a95ab;margin-top:6px}`;
  function mountShell() {
    if (!root) return;
    root.innerHTML = `<style>${CSS}</style><div class="p ${S.collapsed ? 'c' : ''}">
      <div class="hd" ${S.collapsed ? 'data-a="fold"' : ''}><span class="dot"></span><span class="ttl">Companion ${VERSION}</span><span class="now"></span>
        <button data-a="run">Pause</button><button data-a="fold" title="Replier / déplier">${S.collapsed ? '◀' : '▶'}</button></div>
      <div class="fx"></div>
      <div class="tabs"><button data-tab="plan">Plan</button><button data-tab="decisions">Décisions</button><button data-tab="domaines">Domaines</button><button data-tab="reglages">Réglages</button></div>
      <div class="bd"></div></div>`;
    headEl = root.querySelector('.hd'); bodyEl = root.querySelector('.bd');
    renderHead(); if (!S.collapsed) renderBody();
  }
  function renderPanel() { mountShell(); }
  function mountPanel() {
    if (root || !document.body) return;
    const host = document.createElement('div');
    host.id = 'pt-companion';
    document.body.appendChild(host);
    root = host.attachShadow({ mode: 'open' });
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    mountShell();
  }
  // Copie brute de la clé localStorage (même format que le jeu) : pour restaurer,
  // la recoller dans localStorage['creatureGameSave.slot.N'] partie fermée.
  function downloadLastBackup() {
    const req = indexedDB.open('ptAutopilotBackups', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('b', { autoIncrement: true });
    req.onsuccess = () => {
      const db = req.result;
      db.transaction('b').objectStore('b').getAll().onsuccess = (e) => {
        const all = e.target.result || [];
        const b = all[all.length - 1];
        if (!b) { log('Aucune copie auto pour l\'instant'); return; }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: 'application/json' }));
        a.download = 'poketime-' + b.key + '-' + new Date(b.ts).toISOString().replace(/[:.]/g, '-') + '.json';
        a.click();
        db.close();
      };
    };
  }
  // ---------- 6a. Carte de progression ----------
  const FARM_AUTO = { miltank_farm_feed: 'Écrémeuh nourrie automatiquement', miltank_farm_level: 'Écrémeuh nourrie dès que possible (20 XP, ≈ 2 jours depuis l\'ouverture de la ferme)',
    berry_recipe_unlocked: 'essais de recettes automatiques (2 min chacun)', berry_tree_claim: 'plantation et récolte automatiques', fetiche_species_chosen: 'fétiche choisi automatiquement', fetiche_berry_fed: 'fétiche nourri automatiquement' };
  const FEATURE_TODO = {
    z_ring_configured: 'Bracelet Z', dynamax_band_configured: 'Bracelet Dynamax', subway_wagon_validated: 'Coupe des champions (wagons)',
    champions_tower_cycle_completed: 'Tour des champions', academy_course_rank: 'Académie (cours)', academy_courses_min_rank: 'Académie (diplôme)' };
  // Taux mesurés sur 105 000 victoires sauvages : boss 1,06 %, épique 2,6 %.
  const BOSS_RATE = 0.0106, EPIC_RATE = 0.026;
  function stepVerdict(d) {
    const sp = d.specialParams || {}, tk = d.trackingKey, z = num(sp.requiredZone);
    const zTxt = z ? ' (zone ' + z + (unlocked(z) ? '' : ', pas encore ouverte : elle s\'ouvrira par la progression') + ')' : '';
    const hours = (wins, zz) => { const r = zz && zoneRate(zz); return r && r.winsH ? ' ≈ ' + (wins / r.winsH).toFixed(1) + ' h' : ''; };
    if (FARM_AUTO[tk]) return { ok: true, txt: FARM_AUTO[tk] };
    if (FEATURE_TODO[tk]) return { ok: false, txt: 'fonction de fin de jeu pas encore automatisée : ' + FEATURE_TODO[tk] + ' (sera traitée avant d\'y arriver)' };
    if (tk === 'subway_battles_won') return { ok: true, txt: 'Battle Subway : équipe qui remplit la condition du jour, puis un wagon de 7 combats (stats brutes)' + (DB.subwayCond ? '' : ' — condition du jour non lue') };
    if (/elite_four/.test(tk)) return { ok: true, txt: 'Ligue : défi automatique quand la prévision dépasse 115 % des PV adverses' };
    switch (tk) {
      case 'bossDefeated': { const w = Math.ceil(Math.max(1, num(d.target)) / BOSS_RATE); return { ok: true, txt: 'boss en combat sauvage' + zTxt + ' : ≈ ' + w + ' victoires dans la zone' + hours(w, z) }; }
      case 'epicDefeated': { const w = Math.ceil(Math.max(1, num(d.target)) / EPIC_RATE); return { ok: true, txt: 'épique en combat sauvage' + zTxt + ' : ≈ ' + w + ' victoires' }; }
      case 'creature_captured': case 'multi_species_captured': {
        const list = sp.captureRequirements ? sp.captureRequirements.map((r) => r.requiredSpecies) : Array.isArray(sp.requiredSpeciesList) ? sp.requiredSpeciesList : [d.requiredSpecies || sp.requiredSpecies || sp.obtainSpecies].filter(Boolean);
        if (!list.length) return { ok: true, txt: 'captures' + zTxt };
        if (list.every((s) => roamRegion(s))) return { ok: true, txt: list.join('/') + ' : vagabonds de ' + roamRegion(list[0]) + ', Encens d\'errant (' + num(game.items?.roamer_incense_30m) + ') et Master Ball (' + num(game.items?.masterball) + ') prêts' };
        const where = list.map((s) => { const zz = zonesOf(s).filter((x) => !z || x === z); return s + (zz.length ? ' → zone ' + zz.slice(0, 3).join('/') : Array.isArray(sp.lineCaptureSpecies) ? ' (capture de ' + sp.lineCaptureSpecies.join('/') + ' puis évolution)' : ' : zone inconnue'); });
        return { ok: where.every((x) => !/inconnue/.test(x)), txt: 'capture ' + where.join(', ') + zTxt };
      }
      case 'rival_zone_defeated': return { ok: true, txt: 'rival de zone' + zTxt + ' : défi automatique (bouton VS)' };
      case 'badgesEarned': case 'gym_badge': return { ok: true, txt: 'arène : défi quand la prévision dépasse 115 % des PV adverses' };
      case 'towerRecord': { const r = num(game.towerRecord), t = num(d.target); return { ok: true, txt: 'record de Tour ' + r + '/' + t + (r >= t ? ' : déjà atteint' : ' : run quand le gain prévu le permet') }; }
      case 'uniqueSpeciesOwned': {
        const max = num(sp.maxNationalDex) || num(d.target), miss = missingOwned(max);
        if (!DB.dex) return { ok: true, txt: 'Pokédex « posséder » ' + max };
        const wild = miss.filter(recapturable), egg = miss.filter((s) => !recapturable(s));
        return { ok: !egg.length, txt: 'posséder ' + max + ' espèces : ' + miss.length + ' manquante(s)' + (wild.length ? ' · à capturer : ' + wild.slice(0, 10).join(', ') : '') + (egg.length ? ' · introuvables dans les zones ouvertes (œufs ciblés au radar, régions suivantes) : ' + egg.slice(0, 10).join(', ') + (egg.length > 10 ? '…' : '') : '') };
      }
      case 'maxPrestige': {
        const goal = num(sp.minPrestige) || 3, best = mineAll().slice().sort((a, b) => num(b.prestige) - num(a.prestige))[0], p = num(best?.prestige);
        if (p >= goal) return { ok: true, txt: 'prestige ' + goal + ' déjà atteint' };
        let left = 0; for (let k = p; k < goal; k++) left += k + 1;
        return { ok: true, txt: 'prestige ' + goal + ' : ' + (best ? best.name + ' P' + p : '—') + ' reçoit toutes les Pierres (' + left + ' nécessaires, ' + num(game.items?.prestige_stone) + ' en stock ; sources : boss 5 %, expéditions, poussière), monté en équipe à chaque palier' };
      }
      default: { const h = HANDLED.has(tk); return { ok: h, txt: h ? 'géré automatiquement' : 'mécanisme non reconnu (' + tk + ')' }; }
    }
  }
  const PM = { t: 0, v: [] };
  function progressMap() {
    if (Date.now() - PM.t < 60000) return PM.v;
    const done = new Set(game.completedStoryQuests || []), out = [];
    const act = new Map(activeQuests().filter((q) => String(q.id).startsWith('story_')).map((q) => [q.id, q]));
    for (const q of act.values()) out.push({ id: q.id, titre: q.title || q.id, actif: true, ...stepVerdict(q) });
    let n = 0;
    for (const d of Object.values(DB.story || {})) {
      if (!d || done.has(d.id) || act.has(d.id)) continue;
      out.push({ id: d.id, titre: d.title || d.id, actif: false, ...stepVerdict(d) });
      if (++n >= 25) break;
    }
    PM.t = Date.now(); PM.v = out.map((x) => ({ id: x.id, titre: x.titre, actif: x.actif, ok: x.ok, verdict: x.txt }));
    return PM.v;
  }
  // ---------- 6b. Diagnostic ----------
  const HANDLED = new Set(['creature_captured', 'multi_species_captured', 'typedSpeciesCaptured', 'bossDefeated', 'epicDefeated',
    'rival_zone_defeated', 'badgesEarned', 'gym_badge', 'zone_2_mastered', 'map_route_1_selected', 'ultimateUsed', 'ultimateUsedManual',
    'vitaminUsed', 'vitaminsUsedTotal', 'pensionUpgradeBought', 'upgradesPurchased', 'incubator_hatched', 'incubator_hatched_epic',
    'incubator_hatched_rare_plus', 'eggsOpened', 'maxPrestige', 'prestigeCount', 'combatsWon', 'winStreak', 'expeditionLaunched',
    'active_pokemon_drag', 'move_drag', 'recyclerUsed', 'region_visited', 'uniqueSpeciesOwned', 'pokedexUniqueDiscovered',
    'creaturesObtained', 'newTypesDuringQuest', 'totalPokedollarsEarned', 'highestLevelReached', 'maxCreatureLevel', 'mastery_intro_combo',
    'towerFloor', 'towerRecord', 'towerFloorsClimbed', 'statusInflicted', 'totalShards', 'teamPower', 'currentMoney',
    'elite_four_beaten', 'elite_four_gen2_beaten', 'elite_four_gen3_beaten', 'elite_four_gen4_beaten', 'elite_four_gen5_beaten',
    'elite_four_gen6_beaten', 'elite_four_gen7_beaten', 'elite_four_gen8_beaten', 'elite_four_gen9_beaten', 'pelago_claim', 'miltank_farm_claim', 'heldItemEquipped', 'statBoostUsed', 'fusion_completed', 'use_tm', 'typedDamageDealtDuringQuest', 'rocket_staking_completed',
    'mega_evolution_used', 'legendariesObtainedDuringQuest', 'perfectWins', 'currentMoney', 'shiniesObtained', 'rocket_clean_exit', 'rocket_double_or_nothing',
    'rocket_loan_cycle', 'rocket_precision_gambler', 'rocket_spins', 'totalRocketBankInterestGained', 'rocketTrustLevelMax', 'rocket_persian_ascent', 'rocket_net_rj_window',
    'evolutionCount', 'evolution_fusion', 'collectionBonusActive', 'pensionCount', 'towerFloorsClimbed', 'classicQuestsCompleted', 'starter_level_up']);
  function manualQuests() {
    return activeQuests().filter((q) => !HANDLED.has(q.trackingKey) || blocked('q:' + q.id))
      .map((q) => ({ id: q.id, titre: q.title, objectif: q.description, suivi: q.trackingKey, progression: q.progress + '/' + q.target, bloqueeParLeBot: blocked('q:' + q.id) }));
  }
  // Bilan stratégie : natures, attaques, objets, et talents/IV (affichage seulement, aucune relance de talent).
  function strategyReport() {
    if (!game) return null;
    const ivs = (c) => (c.ivHP != null ? { pv: c.ivHP, atk: c.ivAttack, atkSpe: c.ivSpAttack, def: c.ivDefense, defSpe: c.ivSpDefense, vit: c.ivSpeed } : null);
    const ivSum = (c) => { const v = ivs(c); return v && typeof v === 'object' ? Object.values(v).reduce((a, b) => a + (Number(b) || 0), 0) : null; };
    const talent = (c) => c.passiveTalent || null;
    const fiche = (c) => c && ({ nom: c.name, niv: c.level, rarete: c.rarity, nature: c.nature || 'Hardi', categorie: mainCategory(c).main,
      talent: talent(c), noteTalent: TALENT_W[talent(c)] ?? null, ivs: ivs(c), sommeIV: ivSum(c), objet: c.heldItem || null, attaques: equipped(c) });
    const others = [...(game.pension || []), ...(game.storage || [])].filter((c) => c && talent(c));
    return {
      tables: DB.state, echelleEnnemi: enemyScale(),
      equipe: (game.playerTeam || []).map(fiche),
      attaques: TASKS.movesets?.st?.plan, objets: TASKS.heldItems?.st?.plan, apprentissage: TASKS.ctLearning?.st?.plan,
      radar: { maitriseZone: TASKS.radar?.st?.mastery, maitriseEstimee: TASKS.radar?.st?.eta, zoneFrontiere: BRAIN.gate || null, quetesEnAttente: (OPT.notes || []).map((n) => n.txt),
        quetesSecondaires: { minutesCetteHeure: Math.round((S.sideLedger || []).filter((x) => Date.now() - x[0] < 60 * MIN).reduce((a, x) => a + x[1], 0) / MIN), plafond: Math.round((Number(S.sideQuestSharePct) || 15) * 0.6) + ' min/h', parQuete: Object.fromEntries(Object.entries(S.sideSpent || {}).map(([k, v]) => [k, Math.round(v / MIN) + ' min'])) }, config: fn('getPokedexRadarConfig') ? (() => { try { return game.getPokedexRadarConfig(); } catch (e) { return null; } })() : null, zone: TASKS.radar?.st?.zone, oeufs: TASKS.radar?.st?.eggs },
      meilleursTalentsHorsEquipe: others.sort((a, b) => (TALENT_W[talent(b)] || 0) - (TALENT_W[talent(a)] || 0)).slice(0, 15).map(fiche),
    };
  }
  function diag() {
    const g = game || {};
    const sm = (c) => c && { name: c.name, lvl: c.level, prestige: c.prestige, rarity: c.rarity, tokens: c.prestigeTokens, shiny: !!c.isShiny, held: c.heldItem || null, moves: c.currentMoves };
    const chain = game ? zoneChain() : [];
    let err = '';
    try { err = JSON.stringify(errLog.slice(0, 30)); } catch (e) {}
    return {
      genere: new Date().toISOString(), script: VERSION, build: g.appBuild, version: g.appVersion, hidden: document.hidden,
      reglages: S, journal: logs.slice(0, 200), erreurs: errLog.slice(0, 30), blocages: blocks,
      etat: game ? {
        region: call('getCurrentRegionId'), zone: curZone(), combat: g.combatState, ennemi: g.currentEnemy?.name,
        zones: chain.map((z) => ({ z, ouverte: unlocked(z), maitrisee: mastered(z), arene: call('getArenaIdForGymZone', z), especes: reachable(z), progres: g.zoneProgress?.[z] })),
        badgesRegion: regionBadgeCount(call('getCurrentRegionId')), arene: g.arenaState, prochaineArene: (() => { try { const a = nextArena(regionBadgeCount(call('getCurrentRegionId'))); return a && { ...a, bloque: arenaBlocker(a) || 'prête' }; } catch (e) { return String(e); } })(), tour: g.towerState?.isActive,
        stats: { gagnes: g.stats?.combatsWon, perdus: g.stats?.combatsLost, ultimes: g.stats?.ultimateUsed, ultimesManuelles: g.stats?.ultimateUsedManual },
        argent: g.pokedollars, jetons: g.questTokens, poussiere: g.essenceDust, oeufs: g.eggs, couveuses: (g.incubators || []).map((x) => x && x.rarity),
        objets: g.items, fragments: g.shards, maitrise: g.playerMastery, pointsMaitrise: call('getMasteryPoints'),
        fonctions: g.unlockedFeatures, auto: { combat: g.autoSelectEnabled, ultime: g.autoUltimate, capture: g.autoCatcherSettings?.enabled, autoCatcher: g.hasAutoCatcher },
        missions: (() => { try {
          const m = missionPlan();
          return {
            plans: Object.fromEntries(Object.entries(m).filter(([, v]) => v).map(([k, v]) => [k, { quete: v.q?.title, phase: v.phase, zone: v.zone, region: v.region, note: v.note, minutesEstimees: v.minutes }])),
            quetes: activeQuests().map((q) => ({ titre: q.title, suivi: q.trackingKey, progression: num(q.current) + '/' + num(q.target), geree: HANDLED.has(q.trackingKey) })),
          };
        } catch (e) { return String(e); } })(),
        equipeChoix: TASKS.team?.st?.why, equipeCandidats: TASKS.team?.st?.cands,
        planEquipe: TASKS.team?.st?.plan || null,
        croissance: { journal: TASKS.growth?.st?.log, besoins: TASKS.growth?.st?.want, achatPoussiereEnCours: TASKS.dustShop?.st?.wish, masterBalls: num(game.items?.masterball), statsCompte: (() => { try { return game.getEffectiveStats(); } catch (e) { return null; } })(), gainsParSeconde: (() => { try { return game.getPassiveStatGainPerSecond(); } catch (e) { return null; } })() },
        fenetres: { traitees: POP.n, historique: POP.hist.slice(0, 40), inconnues: POP.unknown, observateur: !!POP.obs },
        cerveau: (() => { try {
          const b = BR();
          return { engagement: b.eng, maison: b.home, options: (OPT.v || []).map((o) => ({ rang: o.tier, quoi: o.label, zone: o.z, region: o.region || null })), pointsAttention: (OPT.notes || []).map((n) => n.txt),
            arenes: b.arena, rendementZones: Object.fromEntries(Object.keys(ZR).map((z) => [z, zoneRate(z)])), epingle: S.pins || null, journal: (b.journal || []).slice(0, 25),
            indices: { attaque: offIdx(), endurance: defIdx(), statsEffectives: (() => { try { return game.getEffectiveStats(); } catch (e) { return null; } })(), statsBase: game.playerMainStats } };
        } catch (e) { return String(e); } })(),
        tables: { rencontres: DB.pools ? Object.keys(DB.pools).length : 0, zones: DB.zones ? Object.keys(DB.zones).length : 0 },
        strategie: strategyReport(),
        tourRun: TASKS.tower?.st?.est || null,
        tourMarques: { decision: TASKS.tower?.st?.marks || null, dernieresRuns: S.towerMarksHist || [], derniereRun: TASKS.tower?.st?.lastEnd || '', ticketsCombat: num(game.combatTickets), marques: Number(game.triumphMarks) || 0 },
        tourReliques: { choix: TASKS.towerRelics?.st?.log, contexte: (() => { try { const x = towerCtx(); return { etage: x.F, objectif: x.T, partPhysique: +x.p.toFixed(2), partStatut: +x.s.toFixed(2), pv: +x.hp.toFixed(2), marquesParEtage: +x.marks.toFixed(2), buffs: x.b }; } catch (e) { return String(e); } })(), pilote: game?.towerRelicAutoSettings },
        objectifs: (() => { try {
          const o = objectives();
          return {
            ordre: 'histoire (Ligue, Pokédex, collection, rivaux) → événement → maîtrise de la zone frontière → quêtes secondaires',
            pokedexParEvolution: o.dex && { pokemon: o.dex.c.name, niveau: num(o.dex.c.level) + '/' + o.dex.lv, devient: o.dex.to },
            collection: o.collection && { nom: o.collection.name, effet: o.collection.effet, aFaire: o.collection.todo.map((t) => t.name + ' niv. ' + num(t.c.level) + (t.need ? ' (encore ' + t.need + ' niv.)' : ' (niveau max)') + ' puis prestige : ' + t.stones + ' pierre(s)'), pierresEnStock: num(game.items?.prestige_stone) },
            noel: o.xmas && { glace: o.xmas.glace, victoiresAvecPokemonDeNoel: o.xmas.victoires, routeGlace: o.xmas.zone, estimation: o.xmas.eta || null, enTete: TASKS.team?.st?.plan?.noel || null, changementsAutoCoupes: !!S.autoSwitchSaved, retoursSurLeTerrain: TASKS.xmasField?.st || null, surLeTerrain: game.playerTeam?.[game.activeCreatureIndex]?.name || null },
            equipePourObjectifs: TASKS.team?.st?.plan?.objectifs || [],
            echangesDefaitsNonRepetes: TASKS.team?.st?.undone || [],
          };
        } catch (e) { return String(e); } })(),
        pensionDetail: { ...(TASKS.pensionOpt?.st?.report || {}), journal: TASKS.pensionOpt?.st?.log || [] },
        rivaux: DB.rivals ? Object.values(DB.rivals).filter((x) => x && zoneChain().includes(Number(x.zoneId))).map((x) => ({ zone: x.zoneId, cle: x.rivalKey, battu: rivalDefeated(x.zoneId), pause: blocked('r:' + x.zoneId) || blocked('q:rival_' + x.zoneId) })) : null,
        rocket: { stakingJournal: TASKS.rocketStake?.st?.log, valeurConfianceEnJetons: (() => { try { return Math.round(TASKS.rocketStake.trustValueRJ()); } catch (e) { return null; } })(), confianceXp: game?.teamRocketState?.trustXp, jetons: game?.teamRocketState?.rj, valeurJeton: (() => { try { return TASKS.rocketCasino.rjValue(); } catch (e) { return null; } })(), plafondBanque: (() => { try { return game.getRocketBankBalanceCap(); } catch (e) { return null; } })(), banque: game?.teamRocketState?.bank?.balance, confiance: game?.teamRocketState?.trustLevel, staking: game?.teamRocketState?.staking?.activeSession || null, offres: (() => { try { return game.getRocketStakeableOfferItems(Date.now()); } catch (e) { return null; } })() },
        economie: { revenuParHeure: Math.round(ECO.incomeH), combatsParHeure: Math.round(ECO.combatsH), ballsParHeure: Math.round(ECO.ballsH),
          stockBallsVise: ballTarget(), epargnePour: ECO.saving || null,
          meilleursAchats: (game ? moneyPlan() : []).slice(0, 8).map((c) => ({ amelioration: c.key, niveau: c.lvl + 1, prix: c.cost, valeur: +c.v.toFixed(4), rentabilite: c.r })) },
        achats: {
          marques: g.triumphMarks, ameliorations: Object.fromEntries(Object.entries(g.upgrades || {}).map(([k, u]) => [k, [u.level, u.maxLevel, u.dustCosts ? 'poussiere' : call('getUpgradeCost', k)]])),
          jetons: shopEntries(TOKEN_SHOP), tour: shopEntries(TOWER_SHOP), bonusPermanents: g.permanentBoosts,
          pokemart: (call('getPokeMartOfferItems') || []).map((o) => o && { cle: o.key, objet: o.item?.itemId, n: o.item?.amount, prix: o.item?.cost, poussiere: o.item?.dustCost, epuise: !!call('isPokeMartOfferSoldOut', o.key) }),
        },
        capture: { mode: g.captureMode, cibles: g.captureTargets, raison: TASKS.capture?.st?.why, slots: call('_getCaptureMaxSlots') },
        equipe: (g.playerTeam || []).map(sm), pension: (g.pension || []).map(sm), stockage: (g.storage || []).length,
        expeditions: { actives: (g.activeExpeditions || []).length, dispo: (g.availableExpeditions || []).map((e) => e && { uid: e.uid, defId: e.defId }) },
        quetes: (g.quests || []).map((q) => ({ id: q.id, titre: q.title, desc: q.description, suivi: q.trackingKey, acceptee: q.accepted, finie: q.completed, recuperee: q.claimed, prog: q.progress + '/' + q.target, params: q.specialParams, espece: q.requiredSpecies, special: q.special, difficulte: q.difficulty })),
        objectif: 'aventure (quêtes du Prof. Chen)',
        chargeur: (() => { try { return W.__ptLoader ? W.__ptLoader.state() : 'absent (installation directe dans Violentmonkey)'; } catch (e) { return String(e); } })(),
        sante: (() => { try { return JSON.parse(localStorage.getItem('ptCompanion.sante') || 'null'); } catch (e) { return String(e); } })(),
        boiteNoire: (() => { try { return bbDiag(); } catch (e) { return String(e); } })(),
        cheminAventure: (() => { try { SP.t = 0; return storyPath(); } catch (e) { return String(e); } })(),
        resonance: (() => { try { const s = resoState(); return s ? { region: s.R, plafond: 'P' + s.cap.prestige + ' L' + s.cap.level + ' (niveau simulé ' + s.sim + ')', ancres: s.top.map((c) => c.name + ' P' + num(c.prestige) + ' L' + num(c.level)), natifs: s.natives.length, enEquipe: (game.playerTeam || []).filter((c) => c && s.natives.includes(c)).map((c) => c.name + ' L' + c.level) } : null; } catch (e) { return String(e); } })(),
        bilan24h: (() => { try { return audit24(); } catch (e) { return String(e); } })(),
        laboMesures: LAB.meas || {},
        labo: (() => {
          try {
            const st = g.specialIncubatorState;
            if (!st) return null;
            const job = (v) => { const j = st[v]; if (!j) return null; const t = labFind(j.creatureUid); return { modele: t?.name, progres: j.progress, eclats: j.catalystShardsSpent, adn: j.dna?.rerollsUsed ?? null }; };
            return { debloque: !!st.unlocked, experiences: st.completedExperiments, niveau: labLevel(num(st.completedExperiments)), poussiere: g.essenceDust, reserveLabo: LAB.reserve,
              fonctions: LAB.fn ? Object.keys(LAB.fn) : null, erreur: LAB.err || null, cuves: { ombre: job('shadow'), chromatique: job('chromatic') },
              prechauffage: (st.preheats || []).map((p) => ({ cuve: p.vat, modele: labFind(p.creatureUid)?.name, apports: p.contributions })),
              candidats: Object.fromEntries(['shadow', 'chromatic'].map((v) => [LAB_NOM[v], (LAB.cands[v] || []).slice(0, 6).map((x) => ({ espece: x.name, rarete: x.rar, cout: x.cost, eclats: x.cat, zone: x.zone, capturesH: Math.round(x.rate), heures: +x.hours.toFixed(2), score: +x.score.toFixed(1) }))])),
              journal: LAB.last.slice(0, 15) };
          } catch (e) { return String(e); }
        })(),
        focus: { actif: curFocus(), effetsArrierePlan: fxFocus(), raisonAuto: AFX.why, depuis: S.focusAt ? new Date(S.focusAt).toISOString() : null, jusqua: fl(S.focusUntil) ? new Date(fl(S.focusUntil)).toISOString() : null },
        boucles: (S.brain?.loops || []).slice(0, 10),
        biomes: (() => { try { return Object.fromEntries(Object.entries(game.expeditionMastery || {}).filter(([k]) => k !== 'level' && k !== 'xp').map(([k, v]) => { let lv = 1; BIOME_LV.forEach(([x], i) => { if (fl(v) >= x) lv = i + 1; }); return [k, { xp: v, niveau: lv, reductionDuree: Math.round(100 * (BIOME_LV[lv - 1][1])) + ' %' }]; })); } catch (e) { return String(e); } })(),
        missionsDisponibles: (() => { try { return (game.availableExpeditions || []).map((x) => { const id = x?.defId ?? x?.expeditionId, d = DB.expeds?.[id]; return { id, biome: biomeOf(id), reussiteMax: +(expSquadRate(d, id)).toFixed(2), valeurH: +expPlanValue(d, id).toFixed(1) }; }); } catch (e) { return String(e); } })(),
        expeditions: (() => { try { return (game.activeExpeditions || []).map((e) => { const id = e.expeditionId, m = expMastery(id); return { id, niveauLance: e.missionMasteryLevel, taux: e.successRateSnapshot, niveauActif: m.active, niveauMax: m.max, xp: m.xp, valeurH: DB.expeds ? +expWorth(DB.expeds[id]).toFixed(1) : null, memoire: BR().exp?.[id] && { exact: Math.round(BR().exp[id].exact), mini: Math.round(BR().exp[id].lb), vise: BR().exp[id].L } }; }); } catch (e) { return String(e); } })(),
        maitrisePlan: (() => { try { return { plan: masteryPlan().map((p) => ({ branche: p.branch, de: p.from, vers: p.to, cout: p.cost, valeurParPoint: +p.ratio.toFixed(2), paliers: p.nodes })), attente: TASKS.mastery?.st?.attente || '', focus: call('getRegionalFocusRegionId') }; } catch (e) { return String(e); } })(),
        renforcement: (() => { try { const r = renfort(); return r && { arene: r.nom, defaites: r.defaites, bloqueur: r.bloqueur, contres: r.contres.map((x) => ({ nom: x.nom, niv: x.niv, pv: x.pv, aMonter: x.aMonter })), typesUtiles: r.typesUtiles }; } catch (e) { return String(e); } })(),
        carteProgression: (() => { try { return progressMap(); } catch (e) { return String(e); } })(),
        especesGardees: TASKS.evolve?.st?.kept || {},
        pokedexPosseder: (() => { try { return Object.assign(dexOwnedMissing(), { parOeuf: eggNeeds(), prioriteCouveuses: eggPriority() }); } catch (e) { return String(e); } })(),
        prestigePilote: (() => { try { const p = prestigeFocus(); return p && { nom: p.c.name, prestige: p.p, objectif: p.goal, niveauRequis: p.needLv, pierresRestantes: p.left }; } catch (e) { return String(e); } })(),
        histoireFaite: g.completedStoryQuests, besoinsCapture: captureNeeds().map((n) => ({ q: n.q.id, especes: n.species, type: n.type, zone: n.zone, zoneTrouvee: zoneForNeed(n) })),
        actionManuelle: manualQuests(),
        fenetresOuvertes: [...document.querySelectorAll('.modal-overlay.show,.stats-modal.show')].map((e) => e.id || e.className),
        surlignesParLeJeu: [...document.querySelectorAll('.quest-objective-highlight')].map((e) => e.id || e.getAttribute('data-action') || e.className).slice(0, 20),
      } : 'partie non détectée',
    };
  }
  function exportDiag(auto) {
    let txt;
    try { txt = JSON.stringify(diag(), null, 1); } catch (e) { txt = 'diag error ' + e; }
    if (!auto) try { navigator.clipboard?.writeText(txt); } catch (e) {}
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
    a.download = 'poketime-diagnostic-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    a.click();
    log(auto ? 'Diagnostic exporté automatiquement (Téléchargements, pour le suivi)' : 'Diagnostic exporté (fichier téléchargé et copié)');
  }
  function onGame() {
    log('Partie détectée'); renderPanel(); setTimeout(popInit, 1000); setTimeout(() => { loadTables(); hookDamage(); }, 15000);
    // Défaite en arène : le jeu renvoie l'équipe dans la zone d'arène (dresseurs, aucun Pokédollar). On repart farmer tout de suite.
    setTimeout(() => {
      if (!fn('loseArena') || game.__ptLoseHook) return;
      const orig = game.loseArena;
      game.loseArena = function (...a) {
        const r = orig.apply(this, a);
        setTimeout(() => {
          if (!S.running || !S.tasks.cerveau) return;
          try { const m = arenaWatch() || ''; if (m) log(m); const n = TASKS.cerveau.run(); if (n) log(n); last.cerveau = Date.now(); } catch (e) {}
        }, 800);
        return r;
      };
      game.__ptLoseHook = true;
    }, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountPanel); else mountPanel();
  let ticks = 0;
  // Quitter la page avec un staking en cours = vols quasi certains hors ligne : on encaisse avant de partir.
  for (const ev of ['pagehide', 'beforeunload']) W.addEventListener(ev, () => {
    try { if (game && S.running && S.tasks.rocketStake && game.teamRocketState?.staking?.activeSession) { game.recoverRocketStake(); game.saveGame?.(); } } catch (e) {}
  });
  bbInit();
  setInterval(() => { mountPanel(); tick(); if (++ticks % 2 === 0 && root && !S.collapsed) bbRun('panneau', () => { renderHead(); if (UI.tab !== 'reglages') renderBody(); }); }, 1000);

  W.PTCompanion = W.PTAutopilot = { settings: S, tasks: TASKS, db: DB, brain: () => BR(), options: () => options(true), missions: () => { missionRefresh(); return missionPlan(); }, save, diag, exportDiag, get game() { return game; }, runNow(id) { return TASKS[id].run.call(TASKS[id]); }, _labFns(F) { LAB.fn = F; } };
})();
