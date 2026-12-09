// Экраны приложения и реакция на нажатия.
// Устроено просто: есть объект S со всеми данными. Нажал кнопку — меняем S,
// сохраняем и заново рисуем текущий экран (функция render).

import {
  load, save, hydrate, dayKey, addDays, diffDays, keyToDate, pad, uid,
  putPhoto, getPhoto, delPhoto,
} from './store.js';
import {
  EXS, EX, PACE, NEED_DAYS, GOALS,
  sum, clamp, plural, splitSets, ladder, calcCalories, rollPlan, niceScale,
  levelOn, reevalWeek, weightTrend, weightPace, parseHealthText,
} from './calc.js';
import { estimateMeal, MODELS } from './ai.js';

// Страховка на время обновления: если часть файлов в памяти телефона ещё от прошлой
// версии, каких-то новых полей в данных может не оказаться — заводим их здесь.
function patchState(st) {
  st.activity ||= {};
  st.water ||= {};
  st.targets.water ??= 8;
  st.mealMarks ||= {};
  st.pauseLog ||= [];
  st.targets.pause ??= 7;
  if (!st.settings.mealPlan?.preset || !Array.isArray(st.settings.mealPlan.times)) {
    st.settings.mealPlan = { preset: 'two', times: ['13:00', '16:30', '19:30'] };
  }
  st.targets.move ??= 300;
  st.targets.steps ??= 7000;
  if (!('goalKg' in st.profile)) st.profile.goalKg = null;
  return st;
}

// Номер версии — виден внизу настроек, чтобы понять, обновилось ли приложение на телефоне.
const APP_VERSION = '9 декабря, вечер';

let S = patchState(load());

// То, что относится к экрану, а не к данным: открытая вкладка, выбранный день и т.п.
const ui = {
  tab: 'today',
  day: dayKey(), // какой день сейчас на календаре — чтобы заметить наступление полуночи
  viewDay: dayKey(), // какой день открыт на главном экране (можно смотреть и прошлые)
  setSize: {},
  foodDate: dayKey(),
  weightRange: 30,
  timerMode: 'rest',
  meal: null,
  actDate: dayKey(),
  calMonth: dayKey().slice(0, 7), // какой месяц открыт в календаре, "2026-12"
};

const charts = new Map();
const photoCache = new Map();

// ---------- мелкие помощники ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const num = (n, d = 0) =>
  Number(n).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: true });
const kgFmt = (n) => num(n, 1);

// Понимает и «82,4», и «82.4».
const parseNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.').replace(/\s/g, ''));
  return Number.isFinite(n) ? n : null;
};
const intOrNull = (v) => {
  const n = parseNum(v);
  return n == null || n < 0 ? null : Math.round(n);
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtLong = (k) => keyToDate(k).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = (k) => keyToDate(k).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const fmtShort = (k) => keyToDate(k).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
};
const days = (n) => `${n} ${plural(n, ['день', 'дня', 'дней'])}`;

function persist() {
  if (!save(S)) toast('Не удалось сохранить: память устройства заполнена');
}

let toastTimer = 0;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- иконки ----------
const icon = (d) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  today: icon('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.8"/>'),
  timer: icon('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 2.5h5"/>'),
  food: icon('<path d="M7 3v18M4.5 3v5a2.5 2.5 0 0 0 5 0V3M17 21v-7M17 14c-1.7 0-3-2-3-5.5S15.5 3 17 3z"/>'),
  weight: icon('<path d="M4 19.5h16M5 15l4-5 4 3 6-8"/>'),
  up: icon('<path d="M6 14.5l6-6 6 6"/>'),
  down: icon('<path d="M6 9.5l6 6 6-6"/>'),
  menu: icon('<circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/>'),
  bag: icon('<path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>'),
  plan: icon('<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8 3v4M16 3v4"/>'),
  sliders: icon('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  camera: icon('<path d="M4 9a2.5 2.5 0 0 1 2.5-2.5h1.3L9 4.5h6l1.2 2h1.3A2.5 2.5 0 0 1 20 9v7.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.3"/>'),
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
  check: icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  alert: icon('<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17.2v.3"/>'),
  left: icon('<path d="M14.5 5.5L8 12l6.5 6.5"/>'),
  right: icon('<path d="M9.5 5.5L16 12l-6.5 6.5"/>'),
  plate: icon('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>'),
};

// ---------- данные дня ----------
// Запись дня. Если её ещё нет — создаём и запоминаем норму, которая действовала в тот день.
function ensureDay(k = dayKey()) {
  if (!S.days[k]) {
    S.days[k] = { pushups: [], abs: [], goal: { pushups: levelOn(S, 'pushups', k), abs: levelOn(S, 'abs', k) } };
  }
  return S.days[k];
}

// Норма упражнения в день k: для сегодня — текущая, для прошлых дней — та, что была тогда.
function goalOn(k, ex) {
  if (k === dayKey()) return S.plan[ex].level;
  return S.days[k]?.goal?.[ex] ?? levelOn(S, ex, k);
}

const isMet = (d, ex, fallback) => !!d && sum(d[ex]) >= (d.goal?.[ex] ?? fallback);
const dayDone = (k) => EXS.every((ex) => isMet(S.days[k], ex, Infinity));

// Для полоски недели: 'done' — вся норма, 'part' — что-то сделано, 'none' — пусто.
function dayStatus(k) {
  const d = S.days[k];
  if (!d) return 'none';
  if (dayDone(k)) return 'done';
  return EXS.some((ex) => sum(d[ex]) > 0) ? 'part' : 'none';
}

// Сколько дней подряд выполнена вся норма. Сегодняшний незаконченный день серию не рвёт.
function streak() {
  let k = dayKey();
  if (!dayDone(k)) k = addDays(k, -1);
  let n = 0;
  while (dayDone(k)) {
    n++;
    k = addDays(k, -1);
  }
  return n;
}

const latestWeight = () => S.weights.at(-1) || null;

// Норма калорий от последнего записанного веса. null — если данных о себе не хватает.
function norm() {
  const w = latestWeight();
  const p = S.profile;
  if (!w || !p.sex || !p.age || !p.height) return null;
  return calcCalories(p, w.kg, S.targets.move);
}

// Запись активности за день (цифры из приложения «Фитнес») или null.
const actOn = (k) => S.activity[k] || null;

// Потратил больше цели — на столько же в этот день можно съесть больше.
function moveBonus(k) {
  const kcal = actOn(k)?.kcal;
  return kcal != null ? Math.max(0, kcal - S.targets.move) : 0;
}

// Сколько калорий можно съесть в этот день: норма плюс надбавка за активность.
function budget(k) {
  const n = norm();
  return n ? n.target + moveBonus(k) : null;
}

const mealsOn = (k) => S.meals.filter((m) => m.date === k).sort((a, b) => (a.time < b.time ? -1 : 1));

function agoLabel(k) {
  const n = diffDays(k, dayKey());
  return n <= 0 ? 'сегодня' : n === 1 ? 'вчера' : `${days(n)} назад`;
}

function normalizePlan() {
  for (const ex of EXS) {
    S.targets[ex] = clamp(Math.round(S.targets[ex]), 1, 500);
    S.plan[ex].level = clamp(Math.round(S.plan[ex].level), 1, S.targets[ex]);
  }
  const d = S.days[dayKey()];
  if (d) d.goal = { pushups: S.plan.pushups.level, abs: S.plan.abs.level };
}

// =====================================================================
// ЭКРАНЫ
// =====================================================================

