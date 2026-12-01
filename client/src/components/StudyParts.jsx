import React, { useState } from 'react';
import MapView from './MapView.jsx';
import { PartWidget, FlexToggle } from './Board.jsx';
import { PollTimer } from './AnswerBlocks.jsx';

// The parts of the lease, drawn for what each one is (study rounds, server/study.js):
//   Area      a map and one tile per area: what a single costs there, the bus to campus, who wants it
//   Rooms     two small floor plans: shared bedrooms or a single each, with what each costs
//   Rent      a price track: each band is a choice, people sit on the band they picked, areas are marked by price
//   Lease     twelve months from each start date, with the summer months marked, so you see what you pay for
// Tap every option that works for you (as many as you like); tap again to take it back. Your pick for the plan becomes
// the one of those that works for the most people, so being flexible helps the group meet. Faces show who each option
// works for.

const money = (x) => `$${Math.round(x).toLocaleString()}`;
const AREA = { utc: 'UTC', pb: 'Pacific Beach', clairemont: 'Clairemont' };

export function Faces({ g, codes = [], max = 4, size = 22 }) {
  if (!codes.length) return null;
  const people = codes.map((c) => g.players.find((p) => p.pcode === c)).filter(Boolean);
  const names = people.map((p) => (p.isYou ? 'you' : p.name)).join(', ');
  return (
    <span className="faces" role="img" aria-label={`Picked by ${names}`} title={names}>
      {people.slice(0, max).map((p) => <span key={p.pcode} className={`pface ${p.isAI ? 'ai' : ''} ${p.isYou ? 'you' : ''}`} style={{ width: size, height: size, background: p.isAI ? undefined : p.color }}>{p.isAI ? 'AI' : p.name.slice(0, 1).toUpperCase()}</span>)}
      {people.length > max && <span className="pface more" style={{ width: size, height: size }}>+{people.length - max}</span>}
    </span>
  );
}

// Who an option works for: everyone whose pick it is or who marked it.
const worksCodes = (g, id, oid) => (g.board?.avail?.[id]?.rows || []).filter((r) => r.marks?.[oid] === 'yes').map((r) => r.pcode);
const codesFor = (row, oid, g) => (g ? worksCodes(g, row?.id, oid) : row?.options.find((o) => o.option === oid)?.codes || []);
const useWorks = (g, send, id) => {
  const rows = g.board?.avail?.[id]?.rows;
  const mineRow = rows?.find((r) => r.you);
  const on = (oid) => (mineRow ? mineRow.marks?.[oid] === 'yes' : g.me.prefs[id] === oid);
  const toggle = (oid) => (rows ? send('game:avail', { field: id, option: oid, value: on(oid) ? '' : 'yes' }) : send('game:pick', { field: id, option: g.me.prefs[id] === oid ? '' : oid }));
  return [on, toggle];
};
export function WorksCount({ g, id, oid }) {
  const n = worksCodes(g, id, oid).length;
  return n ? <span className="works-n">works for {n} of {g.players.length}</span> : null;
}
function Warn({ row, oid }) {
  const no = row?.blocked?.[oid] || [];
  return no.length ? <span className="sp-warn">Does not work for {no.join(', ')}</span> : null;
}
function listingsOf(g) { return g.board?.x?.listings?.items || []; }
function cheapest(g, area, rooms) {
  const xs = listingsOf(g).filter((l) => !area || l.area === area).map((l) => l.rent / (rooms === 'shared' ? l.beds * 2 : l.beds));
  return xs.length ? Math.min(...xs) : null;
}

