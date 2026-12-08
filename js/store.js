// Хранилище. Все записи лежат прямо на устройстве:
//  - числа и настройки — в localStorage (маленькая «записная книжка» браузера);
//  - фотографии еды — в IndexedDB (хранилище побольше, тоже на устройстве).

const KEY = 'fittrack.v1';
const DB_NAME = 'fittrack-photos';
const DB_STORE = 'photos';

// ---------- даты ----------
// День храним строкой вида "2026-12-03" по местному времени телефона.
export const pad = (n) => String(n).padStart(2, '0');

export const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Полдень, а не полночь: так перевод часов не сдвигает дату.
export const keyToDate = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

export const addDays = (k, n) => {
  const d = keyToDate(k);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};

export const diffDays = (a, b) => Math.round((keyToDate(b) - keyToDate(a)) / 864e5);

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- состояние ----------
export function defaults() {
  return {
    v: 1,
    onboarded: false,
    // goalKg — желаемый вес (необязательно). activity осталось от первой версии и не используется.
    profile: { sex: '', age: null, height: null, activity: 1.375, goal: 'lose', goalKg: null },
    // move — сколько активных калорий в день нужно тратить, steps — цель по шагам.
    // water — сколько бутылок по 250 мл выпить за день.
    targets: { pushups: 30, abs: 60, move: 300, steps: 7000, water: 8, pause: 7 },
    plan: {
      pace: 'normal',
      pushups: { level: 10, weekStart: null },
      abs: { level: 20, weekStart: null },
      log: [],
    },
    days: {}, // "2026-12-03": { pushups: [5, 5], abs: [10], goal: { pushups: 10, abs: 20 } }
    activity: {}, // "2026-12-03": { steps: 6500, kcal: 265 } — цифры из приложения «Фитнес»
    water: {}, // "2026-12-03": 5 — сколько бутылок воды по 250 мл выпито
    pauseLog: [], // «Уже можно?»: [{ date, time }] — дни, когда было
    mealMarks: {}, // "2026-12-03": [0, 2] — какие приёмы пищи отмечены «поел»
    weights: [], // { date, kg } по возрастанию даты
    meals: [], // { id, date, time, name, kcal, protein, fat, carbs, photoId }
    settings: {
      restSec: 60,
      sound: true,
      apiKey: '',
      model: 'claude-opus-5-5',
      hideInstallTip: false,
      why: '', // «Зачем я это делаю» — показывается, когда тянет сорваться
      lastExport: null, // день, когда последний раз сохраняли копию данных
      backupSnooze: null, // до какого дня не напоминать про копию
      blockOrder: [], // порядок блоков на главном экране (пусто — как задумано)
      // Режим еды: какой набор приёмов и в какое время (см. MEAL_PRESETS в app.js).
      mealPlan: { preset: 'two', times: ['13:00', '16:30', '19:30'] },
    },
  };
}

// Накладываем сохранённое поверх значений по умолчанию, чтобы после обновления
// приложения новые поля появлялись сами, а старые записи не терялись.
function merge(base, saved) {
  for (const k of Object.keys(saved || {})) {
    const b = base[k];
    const s = saved[k];
    const bothObjects =
      b && s && typeof b === 'object' && typeof s === 'object' && !Array.isArray(b) && !Array.isArray(s);
    // days и activity — это списки записей по датам, их берём как есть.
    if (bothObjects && !['days', 'activity', 'water', 'mealMarks'].includes(k)) base[k] = merge(b, s);
    else if (s !== undefined) base[k] = s;
  }
  return base;
}

export const hydrate = (saved) => merge(defaults(), saved);

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return hydrate(JSON.parse(raw));
  } catch (e) {
    console.warn('Не удалось прочитать сохранённые данные', e);
  }
  return defaults();
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.warn('Не удалось сохранить данные', e);
    return false;
  }
}

// ---------- фотографии ----------
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

async function tx(mode, run) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(DB_STORE, mode);
    const req = run(t.objectStore(DB_STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const putPhoto = (id, dataUrl) => tx('readwrite', (s) => s.put(dataUrl, id));
export const getPhoto = (id) => tx('readonly', (s) => s.get(id));
export const delPhoto = (id) => tx('readwrite', (s) => s.delete(id));
