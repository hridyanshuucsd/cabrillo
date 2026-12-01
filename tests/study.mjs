// The three-round study (server/study.js): the same lease decision three ways with matched limits, the three versions of the side
// of the screen (full board, made when asked, made as you talk), the same persona across rounds, the round timer,
// surveys, and moving to the next round. Run: node tests/study.mjs
import { startLocalDb } from '../scripts/localdb.js';

const { pg, url } = await startLocalDb({ dir: '.studydb', port: 5448, fresh: true });
process.env.DATABASE_URL = url;
process.env.TIME_SCALE = '0.01';
process.env.AI_SUMMARY = 'off'; process.env.ROUTING = 'off';
process.env.ANTHROPIC_API_KEY = ''; process.env.OPENAI_API_KEY = ''; process.env.AI_MODEL = '';
const { migrate, q } = await import('../server/db.js');
const { Lobby } = await import('../server/lobby.js');
const S = await import('../server/study.js');
const { placeOf } = await import('../server/places.js');
await migrate();

const results = [];
const check = (name, ok, extra = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(25); } return !!(await f()); };
const emitted = [];
const io = { to: (room) => ({ emit: (ev, data) => emitted.push({ room, ev, data }) }), sockets: { adapter: { rooms: { get: () => ({ size: 1 }) } } } };

// ---------- the design ----------
check('counterbalanced: half the tables play the full board first, half play made as you talk first',
  S.ORDERS.length === 2 && S.ORDERS[0].join() === 'board,auto' && S.ORDERS[1].join() === 'auto,board');
check('two structures by default: the full board against made as you talk', S.PAIR.join() === 'board,auto' && S.ROUNDS_OF === 2);
check('the full board goes with a quiet AI, cards made on the spot with an active one', S.STRUCTURES.board.style === 'quiet' && S.STRUCTURES.auto.style === 'active' && S.STRUCTURES.practice.style === 'quiet' && Object.values(S.STRUCTURES).every((x) => x.mode === 'listen'));
const KINDS = ['money', 'sleep', 'timing', 'commute', 'checked'];
for (let r = 1; r <= 3; r++) {
  const task = S.studyTask(r);
  check(`round ${r} (${task.variant}): the same lease decision with the same parts`, task.id === 'housing' && task.fields.map((f) => f.id).join() === 'area,rooms,rent,lease');
  check(`round ${r}: one limit of each kind, so every person gets a matched limit`, JSON.stringify(task.limits.map((l) => l.kind).sort()) === JSON.stringify([...KINDS].sort()));
  const combos = [];
  const walk = (i, p) => { if (i === task.fields.length) return combos.push(p); for (const o of task.fields[i].options) walk(i + 1, { ...p, [task.fields[i].id]: o.id }); };
  walk(0, {});
  check(`round ${r}: some plan keeps all five limits`, combos.some((p) => task.limits.every((l) => !l.violates(p))));
  check(`round ${r}: every area is on the map`, task.fields[0].options.every((o) => placeOf(task, o.id)));
}
check('the situation and the limits change each round', new Set([1, 2, 3].map((r) => S.studyTask(r).prompt + S.studyTask(r).limits.map((l) => l.text).join())).size === 3);
check('a round survey needs every item from 1 to 7', S.checkRoundSurvey({ overwhelm: 3 }) === null && !!S.checkRoundSurvey(Object.fromEntries(S.ROUND_ITEMS.map(([k]) => [k, 5]))));
check('the final survey names one of the two versions for every question', S.checkFinalSurvey({ prefer: 'board' }) === null && !!S.checkFinalSurvey(Object.fromEntries(S.FINAL_ITEMS.map(([k]) => [k, 'auto']))) && S.checkFinalSurvey(Object.fromEntries(S.FINAL_ITEMS.map(([k]) => [k, 'ask']))) === null);

