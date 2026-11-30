// The three-round study session. Each person gets one persona (name, home, the facts about them) and plays three
// rounds with the same group on the same scenario: getting a meal together. The details change each round (Friday
// dinner, Sunday brunch, lunch after midterms: new places, new times), and each person gets a matched private limit
// each round: the same kind of limit (a vegetarian stays vegetarian), worded for the new round, so every round is
// equally hard for every person.
//
// What changes between rounds is how the interface beside the chat comes into being. The AI in the chat behaves the
// same in all three: it reads the chat, keeps track of the plan, answers when someone writes @AI, and posts nothing
// else on its own.
//   Full board         Everything is there from the start: one folded section per part of the plan (the map of
//                      places, the time grid, the ways there, the budget) and what it costs you.
//   Made when asked    The side starts empty. When someone asks ("@AI show the map", "@AI make a poll: pizza or
//                      tacos", or the + button), the AI builds it on the spot.
//   Made as you talk   The side starts empty. The AI reads the chat and builds what fits as the talk moves: a part of
//                      the plan when people bring it up, a poll of the options people are split on, a tool when someone
//                      says "let's vote". Asking still works.
// The order rotates across tables (a Latin square), so each version comes first, second and third equally often, and
// is paired with each round's details equally often.
// Questions this answers: is it better to see everything at once, or to have the interface appear when needed? When it
// appears, should people ask for it or should the AI bring it on its own?
import { SCENARIOS, TRAVEL } from './scenarios.js';

export const STRUCTURES = {
  board: { id: 'board', name: 'Full board', short: 'Full board', ui: 'board', mode: 'listen', style: 'quiet',
    blurb: 'This round everything is on the board from the start: every part of the plan, the map, the ways there and what it costs you. Open any section to pick. The AI answers in the chat when you write @AI.' },
  ask: { id: 'ask', name: 'Made when you ask', short: 'When you ask', ui: 'ask', mode: 'listen', style: 'quiet',
    blurb: 'This round the side starts empty. When you want something, ask the AI and it builds it on the spot, for example "@AI show the map", "@AI make a poll: pizza or tacos", or tap + and describe it.' },
  auto: { id: 'auto', name: 'Made as you talk', short: 'As you talk', ui: 'auto', mode: 'listen', style: 'quiet',
    blurb: 'This round the side starts empty. The AI reads the chat and builds what you need as you talk: the map when you talk about places, a time grid when you talk about when, a poll when you disagree. You can still ask it for anything.' }
};
export const ORDERS = [['board', 'ask', 'auto'], ['ask', 'auto', 'board'], ['auto', 'board', 'ask']];
export const ROUND_MINUTES = Number(process.env.STUDY_ROUND_MINUTES || 10);
export const BRIEF_SECONDS = { first: 180, later: 90 };

// ---------- the scenario, three ways ----------
const o = (id, name, kw, meta) => ({ id, name, kw, ...(meta || {}) });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const L = (kind, id, text, words, violates, aiPrefs, say, extra) => ({ kind, id, text, re: new RegExp(words.map(esc).join('|'), 'i'), violates, aiPrefs, say, ...(extra || {}) });
const NO_CAR = (meal) => L('travel', 'no_car', 'You get carsick, so you can only take the bus or trolley.', ['carsick', 'car sick', 'motion sick', 'only the bus', 'only take the bus', 'trolley only'], (p) => p.travel !== 'transit', { travel: 'transit' }, `I get carsick, so the bus or trolley works best for me${meal ? ` for ${meal}` : ''}.`);
const BUDGET15 = (meal) => L('money', 'budget15', `You can spend at most $15 on ${meal}.`, ['$15', '15 dollars', 'budget', 'afford', 'broke', 'expensive', 'money'], (p) => p.budget !== 'low', { budget: 'low' }, 'Money is tight this week. I can do about 15 dollars.', { maxPerPerson: 15 });
const dinner = SCENARIOS.dinner;
const budget = dinner.fields.find((f) => f.id === 'budget');
const KIND = { veg: 'diet', shift_fri: 'timeA', away_sat: 'timeB', budget15: 'money', no_car: 'travel' };

