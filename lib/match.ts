// Forgiving, bilingual answer matching. Pure functions, no I/O.
// Written with erasable TypeScript only so Node scripts can import it directly.

export interface MatchAnswer {
  es: string;
  en: string;
  syn: { es: string[]; en: string[] };
}

const ARTICLES = new Set(['el', 'la', 'los', 'las', 'lo', 'un', 'una', 'unos', 'unas', 'the', 'a', 'an']);

// Words that never change which answer somebody means ("ir a la playa" = "beach").
const FILLER = new Set(
  ('mi mis tu tus su sus my your his her their our some algo alguna alguno muy very really mucho mucha muchos muchas much ' +
    'many lot lots more mas poco big grande small chico nuevo new good bueno buena go going ir to en in on at with con por ' +
    'for para de del of y and e que se me te al get getting have having tener hacer make making do doing dar give it is es son ' +
    'one ones pues este like como un una its im i they he she we tomar beber comer eat drink use usar using wear wearing ' +
    'poner ponerse ponerme put putting').split(' '),
);

const NUMBERS: Record<string, string> = {
  dos: '2', two: '2', tres: '3', three: '3', cuatro: '4', four: '4', cinco: '5', five: '5', seis: '6', six: '6',
  siete: '7', seven: '7', ocho: '8', eight: '8', nueve: '9', nine: '9', diez: '10', ten: '10',
};

const IRREGULAR: Record<string, string> = {
  children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse', people: 'person',
  knives: 'knife', leaves: 'leaf', wives: 'wife', shelves: 'shelf', loaves: 'loaf', geese: 'goose',
  // Would otherwise lose the final e and turn into hat, tap and call.
  hate: 'odio', tape: 'cinta', calle: 'street',
};

// Everyday words that must never be "typo-corrected" into a board answer.
const COMMON_WORDS =
  'casa cama cara capa copa sopa ropa gato pato rato plato mano mono moño nono peso beso queso hueso yeso perro cerro carro ' +
  'barro burro gorro jabon jamon salon balon melon limon raton pasta pista lista vista carta marta tarta corta mesa misa pisa ' +
  'risa rosa cosa bota boca bola cola hola sola vela tela muela cuna luna una cuento viento ciento lento pelo palo malo mala ' +
  'pala sala bala tala dedo dado lado hada nada codo todo lodo mar sal sol col pan paz pez luz voz red rey ley mes tos dos ' +
  'caja baja hoja coja teja reja oveja abeja vaca saca laca foca taza raza caza lana rana cana dama fama rama lama pera cera ' +
  'silla villa milla pollo rollo papa papel pastel clavo claro oro toro loro moro coro foro tren cien bien piel miel hiel ' +
  'fuego juego huevo nuevo jueves nieve nueve leche noche coche moche fecha flecha techo pecho hecho ' +
  'boat goat coat bear pear dear deer beer near year hear heart earth hand sand land band wind wine line lion bean beam team ' +
  'steam meat meal deal seal seat heat neat boot book cook look hook foot food wood good door poor pool cool tool fool ball ' +
  'bell bill call tall wall well will doll dull full fall mall hat cat bat rat mat hot pot dot cot dog fog hog log bog cow ' +
  'how bow row sun son run gun fun bun car bar far jar star start chair hair stairs plane plate place planet plant paint ' +
  'light night right fight sight eight lamp camp damp stamp bread break brake bride brick truck duck luck sock rock lock ' +
  'clock cloud clown crown brown towel tower flower power shower shirt short sheet sheep sleep ship shop chip chop cheese ' +
  'cheer house horse mouse nurse purse phone stone bone cone zone money honey monkey donkey turkey water later paper pepper ' +
  'letter butter better cake lake bake make snake snack black block candle handle candy sandy cream dream storm store story ' +
  'glass grass class dress press train brain rain ring king wing sing song long table cable watch match beach peach teach ' +
  'coach couch touch mouth month south north tooth truth';

export function normalize(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stem(word: string): string {
  let w = IRREGULAR[word] ?? NUMBERS[word] ?? word;
  if (w.length <= 3) return w.replace(/z$/, 'c');
  if (w.endsWith('ies')) w = w.slice(0, -3) + 'i';
  else if (w.endsWith('es')) w = w.slice(0, -2);
  else if (w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.endsWith('ie')) w = w.slice(0, -1);
  return w.replace(/y$/, 'i').replace(/z$/, 'c');
}

/** Sound-alike key: covers the usual Spanish spelling mix-ups (b/v, s/c/z, ll/y, silent h…). */
function phonetic(joined: string): string {
  return joined
    .replace(/ph/g, 'f')
    .replace(/ch/g, '#')
    .replace(/sh/g, '$')
    .replace(/h/g, '')
    .replace(/ll/g, 'y')
    .replace(/i(?=[aeou])/g, 'y')
    .replace(/yy+/g, 'y')
    .replace(/v/g, 'b')
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/gu(?=[ei])/g, 'g')
    .replace(/g(?=[ei])/g, 'j')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c$/, 's')
    .replace(/[cq]/g, 'k')
    .replace(/z/g, 's')
    .replace(/x/g, 'ks')
    .replace(/w/g, 'u')
    .replace(/(.)\1+/g, '$1');
}

