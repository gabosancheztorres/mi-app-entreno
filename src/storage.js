/**
 * storage.js — Capa de Datos Única (Fase 1 MVP)
 * ─────────────────────────────────────────────────────────────
 * CONTRATO:
 *   · Ningún otro módulo debe llamar a localStorage directamente.
 *   · Única fuente de verdad: app_state_v1 (JSON) en localStorage.
 *   · API pública: getState, saveState, addSession, updatePR,
 *     getSessions, getExercise, exportJSON, importJSON, resetAll,
 *     subscribe.
 *     + Ejercicios: listExercises, createExercise, updateExercise, deleteExercise
 *     + Rutinas:    listRoutines, getRoutine, createRoutine, updateRoutine,
 *                   deleteRoutine, duplicateRoutine
 *     + Carga:      computeLoad, timerTotalSec
 *     + Validación: validateSet, validateTimerConfig, validateExercise,
 *                   validateBlock, validateRoutine
 *   · Preparado para Fase 2/3 (Firebase, Strava) pero SIN implementarlos.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY   = 'app_state_v1';
  const SCHEMA_VERSION = 1;
  const EVT_CHANGED   = 'app:state-changed';

  // ───────────────────────────────────────────────────────────
  // Utilidades internas
  // ───────────────────────────────────────────────────────────

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function nowISO() { return new Date().toISOString(); }

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  // ───────────────────────────────────────────────────────────
  // Rutinas y ejercicios: constantes y límites
  // ───────────────────────────────────────────────────────────

  const LOAD_MODES  = ['absolute', 'bodyweight_plus'];
  const UNITS       = ['kg', 'lb'];
  const BLOCK_KINDS = ['strength', 'timer'];
  const SET_TYPES   = ['warmup', 'work'];

  const LIMITS = {
    nameMax:   60,
    notesMax:  500,
    setsPerBlockMax:   20,
    blocksPerRoutineMax: 30,
    set: {
      reps:    { min: 1, max: 100 },
      percent: { min: 0, max: 150 },
      restSec: { min: 0, max: 3600 }
    },
    timer: {
      prepSec:              { min: 0, max: 600 },
      workSec:              { min: 1, max: 3600 },
      restSec:              { min: 0, max: 3600 },
      reps:                 { min: 1, max: 100 },
      rounds:               { min: 1, max: 50 },
      restBetweenRoundsSec: { min: 0, max: 3600 }
    }
  };

  const SET_DEFAULTS   = { type: 'work', restSec: 90 };
  const TIMER_DEFAULTS = { prepSec: 10, workSec: 20, restSec: 10, reps: 8, rounds: 1, restBetweenRoundsSec: 60 };
  const SYNC_DEFAULTS  = { cloudBackedUp: false, stravaExported: false, stravaActivityId: null };

  // ───────────────────────────────────────────────────────────
  // Estado por defecto
  // ───────────────────────────────────────────────────────────

  function defaultExercises() {
    return [
      { id: 'ex_squat',     name: 'Sentadilla',          loadMode: 'absolute',        pr: 100, prDate: null, unit: 'kg' },
      { id: 'ex_bench',     name: 'Press Banca',         loadMode: 'absolute',        pr: 80,  prDate: null, unit: 'kg' },
      { id: 'ex_deadlift',  name: 'Peso Muerto',         loadMode: 'absolute',        pr: 140, prDate: null, unit: 'kg' },
      { id: 'ex_hipthrust', name: 'Hip Thrust',          loadMode: 'absolute',        pr: 120, prDate: null, unit: 'kg' },
      { id: 'ex_pullup',    name: 'Dominadas Lastradas', loadMode: 'bodyweight_plus', pr: 20,  prDate: null, unit: 'kg' },
      { id: 'ex_colgados',  name: 'Colgados con Peso',   loadMode: 'bodyweight_plus', pr: 20,  prDate: null, unit: 'kg' }
    ];
  }

  function createDefaultState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      lastUpdated:   nowISO(),
      userProfile: {
        localId:      uuid(),
        firebaseUid:  null,          // Fase 2
        unit:         'kg',
        bodyWeight:   75,
        plan:         'free'
      },
      settings: {
        rounding:          2.5,      // incremento mínimo de discos (kg)
        showMilliseconds:  false,    // timer
        secondsSelector:   'full',   // 'full' (0-59) | 'steps5' (0,5,10…)
        forceLandscape:    false     // timer
      },
      exercises: defaultExercises(),
      routines:  [],
      sessions:  []
    };
  }

  // ───────────────────────────────────────────────────────────
  // Validación estructural
  // ───────────────────────────────────────────────────────────

  function validateState(s) {
    if (!s || typeof s !== 'object') return { ok: false, errors: ['estado inválido'] };
    const errors = [];
    if (typeof s.schemaVersion !== 'number') errors.push('schemaVersion faltante');
    if (!s.userProfile || typeof s.userProfile !== 'object') errors.push('userProfile faltante');
    if (!s.settings  || typeof s.settings  !== 'object') errors.push('settings faltante');
    if (!Array.isArray(s.exercises)) errors.push('exercises no es array');
    if (!Array.isArray(s.routines))  errors.push('routines no es array');
    if (!Array.isArray(s.sessions))  errors.push('sessions no es array');

    if (Array.isArray(s.sessions)) {
      s.sessions.forEach((ses, i) => {
        if (!ses || typeof ses !== 'object') { errors.push(`sessions[${i}] inválida`); return; }
        if (!ses.id)   errors.push(`sessions[${i}].id faltante`);
        if (!ses.type) errors.push(`sessions[${i}].type faltante`);
        if (!ses.sync || typeof ses.sync !== 'object') errors.push(`sessions[${i}].sync faltante`);
      });
    }
    if (Array.isArray(s.exercises)) {
      s.exercises.forEach((ex, i) => {
        if (!ex || typeof ex !== 'object' || !ex.id || !ex.name) errors.push(`exercises[${i}] incompleto`);
      });
    }
    if (Array.isArray(s.routines) && Array.isArray(s.exercises)) {
      const ids = new Set();
      s.routines.forEach((rt, i) => {
        const r = validateRoutine(rt, s, `routines[${i}]`);
        errors.push(...r.errors);
        if (rt && rt.id) {
          if (ids.has(rt.id)) errors.push(`routines[${i}].id repetido`);
          ids.add(rt.id);
        } else {
          errors.push(`routines[${i}].id faltante`);
        }
      });
    }
    return { ok: errors.length === 0, errors };
  }

  // ───────────────────────────────────────────────────────────
  // Migración (placeholder para Fase 2+)
  // ───────────────────────────────────────────────────────────

  function migrate(state) {
    if (!state || typeof state !== 'object') return state;
    if (state.schemaVersion !== SCHEMA_VERSION) {
      console.warn(`[storage] schemaVersion ${state.schemaVersion} ≠ ${SCHEMA_VERSION}. Se asume compatible.`);
    }
    return state;
  }

  function isPlainObject(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }

  function fillDefaults(state) {
    const def = createDefaultState();
    if (!state.userProfile || typeof state.userProfile !== 'object') state.userProfile = def.userProfile;
    if (!state.settings    || typeof state.settings    !== 'object') state.settings    = def.settings;
    if (!Array.isArray(state.exercises)) state.exercises = def.exercises;
    if (!Array.isArray(state.routines))  state.routines  = def.routines;
    if (!Array.isArray(state.sessions))  state.sessions  = def.sessions;
    if (typeof state.schemaVersion !== 'number') state.schemaVersion = SCHEMA_VERSION;
    state.sessions.forEach(ses => {
      if (ses && typeof ses === 'object') {
        ses.sync = Object.assign({}, SYNC_DEFAULTS, isPlainObject(ses.sync) ? ses.sync : {});
      }
    });
    return state;
  }

  function normalize(state) {
    return fillDefaults(migrate(state));
  }

  // ───────────────────────────────────────────────────────────
  // localStorage con fallback en memoria
  // ───────────────────────────────────────────────────────────

  let _memoryFallback = null;
  let _lsAvailable = null;

  function localStorageAvailable() {
    if (_lsAvailable !== null) return _lsAvailable;
    try {
      const k = '__storage_test__';
      global.localStorage.setItem(k, '1');
      global.localStorage.removeItem(k);
      _lsAvailable = true;
    } catch (_) {
      _lsAvailable = false;
      console.warn('[storage] localStorage no disponible. Se usará memoria volátil.');
    }
    return _lsAvailable;
  }

  function readRaw() {
    if (!localStorageAvailable()) {
      if (_memoryFallback == null) _memoryFallback = JSON.stringify(createDefaultState());
      return _memoryFallback;
    }
    return global.localStorage.getItem(STORAGE_KEY);
  }

  function writeRaw(jsonString) {
    if (!localStorageAvailable()) { _memoryFallback = jsonString; return; }
    global.localStorage.setItem(STORAGE_KEY, jsonString);
  }

  function backupCorruptRaw(raw) {
    try {
      if (!localStorageAvailable()) {
        console.warn('[storage] Sin localStorage: no se pudo respaldar el JSON corrupto.');
        return null;
      }
      const base = STORAGE_KEY + '__corrupt_' + nowISO();
      let key = base;
      for (let n = 1; global.localStorage.getItem(key) !== null; n++) key = base + '_' + n;
      global.localStorage.setItem(key, raw);
      return key;
    } catch (e) {
      console.error('[storage] No se pudo respaldar el JSON corrupto.', e);
      return null;
    }
  }

  // ───────────────────────────────────────────────────────────
  // Lectura / Escritura principal
  // ───────────────────────────────────────────────────────────

  function getState() {
    const raw = readRaw();

    if (!raw) {
      const fresh = createDefaultState();
      writeRaw(JSON.stringify(fresh));
      return clone(fresh);
    }

    let state;
    try {
      state = JSON.parse(raw);
    } catch (e) {
      state = undefined;
      console.error('[storage] JSON corrupto.', e);
    }

    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      const backupKey = backupCorruptRaw(raw);
      console.error('[storage] Reiniciando estado por defecto. Copia del original en: ' + (backupKey || '(no disponible)'));
      state = createDefaultState();
      writeRaw(JSON.stringify(state));
      return clone(state);
    }

    state = normalize(state);
    return clone(state);
  }

  function saveState(newState) {
    const check = validateState(newState);
    if (!check.ok) {
      throw new Error('[storage] saveState rechazado: ' + check.errors.join('; '));
    }
    const toSave = clone(newState);
    toSave.lastUpdated = nowISO();
    writeRaw(JSON.stringify(toSave));
    emitChange({ reason: 'saveState' });
    return clone(toSave);
  }

  // ───────────────────────────────────────────────────────────
  // Operaciones de dominio
  // ───────────────────────────────────────────────────────────

  function _sanitizeExerciseSnapshot(e) {
    if (!e || typeof e !== 'object') return null;
    return {
      exerciseId:     e.exerciseId     || null,
      exerciseName:   e.exerciseName   || '',
      loadMode:       e.loadMode       || 'absolute',
      prUsed:         typeof e.prUsed         === 'number' ? e.prUsed         : null,
      bodyWeightUsed: typeof e.bodyWeightUsed === 'number' ? e.bodyWeightUsed : null,
      sets:           Array.isArray(e.sets) ? e.sets : []
    };
  }

  function addSession(session) {
    if (!session || typeof session !== 'object') throw new Error('[storage] addSession: sesión inválida');
    if (!session.type) throw new Error('[storage] addSession: falta type');
    let timerConfig = null;
    if (session.timerConfig != null) {
      const tc = validateTimerConfig(session.timerConfig);
      if (!tc.ok) fail('addSession', tc.errors);
      timerConfig = tc.value;
    }

    const state = getState();

    const created = {
      id:           'ses_' + uuid(),
      date:         session.date || nowISO(),
      type:         session.type,
      routineId:    session.routineId   ?? null,
      routineName:  session.routineName ?? null,
      source:       session.source      || 'manual',
      durationSec:  typeof session.durationSec === 'number' ? session.durationSec : null,
      exercises:    Array.isArray(session.exercises)
                      ? session.exercises.map(_sanitizeExerciseSnapshot).filter(Boolean)
                      : [],
      timerConfig:  timerConfig,
      notes:        session.notes || '',
      sync: Object.assign({}, SYNC_DEFAULTS)
    };

    state.sessions.unshift(created);
    saveState(state);
    return clone(created);
  }

  function updatePR(exerciseId, newPR, dateISO) {
    if (!exerciseId) throw new Error('[storage] updatePR: falta exerciseId');
    if (typeof newPR !== 'number' || isNaN(newPR) || newPR < 0) {
      throw new Error('[storage] updatePR: newPR inválido');
    }
    const state = getState();
    const ex = state.exercises.find(x => x.id === exerciseId);
    if (!ex) throw new Error('[storage] updatePR: ejercicio no encontrado: ' + exerciseId);
    ex.pr     = newPR;
    ex.prDate = dateISO || nowISO();
    saveState(state);
    return clone(ex);
  }

  function getSessions(opts = {}) {
    const state = getState();
    let list = state.sessions.slice();
    if (opts.type) {
      list = list.filter(s => s.type === opts.type);
    }
    if (opts.exerciseId) {
      list = list.filter(s =>
        Array.isArray(s.exercises) &&
        s.exercises.some(e => e.exerciseId === opts.exerciseId)
      );
    }
    const offset = opts.offset || 0;
    const limit  = opts.limit != null ? opts.limit : list.length;
    return clone(list.slice(offset, offset + limit));
  }

  function getExercise(id) {
    return clone(getState().exercises.find(e => e.id === id) || null);
  }

  function updateBodyWeight(kg) {
    if (typeof kg !== 'number' || isNaN(kg) || kg <= 0) {
      throw new Error('[storage] updateBodyWeight: valor inválido');
    }
    const state = getState();
    state.userProfile.bodyWeight = kg;
    saveState(state);
    return kg;
  }

  function updateSettings(patch) {
    if (!patch || typeof patch !== 'object') throw new Error('[storage] updateSettings: patch inválido');
    const state = getState();
    state.settings = Object.assign({}, state.settings, patch);
    saveState(state);
    return clone(state.settings);
  }

  // ───────────────────────────────────────────────────────────
  // Validadores
  // ───────────────────────────────────────────────────────────

  function isNum(n) { return typeof n === 'number' && Number.isFinite(n); }
  function inRange(n, r) { return n >= r.min && n <= r.max; }
  function cleanName(name) { return typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : ''; }
  function pick(obj, keys) {
    const out = {};
    keys.forEach(k => { if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k]; });
    return out;
  }
  function fail(fn, errors) {
    const err = new Error(`[storage] ${fn}: ` + errors.join('; '));
    err.errors = errors;
    throw err;
  }

  function validateSet(input, path = 'set') {
    if (!isPlainObject(input)) return { ok: false, errors: [`${path} no es un objeto`], value: null };
    const s = Object.assign({}, SET_DEFAULTS, input);
    const L = LIMITS.set;
    const errors = [];
    if (!SET_TYPES.includes(s.type)) errors.push(`${path}.type debe ser ${SET_TYPES.join('|')}`);
    if (!Number.isInteger(s.reps) || !inRange(s.reps, L.reps)) errors.push(`${path}.reps debe ser entero ${L.reps.min}–${L.reps.max}`);
    if (!isNum(s.percent) || !inRange(s.percent, L.percent)) errors.push(`${path}.percent debe ser número ${L.percent.min}–${L.percent.max}`);
    if (!Number.isInteger(s.restSec) || !inRange(s.restSec, L.restSec)) errors.push(`${path}.restSec debe ser entero ${L.restSec.min}–${L.restSec.max}`);
    return { ok: errors.length === 0, errors, value: { type: s.type, reps: s.reps, percent: s.percent, restSec: s.restSec } };
  }

  function validateSets(list, path = 'sets') {
    if (!Array.isArray(list)) return { ok: false, errors: [`${path} no es un array`], value: [] };
    const errors = [];
    if (list.length === 0) errors.push(`${path} vacío (mínimo 1 set)`);
    if (list.length > LIMITS.setsPerBlockMax) errors.push(`${path} supera ${LIMITS.setsPerBlockMax} sets`);
    const value = list.map((s, i) => {
      const r = validateSet(s, `${path}[${i}]`);
      errors.push(...r.errors);
      return r.value;
    });
    return { ok: errors.length === 0, errors, value };
  }

  function validateTimerConfig(input, path = 'timerConfig') {
    if (!isPlainObject(input)) return { ok: false, errors: [`${path} no es un objeto`], value: null };
    const c = Object.assign({}, TIMER_DEFAULTS, input);
    const errors = [];
    const value = {};
    Object.keys(LIMITS.timer).forEach(k => {
      const r = LIMITS.timer[k];
      if (!Number.isInteger(c[k]) || !inRange(c[k], r)) errors.push(`${path}.${k} debe ser entero ${r.min}–${r.max}`);
      value[k] = c[k];
    });
    return { ok: errors.length === 0, errors, value };
  }

  function timerTotalSec(cfg) {
    const c = Object.assign({}, TIMER_DEFAULTS, cfg);
    const perRound = c.reps * c.workSec + (c.reps - 1) * c.restSec;
    return c.prepSec + c.rounds * perRound + (c.rounds - 1) * c.restBetweenRoundsSec;
  }

  function validateExercise(input, state, selfId = null) {
    if (!isPlainObject(input)) return { ok: false, errors: ['ejercicio no es un objeto'], value: null };
    const errors = [];
    const name = cleanName(input.name);
    if (!name) errors.push('name obligatorio');
    else if (name.length > LIMITS.nameMax) errors.push(`name supera ${LIMITS.nameMax} caracteres`);
    else if (state && state.exercises.some(e => e && e.id !== selfId && cleanName(e.name).toLowerCase() === name.toLowerCase())) {
      errors.push(`ya existe un ejercicio llamado "${name}"`);
    }
    if (!LOAD_MODES.includes(input.loadMode)) errors.push(`loadMode debe ser ${LOAD_MODES.join('|')}`);
    if (!isNum(input.pr) || input.pr < 0) errors.push('pr debe ser número ≥ 0');
    if (!UNITS.includes(input.unit)) errors.push(`unit debe ser ${UNITS.join('|')}`);
    if (input.prDate != null && typeof input.prDate !== 'string') errors.push('prDate debe ser ISO string o null');
    return {
      ok: errors.length === 0, errors,
      value: { id: input.id, name, loadMode: input.loadMode, pr: input.pr, prDate: input.prDate ?? null, unit: input.unit }
    };
  }

  function validateBlock(input, state, path = 'block') {
    if (!isPlainObject(input)) return { ok: false, errors: [`${path} no es un objeto`], value: null };
    const errors = [];
    const id = typeof input.id === 'string' && input.id ? input.id : 'bk_' + uuid();
    if (input.kind === 'strength') {
      if (!input.exerciseId) errors.push(`${path}.exerciseId obligatorio`);
      else if (state && !state.exercises.some(e => e && e.id === input.exerciseId)) {
        errors.push(`${path}.exerciseId no existe: ${input.exerciseId}`);
      }
      const r = validateSets(input.sets, `${path}.sets`);
      errors.push(...r.errors);
      return { ok: errors.length === 0, errors, value: { id, kind: 'strength', exerciseId: input.exerciseId, sets: r.value } };
    }
    if (input.kind === 'timer') {
      const label = input.label == null ? '' : cleanName(input.label);
      if (typeof input.label !== 'undefined' && input.label !== null && typeof input.label !== 'string') errors.push(`${path}.label debe ser texto`);
      else if (label.length > LIMITS.nameMax) errors.push(`${path}.label supera ${LIMITS.nameMax} caracteres`);
      const r = validateTimerConfig(input.timerConfig || {}, `${path}.timerConfig`);
      errors.push(...r.errors);
      return { ok: errors.length === 0, errors, value: { id, kind: 'timer', label, timerConfig: r.value } };
    }
    return { ok: false, errors: [`${path}.kind debe ser ${BLOCK_KINDS.join('|')}`], value: null };
  }

  function validateRoutine(input, state, path = 'routine') {
    if (!isPlainObject(input)) return { ok: false, errors: [`${path} no es un objeto`], value: null };
    const errors = [];
    const name = cleanName(input.name);
    if (!name) errors.push(`${path}.name obligatorio`);
    else if (name.length > LIMITS.nameMax) errors.push(`${path}.name supera ${LIMITS.nameMax} caracteres`);
    const notes = input.notes == null ? '' : input.notes;
    if (typeof notes !== 'string' || notes.length > LIMITS.notesMax) errors.push(`${path}.notes debe ser texto ≤ ${LIMITS.notesMax}`);

    let blocks = [];
    if (!Array.isArray(input.blocks) || input.blocks.length === 0) {
      errors.push(`${path}.blocks debe tener al menos 1 bloque`);
    } else if (input.blocks.length > LIMITS.blocksPerRoutineMax) {
      errors.push(`${path}.blocks supera ${LIMITS.blocksPerRoutineMax}`);
    } else {
      blocks = input.blocks.map((b, i) => {
        const r = validateBlock(b, state, `${path}.blocks[${i}]`);
        errors.push(...r.errors);
        return r.value;
      });
      const ids = blocks.filter(Boolean).map(b => b.id);
      if (new Set(ids).size !== ids.length) errors.push(`${path}.blocks tiene ids repetidos`);
    }

    return {
      ok: errors.length === 0, errors,
      value: {
        id: input.id, name, notes: typeof notes === 'string' ? notes : '', blocks,
        createdAt: input.createdAt || null, updatedAt: input.updatedAt || null
      }
    };
  }

  // ───────────────────────────────────────────────────────────
  // Cálculo de carga
  // ───────────────────────────────────────────────────────────

  function roundTo(n, step) {
    if (!isNum(step) || step <= 0) return n;
    return Math.round(n / step) * step;
  }

  function computeLoad(exerciseOrId, percent, state) {
    const st = state || getState();
    const ex = typeof exerciseOrId === 'string' ? st.exercises.find(e => e.id === exerciseOrId) : exerciseOrId;
    if (!ex) fail('computeLoad', ['ejercicio no encontrado: ' + exerciseOrId]);
    if (!isNum(percent)) fail('computeLoad', ['percent inválido']);
    const step = st.settings && st.settings.rounding;
    const bw = (st.userProfile && st.userProfile.bodyWeight) || 0;
    const pr = isNum(ex.pr) ? ex.pr : 0;

    if (ex.loadMode === 'bodyweight_plus') {
      const base = pr + bw;
      const external = Math.max(0, roundTo(base * percent / 100 - bw, step));
      return { loadMode: ex.loadMode, base, total: bw + external, external, bodyWeight: bw };
    }
    const external = roundTo(pr * percent / 100, step);
    return { loadMode: 'absolute', base: pr, total: external, external, bodyWeight: bw };
  }

  // ───────────────────────────────────────────────────────────
  // Ejercicios: CRUD
  // ───────────────────────────────────────────────────────────

  const EXERCISE_FIELDS = ['name', 'loadMode', 'pr', 'prDate', 'unit'];
  const ROUTINE_FIELDS  = ['name', 'notes', 'blocks'];

  function listExercises() {
    return clone(getState().exercises);
  }

  function createExercise(data) {
    const state = getState();
    const input = Object.assign(
      { loadMode: 'absolute', pr: 0, prDate: null, unit: state.userProfile.unit || 'kg' },
      isPlainObject(data) ? pick(data, EXERCISE_FIELDS) : {},
      { id: 'ex_' + uuid() }
    );
    const r = validateExercise(input, state);
    if (!r.ok) fail('createExercise', r.errors);
    state.exercises.push(r.value);
    saveState(state);
    return clone(r.value);
  }

  function updateExercise(id, patch) {
    if (!isPlainObject(patch)) fail('updateExercise', ['patch inválido']);
    const state = getState();
    const idx = state.exercises.findIndex(e => e.id === id);
    if (idx < 0) fail('updateExercise', ['ejercicio no encontrado: ' + id]);
    const merged = Object.assign({}, state.exercises[idx], pick(patch, EXERCISE_FIELDS));
    const r = validateExercise(merged, state, id);
    if (!r.ok) fail('updateExercise', r.errors);
    state.exercises[idx] = r.value;
    saveState(state);
    return clone(r.value);
  }

  function deleteExercise(id, opts = {}) {
    const state = getState();
    const ex = state.exercises.find(e => e.id === id);
    if (!ex) fail('deleteExercise', ['ejercicio no encontrado: ' + id]);

    const uses = r => r.blocks.some(b => b.kind === 'strength' && b.exerciseId === id);
    const users = state.routines.filter(uses);
    if (users.length && !opts.force) {
      fail('deleteExercise', [`usado en ${users.length} rutina(s): ${users.map(r => r.name).join(', ')}. Usa { force: true }`]);
    }

    const removedRoutineIds = [];
    state.routines = state.routines.filter(r => {
      if (!uses(r)) return true;
      r.blocks = r.blocks.filter(b => !(b.kind === 'strength' && b.exerciseId === id));
      r.updatedAt = nowISO();
      if (r.blocks.length === 0) { removedRoutineIds.push(r.id); return false; }
      return true;
    });
    state.exercises = state.exercises.filter(e => e.id !== id);
    saveState(state);
    return { deleted: clone(ex), affectedRoutineIds: users.map(r => r.id), removedRoutineIds };
  }

  // ───────────────────────────────────────────────────────────
  // Rutinas: CRUD
  // ───────────────────────────────────────────────────────────

  function listRoutines(opts = {}) {
    let list = getState().routines;
    if (opts.kind) list = list.filter(r => r.blocks.some(b => b.kind === opts.kind));
    return clone(list);
  }

  function getRoutine(id) {
    return clone(getState().routines.find(r => r.id === id) || null);
  }

  function createRoutine(data) {
    if (!isPlainObject(data)) fail('createRoutine', ['datos inválidos']);
    const state = getState();
    const ts = nowISO();
    const input = Object.assign({}, pick(data, ROUTINE_FIELDS), { id: 'rt_' + uuid(), createdAt: ts, updatedAt: ts });
    const r = validateRoutine(input, state);
    if (!r.ok) fail('createRoutine', r.errors);
    state.routines.push(r.value);
    saveState(state);
    return clone(r.value);
  }

  function updateRoutine(id, patch) {
    if (!isPlainObject(patch)) fail('updateRoutine', ['patch inválido']);
    const state = getState();
    const idx = state.routines.findIndex(r => r.id === id);
    if (idx < 0) fail('updateRoutine', ['rutina no encontrada: ' + id]);
    const merged = Object.assign({}, state.routines[idx], pick(patch, ROUTINE_FIELDS), { updatedAt: nowISO() });
    const r = validateRoutine(merged, state);
    if (!r.ok) fail('updateRoutine', r.errors);
    state.routines[idx] = r.value;
    saveState(state);
    return clone(r.value);
  }

  function deleteRoutine(id) {
    const state = getState();
    const rt = state.routines.find(r => r.id === id);
    if (!rt) fail('deleteRoutine', ['rutina no encontrada: ' + id]);
    state.routines = state.routines.filter(r => r.id !== id);
    saveState(state);
    return clone(rt);
  }

  function duplicateRoutine(id, newName) {
    const src = getRoutine(id);
    if (!src) fail('duplicateRoutine', ['rutina no encontrada: ' + id]);
    return createRoutine({
      name: newName || (src.name + ' (copia)').slice(0, LIMITS.nameMax),
      notes: src.notes,
      blocks: src.blocks.map(b => Object.assign({}, b, { id: undefined }))
    });
  }

  // ───────────────────────────────────────────────────────────
  // Export / Import / Reset
  // ───────────────────────────────────────────────────────────

  function exportJSON() {
    return JSON.stringify(getState(), null, 2);
  }

  function importJSON(jsonString) {
    if (typeof jsonString !== 'string' || !jsonString.trim()) {
      return { ok: false, errors: ['JSON vacío'] };
    }
    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (e) {
      return { ok: false, errors: ['JSON malformado: ' + e.message] };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, errors: ['estado inválido'] };
    }

    parsed = normalize(parsed);
    const check = validateState(parsed);
    if (!check.ok) return { ok: false, errors: check.errors };

    let saved;
    try {
      saved = saveState(parsed);
    } catch (e) {
      return { ok: false, errors: [e.message] };
    }
    return { ok: true, state: saved };
  }

  function resetAll() {
    const fresh = createDefaultState();
    saveState(fresh);
    return clone(fresh);
  }

  // ───────────────────────────────────────────────────────────
  // Suscripción a cambios
  // ───────────────────────────────────────────────────────────

  const _listeners = new Set();

  function emitChange(detail) {
    _listeners.forEach(cb => {
      try { cb(clone(detail)); }
      catch (e) { console.error('[storage] Error en suscriptor.', e); }
    });
    if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
      try {
        global.dispatchEvent(new global.CustomEvent(EVT_CHANGED, { detail }));
      } catch (e) {
        console.error('[storage] No se pudo emitir ' + EVT_CHANGED, e);
      }
    }
  }

  function subscribe(callback) {
    if (typeof callback !== 'function') throw new Error('[storage] subscribe: callback inválido');
    _listeners.add(callback);
    return () => { _listeners.delete(callback); };
  }

  // ───────────────────────────────────────────────────────────
  // API pública
  // ───────────────────────────────────────────────────────────

  const Storage = {
    // Núcleo
    getState,
    saveState,
    // Dominio
    addSession,
    updatePR,
    getSessions,
    getExercise,
    updateBodyWeight,
    updateSettings,
    // Ejercicios
    listExercises,
    createExercise,
    updateExercise,
    deleteExercise,
    // Rutinas
    listRoutines,
    getRoutine,
    createRoutine,
    updateRoutine,
    deleteRoutine,
    duplicateRoutine,
    // Carga / timer
    computeLoad,
    timerTotalSec,
    // Validación
    validateSet,
    validateTimerConfig,
    validateExercise,
    validateBlock,
    validateRoutine,
    // Backup
    exportJSON,
    importJSON,
    resetAll,
    // Eventos
    subscribe,
    // Constantes
    STORAGE_KEY,
    SCHEMA_VERSION,
    EVT_CHANGED,
    LIMITS,
    LOAD_MODES,
    BLOCK_KINDS,
    SET_TYPES,
    SET_DEFAULTS,
    TIMER_DEFAULTS
  };

  // Exponer en ambos nombres para evitar conflictos con el Storage nativo del navegador
  global.AppStorage = Storage;
  try {
    global.Storage = Storage;
  } catch (_) {
    try {
      Object.defineProperty(global, 'Storage', {
        value: Storage,
        configurable: true,
        writable: true
      });
    } catch (__) {}
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = Storage;

})(typeof window !== 'undefined' ? window : globalThis);