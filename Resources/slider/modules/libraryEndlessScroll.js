// Fork Zigerus (4.0.0.105): the Movies / Shows library pages scroll without pages.
//
// 1. A page size of 2,000. Jellyfin's web client splits a library into pages of 100 with Previous / Next buttons. Its
//    own "Library page size" setting is raised here, so a library of up to 2,000 titles comes in one request and the
//    client draws every card itself: sorting, filters, the letter picker, the card menus and the watched ticks all stay
//    Jellyfin's own. Not 0 ("no paging"): that would also make Shows > Episodes draw every episode at once (6,395 on
//    the server this was written for), and with 0 the client's toolbar still draws "1-100 of N" and arrows that drop
//    titles. Above 2,000 the client's own arrows page as before, 2,000 at a time. The setting lives in the browser
//    (localStorage "<userId>-libraryPageSize"), not on the server, and the view reads it every time it draws, so it is
//    set here for whoever is signed in. A list the client fetched with the old page size is reused for up to a minute
//    (its query cache), then replaced.
//
// 2. The toolbar. When everything fits on one page the client still shows "1-865 of 865" and two greyed-out arrows.
//    The label is reduced to the total and the arrows are hidden while neither can be pressed. A page position left
//    over from the old page size (stored per library) is put back to the start once, when the size is first raised.
//
// 3. Only the rows near the screen are drawn. Every card stays in the page (they are the client's), but the rows more
//    than a few screens away are hidden with one CSS rule and replaced by padding of the same height, so the page keeps
//    its full length, the scroll bar is honest and Back returns to the same place. Measured on the bench with 865 and
//    3,000 titles this beat both "draw everything" and content-visibility in every phase of a scroll. It is only used
//    on a grid whose rows are all one height, and it switches itself off if the page height does not come out as
//    computed.
//
// 4. The settings window's :has() rules. settings.css and lumen-monwui.css style the settings window with selectors
//    such as ".setting-item:has(> input[type=checkbox])" and "body:has(#settings-modal...)". While they are in the
//    page, Chromium restyles the whole document after every DOM change anywhere (a poster arriving is one), which on
//    a long page was most of the scroll cost. They are parked (selector swapped for one that matches nothing) while no
//    settings window is on screen and put back the moment one is.

const STYLE_ID = "jms-library-endless-scroll";
const WINDOW_STYLE_ID = "jms-library-window";
const PAGE_SIZE = "2000";
const WINDOW_ATTR = "data-jms-windowed";
const MIN_CARDS = 150;      // below this the whole grid is drawn, as before
const OVERSCAN_ROWS = 6;    // rows kept drawn above and below the screen
const SHIFT_ROWS = 3;       // the window moves once the screen is this close to its edge

// ---- 1. paging off ---------------------------------------------------------------------------------------------------

function currentUserId() {
  try { return String(window.ApiClient?.getCurrentUserId?.() || "").trim(); } catch { return ""; }
}

// The web client's own user settings object. Its toolbar keeps a copy of the page size and refreshes that copy only
// when this object announces a change, so the value has to go in through its setter; written to localStorage alone the
// list is fetched 2,000 at a time while the toolbar goes on counting in hundreds until the next reload.
let clientSettings = null;
let settingsSearches = 0;
function findClientSettings() {
  if (clientSettings) return clientSettings;
  if (settingsSearches >= 5) return null;     // not there in this client: the plain localStorage write is used
  settingsSearches++;
  const lists = [];
  try {
    for (const key of Object.getOwnPropertyNames(window)) {
      if (/^webpackChunk/i.test(key) && Array.isArray(window[key])) lists.push(window[key]);
    }
  } catch {}
  for (const list of lists) {
    try {
      let req = null;
      list.push([[`jms-library-scroll-${Date.now()}`], {}, (r) => { req = r; }]);
      if (typeof req !== "function" || !req.m) continue;
      // This build keeps no module cache to look through, so the settings module is found by its source and asked
      // for by id. It is one the client loaded long ago, so asking for it runs nothing new.
      for (const id of Object.keys(req.m)) {
        let source = "";
        try { source = Function.prototype.toString.call(req.m[id]); } catch { continue; }
        if (!source.includes('"libraryPageSize"') || !source.includes("currentUserId")) continue;
        let exported;
        try { exported = req(id); } catch { continue; }
        if (!exported || typeof exported !== "object") continue;
        for (const name of Object.keys(exported)) {
          let value;
          try { value = exported[name]; } catch { continue; }
          if (value && typeof value === "object" && typeof value.libraryPageSize === "function"
              && typeof value.set === "function" && "currentUserId" in value) {
            clientSettings = value;
            return value;
          }
        }
      }
    } catch {}
  }
  return null;
}

