/**
 * app.js — UI de la app de entrenamiento (Fase 1 MVP)
 * ─────────────────────────────────────────────────────────────
 * · Vanilla JS, sin frameworks. Funciona abriendo index.html (file://).
 * · La ÚNICA capa de datos es storage.js (window.Storage). Aquí nunca se
 *   toca localStorage.
 * · Cada cambio de datos re-renderiza la vista actual vía Storage.subscribe.
 * · Estado sólo de UI (borradores del editor, entrenamiento en curso) vive
 *   en el objeto `ui` en memoria.
 *
 * SUPOSICIONES (marcadas en el código con  ⚑ SUPOSICIÓN):
 *  1. Rutina mixta → varias sesiones: addSession sólo admite type
 *     'strength' | 'timer' y un único timerConfig, así que al terminar se
 *     guarda 1 sesión 'strength' (todos los ejercicios) + 1 sesión 'timer'
 *     por cada bloque timer completado, todas con la MISMA `date` y
 *     `routineId`. El historial las agrupa por (date, routineId).
 *  2. Las series registradas (sets[] del snapshot) usan esta forma:
 *     { type, percent, targetReps, reps, weight, total, done }.
 *     `weight` = carga externa (barra, o lastre en bodyweight_plus).
 *  3. Cambiar la unidad kg/lb sólo cambia la etiqueta: no convierte PRs ni
 *     peso corporal. Se guarda en userProfile.unit con saveState (no hay
 *     una función específica en storage.js).
 *  4. El entrenamiento en curso vive en memoria: si se recarga la página
 *     se pierde (se avisa con beforeunload).
 *  5. Al terminar se propone actualizar el PR si alguna serie hecha superó
 *     el PR actual (con cualquier número de reps); el usuario decide.
 *  6. La etiqueta de un bloque timer se guarda en `notes` de su sesión.
 */
