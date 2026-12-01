import React, { useEffect, useRef, useState } from 'react';
import { GenTool } from './GenTool.jsx';
import { AnswerCard, cardBlocks } from './AnswerBlocks.jsx';
import Guard from './Guard.jsx';
import { StudyPart, Faces, Signatures, PartPoll, ChipPart } from './StudyParts.jsx';
import { InlineCard } from './Cards.jsx';
import { Cost } from './Extras.jsx';

// The side of the screen in a study round (server/study.js). Two of the three versions live here:
//   FullBoard    everything from the start: the lease as a draft, one folded clause per part, signature lines below
//   MadePanel    starts empty; holds what the AI made, when asked or as you talk, newest first
// Opening a section or an earlier card is logged (game:ui), so the study can see what people used.

const STATUS = { open: 'Open', split: 'Split', leaning: 'Leaning', agreed: 'Agreed' };
const CARET = <svg className="fsec-caret" viewBox="0 0 12 12" width="14" height="14" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

function summaryOf(g, row) {
  if (row.status === 'agreed' && row.leaderName) return row.leaderName;
  const picked = new Set(row.options.flatMap((o) => o.codes || [])).size;
  const n = g.task.fields.find((x) => x.id === row.id)?.options.length || 0;
  if (!picked) return `${n} options · nobody has picked yet`;
  return row.leaderName ? `${row.leaderName} leads · ${picked} of ${g.players.length} picked` : `Split · ${picked} of ${g.players.length} picked`;
}
const leadCodes = (row) => (row.leader ? row.options.find((o) => o.option === row.leader)?.codes || [] : []);

// The lease, drafted: one clause per part, folded until you open it, and signature lines at the end.
export function FullBoard({ g, send, onAccept, openPart }) {
  const [open, setOpen] = useState(() => new Set());
  // a part named in the chat and tapped: open it
  useEffect(() => { if (openPart?.field) setOpen((x) => new Set([...x, openPart.field])); }, [openPart?.n]);
  // "@AI show the rent" on the board round: the AI says where it is and opens that part for whoever asked
  const lastOpen = [...g.chat].reverse().find((m) => m.open && m.openFor === g.me.pcode);
  useEffect(() => { if (lastOpen) setOpen((x) => new Set([...x, lastOpen.open])); }, [lastOpen?.id]);
  const lease = g.task.id === 'housing';
  const made = madeItems(g).filter((m) => m.kind !== 'part').reverse(); // newest first
  const toggle = (id) => {
    const on = !open.has(id);
    const next = new Set(open); if (on) next.add(id); else next.delete(id);
    setOpen(next);
    send('game:ui', { action: on ? 'open' : 'close', target: id });
  };
  const set = g.panel.filter((f) => f.status === 'agreed').length;
  const cost = g.board?.x?.cost;
  return (
    <div className="fboard">
      <PracticeSteps g={g} />
      <header className="draft-head">
        <div className="draft-title"><strong>{g.task.short}</strong><span className="draft-sub">{lease ? 'Lease draft' : 'The plan'} · {set} of {g.panel.length} {lease ? 'clauses' : 'parts'} agreed</span></div>
        <div className="draft-meter" aria-hidden="true">{g.panel.map((f) => <i key={f.id} className={f.status} />)}</div>
      </header>
      {made.length > 0 && <>
        <div className="label">Made in this chat, newest first</div>
        {made.map((m) => <div key={m.id} className="made-current" id={m.kind === 'gen' ? undefined : `made-${m.id}`}><Guard resetKey={m.version || 1}><ItemBody g={g} send={send} m={m} /></Guard></div>)}
      </>}
      {g.panel.map((row, i) => {
        const on = open.has(row.id);
        return (
          <section key={row.id} className={`fsec clause ${on ? 'expanded' : ''} st-${row.status}`} id={`part-${row.id}`}>
            <button className="fsec-head" aria-expanded={on} onClick={() => toggle(row.id)}>
              <span className="clause-n" aria-hidden="true">{i + 1}</span>
              <span className="fsec-text"><span className="fsec-name">{row.name}</span><span className="fsec-sum">{summaryOf(g, row)}</span></span>
              <Faces g={g} codes={leadCodes(row)} size={20} />
              <span className={`fsec-state ${row.status}`}>{STATUS[row.status]}</span>
              {CARET}
            </button>
            {on && <div className="fsec-body"><StudyPart g={g} send={send} id={row.id} /></div>}
          </section>
        );
      })}
      {cost && (
        <section className={`fsec clause ${open.has('cost') ? 'expanded' : ''}`}>
          <button className="fsec-head" aria-expanded={open.has('cost')} onClick={() => toggle('cost')}>
            <span className="clause-n money" aria-hidden="true">$</span>
            <span className="fsec-text"><span className="fsec-name">What you pay</span><span className="fsec-sum">{cost.total ? `About $${Math.round(cost.total).toLocaleString()} a month, plus your deposit` : 'Pick an area and rooms to see your rent'}</span></span>
            {CARET}
          </button>
          {open.has('cost') && <div className="fsec-body"><Cost x={g.board.x} /></div>}
        </section>
      )}
      <Signatures g={g} onAccept={onAccept} />
    </div>
  );
}

