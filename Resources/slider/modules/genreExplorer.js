import { makeApiRequest, getSessionInfo, getCachedUserTopGenres } from "../../Plugins/JMSFusion/runtime/api.js";
import { getConfig } from "./config.js";
import { withServer } from "./jfUrl.js";
import { openDetailsModal } from "./detailsModalLoader.js";
import { faIconHtml } from "./faIcons.js";
import { resolveSliderAssetHref } from "./assetLinks.js";
import { formatOfficialRatingLabel } from "./utils.js";
import { tagRowItemFilter } from "./tagRows.js";

const IS_MOBILE = (navigator.maxTouchPoints > 0) || (window.innerWidth <= 820);

const COMMON_FIELDS = [
  "PrimaryImageAspectRatio",
  "ImageTags",
  "CommunityRating",
  "Genres",
  "OfficialRating",
  "ProductionYear",
  "CumulativeRunTimeTicks",
  "RunTimeTicks",
].join(",");

function makeItemKey(it) {
  const id  = it?.Id ? String(it.Id) : "";
  const nm  = (it?.Name || "").trim().toLowerCase();
  const yr  = it?.ProductionYear || "";
  const pt  = (it?.ImageTags?.Primary || it?.PrimaryImageTag || "");
  return `${id}::${nm}|${yr}::${pt}`;
}

function buildPosterUrl(item, height = 540, quality = 72) {
  const tag = item.ImageTags?.Primary || item.PrimaryImageTag;
  if (!tag) return null;
  return withServer(
    `/Items/${item.Id}/Images/Primary?tag=${encodeURIComponent(tag)}&maxHeight=${height}&quality=${quality}&EnableImageEnhancers=false`
  );
}
function buildPosterUrlLQ(item) { return buildPosterUrl(item, 120, 25); }
function buildPosterUrlHQ(item) { return buildPosterUrl(item, 540, 72); }

function buildPosterSrcSet(item) {
  const hs = [240, 360, 540, 720];
  const q  = 50;
  const ar = Number(item.PrimaryImageAspectRatio) || 0.6667;
  return hs.map(h => `${buildPosterUrl(item, h, q)} ${Math.round(h * ar)}w`).join(", ");
}

function getDetailsUrl(itemId, serverId) {
  return `#/details?id=${itemId}&serverId=${encodeURIComponent(serverId)}`;
}

function getActiveExplorerServerId() {
  return __serverId || __d_serverId || __p_serverId || __t_serverId || getSessionInfo()?.serverId || "";
}

function getExplorerCardOrigin(cardEl) {
  return (
    cardEl?.querySelector?.(".cardImage") ||
    cardEl?.querySelector?.(".cardImageContainer") ||
    cardEl
  );
}

async function openExplorerCardDetails(cardEl) {
  const itemId = String(cardEl?.dataset?.itemId || "");
  if (!itemId) return;

  const backdropIndex = localStorage.getItem("jms_backdrop_index") || "0";
  try {
    await openDetailsModal({
      itemId,
      serverId: getActiveExplorerServerId(),
      preferBackdropIndex: backdropIndex,
      originEl: getExplorerCardOrigin(cardEl),
    });
  } catch (err) {
    console.warn("openDetailsModal failed (explorer card):", err);
  }
}

function bindExplorerGridDetails(grid) {
  if (!grid) return;

  grid.addEventListener('click', async (e) => {
    const card = e.target.closest('a.ge-card');
    if (!card) return;
    e.preventDefault();
    e.stopPropagation();
    await openExplorerCardDetails(card);
  }, { passive: false });

  grid.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('a.ge-card');
    if (!card) return;
    e.preventDefault();
    e.stopPropagation();
    await openExplorerCardDetails(card);
  }, { passive: false });
}

function closeActiveExplorers() {
  if (__overlay) {
    try { closeGenreExplorer(true); } catch {}
  }
  if (__d_overlay) {
    try { closeDirectorExplorer(true); } catch {}
  }
  if (__p_overlay) {
    try { closePersonalExplorer(true); } catch {}
  }
  if (__t_overlay) {
    try { closeTagRowExplorer(true); } catch {}
  }
}

(function bindDetailsModalPlayCloser() {
  if (window.__jmsGenreExplorerPlayCloseBound) return;
  window.__jmsGenreExplorerPlayCloseBound = true;
  window.addEventListener("jms:details-modal-play", () => {
    closeActiveExplorers();
  }, { passive: true });
})();