// Tell the client's listeners the page size is to be read again (the same call its own setter makes).
function announcePageSize(settings) {
  try {
    const listeners = settings?._callbacks?.change;
    if (!Array.isArray(listeners)) return;
    for (const fn of listeners.slice()) {
      try { fn.call(settings, { type: "change" }, "libraryPageSize"); } catch {}
    }
  } catch {}
}

let announcedFor = "";   // the user the client has been told about, this page load

function applyPageSize(lastTry = false) {
  const userId = currentUserId();
  if (!userId) return false;
  const key = `${userId}-libraryPageSize`;
  try {
    const settings = findClientSettings();
    const mine = settings && String(settings.currentUserId || "") === userId ? settings : null;
    if (settings && !mine && !lastTry) return false;     // the client has not switched to this user yet
    if (localStorage.getItem(key) !== PAGE_SIZE) {
      resetPagePositions();
      if (mine) mine.libraryPageSize(PAGE_SIZE);         // writes the same key and announces it
      if (localStorage.getItem(key) !== PAGE_SIZE) localStorage.setItem(key, PAGE_SIZE);
      announcedFor = userId;
    } else if (mine && announcedFor !== userId) {
      // already set by an earlier visit: the toolbar's copy may have been taken before anyone was signed in
      announcedFor = userId;
      announcePageSize(mine);
    }
    return true;
  } catch {
    return false;
  }
}

// ---- 2. the toolbar --------------------------------------------------------------------------------------------------

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .MuiAppBar-root .MuiToolbar-root .MuiButtonGroup-root:has(> button[title="Previous"]):not(:has(> button:not(:disabled))),
    .MuiAppBar-root .MuiToolbar-root .MuiButtonGroup-root:has(> button > svg[data-testid^="ArrowBack"]):has(> button > svg[data-testid^="ArrowForward"]):not(:has(> button:not(:disabled))) {
      display: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

// "movies - <libraryId>" and the like: {"ViewMode":..., "SortBy":..., "StartIndex":200}
function resetPagePositions() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const raw = key ? localStorage.getItem(key) : null;
      if (!raw || raw.length > 4000 || !raw.includes('"StartIndex"') || !raw.includes('"ViewMode"')) continue;
      let value;
      try { value = JSON.parse(raw); } catch { continue; }
      if (value && typeof value === "object" && Number(value.StartIndex) > 0) {
        value.StartIndex = 0;
        localStorage.setItem(key, JSON.stringify(value));
      }
    }
  } catch {}
}

// "1-865 of 865" -> "865" (only when the one page holds everything; "1-2,000 of 6,395" stays).
// The text node is kept (only its value changes), so the client can still update it.
const PAGE_LABEL = /^\s*(\d[\d.,\u00a0\u202f ]*?)\s*-\s*(\d[\d.,\u00a0\u202f ]*?)\D+?(\d[\d.,\u00a0\u202f ]*?)\s*$/;
const digits = (text) => String(text || "").replace(/\D/g, "");
function fixPageLabel(bar) {
  for (const label of bar.querySelectorAll(".MuiToolbar-root .MuiChip-label")) {
    const node = label.firstChild;
    if (!node || node.nodeType !== 3 || label.childNodes.length !== 1) continue;
    const m = PAGE_LABEL.exec(node.nodeValue || "");
    if (m && digits(m[1]) === "1" && digits(m[2]) === digits(m[3])) node.nodeValue = m[3];
  }
}

let labelObserver = null;
let labelBar = null;
function watchPageLabel() {
  const bar = document.querySelector(".MuiAppBar-root");
  if (!bar) return false;
  if (bar !== labelBar) {
    try { labelObserver?.disconnect(); } catch {}
    labelBar = bar;
    labelObserver = new MutationObserver(() => fixPageLabel(bar));
    labelObserver.observe(bar, { subtree: true, childList: true, characterData: true });
  }
  fixPageLabel(bar);
  return true;
}