function ring(done, goal) {
  const r = 38;
  const c = 2 * Math.PI * r;
  const p = goal > 0 ? Math.min(1, done / goal) : 0;
  return `
    <svg class="ring" viewBox="0 0 92 92" width="92" height="92" role="img" aria-label="Сделано ${done} из ${goal}">
      <circle class="trk" cx="46" cy="46" r="${r}"/>
      ${p > 0 ? `<circle class="val" cx="46" cy="46" r="${r}" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 46 46)"/>` : ''}
      <text class="ring-num" x="46" y="48" text-anchor="middle">${done}</text>
      <text class="ring-sub" x="46" y="63" text-anchor="middle">из ${goal}</text>
    </svg>`;
}

// Крупная строка: сколько ещё можно съесть или на сколько перебор.
// Съесть меньше нормы — это хорошо, поэтому «в пределах нормы» считается выполненным.
// Сегодня показываем запас до верхней границы, за прошлые дни — итог.
function eatStat(can, eaten, cls = 'stat', k = dayKey()) {
  const left = can - eaten;
  if (left < 0) {
    return `<p class="muted">Перебор</p><p class="${cls} over">${ICON.alert}${num(-left)}<small>ккал сверх нормы</small></p>`;
  }
  if (k < dayKey()) {
    if (!eaten) return '<p class="muted">Еда за этот день не записана</p>';
    return `<p class="badge">${ICON.check}Норма соблюдена</p>
      <p class="${cls}">${num(eaten)}<small>ккал — на ${num(left)} меньше нормы</small></p>`;
  }
  return `<p class="muted"><span class="state good">${ICON.check}в норме</span> · доедать не нужно, можно ещё до</p>
    <p class="${cls}">${num(left)}<small>ккал</small></p>`;
}

// Две крупные цифры вверху главного экрана: сколько съел и сколько потратил за день.
// «Потратил» — весь расход: покой и обычные дела (по формуле, за весь день)
// плюс активные калории из «Фитнеса».
function balanceCard(k, eaten) {
  const n = norm();
  const active = actOn(k)?.kcal ?? 0;
  const spent = n ? n.base + active : active;
  const diff = spent - eaten;
  let note = '';
  if (n && eaten) {
    note = diff >= 0
      ? `${k === dayKey() ? 'Пока ты' : 'Ты был'} в минусе на ${num(diff)} ккал — за счёт этого и уходит вес.`
      : `Ты в плюсе на ${num(-diff)} ккал — съедено больше, чем потрачено.`;
  }
  return `
    <section class="card balance">
      <div class="balance-row">
        <div>
          <p class="muted">Съел</p>
          <p class="big" style="--c:var(--c-food)">${num(eaten)}<small>ккал</small></p>
        </div>
        <div>
          <p class="muted">Потратил</p>
          <p class="big" style="--c:var(--c-move)">${num(spent)}<small>ккал</small></p>
        </div>
      </div>
      <p class="muted small">${n
        ? `Потратил = покой и обычные дела ${num(n.base)} + активность ${num(active)}${actOn(k)?.kcal == null ? ' (не записана)' : ''}.`
        : 'Запиши вес и данные о себе — и здесь появится весь расход за день.'}</p>
      ${note ? `<p class="small" style="margin-top:4px">${note}</p>` : ''}
      ${weekBalanceLine()}
    </section>`;
}

// ---------- дисциплина ----------
// Баланс за прошедшие 7 дней (без сегодняшнего): потрачено минус съедено.
// Считаем только дни, где записана еда. Активность — записанная, а если её нет — цель.
function weekBalance() {
  const n = norm();
  if (!n) return null;
  const today = dayKey();
  let total = 0;
  let count = 0;
  for (let i = 1; i <= 7; i++) {
    const k = addDays(today, -i);
    const eaten = sum(mealsOn(k).map((m) => m.kcal));
    if (!eaten) continue;
    total += n.base + (actOn(k)?.kcal ?? S.targets.move) - eaten;
    count++;
  }
  return count ? { total, count, kg: total / 7700 } : null;
}

function weekBalanceLine() {
  const b = weekBalance();
  if (!b) return '';
  const kg = num(Math.abs(b.kg), 1);
  return b.total >= 0
    ? `<p class="week-line good">За ${days(b.count)} ты в минусе на ${num(b.total)} ккал — это около −${kg} кг жира. Один вечер этого не перечеркнёт.</p>`
    : `<p class="week-line">За ${days(b.count)} ты в плюсе на ${num(-b.total)} ккал. Ничего страшного — просто вернись к норме, без голодовки.</p>`;
}

// Сколько дней подряд калории в норме (сегодняшний день серию не рвёт, пока он не закончился).
function foodStreak() {
  let k = addDays(dayKey(), -1);
  let n = 0;
  while (foodStatus(k) === 'ok') {
    n++;
    k = addDays(k, -1);
  }
  if (foodStatus(dayKey()) === 'ok') n++;
  return n;
}

// Лёгкие варианты, когда сильно хочется есть. Нажал — сразу записалось в еду.
const LIGHT_FOODS = [
  ['Чай или кофе без сахара', 5, 0, 0, 1],
  ['Огурцы и помидоры', 40, 2, 0, 8],
  ['Кефир 1%, стакан', 100, 7, 2, 9],
  ['Яблоко', 80, 0, 0, 19],
  ['Творог 5%, 100 г', 120, 17, 5, 3],
  ['2 варёных яйца', 150, 13, 10, 1],
];

// Сытная еда с небольшой калорийностью: название, ккал, белки, жиры, углеводы на порцию.
// Цифры примерные, для обычного приготовления без масла и соусов.
// Только недорогое, что есть в любом обычном супермаркете.
const FILLING = [
  ['Белок — дольше всего держит сытость', [
    ['Куриная грудка, 150 г', 165, 35, 3, 0],
    ['Куриные бёдра без кожи, 150 г', 220, 27, 12, 0],
    ['Минтай мороженый, 200 г', 140, 32, 2, 0],
    ['Яйца, 2 шт.', 150, 13, 10, 1],
    ['Творог 5% в пачке, 200 г', 240, 34, 10, 6],
    ['Фасоль консервированная, полбанки', 200, 12, 1, 35],
  ]],
  ['Овощи — много объёма, мало калорий', [
    ['Салат из капусты без майонеза, 300 г', 80, 5, 0, 14],
    ['Тёртая морковь или свёкла, 200 г', 80, 2, 0, 18],
    ['Замороженная овощная смесь, 300 г', 100, 5, 1, 18],
    ['Огурцы и помидоры, 300 г', 60, 3, 0, 12],
  ]],
  ['Гарниры — сытно за счёт клетчатки', [
    ['Гречка варёная, 200 г', 220, 8, 2, 43],
    ['Овсянка на воде, 250 г', 220, 8, 4, 38],
    ['Картофель отварной, 250 г', 200, 5, 0, 43],
  ]],
  ['Перекусы', [
    ['Кефир 1%, стакан', 100, 7, 2, 9],
    ['Яблоко', 80, 0, 0, 19],
    ['Банан', 100, 1, 0, 23],
    ['Сырая морковь, 2 шт.', 60, 1, 0, 14],
  ]],
];

function fillingCard() {
  return `
    <section class="card">
      <details class="tbl">
        <summary><b>Сытно и мало калорий</b> — что есть, чтобы не было голода</summary>
        <p class="muted small" style="margin-top:6px">Всё это недорого и есть в любом обычном супермаркете. Сытость дают белок, клетчатка и объём: начинай еду с овощей и белка. Масло, майонез, хлеб и сладкое добавляют много калорий, но почти не насыщают. Нажми на продукт — он подставится в «Добавить еду».</p>
        ${FILLING.map(([title, items], g) => `
          <h3>${esc(title)}</h3>
          <div class="fill-list">
            ${items.map(([name, kcal], i) => `
              <button class="fill-item" data-act="fill-food" data-g="${g}" data-i="${i}">
                <span>${esc(name)}</span><b>${kcal} ккал</b>
              </button>`).join('')}
          </div>`).join('')}
      </details>
    </section>`;
}

// ---------- вкладка «Магазин» ----------
// Что купить и наесться. Порция — как обычно продаётся (пачка, банка, контейнер).
// Цифры примерные: у разных производителей калорийность немного отличается —
// точная цифра всегда на упаковке. Формат: название, ккал, белки, жиры, углеводы.
const SHOP = [
  {
    title: 'Наборы, чтобы наесться',
    note: 'Один продукт часто не насыщает (банан — 15 минут сытости). Бери пару: белок + объём.',
    items: [
      ['Творог 2% пачка + кефир 1% стакан', 310, 43, 6, 16],
      ['Курица гриль, четверть без кожи + огурцы', 290, 39, 10, 8],
      ['Гречка с курицей из кулинарии + салат из капусты', 470, 30, 14, 59],
      ['2 яйца + 2 хлебца + помидоры черри', 290, 17, 11, 30],
      ['Тунец в своём соку + хлебцы + огурец', 250, 33, 2, 24],
      ['Крабовые палочки + кефир стакан', 280, 19, 4, 29],
      ['Йогурт питьевой + яблоко', 270, 8, 4, 49],
    ],
  },
  {
    title: 'Молочное',
    items: [
      ['Творог 2%, пачка 200 г', 210, 36, 4, 7],
      ['Творог 5%, пачка 200 г', 240, 34, 10, 6],
      ['Кефир 1%, стакан 250 мл', 100, 7, 2, 9],
      ['Кефир 1%, бутылка 900 мл', 360, 27, 9, 36],
      ['Ряженка 2,5%, стакан 250 мл', 140, 7, 6, 11],
      ['Йогурт питьевой, бутылка 270 г', 190, 8, 4, 30],
      ['Йогурт натуральный без сахара, 125 г', 75, 5, 3, 7],
      ['Скир или «исландский» йогурт, 140 г', 90, 15, 0, 6],
      ['Сыр адыгейский, 100 г', 240, 18, 18, 2],
    ],
  },
  {
    title: 'Готовое мясо, рыба, яйца',
    items: [
      ['Курица гриль, четверть без кожи (150 г)', 250, 37, 10, 0],
      ['Куриная грудка в нарезке, 100 г', 120, 24, 2, 1],
      ['Тунец в собственном соку, банка', 130, 30, 1, 0],
      ['Крабовые палочки, упаковка 200 г', 180, 12, 2, 20],
      ['Яйца варёные, 2 шт.', 150, 13, 10, 1],
      ['Сельдь в масле, 100 г', 260, 17, 21, 0],
      ['Ветчина куриная, 100 г', 150, 14, 9, 3],
    ],
  },
  {
    title: 'Кулинария и готовая еда',
    items: [
      ['Гречка с курицей, контейнер 300 г', 390, 25, 12, 45],
      ['Курица с овощами, контейнер 300 г', 300, 30, 12, 15],
      ['Салат из капусты (без майонеза), 200 г', 90, 3, 4, 10],
      ['Винегрет, 200 г', 200, 4, 10, 24],
      ['Куриный суп, 300 г', 150, 10, 5, 15],
      ['Борщ, 300 г', 150, 5, 6, 18],
      ['Сырники, 2 шт.', 300, 18, 12, 30],
    ],
  },
  {
    title: 'Овощи и фрукты',
    items: [
      ['Огурцы, 3 шт. (300 г)', 45, 2, 0, 9],
      ['Помидоры черри, упаковка 250 г', 45, 2, 0, 10],
      ['Капуста квашеная, 200 г', 40, 2, 0, 8],
      ['Морковь сырая, 2 шт.', 60, 1, 0, 14],
      ['Яблоко', 80, 0, 0, 19],
      ['Груша', 90, 1, 0, 22],
      ['Мандарины, 3 шт.', 120, 2, 0, 28],
      ['Банан', 100, 1, 0, 23],
    ],
  },
  {
    title: 'Хлеб и снеки',
    items: [
      ['Хлебцы цельнозерновые, 3 шт.', 100, 3, 1, 20],
      ['Хлеб ржаной, 2 куска (60 г)', 130, 4, 1, 26],
      ['Лаваш тонкий, 1 лист', 180, 6, 1, 37],
      ['Попкорн без масла и сахара, 30 г', 110, 3, 1, 22],
      ['Орехи или семечки, горсть 30 г (осторожно — калорийно)', 180, 6, 15, 5],
    ],
  },
  {
    title: 'Сладкое полегче',
    note: 'Если тянет на сладкое — лучше это, чем шоколадный батончик.',
    items: [
      ['Зефир, 2 шт.', 160, 1, 0, 40],
      ['Пастила, 50 г', 160, 0, 0, 40],
      ['Мармелад, 50 г', 160, 0, 0, 40],
      ['Протеиновый батончик, 50 г', 200, 18, 7, 18],
      ['Горький шоколад, 2 дольки (20 г)', 110, 2, 8, 7],
      ['Мороженое пломбир в стаканчике (сливочное легче)', 200, 3, 11, 22],
    ],
  },
  {
    title: 'Напитки',
    items: [
      ['Кола или спрайт «без сахара», 0,5 л', 5, 0, 0, 0],
      ['Чай или кофе без сахара', 5, 0, 0, 1],
      ['Кофе с молоком без сахара (капучино, 300 мл)', 110, 6, 6, 9],
      ['Минеральная вода с лимоном', 0, 0, 0, 0],
    ],
  },
  {
    title: 'Приготовить дома',
    items: [
      ['Куриная грудка, 150 г', 165, 35, 3, 0],
      ['Куриные бёдра без кожи, 150 г', 220, 27, 12, 0],
      ['Минтай мороженый, 200 г', 140, 32, 2, 0],
      ['Гречка варёная, 200 г', 220, 8, 2, 43],
      ['Овсянка на воде, 250 г', 220, 8, 4, 38],
      ['Картофель отварной, 250 г', 200, 5, 0, 43],
      ['Замороженная овощная смесь, 300 г', 100, 5, 1, 18],
      ['Фасоль консервированная, полбанки', 200, 12, 1, 35],
    ],
  },
];

// Чего лучше не брать: много калорий, а сытости почти нет.
const SHOP_AVOID = [
  ['Чипсы, пачка 140 г', 750],
  ['Шаурма', 700],
  ['Сок, пакет 1 л', 450],
  ['Круассан или слойка', 350],
  ['Шоколадный батончик, 50 г', 250],
  ['Кола обычная, 0,5 л', 210],
  ['Сырок глазированный', 180],
  ['Холодный чай с сахаром, 0,5 л', 150],
];

function viewShop() {
  const k = dayKey();
  const can = budget(k);
  const left = can != null ? can - sum(mealsOn(k).map((m) => m.kcal)) : null;
  return `
    <header class="top">
      <div>
        <p class="eyebrow">Что купить и наесться</p>
        <h1>Магазин</h1>
      </div>
    </header>
    ${left != null ? `<p class="shop-left">${left > 0 ? `Сегодня можно ещё <b>${num(left)} ккал</b>` : 'Норма на сегодня уже съедена — бери самое лёгкое'}</p>` : ''}
    <p class="muted small" style="margin-bottom:12px">Нажми на продукт — он подставится в «Добавить еду». Калории примерные, точные — на упаковке.</p>
    ${SHOP.map((g, gi) => `
      <section class="card">
        <h2>${esc(g.title)}</h2>
        ${g.note ? `<p class="muted small">${esc(g.note)}</p>` : ''}
        <div class="fill-list">
          ${g.items.map(([name, kcal, p], i) => `
            <button class="fill-item ${left != null && kcal > left ? 'over' : ''}" data-act="shop-item" data-g="${gi}" data-i="${i}">
              <span>${esc(name)}${p >= 15 ? ' <em>много белка</em>' : ''}</span><b>${kcal} ккал</b>
            </button>`).join('')}
        </div>
      </section>`).join('')}
    <section class="card">
      <h2>Лучше не брать</h2>
      <p class="muted small">Много калорий, а наедаешься ненадолго.</p>
      <ul class="explain">
        ${SHOP_AVOID.map(([name, kcal]) => `<li><span>${esc(name)}</span><b>${kcal} ккал</b></li>`).join('')}
      </ul>
    </section>`;
}

// Экран «Тянет на еду»: напомнить зачем, вода, пауза 10 минут, лёгкие варианты.
function cravingSheet() {
  const k = dayKey();
  const can = budget(k);
  const eaten = sum(mealsOn(k).map((m) => m.kcal));
  const left = can != null ? can - eaten : null;
  const why = S.settings.why;
  const waitRunning = T.rest?.running && T.rest.label;
  const foods = LIGHT_FOODS.filter(([, kcal]) => left == null || left <= 0 ? kcal <= 100 : kcal <= Math.max(left, 100));
  return `
    ${sheetHead('Тянет на еду')}
    <p class="muted">Это нормально, тяга приходит волной и через 10–15 минут обычно стихает. Давай по шагам.</p>

    <h3>Зачем я это делаю</h3>
    ${why ? `<p class="why">${esc(why)}</p>` : ''}
    <label class="field" style="margin-top:${why ? '8px' : '0'}">
      <span>${why ? 'Изменить' : 'Напиши для себя одну фразу — она будет здесь каждый раз'}</span>
      <input maxlength="140" autocomplete="off" placeholder="Например: минус 15 кг к лету, лёгкость и здоровье" value="${esc(why)}" data-set="settings.why" data-type="str">
    </label>

    <h3>1. Выпей воды</h3>
    <p class="muted">Жажду часто путают с голодом. Выпей бутылку медленно.</p>
    <button class="btn block" data-act="craving-water">Выпил бутылку воды</button>

    <h3>2. Подожди 10 минут</h3>
    <p class="muted">Займись чем-нибудь: пройдись, умойся, почисти зубы — после этого есть хочется меньше.</p>
    <button class="btn block ${waitRunning ? '' : 'primary'}" data-act="craving-wait" ${waitRunning ? 'disabled' : ''}>${waitRunning ? 'Таймер идёт — смотри внизу экрана' : 'Запустить 10 минут'}</button>

    <h3>3. Всё ещё голоден — лёгкое</h3>
    <p class="muted">${left == null ? 'Выбери что-то лёгкое.' : left > 0 ? `На сегодня можно ещё ${num(left)} ккал. Выбери лёгкое — нажми, и оно запишется.` : 'Норма на сегодня уже съедена. Если совсем невмоготу — самое лёгкое, без хлеба и сладкого.'}</p>
    <div class="light-foods">
      ${foods.map(([name, kcal], i) => `<button class="chip-btn" data-act="craving-food" data-i="${LIGHT_FOODS.findIndex((f) => f[0] === name)}"><span>${esc(name)}</span> · ${kcal} ккал</button>`).join('')}
    </div>
    ${weekBalanceLine()}`;
}

// ---------- режим еды ----------
// Наборы приёмов пищи: название, время по умолчанию и доля дневной нормы в процентах.
const MEAL_PRESETS = {
  two: { label: 'Обед и ужин', slots: [['Обед', '13:00', 40], ['Перекус', '16:30', 20], ['Ужин', '19:30', 40]] },
  three: { label: '3 раза', slots: [['Завтрак', '09:00', 30], ['Обед', '13:30', 40], ['Ужин', '19:00', 30]] },
  four: { label: '3 раза + перекус', slots: [['Завтрак', '09:00', 25], ['Обед', '13:30', 35], ['Перекус', '16:30', 15], ['Ужин', '19:30', 25]] },
};

const toMin = (t) => {
  const [h, m] = String(t || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// Приёмы пищи по выбранному режиму: название и доля дневной нормы.
function mealSlots() {
  const preset = MEAL_PRESETS[S.settings.mealPlan.preset] || MEAL_PRESETS.two;
  return preset.slots.map(([name, , share]) => ({ name, share }));
}

// Карточка «Приёмы пищи»: без привязки ко времени — человек сам отмечает, что поел.
function mealsCard(k) {
  const can = budget(k);
  const slots = mealSlots();
  const marks = new Set(S.mealMarks[k] || []);
  const isToday = k === dayKey();
  const portion = (s) => (can != null ? Math.round((can * s.share) / 100 / 10) * 10 : null);
  const next = slots.findIndex((s, i) => !marks.has(i));

  // Подсказка — только сегодня: долго без еды, что дальше, или вечерний совет.
  let hint = '';
  let warn = false;
  if (isToday) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const meals = mealsOn(k);
    const last = meals.length ? Math.max(...meals.map((m) => toMin(m.time))) : null;
    if (last != null && nowMin - last >= 300 && nowMin < 22 * 60) {
      const h = Math.floor((nowMin - last) / 60);
      hint = `Без еды уже ${h} ${plural(h, ['час', 'часа', 'часов'])} — поешь сейчас, иначе к вечеру будет сильный голод.`;
      warn = true;
    } else if (nowMin >= 21 * 60 && next < 0) {
      hint = 'Вечер: если захочется есть — лучше кефир, творог или овощи. Тянет сильно — кнопка «Тянет на еду» в карточке «Калории».';
    } else if (next >= 0) {
      const p = portion(slots[next]);
      hint = `Дальше: ${slots[next].name.toLowerCase()}${p ? `, около ${num(p)} ккал` : ''}. Наедайся нормально — голод потом вернётся вечером.`;
    }
  }

  return `
    <section class="card">
      <div class="row between">
        <h2>Приёмы пищи</h2>
        <span class="muted small">нажми, когда поел</span>
      </div>
      <div class="slots" style="grid-template-columns:repeat(${slots.length},1fr)">
        ${slots.map((s, i) => `
          <button class="slot ${marks.has(i) ? 'done' : ''} ${isToday && i === next ? 'next' : ''}" data-act="meal-mark" data-i="${i}" aria-pressed="${marks.has(i)}">
            <span>${esc(s.name)}</span>
            <b>${marks.has(i) ? ICON.check : portion(s) != null ? `~${num(portion(s))}` : '—'}</b>
            <small>${marks.has(i) ? 'поел' : 'ккал'}</small>
          </button>`).join('')}
      </div>
      ${hint ? `<p class="meal-hint ${warn ? 'warn' : ''}">${warn ? ICON.alert : ''}${esc(hint)}</p>` : ''}
    </section>`;
}

// Итог дня для календаря: 'ok' — съедено не больше нормы, 'over' — перебор, null — еда не записана.
function foodStatus(k) {
  const eaten = sum(mealsOn(k).map((m) => m.kcal));
  const can = budget(k);
  if (!eaten || can == null) return null;
  return eaten <= can ? 'ok' : 'over';
}

// Какая доля нормы упражнений сделана в день k (0…1) — для колец календаря.
function exProgress(k) {
  const d = S.days[k];
  if (!d) return 0;
  const parts = EXS.map((ex) => {
    const g = d.goal?.[ex] ?? levelOn(S, ex, k);
    return g > 0 ? Math.min(1, sum(d[ex]) / g) : 0;
  });
  return sum(parts) / parts.length;
}

// Окно-календарь: месяц, у каждого дня кольцо тренировок и точка калорий.
function calendarSheet() {
  const [y, m] = ui.calMonth.split('-').map(Number);
  const today = dayKey();
  const first = new Date(y, m - 1, 1, 12);
  const daysInMonth = new Date(y, m, 0).getDate();
  const offset = (first.getDay() + 6) % 7; // понедельник — первый день недели
  const r = 15;
  const c = 2 * Math.PI * r;
  let full = 0;
  let foodOk = 0;
  let waterOk = 0;
  let moveOk = 0;
  let past = 0;
  const wGoal = S.targets.water;
  const mGoal = S.targets.move;
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<span></span>');
  for (let d = 1; d <= daysInMonth; d++) {
    const k = `${y}-${pad(m)}-${pad(d)}`;
    const future = k > today;
    const p = future ? 0 : exProgress(k);
    const food = future ? null : foodStatus(k);
    const water = !future && wGoal > 0 && (S.water[k] || 0) >= wGoal;
    const kcal = actOn(k)?.kcal;
    const move = !future && mGoal > 0 && kcal != null && kcal >= mGoal;
    if (!future) {
      past++;
      if (p >= 1) full++;
      if (food === 'ok') foodOk++;
      if (water) waterOk++;
      if (move) moveOk++;
    }
    const note = future ? '' : `, тренировки ${Math.round(p * 100)}%${food === 'ok' ? ', калории в норме' : food === 'over' ? ', перебор калорий' : ''}${water ? ', вода в норме' : ''}${move ? ', активность выполнена' : ''}`;
    cells.push(`
      <button class="cal-day ${k === today ? 'today' : ''} ${p >= 1 ? 'full' : ''}" data-act="cal-day" data-v="${k}" ${future ? 'disabled' : ''}
              aria-label="${esc(fmtDay(k))}${note}">
        <span>${d}</span>
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle class="trk" cx="18" cy="18" r="${r}"/>
          ${p > 0 ? `<circle class="val" cx="18" cy="18" r="${r}" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 18 18)"/>` : ''}
        </svg>
        <b class="cal-dots">
          <i class="${food || ''}"></i>
          <i class="${water ? 'water' : ''}"></i>
          <i class="${move ? 'move' : ''}"></i>
        </b>
      </button>`);
  }
  const title = first.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', '');
  const isCurrent = `${y}-${pad(m)}` === today.slice(0, 7);
  return `
    ${sheetHead('Календарь')}
    <div class="datenav">
      <button class="icon-btn" data-act="cal-month" data-d="-1" aria-label="Предыдущий месяц">${ICON.left}</button>
      <span>${esc(cap(title))}</span>
      <button class="icon-btn" data-act="cal-month" data-d="1" aria-label="Следующий месяц" ${isCurrent ? 'disabled' : ''}>${ICON.right}</button>
    </div>
    <div class="cal-grid cal-head">${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div>
    <div class="legend">
      <span><i class="key-ring"></i>кольцо — отжимания и пресс</span>
      <span><i class="key-ok"></i>калории в норме</span>
      <span><i class="key-over"></i>перебор калорий</span>
      <span><i class="key-water"></i>вода</span>
      <span><i class="key-move"></i>активность</span>
    </div>
    <p class="muted small" style="margin-top:4px">Точки под кольцом всегда в одном порядке: еда, вода, активность. Нет точки — цель не выполнена или не записана.</p>
    ${past ? `
      <ul class="explain">
        <li><span>Полная норма тренировок</span><b>${full} из ${past} ${plural(past, ['дня', 'дней', 'дней'])}</b></li>
        <li><span>Калории в норме</span><b>${foodOk} из ${past} ${plural(past, ['дня', 'дней', 'дней'])}</b></li>
        ${wGoal ? `<li><span>Вода — норма выпита</span><b>${waterOk} из ${past} ${plural(past, ['дня', 'дней', 'дней'])}</b></li>` : ''}
        ${mGoal ? `<li><span>Цель по активности</span><b>${moveOk} из ${past} ${plural(past, ['дня', 'дней', 'дней'])}</b></li>` : ''}
      </ul>` : ''}
    <p class="muted small" style="margin-top:10px">Нажми на день, чтобы открыть его и посмотреть или дописать записи.</p>`;
}

// Полоска «съедено из нормы». bonus — надбавка к норме за активность сверх цели.
function calMeter(eaten, target, bonus = 0) {
  const p = target > 0 ? eaten / target : 0;
  const state = p > 1 ? 'crit' : p >= 0.9 ? 'warn' : 'ok';
  return `
    <div class="meter ${state}" role="img" aria-label="Съедено ${eaten} из ${target} килокалорий">
      <i style="width:${Math.min(100, p * 100).toFixed(1)}%"></i>
    </div>
    <div class="eq">
      <div><span>Норма</span><b>${num(target - bonus)}</b></div>
      <div><span>Съедено</span><b>− ${num(eaten)}</b></div>
      ${bonus > 0 ? `<div><span>За активность</span><b>+ ${num(bonus)}</b></div>` : ''}
    </div>`;
}

// Полоска «сделано из цели» для активных калорий и шагов.
function actMeter(done, goal, unit, label) {
  const p = goal > 0 ? Math.min(1, done / goal) : 0;
  const tail = done >= goal
    ? `<span class="state good">${ICON.check}выполнено</span>`
    : `<span class="state">осталось ${num(goal - done)}</span>`;
  return `
    <div class="meter act" role="img" aria-label="${label}: ${done} из ${goal}">
      <i style="width:${(p * 100).toFixed(1)}%"></i>
    </div>
    <p class="meter-cap"><span><b>${num(done)}</b> из ${num(goal)} ${unit}</span>${tail}</p>`;
}

// Карточка «Активность»: сколько ещё нужно потратить и сколько пройдено шагов.
function activityCard(k) {
  const a = actOn(k);
  const { move, steps } = S.targets;
  const kcal = a?.kcal ?? 0;
  const left = move - kcal;
  let head = '';
  if (move && left > 0) {
    head = `<p class="muted">Нужно потратить ещё</p><p class="stat">${num(left)}<small>ккал</small></p>`;
  } else if (move) {
    head = `<p class="badge">${ICON.check}Цель по активности выполнена</p>
      ${left < 0 ? `<p class="muted">Сверх цели ${num(-left)} ккал — на столько же выросла норма еды.</p>` : ''}`;
  }
  return `
    <section class="card">
      <div class="row between">
        <h2>Активность</h2>
        <div class="row gap">
          <button class="btn small" data-act="health-paste">Из «Здоровья»</button>
          <button class="btn small" data-act="activity-sheet">Вручную</button>
        </div>
      </div>
      ${head}
      ${move ? actMeter(kcal, move, 'ккал потрачено', 'Активные калории') : ''}
      ${steps ? actMeter(a?.steps ?? 0, steps, 'шагов', 'Шаги') : ''}
      ${a ? '' : '<p class="muted small" style="margin-top:10px">Перепиши сюда шаги и «Подвижность» из приложения «Фитнес» на iPhone.</p>'}
    </section>`;
}

// Карточка «Вода»: кружок = одна бутылка 250 мл. Нажал на пустой — отметил выпитым
// (вместе со всеми до него), нажал на последний закрашенный — снял отметку.
function waterCard(k) {
  const goal = S.targets.water;
  if (!goal) return '';
  const n = S.water[k] || 0;
  const total = Math.min(Math.max(goal, n), 16);
  const dots = Array.from({ length: total }, (_, i) => {
    const on = i < n;
    const label = on && i === n - 1 ? 'Снять отметку с последней бутылки' : `Выпито ${i + 1} ${plural(i + 1, ['бутылка', 'бутылки', 'бутылок'])}`;
    return `<button class="drop ${on ? 'on' : ''} ${i >= goal ? 'extra' : ''}" data-act="water" data-v="${i + 1}" aria-label="${label}" aria-pressed="${on}"></button>`;
  }).join('');
  const liters = num((n * 250) / 1000, 2).replace(/,?0+$/, '') || '0';
  return `
    <section class="card" style="--c:var(--c-water)">
      <div class="row between">
        <h2>Вода</h2>
        <span class="muted">${n >= goal ? `<span class="state good">${ICON.check}норма</span>` : `${n} из ${goal} · ${liters} л`}</span>
      </div>
      <div class="drops">${dots}</div>
      <p class="muted small">Кружок — бутылка 250 мл. Нажми, когда выпил; нажми ещё раз на последний, чтобы снять.</p>
    </section>`;
}

// ---------- «Уже можно?» ----------
// Личный счётчик: раз в N дней. Человек сам отмечает «было сегодня»,
// карточка показывает, можно ли уже, и сколько дней держится.
// Слова на экране нарочно нейтральные.
function pauseStats() {
  const log = S.pauseLog;
  const today = dayKey();
  const last = log.at(-1) || null;
  let best = 0;
  for (let i = 1; i < log.length; i++) best = Math.max(best, diffDays(log[i - 1].date, log[i].date));
  const since = last ? diffDays(last.date, today) : null;
  if (since != null) best = Math.max(best, since);
  return { last, since, best };
}

function pauseCard() {
  const interval = S.targets.pause;
  if (!interval) return '';
  const today = dayKey();
  const { last, since, best } = pauseStats();
  const allowed = !last || since >= interval;
  const markedToday = last?.date === today;

  let sub;
  if (!last) sub = 'Отметь, когда будет, — от этого дня пойдёт отсчёт.';
  else if (allowed) sub = `Прошло ${days(since)}.`;
  else sub = `Можно с ${esc(fmtDay(addDays(last.date, interval)))} — ещё ${days(interval - since)}.`;

  // Первые пару часов после отметки — подсказка про тягу к еде.
  let after = '';
  if (markedToday && last.time) {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes() - toMin(last.time);
    if (mins >= 0 && mins <= 120) {
      after = `<p class="meal-hint warn">${ICON.alert}Ближайший час может сильно тянуть к еде — это нормально. Выпей воды, сходи в душ или пройдись. Если тянет сильно — кнопка «Тянет на еду» в «Калориях».</p>`;
    }
  }

  return `
    <section class="card pause ${allowed ? 'yes' : 'no'}">
      <h2>Уже можно?</h2>
      <p class="pause-answer">${allowed ? 'Да' : 'Нет'}</p>
      <p class="muted">${sub}</p>
      ${since != null && since > 0 ? `<p class="small" style="margin-top:6px">Держишься ${days(since)}${best > since ? ` · рекорд ${days(best)}` : since >= best && since > 1 ? ' · это твой рекорд' : ''}</p>` : ''}
      ${after}
      ${markedToday
        ? '<button class="link" data-act="pause-undo">Отменить отметку за сегодня</button>'
        : '<button class="btn block" data-act="pause-mark">Было сегодня</button>'}
    </section>`;
}

// Полоска последних семи дней: видно, где норма выполнена, и можно открыть прошлый день.
const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

function weekStrip(sel) {
  const today = dayKey();
  const cells = Array.from({ length: 7 }, (_, i) => {
    const k = addDays(today, i - 6);
    const st = dayStatus(k);
    const date = keyToDate(k);
    const note = st === 'done' ? ', норма выполнена' : st === 'part' ? ', выполнено частично' : '';
    return `
      <button class="strip-day ${st} ${k === sel ? 'on' : ''}" data-act="view-day" data-v="${k}"
              aria-pressed="${k === sel}" aria-label="${esc(fmtLong(k))}${note}">
        <span>${WD[date.getDay()]}</span>
        <b>${date.getDate()}</b>
        <i>${st === 'done' ? ICON.check : ''}</i>
      </button>`;
  });
  return `<div class="strip">${cells.join('')}</div>`;
}

// Напоминание сохранить копию: записи живут только на телефоне.
function backupCard() {
  const today = dayKey();
  const first = Object.keys(S.days).sort()[0];
  const s = S.settings;
  if (!first || diffDays(first, today) < 14) return '';
  if (s.lastExport && diffDays(s.lastExport, today) < 30) return '';
  if (s.backupSnooze && today < s.backupSnooze) return '';
  return `
    <section class="card">
      <h2>Сохрани копию записей</h2>
      <p class="muted">Все записи хранятся только на этом телефоне. ${s.lastExport ? `Последняя копия — ${esc(fmtDay(s.lastExport))}.` : 'Копии пока нет.'} Это минута: файл можно положить в «Файлы» или отправить себе.</p>
      <div class="row gap" style="margin-top:12px">
        <button class="btn small primary grow" data-act="export">Сохранить копию</button>
        <button class="btn small grow" data-act="backup-later">Позже</button>
      </div>
    </section>`;
}

// ---------- Сегодня ----------
function installTip() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (standalone || S.settings.hideInstallTip) return '';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return `
    <section class="card tip-card">
      <div class="grow">
        <h2>Поставь на экран «Домой»</h2>
        <p class="muted">${ios
          ? 'Внизу Safari нажми «Поделиться», затем «На экран „Домой“». Приложение будет открываться как обычная программа и работать без интернета.'
          : 'Открой эту страницу на iPhone в Safari, нажми «Поделиться», затем «На экран „Домой“».'}</p>
      </div>
      <button class="icon-btn" data-act="hide-tip" aria-label="Скрыть подсказку">${ICON.close}</button>
    </section>`;
}

function exCard(ex, d, k) {
  const goal = goalOn(k, ex);
  const target = S.targets[ex];
  const sets = d[ex] || [];
  const done = sum(sets);
  const left = Math.max(0, goal - done);
  const hint = splitSets(goal);
  const nextHint = hint[Math.min(sets.length, hint.length - 1)] || 1;
  const size = ui.setSize[ex] ?? (left > 0 ? Math.min(left, nextHint) : nextHint);
  return `
    <section class="card" style="--c:var(--c-${ex})">
      <div class="ex-head">
        ${ring(done, goal)}
        <div class="ex-info grow">
          <h2>${EX[ex].name}</h2>
          <p class="muted">Норма дня: ${goal}${goal < target ? ` · идём к ${target}` : ' · это полная цель'}</p>
          ${done >= goal
            ? `<p class="badge">${ICON.check}Норма выполнена</p>`
            : `<p class="muted">Осталось ${left} · по плану ${hint.join(' + ')}</p>`}
        </div>
      </div>
      ${sets.length ? `<div class="chips" aria-label="Записанные подходы">${sets.map((n) => `<span class="chip">${n}</span>`).join('')}</div>` : ''}
      <div class="ex-controls">
        <div class="stepper">
          <button type="button" data-act="set-step" data-ex="${ex}" data-d="-1" aria-label="Меньше">−</button>
          <input id="set-${ex}" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${size}" aria-label="Повторений в подходе" data-change="set-size" data-ex="${ex}">
          <button type="button" data-act="set-step" data-ex="${ex}" data-d="1" aria-label="Больше">+</button>
        </div>
        <button class="btn primary grow" data-act="add-set" data-ex="${ex}">Записать подход</button>
      </div>
      ${sets.length ? `<button class="link" data-act="undo-set" data-ex="${ex}">Отменить последний подход (${sets.at(-1)})</button>` : ''}
    </section>`;
}

function viewToday() {
  const today = dayKey();
  const k = ui.viewDay;
  const isToday = k === today;
  const d = S.days[k] || { pushups: [], abs: [] };
  const st = streak();
  const fs = foodStreak();
  const can = budget(k);
  const eaten = sum(mealsOn(k).map((m) => m.kcal));
  const w = latestWeight();
  // Блоки главного экрана — по отдельности, чтобы выводить в порядке, который выбрал человек.
  const blocks = {
    balance: balanceCard(k, eaten),
    pushups: exCard('pushups', d, k),
    abs: exCard('abs', d, k),
    calories: caloriesCard(k, can, eaten, isToday),
    meals: mealsCard(k),
    water: waterCard(k),
    pause: isToday ? pauseCard() : '',
    activity: activityCard(k),
    weight: weightMini(w),
  };
  const title = isToday ? 'Сегодня' : k === addDays(today, -1) ? 'Вчера' : cap(keyToDate(k).toLocaleDateString('ru-RU', { weekday: 'long' }));
  return `
    <header class="top">
      <div>
        <p class="eyebrow">${esc(isToday ? cap(fmtLong(k)) : cap(fmtDay(k)))}</p>
        <h1>${title}</h1>
      </div>
      <div class="row gap">
        <button class="icon-btn" data-act="calendar" aria-label="Календарь">${ICON.plan}</button>
        <button class="icon-btn" data-act="settings" aria-label="Настройки">${ICON.sliders}</button>
      </div>
    </header>
    ${weekStrip(k)}
    ${isToday
      ? ((st > 0 || fs > 1)
        ? `<p class="streak"><i></i>${[st > 0 ? `Тренировки ${days(st)} подряд` : '', fs > 1 ? `калории в норме ${days(fs)} подряд` : ''].filter(Boolean).join(' · ')}</p>`
        : '')
      : `<p class="past-note">Это прошлый день — всё, что запишешь, попадёт в него.
           <button class="link" data-act="view-day" data-v="${today}">Вернуться к сегодня</button></p>`}
    ${isToday ? installTip() : ''}
    ${ui.arrange ? arrangeCard() : blockOrder().map((id) => blocks[id] || '').join('')}
    ${isToday && !ui.arrange ? backupCard() : ''}
    ${ui.arrange ? '' : '<button class="link center arrange-link" data-act="arrange">Изменить порядок блоков</button>'}`;
}

function caloriesCard(k, can, eaten, isToday) {
  return `
    <section class="card">
      <div class="row between">
        <h2>Калории</h2>
        <button class="btn small" data-act="add-meal">Добавить еду</button>
      </div>
      ${can != null
        ? `${eatStat(can, eaten, 'stat', k)}${calMeter(eaten, can, moveBonus(k))}
           ${isToday ? '<button class="btn block craving-btn" data-act="craving">Тянет на еду? Нажми сюда</button>' : ''}`
        : '<p class="muted">Запиши вес — и здесь появится норма на день.</p>'}
    </section>`;
}

function weightMini(w) {
  return `
    <section class="card">
      <div class="row between">
        <div>
          <h2>Вес</h2>
          <p class="muted">${w ? `${kgFmt(w.kg)} кг · записан ${agoLabel(w.date)}` : 'Ещё не записан'}</p>
        </div>
        <button class="btn small" data-act="weight-sheet">Записать</button>
      </div>
    </section>`;
}

// ---------- порядок блоков на главном экране ----------
const BLOCKS = [
  ['balance', 'Съел / Потратил'],
  ['pushups', 'Отжимания'],
  ['abs', 'Пресс'],
  ['calories', 'Калории'],
  ['meals', 'Приёмы пищи'],
  ['water', 'Вода'],
  ['pause', 'Уже можно?'],
  ['activity', 'Активность'],
  ['weight', 'Вес'],
];

// Порядок, который выбрал человек; новые блоки, которых ещё нет в его списке, — в конец.
function blockOrder() {
  const ids = BLOCKS.map(([id]) => id);
  const saved = (S.settings.blockOrder || []).filter((id) => ids.includes(id));
  return [...saved, ...ids.filter((id) => !saved.includes(id))];
}

function arrangeCard() {
  const order = blockOrder();
  const name = (id) => BLOCKS.find(([b]) => b === id)[1];
  return `
    <section class="card">
      <h2>Порядок блоков</h2>
      <p class="muted small">Стрелками двигай блок выше или ниже.</p>
      <div class="arrange-list">
        ${order.map((id, i) => `
          <div class="arrange-row">
            <span>${esc(name(id))}</span>
            <button class="icon-btn" data-act="block-move" data-id="${id}" data-d="-1" aria-label="Выше: ${esc(name(id))}" ${i === 0 ? 'disabled' : ''}>${ICON.up}</button>
            <button class="icon-btn" data-act="block-move" data-id="${id}" data-d="1" aria-label="Ниже: ${esc(name(id))}" ${i === order.length - 1 ? 'disabled' : ''}>${ICON.down}</button>
          </div>`).join('')}
      </div>
      <button class="btn primary block" data-act="arrange">Готово</button>
      <button class="link center" style="width:100%" data-act="arrange-reset">Вернуть как было</button>
    </section>`;
}

// ---------- Таймер ----------
const REST_PRESETS = [30, 45, 60, 90, 120];

function restState() {
  const r = T.rest;
  return !r ? 'idle' : r.running ? 'run' : r.done ? 'done' : 'pause';
}

function viewTimer() {
  const st = restState();
  const sec = S.settings.restSec;
  const swRun = T.sw.running;
  const swHas = swRun || swElapsed() > 0;
  const restNote = {
    idle: `Отдых между подходами: ${sec} с`,
    run: 'Отдыхаем…',
    pause: 'Пауза',
    done: 'Отдых окончен — следующий подход',
  }[st];
  const restPanel = `
    <section class="card timer">
      <p class="timer-digits ${st === 'done' ? 'done' : ''}" data-tick="rest"></p>
      <div class="track"><i data-tick="rest-bar"></i></div>
      <p class="muted center">${restNote}</p>
      <div class="chips">
        ${REST_PRESETS.map((v) => `<button class="chip-btn ${v === sec ? 'on' : ''}" data-act="rest-preset" data-v="${v}">${v} с</button>`).join('')}
      </div>
      <div class="row gap">
        ${st === 'run' ? '<button class="btn primary grow" data-act="rest-pause">Пауза</button>' : ''}
        ${st === 'pause' ? '<button class="btn primary grow" data-act="rest-resume">Продолжить</button>' : ''}
        ${st === 'idle' || st === 'done' ? `<button class="btn primary grow" data-act="rest-start">${st === 'done' ? 'Ещё раз' : 'Старт'}</button>` : ''}
        ${st === 'run' || st === 'pause' ? '<button class="btn grow" data-act="rest-reset">Сброс</button>' : ''}
      </div>
    </section>
    <p class="muted center">После каждого записанного подхода отдых запускается сам.</p>`;
  const swPanel = `
    <section class="card timer">
      <p class="timer-digits" data-tick="sw"></p>
      <p class="muted center">Для планки, растяжки и всего, что делается на время</p>
      <div class="row gap">
        <button class="btn primary grow" data-act="sw-toggle">${swRun ? 'Пауза' : swHas ? 'Продолжить' : 'Старт'}</button>
        ${swHas ? '<button class="btn grow" data-act="sw-reset">Сброс</button>' : ''}
      </div>
    </section>`;
  return `
    <header class="top">
      <div>
        <p class="eyebrow">Отдых и секундомер</p>
        <h1>Таймер</h1>
      </div>
    </header>
    <div class="seg" style="margin-bottom:12px">
      <button class="${ui.timerMode === 'rest' ? 'on' : ''}" data-act="timer-mode" data-v="rest">Отдых</button>
      <button class="${ui.timerMode === 'sw' ? 'on' : ''}" data-act="timer-mode" data-v="sw">Секундомер</button>
    </div>
    ${ui.timerMode === 'rest' ? restPanel : swPanel}`;
}

// ---------- Еда ----------
function viewFood() {
  const k = ui.foodDate;
  const isToday = k === dayKey();
  const meals = mealsOn(k);
  const n = norm();
  const eaten = sum(meals.map((m) => m.kcal));
  const macro = (key) => sum(meals.map((m) => m[key] || 0));
  const hasMacros = meals.some((m) => m.protein != null || m.fat != null || m.carbs != null);
  const can = budget(k);

  const summary = can != null
    ? `${eatStat(can, eaten, 'hero', k)}${calMeter(eaten, can, moveBonus(k))}`
    : `<p class="muted">Съедено за день</p>
       <p class="hero">${num(eaten)}<small>ккал</small></p>
       <p class="muted" style="margin-top:8px">Запиши вес — и появится норма на день.</p>`;

  const macros = hasMacros
    ? `<div class="macros">
        <div><b>${macro('protein')} г</b><span>белки${n ? ` из ${n.protein}` : ''}</span></div>
        <div><b>${macro('fat')} г</b><span>жиры${n ? ` из ${n.fat}` : ''}</span></div>
        <div><b>${macro('carbs')} г</b><span>углеводы${n ? ` из ${n.carbs}` : ''}</span></div>
      </div>`
    : '';

  const list = meals.length
    ? meals
        .map((m) => {
          const bits = [m.time];
          if (m.protein != null) bits.push(`Б ${m.protein}`);
          if (m.fat != null) bits.push(`Ж ${m.fat}`);
          if (m.carbs != null) bits.push(`У ${m.carbs}`);
          return `
            <button class="meal" data-act="edit-meal" data-id="${m.id}">
              <span class="thumb">${m.photoId ? `<img data-photo="${m.photoId}" alt="" hidden>` : ICON.plate}</span>
              <span class="meal-main"><b>${esc(m.name)}</b><small>${esc(bits.join(' · '))}</small></span>
              <span class="meal-kcal">${num(m.kcal)} <small>ккал</small></span>
            </button>`;
        })
        .join('')
    : '<p class="empty">Пока ничего не записано. Сфотографируй еду или введи калории вручную.</p>';

  return `
    <header class="top">
      <div>
        <p class="eyebrow">Дневник питания</p>
        <h1>Еда</h1>
      </div>
    </header>
    <div class="datenav">
      <button class="icon-btn" data-act="food-day" data-d="-1" aria-label="Предыдущий день">${ICON.left}</button>
      <span>${isToday ? 'Сегодня, ' : ''}${esc(fmtDay(k))}</span>
      <button class="icon-btn" data-act="food-day" data-d="1" aria-label="Следующий день" ${isToday ? 'disabled' : ''}>${ICON.right}</button>
    </div>
    <section class="card">${summary}${macros}</section>
    <button class="btn primary block" style="margin:0 0 12px" data-act="add-meal">${ICON.camera}Добавить еду</button>
    <section class="card meals">
      <h2>Что съедено</h2>
      ${list}
    </section>
    <button class="btn block" data-act="tab" data-tab="shop">${ICON.bag}Что купить и наесться — список</button>`;
}

// ---------- Вес ----------
// pts — записи веса за период. trend — сглаженная линия для тех же дней (или null,
// если записей мало): тогда линия идёт по тренду, а сами записи остаются точками.
function weightChart(pts, trend) {
  const W = 340, H = 200, L = 38, R = 48, Tp = 16, B = 26;
  const iw = W - L - R;
  const ih = H - Tp - B;
  const x0 = pts[0].date;
  const span = Math.max(1, diffDays(x0, pts.at(-1).date));
  const vals = [...pts, ...(trend || [])].map((p) => p.kg);
  const vMin = Math.min(...vals);
  const vMax = Math.max(...vals);
  // Небольшой запас сверху и снизу, чтобы линия не прилипала к краям графика.
  const room = Math.max(0.2, (vMax - vMin) * 0.12);
  const { lo, hi, step } = niceScale(vMin - room, vMax + room);
  const X = (k) => L + (diffDays(x0, k) / span) * iw;
  const Y = (v) => Tp + (1 - (v - lo) / (hi - lo)) * ih;
  const dec = step < 1 ? 1 : 0;

  let grid = '';
  for (let v = lo; v <= hi + step / 2; v += step) {
    const y = Y(v).toFixed(1);
    grid += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/>
      <text class="tick" x="${L - 6}" y="${y}" dy="3.5" text-anchor="end">${num(v, dec)}</text>`;
  }

  const P = pts.map((p) => ({ x: X(p.date), y: Y(p.kg) }));
  const main = trend ? trend.map((p) => ({ x: X(p.date), y: Y(p.kg) })) : P;
  const xy = (p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  const line = main.map((p, i) => `${i ? 'L' : 'M'}${xy(p)}`).join('');
  const base = Tp + ih;
  const area = `${line}L${main.at(-1).x.toFixed(1)},${base}L${main[0].x.toFixed(1)},${base}Z`;
  const last = P.at(-1);
  const dotAt = (p, cls, r) => `<circle class="${cls}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}"/>`;
  let dots;
  if (trend) dots = P.map((p) => dotAt(p, 'dot raw', 3)).join('') + dotAt(main.at(-1), 'dot', 4.5);
  else dots = (pts.length <= 14 ? P.slice(0, -1).map((p) => dotAt(p, 'dot', 3.5)).join('') : '') + dotAt(last, 'dot', 4.5);

  charts.set('weight', {
    kind: 'line',
    W,
    pts: P.map((p, i) => ({ x: p.x, y: p.y, value: `${kgFmt(pts[i].kg)} кг`, label: fmtDay(pts[i].date) })),
  });

  return `
    <div class="chart" data-chart="weight" tabindex="0" role="img" style="--c:var(--c-weight)"
         aria-label="График веса: ${kgFmt(pts[0].kg)} кг ${fmtDay(pts[0].date)}, ${kgFmt(pts.at(-1).kg)} кг ${fmtDay(pts.at(-1).date)}">
      <svg viewBox="0 0 ${W} ${H}">
        ${grid}
        <path class="area" d="${area}"/>
        <path class="line" d="${line}"/>
        <line class="xhair" x1="0" x2="0" y1="${Tp}" y2="${base}" visibility="hidden"/>
        ${dots}
        <circle class="dot hover" r="5" visibility="hidden"/>
        <text class="endlabel" x="${(last.x + 9).toFixed(1)}" y="${last.y.toFixed(1)}" dy="4">${kgFmt(pts.at(-1).kg)}</text>
        <text class="tick" x="${L}" y="${H - 6}">${fmtShort(pts[0].date)}</text>
        <text class="tick" x="${W - R}" y="${H - 6}" text-anchor="end">${fmtShort(pts.at(-1).date)}</text>
      </svg>
      <div class="tip" hidden></div>
    </div>
    ${trend ? `
      <div class="legend" style="--c:var(--c-weight)">
        <span><i class="key-dot"></i>записи веса</span>
        <span><i class="key-line"></i>тренд — без суточных скачков</span>
      </div>` : ''}`;
}

