// The two-round study session. Each person gets one persona (name, home, the facts about them) and plays two
// rounds with the same group on the same scenario: agreeing on an apartment and signing a 12-month lease together. The
// situation changes each round (next year's lease, a landlord selling, the last year before graduating), and each
// person gets a matched private limit each round: the same kind of limit (money, sleep, timing, commute, something
// they checked), worded for the new round, so every round is equally hard for every person.
//
// What changes between rounds is how the interface beside the chat comes into being. The AI in the chat behaves the
// same in every round: it reads the chat, keeps track of the plan, answers when someone writes @AI, and posts nothing
// else on its own.
//   Full board         Everything is there from the start: one folded section per part of the plan (the map of
//                      areas, the rooms, the rent, when the lease starts) and what it costs you.
//   Made when asked    The side starts empty. When someone asks ("@AI show the map", "@AI make a poll for the
//                      rent", or the + button), the AI builds it on the spot.
//   Made as you talk   The side starts empty. The AI reads the chat and builds what fits as the talk moves: a part of
//                      the plan when people bring it up, a poll of the options people are split on, a tool when someone
//                      says "let's vote". Asking still works.
// Three versions exist; a session compares two of them (PAIR, below; by default the full board against made as you
// talk). The order alternates across tables, so each comes first and second equally often, and each is paired with
// each round's situation equally often.
// The question by default: is it better to see everything at once, or to have the AI build the interface as it is
// needed?
import { SCENARIOS } from './scenarios.js';

export const STRUCTURES = {
  board: { id: 'board', name: 'Full board', short: 'Full board', ui: 'board', mode: 'listen', style: 'quiet',
    blurb: 'This round everything is on the board from the start: the map of areas, the rooms, the rent, when the lease starts, and what it costs you. Open any part to pick. The AI answers in the chat when you write @AI.' },
  ask: { id: 'ask', name: 'Made when you ask', short: 'When you ask', ui: 'ask', mode: 'listen', style: 'quiet',
    blurb: 'This round the side starts empty. When you want something, ask the AI and it builds it on the spot, for example "@AI show the map", "@AI make a poll for the rent", or tap + and describe it.' },
  auto: { id: 'auto', name: 'Made as you talk', short: 'As you talk', ui: 'auto', mode: 'listen', style: 'quiet',
    blurb: 'This round the side starts empty. The AI reads the chat and builds what you need as you talk: the map when you talk about areas, the rent when you talk about money, a poll when you disagree. You can still ask it for anything.' }
};
// Two structures, back to back (Dec 1, on Steven's advice: two are easier to counterbalance and for people to keep
// apart in the survey, and the session fits in about 30 minutes). Half the tables get A then B, half B then A.
// STUDY_PAIR picks another pair, for example STUDY_PAIR=ask,auto.
export const PAIR = (() => { const x = String(process.env.STUDY_PAIR || 'board,auto').split(',').map((y) => y.trim()).filter((y) => y in STRUCTURES); return x.length === 2 && x[0] !== x[1] ? x : ['board', 'auto']; })();
export const ORDERS = [[PAIR[0], PAIR[1]], [PAIR[1], PAIR[0]]];
export const ROUNDS_OF = 2;
export const ROUND_MINUTES = Number(process.env.STUDY_ROUND_MINUTES || 10);
export const BRIEF_SECONDS = { first: 150, later: 75 };

// ---------- the scenario, three ways ----------
// A lease: the group must agree on one apartment and sign a 12-month lease together, with real money on the line. Each
// round is a new situation with the same four decisions (area, rooms, rent, when the lease starts), and each person's
// private limit is the same kind every round (money, sleep, timing, commute, something they checked), worded for that
// round. The areas stay the same, so the map and the sample listings work in every round.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const L = (kind, id, text, words, violates, aiPrefs, say) => ({ kind, id, text, re: new RegExp(words.map(esc).join('|'), 'i'), violates, aiPrefs, say });
const housing = SCENARIOS.housing;
const field = (id) => housing.fields.find((f) => f.id === id);
const rename = (id, names) => ({ ...field(id), options: field(id).options.map((o) => ({ ...o, name: names[o.id] || o.name })) });
const KIND = { rent_cap: 'money', light_sleeper: 'sleep', summer_home: 'timing', no_car: 'commute', utc_prices: 'checked' };

