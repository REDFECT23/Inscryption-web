// Static game data: assets paths, cards, sigils, battles, rewards, quotes.
// Pure data only – no DOM, safe to import in Node (tools/check.mjs).

export const ASSETS = {
  cards: 'assets/cards/',
  portraits: 'assets/portraits/',
  sigils: 'assets/sigils/',
  costs: 'assets/costs/',
  ui: 'assets/ui/',
  audio: 'assets/audio/',
  fonts: 'assets/fonts/',
};

export const HAND_MAX = 8;
export const SCALE_WIN = 5;

// Sigils (abilities). `icon` is a file inside assets/sigils/.
export const SIGILS = {
  flying: {
    name: 'Полёт',
    icon: 'ability_flying.png',
    desc: 'Бьёт напрямую по чаше весов, если напротив нет летающего существа.',
  },
  sharp: {
    name: 'Шипы',
    icon: 'ability_sharp.png',
    desc: 'Наносит 1 урон каждому, кто атакует её вблизи.',
  },
  split: {
    name: 'Раздвоение удара',
    icon: 'ability_splitstrike.png',
    desc: 'Атакует по диагонали влево и вправо, а не вперёд.',
  },
  venom: {
    name: 'Яд',
    icon: 'ability_deathtouch.png',
    desc: 'Мгновенно убивает любое существо, которому наносит урон.',
  },
  tristrike: {
    name: 'Тройной удар',
    icon: 'ability_tristrike.png',
    desc: 'Атакует влево, вперёд и вправо.',
  },
};

// Card definitions. `blood` = sacrifice cost. `delay` = extra queue turns for the AI only.
export const CARDS = {
  squirrel: {
    name: 'Белка', portrait: 'portrait_squirrel.png', atk: 0, hp: 1, blood: 0, sigils: [],
    token: true, desc: 'Бесплатная жертва. Не возвращается в колоду.',
  },
  opossum: { name: 'Опоссум', portrait: 'portrait_opossum.png', atk: 1, hp: 1, blood: 0, sigils: [] },
  stoat: { name: 'Горностай', portrait: 'portrait_stoat.png', atk: 1, hp: 2, blood: 1, sigils: [] },
  bullfrog: { name: 'Лягушка-бык', portrait: 'portrait_bullfrog.png', atk: 1, hp: 2, blood: 1, sigils: [] },
  mantis: { name: 'Мантис', portrait: 'portrait_mantis.png', atk: 1, hp: 1, blood: 1, sigils: ['split'] },
  sparrow: { name: 'Воробей', portrait: 'portrait_sparrow.png', atk: 1, hp: 1, blood: 1, sigils: ['flying'] },
  porcupine: { name: 'Дикобраз', portrait: 'portrait_porcupine.png', atk: 1, hp: 2, blood: 1, sigils: ['sharp'] },
  adder: { name: 'Гадюка', portrait: 'portrait_adder.png', atk: 1, hp: 1, blood: 1, sigils: ['venom'] },
  fieldmice: { name: 'Полевые мыши', portrait: 'portrait_fieldmice.png', atk: 2, hp: 1, blood: 1, sigils: [] },
  coyote: { name: 'Койот', portrait: 'portrait_coyote.png', atk: 2, hp: 1, blood: 1, sigils: [] },
  wolf: { name: 'Волк', portrait: 'portrait_wolf.png', atk: 3, hp: 2, blood: 2, sigils: [] },
  raven: { name: 'Ворон', portrait: 'portrait_raven.png', atk: 2, hp: 3, blood: 2, sigils: ['flying'] },
  wolverine: { name: 'Росомаха', portrait: 'portrait_wolverine.png', atk: 2, hp: 3, blood: 2, sigils: ['sharp'] },
  direwolf: { name: 'Лютоволк', portrait: 'portrait_direwolf.png', atk: 3, hp: 3, blood: 2, sigils: [], delay: 1 },
  vulture: { name: 'Гриф', portrait: 'portrait_vulture.png', atk: 3, hp: 2, blood: 3, sigils: ['flying'], delay: 1 },
  mantisgod: { name: 'Богомол-бог', portrait: 'portrait_mantisgod.png', atk: 2, hp: 2, blood: 2, sigils: ['tristrike'], delay: 1 },
  grizzly: { name: 'Гризли', portrait: 'portrait_grizzly.png', atk: 4, hp: 5, blood: 3, sigils: [], delay: 1 },
  moose: { name: 'Лось', portrait: 'portrait_moose.png', atk: 3, hp: 5, blood: 3, sigils: ['sharp'], delay: 1 },
};

export const STARTER_DECK = ['stoat', 'stoat', 'bullfrog', 'bullfrog', 'mantis', 'opossum'];
export const HAND_START = 0; // the player draws on the first turn