// Строки под текущим весом: темп за последние недели и путь до желаемого веса.
function weightOutlook(w) {
  if (!w) return '';
  const today = dayKey();
  const pace = weightPace(S.weights, today);
  const goalKg = S.profile.goalKg;
  const lines = [];
  if (pace != null) {
    lines.push(Math.abs(pace) < 0.05
      ? 'Темп: вес держится на месте'
      : `Темп: ${pace > 0 ? '+' : '−'}${num(Math.abs(pace), 1)} кг в неделю`);
  }
  if (goalKg) {
    const diff = goalKg - w.kg;
    if (Math.abs(diff) < 0.05) {
      lines.push(`Желаемый вес ${kgFmt(goalKg)} кг достигнут`);
    } else {
      let text = `До желаемых ${kgFmt(goalKg)} кг осталось ${kgFmt(Math.abs(diff))} кг`;
      if (pace != null && Math.abs(pace) >= 0.05) {
        const weeks = diff / pace;
        if (weeks > 0 && weeks <= 104) {
          const eta = keyToDate(addDays(today, Math.round(weeks * 7)));
          const sameYear = eta.getFullYear() === keyToDate(today).getFullYear();
          text += ` — при таком темпе примерно к ${eta.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })}`;
        } else if (weeks <= 0) {
          text += ' — пока вес к ним не движется';
        }
      }
      lines.push(text);
    }
  }
  return `
    ${lines.map((t) => `<p class="muted">${esc(t)}</p>`).join('')}
    ${goalKg ? '' : '<button class="link" style="padding-top:6px" data-act="settings">Указать желаемый вес</button>'}`;
}

