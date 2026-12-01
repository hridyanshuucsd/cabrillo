// Tools made on the spot (server/genui.js): the instant reader, answers, edits, and the flow at a table, including a
// stand-in model that improves the tool a moment later. Run: node tests/genui.mjs
import { startLocalDb } from '../scripts/localdb.js';

const { pg, url } = await startLocalDb({ dir: '.genuidb', port: 5447, fresh: true });
process.env.DATABASE_URL = url;
process.env.TIME_SCALE = '0.02';
process.env.AI_SUMMARY = 'off'; process.env.ROUTING = 'off';
process.env.ANTHROPIC_API_KEY = ''; process.env.OPENAI_API_KEY = ''; process.env.AI_MODEL = '';
const { migrate } = await import('../server/db.js');
const { Table } = await import('../server/game.js');
const G = await import('../server/genui.js');
const { taskById } = await import('../server/tasks.js');
await migrate();

const results = [];
const check = (name, ok, extra = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await sleep(25); } return !!f(); };
const io = { to: () => ({ emit: () => {} }), sockets: { adapter: { rooms: { get: () => ({ size: 1 }) } } } };
const dinner = taskById('dinner');

// ---------- the instant reader ----------
const cases = [
  ['@AI make a poll: pizza, tacos or sushi', 'choice', ['Pizza', 'Tacos', 'Sushi']],
  ['@AI make a ranking of catan, codenames, mafia and uno', 'rank', ['Catan', 'Codenames', 'Mafia', 'Uno']],
  ['@AI who brings what: chips, drinks, plates', 'claim', ['Chips', 'Drinks', 'Plates']],
  ['@AI how much can everyone spend?', 'scale', []],
  ['@AI when works for everyone', 'slots', ['Friday at 6 pm', 'Friday at 8 pm', 'Saturday at 7 pm']],
  ['@AI make a list of ideas for after dinner', 'text', []],
  ['@AI split the $120 cabin', 'split', []],
  ['@AI make a snack order: popcorn, nachos, soda', 'tally', ['Popcorn', 'Nachos', 'Soda']],
  ['can we vote on where to eat', 'choice', dinner.fields.find((f) => f.id === 'where').options.map((o) => o.name)]
];
let slowest = 0;
for (const [q, type, labels] of cases) {
  const t0 = performance.now(); const s = G.quickSpec(q, dinner); slowest = Math.max(slowest, performance.now() - t0);
  check(`"${q}" becomes a ${type}`, s?.blocks[0].type === type && JSON.stringify((s.blocks[0].options || []).map((o) => o.label)) === JSON.stringify(labels), JSON.stringify(s));
}
check('the instant reader takes under 10 ms', slowest < 10, `${slowest.toFixed(1)} ms`);
check('a split knows the total', G.quickSpec('@AI split the $120 cabin', dinner).blocks[0].total === 120);
check('a money slider is in dollars', G.quickSpec('@AI how much can everyone spend?', dinner).blocks[0].prefix === '$');
check('a model spec with an unknown block is cut down to what the app can draw', JSON.stringify(G.checkSpec({ title: 'x', blocks: [{ type: 'iframe', src: 'http://x' }, { type: 'choice', label: 'Q', options: ['A', 'B'] }] }).blocks.map((b) => b.type)) === '["choice"]');
check('a spec with nothing usable is refused', G.checkSpec({ blocks: [{ type: 'script' }] }) === null);
check('at most ten options', G.checkSpec({ blocks: [{ type: 'choice', options: Array.from({ length: 30 }, (_, i) => `o${i}`) }] }).blocks[0].options.length === 10);

