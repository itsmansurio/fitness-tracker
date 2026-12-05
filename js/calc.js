// Расчёты: норма калорий и план тренировок. Здесь нет ничего про экран —
// только формулы, чтобы их было легко проверить и поменять.

import { addDays, diffDays } from './store.js';

export const EXS = ['pushups', 'abs'];

export const EX = {
  pushups: { name: 'Отжимания' },
  abs: { name: 'Пресс' },
};

// На сколько растёт норма дня после засчитанной недели.
export const PACE = {
  soft: { label: 'Мягкий', pushups: 2, abs: 4 },
  normal: { label: 'Обычный', pushups: 3, abs: 6 },
  fast: { label: 'Быстрый', pushups: 5, abs: 10 },
};

// Сколько дней из семи надо выполнить норму, чтобы неделя засчиталась.
export const NEED_DAYS = 5;

// Расход «в покое и на обычные дела» — базовый обмен с надбавкой 20%:
// переваривание еды и бытовые мелочи без прогулок и тренировок.
export const REST_FACTOR = 1.2;

// Оставлено для совместимости: самая первая версия приложения искала этот список.
// Пока телефон докачивает обновление, старый и новый файлы могут встретиться.
export const ACTIVITY = [];

export const GOALS = {
  lose: { label: 'Похудеть', k: 0.85, note: 'минус 15%' },
  keep: { label: 'Держать', k: 1, note: 'без изменений' },
  gain: { label: 'Набрать', k: 1.1, note: 'плюс 10%' },
};

export const sum = (arr) => (arr || []).reduce((a, b) => a + (Number(b) || 0), 0);

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// plural(3, ['день', 'дня', 'дней']) -> 'дня'
export function plural(n, forms) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

// ---------- калории ----------
// Формула Миффлина — Сан-Жеора: сколько тело тратит в покое (базовый обмен).
// К нему прибавляем обычные дела и активные калории, которые человек
// собирается тратить за день (move — цель из приложения «Фитнес»),
// и поправляем под цель по весу.
export function calcCalories(profile, kg, move = 0) {
  const { sex, age, height, goal } = profile;
  const bmr = 10 * kg + 6.25 * height - 5 * age + (sex === 'f' ? -161 : 5);
  const base = bmr * REST_FACTOR;
  const tdee = base + Math.max(0, Number(move) || 0);
  const g = GOALS[goal] || GOALS.keep;

  // Ниже этого порога опускаться не стоит без врача.
  const floor = sex === 'f' ? 1200 : 1500;
  let target = Math.round((tdee * g.k) / 10) * 10;
  const floored = goal === 'lose' && target < floor;
  if (floored) target = floor;

  const protein = Math.round(kg * (goal === 'lose' ? 1.8 : 1.6));
  const fat = Math.round(kg * 0.9);
  const carbs = Math.max(0, Math.round((target - protein * 4 - fat * 9) / 4));

  // 1 кг жира — примерно 7700 ккал.
  const weeklyKg = ((target - tdee) * 7) / 7700;

  return {
    bmr: Math.round(bmr),
    base: Math.round(base),
    tdee: Math.round(tdee),
    target, protein, fat, carbs, weeklyKg, floored,
  };
}