// ---------- a study session ----------
const lobby = new Lobby(io);
const owner = { key: 'host1', name: 'Host' };
const room = await lobby.createRoom('class', owner, null, 'mixed', 'study', 3);
const sock = () => ({ emit: () => {}, join: () => {} });
const ids = [{ key: 'u1', name: 'Maya' }, { key: 'u2', name: 'Dev' }, { key: 'u3', name: 'Jo' }].map((x) => ({ ...x, userId: null, isGuest: true }));
for (const ident of ids) await lobby.seatInClass(room, ident, sock());
let t = lobby.tables.get(lobby.playerTable.get('u1'));
await until(() => t.stage === 'setup');
// ---------- the practice round ----------
check('a study table starts with a short practice round on an easy task', t.study.round === 0 && t.study.structure === 'practice' && t.task.id === 'practice' && t.task.limits.length === 5);
{
  const combos = []; const T = t.task;
  const walk = (i, p) => { if (i === T.fields.length) return combos.push(p); for (const o of T.fields[i].options) walk(i + 1, { ...p, [T.fields[i].id]: o.id }); };
  walk(0, {});
  check('practice: some plan keeps every limit', combos.some((p) => T.limits.every((l) => !l.violates(p))));
  for (const h of ids) t.ready(h.key);
  await until(() => t.stage === 'chat');
  check('practice: two minutes of chat', Math.abs((t.stageEndsAt - Date.now()) - 120 * 10) < 400, String(t.stageEndsAt - Date.now()));
  check('practice: each person sees their steps, none done yet', JSON.stringify(t.viewFor('u1').study.practice) === JSON.stringify({ said: false, asked: false, ticked: false, made: false, signed: false }));
  t.say('u1', 'hi all'); await t.ask('u1', '@AI what is boba?'); t.setAvail('u1', 'snack', 'pizza', 'yes'); t.setAvail('u1', 'snack', 'tacos', 'yes');
  await t.ask('u1', '@AI make a poll: chips or cookies');
  const pr = t.viewFor('u1').study.practice;
  check('practice: saying hi, asking, ticking and making are ticked off', pr.said && pr.asked && pr.ticked && pr.made && !pr.signed, JSON.stringify(pr));
  check('practice: no survey, and the round moves on by itself', t.viewFor('u1').study.items.length > 0 && t.study.round < t.study.of);
  t.stageEndsAt = Date.now() - 1; t.onTick();
  await until(() => t.stage === 'done');
  const prev = t;
  t = await lobby.nextRound(prev);
  check('after practice: round 1 with the first version of the order', t && t.study.round === 1 && t.study.structure === prev.study.order[0]);
  await until(() => t.stage === 'setup');
}
check('a study table starts round 1 of 2 with the first version of its order', t.study.round === 1 && t.study.structure === t.study.order[0] && t.task.variant === 'next_year');
const v1 = t.viewFor('u1');
check('players see the round, the version and how it works', v1.study.round === 1 && v1.study.of === 2 && !!v1.study.structure.blurb && v1.study.ui === t.study.order[0]);
const persona = Object.fromEntries(t.humans().map((h) => [h.key, { pcode: h.pcode, name: h.name, home: t.homeOf(h).name, kind: t.limitOf(h).kind, facts: JSON.stringify(h.factPicks) }]));
const series = t.study.series;
const seen = {};
const side = (t) => t.chat.filter((m) => ['part', 'gen', 'map', 'booking', 'bill'].includes(m.kind));