// ---------- answers and edits ----------
{
  const tool = { id: 1, spec: G.quickSpec('@AI make a poll: pizza, tacos or sushi', dinner), answers: [], by: 'P01' };
  G.answer(tool, 'P01', 0, ['pizza']); G.answer(tool, 'P02', 0, ['pizza']); G.answer(tool, 'P03', 0, ['sushi', 'tacos']);
  const v = G.viewTool(tool, 'P01', (c) => c);
  check('a poll takes every option that works for each person', tool.spec.blocks[0].multi && v.blocks[0].options.find((o) => o.id === 'pizza').count === 2 && v.blocks[0].options.find((o) => o.id === 'sushi').count === 1 && v.blocks[0].options.find((o) => o.id === 'tacos').count === 1);
  check('"pick one" makes a single-choice poll', G.quickSpec('@AI make a poll, pick one: pizza or tacos', dinner).blocks[0].multi === false);
  check('an option that is not in the poll is ignored', (G.answer(tool, 'P04', 0, ['caviar']), !tool.answers[0].P04));
  G.editTool(tool, 'add', { block: 0, label: 'Ramen' });
  check('anyone can add an option', tool.spec.blocks[0].options.some((o) => o.label === 'Ramen'));
  check('the same option twice is refused', !G.editTool(tool, 'add', { block: 0, label: 'ramen' }));
  G.editTool(tool, 'retype', { block: 0, to: 'slots' });
  check('a poll becomes a time grid, and picks carry over as yes', tool.spec.blocks[0].type === 'slots' && tool.answers[0].P01.pizza === 'yes');
  G.editTool(tool, 'retype', { block: 0, to: 'rank' });
  check('and a ranking', tool.spec.blocks[0].type === 'rank' && tool.answers[0].P01[0] === 'pizza');
  G.answer(tool, 'P01', 0, ['sushi', 'pizza', 'tacos']); G.answer(tool, 'P02', 0, ['pizza', 'sushi']);
  const r = G.viewTool(tool, 'P01', (c) => c).blocks[0].options;
  // P03's picks carried over as sushi, tacos: sushi 4+3+4, pizza 3+4, tacos 2+3
  check('a ranking adds up points, first place worth the most', r[0].id === 'sushi' && r[0].score === 11 && r[1].id === 'pizza' && r[1].score === 7, JSON.stringify(r));
}
{
  const tool = { id: 2, spec: G.quickSpec('@AI who brings what: chips, drinks, plates', dinner), answers: [] };
  G.answer(tool, 'P01', 0, ['chips']); G.answer(tool, 'P02', 0, ['chips', 'drinks']);
  check('a sign-up item takes one person', tool.answers[0].P02.join() === 'drinks');
  const s = { id: 3, spec: G.quickSpec('@AI split the $120 cabin', dinner), answers: [] };
  G.answer(s, 'P01', 0, true); G.answer(s, 'P02', 0, true); G.answer(s, 'P03', 0, true);
  check('a split shares the cost among the people who are in', G.viewTool(s, 'P01', (c) => c).blocks[0].share === 40);
  const sc = { id: 4, spec: G.quickSpec('@AI how much can everyone spend?', dinner), answers: [] };
  G.answer(sc, 'P01', 0, 23); G.answer(sc, 'P02', 0, 500); G.answer(sc, 'P03', 0, 10);
  const vs = G.viewTool(sc, 'P01', (c) => c).blocks[0];
  check('a slider snaps to its steps and stays in range, and shows the middle answer', sc.answers[0].P01 === 25 && sc.answers[0].P02 === 60 && vs.median === 25 && vs.low === 10, JSON.stringify(sc.answers[0]));
}

