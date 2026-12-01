// The study's data, ready for a stats tool (study.js): one row per person per round, and one row per person for the
// final comparison. Built from what is stored (the survey table and the event logs), so it works after the session
// is over. People appear only by their code at the table (P01...). The practice round is left out.
import { q } from './db.js';
import { studyTask, ROUND_ITEMS, FINAL_ITEMS, ROUND_OPEN, FINAL_OPEN } from './study.js';

export const STUDY_COLS = ['series', 'table', 'session_id', 'round', 'order', 'position', 'structure', 'ai_style', 'situation', 'humans', 'ai_players', 'pcode', 'limit_kind', 'limit_id',
  ...ROUND_ITEMS.map(([k]) => k), ...ROUND_OPEN.map(([k]) => k), 'signed', 'ended_how', 'seconds_to_sign', 'plan', 'plan_keeps_my_limit', 'limit_shared', 'limit_way',
  'messages', 'questions_to_ai', 'ticks', 'most_options_marked', 'flexible_parts', 'clauses_opened', 'cards_by_ai', 'cards_asked_for', 'cards_by_me', 'requests_by_me'];
export const FINAL_COLS = ['series', 'table', 'session_id', 'order', 'pcode', ...FINAL_ITEMS.map(([k]) => k), ...FINAL_OPEN.map(([k]) => k)];

export async function studyExport(code) {
  const sessions = (await q('select id from sessions where room_code=$1 order by started_at', [code])).rows.map((r) => r.id);
  if (!sessions.length) return { rounds: [], finals: [] };
  const logs = (await q("select session_id, t_ms, actor, type, payload from logs where session_id = any($1) and type in ('session_started','study_round_started','stage_started','deal_locked','session_outcome','limit_shared','chat_message','question_asked','availability','flexible','ui_event','ui_item','ui_request') order by id", [sessions])).rows;
  const surveys = (await q('select session_id, pcode, round, structure, answers from study_surveys where room_code=$1', [code])).rows;
  const rounds = [], finals = [];
  for (const sid of sessions) {
    const L = logs.filter((l) => l.session_id === sid);
    const st = L.find((l) => l.type === 'study_round_started')?.payload;
    if (!st) continue; // not a study table, or it never started
    const seats = L.find((l) => l.type === 'session_started')?.payload?.seats || [];
    const table = L.find((l) => l.type === 'session_started')?.payload?.table ?? null;
    const chatAt = L.find((l) => l.type === 'stage_started' && l.payload?.stage === 'chat')?.t_ms ?? 0;
    const deal = L.find((l) => l.type === 'deal_locked');
    const out = L.find((l) => l.type === 'session_outcome')?.payload || {};
    const order = (L.find((l) => l.type === 'study_round_started')?.payload?.order || []).join('>') || null;
    for (const f of surveys.filter((x) => x.session_id === sid && x.round === 0)) finals.push({ series: st.series, table, session_id: sid, order, pcode: f.pcode, ...f.answers });
    if (st.round === 0) continue; // practice
    const task = studyTask(st.round);
    const plan = deal?.payload?.plan || out.plan || null;
    const items = L.filter((l) => l.type === 'ui_item');
    for (const seat of seats.filter((x) => !x.ai)) {
      const mine = (t) => L.filter((l) => l.type === t && l.actor === seat.pcode);
      const lim = task.limits.find((x) => x.id === seat.limit) || null;
      const shared = mine('limit_shared')[0]?.payload;
      const marks = {}; // what this person last marked, part by part
      for (const a of mine('availability')) { const m = (marks[a.payload.field] = marks[a.payload.field] || {}); if (a.payload.value === 'yes') m[a.payload.option] = 1; else delete m[a.payload.option]; }
      const sv = surveys.find((x) => x.session_id === sid && x.pcode === seat.pcode && x.round === st.round)?.answers || {};
      rounds.push({
        series: st.series, table, session_id: sid, round: st.round, order, position: st.round, structure: st.structure, ai_style: st.ai_style || null, situation: st.variant || task.variant, humans: st.people ?? null, ai_players: st.ai_players ?? null,
        pcode: seat.pcode, limit_kind: lim?.kind || null, limit_id: seat.limit,
        ...Object.fromEntries(ROUND_ITEMS.map(([k]) => [k, sv[k] ?? null])), ...Object.fromEntries(ROUND_OPEN.map(([k]) => [k, sv[k] || null])),
        signed: !!deal, ended_how: out.ended || (deal ? 'signed' : null), seconds_to_sign: deal ? Math.round((deal.t_ms - chatAt) / 1000) : null,
        plan: plan ? task.fields.map((f) => plan[f.id] || '').join('/') : null, plan_keeps_my_limit: plan && lim ? !lim.violates(plan) : null,
        limit_shared: !!shared, limit_way: shared ? (shared.via === 'ai' ? (shared.anonymous ? 'ai_anonymous' : 'ai_named') : 'self') : null,
        messages: mine('chat_message').length, questions_to_ai: mine('question_asked').length, ticks: mine('availability').length,
        most_options_marked: Math.max(0, ...Object.values(marks).map((m) => Object.keys(m).length)),
        flexible_parts: mine('flexible').filter((x) => x.payload?.value).length,
        clauses_opened: mine('ui_event').filter((x) => x.payload?.action === 'open').length,
        cards_by_ai: items.filter((x) => x.payload?.via === 'auto').length, cards_asked_for: items.filter((x) => x.payload?.via !== 'auto').length,
        cards_by_me: items.filter((x) => x.actor === seat.pcode).length, requests_by_me: mine('ui_request').length
      });
    }
  }
  return { rounds, finals };
}