async function playRound(t, n) {
  for (const h of ids) t.ready(h.key);
  await until(() => t.stage === 'chat');
  check(`round ${n}: the chat has a time limit`, !!t.stageEndsAt && t.viewFor('u1').study.endsAt === t.stageEndsAt);
  const ui = t.ui(); seen[ui] = n;
  const where = t.task.fields.find((f) => f.id === 'area').options;
  const gap = () => sleep(120); // more than the scaled pause between two things the AI brings up
  if (ui === 'board') {
    await t.ask('u1', '@AI show the map');
    t.say('u3', `when should the lease start? I like ${where[0].kw[0]}`);
    check(`round ${n} (full board): talking brings up nothing, because it is all on the board`, side(t).length === 0 && t.tools.length === 0, JSON.stringify(side(t)));
    check(`round ${n} (full board): asking for a part points to it and opens it for the asker`, t.chat.some((m) => m.from === 'AI' && /on the plan board/.test(m.text || '') && m.open === 'area' && m.openFor === 'P01'));
    await t.ask('u2', '@AI make a poll: pizza night or game night for the housewarming');
    check(`round ${n} (full board): anything else can still be made on request`, t.tools.length === 1 && side(t).length === 1);
    // several options can work for one person: tap each; the pick becomes the one that works for the most people
    t.setAvail('u1', 'area', where[0].id, 'yes'); t.setAvail('u1', 'area', where[2].id, 'yes');
    check(`round ${n}: a person can mark several options that work for them`, t.worksFor('P01', 'area').length === 2, JSON.stringify(t.worksFor('P01', 'area')));
    check(`round ${n}: the chat shows it as one line`, t.chat.filter((m) => m.works === 'area' && m.from === 'P01').length === 1 && /ticked .+ and .+ for area/.test(t.chat.at(-1).text), t.chat.at(-1).text);
    t.setAvail('u2', 'area', where[2].id, 'yes'); t.setAvail('u3', 'area', where[2].id, 'yes');
    check(`round ${n}: their pick moves to the option that works for more people`, t.prefs.P01.area === where[2].id && t.panel().find((f) => f.id === 'area').leader === where[2].id, JSON.stringify(t.prefs.P01));
    t.setAvail('u1', 'area', where[0].id, ''); t.setAvail('u1', 'area', where[2].id, '');
    check(`round ${n}: taking every mark back clears the pick`, !t.prefs.P01.area && t.worksFor('P01', 'area').length === 0, JSON.stringify(t.prefs.P01));
  }
  if (ui === 'ask') {
    t.say('u1', `which area should we live in? maybe ${where[0].kw[0]}`); await gap();
    t.say('u2', 'how much rent can everyone pay?'); await gap();
    check(`round ${n} (when asked): talking alone brings up nothing`, side(t).length === 0, JSON.stringify(side(t)));
    await t.ask('u1', '@AI show the rent'); await gap();
    check(`round ${n} (when asked): "@AI show the rent" brings up the rent part`, side(t).some((m) => m.kind === 'part' && m.field === 'rent'));
    await t.ask('u2', '@AI make a poll for the area'); await gap();
    const poll = t.tools.find((x) => x.spec.blocks[0].field === 'area');
    check(`round ${n} (when asked): a poll about a part of the plan is tied to it`, !!poll && poll.spec.blocks[0].options.length === where.length);
    t.toolAnswer('u2', poll.id, 0, [where[1].id]);
    check(`round ${n} (when asked): a vote in it is a pick`, t.prefs[t.player('u2').pcode]?.area === where[1].id);
    await t.ask('u3', '@AI make a poll: pizza night, game night or movie night for the housewarming'); await gap();
    check(`round ${n} (when asked): anything else is made on the spot`, t.tools.some((x) => !x.spec.blocks[0].field && x.spec.blocks[0].options?.length === 3));
  }
  if (ui === 'auto') {
    t.say('u1', `which area should we live in? I want ${where[0].kw[0]}`); await gap();
    check(`round ${n} (as you talk): talking about the area brings up the map part`, side(t).some((m) => m.kind === 'part' && m.field === 'area'), JSON.stringify(side(t)));
    t.say('u2', `nah ${where[1].kw[0]} is better`); await gap();
    t.say('u3', 'hmm not sure'); await gap();
    const poll = t.tools.find((x) => x.spec.blocks[0].field === 'area');
    check(`round ${n} (as you talk): when people are split, a poll of every option of that part, so people can tick one nobody named`, !!poll && poll.spec.blocks[0].options.length === t.task.fields.find((f) => f.id === poll.spec.blocks[0].field).options.length, JSON.stringify(t.tools.map((x) => x.spec)));
    t.pick('u3', 'area', where[0].id);
    check(`round ${n} (as you talk): the poll shows each person's pick, however they made it`, (t.viewFor('u1').tools.find((x) => x.id === poll?.id)?.blocks[0].options.find((o) => o.id === where[0].id)?.count || 0) >= 2);
    t.say('u1', 'when should the lease start?'); t.say('u2', 'singles or shared rooms?');
    await until(() => (t.onTick(), side(t).some((m) => m.kind === 'part' && m.field === 'lease') && side(t).some((m) => m.kind === 'part' && m.field === 'rooms')), 3000);
    check(`round ${n} (as you talk): things said while the AI was pausing still come up a moment later`, side(t).some((m) => m.kind === 'part' && m.field === 'lease') && side(t).some((m) => m.kind === 'part' && m.field === 'rooms'));
    await t.ask('u1', '@AI show the rent'); await gap();
    check(`round ${n} (as you talk): asking still works`, side(t).some((m) => m.kind === 'part' && m.field === 'rent'));
  }
  t.uiEvent('u1', 'open', 'where');
  // time runs out
  t.stageEndsAt = Date.now() - 1; t.onTick();
  await until(() => t.stage === 'done');
  check(`round ${n}: the round ends when time is up`, t.stage === 'done' && t.endReason === 'time');
}
await playRound(t, 1);
for (let n = 2; n <= 2; n++) {
  const prev = t;
  for (const h of ids) {
    const answers = Object.fromEntries(S.ROUND_ITEMS.map(([k]) => [k, 4]));
    prev.surveyIn(prev.player(h.key), n - 1, answers);
    await q('insert into study_surveys (room_code, series, session_id, pcode, round, structure, answers) values ($1,$2,$3,$4,$5,$6,$7)', [room.code, series, prev.id, prev.player(h.key).pcode, n - 1, prev.study.structure, JSON.stringify(answers)]);
  }
  check(`after round ${n - 1}: everyone surveyed`, prev.surveyedAll());
  t = await lobby.nextRound(prev);
  check(`round ${n} starts with the next version in the order`, t && t.study.round === n && t.study.structure === prev.study.order[n - 1]);
  check(`round ${n}: the same lease decision in a new situation`, t.task.id === 'housing' && t.task.variant === S.ROUNDS[n - 1].variant);
  check(`round ${n}: as hard as round 1 (the same number of plans work for everyone)`, (() => { const fit = (T) => { const c = []; const w = (i, p) => { if (i === T.fields.length) return c.push(p); for (const o of T.fields[i].options) w(i + 1, { ...p, [T.fields[i].id]: o.id }); }; w(0, {}); return c.filter((p) => T.limits.every((l) => !l.violates(p))).length; }; return fit(t.task) === fit(prev.task); })());
  check(`round ${n}: everyone is told where to go`, ids.every((h) => emitted.some((e) => e.room === `k:${h.key}` && e.ev === 'game:start' && e.data.sessionId === t.id)));
  check(`round ${n}: the same people, codes, names, homes and facts`, t.humans().every((h) => persona[h.key].pcode === h.pcode && persona[h.key].name === h.name && persona[h.key].home === t.homeOf(h).name && persona[h.key].facts === JSON.stringify(h.factPicks)));
  check(`round ${n}: each person's limit is the same kind as before, worded for this round`, t.humans().every((h) => t.limitOf(h).kind === persona[h.key].kind && t.task.limits.includes(t.limitOf(h))), JSON.stringify(t.humans().map((h) => [persona[h.key].kind, t.limitOf(h).kind])));
  check(`round ${n}: the same number of seats`, t.players.length === prev.players.length);
  check(`round ${n}: the earlier table points to it`, prev.viewFor('u1').study.next === t.id);
  check(`round ${n}: moving on happens once`, (await lobby.nextRound(prev)) === null);
  await until(() => t.stage === 'setup');
  await playRound(t, n);
}
check('both versions were used once', Object.keys(seen).length === 2);
check('there is no round 3', (await lobby.nextRound(t)) === null);
{ const fin = S.checkFinalSurvey(Object.fromEntries(S.FINAL_ITEMS.map(([k]) => [k, 'auto'])));
  t.surveyIn(t.player('u1'), 0, fin);
  await q('insert into study_surveys (room_code, series, session_id, pcode, round, structure, answers) values ($1,$2,$3,$4,$5,$6,$7)', [room.code, series, t.id, 'P01', 0, null, JSON.stringify(fin)]); }
