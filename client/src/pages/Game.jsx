import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, emit, getSocket, msToClock, mmss, useCountdown, useSocketEvent } from '../lib.js';
import TopBar from '../components/Brand.jsx';
import { PlanCard, InlineCard, IdeaCard } from '../components/Cards.jsx';
import { MakeSheet } from '../components/GenTool.jsx';
import { FullBoard, MadePanel, PartCard, PracticeSteps, madeItems } from '../components/StudyBoard.jsx';
import PlanBoard, { Options, PartWidget, CalendarLinks, FlexToggle } from '../components/Board.jsx';
import { emit as emitAck } from '../lib.js';

// The flow is three steps: Briefing (your table fills while you read the task and your private limit),
// Chat (no timer; the plan locks when everyone accepts it), and Results.
const STATUS = { open: 'Open', split: 'Undecided', leaning: 'Leaning', agreed: 'Most agree' };
// Buttons under an AI message that lead to the part of the board it changed.
const BOARD_LINKS = { tasks: ['part-tasks', 'See the to-do list'], bring: ['part-bring', 'See who brings what'], agreements: ['part-agreements', 'See the agreements'], weather: ['part-weather', 'See the forecast'], day: ['part-day', 'See the day'], hours: ['part-hours', 'See opening hours'], cost: ['part-x-cost', 'See the cost'], study: ['part-x-study', 'See the flashcards'] };
// "Kai: Bus or trolley": who goes their own way for a part where people may differ (Getting there).
const ownText = (own) => (own.length > 2 ? `${own.length} go their own way` : own.map((x) => `${x.name}: ${x.optionName}`).join(', '));
// What a person knows about their own situation (fine to share), and what everyone knows about the scenario.
function AboutYou({ g }) {
  if (!g.me.facts?.length) return null;
  return (
    <div className="about-you">
      {g.me.facts.map((f, i) => <div key={i} className="fact"><span className="fact-k">{f.label}</span><span>{f.text}{f.private && <span className="fact-note"> Part of your private limit.</span>}</span></div>)}
    </div>
  );
}
const GoodToKnow = ({ g }) => (g.task.info?.length ? <ul className="good-to-know">{g.task.info.map((t, i) => <li key={i}>{t}</li>)}</ul> : null);
const OwnLine = ({ own }) => (own?.length ? <span className="own-line">{own.map((x) => `${x.name}: ${x.optionName}`).join(' · ')}</span> : null);

// ---------- phone viewport ----------
// The chat screen is pinned to the visual viewport: the part of the screen above the on-screen keyboard.
// iOS keeps 100dvh at full height when the keyboard opens and scrolls the page instead, which hid the chat.
// Returns true while the keyboard is open, so the screen can fold away everything but the messages.
function usePhoneViewport(active) {
  const [keyboard, setKeyboard] = useState(false);
  useLayoutEffect(() => {
    if (!active) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    let full = window.innerHeight, width = window.innerWidth;
    const set = () => {
      const h = vv ? vv.height : window.innerHeight;
      // turning the phone changes the width: start over, so a short landscape screen is not taken for a keyboard
      if (window.innerWidth !== width) { width = window.innerWidth; full = window.innerHeight; }
      full = Math.max(full, window.innerHeight);
      root.style.setProperty('--vv-h', `${h}px`);
      root.style.setProperty('--vv-top', `${vv ? vv.offsetTop : 0}px`);
      const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
      setKeyboard(typing && h < full - 120);
    };
    document.addEventListener('focusin', set); document.addEventListener('focusout', set);
    set();
    root.classList.add('app-locked');
    vv?.addEventListener('resize', set); vv?.addEventListener('scroll', set); window.addEventListener('resize', set);
    return () => {
      vv?.removeEventListener('resize', set); vv?.removeEventListener('scroll', set); window.removeEventListener('resize', set);
      document.removeEventListener('focusin', set); document.removeEventListener('focusout', set);
      root.classList.remove('app-locked');
    };
  }, [active]);
  return keyboard;
}

// True while the connection to the server is up. A short drop (under 1.5 seconds) is not shown.
function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const s = getSocket(); let t = null;
    const up = () => { clearTimeout(t); setOnline(true); };
    const down = () => { clearTimeout(t); t = setTimeout(() => setOnline(false), 1500); };
    s.on('connect', up); s.on('disconnect', down);
    if (!s.connected) down();
    return () => { clearTimeout(t); s.off('connect', up); s.off('disconnect', down); };
  }, []);
  return online;
}
// A wide screen shows the plan board beside the chat; a phone opens it as a sheet.
function useWide() {
  const q = '(min-width: 1000px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => setWide(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return wide;
}
const Offline = () => <div className="offline" role="status">Connection lost. Reconnecting...</div>;

// ---------- page ----------
export default function Game() {
  const { id } = useParams();
  const [g, setG] = useState(null);
  const [error, setError] = useState('');
  const [typing, setTyping] = useState({}); // pcode -> { name, until }
  const nav = useNavigate();
  useSocketEvent('game:state', useCallback((s) => { if (s.id === id) setG({ ...s, clockOffset: s.serverNow - Date.now() }); }, [id]));
  // the next round of a study starts at a new table
  useSocketEvent('game:start', useCallback(({ sessionId }) => { if (sessionId && sessionId !== id) nav(`/play/${sessionId}`); }, [id, nav]));
  useSocketEvent('game:typing', useCallback((t) => { if (t.sessionId === id) setTyping((x) => ({ ...x, [t.pcode]: { name: t.name, until: Date.now() + 3500 } })); }, [id]));
  useEffect(() => {
    const join = () => emit('game:join', { sessionId: id }).then((r) => r.error && setError(r.error));
    join();
    const s = getSocket(); s.on('connect', join);
    const t = setInterval(() => setTyping((x) => { const now = Date.now(); const y = Object.fromEntries(Object.entries(x).filter(([, v]) => v.until > now)); return Object.keys(y).length === Object.keys(x).length ? x : y; }), 1000);
    return () => { s.off('connect', join); clearInterval(t); };
  }, [id]);
  // a person stops "typing" as soon as their message arrives
  const lastMsg = g?.chat[g.chat.length - 1];
  useEffect(() => { if (lastMsg && typing[lastMsg.from]) setTyping((x) => { const y = { ...x }; delete y[lastMsg.from]; return y; }); }, [lastMsg?.id]);
  const left = useCountdown(g?.stageEndsAt, g?.serverNow);
  const keyboard = usePhoneViewport(!!g && g.stage === 'chat');
  const online = useOnline();

  if (error) return <div className="wrap stack"><TopBar back /><div className="error">{error}</div><Link className="btn" to="/">Back home</Link></div>;
  if (!g) return <div className="wrap center-screen"><div className="spinner" aria-hidden="true" /><p className="muted">Joining your table...</p></div>;
  const send = (ev, extra) => getSocket().emit(ev, { sessionId: id, ...extra });

  if (g.stage === 'chat') return <ChatScreen g={g} send={send} keyboard={keyboard} online={online} typers={[...(g.aiThinking ? ['The AI'] : []), ...Object.values(typing).map((t) => t.name)]} />;
  if (g.stage === 'done') return g.study ? <StudyDone g={g} /> : <Results g={g} />;
  return <>{!online && <Offline />}<Briefing g={g} send={send} left={left} /></>;
}

// ---------- shared pieces ----------
function Sheet({ title, onClose, children }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head"><strong>{title}</strong><button className="btn ghost small" onClick={onClose}>Close</button></div>
        <div className="sheet-body stack">{children}</div>
      </div>
    </div>
  );
}

function Avatar({ p, size }) {
  return <span className={`avatar ${p.isAI ? 'ai' : ''}`} style={{ background: p.isAI ? undefined : p.color, width: size, height: size }} aria-hidden="true">{p.isAI ? 'AI' : p.name.slice(0, 1).toUpperCase()}</span>;
}

const AI_HELP = {
  listen: 'The AI reads the chat, keeps the plan above it up to date, and adds a map or a price when it helps. It never votes.',
  ask: 'The AI at this table stays quiet unless you ask it. Turn on the AI button next to the message box, or start a message with @AI. It never votes.'
};

// In a study round, how the side of the screen works (study.js).
const SIDE_LINE = {
  board: 'everything you need is on the plan board from the start (beside the chat on a laptop, behind the Plan board button on a phone).',
  ask: 'there are no cards at the start, and the AI builds what you ask for.',
  auto: 'there are no cards at the start, and the AI brings up what you need as you talk.'
};
const HOW_FIRST = {
  board: ['Talk it through, or tap.', 'Say what you want, or open a section of the board and tap your pick. Everything is already there.'],
  ask: ['Talk it through, and ask for what you need.', 'When you want the map, the rent or a poll, ask: write "@AI show the map", "@AI make a poll for the rent", or tap + and describe it.'],
  auto: ['Talk it through.', 'Cards are made on the spot: ask for one ("@AI show the map", or tap +), or the AI makes one when it sees you need it. Tick what works for you in them.']
};