function normCard(n) {
  if (!n) {
    return `
      <section class="card">
        <h2>Норма калорий</h2>
        <p class="muted">Запиши вес и заполни данные о себе в настройках — приложение посчитает, сколько калорий можно в день.</p>
        <button class="btn small" style="margin-top:12px" data-act="settings">Открыть настройки</button>
      </section>`;
  }
  const g = GOALS[S.profile.goal] || GOALS.keep;
  const wk = Math.abs(n.weeklyKg);
  const trend = wk < 0.05 ? 'Вес должен держаться на месте.' : `Это примерно ${n.weeklyKg < 0 ? '−' : '+'}${num(wk, 1)} кг в неделю.`;
  return `
    <section class="card">
      <h2>Норма калорий</h2>
      <p class="stat">${num(n.target)}<small>ккал в день</small></p>
      <ul class="explain">
        <li><span>Покой и обычные дела за день</span><b>${num(n.base)}</b></li>
        <li><span>Плюс активность — цель ${num(S.targets.move)} ккал</span><b>${num(n.tdee)}</b></li>
        <li><span>Цель «${g.label.toLowerCase()}» — ${g.note}</span><b>${num(n.target)}</b></li>
        <li><span>Белки / жиры / углеводы</span><b>${n.protein} / ${n.fat} / ${n.carbs} г</b></li>
      </ul>
      <p class="muted" style="margin-top:8px">${trend} Норма рассчитана на то, что за день ты тратишь ${num(S.targets.move)} активных ккал. Потратишь больше — в этот день можно съесть на столько же больше. Пересчитывается сама при каждой записи веса.${n.floored ? ' Ниже этой цифры опускаться не стоит без врача.' : ''}</p>
      <button class="btn small" style="margin-top:12px" data-act="settings">Изменить данные и цели</button>
    </section>`;
}

function viewWeight() {
  const w = latestWeight();
  const range = ui.weightRange;
  const from = range ? addDays(dayKey(), -range) : '0000-00-00';
  const pts = S.weights.filter((x) => x.date >= from);
  const delta = pts.length >= 2 ? pts.at(-1).kg - pts[0].kg : null;
  const deltaText = delta == null
    ? ''
    : Math.abs(delta) < 0.05
      ? 'без изменений'
      : `${delta > 0 ? '+' : '−'}${kgFmt(Math.abs(delta))} кг`;
  const history = S.weights.slice(-30).reverse();
  // Тренд считаем по всем записям, а показываем для выбранного периода.
  // При пяти и более записях он заметно полезнее ломаной линии.
  const trend = pts.length >= 5 ? weightTrend(S.weights).filter((x) => x.date >= from) : null;

  return `
    <header class="top">
      <div>
        <p class="eyebrow">Вес и норма калорий</p>
        <h1>Вес</h1>
      </div>
    </header>
    <section class="card">
      <p class="muted">${w ? `Последняя запись — ${agoLabel(w.date)}` : 'Вес ещё не записан'}</p>
      <p class="hero">${w ? kgFmt(w.kg) : '—'}<small>кг</small></p>
      ${weightOutlook(w)}
      <form data-form="weight" class="row gap" style="margin-top:14px" novalidate>
        <label class="field grow" style="margin:0">
          <input name="kg" inputmode="decimal" enterkeyhint="done" autocomplete="off" placeholder="Вес сегодня, кг" aria-label="Вес сегодня, кг">
        </label>
        <button class="btn primary">Записать</button>
      </form>
    </section>
    ${normCard(norm())}
    <section class="card">
      <div class="row between">
        <h2>Как меняется вес</h2>
        <span class="muted">${deltaText}</span>
      </div>
      <div class="chips">
        ${[[30, '30 дней'], [90, '90 дней'], [0, 'Всё время']].map(([v, label]) => `<button class="chip-btn ${v === range ? 'on' : ''}" data-act="w-range" data-v="${v}">${label}</button>`).join('')}
      </div>
      ${pts.length >= 2 ? weightChart(pts, trend) : '<p class="empty">График появится, когда будет хотя бы две записи веса за этот период.</p>'}
    </section>
    ${history.length ? `
      <section class="card">
        <h2>Записи</h2>
        <ul class="explain">
          ${history.map((x) => `<li><span>${esc(fmtDay(x.date))}</span><b>${kgFmt(x.kg)} кг</b><button class="x" data-act="del-weight" data-date="${x.date}" aria-label="Удалить запись за ${esc(fmtDay(x.date))}">×</button></li>`).join('')}
        </ul>
      </section>` : ''}`;
}

