// A tool the group made on the spot (server/genui.js): polls, rankings, time grids, sliders, sign-ups, orders, idea
// lists and cost splits, drawn from one spec. Anyone can answer, add an option, or switch a poll to another kind;
// "@AI ..." changes it in words.
import { PartPoll } from './StudyParts.jsx';
import { PollTimer } from './AnswerBlocks.jsx';
import React, { useState } from 'react';

const money = (n) => `$${(Math.round(n * 100) / 100).toFixed(n % 1 ? 2 : 0)}`;
const KINDS = [['choice', 'Poll'], ['rank', 'Ranking'], ['slots', 'Time grid'], ['claim', 'Sign-up']];
const NEXT = { undefined: 'yes', yes: 'maybe', maybe: 'no', no: undefined };

export function GenTool({ t, g, send, compact }) {
  const [menu, setMenu] = useState(false);
  if (t.blocks[0]?.field && g.study) return <PartPoll g={g} send={send} t={t} />; // a poll tied to one part of the lease
  const locked = t.closed || !!g.deal;
  const answer = (block, value) => send('game:tool-answer', { tool: t.id, block, value });
  const edit = (op, arg) => send('game:tool-edit', { tool: t.id, op, arg });
  const mineMade = t.by === g.me.name;
  const b0 = t.blocks[0];
  return (
    <div className={`card-ai gentool ${compact ? 'compact' : ''} ${t.refining ? (t.streaming ? 'streaming' : 'refining') : ''}`} id={compact ? undefined : `tool-${t.id}`} role="group" aria-label={compact ? `In the chat: ${t.title}` : t.title}>
      <div className="card-ai-body">
        <div className="row between" style={{ alignItems: 'flex-start', gap: 8 }}>
          <div className="grow"><strong className="ride-title">{t.title}</strong><div className="tiny muted">{t.refining ? (t.streaming ? 'The AI is writing this…' : 'The AI is fine-tuning this…') : b0.field ? `Made by ${t.by} · a vote here is your pick for the plan` : `Made by ${t.by}${t.closed ? ' · closed' : ''}`}</div></div>
          {!g.deal && !b0.field && <button className="linkbtn small" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? 'Done' : 'Change'}</button>}
        </div>
        {menu && (
          <div className="gen-menu">
            {b0.options && <div className="seg small-seg" role="radiogroup" aria-label="Kind of tool">{KINDS.map(([k, name]) => <button key={k} role="radio" aria-checked={b0.type === k} className={b0.type === k ? 'on' : ''} onClick={() => edit('retype', { block: 0, to: k })} disabled={k === 'rank' && b0.options.length < 2}>{name}</button>)}</div>}
            {b0.type === 'choice' && <label className="small"><input type="checkbox" checked={!!b0.multi} onChange={() => edit('multi', { block: 0 })} /> People can pick more than one</label>}
            {mineMade && <button className="btn ghost small" onClick={() => edit('close')}>{t.closed ? 'Reopen it' : 'Close it'}</button>}
            <span className="tiny muted">Or ask in words: "@AI make it a ranking", "@AI add a $40 option".</span>
          </div>
        )}
        {t.blocks.map((b, i) => (
          <div key={i} className="gen-block">
            {t.blocks.length > 1 && <div className="small"><strong>{b.label}</strong></div>}
            <Block b={b} bi={i} g={g} locked={locked} answer={answer} edit={edit} refining={t.refining} />
          </div>
        ))}
        {t.refining && t.streaming && <div className="gen-writing more" role="status"><span className="dot-live" aria-hidden="true" />Writing more…</div>}
        <PollTimer t={t} g={g} />
      </div>
    </div>
  );
}

function AddOption({ bi, edit, locked, n }) {
  const [v, setV] = useState('');
  if (locked || n >= 10) return null;
  return (
    <form className="gen-add" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { edit('add', { block: bi, label: v.trim() }); setV(''); } }}>
      <input value={v} onChange={(e) => setV(e.target.value)} maxLength={48} placeholder="Add an option" aria-label="Add an option" />
      <button className="btn small ghost" disabled={!v.trim()}>Add</button>
    </form>
  );
}

