// Parses and validates data/questions.txt. Every problem is reported with its line number.
export function parseQuestions(text, collisionKey) {
  const questions = [];
  const errors = [];
  let q = null;
  const fail = (line, msg) => errors.push(`line ${line}: ${msg}`);
  const list = (s) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    const n = i + 1;
    if (line.startsWith('## ')) {
      const [kind, id, tag] = line.slice(3).trim().split(/\s+/);
      if (kind !== 'main' && kind !== 'fast') return fail(n, `question type must be "main" or "fast", got "${kind}"`);
      if (!id) return fail(n, 'missing question id');
      if (tag && tag !== 'mx' && tag !== 'us') fail(n, `the word after the id must be "mx" or "us", got "${tag}"`);
      q = { id, kind, mx: tag === 'mx', us: tag === 'us', q: { es: '', en: '' }, answers: [], line: n };
      questions.push(q);
    } else if (!line || line.startsWith('#')) {
      return;
    } else if (!q) {
      fail(n, 'text before the first "## main …" or "## fast …" heading');
    } else if (/^(ES|EN):/i.test(line)) {
      q.q[line.slice(0, 2).toLowerCase()] = line.slice(3).trim();
    } else {
      const parts = line.split('|').map((s) => s.trim());
      if (parts.length !== 5) return fail(n, `expected 5 parts separated by "|", found ${parts.length}`);
      const points = Number(parts[0]);
      if (!Number.isInteger(points) || points <= 0) return fail(n, `points must be a whole number, got "${parts[0]}"`);
      q.answers.push({ es: parts[1], en: parts[2], points, syn: { es: list(parts[3]), en: list(parts[4]) }, line: n });
    }
  });

  const ids = new Set();
  for (const item of questions) {
    const at = (msg) => fail(item.line, `[${item.id}] ${msg}`);
    if (ids.has(item.id)) at('duplicate id');
    ids.add(item.id);
    if (!item.q.es) at('missing Spanish question (ES:)');
    if (!item.q.en) at('missing English question (EN:)');
    if (item.answers.length < 5 || item.answers.length > 8) at(`needs 5–8 answers, has ${item.answers.length}`);
    const total = item.answers.reduce((s, a) => s + a.points, 0);
    if (total !== 100) at(`points add up to ${total}, not 100`);
    const owner = new Map();
    item.answers.forEach((a, i) => {
      if (i && a.points > item.answers[i - 1].points) fail(a.line, `[${item.id}] answers must go from most to fewest points`);
      if (!a.es || !a.en) fail(a.line, `[${item.id}] answer needs both Spanish and English`);
      if (!a.syn.es.length || !a.syn.en.length) fail(a.line, `[${item.id}] synonyms needed in both languages`);
      for (const phrase of [a.es, a.en, ...a.syn.es, ...a.syn.en]) {
        const key = collisionKey(phrase);
        if (owner.has(key) && owner.get(key) !== i) {
          fail(a.line, `[${item.id}] "${phrase}" is listed under two different answers`);
        } else owner.set(key, i);
      }
    });
  }
  for (const item of questions) {
    delete item.line;
    item.answers.forEach((a) => delete a.line);
  }
  return { questions, errors };
}