function buildLogoUrl(item, width = 220, quality = 72) {
  const tag = item.ImageTags?.Logo || item.LogoImageTag;
  if (!tag) return null;
  return withServer(
    `/Items/${item.Id}/Images/Logo?tag=${encodeURIComponent(tag)}&width=${width}&quality=${quality}`
  );
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function formatRuntime(ticks) {
  if (!ticks) return null;
  const minutes = Math.floor(ticks / 600000000);
  if (minutes < 60) return `${minutes}d`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}s ${remainingMinutes}d` : `${hours}s`;
}
function getRuntimeWithIcons(runtime) {
  const cfg = getConfig() || {};
  if (!runtime) return '';
  return runtime
    .replace(/(\d+)s/g, `$1${cfg.languageLabels?.sa || 'sa'}`)
    .replace(/(\d+)d/g, `$1${cfg.languageLabels?.dk || 'dk'}`);
}

const PLACEHOLDER_URL = resolveSliderAssetHref(
  getConfig()?.placeholderImage || "/slider/src/images/placeholder.png"
);

let __scrollActive = false;
let __scrollIdleTimer = 0;

const HYDRATION_PER_FRAME = 12;
let __hydrationQueue = [];
let __hydrationRAF = 0;

function queueHydration(fn) {
  __hydrationQueue.push(fn);
  if (!__hydrationRAF) {
    __hydrationRAF = requestAnimationFrame(flushHydrationFrame);
  }
}

function flushHydrationFrame() {
  __hydrationRAF = 0;
  if (__scrollActive) {
    return;
  }
  let budget = HYDRATION_PER_FRAME;
  while (budget-- > 0 && __hydrationQueue.length) {
    const fn = __hydrationQueue.shift();
    try { fn && fn(); } catch {}
  }
  if (__hydrationQueue.length) {
    __hydrationRAF = requestAnimationFrame(flushHydrationFrame);
  }
}

const __imgIO = new IntersectionObserver((entries) => {
  for (const ent of entries) {
    const img = ent.target;
    const data = img.__data || {};
    if (ent.isIntersecting) {
      if (!img.__hiRequested) {
        img.__hiRequested = true;
        img.__phase = 'hi';
        queueHydration(() => {
          if (!img.isConnected) return;
          if (data.hqSrcset) img.srcset = data.hqSrcset;
          if (data.hqSrc)    img.src    = data.hqSrc;
        });
      }
    } else {
      try { img.removeAttribute('srcset'); } catch {}
      if (data.lqSrc && img.src !== data.lqSrc) img.src = data.lqSrc;
      img.__phase = 'lq';
      img.__hiRequested = false;
      img.classList.add('is-lqip');
      img.__hydrated = false;
    }
  }
}, { rootMargin: '600px 0px' });

function hydrateBlurUp(img, { lqSrc, hqSrc, hqSrcset, fallback }) {
  const fb = fallback || PLACEHOLDER_URL;
  if (IS_MOBILE) {
    try { __imgIO.unobserve(img); } catch {}
    try { if (img.__onErr) img.removeEventListener('error', img.__onErr); } catch {}
    try { if (img.__onLoad) img.removeEventListener('load',  img.__onLoad); } catch {}
    delete img.__onErr;
    delete img.__onLoad;
    try { img.removeAttribute('srcset'); } catch {}
    if (hqSrcset) {
      try { img.srcset = hqSrcset; } catch {}
    }
    img.src = hqSrc || lqSrc || fb;
    img.classList.remove('is-lqip');
    img.classList.add('__hydrated');
    img.__phase = 'hi';
    img.__hiRequested = true;
    img.__hydrated = true;
    return;
  }

  img.__data = { lqSrc, hqSrc, hqSrcset, fallback: fb };
  img.__phase = 'lq';
  img.__hiRequested = false;

  try { img.removeAttribute('srcset'); } catch {}
  if (lqSrc) {
    if (img.src !== lqSrc) img.src = lqSrc;
  } else {
    img.src = fb;
  }
  img.classList.add('is-lqip');
  img.__hydrated = false;

  const onError = () => {
    if (img.__phase === 'hi') {
      try { img.removeAttribute('srcset'); } catch {}
      if (lqSrc) {
        if (img.src !== lqSrc) img.src = lqSrc;
      } else {
        img.src = fb;
      }
      img.classList.add('is-lqip');
      img.__phase = 'lq';
      img.__hiRequested = false;
    }
  };
  const onLoad = () => {
    if (img.__phase === 'hi') {
      img.classList.remove('is-lqip');
      img.__hydrated = true;
    }
  };
  img.__onErr = onError;
  img.__onLoad = onLoad;
  img.addEventListener('error', onError, { passive: true });
  img.addEventListener('load',  onLoad,  { passive: true });

  __imgIO.observe(img);
}
function unobserveImage(img) {
  try { __imgIO.unobserve(img); } catch {}
  try { img.removeEventListener('error', img.__onErr); } catch {}
  try { img.removeEventListener('load',  img.__onLoad); } catch {}
  delete img.__onErr;
  delete img.__onLoad;
  if (img) { img.removeAttribute('srcset'); }
}

function injectGEPerfStyles() {
  if (document.getElementById('ge-perf-css')) return;
  const st = document.createElement('style');
  st.id = 'ge-perf-css';
  st.textContent = `
    .genre-explorer-overlay,
    .genre-explorer,
    .ge-card,
    .ge-card .cardImage,
    .ge-card .cardBox {
      contain: none !important;
      content-visibility: visible !important;
      contain-intrinsic-size: auto !important;
      will-change: auto !important;
      backface-visibility: visible !important;
      -webkit-backface-visibility: visible !important;
    }

    .ge-card .cardBox:hover { transform: scale(1.01); }
  `;
  document.head.appendChild(st);
}

let __overlay = null;
let __abort = null;
let __busy = false;
let __startIndex = 0;
let __genre = "";
let __serverId = "";
let __io = null;
let __originPoint = null;
let __isClosing = false;

const MAX_CARDS = 600;
function pruneGridIfNeeded() {
  const grid = __overlay?.querySelector('.ge-grid');
  if (!grid) return;
  const extra = grid.children.length - MAX_CARDS;
  if (extra > 0) {
    for (let i = 0; i < extra; i++) {
      const el = grid.firstElementChild;
      if (!el) break;
      try { el.dispatchEvent(new Event('jms:cleanup')); } catch {}
      el.remove();
    }
  }
}

(function bindGlobalPointerOrigin(){
  if (window.__jmsPointerOriginBound) return;
  window.__jmsPointerOriginBound = true;
  document.addEventListener('pointerdown', (e) => {
    try { __originPoint = { x: e.clientX, y: e.clientY }; } catch {}
  }, { capture: true, passive: true });
})();


export function openGenreExplorer(genre) {
  if (__overlay) { try { closeGenreExplorer(true); } catch {} }

  __genre = String(genre || "").trim();
  const { serverId } = getSessionInfo();
  __serverId = serverId;
  __startIndex = 0;

  __overlay = document.createElement('div');
  __overlay.className = 'genre-explorer-overlay';
  __overlay.innerHTML = `
    <div class="genre-explorer" role="dialog" aria-modal="true" aria-label="Genre Explorer">
      <div class="ge-header">
        <div class="ge-title">
          ${escapeHtml(__genre)} • ${(getConfig()?.languageLabels?.all) || "Tümü"}
        </div>
        <div class="ge-actions">
          <button class="ge-close" aria-label="${(getConfig()?.languageLabels?.close) || "Kapat"}">✕</button>
        </div>
      </div>
      <div class="ge-content">
        <div class="ge-grid" role="list"></div>
        <div class="ge-empty" style="display:none">
          ${(getConfig()?.languageLabels?.noResults) || "İçerik bulunamadı"}
        </div>
        <div class="ge-sentinel"></div>
      </div>
    </div>
  `;
  document.body.appendChild(__overlay);
  injectGEPerfStyles();
  try { playOpenAnimation(__overlay); } catch {}
  const grid = __overlay.querySelector('.ge-grid');
  bindExplorerGridDetails(grid);

  window.addEventListener('hashchange', hashCloser, { passive: true });

  __overlay.querySelector('.ge-close').addEventListener('click', () => animatedCloseThen(), { passive:true });
  __overlay.addEventListener('click', (e) => {
    if (e.target === __overlay) animatedCloseThen();
  }, { passive:true });
  document.addEventListener('keydown', escCloser, { passive:true });
  const scroller = __overlay.querySelector('.ge-content');
  const onScrollPerf = () => {
    __scrollActive = true;
    if (__scrollIdleTimer) clearTimeout(__scrollIdleTimer);
    __scrollIdleTimer = setTimeout(() => {
      __scrollActive = false;
      if (!__hydrationRAF && __hydrationQueue.length) {
        __hydrationRAF = requestAnimationFrame(flushHydrationFrame);
      }
    }, 120);
  };
  scroller.addEventListener('scroll', onScrollPerf, { passive: true });
  __overlay.__onScrollPerf = onScrollPerf;
  loadMore();

  const sentinel = __overlay.querySelector('.ge-sentinel');
  __io = new IntersectionObserver((ents)=>{
    for (const ent of ents) {
      if (ent.isIntersecting) loadMore();
    }
  }, { root: scroller, rootMargin: '800px 0px' });
  __io.observe(sentinel);
}

let __d_overlay = null;
let __d_abort = null;
let __d_busy = false;
let __d_startIndex = 0;
let __d_serverId = "";
let __d_io = null;
let __d_originPoint = null;
let __d_isClosing = false;
let __d_person = { Id: "", Name: "" };

function d_playOpenAnimation(overlayEl) {
  const sheet = overlayEl;
  const dialog = overlayEl.querySelector('.genre-explorer');
  const origin = __d_originPoint || { x: (window.innerWidth/2)|0, y: (window.innerHeight/2)|0 };
  dialog.style.transformOrigin = `${origin.x}px ${origin.y}px`;
  sheet.animate([{opacity:0},{opacity:1}], {duration:220, easing:'ease-out', fill:'both'});
  dialog.animate([{transform:'scale(0.84)',opacity:0},{transform:'scale(1)',opacity:1}], {duration:280, easing:'cubic-bezier(.2,.8,.2,1)', fill:'both'});
}

function d_animatedCloseThen(cb) {
  if (!__d_overlay || __d_isClosing) { if (cb) cb(); return; }
  __d_isClosing = true;
  const sheet = __d_overlay;
  const dialog = __d_overlay.querySelector('.genre-explorer');
  const origin = __d_originPoint || { x: (window.innerWidth/2)|0, y: (window.innerHeight/2)|0 };
  dialog.style.transformOrigin = `${origin.x}px ${origin.y}px`;

  const a = sheet.animate([{opacity:1},{opacity:0}], {duration:180, easing:'ease-in', fill:'forwards'});
  const b = dialog.animate([{transform:'scale(1)',opacity:1},{transform:'scale(0.84)',opacity:0}], {duration:220, easing:'cubic-bezier(.4,0,.6,1)', fill:'forwards'});

  const done = () => { if (cb) try{cb();}catch{}; if (__d_overlay) try{closeDirectorExplorer(true);}catch{} };
  let fin = 0; const mark=()=>{ if(++fin>=2) done(); };
  a.addEventListener('finish', mark, {once:true});
  b.addEventListener('finish', mark, {once:true});
  setTimeout(mark, 260);
}

function d_escCloser(e){ if (e.key === 'Escape') d_animatedCloseThen(); }
function d_hashCloser(){ d_animatedCloseThen(); }

function d_renderIntoGrid(items){
  const grid = __d_overlay.querySelector('.ge-grid');
  const empty = __d_overlay.querySelector('.ge-empty');

  if ((!items || items.length === 0) && grid.children.length === 0) {
    empty.style.display = '';
    return;
  }
  empty.style.display = 'none';

  const frag = document.createDocumentFragment();
  for (const it of items) frag.appendChild(createCardFor(it));
  grid.appendChild(frag);
  pruneGridIfNeeded();
}

async function d_loadMore() {
  if (!__d_overlay || __d_busy) return;
  __d_busy = true;

  if (__d_abort) { try { __d_abort.abort(); } catch {} }
  __d_abort = new AbortController();

  const LIMIT = 40;
  const { userId } = getSessionInfo();
  const params = new URLSearchParams();
  params.set("IncludeItemTypes", "Movie,Series");
  params.set("Recursive", "true");
  params.set("Fields", COMMON_FIELDS);
  params.set("SortBy", "CommunityRating,DateCreated");
  params.set("SortOrder", "Descending");
  params.set("Limit", String(LIMIT));
  params.set("StartIndex", String(__d_startIndex));
  params.set("PersonIds", __d_person.Id);

  const url = `/Users/${encodeURIComponent(userId)}/Items?` + params.toString();

  try {
    const data = await makeApiRequest(url, { signal: __d_abort.signal });
    const items = Array.isArray(data?.Items) ? data.Items : [];
    d_renderIntoGrid(items);
    __d_startIndex += items.length;
    if (items.length < LIMIT) { try { __d_io?.disconnect(); } catch {} }
  } catch (e) {
    if (e?.name !== 'AbortError') console.error("Director explorer fetch error:", e);
  } finally {
    __d_busy = false;
  }
}

export function openDirectorExplorer(person) {
  if (__d_overlay) { try { closeDirectorExplorer(true); } catch {} }

  __d_person = { Id: String(person?.Id || ""), Name: String(person?.Name || "") };
  const { serverId } = getSessionInfo();
  __d_serverId = serverId;
  __d_startIndex = 0;

  __d_overlay = document.createElement('div');
  __d_overlay.className = 'genre-explorer-overlay';
  __d_overlay.innerHTML = `
    <div class="genre-explorer" role="dialog" aria-modal="true" aria-label="Director Explorer">
      <div class="ge-header">
        <div class="ge-title">
          ${escapeHtml(__d_person.Name)} • ${(getConfig()?.languageLabels?.all) || "Tümü"}
        </div>
        <div class="ge-actions">
          <button class="ge-close" aria-label="${(getConfig()?.languageLabels?.close) || "Kapat"}">✕</button>
        </div>
      </div>
      <div class="ge-content">
        <div class="ge-grid" role="list"></div>
        <div class="ge-empty" style="display:none">
          ${(getConfig()?.languageLabels?.noResults) || "İçerik bulunamadı"}
        </div>
        <div class="ge-sentinel"></div>
      </div>
    </div>
  `;
  document.body.appendChild(__d_overlay);
  injectGEPerfStyles();
  try { d_playOpenAnimation(__d_overlay); } catch {}

  const grid = __d_overlay.querySelector('.ge-grid');
  bindExplorerGridDetails(grid);

  window.addEventListener('hashchange', d_hashCloser, { passive: true });
  __d_overlay.querySelector('.ge-close').addEventListener('click', () => d_animatedCloseThen(), { passive:true });
  __d_overlay.addEventListener('click', (e) => { if (e.target === __d_overlay) d_animatedCloseThen(); }, { passive:true });
  document.addEventListener('keydown', d_escCloser, { passive:true });
  const scroller = __d_overlay.querySelector('.ge-content');
  const onScrollPerf = () => {
    __scrollActive = true;
    if (__scrollIdleTimer) clearTimeout(__scrollIdleTimer);
    __scrollIdleTimer = setTimeout(() => {
      __scrollActive = false;
      if (!__hydrationRAF && __hydrationQueue.length) {
        __hydrationRAF = requestAnimationFrame(flushHydrationFrame);
      }
    }, 120);
  };
  scroller.addEventListener('scroll', onScrollPerf, { passive: true });
  __d_overlay.__onScrollPerf = onScrollPerf;

  d_loadMore();
  const sentinel = __d_overlay.querySelector('.ge-sentinel');
  __d_io = new IntersectionObserver((ents)=>{
    for (const ent of ents) {
      if (ent.isIntersecting) d_loadMore();
    }
  }, { root: scroller, rootMargin: '800px 0px' });
  __d_io.observe(sentinel);
}

export function closeDirectorExplorer(skipAnimation = false) {
  if (!__d_overlay) return;
  try { document.removeEventListener('keydown', d_escCloser); } catch {}
  try { window.removeEventListener('hashchange', d_hashCloser); } catch {}
  try { __d_io?.disconnect(); } catch {}
  __d_io = null;
  if (__d_abort) { try { __d_abort.abort(); } catch {} __d_abort = null; }

  const cleanup = () => {
    try {
      const scroller = __d_overlay.querySelector('.ge-content');
      scroller?.removeEventListener('scroll', __d_overlay.__onScrollPerf);
      __d_overlay.__onScrollPerf = null;
    } catch {}
    __d_overlay?.remove();
    __d_overlay = null;
    __d_busy = false;
    __d_startIndex = 0;
    __d_isClosing = false;
    __d_person = { Id: "", Name: "" };
  };

  if (skipAnimation) { cleanup(); return; }
  d_animatedCloseThen(cleanup);
}

// Fork Zigerus (4.0.0.101): a tag row's own page. Clicking the row's title on the home page opens it: every film / show
// in the row's category (the row itself shows a daily 20 or a top 10), A to Z, loaded as you scroll. It is the explorer
// above shown full screen ("tag-row-page"), with a Back button; the browser's Back, Escape and any route change close it.
let __t_overlay = null;
let __t_abort = null;
let __t_busy = false;
let __t_done = false;
let __t_startIndex = 0;
let __t_serverId = "";
let __t_io = null;
let __t_row = null;
// Fork Zigerus (4.0.0.102): the home rows hand over their watched/unwatched button, one per card
let __t_playedButton = null;
let __t_isClosing = false;
let __t_pushedHistory = false;

function injectTagRowPageStyles() {
  if (document.getElementById('tag-row-page-css')) return;
  const st = document.createElement('style');
  st.id = 'tag-row-page-css';
  st.textContent = `
    .genre-explorer-overlay.tag-row-page { background: var(--lumen-bg, #0a0a0f); backdrop-filter: none; align-items: stretch; z-index: 1200; }
    .tag-row-page .genre-explorer { inline-size: 100vw; block-size: 100vh; block-size: 100dvh; max-inline-size: none; border: 0; border-radius: 0; box-shadow: none; background: var(--lumen-bg, #0a0a0f); color: var(--lumen-text, #f4f4f7); }
    .tag-row-page .ge-header { justify-content: flex-start; gap: 20px; padding: 18px clamp(16px, 4vw, 64px); background: var(--lumen-bg, #0a0a0f); border-bottom: 1px solid var(--lumen-line-strong, rgba(244,244,247,0.18)); }
    .tag-row-page .trp-back { display: inline-flex; align-items: center; gap: 10px; flex: 0 0 auto; height: 48px; padding: 0 20px 0 14px; border-radius: 999px; border: 1px solid var(--lumen-line-strong, rgba(244,244,247,0.28)); background: rgba(244,244,247,0.06); color: var(--lumen-text, #f4f4f7); font: 600 18px/1 var(--lumen-sans, system-ui, sans-serif); cursor: pointer; }
    .tag-row-page .trp-back:hover, .tag-row-page .trp-back:focus-visible { background: rgba(244,244,247,0.14); border-color: var(--lumen-accent, #29c4d4); outline: none; }
    .tag-row-page .trp-back svg { width: 22px; height: 22px; }
    .tag-row-page .trp-heading { min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; }
    .tag-row-page .ge-title { font: 400 clamp(28px, 3vw, 40px)/1.1 var(--lumen-serif, Georgia, serif); letter-spacing: 0; color: var(--lumen-text, #f4f4f7); white-space: normal; }
    .tag-row-page .trp-count { font: 500 16px/1.2 var(--lumen-mono, ui-monospace, monospace); letter-spacing: 0.06em; text-transform: uppercase; color: var(--lumen-text-72, rgba(244,244,247,0.72)); }
    .tag-row-page .ge-grid { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 18px; padding: 24px clamp(16px, 4vw, 64px) 64px; }
    .tag-row-page .ge-empty { font-size: 20px; color: var(--lumen-text-72, rgba(244,244,247,0.72)); }
    @media (max-width: 640px) {
      .tag-row-page .ge-header { gap: 12px; padding: 12px 12px; }
      .tag-row-page .trp-back span { display: none; }
      .tag-row-page .trp-back { padding: 0 13px; }
      .tag-row-page .ge-grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 12px; padding: 14px 12px 48px; }
    }
  `;
  document.head.appendChild(st);
}

function t_countLabel(total, row) {
  const labels = getConfig()?.languageLabels || {};
  const n = Math.max(0, Number(total) || 0);
  const show = row?.show === "Series" ? "Series" : row?.show === "Both" ? "Both" : "Movie";
  const one = show === "Series" ? (labels.tagRowPageShow || "show") : show === "Both" ? (labels.tagRowPageTitle || "title") : (labels.tagRowPageFilm || "film");
  const many = show === "Series" ? (labels.tagRowPageShows || "shows") : show === "Both" ? (labels.tagRowPageTitles || "titles") : (labels.tagRowPageFilms || "films");
  return `${n} ${n === 1 ? one : many}`;
}

function t_escCloser(e) {
  if (e.key !== 'Escape') return;
  // the details popup opens above this page; its own Escape closes it first
  if (document.querySelector('#jms-details-modal-root')?.style?.visibility === 'visible') return;
  closeTagRowExplorer();
}
function t_hashCloser() { __t_pushedHistory = false; closeTagRowExplorer(true); }
function t_popCloser() { __t_pushedHistory = false; closeTagRowExplorer(true); }

async function t_loadMore() {
  if (!__t_overlay || __t_busy || __t_done) return;
  __t_busy = true;
  const overlay = __t_overlay;
  __t_abort = new AbortController();

  const LIMIT = 60;
  const { userId } = getSessionInfo();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(tagRowItemFilter(__t_row))) params.set(key, value);
  params.set("Recursive", "true");
  params.set("Fields", COMMON_FIELDS);
  params.set("EnableUserData", "true");
  params.set("SortBy", "SortName");
  params.set("SortOrder", "Ascending");
  params.set("Limit", String(LIMIT));
  params.set("StartIndex", String(__t_startIndex));
  params.set("EnableTotalRecordCount", "true");

  try {
    const data = await makeApiRequest(`/Users/${encodeURIComponent(userId)}/Items?` + params.toString(), { signal: __t_abort.signal });
    if (__t_overlay !== overlay) return;
    const items = Array.isArray(data?.Items) ? data.Items : [];
    const grid = overlay.querySelector('.ge-grid');
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const card = createCardFor(it);
      if (__t_playedButton) {
        try {
          card.classList.add("has-mark-watched");
          card.querySelector(".cardBox")?.appendChild(__t_playedButton(it));
        } catch (e) { console.warn("tag row page: played button failed:", e); }
      }
      frag.appendChild(card);
    }
    grid.appendChild(frag);
    __t_startIndex += items.length;

    const total = Number(data?.TotalRecordCount);
    const known = Number.isFinite(total) && total >= __t_startIndex ? total : null;
    if (items.length < LIMIT || (known !== null && __t_startIndex >= known)) {
      __t_done = true;
      try { __t_io?.disconnect(); } catch {}
    }
    const countEl = overlay.querySelector('.trp-count');
    if (countEl) countEl.textContent = t_countLabel(known !== null ? known : __t_startIndex, __t_row);
    overlay.querySelector('.ge-empty').style.display = grid.children.length ? 'none' : '';
  } catch (e) {
    if (e?.name !== 'AbortError') console.error("Tag row page fetch error:", e);
  } finally {
    __t_busy = false;
  }
  // a tall screen can show the whole first page: keep loading while the end marker is still in view
  try {
    if (__t_overlay === overlay && !__t_done) {
      const scroller = overlay.querySelector('.ge-content');
      const sentinel = overlay.querySelector('.ge-sentinel');
      if (sentinel.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom + 800) t_loadMore();
    }
  } catch {}
}

export function openTagRowExplorer(row, { playedButton = null } = {}) {
  if (!row || !Array.isArray(row.tags) || !row.tags.length) return;
  closeActiveExplorers();
  __t_playedButton = typeof playedButton === "function" ? playedButton : null;

  const labels = getConfig()?.languageLabels || {};
  __t_row = row;
  __t_serverId = getSessionInfo()?.serverId || "";
  __t_startIndex = 0;
  __t_done = false;
  __t_isClosing = false;
  const titleText = String(row.title || row.tags.join(", "));
  const backText = labels.tagRowPageBack || "Back";

  __t_overlay = document.createElement('div');
  __t_overlay.className = 'genre-explorer-overlay tag-row-page';
  __t_overlay.dataset.tagRowId = String(row.id || "");
  __t_overlay.innerHTML = `
    <div class="genre-explorer" role="dialog" aria-modal="true" aria-label="${escapeHtml(titleText)}">
      <div class="ge-header">
        <button type="button" class="trp-back" aria-label="${escapeHtml(backText)}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/></svg>
          <span>${escapeHtml(backText)}</span>
        </button>
        <div class="trp-heading">
          <div class="ge-title">${escapeHtml(titleText)}</div>
          <div class="trp-count" aria-live="polite"></div>
        </div>
      </div>
      <div class="ge-content">
        <div class="ge-grid" role="list"></div>
        <div class="ge-empty" style="display:none">${escapeHtml(labels.noResults || "No results found")}</div>
        <div class="ge-sentinel"></div>
      </div>
    </div>
  `;
  document.body.appendChild(__t_overlay);
  injectGEPerfStyles();
  injectTagRowPageStyles();
  try { __t_overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out', fill: 'both' }); } catch {}

  bindExplorerGridDetails(__t_overlay.querySelector('.ge-grid'));
  __t_overlay.querySelector('.trp-back').addEventListener('click', () => closeTagRowExplorer(), { passive: true });
  document.addEventListener('keydown', t_escCloser, { passive: true });

  // One history entry, so the browser's (or the phone's) Back closes the page and stays on home.
  __t_pushedHistory = false;
  try {
    history.pushState({ ...(history.state || {}), jmsTagRowPage: String(row.id || "1") }, "");
    __t_pushedHistory = true;
  } catch {}
  window.addEventListener('popstate', t_popCloser, { passive: true });
  window.addEventListener('hashchange', t_hashCloser, { passive: true });

  const scroller = __t_overlay.querySelector('.ge-content');
  const onScrollPerf = () => {
    __scrollActive = true;
    if (__scrollIdleTimer) clearTimeout(__scrollIdleTimer);
    __scrollIdleTimer = setTimeout(() => {
      __scrollActive = false;
      if (!__hydrationRAF && __hydrationQueue.length) {
        __hydrationRAF = requestAnimationFrame(flushHydrationFrame);
      }
    }, 120);
  };
  scroller.addEventListener('scroll', onScrollPerf, { passive: true });
  __t_overlay.__onScrollPerf = onScrollPerf;

  t_loadMore();
  __t_io = new IntersectionObserver((ents) => {
    for (const ent of ents) {
      if (ent.isIntersecting) t_loadMore();
    }
  }, { root: scroller, rootMargin: '800px 0px' });
  __t_io.observe(__t_overlay.querySelector('.ge-sentinel'));
  try { __t_overlay.querySelector('.trp-back').focus({ preventScroll: true }); } catch {}
}

export function closeTagRowExplorer(skipAnimation = false) {
  if (!__t_overlay || __t_isClosing) return;
  __t_isClosing = true;
  const overlay = __t_overlay;
  try { document.removeEventListener('keydown', t_escCloser); } catch {}
  try { window.removeEventListener('hashchange', t_hashCloser); } catch {}
  try { window.removeEventListener('popstate', t_popCloser); } catch {}
  try { __t_io?.disconnect(); } catch {}
  __t_io = null;
  if (__t_abort) { try { __t_abort.abort(); } catch {} __t_abort = null; }
  // Closed by the Back button or Escape: take our own history entry back off, so Back is not left pointing at it.
  // Never on the other closes (playback starting, a route change): by then the router may have pushed its own entry,
  // and going back would leave the page it just opened.
  if (__t_pushedHistory && !skipAnimation) {
    __t_pushedHistory = false;
    try { if (history.state?.jmsTagRowPage) history.back(); } catch {}
  }

  const cleanup = () => {
    try {
      overlay.querySelector('.ge-content')?.removeEventListener('scroll', overlay.__onScrollPerf);
      overlay.__onScrollPerf = null;
    } catch {}
    try { overlay.querySelectorAll('.ge-card').forEach((el) => el.dispatchEvent(new Event('jms:cleanup'))); } catch {}
    overlay.remove();
    if (__t_overlay === overlay) {
      __t_overlay = null;
      __t_row = null;
      __t_busy = false;
      __t_done = false;
      __t_startIndex = 0;
      __t_serverId = "";
    }
    __t_isClosing = false;
  };

  if (skipAnimation) { cleanup(); return; }
  let finished = false;
  const done = () => { if (finished) return; finished = true; cleanup(); };
  try {
    overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-in', fill: 'forwards' }).addEventListener('finish', done, { once: true });
  } catch {}
  setTimeout(done, 200);
}

export function closeGenreExplorer(skipAnimation = false) {
  if (!__overlay) return;
  try { document.removeEventListener('keydown', escCloser); } catch {}
  try { window.removeEventListener('hashchange', hashCloser); } catch {}

  try {
    const scroller = __overlay.querySelector('.ge-content');
    scroller?.removeEventListener('scroll', __overlay.__onScrollPerf);
    __overlay.__onScrollPerf = null;
  } catch {}

  try { __io?.disconnect(); } catch {}
  __io = null;
  if (__abort) { try { __abort.abort(); } catch {} __abort = null; }

  const cleanup = () => {
    __overlay?.remove();
    __overlay = null;
    __busy = false;
    __startIndex = 0;
    __genre = "";
    __isClosing = false;
  };

  if (skipAnimation) {
    cleanup();
    return;
  }
  animatedCloseThen(cleanup);
}

function playOpenAnimation(overlayEl) {
  const sheet = overlayEl;
  const dialog = overlayEl.querySelector('.genre-explorer');
  const origin = __originPoint || { x: (window.innerWidth/2)|0, y: (window.innerHeight/2)|0 };

  const setOrigin = (el) => { el.style.transformOrigin = `${origin.x}px ${origin.y}px`; };
  setOrigin(dialog);

  sheet.animate(
    [{ opacity: 0 }, { opacity: 1 }],
    { duration: 220, easing: 'ease-out', fill: 'both' }
  );

  dialog.animate(
    [{ transform: 'scale(0.84)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
    { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }
  );
}

function animatedCloseThen(cb) {
  if (!__overlay || __isClosing) { if (cb) cb(); return; }
  __isClosing = true;
  const sheet = __overlay;
  const dialog = __overlay.querySelector('.genre-explorer');
  const origin = __originPoint || { x: (window.innerWidth/2)|0, y: (window.innerHeight/2)|0 };

  const setOrigin = (el) => { el.style.transformOrigin = `${origin.x}px ${origin.y}px`; };
  setOrigin(dialog);

  const sheetAnim = sheet.animate(
    [{ opacity: 1 }, { opacity: 0 }],
    { duration: 180, easing: 'ease-in', fill: 'forwards' }
  );
  const dlgAnim = dialog.animate(
    [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.84)', opacity: 0 }],
    { duration: 220, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' }
  );

  const done = () => {
    if (cb) { try { cb(); } catch {} }
    if (__overlay) { try { closeGenreExplorer(true); } catch {} }
  };

  let finished = 0;
  const mark = () => { finished++; if (finished >= 2) done(); };
  sheetAnim.addEventListener('finish', mark, { once: true });
  dlgAnim.addEventListener('finish', mark, { once: true });
  setTimeout(mark, 260);
}

function escCloser(e){ if (e.key === 'Escape') animatedCloseThen(); }
function hashCloser(){ animatedCloseThen(); }

async function loadMore() {
  if (!__overlay || __busy) return;
  __busy = true;

  if (__abort) { try { __abort.abort(); } catch {} }
  __abort = new AbortController();

  const LIMIT = 40;
  const { userId } = getSessionInfo();
  const url =
    `/Users/${encodeURIComponent(userId)}/Items?` +
    `IncludeItemTypes=Movie,Series&Recursive=true&` +
    `Genres=${encodeURIComponent(__genre)}&Fields=${COMMON_FIELDS}&` +
    `SortBy=CommunityRating,DateCreated&SortOrder=Descending&Limit=${LIMIT}&StartIndex=${__startIndex}`;

  try {
    const data = await makeApiRequest(url, { signal: __abort.signal });
    const items = Array.isArray(data?.Items) ? data.Items : [];
    renderIntoGrid(items);
    __startIndex += items.length;
    if (items.length < LIMIT) { try { __io?.disconnect(); } catch {} }
  } catch (e) {
    if (e?.name !== 'AbortError') console.error("Genre explorer fetch error:", e);
  } finally {
    __busy = false;
  }
}

function renderIntoGrid(items){
  const grid = __overlay.querySelector('.ge-grid');
  const empty = __overlay.querySelector('.ge-empty');

  if ((!items || items.length === 0) && grid.children.length === 0) {
    empty.style.display = '';
    return;
  }
  empty.style.display = 'none';

  const frag = document.createDocumentFragment();
  for (const it of items) {
    const card = createCardFor(it);
    frag.appendChild(card);
  }
  grid.appendChild(frag);
  pruneGridIfNeeded();
}

function createCardFor(item) {
  const serverId = __serverId || __p_serverId || __t_serverId || "";
  const posterUrlHQ = buildPosterUrlHQ(item);
  const posterSetHQ = posterUrlHQ ? buildPosterSrcSet(item) : "";
  const posterUrlLQ = buildPosterUrlLQ(item);
  const isSeries = item.Type === "Series";
  const cfg = getConfig() || {};
  const typeLabel = isSeries
    ? ((cfg.languageLabels && cfg.languageLabels.dizi) || "Dizi")
    : ((cfg.languageLabels && cfg.languageLabels.film) || "Film");
  const typeIcon = isSeries ? 'tv' : 'film';

  const ageChip = formatOfficialRatingLabel(item.OfficialRating || "");
  const year = item.ProductionYear || "";
  const runtimeTicks = isSeries ? item.CumulativeRunTimeTicks : item.RunTimeTicks;
  const runtime = formatRuntime(runtimeTicks);
  const runtimeText = runtime ? getRuntimeWithIcons(runtime) : "";
  const genresText = Array.isArray(item.Genres) ? item.Genres.slice(0, 3).join(", ") : "";

  const community = Number.isFinite(item.CommunityRating)
    ? `<div class="community-rating" title="Community Rating">⭐ ${Number(item.CommunityRating).toFixed(1)}</div>`
    : "";

  const a = document.createElement('a');
  a.className = 'card ge-card personal-recs-card';
  a.href = getDetailsUrl(item.Id, serverId);
  a.setAttribute('role','listitem');
  a.dataset.itemId = item.Id;
  a.setAttribute('data-key', makeItemKey(item));

  a.innerHTML = `
    <div class="cardBox">
      <div class="cardImageContainer">
        <img class="cardImage" alt="${escapeHtml(item.Name)}" loading="lazy" decoding="async">
        <div class="prc-top-badges">
          ${community}
          <div class="prc-type-badge">
            ${faIconHtml(typeIcon, "prc-type-icon")}
            ${escapeHtml(typeLabel)}
          </div>
        </div>
        <div class="prc-gradient"></div>
        <div class="prc-overlay">
          <div class="prc-titleline">
            ${escapeHtml(item.Name || "")}
          </div>
          <div class="prc-meta">
            ${ageChip ? `<span class="prc-age">${ageChip}</span><span class="prc-dot">•</span>` : ""}
            ${year ? `<span class="prc-year">${year}</span><span class="prc-dot">•</span>` : ""}
            ${runtimeText ? `<span class="prc-runtime">${runtimeText}</span>` : ""}
          </div>
          ${genresText ? `<div class="prc-genres">${escapeHtml(genresText)}</div>` : ""}
        </div>
      </div>
    </div>
  `;

  const img = a.querySelector('.cardImage');
  try { img.setAttribute('sizes', '(max-width: 640px) 45vw, (max-width: 1200px) 22vw, 220px'); } catch {}
  if (posterUrlHQ) {
    hydrateBlurUp(img, {
      lqSrc: posterUrlLQ,
      hqSrc: posterUrlHQ,
      hqSrcset: posterSetHQ,
      fallback: PLACEHOLDER_URL
    });
  } else {
    try { img.style.display = 'none'; } catch {}
    const noImg = document.createElement('div');
    noImg.className = 'prc-noimg-label';
    noImg.textContent =
      (cfg.languageLabels && (cfg.languageLabels.noImage || cfg.languageLabels.loadingText))
      || 'Görsel yok';
    noImg.style.minHeight = '220px';
    noImg.style.display = 'flex';
    noImg.style.alignItems = 'center';
    noImg.style.justifyContent = 'center';
    noImg.style.textAlign = 'center';
    noImg.style.padding = '12px';
    noImg.style.fontWeight = '600';
    a.querySelector('.cardImageContainer')?.prepend(noImg);
  }

  a.addEventListener('jms:cleanup', () => {
    unobserveImage(img);
  }, { once: true });

  return a;
}


let __p_overlay = null;
let __p_abort = null;
let __p_busy = false;
let __p_startIndex = 0;
let __p_serverId = "";
let __p_io = null;
let __p_originPoint = null;
let __p_isClosing = false;
let __p_seenIds = new Set();
let __p_seenKeys = new Set();
let __p_topGenres = [];
let __p_genreStartIndex = 0;
let __p_fallbackStartIndex = 0;
let __p_genreDone = false;
let __p_fallbackDone = false;

function p_playOpenAnimation(overlayEl) {
  const sheet = overlayEl;
  const dialog = overlayEl.querySelector('.genre-explorer');
  const origin = __p_originPoint || { x: (window.innerWidth/2)|0, y: (window.innerHeight/2)|0 };
  dialog.style.transformOrigin = `${origin.x}px ${origin.y}px`;
  sheet.animate([{opacity:0},{opacity:1}], {duration:220, easing:'ease-out', fill:'both'});
  dialog.animate([{transform:'scale(0.84)',opacity:0},{transform:'scale(1)',opacity:1}], {duration:280, easing:'cubic-bezier(.2,.8,.2,1)', fill:'both'});
}

function p_animatedCloseThen(cb) {
  if (!__p_overlay || __p_isClosing) { if (cb) cb(); return; }
  __p_isClosing = true;
  const sheet = __p_overlay;
  const dialog = __p_overlay.querySelector('.genre-explorer');
  const origin = __p_originPoint || { x: (window.innerWidth/2)|0, y: (window.innerHeight/2)|0 };
  dialog.style.transformOrigin = `${origin.x}px ${origin.y}px`;

  const a = sheet.animate([{opacity:1},{opacity:0}], {duration:180, easing:'ease-in', fill:'forwards'});
  const b = dialog.animate([{transform:'scale(1)',opacity:1},{transform:'scale(0.84)',opacity:0}], {duration:220, easing:'cubic-bezier(.4,0,.6,1)', fill:'forwards'});
  const done = () => { if (cb) try{cb();}catch{}; if (__p_overlay) try{closePersonalExplorer(true);}catch{} };
  let fin = 0; const mark=()=>{ if(++fin>=2) done(); };
  a.addEventListener('finish', mark, {once:true}); b.addEventListener('finish', mark, {once:true}); setTimeout(mark,260);
}

function p_escCloser(e){ if (e.key === 'Escape') p_animatedCloseThen(); }
function p_hashCloser(){ p_animatedCloseThen(); }

async function p_loadMore() {
  if (!__p_overlay || __p_busy) return;
  __p_busy = true;

  if (__p_abort) { try { __p_abort.abort(); } catch {} }
  __p_abort = new AbortController();

  const LIMIT = 40;
  const { userId } = getSessionInfo();
  if (!Array.isArray(__p_topGenres) || !__p_topGenres.length) {
    try {
      __p_topGenres = await getCachedUserTopGenres(3);
    } catch {
      __p_topGenres = [];
    }
    __p_genreDone = !__p_topGenres.length;
  }

  try {
    const unique = [];
    let attempts = 0;

    const fetchSourceBatch = async ({ genres = null, startIndex = 0, limit = 80 } = {}) => {
      const params = new URLSearchParams();
      params.set("IncludeItemTypes", "Movie,Series");
      params.set("Recursive", "true");
      params.set("Filters", "IsUnplayed");
      params.set("Fields", COMMON_FIELDS);
      params.set("SortBy", genres?.length ? "CommunityRating,DateCreated" : "Random,CommunityRating,DateCreated");
      params.set("SortOrder", "Descending");
      params.set("Limit", String(limit));
      params.set("StartIndex", String(startIndex));
      if (genres?.length) params.set("Genres", genres.join("|"));

      const url = `/Users/${encodeURIComponent(userId)}/Items?` + params.toString();
      const data = await makeApiRequest(url, { signal: __p_abort.signal });
      return Array.isArray(data?.Items) ? data.Items : [];
    };

    const appendUniqueItems = (items) => {
      for (const it of items) {
        if (!it?.Id) continue;
        const k = makeItemKey(it);
        if (!k || __p_seenKeys.has(k)) continue;
        __p_seenKeys.add(k);
        __p_seenIds.add(it.Id);
        unique.push(it);
        if (unique.length >= LIMIT) break;
      }
    };

    while (unique.length < LIMIT && attempts < 6 && (!__p_genreDone || !__p_fallbackDone)) {
      attempts++;
      let roundProgress = false;

      if (!__p_genreDone && unique.length < LIMIT) {
        const genreBatch = await fetchSourceBatch({
          genres: __p_topGenres,
          startIndex: __p_genreStartIndex,
          limit: Math.max(LIMIT * 2, 80),
        });
        if (genreBatch.length) roundProgress = true;
        __p_genreStartIndex += genreBatch.length;
        if (genreBatch.length < Math.max(LIMIT * 2, 80)) __p_genreDone = true;
        appendUniqueItems(genreBatch);
      }

      if (!__p_fallbackDone && unique.length < LIMIT) {
        const fallbackBatch = await fetchSourceBatch({
          startIndex: __p_fallbackStartIndex,
          limit: Math.max(LIMIT * 2, 80),
        });
        if (fallbackBatch.length) roundProgress = true;
        __p_fallbackStartIndex += fallbackBatch.length;
        if (fallbackBatch.length < Math.max(LIMIT * 2, 80)) __p_fallbackDone = true;
        appendUniqueItems(fallbackBatch);
      }

      if (!roundProgress) break;
    }

    const items = unique.slice(0, LIMIT);
    p_renderIntoGrid(items);
    __p_startIndex += items.length;
    if ((!items.length && __p_genreDone && __p_fallbackDone) || ((__p_genreDone && __p_fallbackDone) && items.length < LIMIT)) {
      try { __p_io?.disconnect(); } catch {}
    }
  } catch (e) {
    if (e?.name !== 'AbortError') console.error("Personal explorer fetch error:", e);
  } finally {
    __p_busy = false;
  }
}

function p_renderIntoGrid(items){
  const grid = __p_overlay.querySelector('.ge-grid');
  const empty = __p_overlay.querySelector('.ge-empty');

  if ((!items || items.length === 0) && grid.children.length === 0) {
    empty.style.display = '';
    return;
  }
  empty.style.display = 'none';

  const frag = document.createDocumentFragment();
  for (const it of items) frag.appendChild(createCardFor(it));
  grid.appendChild(frag);
  pruneGridIfNeeded();
}

export function openPersonalExplorer() {
  if (__p_overlay) { try { closePersonalExplorer(true); } catch {} }

  const { serverId } = getSessionInfo();
  __p_serverId = serverId;
  __p_startIndex = 0;
  __p_seenIds.clear?.();
  __p_seenKeys.clear?.();
  __p_topGenres = [];
  __p_genreStartIndex = 0;
  __p_fallbackStartIndex = 0;
  __p_genreDone = false;
  __p_fallbackDone = false;
  __p_overlay = document.createElement('div');
  __p_overlay.className = 'genre-explorer-overlay';
  __p_overlay.innerHTML = `
    <div class="genre-explorer" role="dialog" aria-modal="true" aria-label="Personal Explorer">
      <div class="ge-header">
        <div class="ge-title">
          ${(getConfig()?.languageLabels?.personalRecommendations) || "Sana Özel Öneriler"} • ${(getConfig()?.languageLabels?.all) || "Tümü"}
        </div>
        <div class="ge-actions">
          <button class="ge-close" aria-label="${(getConfig()?.languageLabels?.close) || "Kapat"}">✕</button>
        </div>
      </div>
      <div class="ge-content">
        <div class="ge-grid" role="list"></div>
        <div class="ge-empty" style="display:none">
          ${(getConfig()?.languageLabels?.noResults) || "İçerik bulunamadı"}
        </div>
        <div class="ge-sentinel"></div>
      </div>
    </div>
  `;
  document.body.appendChild(__p_overlay);
  injectGEPerfStyles();
  try { p_playOpenAnimation(__p_overlay); } catch {}

  const grid = __p_overlay.querySelector('.ge-grid');
  bindExplorerGridDetails(grid);

  window.addEventListener('hashchange', p_hashCloser, { passive: true });
  __p_overlay.querySelector('.ge-close').addEventListener('click', () => p_animatedCloseThen(), { passive:true });
  __p_overlay.addEventListener('click', (e) => { if (e.target === __p_overlay) p_animatedCloseThen(); }, { passive:true });
  document.addEventListener('keydown', p_escCloser, { passive:true });
  const scroller = __p_overlay.querySelector('.ge-content');
  const onScrollPerf = () => {
    __scrollActive = true;
    if (__scrollIdleTimer) clearTimeout(__scrollIdleTimer);
    __scrollIdleTimer = setTimeout(() => {
      __scrollActive = false;
      if (!__hydrationRAF && __hydrationQueue.length) {
        __hydrationRAF = requestAnimationFrame(flushHydrationFrame);
      }
    }, 120);
  };
  scroller.addEventListener('scroll', onScrollPerf, { passive: true });
  __p_overlay.__onScrollPerf = onScrollPerf;

  p_loadMore();
  const sentinel = __p_overlay.querySelector('.ge-sentinel');
  __p_io = new IntersectionObserver((ents)=>{
    for (const ent of ents) {
      if (ent.isIntersecting) p_loadMore();
    }
  }, { root: scroller, rootMargin: '800px 0px' });
  __p_io.observe(sentinel);
}

export function closePersonalExplorer(skipAnimation = false) {
  if (!__p_overlay) return;
  try { document.removeEventListener('keydown', p_escCloser); } catch {}
  try { window.removeEventListener('hashchange', p_hashCloser); } catch {}
  try { __p_io?.disconnect(); } catch {}
  __p_io = null;
  if (__p_abort) { try { __p_abort.abort(); } catch {} __p_abort = null; }
  const cleanup = () => {
    try {
      const scroller = __p_overlay.querySelector('.ge-content');
      scroller?.removeEventListener('scroll', __p_overlay.__onScrollPerf);
      __p_overlay.__onScrollPerf = null;
    } catch {}
    __p_overlay?.remove();
    __p_overlay = null;
    __p_busy = false;
    __p_startIndex = 0;
    __p_isClosing = false;
    __p_seenIds.clear?.();
    __p_seenKeys.clear?.();
    __p_topGenres = [];
    __p_genreStartIndex = 0;
    __p_fallbackStartIndex = 0;
    __p_genreDone = false;
    __p_fallbackDone = false;
  };
  if (skipAnimation) { cleanup(); return; }
  p_animatedCloseThen(cleanup);
}