// ---------- План ----------
function barsChart(ex, keys) {
  const W = 340, H = 150, L = 30, R = 6, Tp = 10, B = 22;
  const iw = W - L - R;
  const ih = H - Tp - B;
  const today = dayKey();
  const vals = keys.map((k) => sum(S.days[k]?.[ex]));
  const goals = keys.map((k) => S.days[k]?.goal?.[ex] ?? (k === today ? S.plan[ex].level : null));
  const max = Math.max(1, ...vals, ...goals.map((g) => g ?? 0));
  const { hi, step } = niceScale(0, max, 3, 1);
  const slot = iw / keys.length;
  const bw = Math.min(24, slot - 4);
  const Y = (v) => Tp + (1 - v / hi) * ih;
  const base = Tp + ih;

  let grid = '';
  for (let v = 0; v <= hi + step / 2; v += step) {
    const y = Y(v).toFixed(1);
    grid += `<line class="${v === 0 ? 'axis' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/>
      <text class="tick" x="${L - 6}" y="${y}" dy="3.5" text-anchor="end">${v}</text>`;
  }

  let marks = '';
  const pts = [];
  keys.forEach((k, i) => {
    const cx = L + slot * (i + 0.5);
    const x = cx - bw / 2;
    const v = vals[i];
    const y = Y(v);
    if (v > 0) {
      const h = base - y;
      const r = Math.min(4, h, bw / 2);
      marks += `<path class="bar" data-i="${i}" d="M${x.toFixed(1)},${base}V${(y + r).toFixed(1)}Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)}H${(x + bw - r).toFixed(1)}Q${(x + bw).toFixed(1)},${y.toFixed(1)} ${(x + bw).toFixed(1)},${(y + r).toFixed(1)}V${base}Z"/>`;
    }
    if (goals[i] != null) {
      const gy = Y(goals[i]).toFixed(1);
      marks += `<line class="goal" x1="${(cx - slot / 2 + 2).toFixed(1)}" x2="${(cx + slot / 2 - 2).toFixed(1)}" y1="${gy}" y2="${gy}"/>`;
    }
    marks += `<text class="tick" x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${keyToDate(k).getDate()}</text>`;
    pts.push({
      x: cx,
      y: Math.min(y, goals[i] != null ? Y(goals[i]) : y),
      value: goals[i] != null ? `${v} из ${goals[i]}` : String(v),
      label: fmtDay(k),
    });
  });

  charts.set(ex, { kind: 'bar', W, pts });
  return `
    <div class="chart" data-chart="${ex}" tabindex="0" role="img" style="--c:var(--c-${ex})"
         aria-label="${EX[ex].name} за 14 дней, по дням: ${vals.join(', ')}">
      <svg viewBox="0 0 ${W} ${H}">${grid}${marks}</svg>
      <div class="tip" hidden></div>
    </div>`;
}

function weekRow(ex) {
  const e = S.plan[ex];
  const today = dayKey();
  let met = 0;
  const cells = Array.from({ length: 7 }, (_, i) => {
    const k = addDays(e.weekStart, i);
    const ok = isMet(S.days[k], ex, e.level);
    if (ok) met++;
    const cls = [ok ? 'ok' : k < today ? 'miss' : '', k === today ? 'now' : ''].join(' ').trim();
    return `<i class="${cls}"></i>`;
  }).join('');
  return `
    <div class="week-row" style="--c:var(--c-${ex})">
      <div class="row between">
        <b>${EX[ex].name}: ${e.level} в день</b>
        <span class="muted">выполнено ${met} из ${NEED_DAYS}</span>
      </div>
      <div class="week-days" role="img" aria-label="Норма выполнена в ${days(met)} из семи">${cells}</div>
      <div class="row gap">
        <button class="btn small grow" data-act="level" data-ex="${ex}" data-dir="-1">Тяжело — убавить</button>
        <button class="btn small grow" data-act="level" data-ex="${ex}" data-dir="1">Легко — прибавить</button>
      </div>
    </div>`;
}

// Итоги последних семи дней одной карточкой: тренировки, еда, активность, вес.
function weekSummaryCard() {
  const today = dayKey();
  const keys = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const n = norm();
  const rows = [['Полная норма тренировок', `${keys.filter(dayDone).length} из 7 дней`]];

  const foodDays = keys.filter((k) => S.meals.some((m) => m.date === k));
  if (foodDays.length) {
    const avg = Math.round(sum(foodDays.map((k) => sum(mealsOn(k).map((m) => m.kcal)))) / foodDays.length);
    rows.push(['Еда в среднем за день', `${num(avg)}${n ? ` из ${num(n.target)}` : ''} ккал`]);
  }

  const waterDays = keys.filter((k) => S.water[k]);
  if (waterDays.length) {
    const avg = sum(waterDays.map((k) => S.water[k])) / waterDays.length;
    rows.push(['Вода в среднем за день', `${num(avg, avg % 1 ? 1 : 0)} из ${S.targets.water} бутылок`]);
  }

  const acts = keys.map(actOn).filter(Boolean);
  const avgOf = (key) => {
    const vals = acts.map((a) => a[key]).filter((v) => v != null);
    return vals.length ? Math.round(sum(vals) / vals.length) : null;
  };
  const kcal = avgOf('kcal');
  const steps = avgOf('steps');
  if (kcal != null) rows.push(['Активность в среднем', `${num(kcal)} из ${num(S.targets.move)} ккал`]);
  if (steps != null) rows.push(['Шаги в среднем', `${num(steps)} из ${num(S.targets.steps)}`]);

  // Вес: последняя запись против последней записи до начала этих семи дней.
  const lastW = latestWeight();
  const before = [...S.weights].reverse().find((w) => w.date <= keys[0]);
  if (lastW && before && lastW.date > before.date) {
    const d = lastW.kg - before.kg;
    rows.push(['Вес за неделю', Math.abs(d) < 0.05 ? 'без изменений' : `${d > 0 ? '+' : '−'}${kgFmt(Math.abs(d))} кг`]);
  }

  return `
    <section class="card">
      <h2>Последние 7 дней</h2>
      <ul class="explain">
        ${rows.map(([label, value]) => `<li><span>${label}</span><b>${value}</b></li>`).join('')}
      </ul>
    </section>`;
}

function viewPlan() {
  const p = S.plan;
  const start = p.pushups.weekStart;
  const lad = {
    pushups: ladder(p.pushups.level, S.targets.pushups, PACE[p.pace].pushups),
    abs: ladder(p.abs.level, S.targets.abs, PACE[p.pace].abs),
  };
  const n = Math.max(lad.pushups.length, lad.abs.length);
  const rows = Array.from({ length: n }, (_, i) => ({
    from: addDays(start, 7 * i),
    to: addDays(start, 7 * i + 6),
    pushups: lad.pushups[Math.min(i, lad.pushups.length - 1)],
    abs: lad.abs[Math.min(i, lad.abs.length - 1)],
  }));
  const keys = Array.from({ length: 14 }, (_, i) => addDays(dayKey(), i - 13));
  const cell = (k, ex) => {
    const d = S.days[k];
    const g = d?.goal?.[ex];
    return `${sum(d?.[ex])}${g != null ? ` из ${g}` : ''}`;
  };
  const log = p.log.slice(-8).reverse();

  return `
    <header class="top">
      <div>
        <p class="eyebrow">Путь к ${S.targets.pushups} отжиманиям и ${S.targets.abs} на пресс</p>
        <h1>План</h1>
      </div>
    </header>

    <section class="card">
      <h2>Эта неделя</h2>
      <p class="muted">${esc(fmtDay(start))} – ${esc(fmtDay(addDays(start, 6)))}. Выполни норму хотя бы ${NEED_DAYS} дней из 7 — и со следующей недели она вырастет.</p>
      ${EXS.map(weekRow).join('')}
      <div class="legend">
        <span><i class="ok"></i>норма выполнена</span>
        <span><i class="miss"></i>пропуск</span>
        <span><i class="now"></i>сегодня</span>
      </div>
    </section>

    ${weekSummaryCard()}

    <section class="card">
      <h2>План по неделям</h2>
      <p class="muted">${n > 1
        ? `Если засчитывать каждую неделю, полная цель начнётся ${esc(fmtDay(rows.at(-1).from))}.`
        : 'Цель достигнута — теперь просто держим норму каждый день.'}</p>
      <table style="margin-top:8px">
        <thead><tr><th>Неделя</th><th>Отжимания</th><th>Пресс</th></tr></thead>
        <tbody>
          ${rows.map((r, i) => `<tr class="${i === 0 ? 'cur' : ''}"><td>${esc(fmtShort(r.from))} – ${esc(fmtShort(r.to))}${i === 0 ? ' · сейчас' : ''}</td><td>${r.pushups}</td><td>${r.abs}</td></tr>`).join('')}
        </tbody>
      </table>
      <div class="field">
        <span>Темп роста нормы за неделю</span>
        <div class="seg">
          ${Object.entries(PACE).map(([id, v]) => `<button class="${id === p.pace ? 'on' : ''}" data-act="pace" data-v="${id}">${v.label}</button>`).join('')}
        </div>
      </div>
      <p class="muted" style="margin-top:8px">Сейчас: +${PACE[p.pace].pushups} отжимания и +${PACE[p.pace].abs} на пресс за каждую засчитанную неделю.</p>
    </section>

    <section class="card">
      <h2>Последние 14 дней</h2>
      <p class="muted">Столбик — сколько сделано, чёрточка — норма того дня. Нажми на день, чтобы увидеть цифры.</p>
      <p class="chart-title">Отжимания <span>${esc(fmtShort(keys[0]))} – ${esc(fmtShort(keys.at(-1)))}</span></p>
      ${barsChart('pushups', keys)}
      <p class="chart-title">Пресс <span>${esc(fmtShort(keys[0]))} – ${esc(fmtShort(keys.at(-1)))}</span></p>
      ${barsChart('abs', keys)}
      <details class="tbl">
        <summary>Показать таблицей</summary>
        <table>
          <thead><tr><th>День</th><th>Отжимания</th><th>Пресс</th></tr></thead>
          <tbody>
            ${keys.slice().reverse().map((k) => `<tr><td>${esc(fmtShort(k))}</td><td>${cell(k, 'pushups')}</td><td>${cell(k, 'abs')}</td></tr>`).join('')}
          </tbody>
        </table>
      </details>
    </section>

    <section class="card">
      <h2>Как это работает</h2>
      <ol class="rules">
        <li>Каждый день делаешь норму дня — в любое число подходов, хоть по три раза.</li>
        <li>Выполнил норму ${NEED_DAYS} дней из 7 — со следующей недели она становится больше.</li>
        <li>Не получилось — неделя повторяется с той же нормой. Это нормально: план подстраивается под тебя.</li>
        <li>Дошёл до ${S.targets.pushups} и ${S.targets.abs} — норма больше не растёт, просто держишь её.</li>
      </ol>
    </section>

    ${log.length ? `
      <section class="card">
        <h2>Прошлые недели</h2>
        <ul class="explain">
          ${log.map((l) => `<li><span>${esc(fmtShort(l.weekStart))} – ${esc(fmtShort(addDays(l.weekStart, 6)))} · ${EX[l.ex].name.toLowerCase()} по ${l.level}</span><b>${l.met} из 7 · ${l.passed ? 'засчитана' : 'повтор'}</b></li>`).join('')}
        </ul>
      </section>` : ''}`;
}

// ---------- Первый запуск ----------
function seg(name, options, value, auto = false) {
  return `<div class="seg" role="radiogroup">${options
    .map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(value) ? 'checked' : ''} ${auto ? `data-set="${name}"` : ''}><span>${label}</span></label>`)
    .join('')}</div>`;
}

const goalOptions = () => Object.entries(GOALS).map(([id, g]) => [id, g.label]);

const FITNESS_HINT = 'Свои обычные цифры смотри в приложении «Фитнес» на iPhone: «Подвижность» — это активные калории.';

function viewOnboarding() {
  return `
    <div class="onb">
      <p class="eyebrow">Фитнес-трекер</p>
      <h1>Настроим под тебя</h1>
      <p class="muted">Цель — ${S.targets.pushups} отжиманий и ${S.targets.abs} на пресс каждый день. Начнём с того, что получается сейчас, и будем прибавлять понемногу каждую неделю.</p>
      <form data-form="onboarding" novalidate>
        <section class="card">
          <h2>О себе</h2>
          <p class="muted">Нужно, чтобы посчитать норму калорий на день.</p>
          <div class="field"><span>Пол</span>${seg('sex', [['m', 'Мужской'], ['f', 'Женский']], '')}</div>
          <div class="grid3">
            <label class="field"><span>Возраст</span><input name="age" inputmode="numeric" autocomplete="off" placeholder="лет"></label>
            <label class="field"><span>Рост</span><input name="height" inputmode="numeric" autocomplete="off" placeholder="см"></label>
            <label class="field"><span>Вес</span><input name="kg" inputmode="decimal" autocomplete="off" placeholder="кг"></label>
          </div>
          <div class="field"><span>Что хочешь с весом</span>${seg('goal', goalOptions(), S.profile.goal)}</div>
        </section>
        <section class="card">
          <h2>Активность за день</h2>
          <p class="muted">Цели на каждый день. ${FITNESS_HINT} Не знаешь — оставь как есть.</p>
          <div class="grid2">
            <label class="field"><span>Активные калории</span><input name="move" inputmode="numeric" autocomplete="off" value="${S.targets.move}"></label>
            <label class="field"><span>Шаги</span><input name="steps" inputmode="numeric" autocomplete="off" value="${S.targets.steps}"></label>
          </div>
        </section>
        <section class="card">
          <h2>Сколько получается сейчас</h2>
          <p class="muted">За весь день, в несколько подходов. Не уверен — оставь как есть, потом легко поправить.</p>
          <div class="grid2">
            <label class="field"><span>Отжимания в день</span><input name="pushups" inputmode="numeric" autocomplete="off" value="${S.plan.pushups.level}"></label>
            <label class="field"><span>Пресс в день</span><input name="abs" inputmode="numeric" autocomplete="off" value="${S.plan.abs.level}"></label>
          </div>
        </section>
        <button class="btn primary block">Начать</button>
      </form>
    </div>`;
}

// =====================================================================
// ВЫЕЗЖАЮЩИЕ ОКНА
// =====================================================================

const sheetHead = (title) => `
  <div class="sheet-head">
    <h2>${title}</h2>
    <button type="button" class="icon-btn" data-act="close-sheet" aria-label="Закрыть">${ICON.close}</button>
  </div>`;

function openSheet(html) {
  $('#sheet-root').innerHTML = `<div class="backdrop" data-act="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  document.body.classList.add('locked');
}

function closeSheet() {
  $('#sheet-root').innerHTML = '';
  document.body.classList.remove('locked');
  ui.meal = null;
}

// Вопрос «точно?» перед тем, как что-то удалить или заменить.
function ask(text, okLabel) {
  return new Promise((resolve) => {
    const root = $('#confirm-root');
    root.innerHTML = `
      <div class="backdrop" data-r="0"></div>
      <div class="confirm" role="alertdialog" aria-modal="true">
        <p>${esc(text)}</p>
        <div class="row gap">
          <button class="btn grow" data-r="0">Отмена</button>
          <button class="btn primary grow" data-r="1">${esc(okLabel)}</button>
        </div>
      </div>`;
    root.onclick = (e) => {
      const b = e.target.closest('[data-r]');
      if (!b) return;
      root.onclick = null;
      root.innerHTML = '';
      resolve(b.dataset.r === '1');
    };
  });
}

// k — за какой день записываем вес (по умолчанию сегодня).
function weightSheet(k = dayKey()) {
  const label = k === dayKey() ? 'Вес сегодня, кг' : `Вес за ${fmtDay(k)}, кг`;
  return `
    ${sheetHead('Записать вес')}
    <form data-form="weight" novalidate>
      <input type="hidden" name="date" value="${k}">
      <label class="field"><span>${esc(label)}</span><input name="kg" inputmode="decimal" enterkeyhint="done" autocomplete="off" placeholder="Например: 82,4"></label>
      <button class="btn primary block">Записать</button>
    </form>`;
}

// Недавняя еда без повторов — чтобы не вводить один и тот же завтрак каждый день.
function recentMeals(limit = 6) {
  const seen = new Set();
  const out = [];
  const sorted = [...S.meals].sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : -1));
  for (const m of sorted) {
    const key = `${m.name.toLowerCase()}|${m.kcal}`;
    if (m.name === 'Еда' || seen.has(key)) continue;
    seen.add(key);
    out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}

// Инструкция: как один раз собрать команду «В фитнес» в приложении «Команды» на iPhone.
const HEALTH_HELP = `
  <details class="tbl">
    <summary>Как настроить команду «В фитнес» (один раз)</summary>
    <ol class="rules small">
      <li>Открой приложение «Команды» → «+». Назови команду «В фитнес».</li>
      <li>Добавь действие «Найти данные Здоровья» (в старых iOS — «Найти образцы Здоровья»). Тип — «Шаги», добавь фильтр «Дата начала» — «сегодня».</li>
      <li>Добавь «Вычислить статистику» → «Сумма».</li>
      <li>Повтори шаги 2–3, но тип — «Активная энергия».</li>
      <li>Добавь действие «Текст» и напиши: <b>шаги:</b> [первая «Статистика»] <b>ккал:</b> [вторая «Статистика»] <b>дата:</b> [«Текущая дата»]. Синие значения вставляются из строки над клавиатурой. У даты выбери формат «Короткий», время — «Нет».</li>
      <li>Добавь «Скопировать в буфер обмена».</li>
      <li>Запусти команду один раз и разреши доступ к «Здоровью».</li>
    </ol>
    <p class="muted small" style="margin-top:6px">Дальше так: запустил команду (с экрана «Домой» или из виджета) → открыл приложение → «Из «Здоровья»» → «Вставить». Шаги и калории запишутся сами.</p>
  </details>`;