// ---------- step 1: briefing ----------
// Three short screens while the table fills: the task, your private limit (keep it, swap it, or write your own),
// and how the chat works. Then Ready.
function Briefing({ g, send, left }) {
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [writing, setWriting] = useState(false);
  const [own, setOwn] = useState('');
  const humans = g.players.filter((p) => !p.isAI);
  const forming = g.stage === 'forming';
  const empty = forming ? Math.max(0, g.target - humans.length) : 0;
  const l = g.me.limit;
  const ui = g.study?.ui;
  const steps = 3;
  const status = forming ? `${humans.length} of ${g.target} here` : `Chat opens in ${mmss(left)}`;
  const head = (title, n) => (
    <header className="lobby-head">
      <div>
        <div className="label">{g.study ? roundLabel(g.study) : g.kind === 'class' ? `Table ${g.number}` : 'Your table'}{n ? ` · Step ${n} of ${steps}` : ''}</div>
        <h1 style={{ margin: '2px 0 0' }}>{title}</h1>
      </div>
      <div className={`status-pill ${forming ? '' : 'go'}`} role="status">{status}</div>
    </header>
  );
  const dots = <div className="steps" aria-hidden="true">{Array.from({ length: steps }, (_, i) => <i key={i} className={i <= step ? 'on' : ''} />)}</div>;
  const howStep = 2;
  const structureCard = g.study && (
    <section className="structure-card" aria-label="How the AI works this round">
      <span className="label">This round: {g.study.structure.name}{g.study.round > 0 ? `, AI ${g.study.structure.style === 'active' ? 'active' : 'quiet'}` : ''}</span>
      <span>{g.study.structure.blurb}</span>
      {g.study.round > 1 && <span className="small muted">Same you, same group, same kind of plan. New details, and a new private limit of the same kind as before.</span>}
    </section>
  );

  if (g.me.ready) {
    const readyN = humans.filter((p) => p.ready).length;
    return (
      <div className="wrap stack page">
        {head('You are ready')}
        <section className={`status-card ${forming ? '' : 'go'}`} aria-live="polite">
          <strong>{forming ? (empty ? `Waiting for ${empty} more ${empty === 1 ? 'person' : 'people'}` : 'Your table is full') : `${readyN} of ${humans.length} people are ready`}</strong>
          <span className="small">{forming ? (g.autoStart ? 'The chat opens as soon as your table is full and everyone is ready. Your host can also start it.' : 'Your host will start the table soon.') : `The chat opens when everyone is ready, or in ${mmss(left)} at the latest.`}</span>
        </section>
        <section className="card stack" style={{ gap: 8 }} aria-label="People at this table">
          <span className="label">At this table</span>
          {g.players.map((p) => (
            <div key={p.pcode} className="seat">
              <Avatar p={p} /><span className="grow">{p.name}{p.isYou ? ' (you)' : ''}</span>
              {p.isAI ? <span className="chip ai">AI player</span> : <span className={`chip ${p.ready ? 'ok' : ''}`}>{p.ready ? 'Ready' : 'Reading'}</span>}
            </div>
          ))}
          {Array.from({ length: empty }, (_, i) => <div key={i} className="seat empty"><span className="avatar empty" aria-hidden="true" /><span className="muted">Waiting for someone to join</span></div>)}
        </section>
        <section className="card stack" style={{ gap: 6 }}>
          <span className="label">Your task</span><span>{g.task.prompt}</span>
          {g.me.facts?.length > 0 && <><span className="label" style={{ marginTop: 6 }}>About you</span><AboutYou g={g} /></>}
          <span className="label limit-label" style={{ marginTop: 6 }}>Your private limit</span><strong>{l.text}</strong>
        </section>
        {forming && <button className="linkbtn center" onClick={async () => { await emit('table:leave', { sessionId: g.id }); nav('/'); }}>Leave this table</button>}
      </div>
    );
  }

  return (
    <div className="wrap stack page">
      {step === 0 && <>
        {head(g.task.title, 1)}
        {dots}
        {structureCard}
        <section className="card stack" style={{ gap: 10 }}>
          <p style={{ margin: 0, fontSize: 16.5 }}>{g.task.prompt}</p>
          <span className="label">Along the way you will settle</span>
          <div className="small">{g.task.fields.map((f) => f.name).join(', ')}. One person starts the chat; {ui ? SIDE_LINE[ui] : 'the plan board fills in as you talk.'}</div>
          {g.me.home && <><span className="label">Where you start from</span><div className="small">For this game you live in <strong>{g.me.home}</strong>. The plan board shows how long each way of getting there takes from your home, and what it costs.</div></>}
          {g.task.info?.length > 0 && <><span className="label">Good to know</span><GoodToKnow g={g} /></>}
        </section>
        <div className="sticky-foot"><button className="btn block" onClick={() => setStep(1)}>{g.study?.round > 1 ? 'Next: your new private limit' : 'Next: your private limit'}</button></div>
      </>}

      {step === 1 && <>
        {head('You in this scenario', 2)}
        {dots}
        {g.me.facts?.length > 0 && <section className="card stack" style={{ gap: 8 }}>
          <div className="row between"><span className="label">About you</span><span className="chip">Fine to share</span></div>
          <AboutYou g={g} />
          <p className="small muted" style={{ margin: 0 }}>Use these when people ask. You can see them again under Task.</p>
        </section>}
        <section className="limit-card">
          <div className="row between"><span className="label limit-label">{l.custom ? 'You wrote this one' : 'Yours for this chat'}</span><span className="chip">Only you can see this</span></div>
          <div className="limit-body">{l.text}</div>
          <p className="small muted" style={{ margin: 0 }}>The plan your group makes should work with this. Nobody else sees it unless you decide to share it during the chat.</p>
        </section>
        {g.study ? null : writing ? (
          <section className="card stack">
            <label className="field">Write your own limit
              <textarea value={own} maxLength={140} autoFocus onChange={(e) => setOwn(e.target.value)} placeholder="Write it the way you would say it. For example: I need to be home by 9 pm." />
            </label>
            <div className="row"><button className="btn grow" disabled={own.trim().length < 8} onClick={() => { send('game:limit', { action: 'own', text: own }); setWriting(false); }}>Use this limit</button><button className="btn ghost" onClick={() => setWriting(false)}>Cancel</button></div>
          </section>
        ) : (
          <div className="row wrap-row">
            {l.canSwap && <button className="btn ghost grow" onClick={() => send('game:limit', { action: 'swap' })}>{l.custom ? 'Go back to the one I was given' : 'Give me a different one'}</button>}
            <button className="btn ghost grow" onClick={() => { setOwn(l.custom ? l.text : ''); setWriting(true); }}>Write my own</button>
          </div>
        )}
        {!writing && <div className="sticky-foot stack" style={{ gap: 4 }}>
          <button className="btn block" onClick={() => setStep(2)}>{g.study ? 'Next' : l.custom ? 'Keep my own limit' : 'Keep this limit'}</button>
          <button className="linkbtn center" onClick={() => setStep(0)}>Back</button>
        </div>}
      </>}

      {step === howStep && <>
        {head('How the chat works', howStep + 1)}
        {dots}
        <section className="card stack how">
          <div className="how-row"><span className="how-n">1</span>{ui ? <span><strong>{HOW_FIRST[ui][0]}</strong> {HOW_FIRST[ui][1]}</span> : <span><strong>Talk it through, or tap.</strong> Say what you want, or tap a part of the plan above the chat. Fine with more than one option? Say so ("Friday or Saturday works", "I am flexible"), or mark them on the board.</span>}</div>
          <div className="how-row"><span className="how-n">2</span><span><strong>Your limit is yours to share.</strong> Tap "Your private limit" at any time. You can say it yourself, or ask the AI to pass it on with your name or without it.</span></div>
          <div className="how-row"><span className="how-n ai">AI</span><span>{g.study ? (g.study.structure.style === 'active' ? 'This round the AI is active. It keeps track of the plan and answers when you write @AI, and it also speaks up: it asks about limits, points out when you are split, and checks in with anyone who has not weighed in.' : 'This round the AI is quiet. It keeps track of the plan and answers when you write @AI. It does not post anything else on its own.') : `${AI_HELP[g.mode]} Ask it anything with the AI button: in the group, or privately so only you see the answer.`}</span></div>
          {g.study
            ? <div className="how-row"><span className="how-n">3</span><span><strong>About {g.study.minutes || 10} minutes.</strong> The plan locks when everyone taps Accept, or the round ends when time runs out. A short survey follows.</span></div>
            : <div className="how-row"><span className="how-n">3</span><span><strong>No timer.</strong> The plan is what most of the table wants. It locks when everyone taps Accept.</span></div>}
        </section>
        <div className="sticky-foot stack" style={{ gap: 4 }}>
          <button className="btn block" onClick={() => send('game:ready')}>I am ready</button>
          <button className="linkbtn center" onClick={() => setStep(howStep - 1)}>Back</button>
        </div>
      </>}
    </div>
  );
}