// ---- 3. only the rows near the screen are drawn ----------------------------------------------------------------------

const win = {
  container: null,   // the grid being windowed
  observer: null,    // its child list (sort change, filter, more titles)
  resize: null,      // its height (the cards changed shape)
  count: 0,
  cols: 0,
  rowHeight: 0,
  rows: 0,
  padTop: 0,
  padBottom: 0,
  from: -1,
  to: -1,
  key: "",           // what the measurements were taken for
  refused: new WeakSet(),   // grids whose height did not come out as computed
};

function windowStyle() {
  let style = document.getElementById(WINDOW_STYLE_ID);
  if (!style) {
    style = document.createElement("style");
    style.id = WINDOW_STYLE_ID;
    (document.head || document.documentElement).appendChild(style);
  }
  return style;
}

function clearWindow() {
  const style = document.getElementById(WINDOW_STYLE_ID);
  if (style && style.textContent) style.textContent = "";
  win.from = -1;
  win.to = -1;
}

function releaseContainer() {
  clearWindow();
  try { win.observer?.disconnect(); } catch {}
  try { win.resize?.disconnect(); } catch {}
  win.observer = null;
  win.resize = null;
  try { win.container?.removeAttribute(WINDOW_ATTR); } catch {}
  win.container = null;
  win.count = 0;
  win.rowHeight = 0;
  win.key = "";
}

function findGrid() {
  for (const el of document.querySelectorAll(".libraryPage:not(.hide) .itemsContainer.vertical-wrap")) {
    if (el.offsetParent !== null || el.getClientRects().length) return el;
  }
  return null;
}

// Measured with nothing hidden: columns, the height of one row, the grid's own padding.
function measure(container) {
  clearWindow();
  const cards = container.children;
  const count = cards.length;
  if (count < MIN_CARDS) return false;
  const first = cards[0];
  if (!first.classList.contains("card")) return false;
  const top0 = first.getBoundingClientRect().top;
  let cols = 0;
  for (let i = 1; i < Math.min(count, 80); i++) {
    if (cards[i].getBoundingClientRect().top > top0 + 4) { cols = i; break; }
  }
  if (!cols) return false;
  const rowHeight = cards[cols].getBoundingClientRect().top - top0;
  if (!(rowHeight > 40)) return false;
  // every row the same height? compare the second and third row, and the grid's height as a whole
  if (count > cols * 2) {
    const third = cards[cols * 2].getBoundingClientRect().top - cards[cols].getBoundingClientRect().top;
    if (Math.abs(third - rowHeight) > 1) return false;
  }
  const cs = getComputedStyle(container);
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;
  const rows = Math.ceil(count / cols);
  const inner = container.getBoundingClientRect().height - padTop - padBottom
    - (parseFloat(cs.borderTopWidth) || 0) - (parseFloat(cs.borderBottomWidth) || 0);
  if (Math.abs(inner - rows * rowHeight) > Math.max(4, rowHeight * 0.25)) return false;
  Object.assign(win, { count, cols, rowHeight, rows, padTop, padBottom });
  return true;
}

function applyWindow(force = false) {
  const container = win.container;
  if (!container || !container.isConnected || !win.rowHeight) return;
  // where the first row would be if nothing were hidden
  const gridTop = container.getBoundingClientRect().top + win.padTop;
  const firstVisible = Math.max(0, Math.floor(-gridTop / win.rowHeight));
  const visible = Math.ceil(window.innerHeight / win.rowHeight) + 1;
  if (!force && win.from >= 0
    && (firstVisible - SHIFT_ROWS >= win.from || win.from === 0)
    && (firstVisible + visible + SHIFT_ROWS <= win.to || win.to === win.rows)) return;
  const from = Math.max(0, firstVisible - OVERSCAN_ROWS);
  const to = Math.min(win.rows, firstVisible + visible + OVERSCAN_ROWS);
  if (from === win.from && to === win.to) return;
  win.from = from;
  win.to = to;
  const sel = `.itemsContainer[${WINDOW_ATTR}="1"]`;
  const before = from * win.cols;
  const after = to * win.cols + 1;
  windowStyle().textContent = `
    ${before > 0 ? `${sel} > :nth-child(-n+${before}),` : ""}
    ${sel} > :nth-child(n+${after}) { display: none !important; }
    ${sel} {
      padding-top: ${win.padTop + from * win.rowHeight}px !important;
      padding-bottom: ${win.padBottom + (win.rows - to) * win.rowHeight}px !important;
    }
  `;
}