// Окно записи шагов и активных калорий за выбранный день.
function activitySheet() {
  const today = dayKey();
  const yesterday = addDays(today, -1);
  const k = ui.actDate;
  const a = actOn(k) || {};
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, -i));
  const avg = (key) => {
    const vals = week.map((d) => actOn(d)?.[key]).filter((v) => v != null);
    return vals.length ? Math.round(sum(vals) / vals.length) : null;
  };
  const avgSteps = avg('steps');
  const avgKcal = avg('kcal');
  const row = (d) => {
    const r = actOn(d);
    const bits = [];
    if (r?.steps != null) bits.push(`${num(r.steps)} шагов`);
    if (r?.kcal != null) bits.push(`${num(r.kcal)} ккал`);
    return `<li><span>${d === today ? 'Сегодня' : esc(fmtDay(d))}</span>${bits.length ? `<b>${bits.join(' · ')}</b>` : '<span style="flex:none">нет записи</span>'}</li>`;
  };
  return `
    ${sheetHead('Записать активность')}
    ${k === today || k === yesterday
      ? `<div class="seg">
          <button type="button" class="${k === today ? 'on' : ''}" data-act="act-day" data-v="${today}">Сегодня</button>
          <button type="button" class="${k === yesterday ? 'on' : ''}" data-act="act-day" data-v="${yesterday}">Вчера</button>
        </div>`
      : `<p class="muted">Запись за ${esc(fmtDay(k))}.</p>`}
    <button type="button" class="btn primary block" data-act="health-paste">Вставить из «Здоровья»</button>
    <details class="tbl">
      <summary>Не вставляется? Вставь текст сюда</summary>
      <textarea class="paste-box" rows="2" placeholder="Нажми и держи → «Вставить»" data-health-box></textarea>
    </details>
    ${HEALTH_HELP}
    <h3>Или вручную</h3>
    <form data-form="activity" novalidate>
      <div class="grid2">
        <label class="field"><span>Шаги за день</span><input name="steps" inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="Например: 6500" value="${a.steps ?? ''}"></label>
        <label class="field"><span>Активные калории</span><input name="kcal" inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="Например: 265" value="${a.kcal ?? ''}"></label>
      </div>
      <p class="muted small" style="margin-top:8px">Цифры бери в приложении «Фитнес» на iPhone: «Шаги» и «Подвижность» (это и есть активные калории). Вводи итог за весь день — новая запись заменит прежнюю.</p>
      <button class="btn primary block">Сохранить</button>
    </form>
    <h3>Последние 7 дней</h3>
    ${avgSteps != null || avgKcal != null
      ? `<p class="muted">В среднем за день: ${[avgSteps != null ? `${num(avgSteps)} шагов` : '', avgKcal != null ? `${num(avgKcal)} ккал` : ''].filter(Boolean).join(' · ')}.</p>`
      : ''}
    <ul class="explain">${week.map(row).join('')}</ul>`;
}

function settingsSheet() {
  const p = S.profile;
  const s = S.settings;
  const numField = (label, path, value, min, max, type = 'int') => `
    <label class="field"><span>${label}</span>
      <input inputmode="${type === 'int' ? 'numeric' : 'decimal'}" autocomplete="off" value="${value ?? ''}" data-set="${path}" data-type="${type}" data-min="${min}" data-max="${max}">
    </label>`;
  return `
    ${sheetHead('Настройки')}

    <h3 style="margin-top:6px">О себе</h3>
    <p class="muted">По этим данным и последнему весу считается норма калорий.</p>
    <div class="field"><span>Пол</span>${seg('profile.sex', [['m', 'Мужской'], ['f', 'Женский']], p.sex, true)}</div>
    <div class="grid2">
      ${numField('Возраст, лет', 'profile.age', p.age, 10, 100)}
      ${numField('Рост, см', 'profile.height', p.height, 120, 230)}
    </div>
    <label class="field"><span>Желаемый вес, кг — необязательно</span>
      <input inputmode="decimal" enterkeyhint="done" autocomplete="off" placeholder="Например: 80" value="${p.goalKg ?? ''}" data-set="profile.goalKg" data-type="float" data-min="30" data-max="300" data-optional="1">
    </label>
    <div class="field"><span>Что хочешь с весом</span>${seg('profile.goal', goalOptions(), p.goal, true)}</div>

    <h3>Активность</h3>
    <p class="muted">Цели на каждый день. ${FITNESS_HINT} От цели по калориям зависит и норма еды: чем больше тратишь, тем больше можно съесть.</p>
    <div class="grid2">
      ${numField('Активные калории в день', 'targets.move', S.targets.move, 0, 3000)}
      ${numField('Шаги в день', 'targets.steps', S.targets.steps, 0, 100000)}
    </div>
    ${numField('Вода: бутылок по 250 мл в день (0 — скрыть)', 'targets.water', S.targets.water, 0, 16)}
    ${numField('«Уже можно?» — раз в сколько дней (0 — скрыть)', 'targets.pause', S.targets.pause, 0, 30)}

    <h3>Приёмы пищи</h3>
    <p class="muted">Сколько раз в день ешь. На главном экране будут плитки — отмечаешь сам, когда поел, время любое.</p>
    <div class="seg" style="margin-top:10px">
      ${Object.entries(MEAL_PRESETS).map(([id, pr]) => `<button type="button" class="${id === S.settings.mealPlan.preset ? 'on' : ''}" data-act="meal-preset" data-v="${id}">${pr.label}</button>`).join('')}
    </div>
    <p class="muted small" style="margin-top:8px">${mealSlots().map((sl) => `${esc(sl.name)} — ${sl.share}% нормы`).join(' · ')}</p>

    <h3>Тренировки</h3>
    <div class="grid2">
      ${numField('Цель: отжимания', 'targets.pushups', S.targets.pushups, 1, 500)}
      ${numField('Цель: пресс', 'targets.abs', S.targets.abs, 1, 500)}
    </div>
    <div class="grid2">
      ${numField('Норма сейчас: отжимания', 'plan.pushups.level', S.plan.pushups.level, 1, 500)}
      ${numField('Норма сейчас: пресс', 'plan.abs.level', S.plan.abs.level, 1, 500)}
    </div>
    ${numField('Отдых между подходами, секунд', 'settings.restSec', s.restSec, 5, 600)}
    <label class="switch">Звуковой сигнал в конце отдыха
      <input type="checkbox" data-set="settings.sound" data-type="bool" ${s.sound ? 'checked' : ''}>
    </label>

    <h3>Калории по фото</h3>
    <p class="muted">Приложение может само оценивать калории по фотографии еды. Для этого нужен ключ Claude API — это как пароль к сервису, который распознаёт еду. Получить его можно на platform.claude.com в разделе API keys. Сервис платный: одно фото стоит примерно 1–3 цента на самой точной модели и доли цента на самой дешёвой.</p>
    <label class="field"><span>Ключ API</span>
      <input type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(s.apiKey)}" data-set="settings.apiKey" data-type="str">
    </label>
    <label class="field"><span>Модель</span>
      <select data-set="settings.model" data-type="str">${MODELS.map((m) => `<option value="${m.id}" ${m.id === s.model ? 'selected' : ''}>${m.label}</option>`).join('')}</select>
    </label>
    <p class="muted" style="margin-top:8px">Ключ хранится только на этом устройстве и отправляется только на api.anthropic.com вместе с фото. Без ключа всё работает, просто калории вводятся вручную.</p>

    <h3>Данные</h3>
    <p class="muted">Все записи хранятся только на этом устройстве. Сохраняй копию время от времени — тогда их можно будет вернуть на новом телефоне. Фотографии и ключ в копию не попадают.</p>
    <button class="btn block" data-act="export">Сохранить копию данных</button>
    <button class="btn block" data-act="import">Загрузить из копии</button>
    <p class="muted small center" style="margin-top:16px">Версия приложения: ${APP_VERSION}</p>`;
}

// ---------- окно «Еда» ----------
// urls — фото в окне (до двух: еда и, например, этикетка).
function photoBox(urls) {
  urls = Array.isArray(urls) ? urls : [];
  if (!urls.length) {
    return `<button type="button" class="photo-btn" data-act="pick-photo">${ICON.camera}<span>Сфотографировать еду</span><small>или выбрать из галереи</small></button>`;
  }
  return `
    <div class="photo-grid ${urls.length > 1 ? 'two' : ''}">
      ${urls.map((u, i) => `
        <div class="photo-cell">
          <img src="${u}" alt="Фото ${i + 1}">
          <button type="button" class="photo-x" data-act="photo-remove" data-i="${i}" aria-label="Убрать фото">${ICON.close}</button>
        </div>`).join('')}
    </div>
    ${urls.length < 2 ? '<button type="button" class="btn small block" data-act="pick-photo">+ Ещё фото — например, этикетка с составом</button>' : ''}`;
}

function mealSheet(m) {
  const val = (v) => (v == null ? '' : esc(v));
  const hasKey = !!S.settings.apiKey;
  const recent = m ? [] : recentMeals();
  return `
    ${sheetHead(m ? 'Изменить запись' : 'Новая еда')}
    <form data-form="meal" novalidate>
      ${recent.length ? `
        <div class="field" style="margin-top:4px">
          <span>Недавнее — нажми, чтобы подставить</span>
          <div class="recent">
            ${recent.map((r) => `<button type="button" class="chip-btn" data-act="meal-recent" data-id="${r.id}"><span>${esc(r.name)}</span> · ${num(r.kcal)}</button>`).join('')}
          </div>
        </div>` : ''}
      <label class="field"><span>Что съел</span>
        <div class="name-row">
          <input name="name" maxlength="80" autocomplete="off" enterkeyhint="go" placeholder="Например: блины" value="${val(m?.name)}">
          <button type="button" class="btn primary" data-act="ai-text">Посчитать</button>
        </div>
      </label>
      <p class="muted small" style="margin-top:6px">${hasKey
        ? 'Напиши, что съел, и нажми «Посчитать». Если есть фото — оно учтётся вместе с текстом. Пиши вес, если знаешь: «гречка 200 г», «блины, 3 шт» — посчитаю строго на него.'
        : 'Чтобы калории считались сами по названию или фото, добавь ключ в «Настройки» → «Калории по фото». Пока их можно ввести вручную.'}</p>
      <p class="ai-status" id="ai-status" hidden></p>
      <div class="photo-box" id="meal-photo" style="margin-top:12px">${photoBox([])}</div>
      <label class="field"><span>Калории, ккал</span><input name="kcal" inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="0" value="${val(m?.kcal)}"></label>
      <div class="grid3">
        <label class="field"><span>Белки, г</span><input name="protein" inputmode="numeric" autocomplete="off" value="${val(m?.protein)}"></label>
        <label class="field"><span>Жиры, г</span><input name="fat" inputmode="numeric" autocomplete="off" value="${val(m?.fat)}"></label>
        <label class="field"><span>Углеводы, г</span><input name="carbs" inputmode="numeric" autocomplete="off" value="${val(m?.carbs)}"></label>
      </div>
      <button class="btn primary block">Сохранить</button>
      ${m ? '<button type="button" class="btn danger block" data-act="del-meal">Удалить запись</button>' : ''}
    </form>`;
}

async function loadPhoto(id) {
  if (photoCache.has(id)) return photoCache.get(id);
  try {
    const url = await getPhoto(id);
    if (!url) return null;
    if (photoCache.size > 30) photoCache.clear();
    photoCache.set(id, url);
    return url;
  } catch {
    return null;
  }
}

function openMealSheet(id = null) {
  const m = id ? S.meals.find((x) => x.id === id) : null;
  const ctx = {
    id: m?.id ?? null,
    date: m?.date ?? (ui.tab === 'food' ? ui.foodDate : ui.tab === 'today' ? ui.viewDay : dayKey()),
    photos: [],
    photoDirty: false,
    busy: false,
    aiName: null,
  };
  ui.meal = ctx;
  openSheet(mealSheet(m));
  if (m?.photoId) {
    loadPhoto(m.photoId).then((url) => {
      if (!url || ui.meal !== ctx || ctx.photoDirty) return;
      ctx.photos = [url];
      $('#meal-photo').innerHTML = photoBox(ctx.photos);
    });
  }
}

// Уменьшаем фото до 1280 пикселей: так оно занимает мало места и быстро отправляется.
async function fileToJpeg(file, max = 1280, quality = 0.82) {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Не получилось открыть это фото'));
      i.src = src;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(src);
  }
}

async function onPhotoPicked(input) {
  const file = input.files?.[0];
  input.value = '';
  const ctx = ui.meal;
  if (!file || !ctx) return;
  try {
    const url = await fileToJpeg(file);
    if (ui.meal !== ctx) return;
    ctx.photos = [...ctx.photos, url].slice(-2);
    ctx.photoDirty = true;
    $('#meal-photo').innerHTML = photoBox(ctx.photos);
    // Сразу не считаем — только по кнопке «Посчитать», чтобы не тратить лишние запросы.
    if (S.settings.apiKey) setAiStatus('', ctx.photos.length > 1 ? 'Фото добавлено. Допиши вес, если знаешь, и нажми «Посчитать».' : 'Фото добавлено. Можно добавить этикетку и дописать вес — потом нажми «Посчитать».');
  } catch (e) {
    toast(e.message);
  }
}

function setAiStatus(kind, text) {
  const el = $('#ai-status');
  if (!el) return;
  el.hidden = !text;
  el.className = `ai-status ${kind}`;
  el.replaceChildren();
  if (kind === 'busy') {
    const sp = document.createElement('i');
    sp.className = 'spinner';
    el.append(sp);
  }
  const span = document.createElement('span');
  span.textContent = text; // ответ сервиса вставляем как текст, не как разметку
  el.append(span);
}

// Оценка калорий сервисом: берём всё, что есть в окне, — фото и написанное — одним запросом.
// Если написан вес («250 г»), сервис считает строго на него.
async function runEstimate() {
  const ctx = ui.meal;
  if (!ctx || ctx.busy) return;
  const form = $('form[data-form="meal"]');
  const typed = form.elements.name.value.trim();
  // Название, которое сервис сам подставил в прошлый раз, уточнением не считаем.
  const note = typed && typed !== ctx.aiName ? typed : '';
  if (!ctx.photos.length && !typed) {
    toast('Напиши, что съел, или сфотографируй — например «гречка 200 г»');
    form.elements.name.focus();
    return;
  }
  const what = ctx.photos.length ? (note ? 'фото и описанию' : 'фото') : 'описанию';
  ctx.busy = true;
  setAiStatus('busy', `Считаю калории по ${what}…`);
  try {
    const r = await estimateMeal({
      apiKey: S.settings.apiKey,
      model: S.settings.model,
      images: ctx.photos,
      note: ctx.photos.length ? note : typed,
    });
    if (ui.meal !== ctx) return;
    if (!r.isFood) {
      setAiStatus('warn', r.comment || 'Не похоже на еду. Введи калории вручную.');
      return;
    }
    const f = $('form[data-form="meal"]').elements;
    f.name.value = r.name;
    f.kcal.value = r.kcal;
    f.protein.value = r.protein;
    f.fat.value = r.fat;
    f.carbs.value = r.carbs;
    ctx.aiName = r.name;
    setAiStatus('ok', `Оценка по ${what}${r.grams ? `: порция ${r.grams} г` : ''}. ${r.comment} Вес не тот? Допиши его в «Что съел» (например «гречка 250 г») и нажми «Посчитать» ещё раз.`);
  } catch (e) {
    if (ui.meal === ctx) setAiStatus('err', e.message);
  } finally {
    ctx.busy = false;
  }
}

// =====================================================================
// ТАЙМЕРЫ
// =====================================================================
// Таймер помнит не «сколько осталось», а «во сколько закончится». Поэтому он
// показывает верное время, даже если телефон заблокировали или свернули приложение.

const TKEY = 'fittrack.timer';
let T = { rest: null, sw: { running: false, startAt: 0, acc: 0 } };
try {
  const saved = JSON.parse(localStorage.getItem(TKEY) || 'null');
  if (saved?.sw) T = saved;
} catch {
  /* нет сохранённого таймера — начинаем с чистого */
}
if (T.rest?.done || (T.rest?.running && Date.now() >= T.rest.endAt)) T.rest = null;

const saveTimers = () => {
  try {
    localStorage.setItem(TKEY, JSON.stringify(T));
  } catch {
    /* таймер просто не переживёт перезапуск */
  }
};

function timersChanged() {
  saveTimers();
  syncWakeLock();
  if (S.onboarded && ui.tab === 'timer') render();
  else paintRestbar();
  paintTimers();
}

// label — подпись на полоске таймера; без неё это обычный отдых между подходами.
function startRest(sec, label = null) {
  T.rest = { running: true, dur: sec * 1000, endAt: Date.now() + sec * 1000, label };
  timersChanged();
}

function swElapsed(now = Date.now()) {
  return T.sw.acc + (T.sw.running ? now - T.sw.startAt : 0);
}

function restLeft(now) {
  const r = T.rest;
  if (!r) return S.settings.restSec * 1000;
  if (r.running) return Math.max(0, r.endAt - now);
  return r.done ? 0 : r.left;
}