export const ROUNDS = [
  { variant: 'friday_dinner', title: dinner.title, short: dinner.short, prompt: dinner.prompt, fields: dinner.fields,
    limits: dinner.limits.map((l) => ({ ...l, kind: KIND[l.id] })), info: dinner.info },
  { variant: 'sunday_brunch', title: 'Pick a place for Sunday brunch', short: 'Sunday brunch',
    prompt: 'Your friends want to get brunch together before one of you leaves town. Agree on where, when, and how you get there.',
    fields: [
      { id: 'where', name: 'Where', options: [
        o('bbqbrunch', 'Barbecue brunch in North Park', ['barbecue', 'bbq', 'north park', 'brisket'], { fare: 22, place: 'a barbecue brunch spot in North Park' }),
        o('lajolla', 'Cafe brunch in La Jolla', ['la jolla', 'pancakes', 'cafe brunch'], { fare: 25, place: 'a brunch cafe in La Jolla' }),
        o('mercato', 'Farmers market in Little Italy', ['farmers market', 'market', 'mercato', 'little italy'], { fare: 26, place: 'the Little Italy farmers market' }),
        o('campuscafe', 'Cafe on campus', ['on campus', 'campus cafe', 'cafe on campus'], { fare: 8, place: 'a cafe on campus' })] },
      { id: 'when', name: 'When', options: [
        o('sun10', 'Sunday at 10 am', ['10 am', '10am', 'sunday at 10', 'sunday morning']),
        o('sun12', 'Sunday at noon', ['noon', 'sunday at noon', 'sunday at 12', '12 pm']),
        o('sat11', 'Saturday at 11 am', ['saturday', 'sat', '11 am', '11am'])] },
      TRAVEL, budget],
    limits: [
      L('diet', 'veg', 'You are vegetarian, and the barbecue brunch place has almost nothing you can eat.', ['vegetarian', 'veggie', 'no meat', 'meat'], (p) => p.where === 'bbqbrunch', { where: 'mercato' }, 'I am vegetarian, so the barbecue place is hard for me. The market has lots I can eat.'),
      L('timeA', 'shift_sun', 'You work a morning shift until 11 am on Sunday.', ['shift', 'work until 11', 'working sunday', 'until 11'], (p) => p.when === 'sun10', { when: 'sun12' }, 'I work until 11 on Sunday, so 10 am is too early for me.'),
      L('timeB', 'grad_sat', 'You are at a friend\'s graduation all day Saturday.', ['graduation', 'saturday is out', 'busy saturday', 'busy on saturday'], (p) => p.when === 'sat11', { when: 'sun12' }, 'I am at a graduation all Saturday, so Sunday is better for me.'),
      BUDGET15('brunch'), NO_CAR('brunch')],
    info: [
      { kw: ['cost', 'price', 'expensive', 'cheap', '$', 'budget'], text: 'For this game: the campus cafe is about $9, the farmers market about $12, the La Jolla cafe about $16, and the barbecue brunch about $28 per person.' },
      { kw: ['trolley', 'bus', 'transit', 'far', 'get to'], text: 'For this game: the trolley reaches Little Italy and a bus reaches La Jolla; North Park is easiest by car.' }] },
  { variant: 'midterm_lunch', title: 'Pick a place for lunch after midterms', short: 'Lunch after midterms',
    prompt: 'Midterms are over, and your friends want to get lunch together this week. Agree on where, when, and how you get there.',
    fields: [
      { id: 'where', name: 'Where', options: [
        o('wings', 'Wings and burgers in Pacific Beach', ['wings', 'burger', 'pacific beach', 'pb'], { fare: 18, place: 'a wings and burger place in Pacific Beach' }),
        o('utc', 'Food hall at UTC', ['utc', 'food hall', 'mall'], { fare: 12, place: 'the food hall at UTC' }),
        o('oldtown', 'Tacos in Old Town', ['old town', 'taco', 'tacos'], { fare: 20, place: 'a taco place in Old Town' }),
        o('trucks', 'Food trucks on Library Walk', ['food truck', 'trucks', 'library walk'], { fare: 8, place: 'the food trucks on Library Walk' })] },
      { id: 'when', name: 'When', options: [
        o('wed12', 'Wednesday at noon', ['wednesday at noon', 'wednesday noon', 'wed at noon', 'wed noon', 'noon']),
        o('wed1', 'Wednesday at 1 pm', ['1 pm', '1pm', 'wednesday at 1', 'one o\'clock']),
        o('thu12', 'Thursday at noon', ['thursday', 'thu'])] },
      TRAVEL, budget],
    limits: [
      L('diet', 'veg', 'You are vegetarian, and the wings and burger place has almost nothing you can eat.', ['vegetarian', 'veggie', 'no meat', 'meat'], (p) => p.where === 'wings', { where: 'oldtown' }, 'I am vegetarian, so wings and burgers are hard for me. The tacos have veggie options.'),
      L('timeA', 'lab_wed', 'You have a lab until 12:30 on Wednesday.', ['lab', 'until 12:30', '12:30'], (p) => p.when === 'wed12', { when: 'wed1' }, 'I have a lab until 12:30 on Wednesday, so noon is too early for me.'),
      L('timeB', 'interview_thu', 'You have an interview all day Thursday.', ['interview', 'thursday is out', 'busy thursday', 'busy on thursday'], (p) => p.when === 'thu12', { when: 'wed1' }, 'I have an interview on Thursday, so Wednesday is better for me.'),
      BUDGET15('lunch'), NO_CAR('lunch')],
    info: [
      { kw: ['cost', 'price', 'expensive', 'cheap', '$', 'budget'], text: 'For this game: the food trucks are about $11, the tacos about $13, the UTC food hall about $16, and wings and burgers about $22 per person.' },
      { kw: ['trolley', 'bus', 'transit', 'far', 'get to'], text: 'For this game: the trolley reaches Old Town and UTC, the food trucks are a short walk, and Pacific Beach is easiest by car.' }] }
];
// The scenario for a round (1, 2 or 3). It keeps the id "dinner", so the facts, the map, the bill and the table
// booking that go with a meal out all work; variant says which round's details it has.
export function studyTask(round) {
  const r = ROUNDS[(Math.max(1, round) - 1) % ROUNDS.length];
  return { ...dinner, id: 'dinner', variant: r.variant, title: r.title, short: r.short, prompt: r.prompt, fields: r.fields, limits: r.limits, info: r.info };
}

