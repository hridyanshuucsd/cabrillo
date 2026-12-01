// Generated UI: small interactive tools the group makes on the spot ("@AI make a poll for which game",
// "who brings what", "how much can everyone spend"). A tool is a spec built from a fixed set of building blocks that
// the app already knows how to draw, so a new tool shows up at once:
//   1. A rule-based reader turns the request into a spec in about a millisecond, and the tool is posted right away.
//   2. When a language model is available, it writes a better spec in the background. If it comes back while nobody
//      has answered yet, the tool is replaced in place; otherwise the answers people gave are kept.
// Tools are malleable: anyone can add an option, switch a poll to a ranking or a time grid, and ask the AI to change
// it ("@AI make it a ranking", "add pizza"). Every answer and edit is logged for the study.
import { topicIn } from './listener.js';

export const MAKE_RE = /\b(make|create|start|set up|setup|build|give us|throw up|put up|spin up|can we have|let'?s do|let'?s have)\b.{0,40}\b(poll|vote|survey|ranking|rank|list|sign-?up|signup|sheet|slider|scale|tool|widget|tracker|form|checklist|chart|grid|order|tally|board)\b|\blet'?s vote\b|\bcan we vote\b|\bvote on\b|\brank (them|these|the options)\b|\bhelp us (pick|choose|decide|figure out|sort out|vote)\b|\bsign-?up sheet\b|\bwho (brings|is bringing|'?s bringing|will bring|handles) what\b|\bwho (brings|is bringing|'?s bringing|will bring)\b[^?]*:/i;
// "make it a ranking", "add pizza", "change it to ..." about the newest tool
export const REMIX_RE = /^\s*(?:can you |please )?(?:add|remove|drop)\b|\b(make it|turn it into|change it|switch it|convert it|add .+ to (the|that) (poll|list|vote|tool)|remove .+ from (the|that) (poll|list|vote|tool)|rename (it|the poll))\b/i;

export const TYPES = ['choice', 'rank', 'scale', 'slots', 'claim', 'tally', 'text', 'split'];
const MAX_OPTS = 10, MAX_BLOCKS = 3;
const slug = (s, i) => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'o') + (i !== undefined ? `-${i}` : '');
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const clean = (s, n = 60) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

// ---------- a spec, checked: whatever writes it (the reader, a model, an edit), only these shapes get through ----------
// partial: the spec is still being written (a model streaming it), so a ranking may show with one option so far.
export function checkSpec(raw, { partial = false } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const blocks = (Array.isArray(raw.blocks) ? raw.blocks : [raw]).slice(0, MAX_BLOCKS).map((b) => checkBlock(b, partial)).filter(Boolean);
  if (!blocks.length) return null;
  return { title: clean(raw.title || blocks[0].label || 'Quick poll', 70), blocks };
}
function opts(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map((o, i) => {
    const label = clean(typeof o === 'string' ? o : o?.label || o?.name, 48);
    if (!label) return null;
    let id = slug(typeof o === 'object' && o?.id ? o.id : label);
    while (seen.has(id)) id = slug(label, i);
    seen.add(id);
    const out = { id, label };
    if (typeof o === 'object' && Number.isFinite(+o?.price) && +o.price >= 0) out.price = Math.round(+o.price * 100) / 100;
    return out;
  }).filter(Boolean).slice(0, MAX_OPTS);
}
function checkBlock(b, partial = false) {
  if (!b || !TYPES.includes(b.type)) return null;
  const label = clean(b.label || b.question || b.title, 90);
  const base = { type: b.type, label };
  if (['choice', 'rank', 'slots', 'claim', 'tally'].includes(b.type)) {
    const o = opts(b.options || b.items);
    if (b.type === 'rank' && o.length < 2 && !partial) return null;
    // a poll lets people pick several unless it says otherwise: flexible people can show it
    return { ...base, options: o, ...(b.type === 'choice' ? { multi: b.multi !== false, ...(b.field ? { field: clean(b.field, 24) } : {}) } : {}), ...(b.type === 'claim' ? { perItem: Math.max(1, Math.min(5, +b.perItem || 1)) } : {}) };
  }
  if (b.type === 'scale') {
    let min = Number.isFinite(+b.min) ? +b.min : 0, max = Number.isFinite(+b.max) ? +b.max : 10;
    if (max <= min) max = min + 10;
    const step = Number.isFinite(+b.step) && +b.step > 0 ? +b.step : Math.max(1, Math.round((max - min) / 20));
    return { ...base, min, max, step, prefix: clean(b.prefix, 3), unit: clean(b.unit, 12) };
  }
  if (b.type === 'text') return { ...base, placeholder: clean(b.placeholder || 'Type an idea', 40) };
  if (b.type === 'split') return { ...base, total: Math.max(0, Math.min(10000, +b.total || 0)), item: clean(b.item || 'the cost', 40) };
  return null;
}