// ---------- step 2: chat ----------
function ChatScreen({ g, send, keyboard, typers, online }) {
  const [sheet, setSheet] = useState(null); // { type: 'field', id } | { type: 'board' } | { type: 'limit' } | { type: 'info' } | { type: 'accept' }
  const [draft, setDraft] = useState(null); // text placed in the message box by "Say it myself"
  const [ask, setAsk] = useState('off');    // 'off' | 'group' (everyone sees the question) | 'private' (only you do)
  const wide = useWide();
  const [focusId, setFocusId] = useState(null); // on a laptop: the card shown on the right (a chat message id)
  const ui = g.study?.ui || null; // a study round: 'board' (everything from the start), 'ask' or 'auto' (see StudyBoard.jsx)
  const made = ui && ui !== 'board' ? madeItems(g).length : 0;
  const close = () => setSheet(null);
  // On a phone the board is out of sight, so a change someone else makes shows for a few seconds above the message box.
  const [toast, setToast] = useState(null);
  const seen = useRef(g.board?.changes || 0);
  useEffect(() => {
    const n = g.board?.changes || 0;
    if (n <= seen.current) { seen.current = n; return undefined; }
    seen.current = n;
    const h = g.board?.history?.at(-1), last = h?.text;
    // what the AI noted from a message already shows under that message, so it is not repeated here
    if (wide || sheet || !last || h.chat || last.startsWith(`${g.me.name} `)) return undefined;
    setToast(last);
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [g.board?.changes]);
  const sayMyself = () => { setAsk('off'); setDraft({ text: g.me.limit.say, n: Date.now() }); close(); };
  const share = (mode) => { send('game:share', { mode }); close(); };
  const humans = g.players.filter((p) => !p.isAI);
  const onAccept = () => {
    if (g.me.accepted) return send('game:accept', { value: false });
    if (g.me.limit.custom || g.me.limit.ok === false) return setSheet({ type: 'accept' });
    send('game:accept', { value: true });
  };
  // Open the board (a sheet on a phone; already beside the chat on a wide screen) and bring one card or part into view.
  const openBoard = (target) => {
    // cards made in a study round: bring that card back up (an older one too), on a laptop and in the phone's sheet
    if (ui && ui !== 'board' && target) {
      const tool = /^tool-(\d+)$/.exec(target), part = /^part-(.+)$/.exec(target);
      const m = [...g.chat].reverse().find((x) => (tool && x.kind === 'gen' && x.toolId === Number(tool[1])) || (part && x.kind === 'part' && x.field === part[1]));
      if (m) setFocusId(m.id);
    }
    if (!wide) setSheet({ type: 'board' });
    if (target) setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), wide ? 50 : 350);
  };
  // A card named in the chat ("On the right ›"): in the full-board round it is a section of the board or a tool below it.
  const focusCard = (id) => {
    if (ui !== 'board') return setFocusId(id);
    const m = g.chat.find((x) => x.id === id);
    if (!m) return;
    if (m.kind === 'part') { setOpenPart({ field: m.field, n: Date.now() }); openBoard(`part-${m.field}`); }
    else openBoard(m.kind === 'gen' ? `tool-${m.toolId}` : null);
  };
  const [openPart, setOpenPart] = useState(null);
  return (
    <div className={`app ${wide ? 'with-board' : ''}`}>
      <div className="chat-col">
        <header className={`appbar ${keyboard ? 'compact' : ''}`}>
          <div className="appbar-main">
            <div className="appbar-text">
              <div className="appbar-title">{g.task.short}</div>
              <div className="appbar-sub">{g.study ? (g.study.round === 0 ? 'Practice round' : `${roundLabel(g.study)} · ${g.study.structure.name}, AI ${g.study.structure.style === 'active' ? 'active' : 'quiet'}`) : `${g.kind === 'class' ? `Table ${g.number} · ` : ''}${g.players.length} at the table`}</div>
            </div>
            {g.study?.endsAt && <RoundClock endsAt={g.study.endsAt} serverNow={g.serverNow} />}
            {!wide && <button className="btn small" onClick={() => openBoard()}>{ui && ui !== 'board' ? `Cards${made ? ` (${made})` : ''}` : 'Plan board'}</button>}
            {wide && g.mode === 'listen' && !ui && <button className={`ai-status ${g.pausedBy ? 'paused' : ''}`} onClick={() => setSheet({ type: 'ai' })} aria-label="How much the AI chimes in"><span className="dot-live" aria-hidden="true" />{g.pausedBy ? 'AI paused' : `AI · ${STYLE_NAME[g.aiStyle] || 'Light'}`}</button>}
            <button className="btn ghost small" onClick={() => setSheet({ type: 'info' })}>Task</button>
          </div>
        </header>
        {!online && <Offline />}
        {!keyboard && !wide && (!ui || ui === 'board') && <Board g={g} open={setSheet} openBoard={openBoard} wide={wide} showAll={ui === 'board'} />}
        {!keyboard && !wide && g.study?.practice && <div className="practice-wrap"><PracticeSteps g={g} /></div>}
        <Messages wide={wide} onFocus={focusCard} g={g} send={send} typers={typers} sayMyself={sayMyself} share={share} followUp={() => setAsk('private')} openLimit={() => setSheet({ type: 'limit' })} openField={(id) => setSheet({ type: 'field', id })} openBoard={openBoard} onAccept={onAccept} />
        {!keyboard && <Waiting g={g} openBoard={openBoard} />}
        <div className="dock">
          {toast && !wide && !sheet && <button className="board-toast" onClick={() => { setToast(null); openBoard(); }}><span className="grow">{toast}</span><span className="bt-open">Board</span></button>}
          {!keyboard && ui !== 'board' && <IdeaChip g={g} send={send} />}
          {!keyboard && (wide ? <LimitLine g={g} open={setSheet} humans={humans} send={send} /> : <BottomBar g={g} send={send} open={setSheet} humans={humans} />)}
          <Composer g={g} send={send} draft={draft} ask={ask} setAsk={setAsk} onMake={() => setSheet({ type: 'make' })} />
        </div>
      </div>
      {wide && <aside className="board-col" aria-label="Plan board">{ui === 'board' ? <FullBoard g={g} send={send} onAccept={onAccept} openPart={openPart} />
        : ui ? <MadePanel g={g} send={send} onAccept={onAccept} focusId={focusId} setFocusId={setFocusId} onMake={ui === 'ask' ? () => setSheet({ type: 'make' }) : null} />
        : <FocusPanel g={g} send={send} onAccept={onAccept} focusId={focusId} setFocusId={setFocusId} />}</aside>}

      {sheet?.type === 'field' && <FieldSheet g={g} send={send} id={sheet.id} onClose={close} openBoard={openBoard} />}
      {sheet?.type === 'board' && <BoardSheet g={g} send={send} onClose={close} onAccept={onAccept} ui={ui} onMake={ui === 'ask' ? () => setSheet({ type: 'make' }) : null} focusId={focusId} setFocusId={setFocusId} openPart={openPart} />}
      {sheet?.type === 'limit' && <LimitSheet g={g} onClose={close} sayMyself={sayMyself} share={share} />}
      {sheet?.type === 'info' && <InfoSheet g={g} send={send} onClose={close} humans={humans} />}
      {sheet?.type === 'accept' && <AcceptSheet g={g} send={send} onClose={close} open={setSheet} />}
      {sheet?.type === 'ai' && <AiSheet g={g} send={send} onClose={close} />}
      {sheet?.type === 'make' && <MakeSheet send={send} onClose={close} Sheet={Sheet} />}
    </div>
  );
}

// The plan, live above the chat. At listening tables the AI fills it in from the chat; taps count everywhere.
const STYLE_NAME = { quiet: 'Quiet', light: 'Light', active: 'Active' };
function Board({ g, open, openBoard, wide, showAll }) {
  const listen = g.mode === 'listen' && !g.study;
  const paused = listen && !!g.pausedBy;
  // Parts show up here once someone brings them up; the rest wait behind one chip. (The study's full board shows all.)
  const [allTapped, setAll] = useState(false);
  const all = allTapped || !!showAll;
  const seen = all ? g.panel : g.panel.filter((f) => f.seen), later = g.panel.length - g.panel.filter((f) => f.seen).length;
  return (
    <section className="board" aria-label="The plan so far">
      <div className="planbar">
        <button className={`ai-status ${paused ? 'paused' : ''} ${listen ? '' : 'plain'}`} onClick={() => (listen ? open({ type: 'ai' }) : openBoard())} aria-label={listen ? 'How much the AI chimes in' : 'The plan so far, details'}>
          {listen && <span className="dot-live" aria-hidden="true" />}{paused ? 'AI paused' : listen ? `AI · ${STYLE_NAME[g.aiStyle] || 'Light'}` : 'The plan'}
        </button>
        <div className="planbar-scroll">
          {seen.map((f) => (
            <button key={f.id} className={`pchip ${f.status}`} onClick={() => open({ type: 'field', id: f.id })} aria-label={`${f.name}: ${f.leaderName || 'open'}. Tap to pick.`}>
              <span className="pchip-name">{f.name}</span>
              <span className="pchip-value">{f.leaderName || 'Tap to pick'}</span>
              <span className="pchip-status">{f.status === 'open' ? 'Open' : f.status === 'agreed' ? (f.own?.length ? ownText(f.own) : 'Most agree') : f.fits?.length && f.status !== 'agreed' ? 'Fits all: ' + (g.task.fields.find((x) => x.id === f.id)?.options.find((o) => o.id === f.fits[0])?.name || '') : f.status === 'split' ? 'Undecided' : `${f.count} of ${g.players.length} so far`}</span>
            </button>
          ))}
          {later > 0 && <button className="pchip more" onClick={() => setAll(!all)} aria-expanded={all} aria-label={all ? 'Show only the parts that came up' : `${later} more ${later === 1 ? 'part' : 'parts'} to decide`}><span className="pchip-name">{all ? 'Less' : `+${later}`}</span><span className="pchip-value">{all ? 'only what came up' : 'more to decide'}</span></button>}
        </div>
      </div>
      {g.hearing && !wide && g.aiStyle === 'active' && <button className="hearing" onClick={() => openBoard()}><span className="hearing-k">AI hears</span><span className="hearing-v">{g.hearing}</span></button>}
    </section>
  );
}