// ---------- план ----------
// Как разбить норму дня на подходы: 16 -> [6, 5, 5].
export function splitSets(total) {
  if (total <= 0) return [];
  const n = total <= 5 ? 1 : total <= 12 ? 2 : total <= 36 ? 3 : 4;
  const base = Math.floor(total / n);
  const rem = total % n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

// Ступени от текущей нормы до цели: ladder(10, 30, 3) -> [10, 13, ..., 28, 30].
export function ladder(level, target, step) {
  const out = [level];
  let v = level;
  while (v < target) {
    v = Math.min(target, v + step);
    out.push(v);
  }
  return out;
}

// Закрываем прошедшие недели. Норма выполнена NEED_DAYS дней из 7 — поднимаем
// норму; нет — неделя повторяется. Возвращает true, если что-то изменилось.
export function rollPlan(state, today) {
  const plan = state.plan;
  let changed = false;
  for (const ex of EXS) {
    const e = plan[ex];
    if (!e.weekStart) continue;
    while (diffDays(e.weekStart, today) >= 7) {
      let met = 0;
      for (let i = 0; i < 7; i++) {
        const d = state.days[addDays(e.weekStart, i)];
        if (d && sum(d[ex]) >= (d.goal?.[ex] ?? e.level)) met++;
      }
      const level = e.level;
      const passed = met >= NEED_DAYS;
      if (passed) e.level = Math.min(state.targets[ex], level + PACE[plan.pace][ex]);
      plan.log.push({ ex, weekStart: e.weekStart, level, met, passed });
      e.weekStart = addDays(e.weekStart, 7);
      changed = true;
    }
  }
  if (plan.log.length > 200) plan.log = plan.log.slice(-200);
  return changed;
}

// Какая норма дня действовала в день k. Нужна, когда запись делают задним числом.
export function levelOn(state, ex, k) {
  const e = state.plan[ex];
  if (!e.weekStart || k >= e.weekStart) return e.level;
  const hit = [...state.plan.log]
    .reverse()
    .find((l) => l.ex === ex && l.weekStart <= k && k < addDays(l.weekStart, 7));
  return hit ? hit.level : e.level;
}

// После правки прошлого дня пересчитываем только что закрытую неделю:
// если она теперь засчитана (или перестала быть засчитанной) — меняем норму.
// Возвращает 'raised' (норма выросла), 'lowered' (вернулась назад) или null.
export function reevalWeek(state, ex, k) {
  const plan = state.plan;
  const e = plan[ex];
  if (!e.weekStart || k >= e.weekStart) return null;
  const prevStart = addDays(e.weekStart, -7);
  if (k < prevStart) return null;
  const entry = [...plan.log].reverse().find((l) => l.ex === ex && l.weekStart === prevStart);
  if (!entry) return null;

  let met = 0;
  for (let i = 0; i < 7; i++) {
    const d = state.days[addDays(prevStart, i)];
    if (d && sum(d[ex]) >= (d.goal?.[ex] ?? entry.level)) met++;
  }
  const passed = met >= NEED_DAYS;
  const raised = Math.min(state.targets[ex], entry.level + PACE[plan.pace][ex]);

  // Норму трогаем, только если её с тех пор не меняли вручную.
  let result = null;
  if (raised !== entry.level) {
    if (passed && !entry.passed && e.level === entry.level) {
      e.level = raised;
      result = 'raised';
    } else if (!passed && entry.passed && e.level === raised) {
      e.level = entry.level;
      result = 'lowered';
    }
  }
  entry.met = met;
  entry.passed = passed;
  return result;
}

// ---------- вес ----------
// Сглаженный вес («тренд»): убирает суточные скачки от воды и еды.
// Для каждой записи проводим прямую через соседние записи в пределах span дней
// (ближние весят больше, дальние меньше) и берём точку на этой прямой.
// Такой тренд не отстаёт, когда вес стабильно идёт вниз или вверх.
export function weightTrend(weights, span = 10) {
  if (!weights.length) return [];
  const xs = weights.map((w) => diffDays(weights[0].date, w.date));
  return weights.map((w, i) => {
    let n = 0;
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    weights.forEach((p, j) => {
      const d = Math.abs(xs[j] - xs[i]) / span;
      if (d >= 1) return;
      const k = (1 - d ** 3) ** 3;
      n++;
      sw += k;
      sx += k * xs[j];
      sy += k * p.kg;
      sxx += k * xs[j] * xs[j];
      sxy += k * xs[j] * p.kg;
    });
    const det = sw * sxx - sx * sx;
    // Соседей мало — прямую не построить, берём просто среднее.
    if (n < 3 || Math.abs(det) < 1e-9) return { date: w.date, kg: sy / sw };
    const slope = (sw * sxy - sx * sy) / det;
    return { date: w.date, kg: (sy - slope * sx) / sw + slope * xs[i] };
  });
}

// Темп изменения веса в кг за неделю: прямая, проведённая через записи
// за последние days дней. null — если записей мало или они слишком близко.
export function weightPace(weights, today, days = 21) {
  const from = addDays(today, -days);
  const win = weights.filter((w) => w.date >= from && w.date <= today);
  if (win.length < 3 || diffDays(win[0].date, win.at(-1).date) < 6) return null;
  const xs = win.map((w) => diffDays(win[0].date, w.date));
  const mx = sum(xs) / xs.length;
  const my = sum(win.map((w) => w.kg)) / win.length;
  let top = 0;
  let bottom = 0;
  win.forEach((w, i) => {
    top += (xs[i] - mx) * (w.kg - my);
    bottom += (xs[i] - mx) ** 2;
  });
  return bottom ? (top / bottom) * 7 : null;
}

// ---------- шкала для графиков ----------
// Подбирает «круглые» деления оси: 81.3…83.9 -> 81, 82, 83, 84.
export function niceScale(min, max, target = 4, minStep = 0) {
  let range = max - min;
  if (range < 1e-9) range = 1;
  const raw = range / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  let step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  if (step < minStep) step = minStep;
  let lo = Math.floor(min / step + 1e-9) * step;
  let hi = Math.ceil(max / step - 1e-9) * step;
  if (hi - lo < step / 2) {
    lo -= step;
    hi += step;
  }
  return { lo, hi, step };
}

// ---------- цифры из «Здоровья» ----------
// Команда iPhone «В фитнес» копирует текст вида
//   «шаги: 6 500 ккал: 265,4 дата: 05.12.2026».
// Достаём из него шаги, активные калории и (если есть) дату.
// Возвращает { steps, kcal, date } или null, если цифр не нашлось.
export function parseHealthText(text) {
  const t = String(text || '').replace(/[\u00a0\u202f\u2009]/g, ' ');
  const numAfter = (re) => {
    const m = re.exec(t);
    if (!m) return null;
    const v = parseFloat(m[1].replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  };
  const steps = numAfter(/(?:шаг\S*|steps?)\s*[:=]?\s*(\d{1,3}(?: \d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)?)/i);
  const kcal = numAfter(/(?:ккал|kcal|калори\S*|энерги\S*)\s*[:=]?\s*(\d{1,3}(?: \d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)?)/i);
  if (steps == null && kcal == null) {
    // Вариант команды без действия «Текст»: в буфере просто два числа —
    // сначала шаги, потом калории (каждое на своей строке).
    let parts = t.trim().split(/\s*[\n\r;]+\s*/);
    // Если всё в одну строку через пробел («9036 412,842») — делим по пробелу,
    // но только когда получается ровно два числа.
    if (parts.length === 1) {
      const words = parts[0].split(/\s+/);
      if (words.length === 2) parts = words;
    }
    const nums = parts.map((x) => (/^\d[\d ]*(?:[.,]\d+)?$/.test(x) ? parseFloat(x.replace(/\s/g, '').replace(',', '.')) : NaN));
    if (nums.length !== 2 || nums.some((v) => !Number.isFinite(v))) return null;
    const [s2, k2] = nums.map((v) => Math.round(v));
    return {
      steps: s2 <= 200000 ? s2 : null,
      kcal: k2 <= 10000 ? k2 : null,
      date: null,
    };
  }
  let date = null;
  const d = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(t);
  if (d) {
    const y = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
    const mo = Number(d[2]);
    const da = Number(d[1]);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      date = `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
    }
  } else {
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (iso) date = iso[0];
  }
  return {
    steps: steps != null && steps <= 200000 ? steps : null,
    kcal: kcal != null && kcal <= 10000 ? kcal : null,
    date,
  };
}
