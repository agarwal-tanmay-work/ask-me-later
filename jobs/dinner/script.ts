// What a scripted agent does with this job in rehearsal mode. With a real model connected, this file is not used.

import { read, use, type Script } from '../../hub/brains/script.ts';

const ASHA = 'Asha collects it';
const START = 'Let her start';
const NIGHT = 'The night before';
const SKIP = 'Skip the cheese';
const BREAD = 'More bread';

export const script: Script = (said) => {
  const [cake, when, money] = said;
  if (!cake) return [
    [use('list_files', {}), read('calendar.txt'), read('guests.txt')],
    [read('rosas-cakes.txt'), read('kitchen.txt'), read('money.txt'), read('last-year.txt')],
    [use('write_file', { path: 'groundwork.md', text: 'Six people. Two vegetarians, so the lasagna suits everyone. One real nut allergy: both cakes are fine.\nHome from work about 19:30. Emi is done by 21:00.\nLast year: ate at 21:40, bread ran out first.\n' })],
    [use('ask_owner', {
      ask: 'Who gets the cake?', topic: 'people',
      why: 'Rosa’s shuts at 18:00 on the 31st and doesn’t deliver that day. You’re at work until 19:00.',
      options: [{ label: ASHA, means: 'Rosa’s orange cake, $38. She lives two minutes away and offered to help.' }, { label: 'I’ll bake it', means: 'Your mother’s orange cake, $11 and two hours of your time.' }],
    })],
  ];
  const buys = cake !== 'I’ll bake it';
  if (!when) return buys ? [
    [use('write_file', { path: 'order.md', text: 'Rosa’s: orange and olive oil cake for six, no nuts, $38. Order by noon on the 30th.\n' })],
    [use('ask_owner', {
      ask: 'Can Asha start dinner without you?', topic: 'people',
      why: 'You’re home about 19:30 and the lasagna takes 75 minutes, so waiting means eating at 20:45. Emi is done by nine.',
      options: [{ label: START, means: 'Dinner at 20:00. She’ll need your key.' }, { label: 'Wait for me', means: 'Dinner at 20:45, with cold starters to keep people going.' }],
    })],
  ] : [
    [use('write_file', { path: 'bake.md', text: 'Orange cake: 70 minutes in the oven, an hour to cool. No nuts in it.\nPut the lasagna together the night before too, so it only needs the oven at 19:30.\n' })],
    [use('ask_owner', {
      ask: 'When do you want to bake?', topic: 'time',
      why: 'The cake needs the oven for 70 minutes and an hour to cool, and the oven takes one tray at a time. You leave for work about 10:30 on the 31st.',
      options: [{ label: NIGHT, means: 'Bake on the 30th, after dinner. A calm morning.' }, { label: 'That morning', means: 'Up by 7:30 on the 31st. A fresher cake.' }],
    })],
  ];
  const early = when === START || when === NIGHT;
  // drinks and candles already bought: 55. lasagna 34, bread and salad 17.
  const starters = buys && early ? 19 : 17;
  const total = 55 + 34 + 41 + 17 + starters + (buys ? 38 : 11);
  if (!money) return [
    [use('write_file', { path: 'sums.md', text: `Bought already 55. Lasagna 34. Cheese 41. Bread and salad 17. ${buys && early ? 'Hot' : 'Cold'} starters ${starters}. Cake ${buys ? 38 : 11}.\nTotal ${total} against a limit of 180.\n` })],
    [use('ask_owner', buys ? {
      ask: `It’s $${total - 180} over. Cut something, or go over?`, topic: 'money',
      why: `Everything together comes to $${total} and your limit is $180. The cheese board is the biggest thing left to buy, at $41.`,
      options: [{ label: SKIP, means: `$${total - 41} in all. Last year nobody ran out of cheese.` }, { label: 'Go over', means: `$${total}, and everyone gets cheese.` }],
    } : {
      ask: `You’re $${180 - total} under. More bread?`, topic: 'money',
      why: `It comes to $${total} of your $180. Your note from last year says the bread ran out first.`,
      options: [{ label: BREAD, means: 'Two more loaves. Right on the limit.' }, { label: 'Leave it', means: `Stay at $${total}.` }],
    })],
  ];
  const cheese = money !== SKIP;
  const final = buys ? (cheese ? total : total - 41) : money === BREAD ? 180 : total;
  const eat = buys ? (early ? '20:00' : '20:45') : '20:20';
  const day = buys
    ? early
      ? [['Before 11:00', 'Leave your key with Asha'], ['17:30', 'Asha collects the cake from Rosa’s'], ['18:30', 'Asha puts the lasagna together at yours'], ['18:55', 'Lasagna in the oven'], ['19:30', 'You’re home'], ['19:45', 'Lasagna out to rest, hot starters in'], ['20:00', 'Dinner'], ['21:00', 'Cake, and Chen’s wine. Emi heads home']]
      : [['17:30', 'Asha collects the cake from Rosa’s'], ['19:30', 'You’re home. Cold starters out, everyone picks'], ['19:55', 'Lasagna in the oven'], ['20:45', 'Dinner'], ['21:00', 'Emi leaves with a slice of cake in a box'], ['21:20', 'Cake, and Chen’s wine']]
    : [...(early ? [['Dec 30, 20:00', 'Bake the cake'], ['Dec 30, 21:15', 'Put the lasagna together, into the fridge']] : [['Dec 30, evening', 'Put the lasagna together, into the fridge'], ['7:30', 'Bake the cake'], ['8:45', 'Out of the oven to cool while you get ready']]), ['19:30', 'You’re home. Lasagna in, cold starters out'], ['20:20', 'Dinner'], ['21:00', 'Cake, and Chen’s wine. Emi heads home']];
  const costs = [['Drinks and candles, already bought', '$55'], ['Lasagna', '$34'], ['Bread and salad', money === BREAD ? `$${17 + 180 - total}` : '$17'], [buys && early ? 'Hot starters' : 'Cold starters', `$${starters}`], ...(cheese ? [['Cheese board', '$41']] : []), [buys ? 'Cake from Rosa’s' : 'Things for the cake', buys ? '$38' : '$11'], ['In all', `$${final}`]];
  const row = ([a, b]: string[]) => ({ a: a!, b: b! });
  return [
    [
      ...(buys ? [
        use('hold_action', { kind: 'message', to: 'Asha', text: early ? 'Hi Asha! Taking you up on it. Could you pick up the cake from Rosa’s before six on the 31st, then let yourself in and start the lasagna about half six? It’s written down on the counter. I’ll drop my key round before eleven.' : 'Hi Asha! Taking you up on it. Could you pick up the cake from Rosa’s before six on the 31st? I’m stuck at work until seven. See you at half seven.' }),
        use('hold_action', { kind: 'purchase', to: 'Rosa’s Cakes', text: 'Orange and olive oil cake for six, no nuts, $38. To be collected by Asha on December 31 before 18:00.' }),
      ] : [use('hold_action', { kind: 'message', to: 'Everyone', text: `Dinner on the 31st is at ${eat}. Come from half seven, there’ll be things to pick at. Emi, you’ll be home by ten past nine.` })]),
      use('write_file', { path: 'shopping.md', text: `Lasagna: spinach, ricotta, pasta sheets, tomatoes\nBread and salad${money === BREAD ? ', and two more loaves' : ''}\n${buys && early ? 'Hot' : 'Cold'} starters\n${cheese ? 'Cheese board\n' : ''}${buys ? '' : 'Six oranges, eggs, olive oil\n'}Nothing with nuts in it: Ben.\n` }),
    ],
    [use('finish', {
      title: `Dinner at ${eat}, ${buys ? 'cake from Rosa’s' : 'cake by you'}`,
      summary: `${buys ? (early ? 'Asha has it in the oven before you’re home' : 'You cook, Asha brings the cake') : (early ? 'Everything hard is done the night before' : 'Up early, and a cake that’s still soft')}, for $${final}${cheese ? '' : ' and no cheese'}.`,
      sections: [
        { kind: 'timeline', heading: 'The day', rows: day.map(row) },
        { kind: 'list', heading: 'Who eats what', rows: [['Asha, Dele', 'Vegetarian. The lasagna is spinach'], ['Ben', 'No nuts anywhere, cake included'], ['Emi', buys && !early ? 'Leaves at nine with cake in a box' : 'Fed and home soon after nine']].map(row) },
        { kind: 'money', heading: 'What it costs', rows: costs.map(row) },
      ],
    })],
  ];
};