// Do the drawn rows still have the measured height and column count? ("View settings" can change the card shape
// without changing the number of cards or the width.)
function geometryHolds(grid) {
  if (win.from < 0) return true;
  const cards = grid.children;
  const i = win.from * win.cols;
  if (i + win.cols >= cards.length) return true;
  const top = cards[i].getBoundingClientRect().top;
  if (Math.abs(cards[i + win.cols - 1].getBoundingClientRect().top - top) > 1) return false;
  return Math.abs(cards[i + win.cols].getBoundingClientRect().top - top - win.rowHeight) <= 1;
}

// The library page itself is watched too: switching to List View and back replaces the grid without a page change,
// and by then the grid's own observers have been let go.
let watchedPage = null;
let pageObserver = null;
function watchLibraryPage() {
  const page = document.querySelector(".libraryPage:not(.hide)");
  if (page === watchedPage) return;
  try { pageObserver?.disconnect(); } catch {}
  watchedPage = page;
  if (!page) return;
  pageObserver = new MutationObserver(() => scheduleSetUp(200));
  pageObserver.observe(page, { childList: true, subtree: true });
}

function setUpWindow() {
  watchLibraryPage();
  const grid = findGrid();
  if (!grid || win.refused.has(grid)) { if (win.container) releaseContainer(); return; }
  if (grid !== win.container) {
    releaseContainer();
    win.container = grid;
    grid.setAttribute(WINDOW_ATTR, "1");
    win.observer = new MutationObserver(() => scheduleSetUp());
    win.observer.observe(grid, { childList: true });
    try {
      win.resize?.disconnect();
      // the grid's height only changes when the cards change shape: the window itself keeps it constant
      win.resize = new ResizeObserver(() => scheduleSetUp());
      win.resize.observe(grid);
    } catch {}
  }
  // measuring shows every card for a moment, so it is only done when the grid or the window width changed
  const key = `${grid.children.length}:${window.innerWidth}:${grid.clientWidth}`;
  if (key === win.key && win.rowHeight && geometryHolds(grid)) { applyWindow(); return; }
  const scrollBefore = window.scrollY;
  win.key = key;
  if (!measure(grid)) { clearWindow(); win.rowHeight = 0; return; }
  applyWindow(true);
  // the page must be exactly as tall as it was with every card drawn
  const expected = win.padTop + win.padBottom + win.rows * win.rowHeight;
  const cs = getComputedStyle(grid);
  const actual = grid.getBoundingClientRect().height
    - (parseFloat(cs.borderTopWidth) || 0) - (parseFloat(cs.borderBottomWidth) || 0);
  if (Math.abs(actual - expected) > 2) {
    win.refused.add(grid);
    releaseContainer();
    return;
  }
  if (Math.abs(window.scrollY - scrollBefore) > 1) window.scrollTo(window.scrollX, scrollBefore);
}

let setUpTimer = 0;
function scheduleSetUp(delay = 120) {
  if (setUpTimer) clearTimeout(setUpTimer);
  setUpTimer = setTimeout(() => { setUpTimer = 0; try { setUpWindow(); } catch (e) { console.warn("library window:", e); releaseContainer(); } }, delay);
}

let scrollFrame = 0;
function onScroll() {
  if (scrollFrame || !win.container) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    try { applyWindow(); } catch {}
  });
}

// ---- 4. the settings window's :has() rules ---------------------------------------------------------------------------

const HAS_GATE = /settings-modal/;   // every selector of the rule must be scoped to a settings window
const PARKED_SELECTOR = "jms-parked-rule";
let parked = [];            // [rule, original selector]
let gateFrame = 0;
let gateOpen = null;        // is a settings window on screen (null = not looked yet)