// The practice round's checklist: what both real rounds share, ticked off as each person does it.
export function PracticeSteps({ g }) {
  const p = g.study?.practice;
  if (!p) return null;
  const steps = [['said', 'Say hi in the chat'], ['asked', 'Ask the AI anything: start a message with @AI'], ['ticked', 'Tick every option that works for you'], ['made', 'Make something: tap + or write "@AI make a poll: chips or cookies"'], ['signed', 'Sign once both parts are agreed']];
  const done = steps.filter(([k]) => p[k]).length;
  return (
    <section className="practice" aria-label="Practice steps">
      <div className="row between"><strong>Practice</strong><span className="tiny muted">{done} of {steps.length} done</span></div>
      {steps.map(([k, t]) => <div key={k} className={`pstep ${p[k] ? 'done' : ''}`}><span className="tick" aria-hidden="true">{p[k] ? '✓' : ''}</span><span>{t}</span></div>)}
    </section>
  );
}

// ---------- what the AI made ----------
const ITEM_KINDS = ['part', 'gen', 'map', 'booking', 'bill'];
// The things beside the chat, oldest first. Asking twice for the same part brings it back up: only the newest stays.
export const itemKey = (m) => (m.kind === 'part' ? `part:${m.field}` : m.kind === 'gen' ? `gen:${m.toolId}` : `${m.kind}:${m.id}`);
export function madeItems(g) {
  const out = [];
  for (const m of g.chat) {
    // the AI changed a card it made, or summed up a poll: that card comes back to the top
    if (m.ref) { const i = out.findIndex((x) => x.m.id === m.ref); if (i >= 0) out.push(out.splice(i, 1)[0]); continue; }
    if (!ITEM_KINDS.includes(m.kind) && !cardBlocks(m).length) continue;
    const key = itemKey(m);
    const i = out.findIndex((x) => x.key === key);
    if (i >= 0) out.splice(i, 1);
    out.push({ key, m });
  }
  return out.map((x) => x.m);
}
export function itemLabel(g, m) {
  if (m.kind === 'part') return { k: 'Clause', v: g.panel.find((f) => f.id === m.field)?.name || m.text };
  if (m.kind === 'gen') { const t = (g.tools || []).find((x) => x.id === m.toolId); return { k: t?.blocks?.[0]?.field ? 'Poll' : 'Made for the group', v: t?.title || m.text }; }
  if (cardBlocks(m).length) { const b = cardBlocks(m)[0]; return { k: b.type === 'places' ? 'Places' : 'From the AI', v: b.title || m.text }; }
  return { k: { map: 'Map', booking: 'Booking', bill: 'Who owes what' }[m.kind] || 'Card', v: m.text };
}

