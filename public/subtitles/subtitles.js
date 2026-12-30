/* Subtitle bar for the Audiobookshelf web player.
 * Follows the built-in player (<audio id="audio-player">) and shows matching lines from
 * <base path>/subtitles/<item id>.subs. Loaded by src/components/player/SubtitlePlayer.tsx, see docs/subtitles.md.
 */
(() => {
  'use strict'
  if (window.__absSubtitles) return
  window.__absSubtitles = true

  const KEY = 'abs-subtitles'
  const base = document.documentElement.dataset.basePath || ''
  const prefs = Object.assign({ mode: 'both', size: 1, open: true, list: false }, readPrefs())
  for (const old of ['pos', 'listW', 'listH']) delete prefs[old] // from when the bar could be moved
  const cache = new Map()
  const chapterCache = new Map()
  let data = null
  let itemId = null
  let current = -2
  let ui = null
  let listFor = null
  let userScrolled = 0
  let holding = false // a finger on the list, or the mouse on its scroll bar
  const STILL = 2000 // the list goes back to the line being read after it has been still this long
  let view = 'mini'
  let spot = { w: 0, h: 0 } // size of the text block in the page: also the size of a new pop-out window
  let fresh = true // the next line appears at once (settings changed), instead of sliding in
  let shownAt = -1
  let leaving = false
  let flow = []
  let boxFor = ''
  let shrink = 1
  let scale = 1
  let pip = null // the separate popup window, while it is open
  let opening = false
  let idle = 0 // timer that hides the controls of the popup
  let inside = false // the pointer is over the popup
  let dockFor = ''
  let dockH = 0
  let zoom = 1 // size of the popup controls
  let seeking = ''
  let seekChapter = null
  let chapterTimeline = []
  let lastVolume = 1
  let volumeRevision = 0
  let playbackToggleToken = 0
  let put = 0 // last list position set by this script
  const failed = new Map()
  let rows = [] // the Lines list: one button per line
  let nowRow = null
  let lit = []
  let faded = []
  const gliding = new Map()
  const EASE = 'cubic-bezier(.22,1,.36,1)'
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
  const canMove = () => !calm.matches && !(pip ? pip.document : document).hidden

  function readPrefs() {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {}
    } catch {
      return {}
    }
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs))
    } catch {}
  }
  const audio = () => document.getElementById('audio-player')
  const shell = () => document.querySelector('.player-shell')

  function playingItem() {
    const root = shell()
    const link = root && root.querySelector('a[href*="/item/"]')
    const m = link && /\/item\/([0-9a-f-]{36})/i.exec(link.getAttribute('href'))
    return m ? m[1].toLowerCase() : null
  }

  function load(id) {
    if (!cache.has(id)) {
      cache.set(
        id,
        // ".subs" is JSON. Unlike ".json", the web player only serves it to people who are signed in.
        fetch(`${base}/subtitles/${id}.subs`)
          .then((r) => {
            if (r.status === 404) return null
            if (!r.ok) throw new Error(r.status)
            return r.json() // a sign-in page is not JSON and counts as a failed download
          })
          .then((d) => {
            if (!d || !Array.isArray(d.cues) || !d.cues.length) return null
            d.starts = d.cues.map((c) => c[0])
            return d
          })
          .catch(() => {
            cache.delete(id)
            return null
          })
      )
    }
    return cache.get(id)
  }

  function loadChapters(id) {
    if (!chapterCache.has(id)) {
      chapterCache.set(
        id,
        fetch(`${base}/api/items/${id}`, { credentials: 'same-origin' })
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`)
            return r.json()
          })
          .then((item) => {
            const chapters = item && item.media && item.media.chapters
            if (!Array.isArray(chapters)) throw new Error('Item response did not include chapter metadata')
            return chapters
              .filter((chapter) => Number.isFinite(chapter.start) && Number.isFinite(chapter.end) && chapter.end > chapter.start)
              .map((chapter) => ({ start: chapter.start, end: chapter.end, title: chapter.title || '' }))
              .sort((a, b) => a.start - b.start)
          })
          .catch((e) => {
            chapterCache.delete(id)
            throw e
          })
      )
    }
    return chapterCache.get(id)
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }
  function button(cls, text, label, fn) {
    const b = el('button', cls, text)
    b.type = 'button'
    b.title = label
    b.setAttribute('aria-label', label)
    b.addEventListener('click', fn)
    return b
  }

  const ICONS = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
    previous: 'M6 6h2v12H6zm3.5 6l8.5 6V6z',
    next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
    back: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
    ahead: 'M12 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z',
    sound: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    muted: 'M3 9v6h4l5 5V4L7 9H3zm18.5.9-1.4-1.4-2.1 2.1-2.1-2.1-1.4 1.4 2.1 2.1-2.1 2.1 1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4-2.1-2.1z',
    full: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
    window: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z',
    up: 'M7.41 15.41L12 10.83l4.59 4.58L18 14l-6-6-6 6z',
    out: 'M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z',
    lines: 'M4 15h16v-2H4v2zm0 4h16v-2H4v2zm0-8h16V9H4v2zm0-6v2h16V5H4z',
    oneLine: 'M4 9h16v2H4zM7 13h10v2H7z',
    show: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM4 12h4v2H4v-2zm10 6H4v-2h10v2zm6 0h-4v-2h4v2zm0-4H10v-2h10v2z',
    hide: 'M20 4H6.83l8 8H20v2h-3.17l4.93 4.93c.15-.28.24-.59.24-.93V6c0-1.1-.9-2-2-2zM1.04 3.87l1.2 1.2C2.09 5.35 2 5.66 2 6v12c0 1.1.9 2 2 2h13.17l2.96 2.96 1.41-1.41L2.45 2.45 1.04 3.87zM8 12v2H4v-2h4zm6 4.83V18H4v-2h9.17l.83.83z'
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', ICONS[name])
    svg.append(path)
    return svg
  }
  const setIcon = (b, name) => attr(b.firstChild.firstChild, 'd', ICONS[name])
  // Write to the page only when something changed: the controls are refreshed several times a second.
  const txt = (n, v) => n.textContent !== v && (n.textContent = v)
  const attr = (n, k, v) => n.getAttribute(k) !== v && n.setAttribute(k, v)
  function hint(n, v) {
    attr(n, 'title', v)
    attr(n, 'aria-label', v)
  }

  const CSS = `
  #abs-subs{position:fixed;font-family:system-ui,"Segoe UI","Microsoft JhengHei","PingFang TC",sans-serif;color:#fff}
  #abs-subs[hidden]{display:none}
  #abs-subs .s-box{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:none;max-width:100%;box-sizing:border-box;padding:10px 18px;text-align:center;overflow:hidden}
  #abs-subs .s-box:empty,#abs-subs .s-box.blank{display:none}
  #abs-subs .s-line{flex:none;width:100%}
  #abs-subs .ghost{position:absolute;left:50%;margin-top:0;pointer-events:none}
  #abs-subs .s-en{font-size:calc(21px*var(--s,1)*var(--k,1));line-height:1.4;font-weight:500}
  #abs-subs .s-zh{font-size:calc(18px*var(--s,1)*var(--k,1));line-height:1.55;color:#ffe08a}
  #abs-subs .s-en:not(:empty)+.s-zh:not(:empty){margin-top:5px}
  #abs-subs .s-tools{display:flex;align-items:center;justify-content:center;gap:2px;user-select:none;-webkit-user-select:none}
  /* Small player: the current line has a fixed strip on top of it, as wide as the player and with one background for both. */
  #abs-subs.strip{z-index:49;left:0;right:0;bottom:var(--player-mini-h);height:var(--abs-strip,84px);display:grid;grid-template-columns:var(--side,0) minmax(0,1fr) var(--side,0);align-items:center;background:var(--abs-mini,var(--tc-primary,#232323));background-size:100% calc(var(--player-mini-h) + var(--abs-strip,84px));box-shadow:0 -4px 16px rgba(0,0,0,.3)}
  #abs-subs.strip .s-box{grid-column:2;justify-self:center;cursor:pointer}
  #abs-subs.strip .s-box.blank{display:flex;visibility:hidden}
  #abs-subs.strip .s-tools{grid-column:3;justify-self:end;padding-right:12px}
  #abs-subs.strip.low{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto;align-content:center}
  #abs-subs.strip.low .s-box,#abs-subs.strip.low .s-tools{grid-column:1;justify-self:center;padding-right:0;padding-left:0}
  /* Switched off: only the button that brings the lines back */
  #abs-subs.closed{z-index:49;right:12px;bottom:calc(var(--player-mini-h) + 8px)}
  #abs-subs.closed .s-tools{background:rgba(12,12,14,.9);border:1px solid rgba(255,255,255,.14);border-radius:18px;padding:3px}
  #abs-subs.closed.full{z-index:91;bottom:auto;top:calc(.5rem + var(--safe-top,0px) + 4px);right:calc(4rem + var(--safe-right,0px))}
  /* Full player: all lines, like the lyrics in a music player. Beside the cover, or in its place if the window is narrow. */
  #abs-subs.lyrics{z-index:91;inset:0;pointer-events:none}
  #abs-subs.lyrics .s-panel{position:absolute;pointer-events:auto;-webkit-mask-image:linear-gradient(transparent,#000 14%,#000 84%,transparent);mask-image:linear-gradient(transparent,#000 14%,#000 84%,transparent)}
  #abs-subs.lyrics .s-list{scrollbar-width:none;padding:var(--ends,40vh) 12px}
  #abs-subs.lyrics .s-row{padding:9px 16px}
  #abs-subs.lyrics .s-row .r-en{font-size:var(--big,30px);line-height:1.3;font-weight:700}
  #abs-subs.lyrics .s-row .r-zh{font-size:calc(var(--big,30px)*.76);line-height:1.45;font-weight:600;margin-top:5px}
  #abs-subs.lyrics .s-tools{position:absolute;pointer-events:auto;top:calc(.5rem + var(--safe-top,0px));height:44px}
  @media (min-width:1000px) and (min-height:601px){
    #abs-subs.lyrics .s-panel{left:50vw;right:2vw;top:calc(3.5rem + var(--safe-top,0px));bottom:1rem}
    #abs-subs.lyrics .s-tools{right:calc(4rem + var(--safe-right,0px))}
  }
  @media (max-width:999px),(max-height:600px){#abs-subs.lyrics .s-tools{left:50%;transform:translateX(-50%)}}
  @media (max-width:520px){#abs-subs:not(.pip) .s-tools button{padding:7px 6px}}
  /* Controls of the popup window: one bar along the bottom, laid out by the shape of the window (see layoutDock). */
  #abs-subs .s-playback{display:none}
  #abs-subs.pip .s-playback{zoom:var(--zoom,1);position:absolute;z-index:3;left:0;right:0;bottom:0;display:flex;flex-direction:column;align-items:center;gap:5px;box-sizing:border-box;padding:8px 14px;background:#262626;border-top:1px solid rgba(255,255,255,.1);font:500 11px/1 system-ui,"Segoe UI","Microsoft JhengHei",sans-serif;color:#b9bac1;opacity:0;translate:0 10px;pointer-events:none;transition:opacity .18s ease,translate .3s ${EASE};user-select:none;-webkit-user-select:none}
  #abs-subs.pip.awake .s-playback{opacity:1;translate:0 0;pointer-events:auto}
  #abs-subs .s-progress,#abs-subs .s-controls{width:100%;max-width:1080px}
  #abs-subs .s-progress{display:flex;gap:2px 28px}
  #abs-subs.tall .s-progress{flex-direction:column}
  #abs-subs .s-progress-row{display:flex;flex:1 1 0;align-items:center;gap:9px;min-width:0}
  #abs-subs:not(.tall) .s-progress-row:first-child{flex-grow:1.35}
  #abs-subs .s-progress-label{display:flex;flex:none;align-items:center;gap:6px;box-sizing:border-box;max-width:38%;line-height:1.3}
  #abs-subs.tall .s-progress-label{width:27%;max-width:240px}
  #abs-subs .s-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:#ececef}
  #abs-subs .s-count{flex:none;font-variant-numeric:tabular-nums}
  #abs-subs .s-time{flex:none;min-width:4.6ch;font-variant-numeric:tabular-nums;white-space:nowrap}
  #abs-subs .s-time.t-now{text-align:right;color:#ececef}
  #abs-subs .s-time.t-part{min-width:3.6ch;text-align:right}
  #abs-subs.tall .s-time{min-width:7.4ch}
  #abs-subs.tall .s-time.t-part{min-width:4ch}
  #abs-subs .s-playback input{-webkit-appearance:none;appearance:none;flex:1 1 40px;min-width:30px;height:18px;margin:0;background:transparent;cursor:pointer}
  #abs-subs .s-playback input::-webkit-slider-runnable-track{height:4px;border-radius:99px;background:linear-gradient(to right,#ffe08a calc(5px + (100% - 10px)*var(--p,0)),rgba(255,255,255,.2) 0)}
  #abs-subs .s-playback input::-webkit-slider-thumb{-webkit-appearance:none;width:10px;height:10px;margin-top:-3px;border:0;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.5);transition:scale .15s ease}
  #abs-subs .s-playback input:hover::-webkit-slider-thumb{scale:1.35}
  #abs-subs .s-playback input::-moz-range-track{height:4px;border-radius:99px;background:linear-gradient(to right,#ffe08a calc(5px + (100% - 10px)*var(--p,0)),rgba(255,255,255,.2) 0)}
  #abs-subs .s-playback input::-moz-range-thumb{width:10px;height:10px;border:0;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.5)}
  #abs-subs .s-playback input:focus-visible{outline:2px solid #ffe08a;outline-offset:1px;border-radius:6px}
  #abs-subs .s-playback input:disabled{opacity:.4;cursor:default}
  #abs-subs .s-tip{position:absolute;z-index:4;bottom:100%;margin-bottom:-4px;max-width:60%;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 8px;border-radius:6px;background:#3d3f47;color:#fff;line-height:1.2;font-variant-numeric:tabular-nums;box-shadow:0 2px 8px rgba(0,0,0,.5);translate:-50% 0;pointer-events:none}
  #abs-subs .s-tip[hidden]{display:none}
  #abs-subs .s-controls{display:grid;grid-template-columns:minmax(min-content,1fr) auto minmax(max-content,1fr);align-items:center;gap:4px 14px}
  #abs-subs .s-side{display:flex;align-items:center;gap:4px;min-width:0}
  #abs-subs .s-side.right{justify-self:end}
  #abs-subs .s-playback-actions{display:flex;align-items:center;justify-content:center;gap:2px}
  #abs-subs .s-playback button{position:relative;display:grid;flex:none;place-items:center;box-sizing:border-box;height:30px;min-width:30px;padding:0 8px;font-size:12px;color:#d7d7db;white-space:nowrap}
  #abs-subs .s-playback button:hover{background:rgba(255,255,255,.12);color:#fff}
  #abs-subs .s-playback button:active{background:rgba(255,255,255,.2)}
  #abs-subs .s-playback button[aria-pressed=true]{background:rgba(255,255,255,.18);color:#fff}
  #abs-subs .s-playback .s-round{width:32px;padding:0}
  #abs-subs .s-playback svg{display:block;width:21px;height:21px;fill:currentColor;pointer-events:none}
  #abs-subs .s-playback .s-jump svg{width:25px;height:25px}
  #abs-subs .s-playback .s-jump span{position:absolute;inset:3px 0 0;display:grid;place-items:center;font-size:8px;font-weight:700;pointer-events:none}
  #abs-subs .s-playback .s-play-pause,#abs-subs .s-playback .s-play-pause:hover{width:34px;height:34px;margin:0 5px;padding:0;background:#ffe08a;color:#1a1a1d}
  #abs-subs .s-playback .s-play-pause:hover{background:#ffeab0}
  #abs-subs.tall .s-playback .s-play-pause{width:38px;height:38px}
  #abs-subs .s-speed-control{position:relative;display:flex;flex:none}
  #abs-subs .s-playback .s-extra-speed{display:flex;align-items:center;gap:3px;width:60px;justify-content:center;font-variant-numeric:tabular-nums}
  #abs-subs .s-playback .s-extra-speed svg{width:14px;height:14px;transition:rotate .2s ease}
  #abs-subs .s-playback .s-extra-speed[aria-expanded=true] svg{rotate:180deg}
  #abs-subs .s-speed-menu{position:absolute;z-index:5;left:0;bottom:calc(100% + 5px);display:flex;gap:2px;padding:3px;border:1px solid rgba(255,255,255,.12);border-radius:18px;background:#33343a;box-shadow:0 4px 16px rgba(0,0,0,.5)}
  #abs-subs .s-speed-menu[hidden]{display:none}
  #abs-subs .s-playback .s-speed-option{height:26px;min-width:40px}
  #abs-subs .s-volume-control{display:flex;align-items:center;gap:2px;min-width:0}
  #abs-subs .s-playback .s-volume-seek{flex:0 1 76px;min-width:44px}
  #abs-subs .s-volume-value{width:4.4ch;text-align:right;font-variant-numeric:tabular-nums}
  #abs-subs .s-playback .s-swap{display:none}
  /* Narrow window: subtitle buttons get their own row, or share one row behind the "Aa" button if the window is also low. */
  #abs-subs.narrow .s-volume-value,#abs-subs.narrow:not(.tall) .t-now,#abs-subs.narrow:not(.tall) .t-part,#abs-subs.slim .s-volume-seek,#abs-subs.slim .t-part,#abs-subs.slim .s-count{display:none}
  #abs-subs.narrow .s-controls{grid-template-columns:1fr auto 1fr}
  #abs-subs.narrow .s-side.right{grid-column:1/-1;justify-self:center}
  #abs-subs.narrow:not(.tall) .s-progress{gap:2px 18px}
  #abs-subs.narrow:not(.tall) .s-side.right{display:none}
  #abs-subs.narrow:not(.tall) .s-swap{display:grid;justify-self:end}
  #abs-subs.narrow:not(.tall).swapped .s-side.left,#abs-subs.narrow:not(.tall).swapped .s-playback-actions{display:none}
  #abs-subs.narrow:not(.tall).swapped .s-side.right{display:flex;grid-column:1/3;justify-self:start}
  #abs-subs.slim .s-controls{gap:4px 6px}
  #abs-subs.slim .s-playback{padding:7px 8px}
  #abs-subs.slim .s-playback button{padding:0 6px}
  #abs-subs button{font:600 13px/1 system-ui,"Segoe UI","Microsoft JhengHei","PingFang TC",sans-serif;color:#d7d7db;background:transparent;border:0;border-radius:999px;padding:7px 11px;cursor:pointer}
  #abs-subs button:hover{background:rgba(255,255,255,.14);color:#fff}
  #abs-subs button:focus-visible{outline:2px solid #ffe08a;outline-offset:1px}
  #abs-subs button[aria-pressed=true]{background:#fff;color:#111}
  #abs-subs .s-panel{position:relative;flex:none;box-sizing:border-box}
  #abs-subs .s-panel[hidden]{display:none}
  #abs-subs .s-list{position:relative;width:100%;height:100%;box-sizing:border-box;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;overflow-anchor:none;padding:44px 8px}
  /* Only the blocks near the current line are laid out; the others keep a size guessed from the block being read. */
  #abs-subs .s-list>div{contain:layout style;content-visibility:auto;contain-intrinsic-height:auto var(--guess,4000px)}
  #abs-subs .s-list>div.near{content-visibility:visible}
  #abs-subs .s-list.free{overflow-anchor:auto}
  #abs-subs .s-tools button{white-space:nowrap}
  #abs-subs:not(.pip) .s-tools .s-round{padding:3.5px 8px}
  #abs-subs .s-tools svg{display:block;width:20px;height:20px;fill:currentColor;pointer-events:none}
  /* --dim: how visible the lines are that are not being read */
  #abs-subs{--dim:.27}#abs-subs.day{--dim:.32}
  #abs-subs .s-row{display:block;width:93%;box-sizing:border-box;text-align:left;border-radius:8px;padding:8px 14px;font-weight:600;color:rgba(255,255,255,var(--dim));transform-origin:left center;transition:scale .6s ${EASE}}
  #abs-subs .s-row:hover{background:rgba(255,255,255,.08);color:rgba(255,255,255,.85)}
  #abs-subs .s-row .r-en{display:block;font-size:calc(17px*var(--s,1));line-height:1.45}
  #abs-subs .s-row .r-zh{display:block;font-size:calc(15px*var(--s,1));line-height:1.55;font-weight:500;color:rgba(255,224,138,var(--dim));margin-top:3px}
  #abs-subs .s-row.now{scale:1.06}
  /* Lines fade with opacity, not color: the graphics card does that alone, without redrawing the list for every frame. */
  #abs-subs .s-row.now .r-en,#abs-subs .s-row.was .r-en{color:#fff}
  #abs-subs .s-row.now .r-zh,#abs-subs .s-row.keep .r-zh,#abs-subs .s-row.was .r-zh{color:#ffe08a}
  #abs-subs .s-row.now span,#abs-subs .s-row.keep .r-zh{animation:abs-subs-in .45s ease}
  #abs-subs .s-row.was .r-en,#abs-subs .s-row.was:not(.keep) .r-zh{opacity:var(--dim);animation:abs-subs-out .45s ease}
  @keyframes abs-subs-in{from{opacity:var(--dim)}}
  @keyframes abs-subs-out{from{opacity:1}}
  @media (prefers-reduced-motion:reduce){#abs-subs .s-row,#abs-subs .s-row span{transition:none;animation:none!important}}
  #abs-subs.pip{background:var(--abs-back,#262626)}
  /* The lines fade out at the ends themselves, so that the background stays whole */
  #abs-subs.pip .s-list{scrollbar-color:rgba(255,255,255,.35) transparent;-webkit-mask:linear-gradient(transparent,#000 44px,#000 calc(100% - 44px),transparent),linear-gradient(#000,#000) 100% 0/15px 100% no-repeat;mask:linear-gradient(transparent,#000 44px,#000 calc(100% - 44px),transparent),linear-gradient(#000,#000) 100% 0/15px 100% no-repeat}
  /* The light theme of the website has a white background, so the lines are dark */
  #abs-subs.day:not(.pip):not(.closed) .s-tools button{color:#3c3c40}#abs-subs.day:not(.pip):not(.closed) .s-tools button[aria-pressed=true]{background:#26262a;color:#fff}
  #abs-subs.pip.day .s-list{scrollbar-color:rgba(0,0,0,.35) transparent}
  #abs-subs.day .s-en{color:#161618}#abs-subs.day .s-zh{color:#7a4e00}
  #abs-subs.day .s-row{color:rgba(22,22,24,var(--dim))}#abs-subs.day .s-row .r-zh{color:rgba(122,78,0,var(--dim))}
  #abs-subs.day .s-row.now .r-en,#abs-subs.day .s-row.was .r-en{color:#161618}
  #abs-subs.day .s-row.now .r-zh,#abs-subs.day .s-row.keep .r-zh,#abs-subs.day .s-row.was .r-zh{color:#7a4e00}
  #abs-subs.pip .s-hide{display:none}
  #abs-subs.pip .s-tools{gap:1px}
  #abs-subs.pip .s-box{transform-origin:50% 50%;transition:transform .3s ${EASE}}
  #abs-subs.pip.awake .s-box{transform:translateY(var(--tuck-y,0)) scale(var(--tuck,1))}
  #abs-subs.pip:not(.awake) .s-box{cursor:none}
  .s-ask{position:fixed;z-index:2147483002;inset:0;display:grid;place-items:center;padding:12px;border:0;background:rgba(12,12,14,.86);color:#fff;font:600 clamp(15px,2.6vw,30px)/1.4 system-ui,"Segoe UI",sans-serif;text-align:center;cursor:pointer}
  @media (prefers-reduced-motion:reduce){#abs-subs.pip .s-box,#abs-subs.pip .s-playback{transition:none}}
  @media (max-width:640px){#abs-subs .s-en{font-size:calc(17px*var(--s,1)*var(--k,1))}#abs-subs .s-zh{font-size:calc(15px*var(--s,1)*var(--k,1))}#abs-subs .s-box{padding:8px 12px}}
  `

  function build() {
    const style = el('style', null, CSS)
    document.head.appendChild(style)
    const root = el('div')
    root.id = 'abs-subs'
    root.hidden = true
    root.setAttribute('role', 'region')
    root.setAttribute('aria-label', 'Subtitles')
    const list = el('div', 's-list')
    const line = el('div', 's-line')
    const panel = el('div', 's-panel')
    panel.append(list)
    const box = el('div', 's-box blank')
    const en = el('div', 's-en')
    en.lang = 'en'
    const zh = el('div', 's-zh')
    zh.lang = 'zh-Hant'
    line.append(en, zh)
    box.append(line)
    const tools = el('div', 's-tools')
    const modes = {}
    for (const [m, text, label] of [
      ['en', 'English', 'Show English only'],
      ['zh', '中文', 'Show Chinese only'],
      ['both', 'Both', 'Show English and Chinese']
    ]) {
      modes[m] = button('', text, label, () => {
        prefs.mode = m
        prefs.open = true
        apply()
      })
      tools.append(modes[m])
    }
    const smaller = button('s-size', 'A−', 'Smaller text', () => resize(-0.1))
    const bigger = button('s-size', 'A+', 'Larger text', () => resize(0.1))
    const playback = el('div', 's-playback')
    const makeProgressRow = (label) => {
      const row = el('div', 's-progress-row')
      const head = el('div', 's-progress-label')
      const name = el('span', 's-name', label)
      const count = el('span', 's-count')
      head.append(name, count)
      const now = el('span', 's-time t-now', '0:00')
      const seek = el('input')
      seek.type = 'range'
      seek.min = '0'
      seek.max = '1000'
      seek.step = '1'
      seek.value = '0'
      seek.setAttribute('aria-label', `${label} progress`)
      const left = el('span', 's-time', '-0:00')
      const part = el('span', 's-time t-part', '0%')
      row.append(head, now, seek, left, part)
      return { row, name, count, seek, time: { now, left, part } }
    }
    const chapter = makeProgressRow('Chapter')
    const book = makeProgressRow('Book')
    const actions = el('div', 's-playback-actions')
    const round = (cls, name, label, fn) => {
      const b = button(`s-round ${cls}`, null, label, fn)
      b.append(icon(name))
      return b
    }
    const previous = round('', 'previous', 'Previous chapter or item', () => clickNativeTransport('previous'))
    const backward = round('s-jump', 'back', 'Jump backward', () => jumpBy('jumpBackwardAmount'))
    const playPause = round('s-play-pause', 'pause', 'Pause playback', togglePlayback)
    const forward = round('s-jump', 'ahead', 'Jump forward', () => jumpBy('jumpForwardAmount'))
    const next = round('', 'next', 'Next chapter or item', () => clickNativeTransport('next'))
    backward.append(el('span'))
    forward.append(el('span'))
    const speedControl = el('div', 's-speed-control')
    const showSpeeds = (on) => {
      speedMenu.hidden = !on
      speed.setAttribute('aria-expanded', String(on))
    }
    const speed = button('s-extra-speed', null, 'Choose playback speed', () => showSpeeds(speedMenu.hidden))
    speed.setAttribute('aria-expanded', 'false')
    const speedValue = el('span', 's-speed-value', '1.0x')
    speed.append(speedValue, icon('up'))
    const speedMenu = el('div', 's-speed-menu')
    speedMenu.hidden = true
    for (const rate of [0.5, 1, 1.2, 1.5, 2]) {
      const option = button('s-speed-option', formatPlaybackRate(rate), `Set playback speed to ${formatPlaybackRate(rate)}`, () => {
        setPlaybackRate(rate)
        showSpeeds(false)
      })
      option.dataset.rate = String(rate)
      speedMenu.append(option)
    }
    speedControl.append(speed, speedMenu)
    const volumeControl = el('div', 's-volume-control')
    const volumeMute = round('s-volume-mute', 'sound', 'Mute', toggleMute)
    const volumeSeek = el('input')
    volumeSeek.className = 's-volume-seek'
    volumeSeek.type = 'range'
    volumeSeek.min = '0'
    volumeSeek.max = '100'
    volumeSeek.step = '1'
    volumeSeek.value = '100'
    volumeSeek.setAttribute('aria-label', 'Volume')
    const volumeValue = el('span', 's-volume-value', '100%')
    volumeControl.append(volumeMute, volumeSeek, volumeValue)
    actions.append(previous, backward, playPause, forward, next)
    const progress = el('div', 's-progress')
    progress.append(chapter.row, book.row)
    const left = el('div', 's-side left')
    left.append(speedControl, volumeControl)
    const right = el('div', 's-side right') // the subtitle buttons sit here while the popup is open
    const full = round('s-full', 'full', 'Full screen (F)', toggleFull)
    right.append(full)
    box.addEventListener('dblclick', () => !showsList() && toggleFull())
    // In the small player a click on the line opens the full player with all the lines.
    box.addEventListener('click', () => {
      const cover = !pip && view === 'mini' && shell() && shell().querySelector('.player-cover')
      if (cover) cover.click()
    })
    const swap = button('s-swap', 'Aa', 'Subtitle settings', () => {
      const on = root.classList.toggle('swapped')
      hint(swap, on ? 'Back to the player buttons' : 'Subtitle settings')
      swap.setAttribute('aria-pressed', String(on))
    })
    const controls = el('div', 's-controls')
    controls.append(left, actions, right, swap)
    const tip = el('div', 's-tip')
    tip.hidden = true
    playback.append(progress, controls, tip)
    // The time under the pointer, before you click.
    for (const [row, spanOf] of [
      [chapter, () => seekChapter || chapterAt(audio()?.currentTime || 0)],
      [book, () => ({ start: 0, end: audio()?.duration || 0 })]
    ]) {
      row.seek.addEventListener('pointermove', (e) => {
        const r = row.seek.getBoundingClientRect()
        const span = spanOf()
        if (!span || !(span.end > span.start)) return
        const at = span.start + clamp((e.clientX - r.left - 5 * zoom) / (r.width - 10 * zoom), 0, 1) * (span.end - span.start)
        const title = row === book && chapterAt(at) && chapterAt(at).title
        txt(tip, row === book ? formatTime(at) + (title ? ` · ${title}` : '') : formatTime(at - span.start))
        tip.hidden = false
        const half = tip.offsetWidth / 2 + 6
        css(tip, { left: `${Math.round(clamp(e.clientX / zoom, half, playback.clientWidth - half))}px` })
      })
      row.seek.addEventListener('pointerleave', () => (tip.hidden = true))
    }
    const finishSeeking = () => {
      if (seeking === 'volume' && audio()) savePlayerVolume(audio().volume)
      seeking = ''
      seekChapter = null
      tick()
    }
    for (const [control, scope] of [
      [book.seek, 'book'],
      [chapter.seek, 'chapter']
    ]) {
      control.addEventListener('pointerdown', () => {
        seeking = scope
        seekChapter = scope === 'chapter' ? chapterAt(audio()?.currentTime || 0) : null
      })
      control.addEventListener('pointerup', finishSeeking)
      control.addEventListener('pointercancel', finishSeeking)
      control.addEventListener('change', finishSeeking)
    }
    volumeSeek.addEventListener('pointerdown', () => {
      seeking = 'volume'
      seekChapter = null
    })
    volumeSeek.addEventListener('pointerup', finishSeeking)
    volumeSeek.addEventListener('pointercancel', finishSeeking)
    volumeSeek.addEventListener('change', finishSeeking)
    volumeSeek.addEventListener('input', () => {
      const a = audio()
      if (!a) return
      a.volume = clamp(Number(volumeSeek.value) / 100, 0, 1)
      volumeRevision++
      setRangeProgress(volumeSeek)
      txt(volumeValue, `${Math.round(a.volume * 100)}%`)
    })
    book.seek.addEventListener('input', () => {
      const a = audio()
      if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return
      a.currentTime = (Number(book.seek.value) / Number(book.seek.max)) * a.duration
      tick()
    })
    chapter.seek.addEventListener('input', () => {
      const a = audio()
      const c = seekChapter || chapterAt(a ? a.currentTime : 0)
      if (!a || !c) return
      a.currentTime = c.start + (Number(chapter.seek.value) / Number(chapter.seek.max)) * (c.end - c.start)
      tick()
    })
    playback.addEventListener('pointerenter', updateSkipButtons)
    root.addEventListener('pointerdown', (e) => {
      if (!speedControl.contains(e.target)) showSpeeds(false)
    })
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !speedMenu.hidden) {
        showSpeeds(false)
        e.stopPropagation()
      }
    })
    const lines = round('s-lines', 'lines', 'Show all lines', () => {
      keepWindow()
      prefs.list = !prefs.list
      userScrolled = 0
      fitWindow()
      apply()
    })
    const toggle = round('s-hide', 'hide', 'Hide subtitles', () => {
      prefs.open = !prefs.open
      apply()
    })
    const out = round('s-out', 'out', 'Show the subtitles in their own window (Alt + P)', popOut)
    tools.append(smaller, bigger, lines, out, toggle)
    root.append(panel, box, playback, tools)
    document.body.appendChild(root)
    const browse = () => {
      userScrolled = Date.now()
      list.classList.add('free') // the text stays put when blocks above it get their real size
    }
    list.addEventListener('wheel', browse, { passive: true })
    // While a finger rests on the list, or the scroll bar is held, it is still being used.
    const touch = (e) => {
      holding = e.targetTouches.length > 0
      browse()
    }
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) list.addEventListener(type, touch, { passive: true })
    list.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return
      holding = e.target === list && e.clientX > list.getBoundingClientRect().left + list.clientWidth
      if (holding || userScrolled) browse()
    })
    const letGo = (e) => {
      if (!holding || e.pointerType !== 'mouse' || (e.type === 'pointermove' && e.buttons)) return
      holding = false
      browse()
    }
    for (const type of ['pointermove', 'pointerup', 'pointercancel']) root.addEventListener(type, letGo)
    list.addEventListener('scroll', () => Math.abs(list.scrollTop - put) > 2 && browse(), { passive: true })
    ui = {
      root,
      panel,
      list,
      box,
      line,
      en,
      zh,
      tools,
      modes,
      smaller,
      bigger,
      lines,
      playback,
      bookSeek: book.seek,
      bookTime: book.time,
      chapterLabel: chapter.name,
      chapterCount: chapter.count,
      chapterSeek: chapter.seek,
      chapterTime: chapter.time,
      volumeSeek,
      volumeValue,
      volumeMute,
      right,
      full,
      swap,
      showSpeeds,
      tip,
      speed,
      speedValue,
      speedMenu,
      previous,
      backward,
      playPause,
      forward,
      next,
      out,
      toggle
    }
    updateSkipButtons()
    apply()
  }

  function resize(d) {
    prefs.size = Math.min(4, Math.max(0.7, Math.round((prefs.size + d) * 10) / 10))
    apply()
  }

  function apply() {
    save()
    if (!ui) return
    boxFor = ''
    for (const m in ui.modes) ui.modes[m].setAttribute('aria-pressed', String(prefs.open && prefs.mode === m))
    // The size and the list are for the window; in the page the lines have a fixed place and size.
    for (const b of [...Object.values(ui.modes), ui.smaller, ui.bigger, ui.lines, ui.out]) {
      const on = prefs.open && (pip || ![ui.smaller, ui.bigger, ui.lines].includes(b))
      b.hidden = !on
      b.style.display = on ? '' : 'none'
    }
    // Like play and pause, these icons show what a click will do.
    setIcon(ui.lines, prefs.list ? 'oneLine' : 'lines')
    hint(ui.lines, prefs.list ? 'Show only the current line' : 'Show all lines and click one to jump there')
    setIcon(ui.toggle, prefs.open ? 'hide' : 'show')
    hint(ui.toggle, prefs.open ? 'Hide subtitles' : 'Show subtitles')
    hint(ui.out, pip ? 'Put the subtitles back in the player (Alt + P)' : 'Show the subtitles in their own window (Alt + P)')
    ui.panel.hidden = !showsList()
    const c = ui.root.classList
    c.toggle('strip', !pip && prefs.open && view === 'mini')
    c.toggle('lyrics', !pip && prefs.open && view === 'full')
    c.toggle('closed', !pip && !prefs.open)
    c.toggle('full', !pip && view === 'full')
    if (!pip) {
      css(ui.root, { left: '', top: '', bottom: '', width: '', height: '' })
      css(ui.panel, { left: '', top: '', width: '', height: '' })
    }
    if (!showsList()) still()
    userScrolled = 0
    current = -2
    fresh = true
    tick()
  }

  function jump(t) {
    const a = audio()
    if (!a) return
    a.currentTime = t + 0.01
    userScrolled = 0
    current = -2
    tick()
  }

  function readSkipAmount(key) {
    try {
      const settings = JSON.parse(localStorage.getItem('absPlayerSettings') || '{}')
      return Number.isFinite(settings[key]) && settings[key] >= 0 ? settings[key] : 10
    } catch (e) {
      console.error('Failed to read the website player skip settings', e)
      return 10
    }
  }

  function savePlayerSetting(key, value) {
    try {
      const current = JSON.parse(localStorage.getItem('absPlayerSettings') || '{}')
      const settings = current && typeof current === 'object' ? current : {}
      localStorage.setItem('absPlayerSettings', JSON.stringify({ ...settings, [key]: value }))
    } catch (e) {
      console.error(`Failed to save the website player ${key} setting`, e)
    }
  }

  function savePlayerVolume(volume) {
    // The website player stores the square root of the media element volume.
    savePlayerSetting('volume', Math.sqrt(clamp(volume, 0, 1)))
  }

  function updateSkipButtons() {
    if (!ui) return
    const backward = readSkipAmount('jumpBackwardAmount')
    const forward = readSkipAmount('jumpForwardAmount')
    txt(ui.backward.lastChild, String(backward))
    hint(ui.backward, `Jump backward ${backward} seconds`)
    txt(ui.forward.lastChild, String(forward))
    hint(ui.forward, `Jump forward ${forward} seconds`)
  }

  function jumpBy(key) {
    const a = audio()
    if (!a) return
    const amount = readSkipAmount(key)
    const next = a.currentTime + (key === 'jumpForwardAmount' ? amount : -amount)
    a.currentTime = Math.max(0, Math.min(Number.isFinite(a.duration) ? a.duration : next, next))
    tick()
  }

  function formatPlaybackRate(rate) {
    return `${Number.isInteger(rate) ? rate.toFixed(1) : rate}x`
  }

  function setPlaybackRate(rate) {
    const a = audio()
    if (!a) return
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 10) return say('Choose a playback speed between 0.5x and 10x.')
    try {
      a.playbackRate = rate
      savePlayerSetting('playbackRate', rate)
      tick()
    } catch (e) {
      say(`Playback speed could not be changed (${e.message}).`)
    }
  }

  function nativeControlText(control) {
    return [
      control.getAttribute('aria-label'),
      control.getAttribute('title'),
      control.getAttribute('data-tooltip'),
      control.textContent
    ].filter(Boolean).join(' ').toLowerCase()
  }

  function clickNativeTransport(direction) {
    const transport = shell() && shell().querySelector('.player-transport')
    const controls = transport ? [...transport.querySelectorAll('button,[role="button"]')] : []
    const icon = direction === 'previous' ? 'first_page' : 'last_page'
    const directionPattern = direction === 'previous' ? /previous|first item/ : /next|last item/
    const target = controls.find((control) => {
      const text = nativeControlText(control)
      return text.includes(icon) || directionPattern.test(text)
    })
    if (!target) return say(`The website player ${direction} chapter or item control is unavailable.`)
    target.click()
  }

  function togglePlayback() {
    const a = audio()
    if (!a) return
    const root = shell()
    const control =
      root && (root.querySelector('.player-transport .player-play-btn') || root.querySelector('.player-play-btn'))
    if (!control || control.disabled) return say('The website player play/pause control is unavailable.')
    const volume = a.volume
    const revision = volumeRevision
    const token = ++playbackToggleToken
    const restoreVolume = () => {
      if (token !== playbackToggleToken || revision !== volumeRevision || audio() !== a) return
      if (Math.abs(a.volume - volume) < 0.001) return
      a.volume = volume
      savePlayerVolume(volume)
      tick()
    }
    a.addEventListener('playing', () => setTimeout(restoreVolume, 0), { once: true })
    a.addEventListener('pause', () => setTimeout(restoreVolume, 0), { once: true })
    a.addEventListener('volumechange', () => setTimeout(restoreVolume, 0), { once: true })
    control.click()
    setTimeout(restoreVolume, 120)
    tick()
  }

  function toggleMute() {
    const a = audio()
    if (!a) return
    if (a.volume > 0) {
      lastVolume = a.volume
      a.volume = 0
    } else {
      a.volume = lastVolume || 1
    }
    volumeRevision++
    savePlayerVolume(a.volume)
    tick()
  }

  function chapterAt(t, chapters = chapterTimeline) {
    return chapters.find((chapter) => t >= chapter.start && t < chapter.end) || chapters.find((chapter) => t === chapter.end) || null
  }

  function readPlayerChapters(t, duration) {
    const slider = document.querySelector('.player-track-slider-block [role="slider"]')
    if (!slider || !Number.isFinite(duration) || duration <= 0) return []
    const ticks = slider.parentElement && slider.parentElement.nextElementSibling
    const starts = ticks
      ? [...ticks.children]
          .map((marker) => Number.parseFloat(marker.style.left))
          .filter((percent) => Number.isFinite(percent) && percent >= 0 && percent < 100)
          .map((percent) => (percent / 100) * duration)
      : []
    if (starts.length) {
      const sorted = [...new Set([0, ...starts].map((start) => Math.round(start * 100) / 100))].sort((a, b) => a - b)
      return sorted
        .map((start, index) => ({ start, end: sorted[index + 1] || duration, title: '' }))
        .filter((chapter) => chapter.end > chapter.start)
    }

    try {
      const settings = JSON.parse(localStorage.getItem('absPlayerSettings') || '{}')
      if (!settings.useChapterTrack) return []
    } catch (e) {
      console.error('Failed to read the website chapter progress setting', e)
      return []
    }
    const elapsed = Number(slider.getAttribute('aria-valuenow'))
    const length = Number(slider.getAttribute('aria-valuemax'))
    if (!Number.isFinite(elapsed) || !Number.isFinite(length) || length <= 0) return []
    const start = Math.max(0, t - elapsed)
    const label = document.querySelector('.player-track-chapter-label')
    return [{ start, end: start + length, title: label ? label.textContent.trim() : '' }]
  }

  function formatTime(s) {
    if (!Number.isFinite(s) || s < 0) return '--:--'
    const n = Math.floor(s)
    const h = Math.floor(n / 3600)
    const m = Math.floor((n % 3600) / 60)
    const sec = String(n % 60).padStart(2, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
  }

  function setRangeProgress(control) {
    const max = Number(control.max)
    const value = Number(control.value)
    const share = String(max > 0 && Number.isFinite(value) ? clamp(value / max, 0, 1) : 0)
    if (control.style.getPropertyValue('--p') !== share) control.style.setProperty('--p', share)
  }

  function setTime(time, now, part = '', left = '') {
    txt(time.now, now)
    txt(time.left, left)
    txt(time.part, part)
  }

  function fillList() {
    const key = itemId + prefs.mode
    if (listFor === key) return
    listFor = key
    holding = false
    still()
    rows = []
    lit = []
    faded = []
    nowRow = null
    // Rows sit in independent blocks, so the browser can skip most of a long book.
    const parts = []
    let last = -1
    let head = 0
    data.cues.forEach((c, i) => {
      const row = button('s-row', null, 'Jump to this line', () => jump(c[0]))
      row.removeAttribute('aria-label')
      const zh = c[3] !== last ? data.zh[c[3]] : ''
      if (c[3] !== last) head = i
      last = c[3]
      row.dataset.head = head // the row that shows the Chinese for this line
      if (prefs.mode !== 'zh') row.append(el('span', 'r-en', c[2]))
      if (prefs.mode !== 'en' && zh) row.append(el('span', 'r-zh', zh))
      if (!row.childNodes.length) row.style.display = 'none'
      row.dataset.i = i
      if (i % BLOCK === 0) parts.push(el('div'))
      parts[parts.length - 1].append(row)
      rows.push(row)
    })
    ui.list.replaceChildren(...parts)
  }

  function find(t) {
    let lo = 0
    let hi = data.starts.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (data.starts[mid] <= t) lo = mid + 1
      else hi = mid
    }
    return lo - 1
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)))
  const following = () => !holding && Date.now() - userScrolled > STILL
  const showsList = () => prefs.open && (pip ? prefs.list : view === 'full')
  const winW = () => document.documentElement.clientWidth || window.innerWidth
  const winH = () => window.innerHeight

  function css(node, props) {
    for (const k in props) if (node.style[k] !== props[k]) node.style[k] = props[k]
  }

  function setScale(v) {
    if (v === scale && ui.root.style.getPropertyValue('--s')) return
    scale = v
    ui.root.style.setProperty('--s', v)
  }

  const viewOf = (s) => (s.classList.contains('fullscreen') ? 'full' : 'mini')
  function place() {
    if (pip) return fillWindow()
    const s = shell()
    if (!s) return
    if (view !== viewOf(s)) {
      view = viewOf(s)
      return apply()
    }
    if (!prefs.open) return
    setScale(1)
    const W = winW()
    const H = winH()
    if (view === 'full') return placeLines(s, W, H)
    const low = W < 900 // no room for the buttons beside the text
    ui.root.classList.toggle('low', low)
    const side = low ? 12 : ui.tools.offsetWidth + 12
    ui.root.style.setProperty('--side', `${side}px`)
    sizeBox(Math.min(960, W - 2 * side))
    const h = `${spot.h + (low ? ui.tools.offsetHeight + 6 : 0)}px`
    const page = document.documentElement.style
    if (page.getPropertyValue('--abs-strip') !== h) page.setProperty('--abs-strip', h)
  }

  // Full player. The styles put the lines beside the cover; in a narrow window they get the place of the cover.
  let linesFor = ''
  function placeLines(s, W, H) {
    const wide = W >= 1000 && H > 600
    const flat = !wide && W > H && H <= 600 // the website then puts the controls on the right
    let r = null
    if (flat) r = { left: 0, top: 52, width: W / 2, height: H - 52 }
    else if (!wide) {
      const slot = s.querySelector('.player-cover-slot')
      const b = slot && slot.getBoundingClientRect()
      r = b && b.height ? { left: 0, top: b.top, width: W, height: b.height } : { left: 0, top: 52, width: W, height: H * 0.4 }
    }
    const px = (v) => `${Math.round(v)}px`
    css(ui.panel, r ? { left: px(r.left), top: px(r.top), width: px(r.width), height: px(r.height) } : { left: '', top: '', width: '', height: '' })
    const h = ui.panel.clientHeight
    const size = px(wide ? clamp(W * 0.0215, 24, 44) : flat ? 21 : clamp(W * 0.056, 21, 32))
    const key = [W, H, h, size].join()
    if (key === linesFor) return
    linesFor = key
    ui.root.style.setProperty('--big', size)
    ui.root.style.setProperty('--ends', px(h * 0.45)) // room at both ends, so the first and the last line can be in the middle
    userScrolled = 0
    centre(nowRow)
  }

  // Font sizes at scale 1, and how wide every line of the book is at a font size of 1px.
  function measure() {
    const look = [ui.en, ui.zh].map((n) => {
      const g = getComputedStyle(n)
      const by = shrink * scale
      return { font: `${g.fontWeight} 100px ${g.fontFamily}`, size: parseFloat(g.fontSize) / by, line: parseFloat(g.lineHeight) / by }
    })
    if (!data.px) {
      const pen = document.createElement('canvas').getContext('2d')
      const widths = (font, texts) => {
        pen.font = font
        return texts.map((t) => pen.measureText(t).width / 100)
      }
      data.px = [widths(look[0].font, data.cues.map((c) => c[2])), widths(look[1].font, data.zh)]
      data.pxMax = data.px[0].reduce((a, b) => Math.max(a, b), 0)
    }
    const g = getComputedStyle(ui.box)
    return { look, padX: parseFloat(g.paddingLeft) * 2 + 2, padY: parseFloat(g.paddingTop) * 2 + 2 }
  }

  // Height that is enough for 99% of the lines at this width and scale.
  function tallEnough(look, inner, by) {
    const tall = (px, l) => (px * by <= inner ? 1 : Math.ceil((px * by) / (inner * 0.94))) * l.line * by
    const step = Math.ceil(data.cues.length / 4000)
    const need = []
    for (let i = 0; i < data.cues.length; i += step) {
      const z = data.cues[i][3]
      const en = prefs.mode === 'zh' ? 0 : tall(data.px[0][i] * look[0].size, look[0])
      const zh = prefs.mode === 'en' || !data.zh[z] ? 0 : tall(data.px[1][z] * look[1].size, look[1])
      need.push(en + zh + (en && zh ? 5 : 0))
    }
    need.sort((a, b) => a - b)
    return need[Math.floor(need.length * 0.99)]
  }

  // One block size for the whole book, so it does not change from line to line: wide enough for the
  // longest English line (if the window allows it) and tall enough for 99% of the lines.
  function sizeBox(room) {
    const key = [itemId, room, scale, prefs.mode, winW(), winH()].join()
    if (key === boxFor || !data) return
    boxFor = key
    const { look, padX, padY } = measure()
    const width = Math.min(room, Math.ceil(data.pxMax * look[0].size * scale) + padX + 6)
    const height = Math.ceil(Math.min(tallEnough(look, width - padX, scale) + padY, winH() * 0.34))
    css(ui.box, { width: `${width}px`, height: `${height}px` })
    Object.assign(spot, { w: width, h: height }) // also the size of a new pop-out window
    fit()
  }

  // In the pop-out window the block fills the window, and the text grows and shrinks with it.
  function fillWindow() {
    const W = pip.innerWidth
    const H = pip.innerHeight
    ui.root.classList.toggle('listing', showsList())
    css(ui.root, { left: '0px', top: '0px', bottom: 'auto', width: `${W}px`, height: `${H}px` })
    layoutDock(W, H)
    if (showsList()) {
      setScale(prefs.size)
      boxFor = ''
      const was = ui.panel.style.width + ui.panel.style.height
      css(ui.panel, { width: `${W}px`, height: `${H}px` })
      if (was !== ui.panel.style.width + ui.panel.style.height && following()) centre(nowRow)
      return
    }
    const key = ['pip', itemId, W, H, prefs.mode, prefs.size].join()
    if (key === boxFor || !W || !H) return
    boxFor = key
    const { look, padX, padY } = measure()
    let lo = 0.5
    let hi = 4
    for (let n = 0; n < 9; n++) {
      const mid = (lo + hi) / 2
      if (tallEnough(look, W - padX, mid) <= H - padY) lo = mid
      else hi = mid
    }
    setScale(Math.round(lo * prefs.size * 100) / 100)
    css(ui.box, { width: `${W}px`, height: `${H}px` })
    fit()
    tuck()
  }

  // Everything on one row if the window is wide, a second row if it is tall.
  function layoutDock(W, H) {
    const key = `${W}x${H}`
    if (key === dockFor) return
    dockFor = key
    // Bigger window, bigger controls: from normal size up to 2.2 times, reached on a full 1440p screen.
    zoom = Math.round(clamp(Math.min(W / 1000, H / 400), 1, 2.2) * 100) / 100
    ui.root.style.setProperty('--zoom', zoom)
    const c = ui.root.classList
    c.toggle('narrow', W < 840)
    c.toggle('slim', W < 520)
    c.toggle('tall', H >= 210)
    dockH = ui.playback.getBoundingClientRect().height
    tuck()
  }

  // While the controls are open, the subtitle moves up into the space above them and shrinks if it has to.
  function tuck() {
    if (!pip || showsList()) return
    const least = Math.min(1, 11 / (parseFloat(getComputedStyle(ui.zh).fontSize) || 18)) // keep it readable
    const by = clamp((pip.innerHeight - dockH - 6) / (ui.line.offsetHeight || 1), least, 1)
    ui.root.style.setProperty('--tuck', String(Math.round(by * 100) / 100))
    ui.root.style.setProperty('--tuck-y', `${Math.round(-dockH / 2)}px`)
  }

  // The controls open when the pointer moves in the popup and close again after a moment without movement.
  function wake() {
    if (!pip) return
    if (!ui.root.classList.contains('awake')) {
      updateSkipButtons()
      tuck()
      ui.root.classList.add('awake')
    }
    clearTimeout(idle)
    idle = setTimeout(doze, 2500)
  }
  function doze() {
    if (!pip) return
    const busy = seeking || !ui.speedMenu.hidden || ui.playback.querySelector(':focus-visible') || (inside && (ui.playback.matches(':hover') || audio()?.paused))
    if (busy) {
      clearTimeout(idle)
      idle = setTimeout(doze, 700)
      return
    }
    ui.root.classList.remove('awake')
    ui.tip.hidden = true
  }

  // ---------- Background, as in the iPhone app ----------
  // The player, the pop-out window and its full screen have the average colour of the cover at the top, fading to the
  // colour of the theme at 80% of the height. The small player shows it in its left corner.
  const THEMES = { dark: [38, 38, 38], black: [0, 0, 0], light: [255, 255, 255] }
  const NO_COVER = [55, 56, 56]
  let backFor = ''
  let look = {}
  document.head.append(
    el(
      'style',
      null,
      `html[data-abs-back] .player-shell{background:var(--abs-mini)!important}
      html[data-abs-back] .player-shell.fullscreen{background:var(--abs-back)!important}
      html[data-abs-back] .player-cover-accent-backdrop{display:none}
      html[data-abs-subs]:has(.player-shell){--media-player-height:calc(var(--player-mini-h) + var(--abs-strip,0px))}
      html[data-abs-subs] .player-shell:not(.fullscreen){background-size:100% calc(var(--player-mini-h) + var(--abs-strip,0px))!important;background-position:0 100%!important;box-shadow:none}
      @media (min-width:1000px) and (min-height:601px){
        html[data-abs-subs] .player-shell.fullscreen{--fs-pe:50vw}
        html[data-abs-subs] .player-shell.fullscreen .player-header-close{position:absolute;top:var(--fs-pt);right:calc(.5rem + var(--safe-right,0px))}
      }
      @media (max-width:999px),(max-height:600px){html[data-abs-subs] .player-shell.fullscreen .player-cover{opacity:0;pointer-events:none}}
      @media (orientation:landscape) and (max-height:600px){html[data-abs-subs] .player-shell.fullscreen{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}`
    )
  )

  // Worked out the same way as in the app: the root of the mean square of a small copy of the cover.
  function average(img) {
    const by = Math.min(1, 100 / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.max(1, Math.round(img.naturalWidth * by))
    const h = Math.max(1, Math.round(img.naturalHeight * by))
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const pen = c.getContext('2d')
    pen.drawImage(img, 0, 0, w, h)
    const d = pen.getImageData(0, 0, w, h).data
    const sum = [0, 0, 0]
    let all = 0
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255
      for (let k = 0; k < 3; k++) sum[k] += d[i + k] ** 2 * a
      all += a
    }
    return all ? sum.map((v) => Math.sqrt(v / all)) : NO_COVER
  }
  function bright(c) {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  function paintBack() {
    const s = shell()
    if (!s) return
    const theme = document.querySelector('.theme-black') ? 'black' : document.querySelector('.theme-light') ? 'light' : 'dark'
    const img = s.querySelector('.player-cover img')
    if (img && !img.complete) return // the cover is still loading
    const key = `${theme} ${img && img.naturalWidth ? img.currentSrc || img.src : ''}`
    if (key === backFor) return
    backFor = key
    let c = NO_COVER
    try {
      if (img && img.naturalWidth) c = average(img)
    } catch (e) {
      console.error('The colour of the cover could not be read', e)
    }
    if (theme === 'black') c = THEMES.black
    // Only a cover that is nearly white (or very dark in the light theme) is toned down, to keep text and buttons readable.
    else if (theme === 'light') while (bright(c) < 0.18) c = c.map((v) => v + (255 - v) * 0.05)
    else while (bright(c) > 0.3) c = c.map((v) => v * 0.96)
    const top = c.map(Math.round).join(' ')
    const end = THEMES[theme].join(' ')
    look = {
      '--abs-back': `linear-gradient(rgb(${top}),rgb(${end}) 80%)`,
      '--abs-mini': `linear-gradient(145deg,rgb(${end}/.5),rgb(${end}/.9) 20%,rgb(${end}) 60%),rgb(${top})`
    }
    dress(document)
    document.documentElement.dataset.absBack = theme
    if (pip) dress(pip.document)
    if (ui) ui.root.classList.toggle('day', theme === 'light')
  }
  function dress(d) {
    for (const k in look) d.documentElement.style.setProperty(k, look[k])
  }

  // ---------- Alt + P: subtitles in their own window ----------
  // Chrome shows an address row above every popup of a normal tab, and no page can remove it. Two windows come without it:
  // the picture-in-picture window (always on top, but it cannot go full screen) and a popup of the player opened as an app.

  function say(text) {
    const page = pip ? pip.document : document // where you are looking
    const old = page.getElementById('abs-subs-note')
    if (old) old.remove()
    const n = el('div', null, text)
    n.id = 'abs-subs-note'
    n.setAttribute('role', 'status')
    css(n, {
      position: 'fixed', zIndex: '2147483001', top: pip ? '8px' : '70px', left: '50%', transform: 'translateX(-50%)', width: 'max-content', maxWidth: 'min(460px, 90vw)', boxSizing: 'border-box', padding: pip ? '7px 12px' : '12px 18px',
      background: '#0c0c0e', color: '#fff', border: '1px solid rgba(255,255,255,.25)', borderRadius: '10px', font: '500 14px/1.5 system-ui,"Segoe UI",sans-serif'
    })
    page.body.append(n)
    setTimeout(() => n.remove(), 7000)
  }

  const asApp = () => ['standalone', 'minimal-ui', 'window-controls-overlay'].some((m) => window.matchMedia(`(display-mode: ${m})`).matches)
  function openPopup(from, size) {
    const at = from === window ? '' : `,left=${from.screenX},top=${from.screenY}`
    const w = from.open('', 'abs-subtitles', `popup=yes,width=${size.w},height=${size.h}${at},resizable=yes,scrollbars=no,location=no,toolbar=no,menubar=no`)
    if (!w) return null
    w.document.open()
    w.document.write('<!doctype html><html><head><title>Subtitles</title></head><body></body></html>')
    w.document.close()
    // Some windows open a little smaller than asked.
    setTimeout(() => pip === w && !isFull() && (w.innerWidth !== size.w || w.innerHeight !== size.h) && w.resizeBy(size.w - w.innerWidth, size.h - w.innerHeight), 250)
    return w
  }

  // Size of a maximised or full-screen window is not remembered.
  // Full screen without any border: the button, the F key or a double-click on the subtitle.
  const isFull = () => !!pip && (!!pip.document.fullscreenElement || (pip.outerWidth >= pip.screen.availWidth && pip.outerHeight >= pip.screen.availHeight))
  async function toggleFull() {
    if (!pip) return
    const d = pip.document
    if (d.fullscreenElement) return d.exitFullscreen()
    if (d.fullscreenEnabled) return goFull(pip)
    // The picture-in-picture window cannot do it, so a popup in the same place takes over.
    const old = pip
    const w = openPopup(old, { w: old.innerWidth, h: old.innerHeight })
    if (!w) return say('Full screen needs a pop-up window. Allow pop-ups for this site and try again.')
    keepWindow()
    moveTo(w)
    old.close()
    // A new window may only go full screen after a click or key press of its own.
    const ask = el('button', 's-ask', 'Click again or press any key for full screen')
    w.document.body.append(ask)
    const go = (e) => {
      w.removeEventListener('click', go, true)
      w.removeEventListener('keydown', go, true)
      ask.remove()
      if (e.key === 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      goFull(w)
    }
    w.addEventListener('click', go, true)
    w.addEventListener('keydown', go, true)
    w.focus()
  }
  function goFull(w) {
    return w.document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch((e) => say(`Full screen did not work (${e.message}).`))
  }
  function showFull() {
    const on = !!pip && !!pip.document.fullscreenElement
    attr(ui.full.firstChild.firstChild, 'd', on ? ICONS.window : ICONS.full)
    hint(ui.full, on ? 'Leave full screen (F or Esc)' : 'Full screen (F)')
  }

  async function popOut() {
    if (opening) return
    if (pip) return pip.close()
    if (!ui || !data || ui.root.hidden) return say('Start a book that has subtitles first, then press Alt + P.')
    const size = wantSize()
    opening = true
    try {
      const floating = window.documentPictureInPicture
      let w = null
      if (floating && !asApp()) w = await floating.requestWindow({ width: size.w, height: size.h }).catch(() => null)
      if (!w) w = openPopup(window, size)
      if (!w) return say('The subtitle window could not open. Allow pop-ups for this site and try again.')
      moveTo(w)
    } catch (e) {
      say(`The subtitle window could not be opened (${e.message}).`)
    } finally {
      opening = false
    }
  }

  // The popup has one size for the bar and one for the Lines list.
  const sizeKey = () => (prefs.list ? 'pipList' : 'pip')
  const wantSize = () => {
    const usual = { w: Math.max(420, spot.w || 820), h: Math.max(130, spot.h || 0) } // room for the text and the controls
    return prefs[sizeKey()] || (prefs.list ? { w: usual.w, h: 460 } : usual)
  }
  function keepWindow() {
    if (pip && pip.innerWidth && pip.innerHeight && !isFull()) prefs[sizeKey()] = { w: pip.innerWidth, h: pip.innerHeight }
  }
  function fitWindow() {
    if (!pip || isFull()) return
    const size = wantSize()
    try {
      pip.resizeTo(size.w + pip.outerWidth - pip.innerWidth, size.h + pip.outerHeight - pip.innerHeight)
    } catch {} // browsers only allow this right after a click in that window
  }

  function moveTo(w) {
    rest()
    still()
    pip = w
    seeking = ''
    seekChapter = null
    const d = w.document
    d.title = 'Subtitles'
    dress(d)
    d.head.append(el('style', null, `:root{color-scheme:dark}body:has(#abs-subs[hidden])::before{content:"No subtitles right now";position:fixed;inset:0;display:grid;place-items:center;color:#8b8b92;font:500 15px system-ui,"Segoe UI",sans-serif}html,body{margin:0;height:100%;overflow:hidden;background:var(--abs-back,#262626)}${CSS}`))
    d.body.append(ui.root)
    ui.root.classList.add('pip')
    ui.right.prepend(ui.tools)
    dockFor = ''
    inside = false
    w.addEventListener('pointermove', () => {
      inside = true
      wake()
    })
    w.addEventListener('pointerdown', wake)
    w.addEventListener('keydown', wake)
    d.documentElement.addEventListener('pointerleave', () => {
      inside = false
      clearTimeout(idle)
      idle = setTimeout(doze, 350)
    })
    prefs.open = true
    w.addEventListener('keydown', hotkey, true)
    w.addEventListener('keydown', passKey, true)
    w.addEventListener('resize', tick)
    w.addEventListener('pagehide', () => pip === w && comeBack(), { once: true })
    d.addEventListener('fullscreenchange', showFull)
    showFull()
    // Keep subtitle timing active while the main page is in the background.
    w.setInterval(tick, 150)
    w.setInterval(beat, 40)
    w.setInterval(watch, 700)
    w.setInterval(paintBack, 700)
    apply()
  }

  function comeBack() {
    if (!pip) return
    keepWindow()
    rest()
    still()
    ui.showSpeeds(false)
    clearTimeout(idle)
    pip = null
    seeking = ''
    seekChapter = null
    document.body.append(ui.root)
    ui.root.append(ui.tools)
    ui.root.classList.remove('pip', 'listing', 'awake', 'narrow', 'slim', 'tall', 'swapped')
    ui.swap.setAttribute('aria-pressed', 'false')
    ui.tip.hidden = true
    apply()
  }

  function hotkey(e) {
    if (e.code !== 'KeyP' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) popOut()
  }
  function passKey(e) {
    if (e.code === 'KeyF' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) toggleFull()
      return
    }
    if (!['Space', 'ArrowLeft', 'ArrowRight'].includes(e.code) || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    e.stopPropagation()
    document.dispatchEvent(new KeyboardEvent('keydown', { code: e.code, key: e.key, shiftKey: e.shiftKey, bubbles: true, cancelable: true }))
  }

  // The few lines that are longer than the block get slightly smaller text instead of a bigger block.
  function fit() {
    const g = getComputedStyle(ui.box)
    const room = ui.box.clientHeight - parseFloat(g.paddingTop) - parseFloat(g.paddingBottom) + 1
    shrink = 1
    ui.line.style.setProperty('--k', 1)
    while (shrink > 0.5 && ui.line.offsetHeight > room) {
      shrink = Math.round((shrink - 0.05) * 100) / 100
      ui.line.style.setProperty('--k', shrink)
    }
  }

  // ---------- Lines panel: all lines glide up together, the ones below slightly later ----------

  function still() {
    for (const g of gliding.values()) g.cancel()
    gliding.clear()
  }

  const topOf = (row) => row.offsetTop + (row.offsetParent === ui.list ? 0 : row.parentNode.offsetTop)
  const middle = (row) => clamp(topOf(row) - (ui.list.clientHeight - row.offsetHeight) / 2, 0, ui.list.scrollHeight - ui.list.clientHeight)

  // Lays out the blocks around a row before anything there is measured.
  const BLOCK = 60
  function open(row, only) {
    const l = ui.list
    const k = Math.floor(row.dataset.i / BLOCK)
    const around = [...l.children].slice(Math.max(0, k - 2), k + 3)
    l.classList.remove('free')
    if (only) {
      for (const b of l.querySelectorAll('.near')) if (!around.includes(b)) b.classList.remove('near')
    }
    if (around.every((b) => b.classList.contains('near'))) return
    const was = topOf(row)
    for (const b of around) b.classList.add('near')
    const by = topOf(row) - was
    if (by && !only) {
      l.scrollTop += by
      put = l.scrollTop
    }
  }

  function centre(row) {
    still()
    if (!row) return
    open(row, true)
    const b = row.parentNode
    const guess = `${Math.round((b.offsetHeight * BLOCK) / b.children.length)}px`
    if (b.offsetHeight) ui.list.style.setProperty('--guess', guess)
    ui.list.scrollTop = middle(row)
    put = ui.list.scrollTop
  }

  function glide(row) {
    if (!canMove()) return centre(row)
    open(row)
    const l = ui.list
    const h = l.clientHeight
    const from = l.scrollTop
    const to = middle(row)
    if (Math.abs(to - from) < 1) return
    const far = Math.abs(to - from) > h // a jump elsewhere in the book: a short glide with a fade
    const lo = (far ? to : Math.min(from, to)) - 60
    const hi = (far ? to : Math.max(from, to)) + h + 60
    const seen = [row]
    for (let n = +row.dataset.i - 1; n >= 0; n--) {
      const r = rows[n]
      if (!r.offsetHeight) continue
      if (topOf(r) + r.offsetHeight < lo) break
      seen.unshift(r)
    }
    const at = seen.length - 1
    for (let n = +row.dataset.i + 1; n < rows.length; n++) {
      const r = rows[n]
      if (!r.offsetHeight) continue
      if (topOf(r) > hi) break
      seen.push(r)
    }
    // Scroll at once, then let every row travel from where it was to its new place.
    // A row that is still moving carries on from its current position.
    const was = seen.map((r) => (far || !gliding.has(r) ? 0 : parseFloat(getComputedStyle(r).translate.split(' ')[1]) || 0))
    still()
    l.scrollTop = to
    put = l.scrollTop
    const by = far ? Math.sign(to - from) * h * 0.35 : l.scrollTop - from
    seen.forEach((r, n) => {
      const start = was[n] + by
      if (Math.abs(start) < 0.5) return
      const behind = Math.max(0, by > 0 ? n - at : at - n)
      const g = r.animate(
        { translate: [`0 ${start}px`, '0 0'] },
        { duration: 700, delay: Math.min(behind, 8) * 30, easing: EASE, fill: 'backwards' }
      )
      gliding.set(r, g)
      g.onfinish = () => gliding.get(r) === g && gliding.delete(r)
    })
    if (far) l.animate({ opacity: [0, 1] }, { duration: 380, easing: 'ease-out' })
  }

  // ---------- Normal bar: the old line slides out while the new one slides in ----------

  function rest() {
    for (const a of flow) a.cancel()
    flow = []
    leaving = false
    for (const g of ui.box.querySelectorAll('.ghost')) g.remove()
  }

  function setText(en, zh) {
    ui.en.textContent = en
    ui.zh.textContent = zh
    ui.box.classList.toggle('blank', !(en || zh))
    if (en || zh) {
      fit()
      tuck()
    }
  }

  function run(list, done) {
    flow = list
    Promise.all(list.map((a) => a.finished)).then(
      () => {
        if (flow === list) {
          if (done) done()
          rest()
        }
      },
      () => {}
    )
  }

  function show(en, zh, i, quick) {
    const box = ui.box
    const open = !box.classList.contains('blank')
    const want = !!(en || zh)
    if (want ? open && !leaving && en === ui.en.textContent && zh === ui.zh.textContent : !open || (leaving && !quick)) return
    const dir = i < shownAt ? -1 : 1
    shownAt = i
    if (quick || !canMove()) {
      rest()
      setText(en, zh)
      return
    }
    if (!want) {
      rest()
      leaving = true
      run([box.animate({ opacity: [1, 0], translate: ['0 0', '0 -8px'] }, { duration: 260, easing: 'ease-in', fill: 'forwards' })], () => setText('', ''))
      return
    }
    if (!open || leaving) {
      rest()
      setText(en, zh)
      run([box.animate({ opacity: [0, 1], translate: ['0 12px', '0 0'] }, { duration: 420, easing: EASE })])
      return
    }
    rest()
    // When two lines share one translation, only the English moves.
    const same = !!(zh && en && ui.en.textContent && zh === ui.zh.textContent)
    const part = same ? ui.en : ui.line
    const frame = box.getBoundingClientRect()
    const zoom = frame.width / box.offsetWidth || 1 // below 1 while the controls are open in the popup
    const part0 = part.getBoundingClientRect()
    const zh0 = ui.zh.getBoundingClientRect()
    const ghost = part.cloneNode(true)
    ghost.classList.add('ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.style.setProperty('--k', shrink)
    css(ghost, { width: `${part0.width / zoom}px`, marginLeft: `${-part0.width / zoom / 2}px`, top: `${(part0.top - frame.top) / zoom - 1}px` })
    setText(en, zh)
    const part1 = part.getBoundingClientRect()
    const zh1 = ui.zh.getBoundingClientRect()
    box.append(ghost)
    const push = dir * (same ? 16 : (part0.height + part1.height) / zoom / 2 + 10)
    const moves = [
      ghost.animate({ translate: ['0 0', `0 ${-push}px`], opacity: [1, 0] }, { duration: same ? 240 : 480, easing: EASE, fill: 'forwards' }),
      part.animate({ translate: [`0 ${push}px`, '0 0'], opacity: [0, 1] }, { duration: 540, easing: EASE })
    ]
    if (same && Math.abs(zh0.top - zh1.top) > 0.5) {
      moves.push(ui.zh.animate({ translate: [`0 ${(zh0.top - zh1.top) / zoom}px`, '0 0'] }, { duration: 480, easing: EASE }))
    }
    run(moves)
  }

  function tick() {
    if (!ui) return
    const a = audio()
    const on = !!(data && a && shell() && (!data.duration || !a.duration || Math.abs(a.duration - data.duration) < 5))
    ui.root.hidden = !on
    // The website makes room for the lines (see the styles under Background).
    document.documentElement.toggleAttribute('data-abs-subs', on && prefs.open && !pip)
    if (!on) return
    attr(ui.playPause.firstChild.firstChild, 'd', a.paused ? ICONS.play : ICONS.pause)
    hint(ui.playPause, a.paused ? 'Resume playback' : 'Pause playback')
    const playbackRate = Number.isFinite(a.playbackRate) ? a.playbackRate : 1
    txt(ui.speedValue, formatPlaybackRate(playbackRate))
    hint(ui.speed, `Choose playback speed; current speed is ${formatPlaybackRate(playbackRate)}`)
    for (const option of ui.speedMenu.children) attr(option, 'aria-pressed', String(Number(option.dataset.rate) === playbackRate))
    place()
    const quick = fresh
    fresh = false
    const t = a.currentTime
    const duration = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0
    ui.bookSeek.disabled = !duration
    if (seeking !== 'book') ui.bookSeek.value = String(duration ? Math.round(clamp(t / duration, 0, 1) * Number(ui.bookSeek.max)) : 0)
    const bookPercent = duration ? Math.round(clamp(t / duration, 0, 1) * 100) : 0
    setTime(ui.bookTime, formatTime(t), `${bookPercent}%`, `-${formatTime(Math.max(0, duration - t))}`)
    setRangeProgress(ui.bookSeek)
    const volume = Math.round(clamp(a.volume, 0, 1) * 100)
    if (volume > 0) lastVolume = a.volume
    if (seeking !== 'volume') ui.volumeSeek.value = String(volume)
    setRangeProgress(ui.volumeSeek)
    txt(ui.volumeValue, `${volume}%`)
    attr(ui.volumeMute.firstChild.firstChild, 'd', volume > 0 ? ICONS.sound : ICONS.muted)
    hint(ui.volumeMute, volume > 0 ? 'Mute' : 'Unmute')
    attr(ui.volumeSeek, 'title', `Volume ${volume}%`)
    chapterTimeline = data.chapters && data.chapters.length ? data.chapters : readPlayerChapters(t, duration)
    if (chapterTimeline.length && !chapterAt(t)) {
      const currentChapters = readPlayerChapters(t, duration)
      if (currentChapters.length) chapterTimeline = currentChapters
    }
    const chapter = chapterAt(t)
    ui.chapterSeek.disabled = !chapter
    if (seeking !== 'chapter') {
      ui.chapterSeek.value = String(chapter ? Math.round(clamp((t - chapter.start) / (chapter.end - chapter.start), 0, 1) * Number(ui.chapterSeek.max)) : 0)
    }
    setRangeProgress(ui.chapterSeek)
    if (chapter && !chapter.title) {
      const currentLabel = document.querySelector('.player-track-chapter-label')
      if (currentLabel) chapter.title = currentLabel.textContent.trim()
    }
    const chapterNumber = chapter ? chapterTimeline.indexOf(chapter) + 1 : 0
    txt(ui.chapterLabel, (chapter && chapter.title) || 'Chapter')
    txt(ui.chapterCount, chapter ? `${chapterNumber}/${chapterTimeline.length}` : '')
    attr(ui.chapterLabel, 'title', chapter && chapter.title ? `Chapter ${chapterNumber} of ${chapterTimeline.length}: ${chapter.title}` : 'Chapter progress')
    if (chapter) {
      const chapterDuration = chapter.end - chapter.start
      const chapterElapsed = clamp(t - chapter.start, 0, chapterDuration)
      setTime(ui.chapterTime, formatTime(chapterElapsed), `${Math.round((chapterElapsed / chapterDuration) * 100)}%`, `-${formatTime(Math.max(0, chapter.end - t))}`)
    } else setTime(ui.chapterTime, '', '', data.chapterError ? 'Unavailable' : data.chapters && !data.chapters.length ? 'No chapters' : '--:--')
    if (data.chapterError) attr(ui.chapterSeek, 'title', `Chapter progress unavailable: ${data.chapterError}`)
    else ui.chapterSeek.removeAttribute('title')
    if (!prefs.open) return show('', '', shownAt, true)
    if (showsList()) fillList()
    const i = find(t)
    const c = i >= 0 && t <= data.cues[i][1] + 2.5 ? data.cues[i] : null
    const zh = c ? data.zh[c[3]] : ''
    if (showsList()) show('', '', i, true)
    // Lines without a translation fall back to English instead of going blank.
    else show(c && (prefs.mode !== 'zh' || !zh) ? c[2] : '', c && prefs.mode !== 'en' ? zh : '', i, quick)
    if (showsList() && i !== current) {
      const old = nowRow
      for (const r of faded) if (!lit.includes(r)) r.classList.remove('was')
      for (const r of lit) {
        r.classList.remove('now', 'keep')
        r.classList.add('was')
      }
      faded = lit
      lit = []
      let n = i
      while (rows[n] && rows[n].style.display === 'none') n--
      const row = rows[n]
      if (row) {
        row.classList.remove('was')
        row.classList.add('now')
        nowRow = row
        lit = [row]
        const head = rows[row.dataset.head]
        if (head !== row) {
          head.classList.add('keep')
          lit.push(head)
        }
        if (following()) {
          userScrolled = 0
          if (old && !quick) glide(row)
          else centre(row)
        }
      }
    }
    // Back from scrolling, without waiting for the next line. While the book is paused, the list stays where it was put.
    if (userScrolled && showsList() && lit.length && !a.paused && following()) {
      userScrolled = 0
      glide(nowRow)
    }
    current = i
  }

  // Between the regular ticks, only look whether the next line has started.
  function beat() {
    const a = audio()
    if (!ui || !data || ui.root.hidden) return
    const s = !pip && shell()
    if ((s && view !== viewOf(s)) || (prefs.open && a && !a.paused && find(a.currentTime) !== current)) tick()
  }

  async function watch() {
    const id = playingItem()
    if (id === itemId) return
    itemId = id
    data = null
    current = -2
    listFor = null
    fresh = true
    if (ui) ui.root.hidden = true
    if (!id) {
      if (pip) setTimeout(() => pip && !itemId && pip.close(), 3000)
      return
    }
    const d = await load(id)
    if (itemId !== id) return
    if (!d && !cache.has(id)) {
      const n = (failed.get(id) || 0) + 1
      failed.set(id, n)
      if (n < 8) setTimeout(() => itemId === id && !data && (itemId = null), 2000 * 2 ** n)
      return
    }
    if (d) {
      try {
        d.chapters = await loadChapters(id)
        delete d.chapterError
      } catch (e) {
        d.chapters = []
        d.chapterError = e.message
        console.error('Failed to load chapter metadata for subtitle progress', e)
      }
    }
    if (itemId !== id) return
    failed.delete(id)
    data = d
    // Get the list ready before the player is opened: a long book has 20,000 lines.
    if (data) setTimeout(() => data === d && ui && prefs.open && fillList(), 1200)
    if (data && !ui) {
      build()
      ui.root.classList.toggle('day', document.documentElement.dataset.absBack === 'light')
    }
    tick()
  }

  setInterval(watch, 700)
  setInterval(tick, 150)
  setInterval(beat, 40)
  setInterval(paintBack, 250)
  window.addEventListener('resize', tick)
  window.addEventListener('keydown', hotkey, true)
})()
