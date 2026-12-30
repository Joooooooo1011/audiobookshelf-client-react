/* Runs in the player page inside the Windows program, before the page's own scripts.
 * It gives the subtitle window (opened by subtitles.js with Alt + P) what only a program can do:
 * no title bar, moving and resizing by hand, staying on top. The web player itself is not changed.
 */
(() => {
  'use strict'
  if (window.top !== window || !window.chrome || !window.chrome.webview || window.__absDesktop) return
  const post = (m) => window.chrome.webview.postMessage(m)
  const state = (window.__absDesktop = { onTop: true })
  // Without this, subtitles.js would choose the browser's picture-in-picture window.
  try {
    Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true })
  } catch {}

  const realOpen = window.open.bind(window)
  window.open = (...args) => {
    const w = realOpen(...args)
    if (w && args[1] === 'abs-subtitles') setTimeout(() => dress(w), 0) // subtitles.js fills the window first
    return w
  }

  const PIN = 'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z'
  const EDGES = { l: 'ew', r: 'ew', t: 'ns', b: 'ns', tl: 'nwse', br: 'nwse', tr: 'nesw', bl: 'nesw' }

  function dress(w) {
    const d = w.document
    const root = d.getElementById('abs-subs')
    if (w.closed || !root) return
    w.resizeTo = (W, H) => post({ t: 'resize', w: W - (w.outerWidth - w.innerWidth), h: H - (w.outerHeight - w.innerHeight) })
    w.resizeBy = (x, y) => post({ t: 'resize', w: w.innerWidth + x, h: w.innerHeight + y })
    w.close = () => {
      w.dispatchEvent(new w.Event('pagehide')) // subtitles.js takes the lines back into the page
      post({ t: 'close' })
    }

    const css = d.createElement('style')
    css.textContent = `
      .d-edge{position:fixed;z-index:2147483000;touch-action:none}
      .d-edge.l,.d-edge.r{top:0;bottom:0;width:5px}.d-edge.t,.d-edge.b{left:0;right:0;height:5px}
      .d-edge.l,.d-edge.tl,.d-edge.bl{left:0}.d-edge.r,.d-edge.tr,.d-edge.br{right:0}
      .d-edge.t,.d-edge.tl,.d-edge.tr{top:0}.d-edge.b,.d-edge.bl,.d-edge.br{bottom:0}
      .d-edge.tl,.d-edge.tr,.d-edge.bl,.d-edge.br{width:12px;height:12px}
      :fullscreen .d-edge{display:none}
      #abs-subs.pip .s-list{user-select:none;-webkit-user-select:none}
      #abs-subs.pip .s-box{user-select:none;-webkit-user-select:none}
      @media (max-width:879px){#abs-subs.pip:not(.tall) .s-volume-value{display:none}}`
    d.head.append(css)
    for (const e in EDGES) {
      const n = d.createElement('div')
      n.className = `d-edge ${e}`
      n.style.cursor = `${EDGES[e]}-resize`
      n.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return
        ev.preventDefault()
        post({ t: 'edge', e })
      })
      d.body.append(n)
    }

    // Always on top: a button beside the one for full screen.
    let pin = root.querySelector('.s-pin')
    const full = root.querySelector('.s-full')
    if (!pin && full) {
      pin = d.createElement('button')
      pin.type = 'button'
      pin.className = 's-round s-pin'
      const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 24 24')
      svg.setAttribute('aria-hidden', 'true')
      const path = d.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('d', PIN)
      svg.append(path)
      pin.append(svg)
      pin.addEventListener('click', () => {
        state.onTop = !state.onTop
        showPin(pin)
        post({ t: 'pin', on: state.onTop })
      })
      full.before(pin)
    }
    if (pin) showPin(pin)

    // Hold and move anywhere except on the controls to move the window. A click without moving still works as before.
    let from = null
    let moved = false
    w.addEventListener('pointerdown', (e) => {
      moved = false
      from = null
      const t = e.target
      if (e.button !== 0 || !t.closest || t.closest('.d-edge,input,.s-ask,.s-playback button')) return
      const list = t.closest('.s-list')
      if (list && e.clientX > list.getBoundingClientRect().left + list.clientWidth) return // the scroll bar
      from = [e.clientX, e.clientY]
    }, true)
    w.addEventListener('pointermove', (e) => {
      if (!from) return
      if (!(e.buttons & 1)) return void (from = null)
      if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 5) return
      from = null
      moved = true
      if (!d.fullscreenElement) post({ t: 'drag' })
    }, true)
    w.addEventListener('pointerup', () => (from = null), true)
    w.addEventListener('click', (e) => {
      if (!moved) return
      moved = false
      e.preventDefault()
      e.stopPropagation()
    }, true)
    post({ t: 'ready' })
  }

  function showPin(pin) {
    const label = state.onTop ? 'Always on top: on' : 'Always on top: off'
    pin.title = label
    pin.setAttribute('aria-label', label)
    pin.setAttribute('aria-pressed', String(state.onTop))
  }

  // Called by the program for the shortcuts that work in every program.
  state.play = () => {
    const b = document.querySelector('.player-play-btn')
    if (b) b.click()
  }
  state.jump = (key) => document.dispatchEvent(new KeyboardEvent('keydown', { code: key, key, bubbles: true, cancelable: true }))
  state.subtitles = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true, bubbles: true, cancelable: true }))
  state.pause = () => {
    const a = document.getElementById('audio-player')
    if (a && !a.paused) state.play()
  }
})()