// ---------- the surveys ----------
// Seven-point agreement items after each round (the same items every round, so rounds compare), one open question, and
// a final comparison.
export const ROUND_ITEMS = [
  ['overwhelm', 'The side of the screen felt overwhelming.'],
  ['find', 'I could find what I needed when I needed it.'],
  ['timing', 'The screen showed the right thing at the right time.'],
  ['useful', 'The cards and tools helped our group decide.'],
  ['planOk', 'The plan we ended up with works for me.'],
  ['ownership', 'Our group, not the AI, made the plan.'],
  ['effort', 'Getting to a plan took a lot of effort.']
];
export const FINAL_ITEMS = [
  ['prefer', 'Which would you want in a real group chat with your friends?'],
  ['clear', 'Which was the easiest to understand?'],
  ['fast', 'Which got your group to a plan the fastest?'],
  ['control', 'In which did you feel most in control of the screen?'],
  ['least', 'Which would you least want to use?']
];
export function checkRoundSurvey(body) {
  const out = {};
  for (const [k] of ROUND_ITEMS) { const n = Number(body?.[k]); if (!(n >= 1 && n <= 7)) return null; out[k] = Math.round(n); }
  out.change = String(body?.change || '').slice(0, 1000);
  return out;
}
export function checkFinalSurvey(body) {
  const ids = Object.keys(STRUCTURES), out = {};
  for (const [k] of FINAL_ITEMS) { if (!ids.includes(body?.[k])) return null; out[k] = body[k]; }
  out.why = String(body?.why || '').slice(0, 1500);
  return out;
}