// Reward choice after each won battle (1 card is added to the deck).
export const REWARDS = [
  ['wolf', 'porcupine', 'sparrow'],
  ['adder', 'fieldmice', 'raven'],
  ['vulture', 'direwolf', 'mantisgod'],
  ['grizzly', 'moose', 'wolverine'],
];

// Battles of the campaign, easiest -> hardest.
// ritualStart/Gain/Max: the AI's blood budget for its own queue (+Gain blood every
// AI turn, at most Max blood can be saved). aiHandMax: how many cards it holds.
// threatTier: what kind of creatures the AI expects the player to play (for its lookahead).
export const BATTLES = [
  {
    id: 'glade', title: 'Поляна у дома', subtitle: 'Первая партия',
    roster: ['opossum', 'stoat', 'sparrow'],
    ritualStart: 0, ritualGain: 1, ritualMax: 2, aiHandStart: 1, aiHandMax: 3, threatTier: 1,
    startQuote: 'Садись. Сыграем по старым правилам: кровь, звери и весы. Никаких чудес.',
    winQuote: 'Хм. Поляна тебя приняла. Дальше лес будет злее.',
    loseQuote: 'Лес не любит торопливых. Попробуй ещё раз.',
  },
  {
    id: 'ravine', title: 'Гнилой овраг', subtitle: 'Вторая партия',
    roster: ['opossum', 'stoat', 'bullfrog', 'adder', 'porcupine', 'sparrow'],
    ritualStart: 0, ritualGain: 1, ritualMax: 2, aiHandStart: 1, aiHandMax: 3, threatTier: 2,
    startQuote: 'Овраг дышит сыростью. Здесь звери уже умеют ждать.',
    winQuote: 'Яд и шипы тебя не остановили. Любопытно.',
    loseQuote: 'Овраг забрал своё. В другой раз повезёт больше.',
  },
  {
    id: 'thicket', title: 'Чаща теней', subtitle: 'Третья партия',
    roster: ['porcupine', 'adder', 'fieldmice', 'coyote', 'mantis', 'raven', 'wolf'],
    ritualStart: 0, ritualGain: 1, ritualMax: 2, aiHandStart: 1, aiHandMax: 3, threatTier: 3,
    startQuote: 'В чаще мои звери выходят по одному, зато каждый знает своё дело.',
    winQuote: 'Ты читаешь мой стол, как старую книгу.',
    loseQuote: 'Тени сомкнулись. Ничего, попробуй пробиться снова.',
  },
  {
    id: 'mire', title: 'Туманная топь', subtitle: 'Четвёртая партия',
    roster: ['adder', 'porcupine', 'mantis', 'coyote', 'fieldmice', 'raven', 'direwolf', 'vulture'],
    ritualStart: 0, ritualGain: 1, ritualMax: 3, aiHandStart: 2, aiHandMax: 4, threatTier: 4,
    startQuote: 'Топь шепчет. Ей нравится смотреть, как ты считаешь каждую жертву.',
    winQuote: 'Даже топь расступилась. Остался последний стол.',
    loseQuote: 'Туман не выпустил тебя. Соберись и вернись.',
  },
  {
    id: 'lair', title: 'Логово Лешего', subtitle: 'Последняя партия',
    roster: ['opossum', 'mantis', 'adder', 'porcupine', 'raven', 'direwolf', 'vulture', 'mantisgod', 'grizzly'],
    ritualStart: 1, ritualGain: 1, ritualMax: 4, aiHandStart: 2, aiHandMax: 4, threatTier: 5,
    startQuote: 'Последняя партия. Победишь — лес отпустит тебя. Проиграешь — останешься на столе.',
    winQuote: '...Ты оказался хитрее, чем я думал. Иди. Лес тебя запомнит.',
    loseQuote: 'Логово не прощает спешки. Ещё одна партия?',
  },
];

// Leshy's short text lines (text only, he has no voice).
export const QUOTES = {
  aiHit: ['Весы любят меня больше.', 'Ещё немного — и твоя чаша опустеет.', 'Чувствуешь тяжесть?'],
  playerHit: ['...Хм. Неплохо.', 'Не зазнавайся.', 'Мои звери ещё покажут зубы.'],
  sacrifice: ['Кровь — хорошая плата.', 'Каждая жертва что-то значит.'],
  bigQueue: ['А вот и мой сюрприз.', 'Этот зверь умеет ждать.'],
  think: ['Леший размышляет', 'Леший смотрит на твой стол'],
};

export const VOICES = {
  trader: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `trader_${n}.wav`),
  win: ['luke_win_1.wav', 'luke_win_2.wav'],
  finalWin: ['luke_win_3.wav'],
  lose: ['luke_lose_1.wav', 'luke_lose_2.wav', 'luke_lose_3.wav'],
  hurt: ['luke_hit_1.wav', 'luke_hit_2.wav', 'luke_hit_3.wav', 'luke_hit_4.wav'],
};
