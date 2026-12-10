import { useEffect, useState } from 'react'
import { House, Users, RefreshCw, Check, Search } from 'lucide-react'

// "Gestures" — a short walkthrough of the touch gestures, opened from Profile
// next to "How the YA Toolkit works", and styled like it. Each picture is a
// small looping demo of the real thing (same labels as usePullToRefresh, same
// tab order as TabBar), drawn with made-up rows so it never shows a real person.
// Keep the words in step with useSwipeTabs.js, usePullToRefresh.jsx and
// QuickSearch.jsx if those gestures change.

const STEP_MS = 650

// Steps through a demo's frames while the guide is open. With reduced motion
// (or while the sheet is closed) it holds one frame that tells the story.
function useFrames(frames, still, active) {
  const [i, setI] = useState(0)
  const [reduce, setReduce] = useState(() => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mq) return
    const on = () => setReduce(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const run = active && !reduce
  useEffect(() => {
    if (!run) { setI(0); return }
    const t = setInterval(() => setI(n => (n + 1) % frames.length), STEP_MS)
    return () => clearInterval(t)
  }, [run, frames.length])
  return run ? frames[i] : frames[still]
}

function Demo({ caption, children }) {
  return (
    <figure className="help-shot">
      <div className="help-shot-screen gx-screen" aria-hidden="true">{children}</div>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

// A fingertip. Hidden frames don't animate its position, so it can jump back
// to where the next drag starts without being seen.
function Finger({ x, y, on }) {
  return <span className={`gx-finger${on ? ' on' : ''}`} style={{ left: `${x}%`, top: `${y}%` }} />
}

const Rows = ({ n = 3 }) => Array.from({ length: n }, (_, k) => (
  <div className="gx-row" key={k}><span className="gx-dot" /><span className="gx-line" style={{ width: `${70 - k * 12}%` }} /></div>
))

// ── 1. Swipe between tabs ──────────────────────────────────────────
// p: page (0 Home · 1 People · 2 Profile), x: finger across, on: finger down
const SWIPE = [
  { p: 0, x: 74, on: false }, { p: 0, x: 74, on: true }, { p: 1, x: 26, on: true }, { p: 1, x: 26, on: false },
  { p: 1, x: 74, on: false }, { p: 1, x: 74, on: true }, { p: 2, x: 26, on: true }, { p: 2, x: 26, on: false },
  { p: 2, x: 26, on: true },  { p: 1, x: 74, on: true }, { p: 1, x: 74, on: false },
  { p: 1, x: 26, on: false }, { p: 1, x: 26, on: true }, { p: 0, x: 74, on: true }, { p: 0, x: 74, on: false },
]
const PAGES = [['Home', House], ['People', Users], ['Profile', null]]

function SwipeDemo({ active }) {
  const f = useFrames(SWIPE, 2, active)
  return (
    <Demo caption="Swipe sideways on the page to move between tabs">
      <div className="gx-pager">
        <div className="gx-track" style={{ transform: `translateX(${-f.p * 100}%)` }}>
          {PAGES.map(([name]) => (
            <div className="gx-page" key={name}>
              <div className="gx-title">{name}</div>
              <Rows />
            </div>
          ))}
        </div>
      </div>
      <div className="gx-tabbar">
        <span className="gx-thumb" style={{ transform: `translateX(${f.p * 100}%)` }} />
        {PAGES.map(([name, Icon], k) => (
          <span key={name} className={`gx-tab${k === f.p ? ' on' : ''}`}>
            {Icon ? <Icon size={13} strokeWidth={2.4} /> : <span className="gx-avatar" />}
            <span className="gx-tab-label">{name}</span>
          </span>
        ))}
      </div>
      <Finger x={f.x} y={42} on={f.on} />
    </Demo>
  )
}

// ── 2 and 3. Pull down to refresh, keep pulling to search ─────────
// h: indicator height, y: finger down the screen, label/state as the real indicator shows them
function PullIndicator({ f }) {
  const Icon = f.state === 'search' ? Search : f.state === 'done' ? Check : RefreshCw
  const label = {
    pull: 'Pull to refresh', ready: 'Release to refresh', refreshing: 'Refreshing…',
    done: 'Up to date', search: 'Release to search',
  }[f.state]
  return (
    <div className={`ptr gx-ptr${f.state === 'ready' || f.state === 'search' ? ' ptr-ready' : ''}${f.state === 'search' ? ' ptr-search' : ''}`}
      style={{ height: f.h }}>
      <div className="ptr-inner gx-ptr-inner" style={{ opacity: f.h ? 1 : 0 }}>
        <div className="ptr-row"><Icon size={13} strokeWidth={2.6} /><span>{label}</span></div>
        {f.hint && <div className="ptr-hint">Keep pulling to search</div>}
        {(f.state === 'refreshing' || f.state === 'done') && (
          <div className="ptr-bar"><div className="ptr-bar-fill" style={{ width: `${f.bar}%` }} /></div>
        )}
      </div>
    </div>
  )
}

const REFRESH = [
  { h: 0,  y: 22, on: false, state: 'pull' },
  { h: 0,  y: 22, on: true,  state: 'pull' },
  { h: 26, y: 40, on: true,  state: 'pull' },
  { h: 42, y: 54, on: true,  state: 'ready' },
  { h: 42, y: 54, on: true,  state: 'ready' },
  { h: 44, y: 54, on: false, state: 'refreshing', bar: 45 },
  { h: 44, y: 54, on: false, state: 'refreshing', bar: 100 },
  { h: 44, y: 22, on: false, state: 'done', bar: 100 },
  { h: 44, y: 22, on: false, state: 'done', bar: 100 },
  { h: 0,  y: 22, on: false, state: 'done', bar: 100 },
  { h: 0,  y: 22, on: false, state: 'pull' },
]

function RefreshDemo({ active }) {
  const f = useFrames(REFRESH, 3, active)
  return (
    <Demo caption="From the top of Home or People, pull down and let go">
      <div className="gx-page gx-pull-page">
        <div className="gx-title">Home</div>
        <PullIndicator f={f} />
        <Rows n={4} />
      </div>
      <Finger x={50} y={f.y} on={f.on} />
    </Demo>
  )
}

const SEARCH_FRAMES = [
  { h: 0,  y: 18, on: false, state: 'pull' },
  { h: 0,  y: 18, on: true,  state: 'pull' },
  { h: 26, y: 34, on: true,  state: 'pull' },
  { h: 52, y: 50, on: true,  state: 'ready', hint: true },
  { h: 52, y: 50, on: true,  state: 'ready', hint: true },
  { h: 62, y: 66, on: true,  state: 'search' },
  { h: 62, y: 66, on: true,  state: 'search' },
  { h: 0,  y: 66, on: false, state: 'search', open: true, typed: '' },
  { h: 0,  y: 18, on: false, state: 'pull', open: true, typed: 'Jo' },
  { h: 0,  y: 18, on: false, state: 'pull', open: true, typed: 'Jord' },
  { h: 0,  y: 18, on: false, state: 'pull', open: true, typed: 'Jord' },
  { h: 0,  y: 18, on: false, state: 'pull', open: true, typed: 'Jord' },
  { h: 0,  y: 18, on: false, state: 'pull' },
]

function SearchDemo({ active }) {
  const f = useFrames(SEARCH_FRAMES, 5, active)
  return (
    <Demo caption="Keep pulling past refresh, and search drops in">
      <div className="gx-page gx-pull-page">
        <div className="gx-title">People</div>
        <PullIndicator f={f} />
        <Rows n={4} />
      </div>
      <div className={`gx-qs${f.open ? ' shown' : ''}`}>
        <div className="gx-qs-bar">
          <div className="gx-qs-field">
            <Search size={12} />
            {f.typed ? <span className="gx-qs-typed">{f.typed}<span className="gx-caret" /></span>
              : <span className="gx-qs-placeholder"><span className="gx-caret" />Search people</span>}
          </div>
          <span className="gx-qs-cancel">Cancel</span>
        </div>
        {f.typed && (
          <div className="gx-qs-results">
            <div className="gx-row"><span className="gx-dot" /><span className="gx-qs-name">Jordan Rivera</span></div>
            {f.typed === 'Jo' && <div className="gx-row"><span className="gx-dot" /><span className="gx-qs-name">Josie Park</span></div>}
          </div>
        )}
      </div>
      <Finger x={50} y={f.y} on={f.on} />
    </Demo>
  )
}

export default function GesturesGuide({ active = true }) {
  return (
    <div className="help-guide">
      <p className="help-lead">
        Three moves get you around the app faster. Each picture plays the gesture on a pretend screen.
      </p>

      <section className="home-section">
        <div className="home-section-head"><h2>Swipe between tabs</h2></div>
        <SwipeDemo active={active} />
        <ol className="help-card help-steps">
          <li>Put your finger anywhere on the page and swipe <b>left</b> to go to the next tab, or <b>right</b> to go back.</li>
          <li>The tabs come in the same order as the bar at the bottom: <b>Home</b>, <b>People</b>, <b>Profile</b>. The highlight in the bar follows your finger.</li>
          <li>Drag about a third of the way across, or give it a quick flick. A short drag springs back to where you were.</li>
        </ol>
        <p className="profile-hint help-after">
          Start a little in from the edge of the screen, since the very edge is Safari's own back swipe.
          A swipe that starts in a text box, or on a row that scrolls sideways, stays where it is.
        </p>
      </section>

      <section className="home-section">
        <div className="home-section-head"><h2>Pull down to refresh</h2></div>
        <RefreshDemo active={active} />
        <ol className="help-card help-steps">
          <li>On <b>Home</b> or <b>People</b>, scroll to the very top of the list.</li>
          <li>Pull the list down. When it says <b>Release to refresh</b>, let go.</li>
          <li>A bar fills while guests, notes and the People list reload, then it says <b>Up to date</b>.</li>
        </ol>
        <p className="profile-hint help-after">Let go before <b>Release to refresh</b> shows and nothing happens.</p>
      </section>

      <section className="home-section">
        <div className="home-section-head"><h2>Pull further to search</h2></div>
        <SearchDemo active={active} />
        <ol className="help-card help-steps">
          <li>Start the same way: at the top of <b>Home</b> or <b>People</b>, pull down.</li>
          <li>When it says <b>Release to refresh</b>, don't let go. Keep pulling until it says <b>Release to search</b>, then let go.</li>
          <li>A search bar drops in with the keyboard up. Type the start of a first or last name: <b>ja sm</b> finds Jacob Smith.</li>
          <li>Tap a name to open them, or tap <b>Cancel</b> to go back. With nothing typed, it shows the people you last opened from search.</li>
        </ol>
        <p className="profile-hint help-after">It's one long pull, not two. On a computer, press <b>⌘K</b>, <b>Ctrl+K</b> or <b>/</b> instead.</p>
      </section>

      <section className="home-section">
        <div className="home-section-head"><h2>Good to know</h2></div>
        <ul className="help-card help-list">
          <li><b>Close a guest's page</b> by dragging down from their name at the top, or tap <b>Done</b>.</li>
          <li>You can still tap the tabs at the bottom any time. Swiping is just quicker.</li>
        </ul>
      </section>
    </div>
  )
}
