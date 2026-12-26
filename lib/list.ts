// SERVER ONLY: spots several answers typed at once ("like, subscribe and follow"), so the game can ask for just one.
// It never looks at which answers are on the board: if it did, being asked again would give them away.
import { distance, joinedForm, normalize, phrasesOf, type MatchAnswer } from './match';
import { questions } from './questions';
import pairs from './words.generated.json';

// Single things that happen to have an "and" or an "or" in their name.
const NAMES = `tom and jerry|tom y jerry|lilo and stitch|lilo y stitch|beauty and the beast|la bella y la bestia|rick and morty|rick y morty|
phineas and ferb|phineas y ferb|fast and furious|rapidos y furiosos|lady and the tramp|la dama y el vagabundo|romeo and juliet|romeo y julieta|
adam and eve|adan y eva|bonnie and clyde|hansel and gretel|hansel y gretel|jekyll and hyde|snakes and ladders|serpientes y escaleras|
barnes and noble|ben and jerrys|bed bath and beyond|dolce and gabbana|johnson and johnson|bath and body works|
rock and roll|rock y roll|black and white|blanco y negro|salt and pepper|sal y pimienta|peanut butter and jelly|crema de cacahuate y mermelada|
mac and cheese|macaroni and cheese|cookies and cream|fish and chips|ham and cheese|jamon y queso|rice and beans|arroz y frijoles|
hide and seek|trick or treat|truth or dare|verdad o reto|dulce o truco|bed and breakfast|show and tell|lost and found|
war and peace|guerra y paz|paz y amor|arts and crafts|song and dance|ups and downs|day and night|dia y noche|black and blue|
washing and drying|science and technology|law and order|la ley y el orden|this or that|dungeons and dragons|calabozos y dragones`
  .split(/\|\s*/);

// Commas, slashes and the like, or a joining word. "e" and "u" only count where Spanish uses them ("aguja e hilo", "siete u ocho").
const SPLIT = /\s*[,;/+&\n]+\s*(?:(?:y|e|and|or|o)\s+)?|\s+(?:y|and|or|o|e(?=\s+h?i)|u(?=\s+h?o))\s+/i;
const EMPTY = /^(?:|el|la|los|las|un|una|the|a|an|etc|no|yes|si|oh|ay|please|por favor|thanks|gracias)$/;

const compounds = new Set<string>(); // whole answers that contain a separator
const things = new Set<string>(); // every answer and everyday word, on its own
const learn = (phrase: string) => {
  const joined = joinedForm(phrase);
  things.add(joined);
  if (SPLIT.test(phrase)) compounds.add(joined);
};
for (const q of questions) for (const a of q.answers) phrasesOf(a).forEach(learn);
(pairs as string[][][]).flat(2).forEach(learn);
NAMES.forEach(learn);
'like|follow|follow me|share|comment|subscribe|dale like|sígueme|comparte|comenta|suscríbete'.split('|').forEach(learn);

const near = (joined: string, phrase: string) => distance(joined, phrase) <= (joined.length > 7 ? 2 : 1);

/** `board`: only used to let through an answer that is written there with its own "and" (a family's own questions). */
export function isList(text: string, board: MatchAnswer[] = []): boolean {
  const whole = joinedForm(text);
  if (!whole || things.has(whole) || board.some((a) => phrasesOf(a).some((p) => joinedForm(p) === whole))) return false;

  const parts = text.split(SPLIT).map(normalize).filter((p) => p.length > 1 && /[a-z]/.test(p) && !EMPTY.test(p));
  if (new Set(parts.map(joinedForm)).size > 1) {
    const own = board.flatMap(phrasesOf).filter((p) => SPLIT.test(p)).map(joinedForm);
    return ![...compounds, ...own].some((c) => near(whole, c)); // "mac and chese"
  }
  return parts.length === 1 && fewestThings(normalize(text).split(' ')) >= 3;
}

/** "like subscribe follow": the fewest separate things the words can be split into, or 0 if some word isn't one. */
function fewestThings(words: string[]): number {
  const best = [0, ...words.map(() => Infinity)];
  for (let end = 1; end <= words.length; end++) {
    for (let from = Math.max(0, end - 4); from < end; from++) {
      if (things.has(joinedForm(words.slice(from, end).join(' ')))) best[end] = Math.min(best[end], best[from] + 1);
    }
  }
  return Number.isFinite(best[words.length]) ? best[words.length] : 0;
}
