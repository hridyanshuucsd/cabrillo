// The three-round study (server/study.js): rotation of structures, the same persona across rounds, a new limit and
// plan each round, the Go-between's private intake and plans, the round timer, surveys, and moving to the next round.
// Run: node tests/study.mjs
import { startLocalDb } from '../scripts/localdb.js';

const { pg, url } = await startLocalDb({ dir: '.studydb', port: 5448, fresh: true });
process.env.DATABASE_URL = url;
process.env.TIME_SCALE = '0.01';
process.env.AI_SUMMARY = 'off'; process.env.ROUTING = 'off';
process.env.ANTHROPIC_API_KEY = ''; process.env.OPENAI_API_KEY = ''; process.env.AI_MODEL = '';
const { migrate, q } = await import('../server/db.js');
const { Lobby } = await import('../server/lobby.js');
const S = await import('../server/study.js');
const { taskById } = await import('../server/tasks.js');
await migrate();

const results = [];
const check = (name, ok, extra = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(25); } return !!(await f()); };
const emitted = [];
const io = { to: (room) => ({ emit: (ev, data) => emitted.push({ room, ev, data }) }), sockets: { adapter: { rooms: { get: () => ({ size: 1 }) } } } };

// ---------- the design ----------
check('three structures, each first, second and third once across the three orders',
  [0, 1, 2].every((i) => new Set(S.ORDERS.map((o) => o[i])).size === 3) && S.ORDERS.every((o) => new Set(o).size === 3));
for (const id of S.STUDY_TASKS) check(`study scenario "${id}" exists`, !!taskById(id));
{
  const task = taskById('dinner');
  const lim = (id) => task.limits.find((l) => l.id === id);
  const people = task.limits.slice(0, 3).map((l, i) => ({ pcode: `P0${i + 1}`, limitId: l.id }));
  const r = S.fittingPlans(task, people, (p) => lim(p.limitId), {});
  check('the Go-between finds complete plans that keep every limit', r.plans.length > 0 && r.plans.every((plan) => people.every((p) => task.fields.find((f) => f.id === 'travel').options.some((o) => !lim(p.limitId).violates({ ...plan, travel: o.id })))), JSON.stringify(r));
  check('...and leaves how each person gets there to them', r.plans.every((plan) => !('travel' in plan)));
}
check('a round survey needs every item from 1 to 7', S.checkRoundSurvey({ voice: 3 }) === null && !!S.checkRoundSurvey(Object.fromEntries(S.ROUND_ITEMS.map(([k]) => [k, 5]))));
check('the final survey names a structure for every question', S.checkFinalSurvey({ friends: 'oncall' }) === null && !!S.checkFinalSurvey(Object.fromEntries(S.FINAL_ITEMS.map(([k]) => [k, 'broker']))));

// ---------- a study session ----------
const lobby = new Lobby(io);
const owner = { key: 'host1', name: 'Host' };
const room = await lobby.createRoom('class', owner, null, 'mixed', 'study', 3);
const sock = () => ({ emit: () => {}, join: () => {} });
const ids = [{ key: 'u1', name: 'Maya' }, { key: 'u2', name: 'Dev' }, { key: 'u3', name: 'Jo' }].map((x) => ({ ...x, userId: null, isGuest: true }));
for (const ident of ids) await lobby.seatInClass(room, ident, sock());
let t = lobby.tables.get(lobby.playerTable.get('u1'));
await until(() => t.stage === 'setup');
check('a study table starts round 1 of 3 with the first structure of its order', t.study.round === 1 && t.study.structure === t.study.order[0] && t.task.id === 'dinner');
check('the mode follows the structure', t.mode === S.STRUCTURES[t.study.structure].mode);
const v1 = t.viewFor('u1');
check('players see the round, the structure and how it works', v1.study.round === 1 && v1.study.of === 3 && !!v1.study.structure.blurb);
const persona = Object.fromEntries(t.humans().map((h) => [h.key, { pcode: h.pcode, name: h.name, home: t.homeOf(h).name, limit: t.limitId(h) }]));
const series = t.study.series;
const seen = { [t.study.structure]: 1 };