// ---------- at a table ----------
async function table(n = 3) {
  const room = { code: `G${Math.floor(Math.random() * 1e6)}`, kind: 'quick', task: 'dinner', autoStart: true };
  const humans = [{ key: 'u1', name: 'Maya' }, { key: 'u2', name: 'Dev' }, { key: 'u3', name: 'Jo' }].slice(0, n).map((h) => ({ ...h, userId: null, isGuest: true }));
  const t = new Table({ io, room, humans, mode: 'listen', taskId: 'dinner', number: 1 });
  t.connected = () => true;
  await t.start();
  for (const h of humans) t.ready(h.key);
  await until(() => t.stage === 'chat');
  return t;
}
{
  const t = await table();
  const t0 = performance.now();
  await t.ask('u1', '@AI make a poll: pizza, tacos or sushi');
  const ms = performance.now() - t0;
  const msg = t.chat.find((m) => m.kind === 'gen');
  check('"@AI make a poll" posts a tool in the chat right away', !!msg && t.tools.length === 1 && ms < 50, `${ms.toFixed(1)} ms`);
  check('every person sees it with the counts', t.viewFor('u2').tools[0].blocks[0].options.length === 3);
  t.toolAnswer('u2', 1, 0, ['tacos']);
  check('an answer shows for everyone', t.viewFor('u3').tools[0].blocks[0].options.find((o) => o.id === 'tacos').who.join() === 'Dev');
  await t.ask('u3', '@AI add ramen and pho');
  check('"@AI add ramen and pho" adds both to the newest tool', t.tools[0].spec.blocks[0].options.map((o) => o.label).join() === 'Pizza,Tacos,Sushi,Ramen,Pho', JSON.stringify(t.tools[0].spec.blocks[0].options));
  await t.ask('u1', '@AI make it a ranking');
  check('"@AI make it a ranking" switches it', t.tools[0].spec.blocks[0].type === 'rank');
  t.say('u2', 'can we vote on the budget');
  check('"can we vote on ..." in the chat makes a tool while the AI listens', t.tools.length === 2 && t.tools[1].spec.blocks[0].options.length === 3, JSON.stringify(t.tools[1]?.spec));
  await t.ask('u3', '@AI who brings what for the after party: speaker, snacks, cards');
  check('"@AI who brings what: ..." makes a sign-up, not an answer', t.tools.length === 3 && t.tools[2].spec.blocks[0].type === 'claim' && t.tools[2].spec.blocks[0].options.length === 3, JSON.stringify(t.tools[2]?.spec));
  t.toolEdit('u2', 1, 'close');
  check('only the person who made a tool can close it', !t.tools[0].closed);
  t.toolEdit('u1', 1, 'close');
  check('they can', t.tools[0].closed);
  t.toolAnswer('u3', 1, 0, ['pizza']);
  check('a closed tool takes no answers', !t.tools[0].answers[0]?.P03 && !Object.values(t.tools[0].answers[0] || {}).some((v) => v.includes?.('pizza') && false));
  t.endReason = 'host'; t.enter('done');
}
{
  // A stand-in model: the rule-based tool shows first; the model's version replaces it a moment later.
  const realFetch = globalThis.fetch;
  process.env.ANTHROPIC_API_KEY = 'test';
  globalThis.fetch = async (u, o) => {
    if (!String(u).includes('anthropic')) return realFetch(u, o);
    await sleep(120);
    return new Response(JSON.stringify({ content: [{ text: JSON.stringify({ title: 'Which game first?', blocks: [{ type: 'rank', label: 'Which game first?', options: ['Catan', 'Codenames', 'Mafia'] }, { type: 'scale', label: 'How late can you stay?', min: 9, max: 13, step: 1, unit: 'pm' }] }) }] }), { status: 200 });
  };
  const t = await table();
  await t.ask('u1', '@AI help us pick a game for after dinner, and how late everyone can stay');
  const first = t.tools[0];
  check('with a model, the quick version shows first and says it is being improved', !!first && first.refining && first.version === 1);
  await until(() => !first.refining, 3000);
  check('the model version replaces it in place a moment later', first.version === 2 && first.spec.title === 'Which game first?' && first.spec.blocks.length === 2, JSON.stringify(first.spec));
  check('the chat line shows the new title', t.chat.find((m) => m.kind === 'gen').text === 'Which game first?');
  t.toolAnswer('u2', 1, 0, ['codenames', 'catan']);
  await t.ask('u1', '@AI make it shorter, just catan or codenames');
  await until(() => !first.refining, 3000);
  check('a change asked in words keeps the answers to options that are still there', JSON.stringify(first.answers[0]?.P02) === '["codenames","catan"]', JSON.stringify(first.answers));
  globalThis.fetch = realFetch; process.env.ANTHROPIC_API_KEY = '';
  t.endReason = 'host'; t.enter('done');
}