(function () {
  'use strict';

  const S = window.Storage;
  const app = document.getElementById('app');

  if (!S || typeof S.getState !== 'function') {
    app.innerHTML = '<div class="fatal"><h2>No se encontró storage.js</h2><p class="muted">Coloca storage.js junto a index.html y recarga.</p></div>';
    return;
  }

  // ───────────────────────────────────────────────────────────
  // Utilidades
  // ───────────────────────────────────────────────────────────

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);
  const fmtNum = (n, d = 2) => Number.isFinite(n) ? n.toLocaleString('es-ES', { maximumFractionDigits: d }) : '—';
  const parseNum = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const parseIntSafe = v => { const n = parseNum(v); return Number.isFinite(n) ? Math.round(n) : NaN; };
  const pad = n => String(n).padStart(2, '0');

  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }
  function fmtDur(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const m = Math.round(sec / 60);
    if (m < 1) return '<1 min';
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  }
  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
    const same = (a, b) => a.toDateString() === b.toDateString();
    const time = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    if (same(d, today)) return `Hoy, ${time}`;
    if (same(d, y)) return `Ayer, ${time}`;
    return d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }) + `, ${time}`;
  }
  function fmtShortDate(iso) {
    return iso ? new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }

  /** Mensaje legible a partir de un error de storage.js */
  function errMsg(e) {
    const list = e && Array.isArray(e.errors) ? e.errors : [e && e.message ? e.message : String(e)];
    return list.map(prettyPath).join(' · ').replace(/\[storage\]\s*\w+:\s*/g, '');
  }
  function prettyPath(s) {
    return String(s)
      .replace(/routine\.blocks\[(\d+)\]/g, (_, i) => `Bloque ${+i + 1}`)
      .replace(/\.sets\[(\d+)\]/g, (_, i) => ` · serie ${+i + 1}`)
      .replace(/\.timerConfig\./g, ' · ')
      .replace(/^routine\./, '')
      .replace(/\.(reps|percent|restSec|exerciseId|label|name|notes)\b/g, (_, k) => ' · ' + FIELD_LABELS[k]);
  }
  const FIELD_LABELS = { reps: 'reps', percent: '%', restSec: 'descanso', exerciseId: 'ejercicio', label: 'nombre', name: 'nombre', notes: 'notas' };

  /** Ejecuta una operación de storage; muestra el error si falla. */
  function attempt(fn, okMsg) {
    try {
      const value = fn();
      if (okMsg) toast(okMsg);
      return { ok: true, value };
    } catch (e) {
      console.error(e);
      toast(errMsg(e), true);
      return { ok: false, error: e };
    }
  }

  let toastTimer = null;
  function toast(msg, isError) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, isError ? 4500 : 2200);
  }

  // ───────────────────────────────────────────────────────────
  // Modal (sin alert/confirm nativos)
  // ───────────────────────────────────────────────────────────

  const dlg = document.getElementById('modal');

  /**
   * @param {{title, html?, message?, okLabel?, cancelLabel?, danger?, typeWord?}} o
   * @returns {Promise<HTMLElement|null>} el contenido del modal si se acepta, null si se cancela
   */
  function modal(o) {
    return new Promise(resolve => {
      dlg.innerHTML = `
        <form method="dialog">
          <div class="modal-body">
            <h2>${esc(o.title)}</h2>
            ${o.message ? `<p class="muted">${esc(o.message)}</p>` : ''}
            ${o.html || ''}
            ${o.typeWord ? `<label class="field"><span>Escribe ${esc(o.typeWord)} para confirmar</span><input class="input" data-type-word autocomplete="off"></label>` : ''}
          </div>
          <div class="modal-actions">
            ${o.cancelLabel === false ? '' : `<button class="btn ghost" value="cancel">${esc(o.cancelLabel || 'Cancelar')}</button>`}
            <button class="btn ${o.danger ? 'danger' : 'primary'}" value="ok" data-ok ${o.typeWord ? 'disabled' : ''}>${esc(o.okLabel || 'Aceptar')}</button>
          </div>
        </form>`;
      const ok = dlg.querySelector('[data-ok]');
      const tw = dlg.querySelector('[data-type-word]');
      if (tw) tw.addEventListener('input', () => { ok.disabled = tw.value.trim().toUpperCase() !== o.typeWord; });
      dlg.addEventListener('close', function onClose() {
        dlg.removeEventListener('close', onClose);
        resolve(dlg.returnValue === 'ok' ? dlg : null);
      });
      dlg.returnValue = '';
      dlg.showModal();
    });
  }

  // ───────────────────────────────────────────────────────────
  // Estado de UI (no persistente)
  // ───────────────────────────────────────────────────────────

  const PAGE = 20;
  const ui = {
    home: { type: '', exerciseId: '', pages: 1 },
    lib:  { tab: 'routines', editing: null },   // editing: { kind: 'routine'|'exercise', id, draft, dirty }
    run:  null                                  // entrenamiento en curso
  };

  // ───────────────────────────────────────────────────────────
  // Router por hash (funciona en file://)
  // ───────────────────────────────────────────────────────────

  const ROUTES = {
    inicio:   { title: 'Inicio',   render: renderHome },
    entrenar: { title: 'Entrenar', render: renderTrain },
    rutinas:  { title: 'Rutinas',  render: renderLibrary },
    ajustes:  { title: 'Ajustes',  render: renderSettings }
  };

  function currentRoute() {
    const r = location.hash.replace('#', '').split('/')[0];
    return ROUTES[r] ? r : 'inicio';
  }

  let lastRoute = null;
  function render() {
    const route = currentRoute();
    const def = ROUTES[route];
    document.getElementById('view-title').textContent =
      route === 'entrenar' && ui.run ? ui.run.routineName : def.title;
    document.getElementById('topbar-extra').innerHTML = '';
    document.querySelectorAll('.tabbar a').forEach(a => {
      const active = a.dataset.route === route;
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      const dot = a.querySelector('.dot');
      const needDot = a.dataset.route === 'entrenar' && !!ui.run;
      if (needDot && !dot) a.insertAdjacentHTML('afterbegin', '<i class="dot" aria-label="entrenamiento en curso"></i>');
      if (!needDot && dot) dot.remove();
    });
    const scroll = route === lastRoute ? window.scrollY : 0;
    def.render(app);
    if (route !== lastRoute) window.scrollTo(0, 0); else window.scrollTo(0, scroll);
    lastRoute = route;
  }

  window.addEventListener('hashchange', render);
  S.subscribe(() => render());
  window.addEventListener('beforeunload', e => {
    if (ui.run) { e.preventDefault(); e.returnValue = ''; }
  });

  // Delegación de eventos: cada elemento con data-act="nombre" llama a ACTIONS[nombre]
  const ACTIONS = {};
  app.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || !app.contains(el) || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    const fn = ACTIONS[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
  app.addEventListener('input', e => {
    const fn = ACTIONS[e.target.dataset.input];
    if (fn) fn(e.target, e);
  });
  app.addEventListener('change', e => {
    const fn = ACTIONS[e.target.dataset.change];
    if (fn) fn(e.target, e);
  });
  document.getElementById('topbar-extra').addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (el && ACTIONS[el.dataset.act]) ACTIONS[el.dataset.act](el, e);
  });

  // Helpers de dominio
  const unitOf = st => (st.userProfile && st.userProfile.unit) || 'kg';
  const bwOf   = st => (st.userProfile && st.userProfile.bodyWeight) || 0;

  /** Texto de la carga de un set. Siempre vía computeLoad. */
  function loadLabel(ex, percent, st) {
    if (!ex || !Number.isFinite(percent)) return '—';
    let L;
    try { L = S.computeLoad(ex, percent, st); } catch (_) { return '—'; }
    const u = unitOf(st);
    if (L.loadMode === 'bodyweight_plus') {
      return L.external > 0 ? `PC + ${fmtNum(L.external)} ${u}` : 'Solo peso corporal';
    }
    return `${fmtNum(L.total)} ${u}`;
  }

  function prLabel(ex, st) {
    const u = unitOf(st);
    if (ex.loadMode === 'bodyweight_plus') {
      return { main: `+${fmtNum(ex.pr)} ${u}`, sub: `lastre · total ${fmtNum(ex.pr + bwOf(st))} ${u}` };
    }
    return { main: `${fmtNum(ex.pr)} ${u}`, sub: '' };
  }

  const modeBadge = ex => ex.loadMode === 'bodyweight_plus'
    ? '<span class="badge bw">PC + lastre</span>'
    : '<span class="badge">Absoluto</span>';

  // ═══════════════════════════════════════════════════════════
  // 1. INICIO — PRs actuales + historial
  // ═══════════════════════════════════════════════════════════

  function renderHome(root) {
    const st = S.getState();
    const h = ui.home;
    const exById = Object.fromEntries(st.exercises.map(e => [e.id, e]));
    if (h.exerciseId && !exById[h.exerciseId]) h.exerciseId = '';

    const limit = PAGE * h.pages;
    const raw = S.getSessions({ type: h.type || undefined, exerciseId: h.exerciseId || undefined, limit: limit + 1, offset: 0 });
    const hasMore = raw.length > limit;
    const groups = groupSessions(raw.slice(0, limit));

    const prCards = st.exercises.map(ex => {
      const p = prLabel(ex, st);
      return `
        <button class="card pr-card tap ${h.exerciseId === ex.id ? 'selected' : ''}" data-act="filterExercise" data-id="${esc(ex.id)}" style="text-align:left">
          <div class="row"><span class="card-title small">${esc(ex.name)}</span></div>
          <div class="val num">${esc(p.main)}</div>
          <div class="small muted">${p.sub ? esc(p.sub) + '<br>' : ''}${ex.prDate ? 'desde ' + esc(fmtShortDate(ex.prDate)) : 'sin fecha'}</div>
        </button>`;
    }).join('');

    const chip = (val, label) => `<button class="chip ${h.type === val ? 'active' : ''}" data-act="filterType" data-val="${val}">${label}</button>`;

    root.innerHTML = `
      <section class="section">
        <div class="section-head"><h2>PRs actuales</h2><a class="btn sm ghost" href="#rutinas" data-act="goExercises">Editar</a></div>
        ${st.exercises.length ? `<div class="pr-grid">${prCards}</div>` : `<div class="empty">Sin ejercicios. <br><a class="btn" href="#rutinas">Crear ejercicio</a></div>`}
      </section>

      <section class="section">
        <div class="section-head"><h2>Historial</h2>
          ${h.exerciseId ? `<button class="btn sm ghost" data-act="filterExercise" data-id="${esc(h.exerciseId)}">✕ ${esc(exById[h.exerciseId].name)}</button>` : ''}
        </div>
        <div class="chips" style="margin-bottom:12px">
          ${chip('', 'Todas')}${chip('strength', 'Fuerza')}${chip('timer', 'Timer')}
        </div>
        <div class="stack">
          ${groups.length ? groups.map(g => sessionCard(g, st)).join('') : `
            <div class="empty">Aún no hay sesiones${h.type || h.exerciseId ? ' con este filtro' : ''}.
              <br><a class="btn primary" href="#entrenar">Empezar a entrenar</a></div>`}
          ${hasMore ? `<button class="btn block" data-act="moreSessions">Cargar más</button>` : ''}
        </div>
      </section>`;
  }

  /** ⚑ SUPOSICIÓN 1: agrupa sesiones de una misma rutina guardadas juntas. */
  function groupSessions(list) {
    const groups = [];
    list.forEach(s => {
      const last = groups[groups.length - 1];
      if (last && s.routineId && last.routineId === s.routineId && last.date === s.date) last.items.push(s);
      else groups.push({ date: s.date, routineId: s.routineId, routineName: s.routineName, items: [s] });
    });
    return groups;
  }

  function sessionCard(g, st) {
    const u = unitOf(st);
    const types = [...new Set(g.items.map(s => s.type))];
    const dur = Math.max(0, ...g.items.map(s => s.durationSec || 0));
    let sets = 0, timers = 0;
    g.items.forEach(s => {
      if (s.type === 'timer') timers++;
      (s.exercises || []).forEach(e => { sets += (e.sets || []).filter(x => x.done !== false).length; });
    });
    const title = g.routineName || (types[0] === 'timer' ? 'Timer' : 'Sesión');
    const summary = [sets ? `${sets} series` : '', timers ? `${timers} timer${timers > 1 ? 's' : ''}` : '', fmtDur(dur)].filter(Boolean).join(' · ');

    const body = g.items.map(s => {
      if (s.type === 'timer') {
        const c = s.timerConfig || {};
        return `<div class="blk"><h4>⏱ ${esc(s.notes || 'Timer')}</h4>
          <p class="small muted">${c.reps}× ${c.workSec}s trabajo / ${c.restSec}s descanso · ${c.rounds} ronda${c.rounds > 1 ? 's' : ''}${s.durationSec ? ' · ' + fmtClock(s.durationSec) : ''}</p></div>`;
      }
      const ex = (s.exercises || []).map(e => {
        const chips = (e.sets || []).map(x => {
          const w = e.loadMode === 'bodyweight_plus'
            ? (x.weight > 0 ? `PC+${fmtNum(x.weight)}` : 'PC')
            : `${fmtNum(x.weight)}`;
          return `<span class="set-chip num ${x.done === false ? 'skip' : ''}">${esc(x.reps)}×${esc(w)}${x.type === 'warmup' ? ' <span class="muted">cal.</span>' : ''}</span>`;
        }).join('');
        return `<div class="blk"><h4>${esc(e.exerciseName)} <span class="muted small">(${u})</span></h4><div class="sets">${chips || '<span class="muted small">sin series</span>'}</div></div>`;
      }).join('');
      return ex + (s.notes ? `<p class="small muted">📝 ${esc(s.notes)}</p>` : '');
    }).join('');

    return `
      <details class="card session">
        <summary>
          <span class="card-title">${esc(title)}</span>
          <span class="row">${types.map(t => `<span class="badge ${t}">${t === 'timer' ? 'Timer' : 'Fuerza'}</span>`).join('')}</span>
          <span class="small muted">${esc(fmtDate(g.date))}</span>
          <span class="small muted num" style="text-align:right">${esc(summary)}</span>
        </summary>
        <div class="body">${body}</div>
      </details>`;
  }

  ACTIONS.filterType = el => { ui.home.type = el.dataset.val; ui.home.pages = 1; render(); };
  ACTIONS.filterExercise = el => {
    ui.home.exerciseId = ui.home.exerciseId === el.dataset.id ? '' : el.dataset.id;
    ui.home.pages = 1;
    render();
  };
  ACTIONS.moreSessions = () => { ui.home.pages++; render(); };
  ACTIONS.goExercises = () => { ui.lib.tab = 'exercises'; ui.lib.editing = null; location.hash = '#rutinas'; render(); };

  // ═══════════════════════════════════════════════════════════
  // 2. ENTRENAR — elegir rutina y ejecutarla bloque a bloque
  // ═══════════════════════════════════════════════════════════

  function renderTrain(root) {
    if (ui.run) return renderRun(root);
    const st = S.getState();
    const exById = Object.fromEntries(st.exercises.map(e => [e.id, e]));
    const routines = S.listRoutines();

    if (!routines.length) {
      root.innerHTML = `<div class="empty">No tienes rutinas todavía.<br><a class="btn primary" href="#rutinas" data-act="newRoutineFromTrain">Crear una rutina</a></div>`;
      return;
    }

    root.innerHTML = `
      <p class="muted small" style="margin-bottom:12px">Elige una rutina para empezar.</p>
      <div class="stack">
        ${routines.map(r => {
          const timerSec = r.blocks.filter(b => b.kind === 'timer').reduce((a, b) => a + S.timerTotalSec(b.timerConfig), 0);
          const nSets = r.blocks.filter(b => b.kind === 'strength').reduce((a, b) => a + b.sets.length, 0);
          return `
          <div class="card routine-pick">
            <div class="list-item">
              <div class="main">
                <div class="card-title">${esc(r.name)}</div>
                <div class="small muted">${r.blocks.length} bloque${r.blocks.length > 1 ? 's' : ''}${nSets ? ` · ${nSets} series` : ''}${timerSec ? ` · ${fmtClock(timerSec)} de timer` : ''}</div>
              </div>
              <button class="btn primary" data-act="startRun" data-id="${esc(r.id)}">Empezar</button>
            </div>
            <div class="blocks">
              ${r.blocks.map(b => b.kind === 'timer'
                ? `<span class="badge timer">⏱ ${esc(b.label || 'Timer')}</span>`
                : `<span class="badge strength">${esc(exById[b.exerciseId] ? exById[b.exerciseId].name : '?')} ×${b.sets.length}</span>`).join('')}
            </div>
            ${r.notes ? `<p class="small muted" style="margin-top:6px">${esc(r.notes)}</p>` : ''}
          </div>`;
        }).join('')}
      </div>`;
  }

  ACTIONS.newRoutineFromTrain = () => { ui.lib.tab = 'routines'; startRoutineEditor(null); location.hash = '#rutinas'; };

  ACTIONS.startRun = el => {
    const st = S.getState();
    const r = S.getRoutine(el.dataset.id);
    if (!r) return toast('Rutina no encontrada', true);
    const bw = bwOf(st);
    const blocks = r.blocks.map(b => {
      if (b.kind === 'timer') {
        return { kind: 'timer', label: b.label || 'Timer', timerConfig: b.timerConfig, timer: newTimer(b.timerConfig) };
      }
      const ex = st.exercises.find(e => e.id === b.exerciseId);
      return {
        kind: 'strength',
        exerciseId: b.exerciseId,
        exerciseName: ex ? ex.name : '?',
        loadMode: ex ? ex.loadMode : 'absolute',
        prUsed: ex ? ex.pr : null,
        bodyWeightUsed: bw,
        sets: b.sets.map(s => {
          const L = ex ? S.computeLoad(ex, s.percent, st) : { external: 0, total: 0 };
          return { type: s.type, percent: s.percent, targetReps: s.reps, restSec: s.restSec,
                   reps: s.reps, weight: L.external, targetWeight: L.external, done: false };
        })
      };
    });
    ui.run = { routineId: r.id, routineName: r.name, startedAt: Date.now(), idx: 0, blocks, rest: null };
    startTicker();
    render();
  };

  function renderRun(root) {
    const run = ui.run;
    const st = S.getState();
    const u = unitOf(st);
    const b = run.blocks[run.idx];
    const isLast = run.idx === run.blocks.length - 1;

    document.getElementById('topbar-extra').innerHTML =
      `<button class="btn sm danger" data-act="discardRun">Descartar</button>`;

    const dots = run.blocks.map((x, i) => {
      const done = x.kind === 'timer' ? x.timer.completed : x.sets.length && x.sets.every(s => s.done);
      return `<button class="${x.kind} ${done ? 'done' : ''} ${i === run.idx ? 'current' : ''}" data-act="gotoBlock" data-i="${i}" aria-label="Bloque ${i + 1}"></button>`;
    }).join('');

    root.innerHTML = `
      <div class="run-head">
        <span class="small muted">Bloque ${run.idx + 1} de ${run.blocks.length}</span>
        <span class="spacer"></span>
        <span class="clock num" id="run-clock">${fmtClock((Date.now() - run.startedAt) / 1000)}</span>
      </div>
      <div class="progress-dots">${dots}</div>
      <div id="rest-banner"></div>
      ${b.kind === 'strength' ? strengthRunCard(b, run.idx, st, u) : timerRunCard(b, st)}
      <div class="run-nav">
        <button class="btn" data-act="prevBlock" ${run.idx === 0 ? 'disabled' : ''}>← Anterior</button>
        ${isLast
          ? `<button class="btn primary" data-act="finishRun">Terminar ✓</button>`
          : `<button class="btn primary" data-act="nextBlock">Siguiente →</button>`}
      </div>
      ${!isLast ? `<button class="btn ghost block" style="margin-top:8px" data-act="finishRun">Terminar ahora</button>` : ''}`;
    tick();
  }

  function strengthRunCard(b, bi, st, u) {
    const bw = b.bodyWeightUsed;
    const isBw = b.loadMode === 'bodyweight_plus';
    const prTxt = isBw
      ? `PR lastre +${fmtNum(b.prUsed)} ${u} · PC ${fmtNum(bw)} ${u}`
      : `PR ${fmtNum(b.prUsed)} ${u}`;
    const rows = b.sets.map((s, si) => {
      const target = isBw
        ? (s.targetWeight > 0 ? `PC + ${fmtNum(s.targetWeight)}` : 'Solo PC')
        : `${fmtNum(s.targetWeight)} ${u}`;
      return `
        <div class="log-row ${s.done ? 'done' : ''}">
          <span class="idx">${si + 1}</span>
          <span class="target"><b class="num">${esc(target)}</b><span>${fmtNum(s.percent)}% · ${s.targetReps} reps${s.type === 'warmup' ? ' · cal.' : ''}</span></span>
          <input class="input sm num" type="number" inputmode="numeric" min="0" value="${esc(s.reps)}" data-input="logReps" data-b="${bi}" data-s="${si}" aria-label="Reps serie ${si + 1}">
          <input class="input sm num" type="number" inputmode="decimal" min="0" step="any" value="${esc(s.weight)}" data-input="logWeight" data-b="${bi}" data-s="${si}" aria-label="${isBw ? 'Lastre' : 'Peso'} serie ${si + 1}">
          <button class="check" data-act="toggleSet" data-b="${bi}" data-s="${si}" aria-pressed="${s.done}" aria-label="Serie ${si + 1} hecha">✓</button>
        </div>`;
    }).join('');
    return `
      <div class="card">
        <div class="row"><h2 style="font-size:1.2rem">${esc(b.exerciseName)}</h2><span class="spacer"></span>${isBw ? '<span class="badge bw">PC + lastre</span>' : ''}</div>
        <p class="small muted">${esc(prTxt)}</p>
        <div class="log-table">
          <div class="log-row header"><span>#</span><span>Objetivo</span><span>Reps</span><span>${isBw ? 'Lastre' : u}</span><span></span></div>
          ${rows}
        </div>
        <button class="btn sm ghost" style="margin-top:10px" data-act="addRunSet" data-b="${bi}">+ Serie extra</button>
      </div>`;
  }

  ACTIONS.logReps = el => { const s = ui.run.blocks[el.dataset.b].sets[el.dataset.s]; s.reps = parseIntSafe(el.value); };
  ACTIONS.logWeight = el => { const s = ui.run.blocks[el.dataset.b].sets[el.dataset.s]; s.weight = parseNum(el.value); };
  ACTIONS.toggleSet = el => {
    const s = ui.run.blocks[el.dataset.b].sets[el.dataset.s];
    s.done = !s.done;
    if (s.done && s.restSec > 0) ui.run.rest = { endsAt: Date.now() + s.restSec * 1000, total: s.restSec };
    if (navigator.vibrate) navigator.vibrate(15);
    render();
  };
  ACTIONS.addRunSet = el => {
    const b = ui.run.blocks[el.dataset.b];
    const last = b.sets[b.sets.length - 1];
    b.sets.push(Object.assign({}, last, { done: false }));
    render();
  };
  ACTIONS.skipRest = () => { ui.run.rest = null; tick(); };
  ACTIONS.gotoBlock = el => { ui.run.idx = +el.dataset.i; render(); };
  ACTIONS.prevBlock = () => { if (ui.run.idx > 0) { ui.run.idx--; render(); } };
  ACTIONS.nextBlock = () => { if (ui.run.idx < ui.run.blocks.length - 1) { ui.run.idx++; render(); } };

  ACTIONS.discardRun = async () => {
    const ok = await modal({ title: '¿Descartar entrenamiento?', message: 'No se guardará nada de esta sesión.', okLabel: 'Descartar', danger: true });
    if (!ok) return;
    stopRun();
    render();
  };

  function stopRun() {
    ui.run = null;
    stopTicker();
    releaseWakeLock();
  }

  ACTIONS.finishRun = async () => {
    const run = ui.run;
    const st = S.getState();
    const u = unitOf(st);
    // Pausar cualquier timer en marcha
    run.blocks.forEach(b => { if (b.kind === 'timer' && b.timer.status === 'running') pauseTimer(b.timer); });

    const strength = run.blocks.filter(b => b.kind === 'strength');
    const withDone = strength.filter(b => b.sets.some(s => s.done));
    const timersDone = run.blocks.filter(b => b.kind === 'timer' && b.timer.completed);
    const nDone = withDone.reduce((a, b) => a + b.sets.filter(s => s.done).length, 0);

    if (!nDone && !timersDone.length) {
      const ok = await modal({ title: 'Nada que guardar', message: 'No marcaste ninguna serie ni completaste ningún timer. ¿Descartar el entrenamiento?', okLabel: 'Descartar', danger: true, cancelLabel: 'Seguir' });
      if (ok) { stopRun(); render(); }
      return;
    }

    // ⚑ SUPOSICIÓN 5: propuesta de nuevos PR
    const prCands = [];
    withDone.forEach(b => {
      const best = b.sets.filter(s => s.done && Number.isFinite(s.weight)).sort((x, y) => y.weight - x.weight)[0];
      const ex = st.exercises.find(e => e.id === b.exerciseId);
      if (best && ex && best.weight > ex.pr) prCands.push({ ex, weight: best.weight, reps: best.reps });
    });

    const html = `
      <p class="muted">${nDone ? `${nDone} series hechas` : ''}${nDone && timersDone.length ? ' · ' : ''}${timersDone.length ? `${timersDone.length} timer(s) completado(s)` : ''} · ${fmtClock((Date.now() - run.startedAt) / 1000)}</p>
      ${prCands.length ? `<div class="stack"><span class="label">¿Actualizar PR?</span>
        ${prCands.map((c, i) => `<label class="row small"><input type="checkbox" data-pr="${i}" checked>
          <span>${esc(c.ex.name)}: ${c.ex.loadMode === 'bodyweight_plus' ? 'lastre ' : ''}${fmtNum(c.ex.pr)} → <b>${fmtNum(c.weight)} ${u}</b> <span class="muted">(${c.reps} reps)</span></span></label>`).join('')}
      </div>` : ''}
      <label class="field"><span>Notas (opcional)</span><textarea class="input" rows="2" maxlength="500" data-notes></textarea></label>`;

    const res = await modal({ title: 'Guardar sesión', html, okLabel: 'Guardar' });
    if (!res) return;
    const notes = res.querySelector('[data-notes]').value.trim();
    const acceptPR = prCands.filter((_, i) => res.querySelector(`[data-pr="${i}"]`).checked);

    const date = new Date().toISOString();
    const durationSec = Math.round((Date.now() - run.startedAt) / 1000);
    const toSave = [];

    if (withDone.length) {
      toSave.push({
        type: 'strength', source: 'manual', date, durationSec, notes,
        routineId: run.routineId, routineName: run.routineName,
        exercises: withDone.map(b => ({
          exerciseId: b.exerciseId, exerciseName: b.exerciseName, loadMode: b.loadMode,
          prUsed: b.prUsed, bodyWeightUsed: b.bodyWeightUsed,
          // ⚑ SUPOSICIÓN 2: forma de cada serie registrada
          sets: b.sets.map(s => ({
            type: s.type, percent: s.percent, targetReps: s.targetReps,
            reps: Number.isFinite(s.reps) ? s.reps : 0,
            weight: Number.isFinite(s.weight) ? s.weight : 0,
            total: (Number.isFinite(s.weight) ? s.weight : 0) + (b.loadMode === 'bodyweight_plus' ? b.bodyWeightUsed : 0),
            done: !!s.done
          }))
        }))
      });
    }
    // ⚑ SUPOSICIÓN 1 y 6: una sesión 'timer' por bloque completado
    timersDone.forEach(b => toSave.push({
      type: 'timer', source: 'timer', date,
      durationSec: Math.round(b.timer.activeMs / 1000),
      routineId: run.routineId, routineName: run.routineName,
      timerConfig: b.timerConfig,
      notes: b.label + (withDone.length ? '' : (notes ? ' — ' + notes : ''))
    }));

    // Guardar en orden inverso para que, al quedar "más reciente primero", el
    // bloque de fuerza aparezca antes que los timers dentro del grupo.
    let failed = false;
    for (const s of toSave.slice().reverse()) {
      if (!attempt(() => S.addSession(s)).ok) { failed = true; break; }
    }
    if (failed) return; // el entrenamiento sigue en memoria para reintentar
    acceptPR.forEach(c => attempt(() => S.updatePR(c.ex.id, c.weight, date)));

    stopRun();
    toast(acceptPR.length ? '¡Sesión guardada y PR actualizado! 🏆' : 'Sesión guardada ✓');
    ui.home = { type: '', exerciseId: '', pages: 1 };
    location.hash = '#inicio';
    render();
  };

  // ── Timer por intervalos ─────────────────────────────────────

  const PHASE_LABEL = { prep: 'Prepárate', work: 'Trabajo', rest: 'Descanso', roundRest: 'Descanso entre rondas', done: '¡Hecho!' };

  function buildPhases(c) {
    const p = [];
    if (c.prepSec > 0) p.push({ k: 'prep', sec: c.prepSec, round: 1, rep: 0 });
    for (let r = 1; r <= c.rounds; r++) {
      for (let i = 1; i <= c.reps; i++) {
        p.push({ k: 'work', sec: c.workSec, round: r, rep: i });
        if (i < c.reps && c.restSec > 0) p.push({ k: 'rest', sec: c.restSec, round: r, rep: i });
      }
      if (r < c.rounds && c.restBetweenRoundsSec > 0) p.push({ k: 'roundRest', sec: c.restBetweenRoundsSec, round: r, rep: c.reps });
    }
    return p;
  }

  function newTimer(cfg) {
    return { phases: buildPhases(cfg), status: 'idle', idx: 0, phaseMs: 0, activeMs: 0, lastTs: 0, lastBeep: null, completed: false };
  }

  function timerRunCard(b, st) {
    const c = b.timerConfig;
    const t = b.timer;
    const total = S.timerTotalSec(c);
    return `
      <div class="card">
        <div class="row"><h2 style="font-size:1.2rem">⏱ ${esc(b.label)}</h2><span class="spacer"></span><span class="badge timer">${fmtClock(total)}</span></div>
        <p class="small muted">${c.reps}× ${c.workSec}s / ${c.restSec}s · ${c.rounds} ronda${c.rounds > 1 ? 's' : ''}${c.rounds > 1 ? ` · ${c.restBetweenRoundsSec}s entre rondas` : ''}${c.prepSec ? ` · ${c.prepSec}s prep.` : ''}</p>
        <div class="timer-face" id="timer-face" data-phase="idle">
          <div class="phase" id="tf-phase">Listo</div>
          <div class="big" id="tf-time">0:00</div>
          <div class="meta"><span id="tf-round"></span><span id="tf-rep"></span></div>
          <div class="bar"><i id="tf-bar"></i></div>
        </div>
        <div class="timer-controls">
          <button class="btn" data-act="timerReset">↺</button>
          <button class="btn primary lg" data-act="timerToggle" id="tf-toggle">${t.status === 'running' ? 'Pausa' : t.status === 'paused' ? 'Seguir' : t.completed ? 'Repetir' : 'Iniciar'}</button>
          <button class="btn" data-act="timerSkip" ${t.completed ? 'disabled' : ''}>⏭</button>
        </div>
      </div>`;
  }

  function currentTimerBlock() {
    const b = ui.run && ui.run.blocks[ui.run.idx];
    return b && b.kind === 'timer' ? b : null;
  }

  function pauseTimer(t) { advanceTimer(t); t.status = 'paused'; releaseWakeLock(); }

  ACTIONS.timerToggle = () => {
    const b = currentTimerBlock(); if (!b) return;
    const t = b.timer;
    ensureAudio();
    if (t.status === 'running') pauseTimer(t);
    else {
      if (t.completed || t.status === 'done') Object.assign(t, newTimer(b.timerConfig));
      // Pausar otros timers en marcha
      ui.run.blocks.forEach(x => { if (x !== b && x.kind === 'timer' && x.timer.status === 'running') pauseTimer(x.timer); });
      t.status = 'running';
      t.lastTs = Date.now();
      if (t.idx === 0 && t.phaseMs === 0) beep(880, 250);
      requestWakeLock();
    }
    render();
  };
  ACTIONS.timerReset = () => {
    const b = currentTimerBlock(); if (!b) return;
    b.timer = newTimer(b.timerConfig);
    releaseWakeLock();
    render();
  };
  ACTIONS.timerSkip = () => {
    const b = currentTimerBlock(); if (!b) return;
    const t = b.timer;
    advanceTimer(t);
    t.phaseMs = 0;
    t.idx++;
    if (t.idx >= t.phases.length) completeTimer(t); else beep(880, 200);
    render();
  };

  function completeTimer(t) {
    t.status = 'done';
    t.completed = true;
    t.idx = t.phases.length;
    beep(1320, 500);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    releaseWakeLock();
  }

  /** Avanza el reloj de un timer según el tiempo real transcurrido. */
  function advanceTimer(t) {
    if (t.status !== 'running') return;
    const now = Date.now();
    const dt = now - t.lastTs;
    t.lastTs = now;
    t.phaseMs += dt;
    t.activeMs += dt;
    while (t.idx < t.phases.length && t.phaseMs >= t.phases[t.idx].sec * 1000) {
      t.phaseMs -= t.phases[t.idx].sec * 1000;
      t.idx++;
      if (t.idx >= t.phases.length) { completeTimer(t); return true; }
      beep(t.phases[t.idx].k === 'work' ? 880 : 660, 300);
      if (navigator.vibrate) navigator.vibrate(120);
    }
    // Pitidos de cuenta atrás (3, 2, 1)
    const ph = t.phases[t.idx];
    const remain = Math.ceil(ph.sec - t.phaseMs / 1000);
    const key = t.idx + ':' + remain;
    if (remain <= 3 && remain > 0 && t.lastBeep !== key) { t.lastBeep = key; beep(520, 90); }
    return false;
  }

  function paintTimer(b) {
    const face = document.getElementById('timer-face');
    if (!face) return;
    const t = b.timer;
    const st = S.getState();
    const ms = !!(st.settings && st.settings.showMilliseconds);
    if (t.completed || t.idx >= t.phases.length) {
      face.dataset.phase = 'done';
      setText('tf-phase', PHASE_LABEL.done);
      setText('tf-time', fmtClock(t.activeMs / 1000));
      setText('tf-round', 'Completado');
      setText('tf-rep', '');
      document.getElementById('tf-bar').style.width = '100%';
      return;
    }
    const ph = t.phases[t.idx];
    const remainMs = Math.max(0, ph.sec * 1000 - t.phaseMs);
    face.dataset.phase = t.status === 'idle' ? 'idle' : ph.k;
    setText('tf-phase', t.status === 'idle' ? 'Listo' : (t.status === 'paused' ? 'En pausa · ' : '') + PHASE_LABEL[ph.k]);
    setText('tf-time', ms ? fmtClock(remainMs / 1000) + '.' + Math.floor((remainMs % 1000) / 100) : fmtClock(Math.ceil(remainMs / 1000)));
    setText('tf-round', `Ronda ${ph.round}/${b.timerConfig.rounds}`);
    setText('tf-rep', ph.k === 'prep' ? '' : `Rep ${ph.rep}/${b.timerConfig.reps}`);
    document.getElementById('tf-bar').style.width = (100 * t.phaseMs / (ph.sec * 1000)).toFixed(1) + '%';
  }

  function setText(id, txt) { const el = document.getElementById(id); if (el && el.textContent !== txt) el.textContent = txt; }

  // ── Ticker global (reloj de sesión, descanso, timers) ────────

  let tickHandle = null;
  function startTicker() { if (!tickHandle) tickHandle = setInterval(tick, 100); }
  function stopTicker() { clearInterval(tickHandle); tickHandle = null; }

  function tick() {
    const run = ui.run;
    if (!run) return;
    let needRender = false;
    run.blocks.forEach(b => {
      if (b.kind === 'timer' && b.timer.status === 'running') {
        if (advanceTimer(b.timer)) needRender = needRender || b === run.blocks[run.idx];
      }
    });
    if (needRender && currentRoute() === 'entrenar') return render();

    setText('run-clock', fmtClock((Date.now() - run.startedAt) / 1000));

    const banner = document.getElementById('rest-banner');
    if (banner) {
      if (run.rest) {
        const left = Math.ceil((run.rest.endsAt - Date.now()) / 1000);
        if (left <= 0) {
          run.rest = null; banner.innerHTML = '';
          beep(880, 300); if (navigator.vibrate) navigator.vibrate([150, 80, 150]);
          toast('¡Descanso terminado!');
        } else {
          const txt = fmtClock(left);
          if (!banner.firstElementChild) {
            banner.innerHTML = `<div class="card row" style="margin-bottom:12px;border-color:var(--rest)">
              <span class="badge timer">Descanso</span><b class="num" id="rest-left" style="font-size:1.3rem">${txt}</b>
              <span class="spacer"></span><button class="btn sm" data-act="skipRest">Saltar</button></div>`;
          } else setText('rest-left', txt);
        }
      } else if (banner.firstElementChild) banner.innerHTML = '';
    }

    const tb = currentTimerBlock();
    if (tb) paintTimer(tb);
  }

  // ── Sonido y pantalla encendida ──────────────────────────────

  let audioCtx = null;
  function ensureAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (_) { audioCtx = null; }
  }
  function beep(freq, ms) {
    if (!audioCtx) return;
    try {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = freq; o.type = 'sine';
      g.gain.setValueAtTime(0.25, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + ms / 1000);
      o.connect(g).connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + ms / 1000);
    } catch (_) { /* sin audio */ }
  }
  let wakeLock = null;
  async function requestWakeLock() {
    try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (_) { wakeLock = null; }
  }
  function releaseWakeLock() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }

  // ═══════════════════════════════════════════════════════════
  // 3. RUTINAS Y EJERCICIOS — CRUD
  // ═══════════════════════════════════════════════════════════

  function renderLibrary(root) {
    const L = ui.lib;
    if (L.editing) return L.editing.kind === 'routine' ? renderRoutineEditor(root) : renderExerciseEditor(root);
    const st = S.getState();
    const seg = `
      <div class="segmented" role="tablist">
        <button class="${L.tab === 'routines' ? 'active' : ''}" data-act="libTab" data-val="routines" role="tab">Rutinas</button>
        <button class="${L.tab === 'exercises' ? 'active' : ''}" data-act="libTab" data-val="exercises" role="tab">Ejercicios</button>
      </div>`;
    root.innerHTML = seg + (L.tab === 'routines' ? routinesList(st) : exercisesList(st));
  }

  ACTIONS.libTab = el => { ui.lib.tab = el.dataset.val; render(); };

  function routinesList(st) {
    const exById = Object.fromEntries(st.exercises.map(e => [e.id, e]));
    const list = st.routines;
    return `
      <div class="section-head"><span class="muted small">${list.length} rutina${list.length === 1 ? '' : 's'}</span>
        <button class="btn sm primary" data-act="newRoutine">+ Nueva rutina</button></div>
      <div class="stack">
        ${list.length ? list.map(r => `
          <div class="card">
            <div class="list-item">
              <div class="main">
                <div class="card-title">${esc(r.name)}</div>
                <div class="small muted">${r.blocks.map(b => b.kind === 'timer' ? '⏱ ' + esc(b.label || 'Timer') : esc(exById[b.exerciseId] ? exById[b.exerciseId].name : '?')).join(' · ')}</div>
              </div>
            </div>
            <div class="row" style="margin-top:10px">
              <button class="btn sm" data-act="editRoutine" data-id="${esc(r.id)}">Editar</button>
              <button class="btn sm" data-act="dupRoutine" data-id="${esc(r.id)}">Duplicar</button>
              <span class="spacer"></span>
              <button class="btn sm danger" data-act="delRoutine" data-id="${esc(r.id)}">Borrar</button>
            </div>
          </div>`).join('') : `<div class="empty">Crea tu primera rutina: mezcla bloques de fuerza y de timer en el orden que quieras.<br><button class="btn primary" data-act="newRoutine">+ Nueva rutina</button></div>`}
      </div>`;
  }

  function exercisesList(st) {
    return `
      <div class="section-head"><span class="muted small">${st.exercises.length} ejercicio${st.exercises.length === 1 ? '' : 's'}</span>
        <button class="btn sm primary" data-act="newExercise">+ Nuevo ejercicio</button></div>
      <div class="stack">
        ${st.exercises.map(ex => {
          const p = prLabel(ex, st);
          return `
          <div class="card list-item">
            <div class="main">
              <div class="row"><span class="card-title">${esc(ex.name)}</span></div>
              <div class="row small muted" style="margin-top:2px">${modeBadge(ex)} <span class="num">PR ${esc(p.main)}</span></div>
            </div>
            <button class="btn sm" data-act="editExercise" data-id="${esc(ex.id)}">Editar</button>
            <button class="btn sm icon danger" data-act="delExercise" data-id="${esc(ex.id)}" aria-label="Borrar ${esc(ex.name)}">✕</button>
          </div>`;
        }).join('') || '<div class="empty">Sin ejercicios.</div>'}
      </div>`;
  }

  // ── Ejercicios ───────────────────────────────────────────────

  ACTIONS.newExercise = () => {
    ui.lib.editing = { kind: 'exercise', id: null, draft: { name: '', loadMode: 'absolute', pr: 0 }, dirty: false };
    render();
  };
  ACTIONS.editExercise = el => {
    const ex = S.getExercise(el.dataset.id);
    if (!ex) return;
    ui.lib.editing = { kind: 'exercise', id: ex.id, draft: { name: ex.name, loadMode: ex.loadMode, pr: ex.pr }, original: ex, dirty: false };
    render();
  };

  function renderExerciseEditor(root) {
    const E = ui.lib.editing, d = E.draft;
    const st = S.getState();
    const u = unitOf(st);
    const isBw = d.loadMode === 'bodyweight_plus';
    document.getElementById('view-title').textContent = E.id ? 'Editar ejercicio' : 'Nuevo ejercicio';
    root.innerHTML = `
      <div class="stack">
        <label class="field"><span>Nombre</span>
          <input class="input" maxlength="60" value="${esc(d.name)}" data-input="exField" data-k="name" placeholder="Ej. Sentadilla" autocomplete="off"></label>
        <div class="field"><span>Tipo de carga</span>
          <div class="radio-cards">
            <label><input type="radio" name="lm" value="absolute" data-change="exMode" ${!isBw ? 'checked' : ''}><b>Absoluto</b>% del PR. Ej. sentadilla.</label>
            <label><input type="radio" name="lm" value="bodyweight_plus" data-change="exMode" ${isBw ? 'checked' : ''}><b>PC + lastre</b>% de (PR lastre + peso corporal). Ej. dominadas.</label>
          </div>
        </div>
        <label class="field"><span>${isBw ? 'PR de lastre' : 'PR'} (1RM)</span>
          <div class="input-unit"><input class="input num" type="number" inputmode="decimal" min="0" step="any" value="${esc(d.pr)}" data-input="exField" data-k="pr"><em>${u}</em></div>
          <span class="help" id="ex-help">${exHelp(d, st)}</span></label>
        <div class="row" style="margin-top:8px">
          <button class="btn ghost" data-act="cancelEdit">Cancelar</button><span class="spacer"></span>
          <button class="btn primary" data-act="saveExercise">Guardar</button>
        </div>
      </div>`;
  }

  function exHelp(d, st) {
    const u = unitOf(st), bw = bwOf(st), pr = parseNum(d.pr);
    if (d.loadMode !== 'bodyweight_plus') return Number.isFinite(pr) ? `Ej.: 80% → ${loadLabel({ loadMode: 'absolute', pr }, 80, st)}` : '';
    if (!Number.isFinite(pr)) return '';
    return `Base = ${fmtNum(pr)} + ${fmtNum(bw)} (peso corporal) = ${fmtNum(pr + bw)} ${u}. Ej.: 80% → ${loadLabel({ loadMode: 'bodyweight_plus', pr }, 80, st)}`;
  }

  ACTIONS.exField = el => {
    const E = ui.lib.editing;
    E.draft[el.dataset.k] = el.dataset.k === 'pr' ? parseNum(el.value) : el.value;
    E.dirty = true;
    const h = document.getElementById('ex-help'); if (h) h.textContent = exHelp(E.draft, S.getState());
  };
  ACTIONS.exMode = el => { const E = ui.lib.editing; E.draft.loadMode = el.value; E.dirty = true; render(); };

  ACTIONS.saveExercise = () => {
    const E = ui.lib.editing, d = E.draft;
    const pr = parseNum(d.pr);
    if (!d.name.trim()) return toast('Pon un nombre', true);
    if (!Number.isFinite(pr) || pr < 0) return toast('El PR debe ser un número ≥ 0', true);
    if (!E.id) {
      const r = attempt(() => S.createExercise({ name: d.name, loadMode: d.loadMode, pr, prDate: pr > 0 ? new Date().toISOString() : null }));
      if (!r.ok) return;
    } else {
      const r = attempt(() => S.updateExercise(E.id, { name: d.name, loadMode: d.loadMode }));
      if (!r.ok) return;
      // El PR se cambia con updatePR para que registre prDate
      if (pr !== E.original.pr && !attempt(() => S.updatePR(E.id, pr)).ok) return;
    }
    ui.lib.editing = null;
    ui.lib.tab = 'exercises';
    toast('Ejercicio guardado');
    render();
  };

  ACTIONS.delExercise = async el => {
    const id = el.dataset.id;
    const st = S.getState();
    const ex = st.exercises.find(e => e.id === id);
    if (!ex) return;
    const users = st.routines.filter(r => r.blocks.some(b => b.kind === 'strength' && b.exerciseId === id));
    const empties = users.filter(r => r.blocks.every(b => b.kind === 'strength' && b.exerciseId === id));
    const message = users.length
      ? `Se usa en: ${users.map(r => r.name).join(', ')}. Se quitarán sus bloques de esas rutinas${empties.length ? ` y se borrarán las que queden vacías (${empties.map(r => r.name).join(', ')})` : ''}. El historial no se toca.`
      : 'El historial no se toca.';
    const ok = await modal({ title: `¿Borrar "${ex.name}"?`, message, okLabel: 'Borrar', danger: true });
    if (!ok) return;
    attempt(() => S.deleteExercise(id, { force: users.length > 0 }), 'Ejercicio borrado');
  };

  // ── Rutinas ──────────────────────────────────────────────────

  const newStrengthBlock = st => ({ kind: 'strength', exerciseId: st.exercises[0] ? st.exercises[0].id : '', sets: [Object.assign({}, S.SET_DEFAULTS, { reps: 5, percent: 75 })] });
  const newTimerBlock = () => ({ kind: 'timer', label: '', timerConfig: Object.assign({}, S.TIMER_DEFAULTS) });

  function startRoutineEditor(id) {
    const st = S.getState();
    const r = id ? S.getRoutine(id) : null;
    ui.lib.editing = {
      kind: 'routine', id: r ? r.id : null, dirty: false, errors: [],
      draft: r ? { name: r.name, notes: r.notes || '', blocks: r.blocks } : { name: '', notes: '', blocks: [newStrengthBlock(st)] }
    };
  }

  ACTIONS.newRoutine = () => { startRoutineEditor(null); render(); };
  ACTIONS.editRoutine = el => { startRoutineEditor(el.dataset.id); render(); };
  ACTIONS.dupRoutine = el => { attempt(() => S.duplicateRoutine(el.dataset.id), 'Rutina duplicada'); };
  ACTIONS.delRoutine = async el => {
    const r = S.getRoutine(el.dataset.id); if (!r) return;
    const ok = await modal({ title: `¿Borrar "${r.name}"?`, message: 'Las sesiones ya guardadas se conservan.', okLabel: 'Borrar', danger: true });
    if (ok) attempt(() => S.deleteRoutine(r.id), 'Rutina borrada');
  };

  function renderRoutineEditor(root) {
    const E = ui.lib.editing, d = E.draft;
    const st = S.getState();
    const u = unitOf(st);
    document.getElementById('view-title').textContent = E.id ? 'Editar rutina' : 'Nueva rutina';
    const exOpts = sel => st.exercises.map(ex => `<option value="${esc(ex.id)}" ${ex.id === sel ? 'selected' : ''}>${esc(ex.name)}${ex.loadMode === 'bodyweight_plus' ? ' (PC+)' : ''}</option>`).join('');
    const n = d.blocks.length;

    const blocks = d.blocks.map((b, bi) => {
      const head = `
        <div class="head">
          <span class="n">${bi + 1}</span>
          <span class="badge ${b.kind}">${b.kind === 'timer' ? 'Timer' : 'Fuerza'}</span>
          <span class="spacer"></span>
          <button class="btn sm icon ghost" data-act="moveBlock" data-b="${bi}" data-dir="-1" ${bi === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
          <button class="btn sm icon ghost" data-act="moveBlock" data-b="${bi}" data-dir="1" ${bi === n - 1 ? 'disabled' : ''} aria-label="Bajar">↓</button>
          <button class="btn sm icon danger" data-act="removeBlock" data-b="${bi}" aria-label="Quitar bloque">✕</button>
        </div>`;
      if (b.kind === 'timer') {
        const c = b.timerConfig;
        const f = (k, label) => `<label class="field"><span>${label}</span><input class="input sm num" type="number" inputmode="numeric" min="0" value="${esc(c[k])}" data-input="tcField" data-b="${bi}" data-k="${k}"></label>`;
        return `
          <div class="card block-edit timer">${head}
            <label class="field" style="margin-bottom:10px"><span>Nombre</span><input class="input" maxlength="60" placeholder="Ej. Tabata" value="${esc(b.label)}" data-input="blockLabel" data-b="${bi}"></label>
            <div class="grid-3">
              ${f('prepSec', 'Prep. (s)')}${f('workSec', 'Trabajo (s)')}${f('restSec', 'Descanso (s)')}
              ${f('reps', 'Reps')}${f('rounds', 'Rondas')}${f('restBetweenRoundsSec', 'Desc. rondas (s)')}
            </div>
            <p class="help" style="margin-top:8px">Duración total: <b class="num" data-total="${bi}">${timerTotalTxt(c)}</b></p>
          </div>`;
      }
      const ex = st.exercises.find(e => e.id === b.exerciseId);
      const rows = b.sets.map((s, si) => `
        <div class="set-row">
          <span class="idx">${si + 1}</span>
          <button class="btn sm ${s.type === 'warmup' ? '' : 'ghost'}" data-act="toggleSetType" data-b="${bi}" data-s="${si}" title="Calentamiento / trabajo">${s.type === 'warmup' ? 'Cal.' : 'Trab.'}</button>
          <input class="input sm num" type="number" inputmode="decimal" min="0" max="150" step="any" value="${esc(s.percent)}" data-input="setField" data-b="${bi}" data-s="${si}" data-k="percent" aria-label="Porcentaje">
          <input class="input sm num" type="number" inputmode="numeric" min="1" max="100" value="${esc(s.reps)}" data-input="setField" data-b="${bi}" data-s="${si}" data-k="reps" aria-label="Reps">
          <input class="input sm num" type="number" inputmode="numeric" min="0" max="3600" value="${esc(s.restSec)}" data-input="setField" data-b="${bi}" data-s="${si}" data-k="restSec" aria-label="Descanso en segundos">
          <button class="btn sm icon ghost" data-act="removeSet" data-b="${bi}" data-s="${si}" ${b.sets.length === 1 ? 'disabled' : ''} aria-label="Quitar serie">✕</button>
          <span class="preview num" data-preview="${bi}.${si}">${esc(loadLabel(ex, s.percent, st))}</span>
        </div>`).join('');
      return `
        <div class="card block-edit">${head}
          <label class="field" style="margin-bottom:10px"><span>Ejercicio</span>
            <select class="input" data-change="blockExercise" data-b="${bi}">${st.exercises.length ? exOpts(b.exerciseId) : '<option value="">— crea un ejercicio primero —</option>'}</select></label>
          <div class="set-rows">
            <div class="set-row header"><span></span><span>Tipo</span><span>%</span><span>Reps</span><span>Desc. s</span><span></span></div>
            ${rows}
          </div>
          <button class="btn sm ghost" style="margin-top:8px" data-act="addSet" data-b="${bi}" ${b.sets.length >= S.LIMITS.setsPerBlockMax ? 'disabled' : ''}>+ Serie</button>
        </div>`;
    }).join('');

    root.innerHTML = `
      <div class="stack">
        <label class="field"><span>Nombre</span><input class="input" maxlength="60" value="${esc(d.name)}" placeholder="Ej. Pierna + HIIT" data-input="rtField" data-k="name" autocomplete="off"></label>
        <label class="field"><span>Notas</span><textarea class="input" rows="2" maxlength="500" data-input="rtField" data-k="notes">${esc(d.notes)}</textarea></label>
        <div class="section-head" style="margin:8px 0 0"><h2>Bloques</h2><span class="small muted">${u} · % sobre PR</span></div>
        ${blocks || '<div class="empty">Añade al menos un bloque.</div>'}
        <div class="grid-2">
          <button class="btn" data-act="addBlock" data-kind="strength" ${n >= S.LIMITS.blocksPerRoutineMax ? 'disabled' : ''}>+ Fuerza</button>
          <button class="btn" data-act="addBlock" data-kind="timer" ${n >= S.LIMITS.blocksPerRoutineMax ? 'disabled' : ''}>+ Timer</button>
        </div>
        ${E.errors && E.errors.length ? `<div class="card" style="border-color:var(--danger)"><b>Revisa:</b><ul class="small" style="margin:6px 0 0;padding-left:18px">${E.errors.map(e => `<li>${esc(prettyPath(e))}</li>`).join('')}</ul></div>` : ''}
        <div class="row" style="margin-top:8px">
          <button class="btn ghost" data-act="cancelEdit">Cancelar</button><span class="spacer"></span>
          <button class="btn primary" data-act="saveRoutine">Guardar rutina</button>
        </div>
      </div>`;
  }

  function timerTotalTxt(c) {
    const ok = S.validateTimerConfig(c).ok;
    return ok ? fmtClock(S.timerTotalSec(c)) : '—';
  }

  const blk = el => ui.lib.editing.draft.blocks[+el.dataset.b];
  const touch = () => { ui.lib.editing.dirty = true; };

  ACTIONS.rtField = el => { ui.lib.editing.draft[el.dataset.k] = el.value; touch(); };
  ACTIONS.blockLabel = el => { blk(el).label = el.value; touch(); };
  ACTIONS.blockExercise = el => { blk(el).exerciseId = el.value; touch(); render(); };
  ACTIONS.tcField = el => {
    const b = blk(el);
    b.timerConfig[el.dataset.k] = parseIntSafe(el.value);
    touch();
    const t = app.querySelector(`[data-total="${el.dataset.b}"]`); if (t) t.textContent = timerTotalTxt(b.timerConfig);
  };
  ACTIONS.setField = el => {
    const b = blk(el), s = b.sets[+el.dataset.s], k = el.dataset.k;
    s[k] = k === 'percent' ? parseNum(el.value) : parseIntSafe(el.value);
    touch();
    if (k === 'percent') {
      const st = S.getState();
      const p = app.querySelector(`[data-preview="${el.dataset.b}.${el.dataset.s}"]`);
      if (p) p.textContent = loadLabel(st.exercises.find(e => e.id === b.exerciseId), s.percent, st);
    }
  };
  ACTIONS.toggleSetType = el => { const s = blk(el).sets[+el.dataset.s]; s.type = s.type === 'warmup' ? 'work' : 'warmup'; touch(); render(); };
  ACTIONS.addSet = el => { const b = blk(el); b.sets.push(Object.assign({}, b.sets[b.sets.length - 1] || S.SET_DEFAULTS)); touch(); render(); };
  ACTIONS.removeSet = el => { blk(el).sets.splice(+el.dataset.s, 1); touch(); render(); };
  ACTIONS.addBlock = el => {
    const d = ui.lib.editing.draft;
    d.blocks.push(el.dataset.kind === 'timer' ? newTimerBlock() : newStrengthBlock(S.getState()));
    touch(); render();
    requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }));
  };
  ACTIONS.removeBlock = el => { ui.lib.editing.draft.blocks.splice(+el.dataset.b, 1); touch(); render(); };
  ACTIONS.moveBlock = el => {
    const arr = ui.lib.editing.draft.blocks, i = +el.dataset.b, j = i + +el.dataset.dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    touch(); render();
  };

  ACTIONS.saveRoutine = () => {
    const E = ui.lib.editing, d = E.draft;
    const data = { name: d.name, notes: d.notes, blocks: d.blocks };
    // Validación previa con el validador de storage para mostrar los errores en el editor
    const v = S.validateRoutine(Object.assign({ id: E.id || 'tmp' }, data), S.getState());
    if (!v.ok) { E.errors = v.errors; render(); return toast('Hay campos por corregir', true); }
    const r = attempt(() => E.id ? S.updateRoutine(E.id, data) : S.createRoutine(data));
    if (!r.ok) { E.errors = r.error.errors || [r.error.message]; render(); return; }
    ui.lib.editing = null;
    ui.lib.tab = 'routines';
    toast('Rutina guardada');
    render();
  };

  ACTIONS.cancelEdit = async () => {
    if (ui.lib.editing && ui.lib.editing.dirty) {
      const ok = await modal({ title: '¿Descartar cambios?', okLabel: 'Descartar', danger: true, cancelLabel: 'Seguir editando' });
      if (!ok) return;
    }
    ui.lib.editing = null;
    render();
  };

  // ═══════════════════════════════════════════════════════════
  // 4. AJUSTES
  // ═══════════════════════════════════════════════════════════

  const ROUNDING_OPTS = [0.5, 1, 1.25, 2, 2.5, 5];

  function renderSettings(root) {
    const st = S.getState();
    const u = unitOf(st);
    const rnd = st.settings.rounding;
    const opts = ROUNDING_OPTS.includes(rnd) ? ROUNDING_OPTS : ROUNDING_OPTS.concat(rnd).sort((a, b) => a - b);
    root.innerHTML = `
      <section class="section stack">
        <h2>Perfil</h2>
        <div class="card stack">
          <label class="field"><span>Peso corporal</span>
            <div class="row">
              <div class="input-unit" style="flex:1"><input class="input num" id="bw" type="number" inputmode="decimal" min="1" step="any" value="${esc(bwOf(st))}"><em>${u}</em></div>
              <button class="btn primary" data-act="saveBw">Guardar</button>
            </div>
            <span class="help">Se usa en los ejercicios "PC + lastre".</span>
          </label>
          <div class="field"><span>Unidad</span>
            <div class="segmented" style="margin:0">
              <button class="${u === 'kg' ? 'active' : ''}" data-act="setUnit" data-val="kg">kg</button>
              <button class="${u === 'lb' ? 'active' : ''}" data-act="setUnit" data-val="lb">lb</button>
            </div>
            <span class="help">Sólo cambia la etiqueta; los valores guardados no se convierten.</span>
          </div>
          <label class="field"><span>Redondeo de carga</span>
            <select class="input" data-change="setRounding">
              ${opts.map(o => `<option value="${o}" ${o === rnd ? 'selected' : ''}>${fmtNum(o)} ${u}</option>`).join('')}
            </select>
            <span class="help">Incremento mínimo de discos o lastre.</span>
          </label>
          <label class="row"><input type="checkbox" data-change="setMs" ${st.settings.showMilliseconds ? 'checked' : ''}> <span>Mostrar décimas en el timer</span></label>
        </div>
      </section>

      <section class="section stack">
        <h2>Datos</h2>
        <div class="card stack">
          <div class="grid-2">
            <button class="btn" data-act="exportJson">Exportar JSON</button>
            <button class="btn" data-act="pickImport">Importar JSON</button>
          </div>
          <button class="btn sm ghost" data-act="copyJson">Copiar respaldo al portapapeles</button>
          <input type="file" id="import-file" accept="application/json,.json" class="hidden" data-change="importFile">
          <p class="help">${st.exercises.length} ejercicios · ${st.routines.length} rutinas · ${st.sessions.length} sesiones · último cambio ${esc(fmtDate(st.lastUpdated))}</p>
        </div>
      </section>

      <section class="section stack">
        <h2>Zona peligrosa</h2>
        <div class="card stack">
          <p class="small muted">Borra todas las sesiones, rutinas y ejercicios y vuelve a los valores de fábrica.</p>
          <button class="btn danger" data-act="resetAll">Restablecer todo</button>
        </div>
      </section>`;
  }

  ACTIONS.saveBw = () => {
    const v = parseNum(document.getElementById('bw').value);
    if (!Number.isFinite(v) || v <= 0) return toast('Introduce un peso válido', true);
    attempt(() => S.updateBodyWeight(v), 'Peso corporal guardado');
  };

  // ⚑ SUPOSICIÓN 3: no hay updateUnit en storage.js → saveState con userProfile.unit
  ACTIONS.setUnit = el => {
    const st = S.getState();
    if (st.userProfile.unit === el.dataset.val) return;
    st.userProfile.unit = el.dataset.val;
    attempt(() => S.saveState(st), `Unidad: ${el.dataset.val}`);
  };
  ACTIONS.setRounding = el => attempt(() => S.updateSettings({ rounding: parseNum(el.value) }), 'Redondeo actualizado');
  ACTIONS.setMs = el => attempt(() => S.updateSettings({ showMilliseconds: el.checked }));

  ACTIONS.exportJson = () => {
    const json = S.exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `entreno-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Respaldo exportado');
  };
  ACTIONS.copyJson = async () => {
    try { await navigator.clipboard.writeText(S.exportJSON()); toast('Copiado al portapapeles'); }
    catch (_) { toast('No se pudo copiar (el navegador lo bloquea)', true); }
  };
  ACTIONS.pickImport = () => document.getElementById('import-file').click();
  ACTIONS.importFile = async el => {
    const file = el.files && el.files[0];
    el.value = '';
    if (!file) return;
    const text = await file.text();
    const ok = await modal({ title: '¿Importar respaldo?', message: `"${file.name}" reemplazará TODOS los datos actuales. Exporta antes si quieres conservarlos.`, okLabel: 'Importar', danger: true });
    if (!ok) return;
    const res = S.importJSON(text);
    if (!res.ok) {
      await modal({ title: 'No se pudo importar', html: `<ul class="small" style="margin:0;padding-left:18px">${(res.errors || []).slice(0, 8).map(e => `<li>${esc(e)}</li>`).join('')}</ul>`, okLabel: 'Entendido', cancelLabel: false });
      return;
    }
    if (ui.run) stopRun();
    ui.lib.editing = null;
    toast('Datos importados ✓');
  };
  ACTIONS.resetAll = async () => {
    const ok = await modal({ title: '¿Restablecer todo?', message: 'Se borrarán sesiones, rutinas y ejercicios. No se puede deshacer.', okLabel: 'Borrar todo', danger: true, typeWord: 'BORRAR' });
    if (!ok) return;
    if (ui.run) stopRun();
    ui.lib.editing = null;
    ui.home = { type: '', exerciseId: '', pages: 1 };
    attempt(() => S.resetAll(), 'Datos restablecidos');
  };

  // ───────────────────────────────────────────────────────────
  // Arranque
  // ───────────────────────────────────────────────────────────
  if (!location.hash) history.replaceState(null, '', '#inicio');
  render();
})();
