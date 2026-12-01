// What the AI makes when someone asks it something: lists, steps, tables, pros and cons, and places (real apartments,
// restaurants and so on) drawn as a map with numbered pins and a card for each. The same pieces show in the chat and
// on the side of the screen, and the AI can change a card it made when someone asks ("which is nearer?").
import React, { useState } from 'react';
import MapView from './MapView.jsx';

const CAMPUS = { lat: 32.8801, lng: -117.234, name: 'UC San Diego' };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'link'; } };
// the kinds of blocks that make an answer a card worth keeping on the side of the screen
// Anything the model wrote, as text: an item that came back as an object never reaches the page as one (React cannot
// draw an object, and one bad item would blank the whole screen).
export const asText = (x) => (x == null ? '' : typeof x === 'object' ? [x.name || x.title || x.label || x.q, x.price, x.detail || x.a].filter(Boolean).join(', ') || '' : String(x));
export const CARD_KINDS = ['places', 'table', 'list', 'steps', 'compare'];
export const cardBlocks = (m) => (m?.from === 'AI' && m.answer && !m.to ? (m.blocks || []).filter((b) => CARD_KINDS.includes(b.type)) : []);

// Real places: a map with numbered pins (the best ones highlighted) and a card for each, with a link to the source.
export function Places({ b }) {
  const [sel, setSel] = useState(null);
  const items = b.items.map((x, i) => ({ ...x, n: x.rank || i + 1 }));
  const pins = items.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
  const points = [{ lat: CAMPUS.lat, lng: CAMPUS.lng, kind: 'pickup', label: '', name: CAMPUS.name },
    ...pins.map((x) => ({ id: String(x.n), lat: x.lat, lng: x.lng, label: x.n, name: x.name, active: x.highlight || sel === x.n }))];
  const pick = pins.find((x) => x.n === sel);
  return (
    <div className="blk blk-places" role="group" aria-label={b.title}>
      {b.title && <div className="blk-title">{b.title}</div>}
      {b.legend && <div className="places-legend">{b.legend}</div>}
      {pins.length > 0 && <MapView points={points} height={190} line={pick ? [[CAMPUS.lat, CAMPUS.lng], [pick.lat, pick.lng]] : null} onPoint={(p) => setSel(Number(p.id) === sel ? null : Number(p.id))} className="places-map" />}
      {pins.length > 0 && <div className="tiny muted">Pins are numbered as in the list. The dot is UC San Diego. Tap a pin to see the way to campus.</div>}
      <ol className="places-list">
        {items.map((x) => (
          <li key={x.n + x.name} className={`place-item ${x.highlight ? 'hi' : ''} ${sel === x.n ? 'sel' : ''}`} onClick={() => setSel(sel === x.n ? null : x.n)}>
            <span className="place-n" aria-hidden="true">{x.n}</span>
            <div className="place-main">
              <div className="place-top"><strong>{x.name}</strong>{x.price && <span className="place-price">{x.price}</span>}</div>
              {x.address && <div className="tiny muted">{x.address}</div>}
              {x.detail && <div className="small">{x.detail}</div>}
              {x.note && <div className="place-note">{x.note}</div>}
              {x.url && <a className="place-link" href={x.url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>Open on {x.site || host(x.url)} ↗</a>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

// An answer the AI gave, as a card on the side of the screen.
export function AnswerCard({ m, g, send }) {
  return (
    <section className="ans-card" id={`ans-${m.id}`} aria-label={cardBlocks(m)[0]?.title || 'From the AI'}>
      <div className="ans-head"><span className="ans-k">From the AI</span>{m.version > 1 && <span className="ans-upd">Updated</span>}</div>
      <div className="small muted">{m.text}</div>
      {(m.blocks || []).map((bl, k) => <Block key={k} b={bl} g={g} send={send} />)}
    </section>
  );
}

// "@AI pros and cons": each option with its pros and cons, and a button to pick it.
export function Compare({ c, g, send }) {
  const find = (name) => {
    for (const f of g.task.fields) { if (c.field && f.id !== c.field) continue; const o = f.options.find((x) => x.name.toLowerCase() === name.toLowerCase()); if (o) return { f, o }; }
    return null;
  };
  return (
    <div className="compare" role="group" aria-label={c.title}>
      {c.items.map((x) => {
        const hit = find(x.name), opt = hit?.o, fid = hit?.f.id, mine = fid ? g.me.prefs[fid] : null;
        return (
          <div key={x.name} className="cmp-item">
            <div className="row between"><strong>{x.name}</strong>
              {opt && !g.deal && <button className={`btn small ${mine === opt.id ? '' : 'ghost'}`} aria-pressed={mine === opt.id} onClick={() => send('game:pick', { field: fid, option: mine === opt.id ? '' : opt.id })}>{mine === opt.id ? 'Picked' : 'Pick'}</button>}
            </div>
            {x.pros.map((t, i) => <div key={`p${i}`} className="cmp pro"><span aria-hidden="true">+</span><span className="sr-only">Pro: </span>{t}</div>)}
            {x.cons.map((t, i) => <div key={`c${i}`} className="cmp con"><span aria-hidden="true">−</span><span className="sr-only">Con: </span>{t}</div>)}
          </div>
        );
      })}
    </div>
  );
}

// One part of an @AI answer: a list, steps, a table, or pros and cons.
export function Block({ b, g, send }) {
  if (b.type === 'compare') return <Compare c={{ title: b.title || 'Pros and cons', items: b.items }} g={g} send={send} />;
  if (b.type === 'places') return <Places b={b} />;
  if (b.type === 'links') return (
    <div className="blk blk-links" role="group" aria-label="Sources">
      <div className="src-row">{b.items.map((x, i) => <a key={i} className="src-chip" href={x.url} target="_blank" rel="noreferrer noopener"><span className="src-host">{host(x.url)}</span><span className="src-title">{x.title}</span></a>)}</div>
    </div>
  );
  return (
    <div className={`blk blk-${b.type}`} role="group" aria-label={b.title || b.type}>
      {b.title && <div className="blk-title">{b.title}</div>}
      {b.type === 'list' && <ul>{b.items.map((x, i) => <li key={i}>{asText(x)}</li>)}</ul>}
      {b.type === 'links' && <ul className="links">{b.items.map((x, i) => <li key={i}><a href={x.url} target="_blank" rel="noreferrer noopener">{x.title}</a></li>)}</ul>}
      {b.type === 'steps' && <ol>{b.items.map((x, i) => <li key={i}>{asText(x)}</li>)}</ol>}
      {b.type === 'table' && (
        <div className="blk-scroll"><table>
          <thead><tr>{b.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => <tr key={i}>{b.columns.map((_, j) => <td key={j}>{asText(r[j])}</td>)}</tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}


// A poll's short timer: when it runs out the AI tells the group what people picked.
export function PollTimer({ t, g }) {
  const [now, setNow] = useState(Date.now());
  React.useEffect(() => { if (!t.sumAt) return undefined; const id = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(id); }, [t.sumAt]);
  if (!t.sumAt || g.deal) return null;
  const left = Math.max(0, Math.ceil((t.sumAt - (now + (g.clockOffset || 0))) / 1000));
  return <div className="poll-timer" role="status"><span className="dot-live" aria-hidden="true" />{left > 0 ? `The AI sums this up in ${left} s` : 'The AI is summing this up…'}</div>;
}
