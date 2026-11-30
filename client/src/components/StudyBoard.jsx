import React, { useEffect, useRef, useState } from 'react';
import { PartWidget, FlexToggle } from './Board.jsx';
import { GenTool } from './GenTool.jsx';
import { InlineCard } from './Cards.jsx';
import { Cost } from './Extras.jsx';

// The side of the screen in a study round (server/study.js). Two of the three versions live here:
//   FullBoard    everything from the start, one folded section per part of the plan, each with a one-line summary
//   MadePanel    starts empty; holds what the AI made, when asked or as you talk, newest first
// Opening a section or an earlier card is logged (game:ui), so the study can see what people used.

const STATUS = { open: 'Open', split: 'Split', leaning: 'Leaning', agreed: 'Decided' };

function summaryOf(g, row) {
  const f = g.task.fields.find((x) => x.id === row.id);
  if (row.status === 'agreed' && row.leaderName) return row.own?.length ? `${row.leaderName}, and ${row.own.length} going their own way` : row.leaderName;
  const picked = new Set(row.options.flatMap((o) => o.who || [])).size;
  if (row.personal) return picked ? `${picked} of ${g.players.length} have picked their way` : 'Each person picks their own way. Compare time and cost from your home.';
  const n = f?.options.length || 0;
  const what = f?.kind === 'place' ? `${n} places on a map` : f?.kind === 'time' ? `${n} times to mark` : `${n} options`;
  return picked ? `${what} · ${picked} of ${g.players.length} picked${row.leaderName ? ` · ${row.leaderName} leads` : ''}` : what;
}

export function FullBoard({ g, send, onAccept }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) => {
    const on = !open.has(id);
    const next = new Set(open); if (on) next.add(id); else next.delete(id);
    setOpen(next);
    send('game:ui', { action: on ? 'open' : 'close', target: id });
  };
  const set = g.panel.filter((f) => f.status === 'agreed').length;
  const humans = g.players.filter((p) => !p.isAI);
  const cost = g.board?.x?.cost;
  return (
    <div className="fboard">
      <div className="fboard-head">
        <div className="grow"><strong>The plan</strong><div className="small muted">{set} of {g.panel.length} decided · open a section to pick</div></div>
        {g.complete && !g.deal && <button className={`btn small ${g.me.accepted ? 'ghost' : ''}`} onClick={onAccept}>{g.me.accepted ? 'Accepted' : 'Accept the plan'}</button>}
      </div>
      <div className="fboard-progress" aria-hidden="true">{g.panel.map((f) => <i key={f.id} className={f.status} />)}</div>
      {g.complete && !g.deal && <div className="small muted">{humans.filter((p) => p.accepted).length} of {humans.length} have accepted.</div>}
      {g.panel.map((row) => {
        const on = open.has(row.id);
        return (
          <section key={row.id} className={`fsec ${on ? 'expanded' : ''} st-${row.status}`} id={`part-${row.id}`}>
            <button className="fsec-head" aria-expanded={on} onClick={() => toggle(row.id)}>
              <span className="fsec-text"><span className="fsec-name">{row.name}</span><span className="fsec-sum">{summaryOf(g, row)}</span></span>
              <span className={`fsec-state ${row.status}`}>{row.personal && row.status !== 'agreed' ? 'Yours' : STATUS[row.status]}</span>
              <svg className="fsec-caret" viewBox="0 0 12 12" width="14" height="14" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            {on && <div className="fsec-body"><PartWidget g={g} send={send} id={row.id} />{!row.personal && <FlexToggle g={g} send={send} id={row.id} />}</div>}
          </section>
        );
      })}
      {cost && (
        <section className={`fsec ${open.has('cost') ? 'expanded' : ''}`}>
          <button className="fsec-head" aria-expanded={open.has('cost')} onClick={() => toggle('cost')}>
            <span className="fsec-text"><span className="fsec-name">What it costs you</span><span className="fsec-sum">About ${Number(cost.total).toFixed(2)} for the plan so far</span></span>
            <svg className="fsec-caret" viewBox="0 0 12 12" width="14" height="14" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          {open.has('cost') && <div className="fsec-body"><Cost x={g.board.x} /></div>}
        </section>
      )}
    </div>
  );
}

