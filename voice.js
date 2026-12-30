// "Biscuit stars, all twenty-three, and yes to the sweater."
//
// One breath can answer several questions, in any order, and each answer decides what the next question was.
// So this walks the questions from the top, and for each one looks for the option the words point to. If they
// don't clearly point anywhere it stops there and leaves that question open, rather than guess.

                                                 

                                                     
                                                                                                      

export function match(words        , start       , life                       )                                          {
  const said = tokens(words);
  const heard          = [], spent = new Set        ();
  let at               = start;
  while (at?.question) {
    // A word may belong to an earlier question: in "Biscuit on top, and quote the baking", Biscuit is already spoken
    // for. So if everything that was said doesn't settle it, try again with only what is left over.
    const label                = choose(said, at.question) ?? choose(said.filter((t) => !spent.has(t.word)), at.question);
    if (!label) return { heard, open: at.id };
    for (const t of tokens(label)) spent.add(t.word);
    heard.push({ life: at.id, answer: label });
    const kid                                    = at.kids.find((k) => k.answer === label);
    at = kid ? life(kid.id) : null;
  }
  return { heard, open: null };
}

function choose(said         , q          )                {
  const labels = q.options.map((o) => tokens(o.label));
  const has = (l         , w        ) => l.some((t) => t.word === w);
  const scores = q.options.map((o, i) => {
    // Only words that tell this option apart from the others count.
    const own = labels[i] .filter((t) => !labels.some((l, j) => j !== i && has(l, t.word)));
    const hint = tokens(o.means).filter((t) => t.word.length > 3 && !labels.some((l) => has(l, t.word)));
    const score = (list         ) => list.reduce((n, t) => n + near(said, t), 0) / Math.max(1, Math.min(list.length, 3));
    return score(own) + 0.3 * score(hint);
  });
  const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s);
  // "No sweater" points away from one option. With two to choose from, that settles it.
  if (order[0] .s <= 0.25 && q.options.length === 2 && order[1] .s < -0.2) return q.options[order[0] .i] .label;
  return order[0] .s > 0.25 && order[0] .s - order[1] .s >= 0.2 ? q.options[order[0] .i] .label : null;
}

                                           

/** 1 if it was said the way the option says it, -1 if it was turned around, 0 if it never came up. */
function near(said         , { word, no }       )         {
  let hit = 0;
  for (const t of said) if (t.word === word || (word.length >= 5 && close(t.word, word))) hit = t.no === no ? 1 : -1;
  return hit;
}

const DOING = new Set(['skip', 'lose', 'drop']);
const NO = new Set(['no', 'not', 'without', 'dont', 'never', ...DOING]);
const DULL = new Set('a an and the it its i ill im id we be is are do to of on in for with me my you your please lets let say ok okay yes yeah then so um uh just that this go'.split(' '));
const NUMBERS                         = {
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', twenty: '20', thirty: '30', forty: '40', fifty: '50',
};

function tokens(text        )          {
  const plain = text.toLowerCase().normalize('NFKD').replace(/[’']/g, '')
    .replace(/\b(twenty|thirty|forty|fifty)[- ](one|two|three|four|five|six|seven|eight|nine)\b/g, (_, t        , o        ) => String(Number(NUMBERS[t]) + (o === 'one' ? 1 : Number(NUMBERS[o]))));
  const out          = [];
  for (const part of plain.split(/[,.;!?]|\b(?:and|but|then)\b/)) {
    let no = 0;
    for (const w of part.split(/[^a-z0-9]+/).filter(Boolean)) {
      // "Skip the cheese" is an answer in itself, so the word counts as well as turning down what follows. Said
      // twice, as in "don't skip the cheese", it turns back.
      if (NO.has(w)) {
        if (DOING.has(w)) out.push({ word: w, no: no > 0 });
        no = no > 0 ? 0 : 3;
        continue;
      }
      if (DULL.has(w)) continue;
      out.push({ word: stem(NUMBERS[w] ?? w), no: no > 0 });
      no--;
    }
  }
  return out;
}

const stem = (w        ) => (w.length > 4 ? w.replace(/(ies|es|s|ing|ed)$/, '') : w);

/** One slip of the ear: a letter wrong, missing or added. */
function close(a        , b        )          {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}
