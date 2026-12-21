/**
 * app.js v2 — Timer en una sola pantalla + config desplegable + editor de PRs
 */
(function () {
  'use strict';

  console.log('%c[MVP] app.js v2 cargado', 'color:#10b981;font-weight:700');

  if (!window.Storage) {
    document.body.innerHTML = '<p style="padding:24px;color:#f88">Error: storage.js no cargado.</p>';
    return;
  }

  const UI = {
    view: 'calculator',
    calc: { exerciseId: null, percent: 80 },
    history: { filter: 'all' },
    timerConfigOpen: false
  };

  const $ = (id) => document.getElementById(id);
  const pad2 = (n) => String(n).padStart(2, '0');
  const escapeHtml = (str) => String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function formatWeight(n) {
    if (n == null || isNaN(n)) return '—';
    return (n % 1 === 0 ? n.toString() : n.toFixed(1)) + ' kg';
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const time = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (sameDay) return `Hoy ${time}`;
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${time}`;
  }

  function formatDuration(sec) {
    if (sec == null) return '';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m === 0) return `${s}s`;
    return s === 0 ? `${m}m` : `${m}m ${s}s`;
  }

  // ═══════════════════════════════════════════════════════════
  // ROUTER
  // ═══════════════════════════════════════════════════════════
  function switchView(view) {
    UI.view = view;
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    const viewEl = $('view-' + view);
    const tabEl = document.querySelector(`.tab-btn[data-view="${view}"]`);
    if (viewEl) viewEl.classList.add('active');
    if (tabEl) tabEl.classList.add('active');

    if (view === 'calculator') renderCalculator();
    if (view === 'timer')      renderTimerView();
    if (view === 'history')    renderHistory();
    if (view === 'settings')   renderSettings();
  }

  // ═══════════════════════════════════════════════════════════
  // CALCULADORA
  // ═══════════════════════════════════════════════════════════
  function renderDemoBanner() {
    const banner = $('demo-banner');
    if (!banner) return;
    const st = Storage.getState();
    const dismissed = st.settings && st.settings.hideDemoBanner;
    const hasSessions = st.sessions.length > 0;
    banner.hidden = !!(dismissed || hasSessions);
  }

  function renderCalculator() {
    const state = Storage.getState();
    const select = $('calc-exercise');
    if (!select) return;
    select.innerHTML = '';
    if (!state.exercises.length) {
      select.add(new Option('— Añade un ejercicio en Ajustes —', ''));
    } else {
      state.exercises.forEach(ex => {
        const tag = ex.loadMode === 'bodyweight_plus' ? ' [BW+]' : '';
        select.add(new Option(`${ex.name}${tag}`, ex.id));
      });
      if (UI.calc.exerciseId && state.exercises.find(e => e.id === UI.calc.exerciseId)) {
        select.value = UI.calc.exerciseId;
      } else {
        select.value = state.exercises[0].id;
      }
    }
    UI.calc.exerciseId = select.value || null;
    $('calc-percent').value = UI.calc.percent;
    $('calc-percent-val').textContent = UI.calc.percent;
    renderDemoBanner();
    syncCalcExerciseFields();
    updateCalcResult();
  }

  function syncCalcExerciseFields() {
    const ex = UI.calc.exerciseId ? Storage.getExercise(UI.calc.exerciseId) : null;
    const badge = $('calc-mode-badge');
    if (!badge) return;
    if (!ex) {
      $('calc-pr').value = '';
      $('calc-unit').textContent = 'kg';
      badge.textContent = '';
      badge.className = 'badge';
      return;
    }
    $('calc-pr').value = ex.pr;
    $('calc-unit').textContent = ex.unit;
    badge.textContent = ex.loadMode === 'bodyweight_plus' ? 'BW + lastre' : 'absoluto';
    badge.className = 'badge ' + (ex.loadMode === 'bodyweight_plus' ? 'bw-plus' : 'absolute');
  }

  function updateCalcResult() {
    const exId = $('calc-exercise').value;
    const pct = parseInt($('calc-percent').value, 10) || 0;
    UI.calc.percent = pct;
    $('calc-percent-val').textContent = pct;

    if (!exId) {
      $('calc-result-external').textContent = '—';
      $('calc-result-detail').textContent = 'Añade un ejercicio en ⚙️ Ajustes';
      return;
    }

    let res;
    try {
      res = Storage.computeLoad(exId, pct);
    } catch (e) {
      $('calc-result-external').textContent = '—';
      $('calc-result-detail').textContent = '';
      return;
    }

    const state = Storage.getState();
    const ex = state.exercises.find(e => e.id === exId);
    const step = state.settings.rounding;

    if (res.loadMode === 'bodyweight_plus') {
      $('calc-result-external').textContent = formatWeight(res.external);
      $('calc-result-detail').innerHTML =
        `Total en barra: <strong>${formatWeight(res.total)}</strong><br>` +
        `Base = PR (${formatWeight(ex.pr)}) + peso corporal (${formatWeight(res.bodyWeight)}) = ${formatWeight(res.base)}<br>` +
        `${pct}% de la base → lastre redondeado a ${step} kg`;
    } else {
      $('calc-result-external').textContent = formatWeight(res.external);
      $('calc-result-detail').innerHTML =
        `${pct}% × PR ${formatWeight(ex.pr)} = <strong>${formatWeight(res.external)}</strong> (redondeado a ${step} kg)`;
    }
  }

  function saveCalcPR() {
    const exId = $('calc-exercise').value;
    const pr = parseFloat($('calc-pr').value);
    if (!exId || isNaN(pr) || pr < 0) return;
    try {
      Storage.updatePR(exId, pr);
    } catch (e) {
      console.error(e);
    }
  }

  function saveCalcSession() {
    const exId = $('calc-exercise').value;
    if (!exId) { alert('No hay ejercicio seleccionado'); return; }
    const state = Storage.getState();
    const ex = state.exercises.find(e => e.id === exId);
    if (!ex) return;

    const pct = parseInt($('calc-percent').value, 10) || 0;
    const reps = Math.max(1, parseInt($('calc-reps').value, 10) || 1);
    const res = Storage.computeLoad(exId, pct);

    try {
      Storage.addSession({
        type: 'strength',
        source: 'calculator',
        exercises: [{
          exerciseId: ex.id,
          exerciseName: ex.name,
          loadMode: ex.loadMode,
          prUsed: ex.pr,
          bodyWeightUsed: ex.loadMode === 'bodyweight_plus' ? state.userProfile.bodyWeight : null,
          sets: [{
            type: 'work',
            reps: reps,
            percent: pct,
            restSec: 0,
            weightKg: res.external
          }]
        }]
      });
      flash('Sesión guardada en historial');
      renderDemoBanner();
    } catch (e) {
      alert('Error al guardar: ' + e.message);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // TIMER (motor + UI unificada)
  // ═══════════════════════════════════════════════════════════
  const Timer = {
    isRunning: false,
    rafId: null,
    config: null,
    phase: 'PREP', // 'PREP' | 'WORK' | 'REST' | 'ROUND_REST' | 'COMPLETED'
    round: 1,
    rep: 1,
    remainingMs: 0,
    targetEndTime: 0,
    lastBeepSec: -1,
    audioCtx: null,
    sessionSaved: false,

    initFromConfig(cfg) {
      this.pauseInternal();
      this.config = Object.assign({}, Storage.TIMER_DEFAULTS, cfg);
      this.round = 1;
      this.rep = 1;
      this.sessionSaved = false;
      this.lastBeepSec = -1;
      this.phase = this.config.prepSec > 0 ? 'PREP' : 'WORK';
      this.remainingMs = (this.phase === 'PREP' ? this.config.prepSec : this.config.workSec) * 1000;
      this.isRunning = false;
      updateTimerUI();
    },

    pauseInternal() {
      this.isRunning = false;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = null;
    },

    toggle() {
      if (this.isRunning) {
        this.pauseInternal();
        updateTimerUI();
        return;
      }
      if (this.phase === 'COMPLETED') {
        this.initFromConfig(this.config);
        return;
      }
      if (!this.config) this.initFromConfig(Storage.TIMER_DEFAULTS);
      this.isRunning = true;
      this.targetEndTime = performance.now() + this.remainingMs;
      this.rafId = requestAnimationFrame(this._loop.bind(this));
      updateTimerUI();
    },

    reset() {
      if (!this.config) this.initFromConfig(Storage.TIMER_DEFAULTS);
      else this.initFromConfig(this.config);
    },

    _loop(now) {
      if (!this.isRunning) return;
      if (this.phase === 'IDLE' || this.phase === 'COMPLETED') {
        this.pauseInternal();
        updateTimerUI();
        return;
      }

      this.remainingMs = this.targetEndTime - now;

      if (this.remainingMs <= 0) {
        this.remainingMs = 0;
        this._beep(880, 0.3);
        this._nextPhase();
        if (this.isRunning && this.phase !== 'COMPLETED') {
          this.targetEndTime = performance.now() + this.remainingMs;
          this.rafId = requestAnimationFrame(this._loop.bind(this));
        }
      } else {
        const sec = Math.ceil(this.remainingMs / 1000);
        if (sec <= 3 && sec > 0 && sec !== this.lastBeepSec) {
          this.lastBeepSec = sec;
          this._beep(440, 0.1);
        }
        this.rafId = requestAnimationFrame(this._loop.bind(this));
      }
      updateTimerUI();
    },

    _nextPhase() {
      if (this.phase === 'IDLE' || this.phase === 'COMPLETED') return;
      const c = this.config;
      this.lastBeepSec = -1;

      if (this.phase === 'PREP') {
        this.phase = 'WORK';
        this.remainingMs = c.workSec * 1000;
      } else if (this.phase === 'WORK') {
        if (this.rep < c.reps) {
          this.phase = 'REST';
          this.remainingMs = c.restSec * 1000;
        } else if (this.round < c.rounds) {
          this.phase = 'ROUND_REST';
          this.remainingMs = c.restBetweenRoundsSec * 1000;
        } else {
          this.phase = 'COMPLETED';
          this.pauseInternal();
          this._saveSession();
        }
      } else if (this.phase === 'REST') {
        this.rep++;
        this.phase = 'WORK';
        this.remainingMs = c.workSec * 1000;
      } else if (this.phase === 'ROUND_REST') {
        this.round++;
        this.rep = 1;
        this.phase = 'WORK';
        this.remainingMs = c.workSec * 1000;
      }
    },

    _saveSession() {
      if (this.sessionSaved) return;
      this.sessionSaved = true;
      try {
        Storage.addSession({
          type: 'timer',
          source: 'timer',
          durationSec: Storage.timerTotalSec(this.config),
          timerConfig: this.config,
          routineName: 'Timer'
        });
        flash('Sesión de timer guardada');
      } catch (e) {
        console.error('[timer] no se pudo guardar sesión', e);
      }
    },

    _beep(freq, duration) {
      try {
        if (!this.audioCtx) {
          this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, this.audioCtx.currentTime);
        gain.gain.setValueAtTime(0.3, this.audioCtx.currentTime);
        osc.connect(gain);
        gain.connect(this.audioCtx.destination);
        osc.start();
        osc.stop(this.audioCtx.currentTime + duration);
      } catch (e) { /* silencioso */ }
    }
  };

  function populateTimeSelects() {
    const state = Storage.getState();
    const step = state.settings.secondsSelector === 'steps5' ? 5 : 1;

    const prep = $('t-prep');
    if (!prep) return;
    prep.innerHTML = '';
    for (let i = 0; i <= 120; i += step) prep.add(new Option(i + 's', i));

    ['t-work-m', 't-rest-m', 't-rround-m'].forEach(id => {
      const sel = $(id);
      if (!sel) return;
      sel.innerHTML = '';
      for (let i = 0; i <= 60; i++) sel.add(new Option(i + 'm', i));
    });

    ['t-work-s', 't-rest-s', 't-rround-s'].forEach(id => {
      const sel = $(id);
      if (!sel) return;
      sel.innerHTML = '';
      for (let i = 0; i <= 59; i += step) sel.add(new Option(i + 's', i));
    });
  }

  function readTimerConfigFromForm() {
    const work = parseInt($('t-work-m').value, 10) * 60 + parseInt($('t-work-s').value, 10);
    const rest = parseInt($('t-rest-m').value, 10) * 60 + parseInt($('t-rest-s').value, 10);
    const rrest = parseInt($('t-rround-m').value, 10) * 60 + parseInt($('t-rround-s').value, 10);
    return {
      prepSec:              parseInt($('t-prep').value, 10),
      workSec:              work > 0 ? work : 1,
      restSec:              rest,
      reps:                 Math.max(1, parseInt($('t-reps').value, 10) || 1),
      rounds:               Math.max(1, parseInt($('t-rounds').value, 10) || 1),
      restBetweenRoundsSec: rrest
    };
  }

  function writeTimerConfigToForm(cfg) {
    const c = Object.assign({}, Storage.TIMER_DEFAULTS, cfg);
    if (!$('t-prep')) return;
    $('t-prep').value = c.prepSec;
    $('t-work-m').value = Math.floor(c.workSec / 60);
    $('t-work-s').value = c.workSec % 60;
    $('t-rest-m').value = Math.floor(c.restSec / 60);
    $('t-rest-s').value = c.restSec % 60;
    $('t-reps').value = c.reps;
    $('t-rounds').value = c.rounds;
    $('t-rround-m').value = Math.floor(c.restBetweenRoundsSec / 60);
    $('t-rround-s').value = c.restBetweenRoundsSec % 60;
    updateTimerSummary();
  }

  function updateTimerSummary() {
    if (!$('t-summary')) return;
    const cfg = readTimerConfigFromForm();
    const total = Storage.timerTotalSec(cfg);
    $('t-summary').textContent = `Duración total estimada: ${formatDuration(total)}`;
  }

  function renderTimerView() {
    // Inicializa el motor solo la primera vez
    if (!Timer.config) {
      populateTimeSelects();
      const lastSessions = Storage.getSessions({ type: 'timer', limit: 1 });
      const cfg = lastSessions.length && lastSessions[0].timerConfig
        ? lastSessions[0].timerConfig
        : Storage.TIMER_DEFAULTS;
      writeTimerConfigToForm(cfg);
      Timer.initFromConfig(cfg);
    } else {
      updateTimerUI();
    }
    // Panel de configuración según estado UI
    $('timer-config-section').hidden = !UI.timerConfigOpen;
  }

  function toggleTimerConfigPanel(force) {
    UI.timerConfigOpen = typeof force === 'boolean' ? force : !UI.timerConfigOpen;
    $('timer-config-section').hidden = !UI.timerConfigOpen;
    if (UI.timerConfigOpen) {
      populateTimeSelects();
      if (Timer.config) writeTimerConfigToForm(Timer.config);
    }
  }

  function applyTimerConfigFromForm() {
    const cfg = readTimerConfigFromForm();
    const check = Storage.validateTimerConfig(cfg);
    if (!check.ok) {
      alert('Configuración inválida:\n' + check.errors.join('\n'));
      return;
    }
    Timer.initFromConfig(check.value);
    UI.timerConfigOpen = false;
    $('timer-config-section').hidden = true;
    flash('Timer preparado');
  }

  function updateTimerUI() {
    const st = Storage.getState();
    const showMs = st.settings.showMilliseconds;

    const totalSec = Math.floor(Timer.remainingMs / 1000);
    const mins = pad2(Math.floor(totalSec / 60));
    const secs = pad2(totalSec % 60);
    const ms = pad2(Math.floor((Timer.remainingMs % 1000) / 10));

    $('t-display-main').textContent = `${mins}:${secs}`;
    const msEl = $('t-display-ms');
    if (showMs && Timer.phase !== 'COMPLETED') {
      msEl.textContent = '.' + ms;
      msEl.style.display = 'inline-block';
    } else {
      msEl.style.display = 'none';
    }

    const status = $('t-status');
    const container = $('timer-container');
    container.className = 'timer-container';
    if (Timer.phase === 'PREP') {
      status.textContent = 'Preparación';
      container.classList.add('bg-prep');
    } else if (Timer.phase === 'WORK') {
      status.textContent = '¡Trabajo!';
      container.classList.add('bg-work');
    } else if (Timer.phase === 'REST') {
      status.textContent = 'Descanso';
      container.classList.add('bg-rest');
    } else if (Timer.phase === 'ROUND_REST') {
      status.textContent = 'Descanso de Ronda';
      container.classList.add('bg-rrest');
    } else if (Timer.phase === 'COMPLETED') {
      status.textContent = '¡Completado!';
      container.classList.add('bg-idle');
    } else {
      status.textContent = 'Listo';
      container.classList.add('bg-idle');
    }

    const toggleBtn = $('t-toggle');
    if (Timer.phase === 'COMPLETED') toggleBtn.textContent = 'Nueva sesión';
    else if (Timer.isRunning) toggleBtn.textContent = 'Pausar';
    else toggleBtn.textContent = 'Iniciar';

    if (Timer.config) {
      $('t-meta').textContent =
        `Ronda: ${Timer.round}/${Timer.config.rounds} | Rep: ${Timer.rep}/${Timer.config.reps}`;
    }

    if (st.settings.forceLandscape) document.body.classList.add('force-landscape');
    else document.body.classList.remove('force-landscape');
  }

  // ═══════════════════════════════════════════════════════════
  // HISTORIAL
  // ═══════════════════════════════════════════════════════════
  function renderHistory() {
    const container = $('history-list');
    if (!container) return;
    container.innerHTML = '';

    const opts = {};
    if (UI.history.filter !== 'all') opts.type = UI.history.filter;
    const sessions = Storage.getSessions(opts);

    if (!sessions.length) {
      container.innerHTML = '<div class="empty-state">Aún no hay sesiones guardadas.<br>Usa la calculadora o el timer para registrar una.</div>';
      return;
    }

    sessions.forEach(s => {
      const card = document.createElement('div');
      card.className = 'session-card';

      let body = '';
      if (s.type === 'strength') {
        s.exercises.forEach(ex => {
          const sets = ex.sets.map(st =>
            `${st.reps}×${st.percent}%${st.weightKg != null ? ' (' + formatWeight(st.weightKg) + ')' : ''}`
          ).join(', ');
          body += `<div><strong>${escapeHtml(ex.exerciseName)}</strong> — ${sets || 'sin sets'}</div>`;
        });
      } else if (s.type === 'timer' && s.timerConfig) {
        const c = s.timerConfig;
        body += `<div><strong>Timer:</strong> ${c.reps} reps × ${c.workSec}s/${c.restSec}s`;
        if (c.rounds > 1) body += ` · ${c.rounds} rondas`;
        body += `</div>`;
      }

      const dur = s.durationSec ? `<div class="session-meta">Duración: ${formatDuration(s.durationSec)}</div>` : '';

      card.innerHTML = `
        <div class="session-header">
          <span class="session-date">${formatDate(s.date)}</span>
          <span class="session-type-badge ${s.type}">${s.type === 'strength' ? 'Fuerza' : 'Timer'}</span>
        </div>
        <div class="session-body">${body || '<em>Sin detalles</em>'}</div>
        ${dur}
      `;
      container.appendChild(card);
    });
  }

  // ═══════════════════════════════════════════════════════════
  // AJUSTES / PERFIL / EJERCICIOS
  // ═══════════════════════════════════════════════════════════
  function renderSettings() {
    const st = Storage.getState();

    if ($('s-bodyweight')) $('s-bodyweight').value = st.userProfile.bodyWeight;
    if ($('s-unit')) $('s-unit').value = st.userProfile.unit || 'kg';
    if ($('s-show-ms')) $('s-show-ms').checked = !!st.settings.showMilliseconds;
    if ($('s-seconds-selector')) $('s-seconds-selector').value = st.settings.secondsSelector;
    if ($('s-force-landscape')) $('s-force-landscape').checked = !!st.settings.forceLandscape;
    if ($('s-rounding')) $('s-rounding').value = String(st.settings.rounding);

    const list = $('settings-exercises');
    if (list) {
      list.innerHTML = '';
      st.exercises.forEach(ex => {
        const row = document.createElement('div');
        row.className = 'exercise-edit-row';
        row.dataset.id = ex.id;
        row.innerHTML = `
          <div class="row-top">
            <input type="text" class="field ex-name" value="${escapeHtml(ex.name)}" maxlength="60">
          </div>
          <div class="row-bottom">
            <select class="field ex-mode">
              <option value="absolute"${ex.loadMode === 'absolute' ? ' selected' : ''}>Absoluto</option>
              <option value="bodyweight_plus"${ex.loadMode === 'bodyweight_plus' ? ' selected' : ''}>BW + lastre</option>
            </select>
            <div class="inline-field">
              <input type="number" class="field ex-pr" value="${ex.pr}" min="0" step="0.5">
              <span class="unit-tag">${escapeHtml(ex.unit || st.userProfile.unit || 'kg')}</span>
            </div>
            <div class="exercise-actions">
              <button type="button" class="btn-mini primary save-ex" data-id="${ex.id}">💾</button>
              <button type="button" class="btn-mini danger del-ex" data-id="${ex.id}">🗑️</button>
            </div>
          </div>
        `;
        list.appendChild(row);
      });
    }

    const newUnit = $('new-ex-unit');
    if (newUnit) newUnit.textContent = st.userProfile.unit || 'kg';

    if ($('s-lastupdated')) {
      $('s-lastupdated').textContent = 'Última actualización: ' + formatDate(st.lastUpdated);
    }
  }

  function saveExerciseRow(id) {
    const row = document.querySelector(`.exercise-edit-row[data-id="${id}"]`);
    if (!row) return;
    const name = row.querySelector('.ex-name').value.trim();
    const loadMode = row.querySelector('.ex-mode').value;
    const pr = parseFloat(row.querySelector('.ex-pr').value);
    if (!name) { alert('El nombre no puede estar vacío'); return; }
    if (isNaN(pr) || pr < 0) { alert('PR inválido'); return; }

    const prev = Storage.getExercise(id);
    const patch = { name, loadMode, pr };
    if (prev && prev.pr !== pr) patch.prDate = new Date().toISOString();

    try {
      Storage.updateExercise(id, patch);
      flash('Ejercicio actualizado');
      renderSettings();
    } catch (e) {
      alert('Error: ' + e.message);
    }
  }

  function deleteExerciseRow(id) {
    const ex = Storage.getExercise(id);
    if (!ex) return;
    if (!confirm(`¿Borrar "${ex.name}"?`)) return;
    try {
      Storage.deleteExercise(id, { force: true });
      flash('Ejercicio eliminado');
      renderSettings();
    } catch (e) {
      alert('Error: ' + e.message);
    }
  }

  function addNewExercise() {
    const nameEl = $('new-ex-name');
    if (!nameEl) return;
    const name = nameEl.value.trim();
    const loadMode = $('new-ex-mode').value;
    const pr = parseFloat($('new-ex-pr').value) || 0;
    const unit = Storage.getState().userProfile.unit || 'kg';

    if (!name) { alert('Escribe un nombre para el ejercicio'); return; }

    try {
      Storage.createExercise({ name, loadMode, pr, unit });
      $('new-ex-name').value = '';
      $('new-ex-pr').value = '0';
      $('new-ex-mode').value = 'absolute';
      flash('Ejercicio añadido');
      renderSettings();
    } catch (e) {
      alert('Error: ' + e.message);
    }
  }

  function zeroAllPRs() {
    const list = Storage.listExercises();
    if (!list.length) return;
    if (!confirm('¿Poner todos los PRs en 0?\nÚsalo para borrar los valores demo y meter los tuyos.')) return;
    try {
      list.forEach(ex => Storage.updateExercise(ex.id, { pr: 0 }));
      flash('PRs puestos en 0');
      renderSettings();
    } catch (e) {
      alert('Error: ' + e.message);
    }
  }

  function exportBackup() {
    const json = Storage.exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `entrenamiento-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const res = Storage.importJSON(reader.result);
      if (res.ok) {
        flash('Respaldo importado');
        switchView(UI.view);
      } else {
        alert('Error al importar:\n' + res.errors.join('\n'));
      }
    };
    reader.readAsText(file);
  }

  function resetAllData() {
    if (!confirm('⚠️ Se borrarán TODOS los datos (ejercicios, sesiones, ajustes).\n¿Continuar?')) return;
    if (!confirm('⚠️ Última confirmación. ¿Seguro?')) return;
    Storage.resetAll();
    flash('Datos reiniciados');
    switchView(UI.view);
  }

  function flash(msg) {
    const el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);' +
      'background:#10b981;color:#fff;padding:10px 20px;border-radius:8px;' +
      'font-weight:600;font-size:0.9rem;z-index:1000;box-shadow:0 4px 12px rgba(0,0,0,.4)';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2000);
  }

  // ═══════════════════════════════════════════════════════════
  // EVENTOS
  // ═══════════════════════════════════════════════════════════
  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    if ($('demo-go-settings')) $('demo-go-settings').addEventListener('click', () => switchView('settings'));
    if ($('demo-dismiss')) $('demo-dismiss').addEventListener('click', () => {
      try { Storage.updateSettings({ hideDemoBanner: true }); } catch (e) {}
      renderDemoBanner();
    });

    // Calculadora
    if ($('calc-exercise')) $('calc-exercise').addEventListener('change', () => {
      UI.calc.exerciseId = $('calc-exercise').value;
      syncCalcExerciseFields();
      updateCalcResult();
    });
    if ($('calc-pr')) $('calc-pr').addEventListener('change', () => {
      saveCalcPR();
      updateCalcResult();
    });
    if ($('calc-percent')) $('calc-percent').addEventListener('input', updateCalcResult);
    document.querySelectorAll('.quick-btns button').forEach(btn => {
      btn.addEventListener('click', () => {
        $('calc-percent').value = btn.dataset.pct;
        updateCalcResult();
      });
    });
    if ($('calc-save')) $('calc-save').addEventListener('click', saveCalcSession);

    // Timer
    ['t-prep', 't-work-m', 't-work-s', 't-rest-m', 't-rest-s',
     't-rround-m', 't-rround-s', 't-reps', 't-rounds'].forEach(id => {
      if ($(id)) $(id).addEventListener('change', updateTimerSummary);
    });
    if ($('t-toggle')) $('t-toggle').addEventListener('click', () => Timer.toggle());
    if ($('t-reset')) $('t-reset').addEventListener('click', () => Timer.reset());
    if ($('t-config-toggle')) $('t-config-toggle').addEventListener('click', () => toggleTimerConfigPanel());
    if ($('t-apply-config')) $('t-apply-config').addEventListener('click', applyTimerConfigFromForm);
    if ($('t-close-config')) $('t-close-config').addEventListener('click', () => toggleTimerConfigPanel(false));

    // Historial
    document.querySelectorAll('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        UI.history.filter = btn.dataset.filter;
        renderHistory();
      });
    });

    // Ajustes
    if ($('s-bodyweight')) $('s-bodyweight').addEventListener('change', e => {
      const v = parseFloat(e.target.value);
      if (!isNaN(v) && v > 0) {
        Storage.updateBodyWeight(v);
        flash('Peso corporal actualizado');
        if (UI.view === 'calculator') updateCalcResult();
      }
    });
    if ($('s-unit')) $('s-unit').addEventListener('change', e => {
      const st = Storage.getState();
      st.userProfile.unit = e.target.value;
      Storage.saveState(st);
      flash('Unidad actualizada');
    });
    if ($('s-show-ms')) $('s-show-ms').addEventListener('change', e => {
      Storage.updateSettings({ showMilliseconds: e.target.checked });
    });
    if ($('s-seconds-selector')) $('s-seconds-selector').addEventListener('change', e => {
      Storage.updateSettings({ secondsSelector: e.target.value });
    });
    if ($('s-force-landscape')) $('s-force-landscape').addEventListener('change', e => {
      Storage.updateSettings({ forceLandscape: e.target.checked });
      updateTimerUI();
    });
    if ($('s-rounding')) $('s-rounding').addEventListener('change', e => {
      Storage.updateSettings({ rounding: parseFloat(e.target.value) });
    });

    if ($('settings-exercises')) $('settings-exercises').addEventListener('click', e => {
      const saveBtn = e.target.closest('.save-ex');
      const delBtn = e.target.closest('.del-ex');
      if (saveBtn) saveExerciseRow(saveBtn.dataset.id);
      if (delBtn) deleteExerciseRow(delBtn.dataset.id);
    });
    if ($('s-add-exercise')) $('s-add-exercise').addEventListener('click', addNewExercise);
    if ($('s-zero-prs')) $('s-zero-prs').addEventListener('click', zeroAllPRs);

    if ($('s-export')) $('s-export').addEventListener('click', exportBackup);
    if ($('s-import-btn')) $('s-import-btn').addEventListener('click', () => $('s-import-file').click());
    if ($('s-import-file')) $('s-import-file').addEventListener('change', e => {
      if (e.target.files[0]) importBackup(e.target.files[0]);
      e.target.value = '';
    });
    if ($('s-reset')) $('s-reset').addEventListener('click', resetAllData);
  }

  // ═══════════════════════════════════════════════════════════
  // INIT
  // ═══════════════════════════════════════════════════════════
  function init() {
    bindEvents();

    Storage.subscribe(() => {
      if (UI.view === 'calculator') renderCalculator();
      if (UI.view === 'history')    renderHistory();
      if (UI.view === 'settings')   renderSettings();
    });

    switchView('calculator');
  }

  document.addEventListener('DOMContentLoaded', init);
})();