// ---------- area ----------
function AreaPart({ g, send, id }) {
  const row = g.panel.find((f) => f.id === id), f = g.task.fields.find((x) => x.id === id);
  const [on, pick] = useWorks(g, send, id);
  const places = g.board?.places || [];
  const pts = [{ ...(g.board?.origin || {}), kind: 'pickup' }, ...places.map((p, i) => ({ ...p, kind: 'place', label: i + 1, active: on(p.id) }))];
  const bus = (a) => { const xs = listingsOf(g).filter((l) => l.area === a); return xs.length ? Math.min(...xs.map((l) => l.min)) : null; };
  return (
    <div className="sp">
      {places.length > 0 && <MapView points={pts} height={168} interactive onPoint={(p) => p.id && !g.deal && pick(p.id)} className="sp-map" />}
      <div className="area-tiles">
        {f.options.map((o, i) => {
          const single = cheapest(g, o.id, 'singles'), shared = cheapest(g, o.id, 'shared'), b = bus(o.id), yes = on(o.id);
          return (
            <button key={o.id} className={`area-tile ${yes ? 'on' : ''} ${row?.leader === o.id ? 'lead' : ''}`} aria-pressed={yes} disabled={!!g.deal} onClick={() => pick(o.id)}>
              <span className="at-top"><span className="at-n">{i + 1}</span><span className="at-name">{AREA[o.id] || o.name}</span><span className={`tick ${yes ? 'on' : ''}`} aria-hidden="true">{yes ? '✓' : ''}</span></span>
              <span className="at-facts">
                {single !== null && <span><strong>{money(single)}</strong> a single</span>}
                {shared !== null && <span><strong>{money(shared)}</strong> shared</span>}
                {b !== null && <span><strong>{b} min</strong> bus to campus</span>}
              </span>
              <span className="at-foot"><Faces g={g} codes={codesFor(row, o.id, g)} /><WorksCount g={g} id={id} oid={o.id} /><Warn row={row} oid={o.id} /></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------- rooms ----------
const PLAN = {
  shared: (
    <svg viewBox="0 0 120 72" aria-hidden="true"><rect x="3" y="3" width="114" height="66" rx="6" className="fp-wall" />
      <rect x="16" y="14" width="26" height="40" rx="4" className="fp-bed" /><rect x="20" y="17" width="18" height="8" rx="3" className="fp-pillow" />
      <rect x="78" y="14" width="26" height="40" rx="4" className="fp-bed" /><rect x="82" y="17" width="18" height="8" rx="3" className="fp-pillow" />
      <path d="M52 69v-9h16v9" className="fp-door" /></svg>
  ),
  singles: (
    <svg viewBox="0 0 120 72" aria-hidden="true"><rect x="3" y="3" width="114" height="66" rx="6" className="fp-wall" /><path d="M60 3v24M60 45v24" className="fp-wall-in" />
      <rect x="16" y="14" width="26" height="40" rx="4" className="fp-bed" /><rect x="20" y="17" width="18" height="8" rx="3" className="fp-pillow" />
      <rect x="78" y="14" width="26" height="40" rx="4" className="fp-bed" /><rect x="82" y="17" width="18" height="8" rx="3" className="fp-pillow" />
      <path d="M22 69v-9h14v9M84 69v-9h14v9" className="fp-door" /></svg>
  )
};
function RoomsPart({ g, send, id }) {
  const row = g.panel.find((f) => f.id === id), f = g.task.fields.find((x) => x.id === id);
  const [on, pick] = useWorks(g, send, id);
  const area = g.me.prefs.area || g.panel.find((x) => x.id === 'area')?.leader || null;
  return (
    <div className="room-tiles">
      {f.options.map((o) => {
        const yes = on(o.id), c = cheapest(g, area, o.id);
        return (
          <button key={o.id} className={`room-tile ${yes ? 'on' : ''}`} aria-pressed={yes} disabled={!!g.deal} onClick={() => pick(o.id)}>
            <span className={`tick corner ${yes ? 'on' : ''}`} aria-hidden="true">{yes ? '✓' : ''}</span>
            <span className="rt-plan">{PLAN[o.id] || null}</span>
            <span className="rt-name">{o.name}</span>
            {c !== null && <span className="rt-price">from <strong>{money(c)}</strong> each{area ? ` in ${AREA[area]}` : ''}</span>}
            <span className="at-foot"><Faces g={g} codes={codesFor(row, o.id, g)} /><WorksCount g={g} id={id} oid={o.id} /><Warn row={row} oid={o.id} /></span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- rent ----------
const BANDS = { r900: [600, 900], r1300: [900, 1300], r1600: [1300, 1800] };
function RentPart({ g, send, id }) {
  const row = g.panel.find((f) => f.id === id), f = g.task.fields.find((x) => x.id === id);
  const [on, pick] = useWorks(g, send, id);
  const opts = f.options.filter((o) => BANDS[o.id]);
  const at = (v) => { // a price to a spot on the track: each band is one third of it
    const i = opts.findIndex((o) => v <= BANDS[o.id][1]); const k = i < 0 ? opts.length - 1 : i; const [lo, hi] = BANDS[opts[k].id];
    return ((k + Math.max(0, Math.min(1, (v - lo) / (hi - lo)))) / opts.length) * 100;
  };
  const rooms = g.me.prefs.rooms || g.panel.find((x) => x.id === 'rooms')?.leader || 'singles';
  const marks = Object.keys(AREA).map((a) => ({ a, v: cheapest(g, a, rooms) })).filter((x) => x.v !== null);
  return (
    <div className="rent">
      <div className="rent-track" role="group" aria-label={f.name}>
        {opts.map((o) => {
          const yes = on(o.id);
          return (
            <button key={o.id} className={`rent-band ${yes ? 'on' : ''} ${row?.leader === o.id ? 'lead' : ''}`} aria-pressed={yes} disabled={!!g.deal} onClick={() => pick(o.id)}>
              <span className="rb-faces"><Faces g={g} codes={codesFor(row, o.id, g)} size={20} /></span>
              <span className="rb-bar" />
              <span className="rb-name">{yes && '✓ '}{o.name}</span>
              <Warn row={row} oid={o.id} />
            </button>
          );
        })}
        <div className="rent-marks" aria-hidden="true">{marks.map((m) => <span key={m.a} className="rent-mark" style={{ left: `${at(m.v)}%` }}><i />{AREA[m.a]} {money(m.v)}</span>)}</div>
      </div>
      <div className="tiny muted">Pins show the cheapest {rooms === 'shared' ? 'shared room' : 'single'} in each area, a month.</div>
    </div>
  );
}

// ---------- lease ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const START = { june: 5, sept: 8 };
function LeasePart({ g, send, id }) {
  const row = g.panel.find((f) => f.id === id), f = g.task.fields.find((x) => x.id === id);
  const [on, pick] = useWorks(g, send, id);
  return (
    <div className="lease">
      {f.options.map((o) => {
        const s = START[o.id] ?? 0, yes = on(o.id);
        return (
          <button key={o.id} className={`lease-row ${yes ? 'on' : ''}`} aria-pressed={yes} disabled={!!g.deal} onClick={() => pick(o.id)}>
            <span className="lr-top"><span className={`tick ${yes ? 'on' : ''}`} aria-hidden="true">{yes ? '✓' : ''}</span><span className="lr-name grow">Starts {o.name}</span><Faces g={g} codes={codesFor(row, o.id, g)} size={20} /></span>
            <span className="lr-months" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => { const m = (s + i) % 12; return <i key={i} className={m >= 5 && m <= 7 ? 'summer' : ''}>{MONTHS[m][0]}</i>; })}</span>
            <span className="lr-note">{o.id === 'june' ? 'You pay rent over the summer.' : o.id === 'sept' ? 'You need somewhere else to live until September.' : ''}</span>
            <Warn row={row} oid={o.id} />
          </button>
        );
      })}
      <div className="tiny muted"><span className="lease-key" /> Summer months</div>
    </div>
  );
}

// ---------- any other part (the practice round): one tile per option ----------
function GenericPart({ g, send, id }) {
  const row = g.panel.find((f) => f.id === id), f = g.task.fields.find((x) => x.id === id);
  const [on, pick] = useWorks(g, send, id);
  return (
    <div className="gen-tiles">
      {f.options.map((o) => {
        const yes = on(o.id);
        return (
          <button key={o.id} className={`gen-tile ${yes ? 'on' : ''}`} aria-pressed={yes} disabled={!!g.deal} onClick={() => pick(o.id)}>
            <span className="at-top"><span className={`tick ${yes ? 'on' : ''}`} aria-hidden="true">{yes ? '✓' : ''}</span><span className="at-name">{o.name}</span></span>
            <span className="at-foot"><Faces g={g} codes={codesFor(row, o.id, g)} size={20} /><WorksCount g={g} id={id} oid={o.id} /><Warn row={row} oid={o.id} /></span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- the light version, for a card inside the chat on a phone: one chip per option ----------
export function ChipPart({ g, send, id }) {
  const f = g.task.fields.find((x) => x.id === id);
  const [on, pick] = useWorks(g, send, id);
  if (!f) return null;
  return (
    <div className="chip-part" role="group" aria-label={`${f.name}: tick every option that works for you`}>
      {f.options.map((o) => { const yes = on(o.id), n = worksCodes(g, id, o.id).length; return (
        <button key={o.id} className={`cpick ${yes ? 'on' : ''}`} aria-pressed={yes} disabled={!!g.deal} onClick={() => pick(o.id)}>
          <span className={`tick ${yes ? 'on' : ''}`} aria-hidden="true">{yes ? '✓' : ''}</span><span className="cpick-name">{AREA[o.id] && id === 'area' ? AREA[o.id] : o.name}</span>{n > 0 && <span className="cpick-n">{n}</span>}
        </button>
      ); })}
    </div>
  );
}

const PARTS = { area: AreaPart, rooms: RoomsPart, rent: RentPart, lease: LeasePart };
export function StudyPart({ g, send, id }) {
  const P = (g.task.id === 'housing' && PARTS[id]) || (g.study ? GenericPart : null);
  const row = g.panel.find((f) => f.id === id);
  return (
    <div className="stack" style={{ gap: 10 }}>
      {P && <div className="multi-hint">Tap every option that works for you. You can pick more than one.</div>}
      {P ? <P g={g} send={send} id={id} /> : <PartWidget g={g} send={send} id={id} />}
      {row && !row.personal && <FlexToggle g={g} send={send} id={id} />}
    </div>
  );
}

// ---------- a poll tied to one part of the lease ----------
export function PartPoll({ g, send, t }) {
  const b = t.blocks[0];
  const top = Math.max(1, ...b.options.map((o) => o.count));
  const mine = b.mine || [];
  const codes = (names) => names.map((n) => g.players.find((p) => p.name === n || (n === 'you' && p.isYou))?.pcode).filter(Boolean);
  return (
    <section className="ppoll" aria-label={t.title}>
      <div className="ppoll-head"><span className="ppoll-k">Poll</span><strong>{t.title}</strong><span className="tiny muted">by {t.by} · {b.multi ? 'tick every one that works for you' : 'your vote is your pick for the lease'}</span></div>
      {b.options.map((o) => {
        const on = mine.includes(o.id);
        return (
          <button key={o.id} className={`ppoll-opt ${on ? 'on' : ''}`} aria-pressed={on} disabled={!!g.deal || t.closed} onClick={() => send('game:tool-answer', { tool: t.id, block: 0, value: b.multi ? (on ? mine.filter((x) => x !== o.id) : [...mine, o.id]) : on ? [] : [o.id] })}>
            <span className="ppoll-bar" style={{ width: `${(o.count / top) * 100}%` }} aria-hidden="true" />
            <span className="ppoll-label">{o.label}</span>
            <Faces g={g} codes={codes(o.who)} size={20} />
            <span className="ppoll-n">{o.count || ''}</span>
          </button>
        );
      })}
      <div className="tiny muted">{b.n} of {g.players.length} answered{b.multi ? ' · pick as many as work' : ''}</div>
      <PollTimer t={t} g={g} />
    </section>
  );
}

// ---------- signing ----------
// The lease is signed when every part is agreed and everyone taps Sign (the same as Accept the plan).
export function Signatures({ g, onAccept }) {
  const humans = g.players.filter((p) => !p.isAI);
  const ready = g.complete && !g.deal;
  return (
    <section className={`sign ${ready ? 'ready' : ''}`} aria-label="Signatures">
      <div className="sign-head"><strong>{g.deal ? 'Signed' : ready ? 'Ready to sign' : 'Signatures'}</strong><span className="tiny muted">{ready ? 'Every part is agreed. Sign if it works for you.' : g.deal ? 'Everyone signed.' : 'You can sign once every part is agreed.'}</span></div>
      <div className="sign-lines">
        {humans.map((p) => (
          <div key={p.pcode} className="sign-line">
            <span className={`sign-ink ${p.accepted || g.deal ? 'on' : ''}`}>{p.accepted || g.deal ? p.name : ''}</span>
            <span className="sign-name">{p.isYou ? `${p.name} (you)` : p.name}</span>
          </div>
        ))}
      </div>
      {ready && <button className={`btn small ${g.me.accepted ? 'ghost' : ''}`} onClick={onAccept}>{g.me.accepted ? 'Take back my signature' : 'Sign the lease'}</button>}
    </section>
  );
}