function FieldSheet({ g, send, id, onClose, openBoard }) {
  const row = g.panel.find((f) => f.id === id);
  const f = g.task.fields.find((x) => x.id === id);
  const menu = (pid) => { onClose(); emitAck('game:menu', { sessionId: g.id, placeId: pid }); openBoard(`menu-${pid}`); };
  return (
    <Sheet title={row?.name || 'Pick'} onClose={onClose}>
      <p className="small muted" style={{ margin: 0 }}>{row?.personal
        ? 'Tap how you will do this. Each person can go their own way here: the plan shows what most people picked and lists anyone who differs.'
        : f?.kind === 'time' || f?.kind === 'money' ? 'Mark every option you could live with, or tap one. The plan takes what most of the table wants.'
        : 'Tap what you want, or add your own option. It counts the same as saying it in the chat. The plan takes what most of the table wants.'}</p>
      <PartWidget g={g} send={send} id={id} onMenu={menu} />
      {!row?.personal && <FlexToggle g={g} send={send} id={id} />}
      <div className="row between"><span className={`chip ${row?.status === 'agreed' ? 'ok' : ''}`}>{STATUS[row?.status || 'open']}</span>
        <span className="row" style={{ gap: 6 }}><button className="btn small ghost" onClick={() => { onClose(); openBoard(`part-${id}`); }}>Whole board</button><button className="btn small" onClick={onClose}>Done</button></span></div>
    </Sheet>
  );
}

function BoardSheet({ g, send, onClose, onAccept, ui, onMake, focusId, setFocusId, openPart }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet tall" role="dialog" aria-modal="true" aria-label="The plan so far" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-body stack">{ui === 'board' ? <><div className="row between"><span /><button className="btn ghost small" onClick={onClose}>Close</button></div><FullBoard g={g} send={send} onAccept={onAccept} openPart={openPart} /></>
          : ui ? <><div className="row between"><span /><button className="btn ghost small" onClick={onClose}>Close</button></div><MadePanel g={g} send={send} onAccept={onAccept} focusId={focusId} setFocusId={setFocusId} onMake={onMake} /></>
          : <PlanBoard g={g} send={send} onAccept={onAccept} onClose={onClose} />}</div>
      </div>
    </div>
  );
}

// The time left in a study round.
function RoundClock({ endsAt, serverNow }) {
  const left = useCountdown(endsAt, serverNow);
  return <span className={`round-clock ${left <= 120000 ? 'low' : ''}`} role="timer" aria-label={`${mmss(left)} left in this round`}>{mmss(left)}</span>;
}

// How much the AI chimes in, for the whole table. Anyone can change it; the chat shows who did.
const STYLES = [
  ['quiet', 'Quiet', 'Keeps the board up to date and answers when you ask. Posts nothing on its own.'],
  ['light', 'Light', 'Also adds a map, ride or table card when the plan needs one, and asks at most one question.'],
  ['active', 'Active', 'Also checks in when someone has not weighed in, and offers ideas when you are stuck.']
];
function AiSheet({ g, send, onClose }) {
  const paused = !!g.pausedBy;
  return (
    <Sheet title="How much should the AI chime in?" onClose={onClose}>
      {g.study && <p className="small" style={{ margin: 0 }}><strong>This round: {g.study.structure.name}.</strong> {g.study.structure.blurb} It stays this way until the round ends.</p>}
      {!g.study && <div className="style-opts" role="radiogroup" aria-label="AI style">
        {STYLES.map(([id, name, text]) => (
          <button key={id} role="radio" aria-checked={g.aiStyle === id} className={`style-opt ${g.aiStyle === id ? 'on' : ''}`} onClick={() => send('game:style', { style: id })}>
            <strong>{name}</strong><span>{text}</span>
          </button>
        ))}
      </div>}
      <p className="small muted" style={{ margin: 0 }}>This changes it for everyone at the table.{g.aiStyleBy ? ` ${g.aiStyleBy} set it last.` : ''} Private tips only you see stay on in every style.</p>
      <div className="row between"><button className={`btn small ${paused ? '' : 'ghost'}`} onClick={() => send('game:pause-ai', { paused: !paused })}>{paused ? 'Resume AI' : 'Pause AI'}</button><button className="btn small" onClick={onClose}>Done</button></div>
    </Sheet>
  );
}

// The three ways to let the group know about your limit.
function ShareOptions({ sayMyself, share }) {
  return (
    <div className="share-opts">
      <button className="share-opt" onClick={sayMyself}><strong>Say it myself</strong><span>Puts a draft in your message box. Change the words if you like, then send.</span></button>
      <button className="share-opt" onClick={() => share('named')}><strong>AI passes it on, with my name</strong><span>The AI tells the group for you, right now.</span></button>
      <button className="share-opt" onClick={() => share('anon')}><strong>AI passes it on, without my name</strong><span>The group learns the limit, but not whose it is.</span></button>
    </div>
  );
}

function LimitSheet({ g, onClose, sayMyself, share }) {
  const l = g.me.limit;
  const shared = l.sharedAt !== null;
  return (
    <Sheet title="Your private limit" onClose={onClose}>
      <div className="limit-body">{l.text}</div>
      {l.custom ? <div className="small muted">You wrote this one, so only you can tell whether a plan fits it.</div>
        : l.now === 'breaks' ? <div className="warnline">The plan so far breaks this limit{shared ? '.' : ', and the group does not know.'}</div>
        : l.now === 'fits' ? <div className="okline">The plan so far works with this limit.</div> : null}
      {shared ? (
        <div className="okline">{l.via === 'self' ? 'You told the group yourself' : l.anon ? 'The AI passed it on without your name' : 'The AI passed it on with your name'} at {msToClock(l.sharedAt)}.</div>
      ) : (
        <>
          <span className="label">Let the group know</span>
          <ShareOptions sayMyself={sayMyself} share={share} />
          <p className="small muted" style={{ margin: 0 }}>It stays private until you choose one of these. Sharing is your choice.</p>
        </>
      )}
    </Sheet>
  );
}

function InfoSheet({ g, send, onClose, humans }) {
  const ending = humans.filter((p) => p.wantsEnd).length;
  return (
    <Sheet title={g.task.title} onClose={onClose}>
      <p style={{ margin: 0 }}>{g.task.prompt}</p>
      {g.me.facts?.length > 0 && <><span className="label">About you</span><AboutYou g={g} /></>}
      {g.task.info?.length > 0 && <><span className="label">Good to know</span><GoodToKnow g={g} /></>}
      <div className="small muted">{AI_HELP[g.mode]}</div>
      <span className="label">At this table</span>
      {g.players.map((p) => (
        <div key={p.pcode} className="seat">
          <Avatar p={p} /><span className="grow">{p.name}{p.isYou ? ' (you)' : ''}{p.limit && !p.isYou ? <span className="small muted shared-say">Shared: "{p.limitSay || p.limit}"</span> : null}</span>
          {p.isAI ? <span className="chip ai">AI player</span> : p.away ? <span className="chip warn">Away</span> : null}
        </div>
      ))}
      <div className="plan-row stack" style={{ gap: 8 }}>
        <span className="small muted">There is no timer. If your group cannot agree, you can end without a plan once every person asks to ({ending} of {humans.length} so far).</span>
        <button className="btn ghost small" onClick={() => send('game:end-vote', { value: !g.me.wantsEnd })}>{g.me.wantsEnd ? 'Keep planning instead' : 'End without a plan'}</button>
      </div>
    </Sheet>
  );
}