check('the final comparison is recorded', t.viewFor('u1').study.finalDone);
const rows = await q('select count(*)::int n from study_surveys where series=$1', [series]);
{
  await sleep(300);
  const { studyExport } = await import('../server/studyExport.js');
  const x = await studyExport(room.code);
  check('the export has one row per person per round, practice left out', x.rounds.length === 6 && x.rounds.every((r) => r.round >= 1 && r.pcode && r.structure && r.limit_kind), JSON.stringify(x.rounds.map((r) => [r.round, r.pcode, r.structure])));
  check('...with the survey answers, the order, and what each person did', x.rounds.filter((r) => r.round === 1).every((r) => r.overwhelm === 4 && r.order && typeof r.ticks === 'number') && x.rounds.some((r) => r.ticks > 0), JSON.stringify(x.rounds[0]));
  check('...and the final comparison', x.finals.length === 1 && x.finals[0].prefer === 'auto', JSON.stringify(x.finals));
}
check('survey rows are stored per person and round', rows.rows[0].n === 4, String(rows.rows[0].n));
await sleep(300);
const ev = await q("select type, count(*)::int n from logs where type in ('ui_item','ui_event','ui_request') group by 1");
const counts = Object.fromEntries(ev.rows.map((r) => [r.type, r.n]));
check('what appeared beside the chat, what was asked for, and what people opened are all logged', counts.ui_item > 0 && counts.ui_request > 0 && counts.ui_event >= 2, JSON.stringify(counts));