// ---------- the instant reader ----------
// Picks the kind of tool from the words, and the options from the request ("pizza, tacos or sushi"), from the part of
// the plan it is about, or leaves them for people to add.
const WORDS = [
  ['rank', /\brank|ranking|in order|order of preference|top (three|3|five|5)|favorite to least\b/i],
  ['claim', /\bwho (is |will |'?s )?(bring|brings|bringing|handl|do|does|doing|cook|drive|driving|cover)|sign-?up|signup|claim|assign|volunteer for|chores?\b/i],
  ['split', /\bsplit|chip in|share the cost|who owes|divide the (bill|cost)\b/i],
  ['tally', /\b(snack|food|drink|pizza|merch|grocery) order|how many of each|tally|count (up|of)|order list\b/i],
  ['slots', /\bwhen (works|can|are)|what time|which day|times? (work|that work)|availability|available|schedule|calendar\b/i],
  ['scale', /\bhow much|budget|spend|price|cost|\$\d|how (far|long|hungry|excited|many)|scale|slider|rate|rating|1 ?(to|-) ?(5|10)\b/i],
  ['text', /\bideas?|brainstorm|suggestions?|list of|write down|what should we\b/i],
  ['choice', /.*/]
];
export function listIn(text) {
  const s = String(text);
  const m = s.match(/(?::|between|options?(?: are)?|choices?(?: are)?|vote on|poll (?:on|for|about)?)\s*(.+)$/i);
  const tail = (m ? m[1] : s).replace(/[?.!]+$/, '');
  if (!/,|\bor\b|\bvs\.?\b|\/|\band\b/i.test(tail)) return [];
  const parts = tail.split(/\s*(?:,|\bor\b|\bvs\.?\b|\/|\band\b)\s*/i).map((x) => x.replace(/^(either|whether|the|a|an)\s+/i, '').trim()).filter((x) => x && x.length <= 40 && x.split(' ').length <= 6);
  return parts.length >= 2 ? parts : [];
}
const TIMES = ['Friday evening', 'Saturday morning', 'Saturday afternoon', 'Saturday evening', 'Sunday afternoon'];
const VERB = /^(?:(?:can|could|would) (?:you|we) |please |hey |ok |so |let'?s |lets )*(?:make|create|start|set up|setup|build|give|throw up|put up|spin up|have|do|get|vote on|run|write|come up with)?\s*(?:us|me)?\s*(?:a|an|the|some)?\s*/i;
// "... and give me a list on the right side that I can use to rank them": the tail says how, not what; the title stops before it
const TAIL = /\s+(?:and|so|then|that)\s+(?:give|make|put|show|let|i can|we can|everyone can|people can|on the right|use it)\b.*$/i;
const NOUN = /^(?:quick |little |simple )?(?:poll|vote|survey|ranking|rank|list|sign-?up(?: sheet)?|sheet|slider|scale|tool|widget|tracker|form|checklist|grid)\s*(?:of|on|for|about|to see|to decide)?\s*/i;
export function quickSpec(prompt, task) {
  const ask = String(prompt || '').replace(/@ai\b/gi, '').trim();
  let type = WORDS.find(([, re]) => re.test(ask))[0];
  const topic = task ? topicIn(task, ask) : null;
  const field = topic && task.fields.find((f) => f.id === topic);
  // "vote on the budget": a vote among the plan's options, not a slider
  if (/\b(vote|poll)\b/i.test(ask) && ['scale', 'text'].includes(type) && (field || listIn(ask).length)) type = 'choice';
  // "make a poll on where to eat: pizza or tacos" -> subject "where to eat", options pizza, tacos
  const body = ask.replace(TAIL, '').replace(VERB, '').replace(NOUN, '').replace(/^(?:a|an|the|on|of|for|about|to)\s+/i, '').trim();
  const [head, tail] = body.includes(':') ? [body.slice(0, body.indexOf(':')), body.slice(body.indexOf(':') + 1)] : [body, ''];
  let options = listIn(tail || head).map(cap);
  if (!options.length && field) options = field.options.map((o) => o.name);
  const listy = !tail && options.length && listIn(head).length; // the whole request was the list
  let subject = clean((listy ? '' : head).replace(/[?.!]+$/, '').replace(/\$\s?\d+(\.\d+)?\s*/g, '').replace(/^(?:split|share|divide)\s+(?:the\s+)?/i, ''), 60);
  if (!subject && field) subject = field.name;
  const title = cap(subject || (options.length ? `${options.slice(0, 4).join(', ')}${options.length > 4 ? '...' : ''}?` : '') || { rank: 'Rank the options', claim: 'Who brings what', split: 'Split the cost', tally: 'Order', slots: 'When works', scale: 'How much', text: 'Ideas', choice: 'Quick poll' }[type]);
  let block;
  if (type === 'scale') {
    const money = /\$|budget|spend|price|cost|much/i.test(ask);
    const nums = (ask.match(/\d+/g) || []).map(Number);
    const [min, max] = nums.length >= 2 ? [Math.min(...nums), Math.max(...nums)] : money ? [0, 60] : [1, 10];
    block = { type, label: title, min, max, step: money ? 5 : 1, prefix: money ? '$' : '', unit: money ? 'each' : '' };
  } else if (type === 'slots') block = { type, label: title, options: options.length ? options : field ? field.options.map((o) => o.name) : TIMES };
  else if (type === 'text') block = { type, label: title, placeholder: 'Add an idea' };
  else if (type === 'split') block = { type, label: title, total: +(ask.match(/\$\s?(\d+(?:\.\d+)?)/)?.[1] || 0), item: subject ? `the ${subject.replace(/^the\s+/i, '')}` : 'the cost' };
  else if (type === 'rank' && options.length < 2) block = { type: 'choice', label: title, options };
  else block = { type, label: title, options, ...(type === 'choice' ? { multi: !/\b(pick one|just one|only one|one each|one option|single)\b/i.test(ask) } : {}) };
  return checkSpec({ title, blocks: [block] });
}

// ---------- a model's version ----------
export const SPEC_SYSTEM = `You design a tiny interactive tool for a group chat of college students planning something together. Reply with JSON only:
{"title": "...", "blocks": [ ... ]}  (1 to 3 blocks; usually 1)
Block types:
- {"type":"choice","label":"question","multi":true,"options":["A","B"]}  a poll (multi true lets people pick every option that works for them; false only when they must pick one)
- {"type":"rank","label":"...","options":["A","B","C"]}  everyone orders the options
- {"type":"slots","label":"...","options":["Fri 7 pm","Sat 2 pm"]}  yes, maybe or no for each time
- {"type":"scale","label":"...","min":0,"max":60,"step":5,"prefix":"$","unit":"each"}  everyone sets a number
- {"type":"claim","label":"...","options":["Chips","Drinks"],"perItem":1}  people sign up for items
- {"type":"tally","label":"...","options":[{"label":"Large pizza","price":18}]}  everyone adds counts of each item
- {"type":"text","label":"...","placeholder":"..."}  everyone adds a line
- {"type":"split","label":"...","total":120,"item":"the cabin"}  people opt in, the cost splits evenly
Pick what fits the request best. Use options the chat or plan mentions. When the request asks you to come up with things (ideas, suggestions, "a list of 10 ..."), write them yourself, specific and good, as many as asked (up to 10); never leave a poll, ranking or sign-up without options. If they want to rank things, use a rank block. Write "title" first, then each block's type and label, then its options, so the tool can appear while you write. Labels short and casual. No emojis. If the request edits an existing tool, return the whole changed tool and keep option wording the same where it did not change.`;

// ---------- answers, and what everyone sees ----------
// state: { id, spec, by, at, refining, closed, answers: [ {pcode: value} per block ], version }
export function answer(tool, pcode, bi, value) {
  const b = tool.spec.blocks[bi]; if (!b || tool.closed) return false;
  const A = (tool.answers[bi] = tool.answers[bi] || {});
  const ids = new Set((b.options || []).map((o) => o.id));
  switch (b.type) {
    case 'choice': {
      const v = (Array.isArray(value) ? value : [value]).map(String).filter((x) => ids.has(x));
      A[pcode] = b.multi ? [...new Set(v)] : v.slice(0, 1); if (!A[pcode].length) delete A[pcode]; return true;
    }
    case 'rank': { const v = (Array.isArray(value) ? value : []).map(String).filter((x) => ids.has(x)); A[pcode] = [...new Set(v)]; return true; }
    case 'slots': { const v = {}; for (const [k, x] of Object.entries(value || {})) if (ids.has(k) && ['yes', 'maybe', 'no'].includes(x)) v[k] = x; A[pcode] = v; return true; }
    case 'scale': { const n = +value; if (!Number.isFinite(n)) { delete A[pcode]; return true; } A[pcode] = Math.max(b.min, Math.min(b.max, Math.round(n / b.step) * b.step)); return true; }
    case 'claim': {
      const v = (Array.isArray(value) ? value : [value]).map(String).filter((x) => ids.has(x));
      // an item is full once perItem people have it
      const full = (id) => Object.entries(A).filter(([c, xs]) => c !== pcode && xs.includes(id)).length >= b.perItem;
      A[pcode] = [...new Set(v)].filter((id) => !full(id)); return true;
    }
    case 'tally': { const v = {}; for (const [k, x] of Object.entries(value || {})) if (ids.has(k) && +x > 0) v[k] = Math.min(20, Math.round(+x)); A[pcode] = v; return true; }
    case 'text': { const s = clean(value, 140); if (s) A[pcode] = [...(A[pcode] || []), s].slice(-5); return true; }
    case 'split': A[pcode] = !!value; return true;
  }
  return false;
}
export function viewTool(tool, me, nameOf) {
  const out = { id: tool.id, title: tool.spec.title, by: nameOf(tool.by), refining: !!tool.refining, streaming: !!tool.streaming, sumAt: tool.sumAt || null, closed: !!tool.closed, version: tool.version, prompt: tool.prompt, blocks: [] };
  tool.spec.blocks.forEach((b, bi) => {
    const A = tool.answers[bi] || {};
    const people = Object.keys(A);
    const v = { ...b, n: people.length, who: people.map(nameOf), mine: me ? A[me] ?? null : null };
    if (['choice', 'claim'].includes(b.type)) v.options = b.options.map((o) => { const w = people.filter((c) => A[c].includes(o.id)); return { ...o, count: w.length, who: w.map(nameOf) }; });
    if (b.type === 'rank') { // Borda: first place gets the most points
      v.options = b.options.map((o) => ({ ...o, score: people.reduce((s, c) => { const i = A[c].indexOf(o.id); return s + (i < 0 ? 0 : b.options.length - i); }, 0) })).sort((x, y) => y.score - x.score);
    }
    if (b.type === 'slots') v.options = b.options.map((o) => { const yes = people.filter((c) => A[c][o.id] === 'yes'), maybe = people.filter((c) => A[c][o.id] === 'maybe'), no = people.filter((c) => A[c][o.id] === 'no'); return { ...o, yes: yes.map(nameOf), maybe: maybe.map(nameOf), no: no.map(nameOf), score: yes.length * 2 + maybe.length - no.length * 3 }; });
    if (b.type === 'scale') { const xs = people.map((c) => A[c]).sort((x, y) => x - y); v.values = people.map((c) => ({ name: nameOf(c), value: A[c] })); v.median = xs.length ? xs[Math.floor((xs.length - 1) / 2)] : null; v.low = xs[0] ?? null; }
    if (b.type === 'tally') { v.options = b.options.map((o) => ({ ...o, total: people.reduce((s, c) => s + (A[c][o.id] || 0), 0) })); v.cost = v.options.reduce((s, o) => s + (o.price || 0) * o.total, 0); }
    if (b.type === 'text') v.lines = people.flatMap((c) => A[c].map((t) => ({ name: nameOf(c), text: t, mine: c === me })));
    if (b.type === 'split') { const inn = people.filter((c) => A[c]); v.in = inn.map(nameOf); v.share = inn.length && b.total ? Math.round((b.total / inn.length) * 100) / 100 : null; }
    out.blocks.push(v);
  });
  return out;
}
// Edits anyone can make with a tap. Returns true when the tool changed.
export function editTool(tool, op, arg) {
  const b = tool.spec.blocks[+arg?.block || 0]; if (!b) return false;
  if (b.field && op !== 'close') return false; // a poll tied to a part of the plan keeps that part's options
  if (op === 'add' && b.options && b.options.length < MAX_OPTS) {
    const label = cap(clean(arg.label, 48)); if (!label || b.options.some((o) => o.label.toLowerCase() === label.toLowerCase())) return false;
    let id = slug(label); while (b.options.some((o) => o.id === id)) id = slug(label, b.options.length);
    b.options.push({ id, label }); return true;
  }
  if (op === 'retype' && b.options && ['choice', 'rank', 'slots', 'claim'].includes(arg.to) && arg.to !== b.type) {
    if (arg.to === 'rank' && b.options.length < 2) return false;
    const old = b.type; b.type = arg.to; if (arg.to === 'choice') b.multi = false; if (arg.to === 'claim') b.perItem = 1;
    // answers carry over where they mean the same thing
    const A = tool.answers[+arg.block || 0] || {};
    for (const c of Object.keys(A)) {
      const picked = old === 'slots' ? Object.keys(A[c]).filter((k) => A[c][k] === 'yes') : old === 'rank' ? A[c].slice(0, 1) : A[c];
      A[c] = arg.to === 'slots' ? Object.fromEntries(picked.map((k) => [k, 'yes'])) : arg.to === 'choice' ? picked.slice(0, 1) : picked;
    }
    return true;
  }
  if (op === 'multi' && b.type === 'choice') { b.multi = !b.multi; return true; }
  if (op === 'close') { tool.closed = !tool.closed; return true; }
  return false;
}
// After a model rewrote the tool, keep the answers whose options still exist.
export function carryAnswers(oldTool, spec) {
  return spec.blocks.map((b, i) => {
    const old = oldTool.spec.blocks[i], A = oldTool.answers[i] || {};
    if (!old || old.type !== b.type) return {};
    const ids = new Set((b.options || []).map((o) => o.id));
    const out = {};
    for (const [c, v] of Object.entries(A)) {
      if (Array.isArray(v)) { const k = v.filter((x) => typeof x !== 'string' || !b.options || ids.has(x)); if (k.length) out[c] = k; }
      else if (v && typeof v === 'object') { const k = Object.fromEntries(Object.entries(v).filter(([x]) => ids.has(x))); if (Object.keys(k).length) out[c] = k; }
      else out[c] = v;
    }
    return out;
  });
}