function Block({ b, bi, g, locked, answer, edit, refining }) {
  const answered = b.n;
  if (b.type === 'choice') {
    const mine = b.mine || [];
    const top = Math.max(1, ...b.options.map((o) => o.count));
    return (
      <div className="gen-opts">
        {b.options.length === 0 && (refining ? <div className="gen-writing" role="status"><span className="dot-live" aria-hidden="true" />The AI is writing the options...</div> : <div className="small muted">No options yet. Add the first one, or ask the AI to fill it in.</div>)}
        {b.options.map((o) => {
          const on = mine.includes(o.id);
          return (
            <button key={o.id} className={`gen-opt ${on ? 'on' : ''}`} disabled={locked} aria-pressed={on}
              onClick={() => answer(bi, b.multi ? (on ? mine.filter((x) => x !== o.id) : [...mine, o.id]) : on ? [] : [o.id])}>
              <span className="gen-bar" style={{ width: `${(o.count / top) * 100}%` }} aria-hidden="true" />
              <span className="gen-opt-label">{o.label}</span>
              <span className="gen-opt-n">{o.count > 0 ? o.count : ''}</span>
              {o.who.length > 0 && <span className="gen-opt-who">{o.who.join(', ')}</span>}
            </button>
          );
        })}
        {!b.field && <AddOption bi={bi} edit={edit} locked={locked} n={b.options.length} />}
        <div className="tiny muted">{answered} of {g.players.length} answered{b.multi ? ' · pick any' : ''}</div>
      </div>
    );
  }
  if (b.type === 'rank') {
    const mine = b.mine || [];
    const label = (id) => b.options.find((o) => o.id === id)?.label;
    const rest = b.options.filter((o) => !mine.includes(o.id));
    const move = (i, d) => { const x = [...mine]; const j = i + d; if (j < 0 || j >= x.length) return; [x[i], x[j]] = [x[j], x[i]]; answer(bi, x); };
    return (
      <div className="gen-rank">
        <div className="small"><strong>Your order</strong>{!mine.length && <span className="muted"> · tap the options below, best first</span>}</div>
        <ol className="rank-mine">{mine.map((id, i) => (
          <li key={id}><span className="grow">{label(id)}</span>
            {!locked && <><button className="qbtn" aria-label={`Move ${label(id)} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button className="qbtn" aria-label={`Move ${label(id)} down`} disabled={i === mine.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button className="qbtn" aria-label={`Take ${label(id)} out`} onClick={() => answer(bi, mine.filter((x) => x !== id))}>×</button></>}
          </li>
        ))}</ol>
        {!locked && rest.length > 0 && <div className="dish-palette">{rest.map((o) => <button key={o.id} className="dish-pick" onClick={() => answer(bi, [...mine, o.id])}>{o.label}</button>)}</div>}
        <AddOption bi={bi} edit={edit} locked={locked} n={b.options.length} />
        {answered > 0 && <div className="small">Group order: {b.options.filter((o) => o.score > 0).map((o, i) => <span key={o.id}>{i ? ' · ' : ''}<strong>{i + 1}.</strong> {o.label}</span>)}<span className="muted"> ({answered} ranked)</span></div>}
      </div>
    );
  }
  if (b.type === 'slots') {
    const mine = b.mine || {};
    const best = [...b.options].sort((x, y) => y.score - x.score)[0];
    return (
      <div className="gen-slots">
        {b.options.map((o) => (
          <div key={o.id} className="slot-row">
            <span className="grow">{o.label}{best && answered > 0 && o.id === best.id && o.score > 0 && <span className="chip ok" style={{ marginLeft: 6 }}>Best so far</span>}</span>
            <span className="tiny muted">{o.yes.length} yes{o.maybe.length ? `, ${o.maybe.length} maybe` : ''}{o.no.length ? `, ${o.no.length} no` : ''}</span>
            <button className={`cell mine slot-mark ${mine[o.id] || "blank"}`} disabled={locked} aria-label={`${o.label}: ${mine[o.id] || 'not marked'}. Tap to change`}
              onClick={() => { const v = { ...mine }; const n = NEXT[mine[o.id]]; if (n) v[o.id] = n; else delete v[o.id]; answer(bi, v); }}>{mine[o.id] ? mine[o.id][0].toUpperCase() + mine[o.id].slice(1) : '—'}</button>
          </div>
        ))}
        <AddOption bi={bi} edit={edit} locked={locked} n={b.options.length} />
        <div className="tiny muted">Tap: yes, then maybe, then no.</div>
      </div>
    );
  }
  if (b.type === 'scale') {
    const fmt = (v) => `${b.prefix || ''}${v}${b.unit ? ` ${b.unit}` : ''}`;
    const v = b.mine ?? Math.round((b.min + b.max) / 2 / b.step) * b.step;
    const pos = (x) => `${((x - b.min) / (b.max - b.min)) * 100}%`;
    return (
      <div className="gen-scale">
        <div className="scale-track" aria-hidden="true">{b.values.map((x, i) => <span key={i} className="scale-dot" style={{ left: pos(x.value) }} title={`${x.name}: ${fmt(x.value)}`}>{x.name[0]}</span>)}</div>
        <input type="range" min={b.min} max={b.max} step={b.step} value={v} disabled={locked} aria-label={b.label} onChange={(e) => answer(bi, +e.target.value)} />
        <div className="row between small"><span>{fmt(b.min)}</span><strong>{b.mine === null ? 'Slide to answer' : `You: ${fmt(b.mine)}`}</strong><span>{fmt(b.max)}</span></div>
        {answered > 0 && <div className="small">Middle answer: <strong>{fmt(b.median)}</strong> · lowest: {fmt(b.low)} <span className="muted">({answered} answered)</span></div>}
      </div>
    );
  }
  if (b.type === 'claim') {
    const mine = b.mine || [];
    return (
      <div className="gen-claim">
        {b.options.map((o) => {
          const on = mine.includes(o.id), full = !on && o.count >= (b.perItem || 1);
          return (
            <div key={o.id} className="claim-row">
              <span className="grow">{o.label}</span>
              <span className="small muted">{o.who.filter((w) => w !== g.me.name).join(', ')}</span>
              <button className={`btn small ${on ? '' : 'ghost'}`} disabled={locked || full} onClick={() => answer(bi, on ? mine.filter((x) => x !== o.id) : [...mine, o.id])}>{on ? 'Yours ✓' : full ? 'Taken' : 'I will'}</button>
            </div>
          );
        })}
        <AddOption bi={bi} edit={edit} locked={locked} n={b.options.length} />
        <div className="tiny muted">{b.options.filter((o) => o.count === 0).length ? `Nobody has: ${b.options.filter((o) => o.count === 0).map((o) => o.label).join(', ')}` : 'Everything is covered.'}</div>
      </div>
    );
  }
  if (b.type === 'tally') {
    const mine = b.mine || {};
    const set = (id, d) => { const v = { ...mine, [id]: Math.max(0, (mine[id] || 0) + d) }; if (!v[id]) delete v[id]; answer(bi, v); };
    return (
      <div className="snacks">
        {b.options.map((o) => (
          <div key={o.id} className="snack-row">
            <span className="grow">{o.label}{o.price ? <span className="muted small"> · {money(o.price)}</span> : null}<span className="muted small"> · group: {o.total}</span></span>
            {!locked && <button className="qbtn" aria-label={`One less ${o.label}`} disabled={!mine[o.id]} onClick={() => set(o.id, -1)}>−</button>}
            <span className="qty">{mine[o.id] || 0}</span>
            {!locked && <button className="qbtn" aria-label={`Add ${o.label}`} onClick={() => set(o.id, 1)}>+</button>}
          </div>
        ))}
        <AddOption bi={bi} edit={edit} locked={locked} n={b.options.length} />
        {b.cost > 0 && <div className="small">Group total: <strong>{money(b.cost)}</strong></div>}
      </div>
    );
  }
  if (b.type === 'text') return <TextBlock b={b} bi={bi} locked={locked} answer={answer} refining={refining} />;
  if (b.type === 'split') {
    const inn = !!b.mine;
    return (
      <div className="gen-split">
        <div className="row between"><span className="small">{b.total ? `${money(b.total)} for ${b.item}` : `Cost of ${b.item}`}</span>{b.share !== null && <strong>{money(b.share)} each</strong>}</div>
        <button className={`btn small ${inn ? '' : 'ghost'}`} disabled={locked} onClick={() => answer(bi, !inn)}>{inn ? 'I am in ✓' : 'Count me in'}</button>
        <div className="tiny muted">{b.in.length ? `In: ${b.in.join(', ')}` : 'Nobody is in yet.'}</div>
      </div>
    );
  }
  return null;
}

function TextBlock({ b, bi, locked, answer, refining }) {
  const [v, setV] = useState('');
  return (
    <div className="gen-text">
      {b.lines.length === 0 && (refining ? <div className="gen-writing" role="status"><span className="dot-live" aria-hidden="true" />The AI is writing this...</div> : <div className="small muted">Nothing yet.</div>)}
      <ul className="gen-lines">{b.lines.map((l, i) => <li key={i}><strong>{l.mine ? 'You' : l.name}:</strong> {l.text}</li>)}</ul>
      {!locked && <form className="gen-add" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { answer(bi, v.trim()); setV(''); } }}>
        <input value={v} onChange={(e) => setV(e.target.value)} maxLength={140} placeholder={b.placeholder} aria-label={b.label} />
        <button className="btn small ghost" disabled={!v.trim()}>Add</button>
      </form>}
    </div>
  );
}

// The "Make a tool" sheet: one line of words, or a kind to start from. Either way it shows up at once.
const STARTERS = [['Poll', 'make a poll'], ['Ranking', 'make a ranking'], ['When works', 'when works for everyone'], ['Budget', 'how much can everyone spend'],
  ['Who brings what', 'who brings what'], ['Order', 'make an order list'], ['Ideas', 'make a list of ideas'], ['Split a cost', 'split the cost']];
export function MakeSheet({ send, onClose, Sheet }) {
  const [v, setV] = useState('');
  const make = (text) => { send('game:tool-make', { text }); onClose(); };
  return (
    <Sheet title="Make something for the group" onClose={onClose}>
      <form className="stack" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (v.trim()) make(v.trim()); }}>
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} maxLength={300} aria-label="What should it be?" placeholder='e.g. "rank catan, codenames and mafia"' />
        <button className="btn block" disabled={!v.trim()}>Make it</button>
      </form>
      <div className="label">Or start from</div>
      <div className="dish-palette">{STARTERS.map(([name, text]) => <button key={name} className="dish-pick" onClick={() => make(text)}>{name}</button>)}</div>
      <p className="tiny muted" style={{ margin: 0 }}>It shows up in the chat right away. Everyone can answer, add options, or change what kind it is.</p>
    </Sheet>
  );
}