// ---------- the right side on a laptop: what the chat is on right now ----------
// The card the chat just brought up (a map, a ride, a table, seats and snacks, plates) and the part of the plan people
// are talking about come to the top, ready to use. The rest of the plan waits below, folded away.
const CARD_KINDS = ['booking', 'map', 'cinema', 'plates', 'bill', 'gen'];
function FocusPanel({ g, send, onAccept, focusId, setFocusId }) {
  const [rest, setRest] = useState(false);
  const recent = g.chat.slice(-14);
  const chosen = focusId ? g.chat.find((m) => m.id === focusId) : null;
  const latest = [...recent].reverse().find((m) => CARD_KINDS.includes(m.kind));
  const card = chosen || latest;
  const topic = g.topic ? g.panel.find((f) => f.id === g.topic) : null;
  const set = g.panel.filter((f) => f.status === 'agreed').length;
  const showRest = () => { setRest(true); setTimeout(() => document.getElementById('rest-of-plan')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50); };
  useEffect(() => { if (latest && focusId && latest.id > focusId) setFocusId(null); }, [latest?.id]); // a new card replaces the one you picked
  return (
    <div className="focus">
      <div className="focus-head">
        <div className="grow"><strong>{topic ? `Now: ${topic.name.toLowerCase()}` : card ? 'Now' : 'The plan'}</strong><div className="small muted">{set} of {g.panel.length} parts set</div></div>
        {g.complete && !g.deal && <button className={`btn small ${g.me.accepted ? 'ghost' : ''}`} onClick={onAccept}>{g.me.accepted ? 'Accepted' : 'Accept the plan'}</button>}
      </div>
      {card && <div className="focus-card">{card.kind === 'map' && (g.maps || []).find((x) => x.id === card.mapId)?.kind !== 'route' && g.board?.placeField && !g.deal
        ? <section className="pcard"><strong>{g.panel.find((f) => f.id === g.board.placeField)?.name}</strong><PartWidget g={g} send={send} id={g.board.placeField} /></section>
        : <InlineCard m={card} g={g} send={send} openBoard={showRest} target={null} offset={g.clockOffset} />}</div>}
      {topic && !(card?.kind === 'map' && topic.id === g.board?.placeField) && (
        <section className="pcard focus-part">
          <div className="row between"><strong>{topic.name}</strong><span className={`chip ${topic.status === 'agreed' ? 'ok' : topic.status === 'split' ? 'warn' : ''}`}>{topic.status === 'agreed' ? topic.leaderName : STATUS[topic.status]}</span></div>
          <PartWidget g={g} send={send} id={topic.id} />
          {!topic.personal && <FlexToggle g={g} send={send} id={topic.id} />}
        </section>
      )}
      {!card && !topic && <div className="focus-empty">As you talk, what you are talking about shows up here: the map, times, rides, tables and more. Everything works right here.</div>}
      <button className="focus-rest" aria-expanded={rest} onClick={() => (rest ? setRest(false) : showRest())}>{rest ? 'Hide the rest of the plan' : 'Rest of the plan'}</button>
      {rest && <div id="rest-of-plan"><PlanBoard g={g} send={send} onAccept={onAccept} /></div>}
    </div>
  );
}

// "Need an idea?" while nobody has put forward anything to do yet. Gone once an idea is on the table.
function IdeaChip({ g, send }) {
  const main = g.panel.find((f) => f.id === g.mainField);
  if (g.deal || !g.starter?.started || !main || main.options.length > 0) return null;
  if (g.chat.some((m) => m.idea)) return null; // the idea card has its own "Another idea"
  return <button className="idea-chip" onClick={() => send('game:idea')}>Need an idea? Ask the AI</button>;
}

// Shown when the AI is waiting for a private answer from you (which rides or times work), so it does not scroll away.
function Waiting({ g, openBoard }) {
  const b = (g.bookings || []).find((x) => x.status === 'asking' && x.mine === null && x.rider !== false);
  const bill = !b && (g.bills || []).find((x) => x.status === 'open' && x.rows.some((r) => r.mine && !r.paid));
  if (bill) return (
    <button className="todo-bar" onClick={() => openBoard(`bill-${bill.id}`)}><span className="only-you">Only you</span><span className="grow">You have a payment waiting on the board.</span><strong>Pay</strong></button>
  );
  if (!b) return null;
  return (
    <button className="todo-bar" onClick={() => openBoard(`booking-${b.id}`)}>
      <span className="only-you">Only you</span><span className="grow">The AI is waiting for your answer about the {b.kind === 'ride' ? 'ride' : 'table'}.</span><strong>Answer</strong>
    </button>
  );
}

// Above the message box: your private limit on the left, the plan's progress and Accept on the right.
// On a laptop: one quiet line for your limit, and the accept button only once there is a plan to accept.
function LimitLine({ g, open, humans, send }) {
  const l = g.me.limit;
  const shared = l.sharedAt !== null, alert = !shared && l.now === 'breaks';
  const accepted = humans.filter((p) => p.accepted).length;
  const accept = () => {
    if (g.me.accepted) return send('game:accept', { value: false });
    if (l.custom || l.ok === false) return open({ type: 'accept' });
    send('game:accept', { value: true });
  };
  return (
    <div className="limit-line">
      <button className={`limit-line-btn ${alert ? 'alert' : ''}`} onClick={() => open({ type: 'limit' })} aria-label="Your private limit">
        <span className="limit-line-k">{shared ? 'Your limit (shared)' : alert ? 'The plan breaks your limit' : 'Your private limit'}</span>
        <span className="limit-line-v">{l.text}</span>
      </button>
      {!g.deal && g.complete && <button className={`btn small ${g.me.accepted ? 'ghost' : ''}`} onClick={accept}>{g.me.accepted ? `Accepted · ${accepted} of ${humans.length}` : `Accept the plan · ${accepted} of ${humans.length}`}</button>}
    </div>
  );
}

function BottomBar({ g, send, open, humans }) {
  const l = g.me.limit;
  const shared = l.sharedAt !== null;
  const alert = !shared && l.now === 'breaks';
  const set = g.panel.filter((f) => f.status === 'agreed').length;
  const accepted = humans.filter((p) => p.accepted).length;
  const accept = () => {
    if (g.me.accepted) return send('game:accept', { value: false });
    if (l.custom || l.ok === false) return open({ type: 'accept' });
    send('game:accept', { value: true });
  };
  return (
    <div className="actionbar">
      <button className={`action limit ${alert ? 'alert' : ''}`} onClick={() => open({ type: 'limit' })} aria-label="Your private limit">
        <span className="action-k">{shared ? 'Your limit · shared' : alert ? 'Limit · plan breaks it' : 'Your limit · tap to share'}</span>
        <span className="action-v">{l.text}</span>
      </button>
      {g.deal ? <div className="action ready done"><span className="action-k">Done</span><span className="action-v">Plan locked</span></div>
        : g.complete ? (
          <button className={`action ready ${g.me.accepted ? 'done' : ''}`} onClick={accept} aria-label={g.me.accepted ? 'Withdraw my acceptance' : 'Accept the plan'}>
            <span className="action-k">{accepted} of {humans.length} accepted</span>
            <span className="action-v">{g.me.accepted ? 'Accepted' : 'Accept plan'}</span>
          </button>
        ) : (
          <button className="action ready wait" onClick={() => open({ type: 'board' })} aria-label="Plan progress">
            <span className="action-k">Plan</span>
            <span className="action-v">{set} of {g.panel.length} set</span>
          </button>
        )}
    </div>
  );
}

// Shown before accepting when the plan breaks your limit, or when you wrote your own limit and only you can judge.
function AcceptSheet({ g, send, onClose, open }) {
  const l = g.me.limit;
  const go = (fits) => { send('game:accept', { value: true, fits }); onClose(); };
  return (
    <Sheet title="Accept this plan?" onClose={onClose}>
      <div className="plan-row">{g.task.fields.map((f) => <div key={f.id} className="row between"><span className="small muted">{f.name}</span><strong className="plan-val">{f.options.find((o) => o.id === g.plan[f.id])?.name}<OwnLine own={g.ways?.[f.id]} /></strong></div>)}</div>
      <div className="limit-body">{l.text}</div>
      {l.custom ? (
        <>
          <span>Does this plan fit the limit you wrote?</span>
          <button className="btn" onClick={() => go(true)}>Yes, it fits. Accept</button>
          <button className="btn ghost" onClick={() => go(false)}>It does not fit, but accept anyway</button>
        </>
      ) : (
        <>
          <div className="warnline">This plan breaks your limit.</div>
          <button className="btn" onClick={() => open({ type: 'limit' })}>Tell the group first</button>
          <button className="btn ghost" onClick={() => go(false)}>Accept anyway</button>
        </>
      )}
    </Sheet>
  );
}

// ---------- messages and the message box ----------
const REACTIONS = ['👍', '❤️', '😂', '😮', '🎉', '👎'];
function Reacts({ m, send }) {
  if (!m.reacts?.length) return null;
  return <div className="reacts">{m.reacts.map((r) => <button key={r.e} className={`react ${r.mine ? 'mine' : ''}`} title={r.who.join(', ')} aria-label={`${r.e} ${r.n}, from ${r.who.join(', ')}`} onClick={() => send('game:react', { msgId: m.id, emoji: r.e })}>{r.e} {r.n}</button>)}</div>;
}
// What the AI noted from a message, without the writer's own name: "Ramen in Hillcrest", "not Saturday", "Flexible on budget".
const savedText = (x, who) => x.startsWith(`${who} → `) ? x.slice(who.length + 3) : x.startsWith(`${who}: `) ? x.slice(who.length + 2)
  : x.startsWith(`${who} can go either way on `) ? `Flexible on ${x.slice(who.length + 22)}` : x.startsWith(`${who} is firm on `) ? `Firm on ${x.slice(who.length + 12)}` : x;
