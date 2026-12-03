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
