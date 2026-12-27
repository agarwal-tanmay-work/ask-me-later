// What a scripted agent does with this job in rehearsal mode. With a real model connected, this file is not used.

import { read, use, type Script } from '../../hub/brains/script.ts';

const TOP = [['Morning bun', '4.25', 'bun'], ['Country loaf', '8.50', 'loaf'], ['Almond croissant', '5.00', 'croissant'], ['Cheese scone', '3.75', 'scone'], ['Ginger cookie', '2.50', 'cookie']] as const;
const REST = [['Apple turnover', '4.50'], ['Baguette', '4.50'], ['Black bean brownie', '4.00'], ['Cardamom twist', '4.25'], ['Cherry galette', '6.50'], ['Fig danish', '5.25'], ['Focaccia slab', '5.50'], ['Lemon tart', '6.00'], ['Milk bread', '7.50'], ['Oat bar', '3.25'], ['Olive loaf', '9.00'], ['Pain au chocolat', '4.50'], ['Pecan square', '4.75'], ['Plain croissant', '3.75'], ['Raisin roll', '3.50'], ['Rosemary cracker', '5.00'], ['Seeded rye', '9.00'], ['Spelt loaf', '9.50']] as const;

export const FIVE = 'The five';
export const STAR = 'Biscuit stars';
export const SWEATER = 'Ugly sweater';

export function page(five: boolean, star: boolean, sweater: boolean): string {
  const quote = (words: string, who: string) => `  <blockquote>${words}<cite>${who}</cite></blockquote>`;
  const hero = star
    ? `<section class="hero star"><div><h1>Biscuit is in the window</h1><p>So are the buns. He's there from opening until about eleven. They rarely last as long.</p></div><img src="kit/${sweater ? 'biscuit-in-sweater' : 'biscuit'}.svg" alt="Biscuit, a wire-haired terrier${sweater ? ' in a red knitted sweater' : ''}, looking straight at you"></section>`
    : `<section class="hero"><div><h1>${five ? 'Get here before the buns go' : 'Twenty-three reasons to get up'}</h1><p>Baked in the back room from four in the morning. When it's gone, it's gone.</p></div><img src="kit/${five ? 'bun' : 'loaf'}.svg" alt="${five ? 'A morning bun, coiled and sugared' : 'A country loaf with three cuts across the crust'}"></section>`;
  const food = five
    ? `<section class="five">\n${TOP.map(([n, p, art]) => `  <div><img src="kit/${art}.svg" alt=""><h3>${n}</h3><p class="price">$${p}</p></div>`).join('\n')}\n</section>`
    : `<section class="board"><h2>Everything we bake</h2><ul>\n${[...TOP.map(([n, p]) => `  <li class="top-five">${n} <span>$${p}</span></li>`), ...REST.map(([n, p]) => `  <li>${n} <span>$${p}</span></li>`)].join('\n')}\n</ul></section>`;
  const words = star
    ? [quote('I proposed outside this bakery. Biscuit witnessed it.', 'Eli and Noor'), quote('My son will only eat bread that Biscuit has looked at.', 'Marisol G.'), quote('If Biscuit is in the window, the day will be fine.', 'Wen L.')]
    : [quote('The morning bun is the reason I own an alarm clock.', 'Theo R.'), quote('The country loaf lasts four days, if you hide it.', 'Ines K.'), quote('Loaf still crackling when they handed it over.', 'Simone V.')];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hollis Street Bakery</title><link rel="stylesheet" href="kit/kit.css"></head>
<body${sweater ? ' class="sweater"' : ''}>
<header class="top"><b>Hollis Street Bakery</b><span>214 Hollis Street, corner of 3rd</span></header>
${hero}
<p class="note">${sweater ? 'This page is wearing a sweater until January 6. ' : ''}Open December 31 until 13:00. Closed January 1 to 5. Back on January 6.</p>
${food}
<section class="words">
${words.join('\n')}
</section>
<footer class="foot"><div><h2>Hours</h2><dl><dt>Tuesday to Friday</dt><dd>7:00 to 15:00</dd><dt>Saturday</dt><dd>8:00 to 14:00</dd><dt>Sunday, Monday</dt><dd>closed</dd></dl></div>
<div><h2>Find us</h2><p>214 Hollis Street, corner of 3rd<br>555-0142<br>No online orders. Cash or card.</p></div></footer>
</body></html>
`;
}

export const script: Script = (said) => {
  const [what, dog, knit] = said;
  if (!what) return [
    [use('list_files', {}), read('about.txt'), read('hours.txt'), read('kit/README.txt')],
    [read('menu.csv'), read('sales-oct-to-dec.csv')],
    [use('write_file', { path: 'notes/what-sells.md', text: 'Sold October to December: 20,000.\nMorning bun 5,480. Country loaf 4,310. Almond croissant 2,960. Cheese scone 2,020. Ginger cookie 1,430.\nThose five: 16,200, which is 81%. The other 18: 3,800.\n' })],
    [use('ask_owner', {
      ask: 'Show your five best sellers, or all 23?', topic: 'taste',
      why: 'Five things make 81% of what you sell: morning buns, country loaves, almond croissants, cheese scones and ginger cookies. The other 18 share the rest.',
      options: [{ label: FIVE, means: 'Five big pictures with prices. Quick to take in.' }, { label: 'All 23', means: 'The whole price list, with the best sellers picked out.' }],
    })],
  ];
  if (!dog) return [
    [read('reviews.txt')],
    [use('write_file', { path: 'notes/what-people-say.md', text: '31 reviews. 14 are about Biscuit, the dog. 5 mention the buns.\n' })],
    [use('ask_owner', {
      ask: 'Should Biscuit be the star?', topic: 'taste',
      why: '14 of your 31 reviews are about the dog. Only 5 mention the buns.',
      options: [{ label: STAR, means: 'He gets the top of the page, edge to edge.' }, { label: 'Bread first', means: 'The baking leads. Biscuit stays in the window.' }],
    })],
  ];
  if (!knit) return [
    [use('write_file', { path: 'index.html', text: page(what !== 'All 23', dog !== 'Bread first', false) })],
    [use('ask_owner', {
      ask: 'Put the page in an ugly sweater until January 6?', topic: 'taste',
      why: 'You’re closed January 1 to 5, so the page needs a holiday notice anyway, and Nora’s knitted bunting is up until the 6th.',
      options: [{ label: 'Keep it clean', means: 'Same page, no knitwear, with a plain holiday notice.' }, { label: SWEATER, means: 'Knitted, blinking and impossible to miss. Comes off on the 6th.' }],
    })],
  ];
  const five = what !== 'All 23', star = dog !== 'Bread first', sweater = knit === SWEATER;
  return [
    [use('write_file', { path: 'index.html', text: page(five, star, sweater) })],
    [use('read_file', { path: 'index.html' })],
    [
      use('hold_action', { kind: 'publish', to: 'hollisstreetbakery.example', text: 'Put index.html and the kit folder live as the home page.' }),
      use('finish', {
        title: `${star ? 'Biscuit' : five ? 'The buns' : 'The bread'}${star ? ` and ${five ? 'the five best sellers' : 'the whole menu'}` : ` first, ${five ? 'five things to buy' : 'all 23 on the board'}`}`,
        summary: `${star ? 'The dog gets the window seat' : 'The baking does the talking'}, with ${five ? 'five big sellers below' : 'every price on one board'}${sweater ? ', knitted for the holidays' : ''}.`,
        page: 'index.html',
      }),
    ],
  ];
};