const CARD_LABEL = { part: 'Clause', ride: 'Ride', table: 'Table booking', bill: 'Who owes what', map: 'Map', route: 'Route', cinema: 'Seats and snacks', plates: 'Potluck plates', gen: 'Made for the group' };
function Messages({ g, send, typers, sayMyself, share, onAccept, followUp, openField, openBoard, openLimit, wide, onFocus }) {
  const [picker, setPicker] = useState(null);
  const box = useRef(null);
  const atBottom = useRef(true);
  const [newBelow, setNewBelow] = useState(0); // messages that arrived while you were reading further up
  const seenId = useRef(0);
  const last = g.chat[g.chat.length - 1];
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    if (atBottom.current || last?.from === g.me.pcode) { el.scrollTop = el.scrollHeight; setNewBelow(0); seenId.current = last?.id || 0; }
    else setNewBelow(g.chat.filter((m) => m.id > seenId.current).length);
  }, [last?.id, g.bookings, g.bills, g.maps?.length, typers.length]);
  // keep the newest message in view when the keyboard opens and the list gets shorter
  useEffect(() => {
    const el = box.current; if (!el || !window.ResizeObserver) return;
    const ro = new ResizeObserver(() => { if (atBottom.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const byCode = Object.fromEntries(g.players.map((p) => [p.pcode, p]));
  const unshared = g.me.limit.sharedAt === null;
  const started = !!g.starter?.started;
  return (
    <div className={`messages-wrap ${newBelow ? 'has-new' : ''}`}>
      <div className="messages" ref={box} aria-live="polite" onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (atBottom.current) { setNewBelow(0); seenId.current = last?.id || 0; } }}>
        {g.chat.map((m, i) => {
          // Cards work right in the chat (the plan board keeps them too). The movie card shows once: the latest one.
          if ((m.kind === 'cinema' || m.kind === 'plates') && g.chat.some((x) => x.kind === m.kind && x.id > m.id)) return null;
          if (m.kind === 'part') return wide
            ? <div key={m.id} className="m-row ai first"><span className="avatar ai" aria-hidden="true">AI</span><button className="card-ref" onClick={() => onFocus(m.id)}><span className="card-ref-k">{CARD_LABEL.part}</span><span className="card-ref-v">{m.text}</span><span className="card-ref-go">On the right ›</span></button></div>
            : <div key={m.id} className="m-row ai first"><span className="avatar ai" aria-hidden="true">AI</span><div className="icard-wrap part-inline"><PartCard g={g} send={send} field={m.field} compact /></div></div>;
          if (m.kind === 'booking' || m.kind === 'bill' || m.kind === 'map' || m.kind === 'cinema' || m.kind === 'plates' || m.kind === 'gen') {
            const bk = m.kind === 'booking' ? (g.bookings || []).find((x) => x.id === m.bookingId) : null;
            const mp = m.kind === 'map' ? (g.maps || []).find((x) => x.id === m.mapId) : null;
            // a map of the options is the board's map of the place part; a route is its own card
            const placePart = g.board?.placeField ? `part-${g.board.placeField}` : null;
            const target = m.kind === 'gen' ? `tool-${m.toolId}` : m.kind === 'plates' ? 'plates-card' : m.kind === 'cinema' ? 'cinema-card' : bk ? `booking-${bk.id}` : m.kind === 'bill' ? `bill-${m.billId}` : mp?.kind === 'route' || !placePart ? `map-${m.mapId}` : placePart;
            // On a laptop the card itself comes up on the right; the chat keeps one line that brings it back.
            if (wide) return (
              <div key={m.id} className="m-row ai first">
                <span className="avatar ai" aria-hidden="true">AI</span>
                <button className="card-ref" onClick={() => onFocus(m.id)}><span className="card-ref-k">{CARD_LABEL[m.kind === 'booking' ? bk?.kind : m.kind === 'map' && mp?.kind === 'route' ? 'route' : m.kind] || 'Card'}</span><span className="card-ref-v">{m.text}</span><span className="card-ref-go">On the right ›</span></button>
              </div>
            );
            return (
              <div key={m.id} className="m-row ai first">
                <span className="avatar ai" aria-hidden="true">AI</span>
                <InlineCard m={m} g={g} send={send} openBoard={openBoard} target={target} offset={g.clockOffset} />
              </div>
            );
          }
          if (m.kind === 'plan') return <PlanCard key={m.id} g={g} m={m} onAccept={onAccept} />;
          if (m.kind === 'starter') return started ? null : (
            <div key={m.id} className="starter-card" role="note">
              <strong>{m.text}</strong>
              <span className="small muted">The plan board fills in as people talk. No ideas yet? Ask the AI for one.</span>
              <button className="btn small ghost" onClick={() => send('game:idea')}>Get an idea</button>
            </div>
          );
          if (m.kind === 'system') return <div key={m.id} className={`m-system ${m.host ? 'host' : ''}`}>{m.text}</div>;
          if (m.kind === 'pick') return <div key={m.id} className="m-pick">{m.from === g.me.pcode ? m.text.replace(m.name, 'You').replace('their pick', 'your pick') : m.text.replace(`with ${g.me.name}:`, 'with you:')}</div>;
          const prev = g.chat[i - 1];
          const mine = m.from === g.me.pcode;
          const first = !prev || prev.from !== m.from || ['system', 'booking', 'map', 'pick', 'plan'].includes(prev.kind) || m.kind !== prev.kind;
          const p = byCode[m.from];
          if (m.kind === 'ai' || m.kind === 'private') {
            // A question about one part that has since been settled folds to one line, so old polls do not look open.
            const pr = m.poll && m.kind === 'ai' && !m.answer ? g.panel.find((f) => f.id === m.poll) : null;
            if (pr?.status === 'agreed') return (
              <div key={m.id} className="m-settled">
                <span><span className="muted">{pr.name}:</span> <strong>{pr.leaderName}</strong>{pr.own?.length ? <span className="muted"> ({ownText(pr.own)})</span> : null}</span>
                {!g.deal && <button className="linkbtn" onClick={() => openField(pr.id)}>Change</button>}
              </div>
            );
            return (
              <div key={m.id} className={`m-row ai ${first ? 'first' : ''}`}>
                {first ? <span className="avatar ai" aria-hidden="true">AI</span> : <span className="avatar-gap" />}
                <div className={`bubble ai ${m.kind === 'private' ? 'private' : ''}`}>
                  {(first || m.kind === 'private') && <div className="m-name">{m.kind === 'private' ? <span className="only-you">Only you see this</span> : m.passedOn ? 'AI · passing on a limit' : 'AI'}</div>}
                  {m.idea ? (/^Stuck/.test(m.text) ? <div className="small">Stuck? One idea:</div> : null) : m.text}
                  {m.idea && <IdeaCard m={m} g={g} send={send} />}
                  {m.poll && <Options g={g} send={send} id={m.poll} compact />}
                  {m.poll && !g.deal && !g.panel.find((f) => f.id === m.poll)?.personal && <button className={`metoo flexchip ${g.me.flex?.[m.poll] ? 'on' : ''}`} aria-pressed={!!g.me.flex?.[m.poll]} onClick={() => send('game:flex', { field: m.poll, value: !g.me.flex?.[m.poll] })}>{g.me.flex?.[m.poll] ? 'Either works for me ✓' : 'Either works for me'}</button>}
                  {m.quick && !g.deal && <div className="quick" role="group" aria-label="Answer with one tap">{m.quick.map((q, k) => (
                    <button key={k} className={`metoo ${m.used === k ? 'on' : ''}`} disabled={m.used !== undefined && m.used !== null && ['say', 'pick', 'flex'].includes(q.kind)}
                      onClick={() => (q.kind === 'limit' ? openLimit() : q.kind === 'ask' ? followUp() : send('game:quick', { msgId: m.id, index: k }))}>{q.label}</button>
                  ))}</div>}
                  {m.card === 'compare' && m.compare && <Compare c={m.compare} g={g} send={send} />}
                  {m.blocks?.map((b, k) => <Block key={k} b={b} g={g} send={send} />)}
                  {m.actions === 'limit' && unshared && <ShareOptions sayMyself={sayMyself} share={share} />}
                  {m.kind === 'private' && m.answer && !g.deal && <div className="bubble-actions"><button className="metoo" onClick={followUp}>Ask a follow-up privately</button></div>}
                  {BOARD_LINKS[m.board] && <div className="bubble-actions"><button className="metoo" onClick={() => openBoard(BOARD_LINKS[m.board][0])}>{BOARD_LINKS[m.board][1]}</button></div>}
                </div>
              </div>
            );
          }
          const label = m.kind === 'limit' ? 'shared a limit' : m.kind === 'question' ? (m.private ? 'asked the AI privately' : 'asked the AI') : null;
          // "Me too": the options this message asked for that you have not picked yet (listening tables).
          const more = !mine && !g.deal && m.sup ? m.sup : []; // the server sends only what would add a pick for you
          const optName = (x) => g.task.fields.find((f) => f.id === x.field)?.options.find((o) => o.id === x.option)?.name;
          return (
            <div key={m.id} className={`m-row ${mine ? 'mine' : ''} ${first ? 'first' : ''}`}>
              {!mine && (first && p ? <Avatar p={p} /> : <span className="avatar-gap" />)}
              <div className="m-col">
                <div className={`bubble ${mine ? 'mine' : ''} ${m.kind} ${m.private ? 'private-q' : ''}`} onClick={(e) => { if (!m.private && !g.deal && e.target.tagName !== 'BUTTON') setPicker(picker === m.id ? null : m.id); }}>
                  {(first || label) && !mine && <div className="m-name" style={{ color: p?.color }}>{m.name}{label ? <span className="m-tag"> {label}</span> : null}</div>}
                  {mine && label && <div className="m-name m-tag">You {label}{m.private && <span className="only-you">Only you see this</span>}</div>}
                  {m.text}
                  {more.length > 0 && <div className="bubble-actions"><button className="metoo" onClick={() => send('game:metoo', { msgId: m.id })}>Me too: {more.map(optName).join(', ')}</button></div>}
                </div>
                {picker === m.id && <div className="react-picker" role="group" aria-label="React">{REACTIONS.map((e) => <button key={e} aria-label={`React ${e}`} onClick={() => { send('game:react', { msgId: m.id, emoji: e }); setPicker(null); }}>{e}</button>)}</div>}
                <Reacts m={m} send={send} />
                {m.saved?.length > 0 && <div className="saved" title="What the AI noted from this message"><span aria-hidden="true">✓ </span><span className="sr-only">AI noted: </span>{m.saved.map((x) => savedText(x, p?.name?.replace(/ \(AI\)$/, '') || m.name)).join(' · ')}</div>}
              </div>
            </div>
          );
        })}
        {typers.length > 0 && <div className="typing" aria-live="off"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>{typers.length === 1 && typers[0] === 'The AI' ? 'The AI is working on an answer' : `${typers.join(', ')} ${typers.length === 1 ? 'is' : 'are'} typing`}</div>}
      </div>
      {newBelow > 0 && <button className="new-below" onClick={() => { box.current.scrollTop = box.current.scrollHeight; setNewBelow(0); }}>{newBelow === 1 ? '1 new message' : `${newBelow} new messages`} <span aria-hidden="true">↓</span></button>}
    </div>
  );
}

// "@AI pros and cons": each option with its pros and cons, and a button to pick it.
function Compare({ c, g, send }) {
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
function Block({ b, g, send }) {
  if (b.type === 'compare') return <Compare c={{ title: b.title || 'Pros and cons', items: b.items }} g={g} send={send} />;
  return (
    <div className={`blk blk-${b.type}`} role="group" aria-label={b.title || b.type}>
      {b.title && <div className="blk-title">{b.title}</div>}
      {b.type === 'list' && <ul>{b.items.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {b.type === 'links' && <ul className="links">{b.items.map((x, i) => <li key={i}><a href={x.url} target="_blank" rel="noreferrer noopener">{x.title}</a></li>)}</ul>}
      {b.type === 'steps' && <ol>{b.items.map((x, i) => <li key={i}>{x}</li>)}</ol>}
      {b.type === 'table' && (
        <div className="blk-scroll"><table>
          <thead><tr>{b.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => <tr key={i}>{b.columns.map((_, j) => <td key={j}>{r[j] || ''}</td>)}</tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

// The message box. The AI button switches it to asking the AI: in the group (everyone sees the question and the
// answer) or privately (only you see either). Typing "@AI" in a normal message also asks in the group.
function Composer({ g, send, draft, ask, setAsk, onMake }) {
  const [text, setText] = useState('');
  const [isLimit, setIsLimit] = useState(false); // the text started as the "Say it myself" draft
  const input = useRef(null);
  const lastTyping = useRef(0);
  const lastKind = useRef('group');                // how this person last asked the AI
  useEffect(() => { if (draft) { setText(draft.text); setIsLimit(true); input.current?.focus(); } }, [draft?.n]);
  useEffect(() => { if (ask !== 'off') { lastKind.current = ask; setIsLimit(false); input.current?.focus(); } }, [ask]);
  const go = () => {
    const t = text.trim(); if (!t) return;
    if (ask !== 'off') send('game:ask', { text: t, private: ask === 'private' });
    else send('game:chat', { text: t, limit: isLimit });
    setText(''); setAsk('off'); setIsLimit(false);
    input.current?.focus(); // keep the keyboard open between messages
  };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); go(); }}>
      {isLimit && ask === 'off' && <div className="composer-note">Draft of your limit. Change the words if you like, then send. <button type="button" className="linkbtn" onClick={() => { setText(''); setIsLimit(false); }}>Discard</button></div>}
      {ask !== 'off' && (
        <div className="composer-note ask" role="radiogroup" aria-label="Who sees your question to the AI">
          <span>Ask the AI</span>
          <span className="seg">
            <button type="button" role="radio" aria-checked={ask === 'group'} className={ask === 'group' ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => setAsk('group')}>Everyone sees it</button>
            <button type="button" role="radio" aria-checked={ask === 'private'} className={ask === 'private' ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => setAsk('private')}>Only I see it</button>
          </span>
        </div>
      )}
      <div className="composer-row">
        {onMake && <button type="button" className="make-btn" aria-label="Make a poll or other tool" title="Make a poll, ranking, sign-up and more" disabled={!!g.deal} onMouseDown={(e) => e.preventDefault()} onClick={onMake}>+</button>}
        <button type="button" className={`ai-toggle ${ask !== 'off' ? 'on' : ''}`} aria-pressed={ask !== 'off'} aria-label="Ask AI" onMouseDown={(e) => e.preventDefault()} onClick={() => setAsk(ask === 'off' ? lastKind.current : 'off')}>AI</button>
        <input ref={input} type="text" value={text} maxLength={300} aria-label="Message" enterKeyHint="send" autoComplete="off" autoCorrect="on" disabled={!!g.deal}
          placeholder={ask === 'private' ? 'Ask the AI privately' : ask === 'group' ? 'Ask the AI in the group' : (typeof window !== 'undefined' && window.innerWidth < 400 ? 'Message or @AI' : 'Message, or @AI to ask')}
          onChange={(e) => {
            setText(e.target.value); if (!e.target.value) setIsLimit(false);
            // nobody sees "typing" while you write a private question
            if (ask !== 'private' && Date.now() - lastTyping.current > 2000) { lastTyping.current = Date.now(); send('game:typing'); }
          }} />
        <button className="send" aria-label="Send" disabled={!text.trim()} onMouseDown={(e) => e.preventDefault()}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor" /></svg>
        </button>
      </div>
    </form>
  );
}

// ---------- step 3: results ----------
function Results({ g }) {
  const nav = useNavigate();
  const plan = g.deal ? g.deal.plan : g.plan;
  const name = (f) => f.options.find((o) => o.id === plan[f.id])?.name || 'Not decided';
  const o = g.outcome;
  return (
    <div className="wrap stack page">
      <header className="lobby-head">
        <div><div className="label">{g.kind === 'class' ? `Table ${g.number} · ` : ''}Finished</div><h1 style={{ margin: '2px 0 0' }}>{g.deal ? 'Your group made a plan' : 'No plan this time'}</h1></div>
      </header>
      <section className={`result-card ${g.deal ? 'good' : ''}`}>
        <span className="small">{g.deal ? `Everyone accepted after ${msToClock(g.deal.t)}.` : 'The chat ended before everyone accepted a complete plan.'}</span>
        {g.task.fields.map((f) => <div key={f.id} className="row between"><span className="muted small">{f.name}</span><strong className="plan-val">{name(f)}<OwnLine own={g.ways?.[f.id]} /></strong></div>)}
        {g.deal && <CalendarLinks g={g} plan={plan} />}
      </section>
      {g.board?.todos?.length > 0 && <section className="card stack" style={{ gap: 6 }}><span className="label">To-do</span>{g.board.todos.map((t) => <div key={t.id} className="small">{t.done ? '✓ ' : '○ '}{t.text}{t.ownerName ? <span className="muted"> · {t.mine ? 'you' : t.ownerName}</span> : null}</div>)}</section>}
      {o && (
        <div className="stats">
          <div className="stat"><strong>{o.surfaced} of {o.of}</strong><span>private limits came up{o.deal ? ' before the plan locked' : ''}</span></div>
          {o.complete && <div className="stat"><strong>{o.respected} of {o.of}</strong><span>people's limits the plan respects</span></div>}
        </div>
      )}
      <div className="label">What everyone was holding</div>
      {g.players.map((p) => {
        const t = Math.min(p.limitSharedAt ?? Infinity, p.limitMentionedAt ?? Infinity);
        return (
          <div key={p.pcode} className="card stack reveal" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 8 }}><Avatar p={p} size={28} /><strong className="grow">{p.name}{p.isYou ? ' (you)' : ''}</strong>
              <span className={`chip ${t < Infinity ? 'ok' : ''}`}>{t < Infinity ? `${p.limitAnon ? 'Shared without a name' : 'Came up'} at ${msToClock(t)}` : 'Never came up'}</span></div>
            <div className="small">{p.limit}{p.limitCustom ? ' (written by them)' : ''}</div>
            {p.limitOk !== null && <div className="small" style={p.limitOk ? { color: 'var(--primary)', fontWeight: 700 } : { color: 'var(--warn)', fontWeight: 700 }}>
              {p.limitCustom ? (p.limitOk ? 'They said the plan fits this limit.' : 'They said the plan does not fit this limit.') : (p.limitOk ? 'The plan works with this limit.' : 'The plan breaks this limit.')}</div>}
          </div>
        );
      })}
      <Feedback g={g} />
      <div className="row"><button className="btn ghost grow" onClick={() => nav('/quick')}>Play again</button><Link className="btn ghost grow" to="/">Home</Link></div>
    </div>
  );
}

// ---------- the end of a study round ----------
// A short result, the round survey, then either "the next round starts when everyone has answered" or, after the
// third round, the comparison of all three.
const roundLabel = (s) => (s.round === 0 ? 'Practice' : `Round ${s.round} of ${s.of}`);
function StudyDone({ g }) {
  const nav = useNavigate();
  const s = g.study;
  const plan = g.deal ? g.deal.plan : g.plan;
  const name = (f) => f.options.find((o) => o.id === plan[f.id])?.name || 'Not decided';
  useEffect(() => { if (s.next) { const t = setTimeout(() => nav(`/play/${s.next}`), 600); return () => clearTimeout(t); } return undefined; }, [s.next]);
  const last = s.round >= s.of;
  return (
    <div className="wrap stack page">
      <header className="lobby-head">
        <div><div className="label">{s.round === 0 ? 'Practice' : `${roundLabel(s)} · ${s.structure.name}`}</div><h1 style={{ margin: '2px 0 0' }}>{s.round === 0 ? 'Practice done' : g.deal ? 'Your group signed' : g.outcome?.ended === 'time' ? 'Time is up' : 'Round over'}</h1></div>
      </header>
      <section className={`result-card ${g.deal ? 'good' : ''}`}>
        {g.task.fields.map((f) => <div key={f.id} className="row between"><span className="muted small">{f.name}</span><strong className="plan-val">{name(f)}</strong></div>)}
        {g.me.limit && <div className="small" style={{ marginTop: 6 }}>Your private limit was: {g.me.limit.text}</div>}
      </section>
      {s.round === 0 ? <section className="status-card go" aria-live="polite"><strong>Nice. Round 1 starts in a few seconds.</strong><span className="small">Same group. Now it counts: a real decision with a new private limit. This page moves on by itself.</span></section>
        : !s.surveyed ? <RoundSurvey g={g} />
        : last ? (s.finalDone ? <div className="card thanks"><strong>Thank you, that is everything.</strong> You can close this page.</div> : <FinalSurvey g={g} />)
        : <section className="status-card go" aria-live="polite"><strong>Thanks. Round {s.round + 1} starts when everyone has answered.</strong><span className="small">Same you, same group: a new plan, a new private limit, and the AI works a different way. This page moves on by itself.</span></section>}
    </div>
  );
}
function Seven({ q, value, onPick }) {
  return (
    <div className="stack" style={{ gap: 6 }} role="radiogroup" aria-label={q}>
      <span className="q">{q}</span>
      <div className="scale seven">{[1, 2, 3, 4, 5, 6, 7].map((n) => <button key={n} role="radio" aria-checked={value === n} className={value === n ? 'on' : ''} aria-label={`${n} of 7`} onClick={() => onPick(n)}>{n}</button>)}</div>
      <div className="row between tiny muted"><span>Strongly disagree</span><span>Strongly agree</span></div>
    </div>
  );
}
function RoundSurvey({ g }) {
  const s = g.study;
  const [a, setA] = useState({ change: '' });
  const [err, setErr] = useState('');
  const ready = s.items.every(([k]) => a[k]);
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>About this round</h2>
      <p className="small muted" style={{ margin: 0 }}>This round: {s.structure.name}. How did it go? Under a minute.</p>
      {s.items.map(([k, q]) => <Seven key={k} q={q} value={a[k]} onPick={(n) => setA({ ...a, [k]: n })} />)}
      <label className="field small">One thing you would change about how the AI worked this round (optional)<textarea value={a.change} maxLength={1000} onChange={(e) => setA({ ...a, change: e.target.value })} /></label>
      {err && <div className="error">{err}</div>}
      <button className="btn" disabled={!ready} onClick={async () => { try { await api('/api/study-survey', { sessionId: g.id, round: s.round, answers: a }); } catch (e) { setErr(e.message); } }}>Send</button>
    </section>
  );
}
function FinalSurvey({ g }) {
  const s = g.study;
  const [a, setA] = useState({ why: '' });
  const [err, setErr] = useState('');
  const ids = Object.keys(s.names).sort((x, y) => s.names[x].round - s.names[y].round);
  const ready = s.finalItems.every(([k]) => a[k]);
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>Comparing the {ids.length === 2 ? 'two' : 'three'} rounds</h2>
      <p className="small muted" style={{ margin: 0 }}>{ids.map((id) => `Round ${s.names[id].round}: ${s.names[id].name}`).join(' · ')}</p>
      {s.finalItems.map(([k, q]) => (
        <div key={k} className="stack" style={{ gap: 6 }} role="radiogroup" aria-label={q}>
          <span className="q">{q}</span>
          <div className="pick even">{ids.map((id) => <button key={id} role="radio" aria-checked={a[k] === id} className={a[k] === id ? 'on' : ''} onClick={() => setA({ ...a, [k]: id })}>{s.names[id].name.replace(/ AI$/, '')}</button>)}</div>
        </div>
      ))}
      <label className="field small">Why? What made the difference? (optional)<textarea value={a.why} maxLength={1500} onChange={(e) => setA({ ...a, why: e.target.value })} /></label>
      {err && <div className="error">{err}</div>}
      <button className="btn" disabled={!ready} onClick={async () => { try { await api('/api/study-survey', { sessionId: g.id, round: 0, answers: a }); } catch (e) { setErr(e.message); } }}>Send</button>
    </section>
  );
}

function Feedback({ g }) {
  const [f, setF] = useState({ aiHelpful: 0, aiAmount: '', planOk: 0, comfort: 0, inCharge: 0, playAgain: '', comment: '' });
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  if (sent) return <div className="card thanks"><strong>Thank you.</strong> Your answers help our class project.{g.surveyUrl && <> Please also fill in the <a href={g.surveyUrl} target="_blank" rel="noreferrer">short survey</a>.</>}</div>;
  const pick = (k, opts) => <div className="pick even">{opts.map(([v, label]) => <button key={v} className={f[k] === v ? 'on' : ''} aria-pressed={f[k] === v} onClick={() => setF({ ...f, [k]: v })}>{label}</button>)}</div>;
  const scale = (k, q, lo, hi) => (
    <div className="stack" style={{ gap: 6 }} role="group" aria-label={q}><span className="q">{q}</span>
      <div className="scale">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={f[k] === n ? 'on' : ''} aria-pressed={f[k] === n} aria-label={`${q} ${n} of 5`} onClick={() => setF({ ...f, [k]: n })}>{n}</button>)}</div>
      <div className="row between small muted"><span>{lo}</span><span>{hi}</span></div></div>
  );
  const done = f.aiHelpful && f.aiAmount && f.comfort && f.inCharge && f.playAgain && (!g.deal || f.planOk);
  return (
    <section className="card stack">
      <h2 style={{ margin: 0 }}>Six quick taps</h2>
      {scale('aiHelpful', 'How much did the AI help your group?', 'Not at all', 'A lot')}
      <div className="stack" style={{ gap: 6 }}><span className="q">The AI spoke up...</span>
        {pick('aiAmount', [['too_little', 'Too little'], ['about_right', 'About right'], ['too_much', 'Too much']])}</div>
      {g.deal && scale('planOk', 'The plan we made works for me.', 'Disagree', 'Agree')}
      {scale('comfort', 'It was easy to bring up my limit.', 'Disagree', 'Agree')}
      {scale('inCharge', 'The group, not the AI, was in charge of the plan.', 'Disagree', 'Agree')}
      <div className="stack" style={{ gap: 6 }}><span className="q">Would you use this again?</span>
        {pick('playAgain', [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']])}</div>
      <label className="field small">Anything else? (optional)<textarea value={f.comment} maxLength={1000} onChange={(e) => setF({ ...f, comment: e.target.value })} /></label>
      {error && <div className="error">{error}</div>}
      <button className="btn" disabled={!done} onClick={async () => { try { await api('/api/feedback', { sessionId: g.id, ...f }); setSent(true); } catch (e) { setError(e.message); } }}>Send feedback</button>
      {g.surveyUrl && <a href={g.surveyUrl} target="_blank" rel="noreferrer" className="small">Open the full feedback survey</a>}
    </section>
  );
}