// ---------- what the AI made ----------
const ITEM_KINDS = ['part', 'gen', 'map', 'booking', 'bill'];
// The things beside the chat, oldest first. Asking twice for the same part brings it back up: only the newest stays.
export function madeItems(g) {
  const out = [];
  for (const m of g.chat) {
    if (!ITEM_KINDS.includes(m.kind)) continue;
    const key = m.kind === 'part' ? `part:${m.field}` : m.kind === 'gen' ? `gen:${m.toolId}` : `${m.kind}:${m.id}`;
    const i = out.findIndex((x) => x.key === key);
    if (i >= 0) out.splice(i, 1);
    out.push({ key, m });
  }
  return out.map((x) => x.m);
}
export function itemLabel(g, m) {
  if (m.kind === 'part') return { k: 'Part of the plan', v: g.panel.find((f) => f.id === m.field)?.name || m.text };
  if (m.kind === 'gen') { const t = (g.tools || []).find((x) => x.id === m.toolId); return { k: t?.blocks?.[0]?.field ? 'Poll' : 'Made for the group', v: t?.title || m.text }; }
  return { k: { map: 'Map', booking: 'Booking', bill: 'Who owes what' }[m.kind] || 'Card', v: m.text };
}

export function PartCard({ g, send, field }) {
  const row = g.panel.find((f) => f.id === field);
  if (!row) return null;
  return (
    <section className={`pcard part-card ${row.status}`}>
      <div className="row between"><strong>{row.name}</strong><span className={`chip ${row.status === 'agreed' ? 'ok' : row.status === 'split' ? 'warn' : ''}`}>{row.status === 'agreed' ? row.leaderName : row.personal ? 'Yours to pick' : STATUS[row.status]}</span></div>
      <PartWidget g={g} send={send} id={field} />
      {!row.personal && <FlexToggle g={g} send={send} id={field} />}
    </section>
  );
}

export function ItemBody({ g, send, m }) {
  if (m.kind === 'part') return <PartCard g={g} send={send} field={m.field} />;
  if (m.kind === 'gen') { const t = (g.tools || []).find((x) => x.id === m.toolId); return t ? <GenTool t={t} g={g} send={send} /> : null; }
  return <InlineCard m={m} g={g} send={send} openBoard={() => {}} target={null} offset={g.clockOffset} />;
}

export function MadePanel({ g, send, onAccept, focusId, setFocusId, onMake }) {
  const items = madeItems(g);
  const latest = items.at(-1);
  const current = (focusId && items.find((m) => m.id === focusId)) || latest;
  const earlier = items.filter((m) => m !== current).reverse();
  const ui = g.study?.ui;
  const last = useRef(latest?.id);
  useEffect(() => { if (latest && latest.id !== last.current) { last.current = latest.id; if (focusId) setFocusId(null); } }, [latest?.id]); // something new comes to the top
  const pick = (m) => { setFocusId(m.id); send('game:ui', { action: 'bring_back', target: itemLabel(g, m).v }); };
  const set = g.panel.filter((f) => f.status === 'agreed').length;
  return (
    <div className="made">
      <div className="fboard-head">
        <div className="grow"><strong>{items.length ? 'Made in this chat' : 'Nothing here yet'}</strong><div className="small muted">{set} of {g.panel.length} parts of the plan decided</div></div>
        {g.complete && !g.deal && <button className={`btn small ${g.me.accepted ? 'ghost' : ''}`} onClick={onAccept}>{g.me.accepted ? 'Accepted' : 'Accept the plan'}</button>}
      </div>
      {!items.length && (ui === 'ask'
        ? <div className="made-empty"><p>Ask the AI for what you need, and it builds it here.</p><ul><li>@AI show the map</li><li>@AI make a poll for when</li><li>@AI compare the ways there</li></ul>{onMake && <button className="btn small ghost" onClick={onMake}>Describe something to make</button>}</div>
        : <div className="made-empty"><p>As you talk, the AI brings up what you need here: the places when you talk about where, a time grid when you talk about when, a poll when you disagree.</p></div>)}
      {current && <div className="made-current" key={current.id}><ItemBody g={g} send={send} m={current} /></div>}
      {earlier.length > 0 && <>
        <div className="label">Earlier</div>
        {earlier.map((m) => { const l = itemLabel(g, m); return (
          <button key={m.id} className="made-row" onClick={() => pick(m)}><span className="made-k">{l.k}</span><span className="made-v">{l.v}</span><span className="made-go">Open</span></button>
        ); })}
      </>}
    </div>
  );
}