function paintTimers(now = Date.now()) {
  const r = T.rest;
  const left = restLeft(now);
  for (const el of $$('[data-tick="rest"]')) el.textContent = mmss(left);
  for (const el of $$('[data-tick="rest-bar"]')) {
    const p = !r ? 0 : r.done ? 1 : 1 - left / r.dur;
    el.style.width = `${(clamp(p, 0, 1) * 100).toFixed(1)}%`;
  }
  for (const el of $$('[data-tick="sw"]')) {
    const t = Math.floor(swElapsed(now) / 100);
    el.textContent = `${Math.floor(t / 600)}:${pad(Math.floor(t / 10) % 60)},${t % 10}`;
  }
}

function paintRestbar() {
  const bar = $('#restbar');
  const r = T.rest;
  const show = S.onboarded && !!r && ui.tab !== 'timer';
  bar.hidden = !show;
  document.body.classList.toggle('has-restbar', show);
  if (!show) {
    bar.innerHTML = '';
    return;
  }
  bar.innerHTML = r.done
    ? `<div class="restbar-in"><b class="grow">${r.label ? '10 минут прошло. Голод утих? Если нет — лёгкое, не плотное' : 'Отдых окончен — следующий подход'}</b><button class="btn small" data-act="rest-reset">Ок</button></div>`
    : `<div class="restbar-in">
        <span>${r.running ? esc(r.label || 'Отдых') : 'Пауза'}</span>
        <b class="rest-digits grow" data-tick="rest"></b>
        ${r.running
          ? '<button class="btn small" data-act="rest-add">+15 с</button><button class="btn small" data-act="rest-reset">Пропустить</button>'
          : '<button class="btn small" data-act="rest-resume">Продолжить</button><button class="btn small" data-act="rest-reset">Сброс</button>'}
      </div>`;
}

// Звук. Телефон разрешает звук только после первого нажатия пользователя,
// поэтому «включаем» его при любом нажатии.
let audio = null;
function unlockAudio() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch {
    /* звука не будет — таймер всё равно покажет конец отдыха на экране */
  }
}

function beep() {
  if (!S.settings.sound || !audio || audio.state !== 'running') return;
  const t0 = audio.currentTime;
  for (let i = 0; i < 3; i++) {
    const t = t0 + i * 0.32;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.26);
  }
}