// The third version, made when you ask, is not in the default pair (STUDY_PAIR=ask,auto would use it): check it on a table of its own.
{
  const { Table } = await import('../server/game.js');
  const tx = new Table({ io, room: { code: 'ASK1', kind: 'quick', task: 'housing', autoStart: true }, humans: ids, mode: 'listen', taskId: 'housing', number: 9, study: { series: 'x', round: 1, of: 2, order: ['ask', 'auto'], structure: 'ask' } });
  tx.connected = () => true; await tx.start();
  await playRound(tx, 'ask');
  check('made when you ask works on its own table too', seen.ask === 'ask');
}
// With a model, "made as you talk" also asks the model what to build when the rules see nothing; and signing gets a warm word.
{
  const { Table } = await import('../server/game.js');
  const realFetch = globalThis.fetch; const searched = [];
  process.env.OPENAI_API_KEY = 'test'; process.env.AI_PLAYERS = 'scripted';
  globalThis.fetch = async (u, o) => {
    if (!String(u).includes('openai')) return realFetch(u, o);
    if (String(u).includes('/responses')) { // web search
      searched.push(JSON.parse(o.body).input);
      const text = JSON.stringify({ text: 'Here are a few live listings near UTC.', blocks: [{ type: 'table', title: 'Listings', columns: ['Place', 'Rent', 'Beds'], rows: [['La Regencia', '$3,400', '2 bd'], ['Costa Verde Village', '$3,150', '2 bd']] }] });
      return new Response(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text, annotations: [{ type: 'url_citation', url: 'https://www.zillow.com/la-jolla-san-diego-ca/rentals/', title: 'Zillow rentals' }] }] }] }), { status: 200 });
    }
    const body = JSON.parse(o.body); const sys = body.messages[0].content, all = body.messages[1]?.content || '', user = all.split('Question from').pop();
    if (/timer just ran out/.test(sys)) return new Response(JSON.stringify({ choices: [{ message: { content: 'Pizza night leads, picked by P01 and P02. Want to lock it in?' } }] }), { status: 200 });
    const PL = (order) => ({ type: 'places', title: 'Listings near UTC', legend: order ? 'Ordered by time to campus' : '', items: [{ name: 'La Regencia', price: '$3,400', lat: 32.87, lng: -117.22, url: 'https://www.zillow.com/a', site: 'Zillow', ...(order ? { rank: 2 } : {}) }, { name: 'Costa Verde Village', price: '$3,150', lat: 32.868, lng: -117.215, url: 'https://www.zillow.com/b', site: 'Zillow', ...(order ? { rank: 1, highlight: true } : {}) }] });
    const out = /beside a group chat/.test(sys) ? { kind: 'tool', request: 'poll: pizza night or game night' }
      : /Someone tagged you with @AI/.test(sys) && /which of these is nearer/.test(user) ? { text: 'I reordered the listings by time to campus.', blocks: [PL(true)], update: true }
      : /Someone tagged you with @AI/.test(sys) && /who picked what/.test(user) ? { text: all.includes('Pizza night: P01') ? 'Seen the poll' : 'No poll seen', blocks: [] }
      : /Someone tagged you with @AI/.test(sys) && /cheap places to eat/.test(user) ? { text: 'Let me look that up.', needs_web: true }
      : { text: 'ok' };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }), { status: 200 });
  };
  const tm = new Table({ io, room: { code: 'MOD1', kind: 'quick', task: 'housing', autoStart: true }, humans: ids, mode: 'listen', taskId: 'housing', number: 8, study: { series: 'm', round: 1, of: 2, order: ['auto', 'board'], structure: 'auto' } });
  tm.connected = () => true; await tm.start();
  for (const h of ids) tm.ready(h.key);
  await until(() => tm.stage === 'chat');
  tm.say('u1', 'we should celebrate after we move in');
  await until(() => tm.tools.length > 0, 3000);
  check('with a model, "made as you talk" builds what the rules miss', tm.tools.length === 1 && tm.tools[0].by === 'AI' && tm.tools[0].spec.blocks[0].options.length === 2, JSON.stringify(tm.tools.map((x) => x.spec)));
  check('made as you talk: the AI is active this round', tm.style === 'active');
  // what the active AI raises shows as a card on the right (tick several), and the chat line points to it
  const before = tm.tools.length;
  tm.interject('Area: UTC or Pacific Beach?', 'conflict', { field: 'area' }, { poll: 'area' });
  const said = tm.chat.filter((m) => m.kind !== 'gen').at(-1);
  check('an active AI\'s question in the study becomes a card on the right, not a one-pick poll in the chat', !said.poll && /in the card/.test(said.text) && tm.tools.length === before + 1 && tm.tools.at(-1).spec.blocks[0].field === 'area' && tm.tools.at(-1).spec.blocks[0].multi === true, JSON.stringify(said));
  // a question that needs the internet gets a web search, even when it names a part of the plan
  const nTools = tm.tools.length;
  await tm.ask('u2', '@AI show me live zillow listings for the area UTC');
  const ans = tm.chat.filter((m) => m.from === 'AI' && m.answer).at(-1);
  check('"@AI show me live Zillow listings" searches the web and answers with a table and the source link', searched.length === 1 && tm.tools.length === nTools && !!ans?.blocks?.some((b) => b.type === 'table') && ans.blocks.some((b) => b.type === 'links' && /zillow/.test(JSON.stringify(b))), JSON.stringify(ans));
  // the AI changes the card it made when asked ("which of these is nearer?"), in place
  const card = tm.chat.filter((m) => m.from === 'AI' && m.answer).at(-1);
  await tm.ask('u1', '@AI which of these is nearer to campus? show it on the map');
  check('a follow-up changes the AI card in place: reordered, the best highlighted, marked as updated', card.version === 2 && card.blocks[0].type === 'places' && card.blocks[0].items.some((x) => x.highlight) && card.blocks.some((b) => b.type === 'links') && tm.chat.at(-1).ref === card.id, JSON.stringify(card.blocks[0]));
  // the model decides a question needs the internet (no keyword for it): the app searches and asks again
  const searchedBefore = searched.length;
  await tm.ask('u2', '@AI any cheap places to eat around the new apartment?');
  check('when the model says a question needs the web, the app searches and answers with the results', searched.length === searchedBefore + 1, String(searched.length));
  // a poll: a short timer after the first vote, then the AI says what people picked
  const poll = tm.tools.find((x) => !x.spec.blocks[0].field && x.spec.blocks[0].type === 'choice');
  tm.toolAnswer('u1', poll.id, 0, [poll.spec.blocks[0].options[0].id]);
  check('the first vote starts the poll timer', !!poll.sumAt && poll.sumAt > Date.now());
  tm.toolAnswer('u2', poll.id, 0, [poll.spec.blocks[0].options[0].id]);
  poll.sumAt = Date.now() - 1; tm.onTick();
  await until(() => tm.chat.some((m) => m.ref === tm.chat.find((x) => x.kind === 'gen' && x.toolId === poll.id)?.id && /leads/.test(m.text)), 3000);
  check('when the timer runs out, the AI tells the group what people picked and a next step', tm.chat.some((m) => /Pizza night leads, picked by Maya and Dev/.test(m.text || '')), JSON.stringify(tm.chat.slice(-2).map((m) => m.text)));
  // the AI sees what people did on every card
  check('what people picked on cards is in what the AI is told', /Pizza night: P01, P02/.test(tm.cardsText()) || /: P01, P02/.test(tm.cardsText()), tm.cardsText());
  const ping = await (await import('../server/ai.js')).aiPing();
  check('the AI check reports the model answering', ping.ok && ping.ai === 'openai', JSON.stringify(ping));
  // everyone agrees on everything and signs
  for (const h of tm.humans()) for (const f of tm.task.fields) tm.prefs[h.pcode] = { ...(tm.prefs[h.pcode] || {}), [f.id]: f.options[0].id };
  for (const x of tm.ais()) tm.prefs[x.pcode] = Object.fromEntries(tm.task.fields.map((f) => [f.id, f.options[0].id]));
  tm.afterChange();
  for (const h of ids) tm.accept(h.key, true);
  check('signing gets a warm word from the AI', tm.chat.some((m) => m.from === 'AI' && /^Signed! Nice work, everyone/.test(m.text || '')), JSON.stringify(tm.chat.slice(-3).map((m) => m.text)));
  globalThis.fetch = realFetch; process.env.OPENAI_API_KEY = ''; delete process.env.AI_PLAYERS;
  tm.endReason = 'host'; tm.enter('done');
}
{
  // the active AI in a study round speaks up on its own, a few times at most, and what it raises lands on the right
  const { Table } = await import('../server/game.js');
  const ta = new Table({ io, room: { code: 'ACT1', kind: 'quick', task: 'housing', autoStart: true }, humans: ids, mode: 'listen', taskId: 'housing', number: 7, study: { series: 'a', round: 2, of: 2, order: ['board', 'auto'], structure: 'auto' } });
  ta.connected = () => true; await ta.start();
  for (const h of ids) ta.ready(h.key);
  await until(() => ta.stage === 'chat');
  ta.say('u1', 'i want UTC'); ta.say('u2', 'pacific beach for sure'); ta.say('u3', 'hmm');
  const rewind = () => { ta.stageStartedAt -= 200000; ta.lastInterjectAt = 0; ta.lastAiSayAt = 0; };
  const spoke = [];
  for (let i = 0; i < 5; i++) { rewind(); const n = ta.chat.length; ta.listen(); spoke.push(...ta.chat.slice(n).filter((m) => m.from === 'AI').map((m) => m.text)); }
  check('the active AI speaks up on its own, at most three times', ta.interjections >= 2 && ta.interjections <= 3, JSON.stringify(spoke));
  check('...turning a split into a card people tick (on the right on a laptop, in the chat on a phone)', spoke.some((t) => /in the card/.test(t)) && ta.tools.some((x) => x.spec.blocks[0].field), JSON.stringify(spoke));
  check('...never as a one-pick poll inside the chat', !ta.chat.some((m) => m.poll));
  const tb = new Table({ io, room: { code: 'QUI1', kind: 'quick', task: 'housing', autoStart: true }, humans: ids, mode: 'listen', taskId: 'housing', number: 6, study: { series: 'a', round: 1, of: 2, order: ['board', 'auto'], structure: 'board' } });
  tb.connected = () => true; await tb.start();
  for (const h of ids) tb.ready(h.key);
  await until(() => tb.stage === 'chat');
  tb.say('u1', 'i want UTC'); tb.say('u2', 'pacific beach for sure');
  for (let i = 0; i < 4; i++) { tb.stageStartedAt -= 200000; tb.lastInterjectAt = 0; tb.lastAiSayAt = 0; tb.listen(); }
  check('the quiet AI of the full board round says nothing on its own', tb.style === 'quiet' && tb.interjections === 0);
  for (const x of [ta, tb]) { x.endReason = 'host'; x.enter('done'); }
}
for (const x of lobby.tables.values()) { clearInterval(x.tick); x.clearStageTimers?.(); }
await sleep(100);
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `All ${results.length} checks passed.`);
await pg.stop();
process.exit(failed ? 1 : 0);