export function PartCard({ g, send, field, compact }) {
  const [more, setMore] = useState(false);
  const row = g.panel.find((f) => f.id === field);
  if (!row) return null;
  const i = g.panel.indexOf(row);
  return (
    <section className={`part-card st-${row.status}`}>
      <div className="part-card-head"><span className="clause-n" aria-hidden="true">{i + 1}</span><strong className="grow">{row.name}</strong><span className={`fsec-state ${row.status}`}>{row.status === 'agreed' ? row.leaderName : STATUS[row.status]}</span></div>
      {compact && !more ? <><ChipPart g={g} send={send} id={field} /><button className="linkbtn small" style={{ alignSelf: 'flex-start', padding: 0, minHeight: 28 }} onClick={() => setMore(true)}>{field === 'area' ? 'Map and prices' : 'Details'}</button></>
        : <StudyPart g={g} send={send} id={field} />}
    </section>
  );
}

export function ItemBody({ g, send, m }) {
  if (cardBlocks(m).length) return <AnswerCard m={m} g={g} send={send} />;
  if (m.kind === 'part') return <PartCard g={g} send={send} field={m.field} />;
  if (m.kind === 'gen') { const t = (g.tools || []).find((x) => x.id === m.toolId); return t ? (t.blocks[0]?.field ? <div id={`tool-${t.id}`}><PartPoll g={g} send={send} t={t} /></div> : <GenTool t={t} g={g} send={send} />) : null; }
  return <InlineCard m={m} g={g} send={send} openBoard={() => {}} target={null} offset={g.clockOffset} />;
}

export function MadePanel({ g, send, onAccept, focusId, setFocusId, onMake }) {
  const items = madeItems(g);
  const latest = items.at(-1);
  // a card picked by any of its chat messages (an older "Area" line finds the newest Area card)
  const keyOf = itemKey;
  const picked = focusId ? g.chat.find((m) => m.id === focusId) : null;
  const current = (picked && items.find((m) => keyOf(m) === keyOf(picked))) || latest;
  const earlier = items.filter((m) => m !== current).reverse();
  const ui = g.study?.ui;
  const last = useRef(latest?.id), pickedAt = useRef(0);
  // something new comes to the top, unless the person just picked a card to look at (they keep it for 20 seconds)
  useEffect(() => { if (latest && latest.id !== last.current) { last.current = latest.id; if (focusId && Date.now() - pickedAt.current > 20000) setFocusId(null); } }, [latest?.id]);
  useEffect(() => { if (focusId) { pickedAt.current = Date.now(); setTimeout(() => document.querySelector('.made-current')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60); } }, [focusId]);
  const pick = (m) => { setFocusId(m.id); send('game:ui', { action: 'bring_back', target: itemLabel(g, m).v }); };
  const set = g.panel.filter((f) => f.status === 'agreed').length;
  return (
    <div className="made">
      <header className="draft-head">
        <div className="draft-title"><strong>{items.length ? 'Made in this chat' : 'Nothing here yet'}</strong><span className="draft-sub">{g.task.short} · {set} of {g.panel.length} clauses agreed</span></div>
      </header>
      {(g.complete || g.deal) && <Signatures g={g} onAccept={onAccept} />}
      {!items.length && (ui === 'ask'
        ? <div className="made-empty"><p>Ask the AI for what you need, and it builds it here.</p><ul><li>@AI show the map</li><li>@AI make a poll for the rent</li><li>@AI show the rooms</li></ul>{onMake && <button className="btn small ghost" onClick={onMake}>Describe something to make</button>}</div>
        : <div className="made-empty"><p>As you talk, the AI brings up what you need here: the map when you talk about areas, the rent when you talk about money, a poll when you disagree.</p></div>)}
      {current && <div className="made-current" key={current.id}><Guard resetKey={current.version || 1}><ItemBody g={g} send={send} m={current} /></Guard></div>}
      {earlier.length > 0 && <>
        <div className="label">Earlier</div>
        {earlier.map((m) => { const l = itemLabel(g, m); return (
          <button key={m.id} className="made-row" onClick={() => pick(m)}><span className={`made-ico ${m.kind}`} aria-hidden="true">{m.kind === 'part' ? g.panel.findIndex((f) => f.id === m.field) + 1 : m.kind === 'gen' ? '?' : cardBlocks(m).length ? 'AI' : '•'}</span><span className="made-k">{l.k}</span><span className="made-v">{l.v}</span><span className="made-go">Open</span></button>
        ); })}
      </>}
    </div>
  );
}