async function playRound(t, n) {
  // the Go-between asks first, privately
  if (t.study.structureDef.broker) {
    const f = t.task.fields[0];
    t.intakePick('u1', f.id, f.options[0].id);
    check(`round ${n}: the Go-between takes private wishes before the chat`, t.intake?.P01?.[f.id] === f.options[0].id && !t.chat.some((m) => !m.to && /wish|want/.test(m.text || '')));
    check(`round ${n}: wishes are private: nobody else sees them`, Object.keys(t.viewFor('u2').study.intake).length === 0);
  }
  for (const h of ids) t.ready(h.key);
  await until(() => t.stage === 'chat');
  check(`round ${n}: the chat has a time limit`, !!t.stageEndsAt && t.viewFor('u1').study.endsAt === t.stageEndsAt);
  if (t.study.structureDef.broker) {
    await until(() => t.tools.some((x) => x.plans));
    const tool = t.tools.find((x) => x.plans);
    check(`round ${n}: the Go-between opens with plans that fit everyone`, !!tool && tool.spec.blocks[0].options.length >= 1);
    const first = tool.spec.blocks[0].options[0].id;
    t.toolAnswer('u2', tool.id, 0, [first]);
    check(`round ${n}: picking a plan picks every part of it`, Object.entries(tool.plans[first]).every(([f, o]) => t.prefs[t.player('u2').pcode][f] === o));
  }
  if (t.study.structure === 'facilitator') check(`round ${n}: the Facilitator is the active listening AI and the style cannot be changed`, t.mode === 'listen' && t.style === 'active' && (t.setStyle('u1', 'quiet'), t.style === 'active'));
  if (t.study.structure === 'oncall') check(`round ${n}: the On-call AI only answers when asked`, t.mode === 'ask');
  t.say('u1', 'hey all');
  // time runs out
  t.stageEndsAt = Date.now() - 1; t.onTick();
  await until(() => t.stage === 'done');
  check(`round ${n}: the round ends when time is up`, t.stage === 'done' && t.endReason === 'time');
}
await playRound(t, 1);
for (let n = 2; n <= 3; n++) {
  const prev = t;
  for (const h of ids) {
    const answers = Object.fromEntries(S.ROUND_ITEMS.map(([k]) => [k, 4]));
    prev.surveyIn(prev.player(h.key), n - 1, answers);
    await q('insert into study_surveys (room_code, series, session_id, pcode, round, structure, answers) values ($1,$2,$3,$4,$5,$6,$7)', [room.code, series, prev.id, prev.player(h.key).pcode, n - 1, prev.study.structure, JSON.stringify(answers)]);
  }
  check(`after round ${n - 1}: everyone surveyed`, prev.surveyedAll());
  t = await lobby.nextRound(prev);
  check(`round ${n} starts with the next structure in the order`, t && t.study.round === n && t.study.structure === prev.study.order[n - 1]);
  check(`round ${n}: a new plan (scenario)`, t.task.id === S.STUDY_TASKS[n - 1]);
  check(`round ${n}: everyone is told where to go`, ids.every((h) => emitted.some((e) => e.room === `k:${h.key}` && e.ev === 'game:start' && e.data.sessionId === t.id)));
  check(`round ${n}: the same people, codes, names and homes`, t.humans().every((h) => persona[h.key].pcode === h.pcode && persona[h.key].name === h.name && persona[h.key].home === t.homeOf(h).name), JSON.stringify(t.humans().map((h) => [h.pcode, h.name, t.homeOf(h).name])));
  check(`round ${n}: a private limit they have not had before`, t.humans().every((h) => !(h.usedLimits || []).includes(t.limitId(h))));
  check(`round ${n}: the same number of seats`, t.players.length === prev.players.length);
  check(`round ${n}: the earlier table points to it`, prev.viewFor('u1').study.next === t.id);
  check(`round ${n}: moving on happens once`, (await lobby.nextRound(prev)) === null);
  seen[t.study.structure] = n;
  await until(() => t.stage === 'setup');
  await playRound(t, n);
}
check('every structure was used once', Object.keys(seen).length === 3);
check('there is no round 4', (await lobby.nextRound(t)) === null);
t.surveyIn(t.player('u1'), 0, S.checkFinalSurvey(Object.fromEntries(S.FINAL_ITEMS.map(([k]) => [k, 'facilitator']))));
check('the final comparison is recorded', t.viewFor('u1').study.finalDone);
const rows = await q('select count(*)::int n from study_surveys where series=$1', [series]);
check('survey rows are stored per person and round', rows.rows[0].n === 6, String(rows.rows[0].n));

for (const x of lobby.tables.values()) { clearInterval(x.tick); x.clearStageTimers?.(); }
await sleep(100);
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `All ${results.length} checks passed.`);
await pg.stop();
process.exit(failed ? 1 : 0);
