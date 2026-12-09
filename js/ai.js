// Оценка калорий по фотографии через Claude API.
//
// Приложение — обычная страница без сервера, поэтому запрос уходит прямо с телефона.
// Ключ пользователь вводит сам в настройках; он хранится только на устройстве и
// отправляется только на api.anthropic.com.

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5 — самая точная' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 — быстрее и дешевле' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5 — самая дешёвая' },
];

// Для этих моделей включаем «запасной вариант»: если модель по ошибке откажется
// отвечать, сервис сам переспросит другую. У Haiku такой возможности нет.
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);

const SYSTEM = [
  'Ты помогаешь вести дневник питания. По фотографии еды или по её описанию словами определи',
  'блюдо, оцени вес порции и посчитай калории, белки, жиры и углеводы для всей порции.',
  'На фото ориентируйся на видимые размеры посуды и приборов. В описании, если количество',
  'не указано, считай одну обычную порцию. Если блюд несколько — посчитай всё вместе и',
  'перечисли их в названии. Если точно определить нельзя — дай самую вероятную оценку и',
  'коротко скажи в comment, от чего она сильнее всего зависит (масло, соус, размер порции).',
  'Если это не еда и не напиток — верни is_food=false, нули в числах и объясни в comment.',
  'Если пользователь указал вес или количество (например «250 г», «2 шт.») — считай строго на',
  'это количество, не меняй его своей оценкой. Если на фото видна этикетка или упаковка с',
  'пищевой ценностью на 100 г — бери цифры с неё и пересчитай пропорционально на вес порции.',
  'Если по описанию считаешь обычную порцию, в comment прямо скажи, какую именно',
  '(например: «3 блина по 50 г» или «тарелка 300 г»), чтобы человек мог поправить.',
  'Название и комментарий пиши по-русски: название до 6 слов, комментарий — одно короткое предложение.',
].join(' ');

const SCHEMA = {
  type: 'object',
  properties: {
    is_food: { type: 'boolean', description: 'Есть ли на фото еда или напиток' },
    name: { type: 'string', description: 'Короткое название блюда по-русски' },
    grams: { type: 'integer', description: 'Оценка веса всей порции в граммах' },
    kcal: { type: 'integer', description: 'Калории всей порции' },
    protein: { type: 'integer', description: 'Белки, граммы' },
    fat: { type: 'integer', description: 'Жиры, граммы' },
    carbs: { type: 'integer', description: 'Углеводы, граммы' },
    comment: { type: 'string', description: 'Одно короткое предложение о точности оценки' },
  },
  required: ['is_food', 'name', 'grams', 'kcal', 'protein', 'fat', 'carbs', 'comment'],
  additionalProperties: false,
};

async function send(apiKey, body, withFallback) {
  const headers = {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': API_VERSION,
    // Разрешает запрос прямо из браузера. Безопасно здесь, потому что ключ свой
    // и лежит на своём же телефоне.
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  const payload = withFallback ? { ...body, fallbacks: 'default' } : body;
  if (withFallback) headers['anthropic-beta'] = FALLBACK_BETA;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  try {
    return await fetch(API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
  } catch {
    throw new Error('Нет связи с сервисом распознавания. Проверь интернет и попробуй ещё раз.');
  } finally {
    clearTimeout(timer);
  }
}

async function explain(res) {
  let detail = '';
  try {
    detail = (await res.json())?.error?.message || '';
  } catch {
    /* тело ответа не JSON — обойдёмся кодом ошибки */
  }
  if (/credit balance/i.test(detail)) {
    return 'На счёте API закончились деньги. Пополни баланс на platform.claude.com.';
  }
  switch (res.status) {
    case 401:
      return 'Ключ API не подошёл. Проверь его в настройках.';
    case 403:
      return 'У ключа нет доступа к этой модели. Выбери другую модель в настройках.';
    case 404:
      return 'Модель не найдена. Выбери другую модель в настройках.';
    case 413:
      return 'Фото слишком большое. Попробуй другое.';
    case 429:
      return 'Слишком много запросов или исчерпан лимит. Попробуй чуть позже.';
    default:
      if (res.status >= 500) return 'Сервис распознавания сейчас перегружен. Попробуй через минуту.';
      return `Сервис вернул ошибку${detail ? `: ${detail}` : ` ${res.status}`}`;
  }
}

const int = (v) => Math.max(0, Math.round(Number(v) || 0));

// Оценивает еду по фото (imageDataUrl, при желании с уточнением hint)
// или только по описанию словами (description).
// Возвращает { isFood, name, grams, kcal, protein, fat, carbs, comment }.
// images — до двух фото (еда и, например, этикетка), note — что написал человек.
// Всё уходит одним запросом, чтобы сервис видел фото и уточнение вместе.
export async function estimateMeal({ apiKey, model, images = [], note = '', imageDataUrl, hint, description }) {
  const pics = [...images, ...(imageDataUrl ? [imageDataUrl] : [])].slice(0, 2);
  const userText = String(note || hint || description || '').trim();
  if (!pics.length && !userText) throw new Error('Нужно фото или описание еды.');

  const content = pics.map((url) => {
    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(url);
    if (!m) throw new Error('Не удалось прочитать фото.');
    return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
  });
  let ask;
  if (pics.length) {
    ask = pics.length > 1
      ? 'Оцени еду. На фото — сама еда и, возможно, этикетка или упаковка с пищевой ценностью.'
      : 'Оцени еду на фото.';
    if (userText) ask += ` Уточнение от пользователя — оно важнее того, что видно на фото: «${userText}».`;
  } else {
    ask = `Оцени еду по описанию: «${userText}».`;
  }
  content.push({ type: 'text', text: ask });

  const body = {
    model,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: {
      effort: 'medium',
      format: { type: 'json_schema', schema: SCHEMA },
    },
    messages: [{ role: 'user', content }],
  };

  const withFallback = FALLBACK_MODELS.has(model);
  let res = await send(apiKey, body, withFallback);
  // Если сервис не принял запрос с «запасным вариантом», пробуем один раз без него.
  if (res.status === 400 && withFallback) res = await send(apiKey, body, false);
  if (!res.ok) throw new Error(await explain(res));

  const msg = await res.json();
  if (msg.stop_reason === 'refusal') {
    throw new Error('Сервис отказался оценивать это фото. Введи калории вручную.');
  }
  if (msg.stop_reason === 'max_tokens') {
    throw new Error('Ответ оборвался. Попробуй ещё раз.');
  }

  const text = (msg.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Не получилось разобрать ответ сервиса. Попробуй ещё раз.');
  }

  return {
    isFood: data.is_food !== false,
    name: String(data.name || '').slice(0, 80),
    grams: int(data.grams),
    kcal: int(data.kcal),
    protein: int(data.protein),
    fat: int(data.fat),
    carbs: int(data.carbs),
    comment: String(data.comment || '').slice(0, 240),
  };
}