// Не даём экрану погаснуть, пока идёт таймер.
let wakeLock = null;
async function syncWakeLock() {
  const need = (T.rest?.running || T.sw.running) && document.visibilityState === 'visible';
  try {
    if (need && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } else if (!need && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* не вышло — экран погаснет как обычно, таймер продолжит идти */
  }
}

function tick() {
  const now = Date.now();
  const r = T.rest;
  if (r?.running && now >= r.endAt) {
    T.rest = { done: true, at: now, label: r.label || null };
    beep();
    timersChanged();
  } else if (r?.done && now - r.at > (r.label ? 60000 : 10000)) {
    T.rest = null;
    timersChanged();
  }
  if (dayKey() !== ui.day) dayRolled();
  paintTimers(now);
}

// Наступила полночь, пока приложение открыто.
function dayRolled() {
  const prev = ui.day;
  ui.day = dayKey();
  if (ui.foodDate === prev) ui.foodDate = ui.day;
  if (ui.viewDay === prev) ui.viewDay = ui.day;
  ui.setSize = {};
  if (S.onboarded && rollPlan(S, ui.day)) {
    normalizePlan();
    persist();
  }
  render();
}

// =====================================================================
// ГРАФИКИ: подсказка по нажатию
// =====================================================================
let chartHiders = [];

function bindCharts() {
  chartHiders = [];
  for (const box of $$('[data-chart]')) {
    const geo = charts.get(box.dataset.chart);
    if (!geo) continue;
    const svgEl = $('svg', box);
    const tip = $('.tip', box);
    const xhair = $('.xhair', box);
    const hover = $('.dot.hover', box);
    let cur = -1;

    const show = (i) => {
      const p = geo.pts[i];
      if (!p) return;
      cur = i;
      if (geo.kind === 'line') {
        xhair.setAttribute('x1', p.x);
        xhair.setAttribute('x2', p.x);
        xhair.setAttribute('visibility', 'visible');
        hover.setAttribute('cx', p.x);
        hover.setAttribute('cy', p.y);
        hover.setAttribute('visibility', 'visible');
      } else {
        for (const b of $$('.bar', box)) b.classList.toggle('on', Number(b.dataset.i) === i);
      }
      const value = document.createElement('b');
      value.textContent = p.value;
      const label = document.createElement('span');
      label.textContent = p.label;
      tip.replaceChildren(value, label);
      tip.hidden = false;
      const r = svgEl.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      const k = r.width / geo.W;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${clamp(p.x * k + (r.left - br.left), half, Math.max(half, br.width - half))}px`;
      tip.style.top = `${Math.max(-6, p.y * k + (r.top - br.top) - tip.offsetHeight - 10)}px`;
    };

    const hide = () => {
      cur = -1;
      tip.hidden = true;
      xhair?.setAttribute('visibility', 'hidden');
      hover?.setAttribute('visibility', 'hidden');
      for (const b of $$('.bar.on', box)) b.classList.remove('on');
    };

    // Не нужно попадать точно в точку — берём ближайшую по горизонтали.
    const pick = (e) => {
      const r = svgEl.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * geo.W;
      let best = 0;
      let dist = Infinity;
      geo.pts.forEach((p, i) => {
        const d = Math.abs(p.x - x);
        if (d < dist) {
          dist = d;
          best = i;
        }
      });
      show(best);
    };

    box.addEventListener('pointerdown', pick);
    box.addEventListener('pointermove', pick);
    box.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') hide();
    });
    box.addEventListener('blur', hide);
    box.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const start = cur < 0 ? geo.pts.length - 1 : cur + (e.key === 'ArrowLeft' ? -1 : 1);
        show(clamp(start, 0, geo.pts.length - 1));
      } else if (e.key === 'Escape') {
        hide();
      }
    });
    chartHiders.push([box, hide]);
  }
}

// =====================================================================
// ОТРИСОВКА
// =====================================================================
// Внизу — только самое нужное. Остальное спрятано в меню «Ещё».
const TABS = [
  ['today', 'Сегодня', ICON.today],
  ['food', 'Еда', ICON.food],
];

const MORE = [
  ['shop', 'Магазин', 'что купить и наесться', ICON.bag],
  ['weight', 'Вес', 'график, норма калорий', ICON.weight],
  ['plan', 'План', 'отжимания и пресс по неделям', ICON.plan],
];

// Меню «Ещё»: спрятанные разделы, календарь и настройки.
function moreSheet() {
  const row = (act, extra, label, sub, ic) => `
    <button class="more-row" data-act="${act}" ${extra}>
      <i>${ic}</i>
      <span><b>${label}</b><small>${sub}</small></span>
      ${ICON.right}
    </button>`;
  return `
    ${sheetHead('Ещё')}
    <div class="more-list">
      ${MORE.map(([id, label, sub, ic]) => row('tab', `data-tab="${id}"`, label, sub, ic)).join('')}
      ${row('calendar', '', 'Календарь', 'выполнено по дням', ICON.plan)}
      ${row('settings', '', 'Настройки', 'цели, вода, приёмы пищи, ключ', ICON.sliders)}
    </div>`;
}

const VIEWS = { today: viewToday, timer: viewTimer, food: viewFood, shop: viewShop, weight: viewWeight, plan: viewPlan };

function render() {
  charts.clear();
  const tabbar = $('#tabbar');
  tabbar.hidden = !S.onboarded;
  if (!S.onboarded) {
    $('#view').innerHTML = viewOnboarding();
    paintRestbar();
    return;
  }
  $('#view').innerHTML = VIEWS[ui.tab]();
  const inMore = MORE.some(([id]) => id === ui.tab);
  tabbar.innerHTML = `<div class="tabbar-in">${TABS.map(
    ([id, label, ic]) => `<button class="tab ${ui.tab === id ? 'on' : ''}" data-act="tab" data-tab="${id}" ${ui.tab === id ? 'aria-current="page"' : ''}>${ic}<span>${label}</span></button>`,
  ).join('')}<button class="tab ${inMore ? 'on' : ''}" data-act="more">${ICON.menu}<span>${inMore ? esc(MORE.find(([id]) => id === ui.tab)[1]) : 'Ещё'}</span></button></div>`;
  paintRestbar();
  paintTimers();
  bindCharts();
  for (const img of $$('img[data-photo]')) {
    loadPhoto(img.dataset.photo).then((url) => {
      if (url && img.isConnected) {
        img.src = url;
        img.hidden = false;
      }
    });
  }
}

// =====================================================================
// НАЖАТИЯ
// =====================================================================
function saveWeight(kg, date = dayKey()) {
  const found = S.weights.find((w) => w.date === date);
  if (found) found.kg = kg;
  else {
    S.weights.push({ date, kg });
    S.weights.sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  persist();
}

// Записываем цифры из «Здоровья». Если в тексте есть дата — пишем в тот день.
function applyHealth(text) {
  const r = parseHealthText(text);
  if (!r) {
    // Показываем, что именно лежит в буфере, — так сразу видно, в чём дело.
    const seen = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    toast(seen
      ? `Не понял текст из буфера: «${seen}». Запусти команду «В фитнес» ещё раз`
      : 'Буфер пустой. Сначала запусти команду «В фитнес»');
    return false;
  }
  const today = dayKey();
  const fallback = $('.sheet') ? ui.actDate : ui.tab === 'today' ? ui.viewDay : today;
  const k = r.date && r.date <= today ? r.date : fallback;
  const old = S.activity[k] || {};
  S.activity[k] = { steps: r.steps ?? old.steps ?? null, kcal: r.kcal ?? old.kcal ?? null };
  persist();
  closeSheet();
  render();
  const bits = [];
  if (r.steps != null) bits.push(`${num(r.steps)} шагов`);
  if (r.kcal != null) bits.push(`${num(r.kcal)} ккал`);
  toast(`${k === today ? 'Записано' : `Записано за ${fmtDay(k)}`}: ${bits.join(', ')}`);
  return true;
}

const A = {
  more() {
    openSheet(moreSheet());
  },
  tab(el) {
    if ($('.sheet')) closeSheet();
    ui.arrange = false;
    ui.tab = el.dataset.tab;
    // При переходе на вкладку всегда начинаем с сегодняшнего дня, чтобы
    // случайно не записать что-то в прошлый.
    if (ui.tab === 'food') ui.foodDate = dayKey();
    if (ui.tab === 'today') ui.viewDay = dayKey();
    ui.setSize = {};
    render();
    scrollTo(0, 0);
  },
  calendar() {
    ui.calMonth = ui.viewDay.slice(0, 7);
    openSheet(calendarSheet());
  },
  'cal-month'(el) {
    const [y, m] = ui.calMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + Number(el.dataset.d), 1, 12);
    const next = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    if (next > dayKey().slice(0, 7)) return;
    ui.calMonth = next;
    const sheet = $('.sheet');
    sheet.innerHTML = calendarSheet();
  },
  'cal-day'(el) {
    const k = el.dataset.v;
    if (k > dayKey()) return;
    closeSheet();
    ui.tab = 'today';
    ui.viewDay = k;
    ui.setSize = {};
    render();
    scrollTo(0, 0);
  },
  'view-day'(el) {
    const k = el.dataset.v;
    if (k > dayKey()) return;
    ui.viewDay = k;
    ui.setSize = {};
    render();
  },
  water(el) {
    const k = ui.viewDay;
    const v = Number(el.dataset.v);
    const cur = S.water[k] || 0;
    const next = v === cur ? v - 1 : v;
    if (next > 0) S.water[k] = next;
    else delete S.water[k];
    persist();
    render();
    const goal = S.targets.water;
    if (cur < goal && next >= goal) toast('Норма воды на сегодня выполнена');
  },
  // --- «Тянет на еду» ---
  craving() {
    openSheet(cravingSheet());
  },
  'craving-water'() {
    const k = dayKey();
    S.water[k] = (S.water[k] || 0) + 1;
    persist();
    render();
    toast(`Записал: ${S.water[k]} ${plural(S.water[k], ['бутылка', 'бутылки', 'бутылок'])} воды за сегодня`);
  },
  'craving-wait'() {
    startRest(600, 'Пауза от еды');
    closeSheet();
    toast('10 минут. Займись чем-нибудь — таймер внизу экрана');
  },
  'craving-food'(el) {
    const f = LIGHT_FOODS[Number(el.dataset.i)];
    if (!f) return;
    const now = new Date();
    S.meals.push({
      id: uid(), date: dayKey(), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
      name: f[0], kcal: f[1], protein: f[2], fat: f[3], carbs: f[4], photoId: null,
    });
    persist();
    closeSheet();
    render();
    toast(`Записано: ${f[0]}, ${f[1]} ккал`);
  },
  'shop-item'(el) {
    const f = SHOP[Number(el.dataset.g)]?.items?.[Number(el.dataset.i)];
    if (!f) return;
    openMealSheet();
    const form = $('form[data-form="meal"]')?.elements;
    if (!form) return;
    form.name.value = f[0];
    form.kcal.value = f[1];
    form.protein.value = f[2];
    form.fat.value = f[3];
    form.carbs.value = f[4];
    toast('Подставлено — сверь калории с упаковкой и нажми «Сохранить»');
  },
  'fill-food'(el) {
    const f = FILLING[Number(el.dataset.g)]?.[1]?.[Number(el.dataset.i)];
    if (!f) return;
    openMealSheet();
    const form = $('form[data-form="meal"]')?.elements;
    if (!form) return;
    form.name.value = f[0];
    form.kcal.value = f[1];
    form.protein.value = f[2];
    form.fat.value = f[3];
    form.carbs.value = f[4];
    toast('Подставлено — поправь вес порции, если нужно, и нажми «Сохранить»');
  },
  arrange() {
    ui.arrange = !ui.arrange;
    render();
    if (ui.arrange) $('.arrange-list')?.closest('.card')?.scrollIntoView({ block: 'start' });
  },
  'block-move'(el) {
    const order = blockOrder();
    const i = order.indexOf(el.dataset.id);
    const j = i + Number(el.dataset.d);
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    S.settings.blockOrder = order;
    persist();
    render();
  },
  'arrange-reset'() {
    S.settings.blockOrder = [];
    persist();
    render();
  },
  async 'pause-mark'() {
    const { last, since } = pauseStats();
    const early = last && since < S.targets.pause;
    if (early && !(await ask('Отметить? Отсчёт начнётся заново.', 'Отметить'))) return;
    const now = new Date();
    S.pauseLog.push({ date: dayKey(), time: `${pad(now.getHours())}:${pad(now.getMinutes())}` });
    persist();
    render();
    toast(early ? 'Записано. Не ругай себя — просто начинаем заново' : 'Записано. Отсчёт пошёл');
  },
  'pause-undo'() {
    if (S.pauseLog.at(-1)?.date !== dayKey()) return;
    S.pauseLog.pop();
    persist();
    render();
    toast('Отметка убрана');
  },
  'meal-mark'(el) {
    const k = ui.viewDay;
    const i = Number(el.dataset.i);
    const marks = new Set(S.mealMarks[k] || []);
    if (marks.has(i)) marks.delete(i);
    else marks.add(i);
    if (marks.size) S.mealMarks[k] = [...marks].sort();
    else delete S.mealMarks[k];
    persist();
    render();
  },
  'meal-preset'(el) {
    const pr = MEAL_PRESETS[el.dataset.v];
    if (!pr) return;
    S.settings.mealPlan = { preset: el.dataset.v, times: pr.slots.map((s) => s[1]) };
    S.mealMarks = {}; // отметки старого режима к новым плиткам не подходят
    persist();
    const sheet = $('.sheet');
    const top = sheet?.scrollTop ?? 0;
    openSheet(settingsSheet());
    if ($('.sheet')) $('.sheet').scrollTop = top;
    render();
  },
  'backup-later'() {
    S.settings.backupSnooze = addDays(dayKey(), 7);
    persist();
    render();
  },
  settings() {
    openSheet(settingsSheet());
  },
  'close-sheet'() {
    closeSheet();
  },
  'hide-tip'() {
    S.settings.hideInstallTip = true;
    persist();
    render();
  },

  // --- подходы ---
  'set-step'(el) {
    const ex = el.dataset.ex;
    const input = $(`#set-${ex}`);
    const v = clamp(Math.round(parseNum(input.value) ?? 0) + Number(el.dataset.d), 1, 500);
    input.value = v;
    ui.setSize[ex] = v;
  },
  'add-set'(el) {
    const ex = el.dataset.ex;
    const n = Math.round(parseNum($(`#set-${ex}`).value) ?? 0);
    if (!(n >= 1 && n <= 500)) {
      toast('Введи, сколько раз сделал за подход');
      return;
    }
    const k = ui.viewDay;
    const d = ensureDay(k);
    const goal = goalOn(k, ex);
    const before = sum(d[ex]);
    d[ex].push(n);
    d.goal ||= {};
    d.goal[ex] = goal;
    delete ui.setSize[ex];

    if (k !== dayKey()) {
      // Запись задним числом: таймер отдыха не нужен, зато прошлая неделя
      // могла стать засчитанной — тогда норма растёт.
      const week = reevalWeek(S, ex, k);
      if (week) normalizePlan();
      persist();
      render();
      if (week === 'raised') toast(`Прошлая неделя засчитана — норма выросла до ${S.plan[ex].level}`);
      else if (before < goal && before + n >= goal) toast(`${EX[ex].name}: норма за этот день выполнена`);
      else toast('Подход записан в прошлый день');
      return;
    }

    persist();
    if (before + n >= goal) {
      // Норма закрыта — отдых перед следующим подходом уже не нужен.
      if (before < goal) toast(`${EX[ex].name}: норма дня выполнена`);
      T.rest = null;
      saveTimers();
      syncWakeLock();
      render();
    } else {
      render();
      startRest(S.settings.restSec);
    }
  },
  'undo-set'(el) {
    const ex = el.dataset.ex;
    const k = ui.viewDay;
    const sets = S.days[k]?.[ex];
    if (!sets?.length) return;
    sets.pop();
    const week = k !== dayKey() ? reevalWeek(S, ex, k) : null;
    if (week) normalizePlan();
    persist();
    render();
    if (week === 'lowered') toast(`Прошлая неделя больше не засчитана — норма снова ${S.plan[ex].level}`);
  },

  // --- таймер ---
  'timer-mode'(el) {
    ui.timerMode = el.dataset.v;
    render();
  },
  'rest-start'() {
    startRest(S.settings.restSec);
  },
  'rest-pause'() {
    const r = T.rest;
    if (!r?.running) return;
    T.rest = { running: false, dur: r.dur, left: Math.max(0, r.endAt - Date.now()) };
    timersChanged();
  },
  'rest-resume'() {
    const r = T.rest;
    if (!r || r.running || r.left == null) return;
    T.rest = { running: true, dur: r.dur, endAt: Date.now() + r.left };
    timersChanged();
  },
  'rest-reset'() {
    T.rest = null;
    timersChanged();
  },
  'rest-add'() {
    const r = T.rest;
    if (!r?.running) return;
    r.endAt += 15000;
    r.dur += 15000;
    saveTimers();
    paintTimers();
  },
  'rest-preset'(el) {
    S.settings.restSec = Number(el.dataset.v);
    persist();
    T.rest = null;
    timersChanged();
  },
  'sw-toggle'() {
    const now = Date.now();
    if (T.sw.running) T.sw = { running: false, startAt: 0, acc: swElapsed(now) };
    else T.sw = { running: true, startAt: now, acc: T.sw.acc };
    timersChanged();
  },
  'sw-reset'() {
    T.sw = { running: false, startAt: 0, acc: 0 };
    timersChanged();
  },

  // --- еда ---
  'food-day'(el) {
    const next = addDays(ui.foodDate, Number(el.dataset.d));
    if (next > dayKey()) return;
    ui.foodDate = next;
    render();
  },
  'add-meal'() {
    openMealSheet();
  },
  'edit-meal'(el) {
    openMealSheet(el.dataset.id);
  },
  'pick-photo'() {
    $('#photo-input').click();
  },
  'ai-run'() {
    runEstimate();
  },
  'photo-remove'(el) {
    const ctx = ui.meal;
    if (!ctx) return;
    ctx.photos.splice(Number(el.dataset.i), 1);
    ctx.photoDirty = true;
    $('#meal-photo').innerHTML = photoBox(ctx.photos);
  },
  'ai-text'() {
    if (!S.settings.apiKey) {
      toast('Нужен ключ: «Настройки» → «Калории по фото». Пока калории можно ввести вручную');
      return;
    }
    runEstimate();
  },
  'meal-recent'(el) {
    const r = S.meals.find((x) => x.id === el.dataset.id);
    const f = $('form[data-form="meal"]')?.elements;
    if (!r || !f) return;
    f.name.value = r.name;
    f.kcal.value = r.kcal;
    f.protein.value = r.protein ?? '';
    f.fat.value = r.fat ?? '';
    f.carbs.value = r.carbs ?? '';
    toast('Подставлено — проверь и нажми «Сохранить»');
  },
  async 'del-meal'() {
    const id = ui.meal?.id;
    const m = S.meals.find((x) => x.id === id);
    if (!m || !(await ask(`Удалить запись «${m.name}»?`, 'Удалить'))) return;
    S.meals = S.meals.filter((x) => x.id !== id);
    persist();
    if (m.photoId) {
      photoCache.delete(m.photoId);
      delPhoto(m.photoId).catch(() => {});
    }
    closeSheet();
    render();
  },

  // --- активность ---
  // Читаем буфер обмена, куда команда «В фитнес» положила цифры из «Здоровья».
  async 'health-paste'() {
    let text = null;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      /* не дали прочитать — ниже предложим вставить вручную */
    }
    if (text == null) {
      if (!$('.sheet')) {
        ui.actDate = ui.tab === 'today' ? ui.viewDay : dayKey();
        openSheet(activitySheet());
      }
      const box = $('[data-health-box]');
      if (box) {
        box.closest('details').open = true;
        box.focus();
      }
      toast('Не получилось прочитать буфер — вставь текст в поле');
      return;
    }
    applyHealth(text);
  },
  'activity-sheet'() {
    ui.actDate = ui.tab === 'today' ? ui.viewDay : dayKey();
    openSheet(activitySheet());
  },
  'act-day'(el) {
    ui.actDate = el.dataset.v;
    openSheet(activitySheet());
  },

  // --- вес ---
  'weight-sheet'() {
    openSheet(weightSheet(ui.tab === 'today' ? ui.viewDay : dayKey()));
  },
  'w-range'(el) {
    ui.weightRange = Number(el.dataset.v);
    render();
  },
  async 'del-weight'(el) {
    const date = el.dataset.date;
    if (!(await ask(`Удалить запись веса за ${fmtDay(date)}?`, 'Удалить'))) return;
    S.weights = S.weights.filter((w) => w.date !== date);
    persist();
    render();
  },

  // --- план ---
  level(el) {
    const ex = el.dataset.ex;
    const dir = Number(el.dataset.dir);
    const e = S.plan[ex];
    const next = clamp(e.level + dir * PACE[S.plan.pace][ex], 1, S.targets[ex]);
    if (next === e.level) {
      toast(dir > 0 ? 'Это уже полная цель' : 'Меньше уже некуда');
      return;
    }
    e.level = next;
    normalizePlan();
    persist();
    render();
    toast(`${EX[ex].name}: теперь ${next} в день`);
  },
  pace(el) {
    S.plan.pace = el.dataset.v;
    persist();
    render();
  },

  // --- копия данных ---
  async export() {
    const copy = JSON.parse(JSON.stringify(S));
    copy.settings.apiKey = ''; // ключ в файл не кладём
    const json = JSON.stringify({ app: 'fittrack', exportedAt: new Date().toISOString(), state: copy }, null, 1);
    const name = `fitness-kopiya-${dayKey()}.json`;
    const file = new File([json], name, { type: 'application/json' });
    // Запоминаем день копии, чтобы напоминание не появлялось зря.
    const done = (text) => {
      S.settings.lastExport = dayKey();
      persist();
      if (S.onboarded && !$('.sheet')) render();
      toast(text);
    };
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Копия данных фитнес-трекера' });
        done('Копия сохранена');
        return;
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    done('Копия сохранена в загрузки');
  },
  import() {
    $('#import-input').click();
  },
};

async function onImportPicked(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let state;
  try {
    const data = JSON.parse(await file.text());
    state = data?.app === 'fittrack' ? data.state : null;
    if (!state || typeof state.days !== 'object' || !Array.isArray(state.weights)) throw new Error('не тот файл');
  } catch {
    toast('Это не файл копии фитнес-трекера');
    return;
  }
  if (!(await ask('Заменить текущие записи данными из копии?', 'Заменить'))) return;
  const key = S.settings.apiKey;
  S = patchState(hydrate(state));
  S.settings.apiKey = key;
  ui.viewDay = dayKey();
  if (S.onboarded) {
    normalizePlan();
    rollPlan(S, dayKey());
  }
  persist();
  closeSheet();
  render();
  toast('Данные загружены');
}

// ---------- настройки: сохраняются сразу при изменении поля ----------
const getPath = (path) => path.reduce((o, k) => o?.[k], S);

function applySetting(el) {
  const path = el.dataset.set.split('.');
  const type = el.dataset.type || 'str';
  let v;
  if (type === 'bool') {
    v = el.checked;
  } else if (el.dataset.optional && !el.value.trim()) {
    v = null; // необязательное поле очистили
  } else if (type === 'int' || type === 'float') {
    v = parseNum(el.value);
    if (v != null) v = type === 'int' ? Math.round(v) : Math.round(v * 10) / 10;
    const min = Number(el.dataset.min);
    const max = Number(el.dataset.max);
    if (v == null || v < min || v > max) {
      toast(`Нужно число от ${min} до ${max}`);
      el.value = getPath(path) ?? '';
      return;
    }
  } else {
    v = el.value.trim();
  }
  path.slice(0, -1).reduce((o, k) => o[k], S)[path.at(-1)] = v;
  normalizePlan();
  persist();
  // Норма могла подрезаться под цель — показываем в полях то, что сохранилось на самом деле.
  for (const input of $$('#sheet-root input[data-set]')) {
    if (input.type !== 'radio' && input.type !== 'checkbox' && input !== document.activeElement) {
      input.value = getPath(input.dataset.set.split('.')) ?? '';
    }
  }
  render();
}

// ---------- формы ----------
const FORMS = {
  onboarding(fd) {
    const sex = fd.get('sex');
    const age = intOrNull(fd.get('age'));
    const height = intOrNull(fd.get('height'));
    const kg = parseNum(fd.get('kg'));
    const pushups = intOrNull(fd.get('pushups'));
    const abs = intOrNull(fd.get('abs'));
    if (!sex) return toast('Выбери пол — от него зависит расчёт калорий');
    if (!(age >= 10 && age <= 100)) return toast('Укажи возраст — от 10 до 100 лет');
    if (!(height >= 120 && height <= 230)) return toast('Укажи рост в сантиметрах, например 178');
    if (!(kg >= 30 && kg <= 300)) return toast('Укажи вес в килограммах, например 82,4');
    if (!(pushups >= 1 && pushups <= 500) || !(abs >= 1 && abs <= 500)) {
      return toast('Укажи, сколько получается сейчас — хотя бы 1');
    }
    const move = intOrNull(fd.get('move'));
    const steps = intOrNull(fd.get('steps'));
    if (move == null || move > 3000) return toast('Активные калории — число от 0 до 3000');
    if (steps == null || steps > 100000) return toast('Шаги — число от 0 до 100 000');
    const today = dayKey();
    S.profile = { ...S.profile, sex, age, height, goal: fd.get('goal') || 'keep' };
    S.targets.move = move;
    S.targets.steps = steps;
    S.plan.pushups = { level: Math.min(pushups, S.targets.pushups), weekStart: today };
    S.plan.abs = { level: Math.min(abs, S.targets.abs), weekStart: today };
    S.onboarded = true;
    saveWeight(Math.round(kg * 10) / 10, today);
    navigator.storage?.persist?.().catch(() => {});
    ui.tab = 'today';
    render();
    scrollTo(0, 0);
  },

  weight(fd) {
    const v = parseNum(fd.get('kg'));
    if (!(v >= 30 && v <= 300)) return toast('Введи вес в килограммах, например 82,4');
    const date = String(fd.get('date') || '');
    saveWeight(Math.round(v * 10) / 10, /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= dayKey() ? date : dayKey());
    closeSheet();
    render();
    const n = norm();
    toast(n ? `Вес записан. Норма: ${num(n.target)} ккал в день` : 'Вес записан');
  },

  activity(fd) {
    const rawSteps = String(fd.get('steps') ?? '').trim();
    const rawKcal = String(fd.get('kcal') ?? '').trim();
    const steps = rawSteps ? intOrNull(rawSteps) : null;
    const kcal = rawKcal ? intOrNull(rawKcal) : null;
    if (!rawSteps && !rawKcal) return toast('Введи шаги или активные калории');
    if (rawSteps && (steps == null || steps > 200000)) return toast('Шаги — числом, например 6500');
    if (rawKcal && (kcal == null || kcal > 10000)) return toast('Калории — числом, например 265');
    const k = ui.actDate;
    S.activity[k] = { steps, kcal };
    persist();
    closeSheet();
    render();
    const left = S.targets.move - (kcal ?? 0);
    if (kcal == null || !S.targets.move) toast('Активность записана');
    else if (left > 0) toast(`Записано. Нужно потратить ещё ${num(left)} ккал`);
    else if (left < 0) toast(`Цель выполнена. К норме еды добавлено ${num(-left)} ккал`);
    else toast('Записано. Цель по активности выполнена');
  },

  async meal(fd) {
    const ctx = ui.meal;
    if (!ctx) return;
    const kcal = intOrNull(fd.get('kcal'));
    // Нажал «Готово» на клавиатуре сразу после названия — считаем калории, а не сохраняем.
    if (kcal == null && String(fd.get('name') || '').trim() && S.settings.apiKey) return runEstimate();
    if (kcal == null || kcal > 10000) return toast('Введи калории числом');
    let m = ctx.id ? S.meals.find((x) => x.id === ctx.id) : null;
    if (!m) {
      const now = new Date();
      m = { id: uid(), date: ctx.date, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, photoId: null };
      S.meals.push(m);
    }
    m.name = String(fd.get('name') || '').trim() || 'Еда';
    m.kcal = kcal;
    m.protein = intOrNull(fd.get('protein'));
    m.fat = intOrNull(fd.get('fat'));
    m.carbs = intOrNull(fd.get('carbs'));
    let photoLost = false;
    if (ctx.photoDirty && ctx.photos.length) {
      const pid = m.photoId || uid();
      try {
        await putPhoto(pid, ctx.photos[0]);
        m.photoId = pid;
        photoCache.set(pid, ctx.photos[0]);
      } catch {
        photoLost = true;
      }
    } else if (ctx.photoDirty && m.photoId) {
      photoCache.delete(m.photoId);
      delPhoto(m.photoId).catch(() => {});
      m.photoId = null;
    }
    persist();
    closeSheet();
    render();
    toast(photoLost ? 'Записано, но фото сохранить не удалось' : 'Записано');
  },
};

// ---------- подключаем обработчики ----------
document.addEventListener('click', (e) => {
  unlockAudio();
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  A[el.dataset.act]?.(el, e);
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  FORMS[form.dataset.form]?.(new FormData(form), form);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'photo-input') onPhotoPicked(el);
  else if (el.id === 'import-input') onImportPicked(el);
  else if (el.dataset.set) applySetting(el);
  else if (el.matches('[data-health-box]') && el.value.trim()) applyHealth(el.value);
  else if (el.dataset.change === 'set-size') {
    const v = intOrNull(el.value);
    if (v) ui.setSize[el.dataset.ex] = clamp(v, 1, 500);
  }
});

// Нажатие мимо графика прячет его подсказку.
document.addEventListener(
  'pointerdown',
  (e) => {
    for (const [box, hide] of chartHiders) if (!box.contains(e.target)) hide();
  },
  true,
);

// Вставили текст из команды в запасное поле — сразу разбираем.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.matches?.('[data-health-box]') && parseHealthText(el.value)) applyHealth(el.value);
});

// В поле «сколько раз за подход» при нажатии выделяем число целиком:
// можно сразу печатать новое, не стирая старое.
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el.matches?.('.stepper input')) setTimeout(() => el.select(), 0);
});

// Вернулся в приложение — обновляем главный экран, чтобы подсказка про еду была по текущему времени.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.onboarded && ui.tab === 'today' && !$('.sheet')) render();
});

// Если приложение долго было свёрнуто, а на главном экране остался открыт прошлый
// день — возвращаемся к сегодняшнему, чтобы запись не ушла не туда.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
  } else if (hiddenAt && Date.now() - hiddenAt > 20 * 60 * 1000 && ui.viewDay !== dayKey() && !$('.sheet')) {
    ui.viewDay = dayKey();
    ui.setSize = {};
    if (S.onboarded) render();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    tick();
    syncWakeLock();
  }
});

// ---------- запуск ----------
if (S.onboarded) {
  // Сначала закрываем прошедшие недели, потом подгоняем сегодняшнюю норму под итог.
  const rolled = rollPlan(S, dayKey());
  normalizePlan();
  if (rolled) persist();
}
render();
setInterval(tick, 200);
syncWakeLock();

// Служебный файл sw.js держит копию приложения на телефоне, чтобы оно открывалось без интернета.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
