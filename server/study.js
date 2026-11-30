// The three-round study session. Each person gets one persona (name, home, the facts about them) and plays three
// rounds with the same group. Every round is a new plan with a new private limit, and in each round the AI works in a
// different way (an interaction structure). The order of the structures rotates across tables (a Latin square), so
// each structure comes first, second and third equally often. After each round: a short survey about that round.
// After the third: one survey comparing all three.
//
// The three structures differ on three things at once: when the AI acts, who it talks to, and what it knows.
//   On call      reactive, public, knows only what people say. It answers when someone writes @AI and otherwise
//                stays out of the chat. Taps on the plan board still count. The baseline.
//   Facilitator  proactive, public, knows only what people say. It reads the chat, keeps the board, asks the group
//                quick questions, runs polls when people disagree, brings in maps, ride and table cards and ideas,
//                and nudges quiet people privately.
//   Go-between   front-loaded, private, knows everyone's limit. Before the chat, each person tells it privately what
//                they want and the AI sees their limit. It opens the chat with up to three complete plans that fit
//                every limit, without saying whose limit rules what out, and warns the group anonymously when the
//                talk heads somewhere that does not work for someone. Otherwise it stays quiet in the group.
// Questions this answers: does proactive help speed the group up or crowd it out (On call vs Facilitator)? Does an AI
// that holds limits privately protect people better than one that waits for them to speak up, and at what cost to
// trust and ownership (Go-between vs the others)? Which do people prefer, and why?

export const STRUCTURES = {
  oncall: { id: 'oncall', name: 'On-call AI', mode: 'ask', style: null,
    blurb: 'This round the AI stays out of the chat. It answers only when someone writes @AI. Tap the plan board to pick, or just talk it out.' },
  facilitator: { id: 'facilitator', name: 'Facilitator AI', mode: 'listen', style: 'active',
    blurb: 'This round the AI follows the chat. It keeps the plan board up to date, asks quick questions, runs polls when you disagree, brings up maps and other cards, and checks in with people who are quiet.' },
  broker: { id: 'broker', name: 'Go-between AI', mode: 'listen', style: 'quiet', broker: true,
    blurb: 'This round you first tell the AI privately what you want. It also sees your private limit. It opens the chat with plans that fit everyone, never says whose limit rules what out, and warns the group without names if the plan heads somewhere that does not work for someone.' }
};
export const ORDERS = [['oncall', 'facilitator', 'broker'], ['facilitator', 'broker', 'oncall'], ['broker', 'oncall', 'facilitator']];
// A new plan each round. The default is three scenarios of similar size, all with places, times, costs and cards.
export const STUDY_TASKS = ['dinner', 'movie', 'potluck'];
export const ROUND_MINUTES = Number(process.env.STUDY_ROUND_MINUTES || 10);
export const BRIEF_SECONDS = { first: 180, later: 90, intake: 45 };

// Complete plans that keep every limit (shared or not), ranked by what people told the AI privately. Parts each person
// decides for themselves (how they get there) are left to them. At most three, each with a different main choice.
export function fittingPlans(task, players, limitOf, intake, max = 3) {
  const fields = task.fields.filter((f) => f.id !== 'travel' && !f.personal);
  const combos = [];
  const walk = (i, plan) => {
    if (combos.length > 4000) return;
    if (i === fields.length) { combos.push(plan); return; }
    for (const o of fields[i].options) walk(i + 1, { ...plan, [fields[i].id]: o.id });
  };
  walk(0, {});
  // a plan "fits" a limit when some way of getting there keeps it too (each person picks their own way)
  const travel = task.fields.find((f) => f.id === 'travel');
  const fits = (p, plan) => { const lim = limitOf(p); if (!lim) return true; return travel ? travel.options.some((o) => !lim.violates({ ...plan, travel: o.id })) : !lim.violates(plan); };
  const ok = combos.filter((plan) => players.every((p) => fits(p, plan)));
  const score = (plan) => Object.values(intake || {}).reduce((s, want) => s + Object.entries(want || {}).filter(([f, o]) => plan[f] === o).length, 0);
  const ranked = ok.map((plan) => ({ plan, score: score(plan) })).sort((a, b) => b.score - a.score || Math.random() - 0.5);
  const main = fields[0]?.id, out = [], used = new Set();
  for (const r of ranked) { if (out.length >= max) break; if (used.has(r.plan[main]) && ranked.length > max) continue; used.add(r.plan[main]); out.push(r); }
  for (const r of ranked) { if (out.length >= max) break; if (!out.includes(r)) out.push(r); }
  return { plans: out.map((r) => r.plan), total: ok.length, of: combos.length };
}

// The surveys. Seven-point agreement items after each round (the same items every round, so rounds compare), one open
// question, and a final comparison.
export const ROUND_ITEMS = [
  ['voice', 'I could say what I wanted.'],
  ['planOk', 'The plan we ended up with works for me.'],
  ['limitSafe', 'I was comfortable with how my private limit was handled.'],
  ['aiHelp', 'The AI helped our group decide.'],
  ['aiIntrude', 'The AI got in the way.'],
  ['fair', 'The way we decided was fair to everyone.'],
  ['ownership', 'Our group, not the AI, made the plan.']
];
export const FINAL_ITEMS = [
  ['friends', 'Which AI would you want in a real group chat with your friends?'],
  ['fair', 'Which made the fairest plan for everyone?'],
  ['fast', 'Which got to a plan the fastest?'],
  ['private', 'Which handled your private limit best?'],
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