// "make me a list of 10 ideas ... and give me a list on the right side that i can use to rank them" (Dec 1)
{
  const ask = '@AI make me a list of 10 winning ideas for the hackathon and give me a list on the right side that i can use to rank them';
  const q0 = G.quickSpec(ask, dinner);
  check('the title is what to make, not how to ask for it', q0.title === '10 winning ideas for the hackathon', q0.title);
  const realFetch = globalThis.fetch; let calls = 0;
  process.env.OPENAI_API_KEY = 'test';
  const ideas = ['Campus food surplus finder', 'Study group matcher', 'Accessible route planner', 'Lost and found photo matcher', 'Lecture notes to quiz', 'Chore tracker', 'Carpool board', 'Food pantry alerts', 'Medication reminder', 'Focus desk light'];
  globalThis.fetch = async (u, o) => {
    if (!String(u).includes('openai')) return realFetch(u, o);
    const sys = JSON.parse(o.body).messages[0].content;
    const out = /tiny interactive tool/.test(sys) ? (++calls === 1 ? { title: 'Rank the ideas', blocks: [{ type: 'rank', label: 'Rank the ideas', options: [] }] } : { title: 'Rank the ideas', blocks: [{ type: 'rank', label: 'Rank the ideas', options: ideas }] }) : { text: 'ok' };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }), { status: 200 });
  };
  const t = await table();
  await t.ask('u1', ask);
  const tool = t.tools[0];
  check('while the model writes, the tool says so instead of asking people to add options', tool.refining === true);
  await until(() => !tool.refining, 5000);
  check('the model fills in all ten ideas as a ranking, trying again when its first answer is empty', tool.spec.blocks[0].type === 'rank' && tool.spec.blocks[0].options.length === 10 && calls === 2, JSON.stringify(tool.spec));
  // an empty tool, then an answer with a list: the list goes into the tool
  const t2 = await table();
  t2.makeTool(t2.player('u1'), 'make a ranking of ideas', 'ask'); t2.tools[0].refining = false; t2.tools[0].spec.blocks[0].options = [];
  const filled = t2.fillEmptyTool([{ type: 'table', title: 'Ideas', columns: ['Idea', 'Your rank'], rows: ideas.slice(0, 5).map((x) => [x, '']) }, { type: 'list', items: ideas.slice(5) }], t2.player('u1'));
  check('an answer with a list fills an empty tool made just before', filled && t2.tools[0].spec.blocks[0].options.length === 10, JSON.stringify(t2.tools[0].spec));
  // the model's answer streams: the card fills in option by option while it is still being written
  const { partialJson } = await import('../server/ai.js');
  const whole = JSON.stringify({ title: 'Hackathon ideas', blocks: [{ type: 'choice', label: 'Which ones should we build?', multi: true, options: ideas.slice(0, 6) }] });
  check('half-written JSON reads as far as it goes, without a half-written option', JSON.stringify(partialJson(whole.slice(0, whole.indexOf('Accessible') + 4))?.blocks?.[0]?.options) === JSON.stringify(ideas.slice(0, 2)));
  check('a title still being written shows as far as it goes', partialJson('{"title": "Hacka')?.title === 'Hacka');
  check('nothing to read yet gives null', partialJson('Sure! ') === null);
  const seen = [];
  globalThis.fetch = async (u, o) => {
    if (!String(u).includes('openai')) return realFetch(u, o);
    const body = JSON.parse(o.body);
    if (!/tiny interactive tool/.test(body.messages[0].content)) return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"ok"}' } }] }), { status: 200 });
    check('a tool asks the model for a streamed answer with no hidden reasoning', body.stream === true && body.reasoning_effort === 'none', JSON.stringify({ stream: body.stream, effort: body.reasoning_effort }));
    const pieces = whole.match(/.{1,12}/gs);
    const enc = new TextEncoder();
    const stream = new ReadableStream({ async start(c) {
      for (const p of pieces) { c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`)); await sleep(40); }
      c.enqueue(enc.encode('data: [DONE]\n\n')); c.close();
    } });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const t3 = await table();
  await t3.ask('u1', '@AI make a poll of hackathon ideas we could build');
  const tool3 = t3.tools[0];
  const watch = setInterval(() => seen.push(tool3.spec.blocks[0].options?.length || 0), 30);
  await until(() => !tool3.refining, 8000); clearInterval(watch);
  const steps = [...new Set(seen)].filter((n) => n > 0);
  check('options appear one by one while the model writes', steps.length >= 3 && steps.at(-1) === 6, JSON.stringify(steps));
  check('the finished tool is the whole poll, and people can pick several', tool3.spec.title === 'Hackathon ideas' && tool3.spec.blocks[0].options.length === 6 && tool3.spec.blocks[0].multi === true && !tool3.streaming, JSON.stringify(tool3.spec));
  globalThis.fetch = realFetch; process.env.OPENAI_API_KEY = '';
  for (const x of [t, t2, t3]) { x.endReason = 'host'; x.enter('done'); }
}

await sleep(200);
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `All ${results.length} checks passed.`);
await pg.stop();
process.exit(failed ? 1 : 0);
