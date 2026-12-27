// What a scripted agent does with this job in rehearsal mode. With a real model connected, this file is not used.

import { read, use, type Script } from '../../hub/brains/script.ts';

const EARLY = 'Take the 6:40';
const LENA = 'Lena stays over';
const TUESDAY = 'Tuesday in person';

export const script: Script = (said) => {
  const [flight, next, last] = said;
  if (!flight) return [
    [use('list_files', {}), read('airline-email.txt'), read('workshop.txt')],
    [read('hotel.txt'), read('home.txt'), read('people.txt')],
    [use('write_file', { path: 'the-clash.md', text: 'New flight lands 17:50. The workshop is 15:00 to 17:00. It would be over before you landed.\nThe airline and Ines both need to know tonight. The hotel can wait until January 2.\n' })],
    [use('ask_owner', {
      ask: 'Fly earlier, or move the workshop?', topic: 'time',
      why: 'The new flight lands at 17:50. Your workshop with Ines ends at 17:00.',
      options: [{ label: EARLY, means: 'Lands 9:55, no extra cost. You’d leave home at 5:00.' }, { label: 'Move the workshop', means: 'Ines offered Tuesday at 10:00, or Monday at 19:00 online.' }],
    })],
  ];
  const early = flight !== 'Move the workshop';
  if (!next) return early ? [
    [use('write_file', { path: 'morning.md', text: 'Leave 5:00. At the airport 5:40. Fly 6:40.\nLena comes at 11:00. That is six hours. Pickle can do five.\n' })],
    [use('ask_owner', {
      ask: 'Who has Pickle early on Monday?', topic: 'people',
      why: 'You’d leave at 5:00 and Lena comes at 11:00. That’s six hours, and Pickle can’t do more than five.',
      options: [{ label: LENA, means: '$40 for the Sunday night. Pickle never notices you’ve gone.' }, { label: 'Ask Tom', means: 'Free. He has a key and is up at five anyway.' }],
    })],
  ] : [
    [use('write_file', { path: 'ines.md', text: 'Two offers from Ines: Tuesday 10:00 in person, or Monday 19:00 online. She hates being told late.\n' })],
    [use('ask_owner', {
      ask: 'Which of Ines’s times?', topic: 'time',
      why: 'She can do Tuesday at 10:00 in person or Monday at 19:00 online, if she hears tonight.',
      options: [{ label: TUESDAY, means: 'Keep the 14:35 flight and see her fresh on Tuesday.' }, { label: 'Monday online', means: 'Two hours on a call. You may not need the flight at all.' }],
    })],
  ];
  const lena = next === LENA, tuesday = next !== 'Monday online';
  if (!last) return early ? [
    [use('write_file', { path: 'pickle.md', text: lena ? 'Lena sleeps over on Sunday: $40, then $35 for Monday.\n' : 'Tom looks in at 6:00 and 9:00. Lena takes over at 11:00: $35.\n' })],
    [use('ask_owner', {
      ask: 'Where do you want the spare five hours?', topic: 'taste',
      why: 'You land at 9:55 and the workshop starts at 15:00. Mira lives fifteen minutes from it and has asked you to visit since June.',
      options: [{ label: 'Lunch with Mira', means: 'At hers by 11:00, at the workshop by 14:45.' }, { label: 'Quiet time to prepare', means: 'Leave bags at the Quay Hotel and work nearby.' }],
    })],
  ] : tuesday ? [
    [use('write_file', { path: 'monday-night.md', text: 'Land 17:50. The hotel desk is open until 22:00. Free to cancel until January 2.\nMira: fifteen minutes from Quay Street, sofa bed.\n' })],
    [use('ask_owner', {
      ask: 'Hotel, or Mira’s sofa bed?', topic: 'money',
      why: 'The hotel is $164 and free to cancel until January 2. Mira lives fifteen minutes from the workshop and has asked you to visit since June.',
      options: [{ label: 'Mira’s sofa bed', means: '$164 saved, and dinner with your sister.' }, { label: 'The hotel', means: 'A proper bed before a two-hour workshop.' }],
    })],
  ] : [
    [use('write_file', { path: 'do-we-fly.md', text: 'Online means the trip has no work in it. Refund is $312 if you ask tonight. Hotel $164, free to cancel until January 2.\n' })],
    [use('ask_owner', {
      ask: 'If it’s online, do you still want to go?', topic: 'taste',
      why: 'The airline will refund the whole $312 if you ask tonight, and the hotel is free to cancel. Mira would still love to see you.',
      options: [{ label: 'Stay home', means: '$312 back and no hotel to pay for. Take the call in your kitchen, Pickle on your feet.' }, { label: 'Go anyway', means: 'See Mira. Take the call at her place.' }],
    })],
  ];
  const row = ([a, b]: string[]) => ({ a: a!, b: b! });
  const p = (() => {
    if (early) {
      const mira = last === 'Lunch with Mira';
      return {
        title: `The 6:40, ${mira ? 'then lunch with Mira' : 'then a quiet morning'}`,
        summary: `You make the workshop with ${mira ? 'time to see your sister first' : 'five hours to get ready'}, and ${lena ? 'Lena' : 'Tom'} has Pickle.`,
        time: [...(lena ? [['Sunday, 20:00', 'Lena arrives to stay the night']] : []), ['5:00', 'Leave home'], ...(lena ? [] : [['6:00', 'Tom looks in on Pickle, and again at 9:00']]), ['6:40', 'Fly'], ['9:55', 'Land'], ...(mira ? [['11:00', 'At Mira’s. Lunch'], ['14:30', 'Walk to Quay Street']] : [['10:45', 'Bags at the Quay Hotel. Prepare'], ['14:45', 'Walk to number 40']]), ['15:00', 'Workshop with Ines, as planned'], ['17:00', 'Done. Check in at the hotel']],
        cost: [['Changing the flight', '$0'], ['Hotel, one night', '$164'], [lena ? 'Lena, Sunday night and Monday' : 'Lena, from 11:00', lena ? '$75' : '$35']],
        changes: [['Flight', '9:10 becomes 6:40'], ['Workshop', 'No change'], ['Pickle', lena ? 'Lena from Sunday night' : 'Tom until 11:00, then Lena']],
        held: [['booking', 'The airline', 'Switch me to the 6:40 on Monday, January 4, at no cost.'], lena ? ['message', 'Lena', 'Hi Lena, my flight has moved to very early on Monday. Could you stay over on Sunday night, for the $40? Any time after eight is good.'] : ['message', 'Tom', 'Hi Tom, my flight on Monday is now at silly o’clock. Could you look in on Pickle about six and again about nine? Lena takes over at eleven.'], ...(mira ? [['message', 'Mira', 'I’m in town on Monday from ten! Lunch at yours? I have to be on Quay Street for three.']] : [])],
      };
    }
    if (tuesday) {
      const sofa = last !== 'The hotel';
      return {
        title: `Workshop on Tuesday, ${sofa ? 'Monday at Mira’s' : 'Monday at the hotel'}`,
        summary: `The new flight works after all, and you see Ines rested${sofa ? '. The hotel money stays yours' : ''}.`,
        time: [['Monday, 11:00', 'Lena arrives for Pickle'], ['12:55', 'Leave home'], ['14:35', 'Fly'], ['17:50', 'Land'], sofa ? ['19:00', 'Dinner at Mira’s'] : ['19:00', 'Check in at the Quay Hotel'], ['Tuesday, 10:00', 'Workshop with Ines, 40 Quay Street'], ['12:00', 'Done']],
        cost: [['Changing the flight', '$0'], [sofa ? 'Hotel, cancelled' : 'Hotel, one night', sofa ? '$0' : '$164'], ['Lena, Monday', '$35']],
        changes: [['Flight', 'Keep the new one, 14:35'], ['Workshop', 'Monday 15:00 becomes Tuesday 10:00'], ['Hotel', sofa ? 'Cancel by January 2' : 'No change']],
        held: [['message', 'Ines', 'Hi Ines, the airline has moved my flight and I’d land after we finish on Monday. Could we take you up on Tuesday at 10:00? Sorry for the shuffle, and thank you for having a plan B.'], ...(sofa ? [['message', 'Mira', 'Guess who’s in town on Monday night. Is the sofa bed free? I land at ten to six.'], ['booking', 'Quay Hotel', 'Please cancel my room for Monday, January 4.']] : [])],
      };
    }
    const go = last === 'Go anyway';
    return {
      title: go ? 'Online with Ines, in person with Mira' : 'No trip, $312 back',
      summary: go ? 'The work becomes a call, and the flight becomes a visit to your sister.' : 'The workshop becomes a call and the rest of Monday is yours.',
      time: go ? [['11:00', 'Lena arrives for Pickle'], ['12:55', 'Leave home'], ['14:35', 'Fly'], ['17:50', 'Land'], ['18:40', 'At Mira’s. Borrow a quiet room'], ['19:00', 'Workshop with Ines, online'], ['21:00', 'Late dinner with Mira']] : [['Before midnight', 'Ask the airline for the refund'], ['Monday, 19:00', 'Workshop with Ines, online, from your kitchen'], ['21:00', 'Done. Walk Pickle']],
      cost: go ? [['Flight', '$0 extra'], ['Hotel, cancelled', '$0'], ['Lena, Monday', '$35']] : [['Flight, refunded', '−$312'], ['Hotel, cancelled', '$0'], ['Lena, not needed', '$0']],
      changes: [['Flight', go ? 'Keep the new one, 14:35' : 'Refunded'], ['Workshop', 'Monday 15:00 becomes 19:00, online'], ['Hotel', 'Cancel by January 2']],
      held: [['message', 'Ines', 'Hi Ines, the airline has moved my flight past our workshop. Could we do Monday at 19:00 online instead, as you offered? I’ll send a link in the morning.'], ['booking', 'Quay Hotel', 'Please cancel my room for Monday, January 4.'], go ? ['message', 'Mira', 'I’m coming to see you on Monday! I land at ten to six and need a quiet room for a call from seven to nine. Then I’m all yours.'] : ['booking', 'The airline', 'Please refund my flight on Monday, January 4: $312.']],
    };
  })();
  return [
    p.held.map(([kind, to, text]) => use('hold_action', { kind, to, text })),
    [use('finish', { title: p.title, summary: p.summary, sections: [{ kind: 'timeline', heading: 'The trip', rows: p.time.map(row) }, { kind: 'list', heading: 'What changes', rows: p.changes.map(row) }, { kind: 'money', heading: 'What it costs', rows: p.cost.map(row) }] })],
  ];
};