export const ROUNDS = [
  { variant: 'next_year', title: 'Sign a lease for next year', short: 'Next year\'s lease',
    prompt: 'You and your friends will live together next year. The best places go fast: you have to agree on one and sign a 12-month lease together this week. Each person pays a $500 deposit, and nobody can back out once you sign.',
    fields: [field('area'), field('rooms'), field('rent'), rename('lease', { june: 'June 1', sept: 'September 1' })],
    limits: housing.limits.map((l) => ({ ...l, kind: KIND[l.id] })), info: housing.info },
  { variant: 'landlord_selling', title: 'Find a new place in 30 days', short: 'New place in 30 days',
    prompt: 'Your landlord is selling the house you all rent, and you have 30 days to move out. Agree on one new place and sign a 12-month lease together. Each person pays a $600 deposit, and nobody can back out once you sign.',
    fields: [field('area'), field('rooms'), field('rent'), rename('lease', { june: 'June 1', sept: 'September 1' })],
    limits: [
      L('money', 'rent_cap', 'You can pay at most $950 a month, including utilities.', ['$950', '950', 'rent', 'afford', 'budget', 'money', 'utilities'], (p) => p.rent !== 'r900', { rent: 'r900' }, 'I can only do about 950 a month, with utilities.'),
      L('sleep', 'light_sleeper', 'You work early shifts at the hospital and sleep by 9 pm, so you need your own room.', ['early shift', 'sleep', 'own room', 'single', '9 pm', 'hospital'], (p) => p.rooms === 'shared', { rooms: 'singles' }, 'I work early shifts and sleep by 9, so I really need my own room.'),
      L('timing', 'june_out', 'Your current lease ends on June 1, and you have nowhere to stay over the summer.', ['june', 'summer', 'nowhere', 'lease ends'], (p) => p.lease === 'sept', { lease: 'june' }, 'My lease ends June 1, so a September start leaves me with nowhere to live all summer.'),
      L('commute', 'no_car', 'You do not have a car, and you have a 7 am lab every day. The bus from Pacific Beach takes 45 minutes.', ['no car', 'bus', 'commute', '7 am', 'lab'], (p) => p.area === 'pb', { area: 'clairemont' }, 'I do not have a car and I have a 7 am lab, so Pacific Beach is too far for me.'),
      L('checked', 'utc_prices', 'You checked: singles in UTC start at $1,200 a person.', ['utc', 'expensive', '$1,200', '1200'], (p) => p.area === 'utc' && p.rooms === 'singles' && p.rent === 'r900', { area: 'clairemont' }, 'Singles in UTC start at 1,200 a person.')],
    info: housing.info },
  { variant: 'grad_year', title: 'Sign a lease for your last year', short: 'Last-year lease',
    prompt: 'It is your last year before graduating, and your group wants a place that makes it count. Agree on one apartment and sign a 12-month lease together. Each person pays a $500 deposit, and nobody can back out once you sign.',
    fields: [field('area'), field('rooms'), field('rent'), rename('lease', { june: 'June 1', sept: 'September 1' })],
    limits: [
      L('money', 'rent_cap', 'Your parents cover rent only up to $1,250 a month.', ['$1,250', '1250', 'parents', 'rent', 'afford', 'budget', 'money'], (p) => p.rent === 'r1600', { rent: 'r1300' }, 'My parents only cover up to 1,250 a month.'),
      L('sleep', 'light_sleeper', 'You are studying for the MCAT and need a quiet room of your own.', ['mcat', 'quiet', 'own room', 'single', 'study'], (p) => p.rooms === 'shared', { rooms: 'singles' }, 'I am studying for the MCAT, so I need a quiet room of my own.'),
      L('timing', 'summer_home', 'You are away on a co-op until the end of August and cannot pay summer rent.', ['co-op', 'coop', 'away', 'summer', 'august', 'june'], (p) => p.lease === 'june', { lease: 'sept' }, 'I am away on a co-op until the end of August, so I cannot pay rent over the summer.'),
      L('commute', 'no_car', 'You do not have a car this year, and the bus from Pacific Beach needs two transfers.', ['no car', 'bus', 'commute', 'transfer'], (p) => p.area === 'pb', { area: 'utc' }, 'I do not have a car this year, and Pacific Beach is two transfers from campus.'),
      L('checked', 'clairemont_gone', 'You checked: every single room under $900 in Clairemont is already taken.', ['clairemont', 'taken', 'gone', 'checked'], (p) => p.area === 'clairemont' && p.rooms === 'singles' && p.rent === 'r900', { area: 'utc' }, 'I checked, and the cheap singles in Clairemont are all taken.')],
    info: housing.info }
];
// The scenario for a round (1, 2 or 3). It keeps the id "housing", so the map, the sample listings and the monthly cost
// work in every round; variant says which round's situation it is.
export function studyTask(round) {
  const r = ROUNDS[(Math.max(1, round) - 1) % ROUNDS.length];
  return { ...housing, id: 'housing', variant: r.variant, title: r.title, short: r.short, prompt: r.prompt, fields: r.fields, limits: r.limits, info: r.info };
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
  ['clear', 'Which was easier to understand?'],
  ['fast', 'Which got your group to a plan faster?'],
  ['control', 'In which did you feel more in control of the screen?'],
  ['others', 'In which was it easier to see what the others wanted?']
];
export function checkRoundSurvey(body) {
  const out = {};
  for (const [k] of ROUND_ITEMS) { const n = Number(body?.[k]); if (!(n >= 1 && n <= 7)) return null; out[k] = Math.round(n); }
  out.change = String(body?.change || '').slice(0, 1000);
  return out;
}
export function checkFinalSurvey(body) {
  const ids = PAIR, out = {};
  for (const [k] of FINAL_ITEMS) { if (!ids.includes(body?.[k])) return null; out[k] = body[k]; }
  out.why = String(body?.why || '').slice(0, 1500);
  return out;
}