/** Damerau–Levenshtein (adjacent swaps count as one edit). */
export function distance(a: string, b: string): number {
  if (a === b) return 0;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) rows.push([i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2][j - 2] + 1);
      rows[i][j] = d;
    }
  }
  return rows[a.length][b.length];
}

interface Form {
  joined: string; // stemmed, articles removed, no spaces
  sorted: string; // same tokens, order-independent
  core: string; // filler words removed too
  sound: string;
  tokens: string[];
  length: number; // letters before stemming, for the typo allowance
}

function toForm(text: string): Form {
  const raw = normalize(text).split(' ').filter(Boolean);
  const kept = raw.filter((w) => !ARTICLES.has(w));
  const words = kept.length ? kept : raw;
  const tokens = words.map(stem);
  const coreTokens = words.filter((w) => !FILLER.has(w)).map(stem);
  const joined = tokens.join('');
  return {
    joined,
    sorted: [...tokens].sort().join(' '),
    // "te" is a filler word but "té" is tea: "helado" must not match "té helado".
    core: (coreTokens.length && !/(^|\s)té(\s|$)/i.test(text.normalize('NFC')) ? [...coreTokens].sort() : []).join(' '),
    sound: phonetic(joined),
    tokens,
    length: words.join('').length,
  };
}

const formCache = new Map<string, Form>();
function cachedForm(text: string): Form {
  let f = formCache.get(text);
  if (!f) {
    if (formCache.size > 60000) formCache.clear(); // also sees what players type
    formCache.set(text, (f = toForm(text)));
  }
  return f;
}

const vocabulary = new Set<string>(COMMON_WORDS.split(' ').map((w) => stem(normalize(w))));
/** Teach the matcher every word used anywhere in the pack, so real words aren't treated as typos. */
export function learnVocabulary(phrases: Iterable<string>) {
  for (const p of phrases) for (const t of cachedForm(p).tokens) vocabulary.add(t);
}

export function phrasesOf(a: MatchAnswer): string[] {
  return [a.es, a.en, ...a.syn.es, ...a.syn.en];
}

function allowedEdits(length: number): number {
  if (length <= 3) return 0;
  return length <= 7 ? 1 : 2;
}

/** Index of the board answer the text means, or -1. */
export function matchAnswer(text: string, answers: MatchAnswer[]): number {
  const guess = toForm(text.slice(0, 80));
  if (!guess.joined) return -1;
  const forms = answers.map((a) => phrasesOf(a).map(cachedForm));
  const find = (test: (f: Form) => boolean) => forms.findIndex((list) => list.some(test));

  let hit = find((f) => f.joined === guess.joined);
  if (hit < 0) hit = find((f) => f.sorted === guess.sorted);
  if (hit < 0 && guess.core) {
    // Ignoring filler words must point at exactly one answer.
    const hits = forms.flatMap((list, i) => (list.some((f) => f.core === guess.core) ? [i] : []));
    if (hits.length === 1) hit = hits[0];
  }
  if (hit < 0 && guess.tokens.length > 2) {
    // A longer sentence that contains a whole two-or-more-word answer.
    const said = new Set(guess.tokens);
    const hits = forms.flatMap((list, i) =>
      list.some((f) => f.core.includes(' ') && f.core.split(' ').every((t) => said.has(t))) ? [i] : [],
    );
    if (hits.length === 1) hit = hits[0];
  }
  if (hit >= 0) return hit;

  // From here on we are guessing at misspellings; skip if every word is a real one.
  if (guess.tokens.every((t) => vocabulary.has(t))) return -1;

  if (guess.sound.length >= 3) {
    hit = find((f) => f.sound === guess.sound);
    if (hit >= 0) return hit;
  }

  let best = -1;
  let bestDistance = Infinity;
  forms.forEach((list, i) => {
    for (const f of list) {
      const length = Math.min(guess.length, f.length);
      const allowed = allowedEdits(length);
      if (!allowed || Math.abs(f.joined.length - guess.joined.length) > allowed) continue;
      if (length <= 5 && f.joined[0] !== guess.joined[0]) continue;
      const d = distance(guess.joined, f.joined);
      if (d <= allowed && d < bestDistance) {
        best = i;
        bestDistance = d;
      }
    }
  });
  return best;
}

/** Same answer even though neither is on the board (Fast Money duplicate check). */
export function sameText(a: string, b: string): boolean {
  const fa = toForm(a);
  const fb = toForm(b);
  if (!fa.joined || !fb.joined) return false;
  if (fa.sorted === fb.sorted || fa.joined === fb.joined) return true;
  return distance(fa.joined, fb.joined) <= Math.min(1, allowedEdits(Math.min(fa.length, fb.length)));
}

/** Exact form used by the pack validator to find words listed under two answers. */
export function collisionKey(text: string): string {
  return cachedForm(text).sorted;
}

/** The text as the matcher sees it: no accents, articles, plurals or spaces. */
export const joinedForm = (text: string): string => cachedForm(text).joined;