// A settings window that is on screen. Closed ones can stay in the page hidden (the lyrics window does), so each one
// found is also watched for being shown again.
const watchedModals = new WeakSet();
let modalAttrObserver = null;
function settingsWindowExists() {
  const found = new Set(document.getElementsByClassName("settings-modal"));
  const byId = document.getElementById("settings-modal");
  if (byId) found.add(byId);
  let shown = false;
  for (const el of found) {
    if (!watchedModals.has(el) && modalAttrObserver) {
      watchedModals.add(el);
      modalAttrObserver.observe(el, { attributes: true, attributeFilter: ["style", "class", "hidden"] });
    }
    if (!shown && el.getClientRects().length > 0) shown = true;
  }
  return shown;
}

function splitSelectorList(text) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  out.push(text.slice(start));
  return out;
}

function parkRules() {
  const walk = (owner) => {
    let rules;
    try { rules = owner.cssRules; } catch { return; }
    if (!rules) return;
    for (const rule of rules) {
      if (rule.cssRules && typeof rule.selectorText !== "string") { walk(rule); continue; }
      const sel = rule.selectorText;
      if (typeof sel !== "string" || !sel.includes(":has(")) continue;
      if (!splitSelectorList(sel).every((one) => HAS_GATE.test(one))) continue;
      try {
        rule.selectorText = PARKED_SELECTOR;
        if (rule.selectorText !== sel) parked.push([rule, sel]);
      } catch {}
    }
  };
  for (const sheet of document.styleSheets) {
    const id = sheet.ownerNode?.id || "";
    if (id === STYLE_ID || id === WINDOW_STYLE_ID) continue;
    walk(sheet);
  }
}

function unparkRules() {
  for (const [rule, sel] of parked) {
    try { rule.selectorText = sel; } catch {}
  }
  parked = [];
}

function syncHasGate() {
  gateOpen = settingsWindowExists();
  if (gateOpen) { if (parked.length) unparkRules(); }
  else parkRules();   // also picks up stylesheets that arrived since the last pass
}

function watchHasGate() {
  const check = () => {
    if (gateFrame) return;
    gateFrame = requestAnimationFrame(() => {
      gateFrame = 0;
      // only the transition matters here; new stylesheets are picked up by the timed passes below
      if (settingsWindowExists() !== gateOpen) syncHasGate();
    });
  };
  const start = () => {
    if (!document.body) { setTimeout(start, 200); return; }
    modalAttrObserver = new MutationObserver(check);
    new MutationObserver(check).observe(document.body, { childList: true, subtree: true });
    syncHasGate();
  };
  start();
  // the plugin's stylesheets arrive over the first seconds
  for (const ms of [1500, 4000, 10000, 30000]) setTimeout(syncHasGate, ms);
}

// ---- start -----------------------------------------------------------------------------------------------------------

let pageTimer = null;
function onPageChange() {
  applyPageSize();
  syncHasGate();
  // the toolbar and the grid are drawn a moment after the page changes, and the grid fills in after its request
  if (pageTimer) clearInterval(pageTimer);
  let tries = 0;
  pageTimer = setInterval(() => {
    watchPageLabel();
    try { setUpWindow(); } catch (e) { console.warn("library window:", e); releaseContainer(); }
    if (++tries >= 24) { clearInterval(pageTimer); pageTimer = null; }
  }, 500);
}

export function initLibraryEndlessScroll() {
  if (window.__jmsLibraryEndlessScroll) return;
  window.__jmsLibraryEndlessScroll = true;
  try { ensureStyle(); } catch {}
  try { watchHasGate(); } catch (e) { console.warn("has gate:", e); }

  // The user is not known until sign-in has finished, and can change (sign out, profile switch).
  if (!applyPageSize()) {
    let tries = 0;
    const timer = setInterval(() => {
      if (applyPageSize(++tries >= 120) || tries >= 120) clearInterval(timer);
    }, 500);
  }
  window.addEventListener("hashchange", onPageChange, true);
  document.addEventListener("viewshow", onPageChange, true);
  window.addEventListener("scroll", onScroll, { passive: true, capture: true });
  window.addEventListener("resize", () => scheduleSetUp(200), { passive: true });
  onPageChange();
}
