// ST-FIRM WATCHER - shared brain (v5)
//  * Price ticks come straight from Binance (websocket) in YOUR browser; the server supplies structure + paper book.
//  * Tap the small badge under the price to SYNC the HUD to your MT5 SELL price (not while the market is closed).
//  * Placeholders from the first design (fake broker names, 2.12 lots, TARGET LOCKED...) are bound to live state.
//  * Safe on every page: missing elements are skipped, never thrown.
const API_BASE = "https://st-firm-backend.onrender.com";
const WS_URLS = ["wss://stream.binance.com:9443/ws/paxgusdt@bookTicker",
                 "wss://stream.binance.com:443/ws/paxgusdt@bookTicker"];
const LS_OFFSET = "stfirm_offset", LS_TOKEN = "stfirm_token";
const WS_QUIET_MS = 180000;                 // a quiet market is normal; only a closed socket counts as dead

// ---------- helpers
const $all = (id) => document.querySelectorAll(`[id="${id}"]`);          // also catches duplicate ids
const setText = (id, txt) => $all(id).forEach(el => { el.textContent = txt; });
const fmt = (v, ok = true) => (ok && Number.isFinite(v) && v !== 0) ? v.toFixed(2) : "----.--";
const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
};

// ---------- 1. LIVE EAT CLOCK
function updateEATClock() {
    const els = document.querySelectorAll('.eat-live-clock');
    if (!els.length) return;
    const n = new Date();
    const t = `EAT ${String((n.getUTCHours() + 3) % 24).padStart(2, '0')}:${String(n.getUTCMinutes()).padStart(2, '0')}:${String(n.getUTCSeconds()).padStart(2, '0')}`;
    els.forEach(el => el.textContent = t);
}
setInterval(updateEATClock, 1000);
updateEATClock();

// ---------- 2. STATE
const ws = { bid: null, ask: null, ts: 0, sock: null, tries: 0 };
let lastServer = null;                      // last good /market response
let localOffset = (() => { const v = parseFloat(store.get(LS_OFFSET)); return Number.isFinite(v) ? v : null; })();
let lastShown = null, lastRender = 0, resynced = false;

const wsOpen = () => !!(ws.sock && ws.sock.readyState === 1);
const wsFresh = () => ws.bid !== null && wsOpen() && (Date.now() - ws.ts) < WS_QUIET_MS;
const srvFeed = () => (lastServer && lastServer.feed) ? lastServer.feed : null;
const marketClosed = () => !!(lastServer && lastServer.market_open === false);

function activeOffset() {
    if (localOffset !== null) return localOffset;                       // your MT5 sync wins
    const f = srvFeed();
    return (f && f.calibrated) ? (f.offset || 0) : 0;
}

// ---------- 3. BINANCE WEBSOCKET (browser -> Binance, no Render hop)
function connectWS() {
    if (typeof WebSocket === 'undefined') return;
    let sock;
    try { sock = new WebSocket(WS_URLS[ws.tries % WS_URLS.length]); } catch (e) { return scheduleReconnect(); }
    ws.sock = sock;
    sock.onmessage = (ev) => {
        try {
            const d = JSON.parse(ev.data);
            const bid = parseFloat(d.b);
            if (Number.isFinite(bid)) {
                ws.bid = bid; ws.ask = parseFloat(d.a); ws.ts = Date.now(); ws.tries = 0;
                scheduleRender();
            }
        } catch (e) { /* ignore bad frame */ }
    };
    sock.onclose = scheduleReconnect;
    sock.onerror = () => { try { sock.close(); } catch (e) { /* ignore */ } };
}
function scheduleReconnect() {
    ws.tries++;
    setTimeout(connectWS, Math.min(1000 * Math.pow(2, Math.min(ws.tries, 4)), 15000));
}

// ---------- 4. PRICE + FEED BADGE
function ensureFeedBadge() {
    let b = document.getElementById('feed-badge');
    if (b) return b;
    const hp = document.getElementById('header-price');
    if (!hp || !hp.parentElement) return null;
    b = document.createElement('div');
    b.id = 'feed-badge';
    b.style.cssText = 'font:700 8px/10px "JetBrains Mono",monospace;letter-spacing:.08em;text-align:right;margin-top:2px;padding:6px 2px 2px 8px;cursor:pointer;';
    if (b.addEventListener) b.addEventListener('click', syncToBroker);
    hp.parentElement.appendChild(b);
    return b;
}
function showFeed(label, color, title) {
    const b = ensureFeedBadge();
    if (!b) return;
    b.textContent = label; b.style.color = color; b.title = title || '';
}

function currentPrice() {
    if (wsFresh()) return { price: ws.bid + activeOffset(), live: true };
    const f = srvFeed();
    if (f && f.ok) {
        // server price + YOUR sync (the server may not know it) - never show an unsynced price under a SYNCED badge
        if (localOffset !== null && f.raw_price != null) return { price: f.raw_price + localOffset, live: false };
        return { price: parseFloat(lastServer.current_price), live: false };
    }
    return null;
}

function flash(up) {
    ['header-price', 'compass-price'].forEach(id => $all(id).forEach(el => {
        el.style.color = up ? '#56e5a9' : '#ffb4ab';
        setTimeout(() => { el.style.color = ''; }, 160);
    }));
}

function renderPrice() {
    const cp = currentPrice();
    const f = srvFeed();
    const bolt = wsFresh() ? ' ⚡' : '';
    if (!cp) {
        setText('header-price', '----.--'); setText('compass-price', '----.--');
        return;
    }
    const txt = cp.price.toFixed(2);
    setText('header-price', txt); setText('compass-price', txt);
    if (lastShown !== null && cp.price !== lastShown) flash(cp.price > lastShown);
    lastShown = cp.price;

    const hasToken = !!store.get(LS_TOKEN);
    if (marketClosed()) showFeed('MKT CLOSED' + bolt, '#ffc174', 'Broker market is closed: its price is frozen. Do not sync now. Prices shown are the gold token (PAXG), which trades 24/7.');
    else if (localOffset !== null) showFeed((hasToken ? 'SYNCED' : 'SYNCED·SCREEN') + bolt, '#56e5a9',
        hasToken ? `Aligned to your MT5 (offset ${localOffset.toFixed(2)}). Tap to re-sync.`
                 : 'Aligned on this screen only. The server (AI + levels) still sees a proxy: tap again and paste your ADMIN_TOKEN.');
    else if (f && f.calibrated) showFeed('LIVE' + bolt, '#56e5a9', `Auto-aligned to spot (offset ${f.offset}). Tap to sync to your MT5.`);
    else showFeed('PROXY' + bolt, '#ffc174', 'Gold-token price, not exact XAUUSD. TAP to sync to the price on your MT5.');
}
function scheduleRender() {
    const now = Date.now();
    if (now - lastRender < 80) return;          // max ~12 repaints/second
    lastRender = now;
    renderPrice();
}

// ---------- 5. SYNC TO YOUR BROKER (MT5)
async function pushOffset(offset, force) {
    const token = store.get(LS_TOKEN);
    if (!token) return { status: 'no-token' };
    try {
        const r = await fetch(`${API_BASE}/api/v1/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
            body: JSON.stringify(offset === null ? { clear: true } : { offset, force: !!force })
        });
        if (r.status === 401) store.del(LS_TOKEN);
        return await r.json();
    } catch (e) { return { status: 'error' }; }
}

async function syncToBroker() {
    const f = srvFeed();
    const live = wsFresh() ? ws.bid : (f && f.raw_price != null ? f.raw_price : null);
    if (live === null) { alert('No live price yet. Wait a second and tap again.'); return; }
    let force = false;
    if (marketClosed()) {
        if (!confirm('The broker market is CLOSED, so your MT5 price is frozen. Syncing now will be wrong when it reopens. Sync anyway?')) return;
        force = true;
    }
    const txt = prompt('Type the SELL price you see on your MT5 right now (example 3650.83).\nType CLEAR to remove the sync.');
    if (txt === null) return;
    if (txt.trim().toUpperCase() === 'CLEAR') {
        localOffset = null; store.del(LS_OFFSET); await pushOffset(null); renderPrice(); return;
    }
    const mt5 = parseFloat(txt);
    if (!Number.isFinite(mt5) || mt5 < 100) { alert('That does not look like a gold price.'); return; }
    const off = mt5 - live;
    if (Math.abs(off) > 0.05 * live) { alert('That is more than 5% away from the live price. Check the number.'); return; }
    localOffset = off; store.set(LS_OFFSET, String(off));
    renderPrice();
    if (!store.get(LS_TOKEN)) {
        const tok = prompt('Paste your ADMIN_TOKEN so the server (levels + AI) uses the same sync. Cancel = this screen only.');
        if (tok && tok.trim()) store.set(LS_TOKEN, tok.trim());
    }
    const res = await pushOffset(off, force);
    if (res && res.status === 'ok') showFeed('SYNCED ✓', '#56e5a9', 'Screen and server are aligned to your MT5.');
    else if (res && res.status === 'error' && res.message) alert(res.message);
}

// ---------- 6. PLACEHOLDER BINDING (design leftovers -> live state)
const paperOf = () => (lastServer && lastServer.paper) ? lastServer.paper : null;
const plannedLots = () => {
    const ex = lastServer && lastServer.execution;
    return ex && ex.lots > 0 ? ex.lots : 0;
};
const isSynced = () => localOffset !== null || (srvFeed() && srvFeed().calibrated);
const feedLive = () => wsFresh() || !!(srvFeed() && srvFeed().ok);

function classify(el, t) {
    if (el.__stf) return el.__stf;
    let k = null;
    const leaf = !el.children || el.children.length === 0;
    if (leaf) {
        if (/^TARGET LOCKED$/.test(t)) k = 'target';
        else if (/^MT5 CONNECTED$/.test(t)) k = 'conn';
        else if (/^MT5 CONNECTED.*PEPPERSTONE/i.test(t)) k = 'connLong';
        else if (/^•?\s*PEPPERSTONE/i.test(t)) k = 'connDetail';
        else if (/^\[ V8 MAINFRAME: ACTIVE \]$/.test(t)) k = 'server';
        else if (/^PAYLOAD:\s*[\d.]+\s*LOTS$/i.test(t)) k = 'payload';
        else if (/LOTS @ (BID|ASK)/i.test(t)) k = /BID/i.test(t) ? 'cannonSell' : 'cannonBuy';
        else if (/^TRANSMITTING MT5 FIX PACKET/i.test(t)) k = 'transmit';
        else if (/^\d+\.\d+c$/.test(t) && el.parentElement && /^SPREAD/i.test((el.parentElement.textContent || '').trim())) k = 'spread';
    } else if (/^RISK [\d.]+% \/\/ MARGIN:/.test(t) && t.length < 80) k = 'riskLine';
    if (k) el.__stf = k;
    return k;
}

function bindLeftovers() {
    const m = lastServer, f = srvFeed(), p = paperOf();
    const hasLv = !!(m && m.liquidity_matrix && m.liquidity_matrix.buyside.price > 0 && m.liquidity_matrix.sellside.price > 0);
    const levelsOk = !!(m && m.range_ready && hasLv);
    const staleLv = !!(m && m.levels_note && hasLv);
    const src = wsFresh() ? 'binance-ws' : (f && f.source) || '--';
    const lots = plannedLots();
    const spread = (ws.ask !== null && ws.bid !== null && wsFresh()) ? (ws.ask - ws.bid) : null;
    const render = {
        target: () => ({ txt: levelsOk ? 'TARGET LOCKED' : (staleLv ? 'LAST-SESSION LEVELS' : 'NO LEVELS YET'), op: levelsOk ? '1' : (staleLv ? '0.7' : '0.45') }),
        conn: () => ({ txt: feedLive() ? 'FEED LIVE' : 'NO FEED' }),
        connDetail: () => ({ txt: `• ${src} · ${isSynced() ? 'SYNCED' : 'PROXY'}` }),
        connLong: () => ({ txt: `FEED ${feedLive() ? 'LIVE' : 'DOWN'} • ${src} • ${isSynced() ? 'SYNCED' : 'PROXY'}` }),
        server: () => ({ txt: m ? '[ SERVER: ACTIVE ]' : '[ SERVER: OFFLINE ]' }),
        spread: () => ({ txt: spread === null ? '--' : spread.toFixed(2) }),
        payload: () => ({ txt: lots > 0 ? `PAYLOAD: ${lots.toFixed(2)} LOTS · PAPER` : 'PAYLOAD: NO SETUP' }),
        riskLine: () => ({ txt: p ? `RISK CAP ${p.daily_risk_cap_pct}% // USED ${p.daily_risk_used_pct}% // PAPER $${p.equity}` : 'RISK CAP 1.0% // waiting for server' }),
        cannonSell: () => ({ txt: 'PAPER MODE • NO ORDER WILL BE SENT' }),
        cannonBuy: () => ({ txt: 'PAPER MODE • NO ORDER WILL BE SENT' }),
        transmit: () => ({ txt: 'EXECUTION OFF — NO ORDER SENT' })
    };
    document.querySelectorAll('span,div,button').forEach(el => {
        const t = (el.textContent || '').trim();
        const k = classify(el, t);
        if (!k || !render[k]) return;
        const r = render[k]();
        if (el.textContent !== r.txt) el.textContent = r.txt;
        if (r.op !== undefined && el.style) el.style.opacity = r.op;
    });
}

// the original cannons posted a hard-coded 2.12 lots: execution is OFF, so say so instead of "transmitting"
window.fireMissile = async function (direction) {
    alert(`OVERLORD: execution is OFF (paper mode). No ${direction} order was sent.`);
};

// pages that are still design mock-ups must not look like live data
function addDemoBanner() {
    try {
        if (!/(engines|campaign|recovery)/i.test(location.pathname || '')) return;
        if (document.getElementById('demo-banner')) return;
        const b = document.createElement('div');
        b.id = 'demo-banner';
        b.textContent = 'DEMO LAYOUT — numbers on this page are placeholders, not live data';
        b.style.cssText = 'position:fixed;left:8px;right:8px;bottom:68px;z-index:60;padding:5px 8px;border-radius:6px;' +
            'background:rgba(147,0,10,.92);color:#ffdad6;font:700 9px/12px "JetBrains Mono",monospace;text-align:center;pointer-events:none;';
        (document.body || document.documentElement).appendChild(b);
    } catch (e) { /* ignore */ }
}

// ---------- 7. SERVER DATA (structure, levels, AI)
const SESSION_NAMES = {
    ASIAN_JUDAS_WINDOW: "ASIA", DOCK_1_RECOVERY_WINDOW: "ASIA REC", LONDON_OPEN_MACRO: "LONDON",
    NY_OPEN_MACRO: "NEW YORK", PM_DISTRIBUTION_WALL: "PM DIST", HIBERNATION: "OFF-HRS",
    HARD_LOCK: "LOCK", MARKET_CLOSED: "CLOSED"
};
let inFlight = false, failStreak = 0;

function applyOffline() {
    lastServer = null;
    renderPrice();                                         // the browser websocket may still be live
    setText('active-session-text', wsFresh() ? 'NO SERVER' : (failStreak > 2 ? 'WAKING...' : 'OFFLINE'));
    if (!wsFresh()) showFeed('NO LINK', '#ffb4ab', 'Backend not answering (Render may be waking up, ~30-60s).');
    bindLeftovers();
}

function applyData(data) {
    lastServer = data;
    const feed = data.feed || {};
    const live = feed.ok === true;
    renderPrice();
    setText('macro-state-text', (data.macro_state || '') + (data.levels_note ? ' · LAST SESSION' : ''));
    setText('active-session-text', (live || wsFresh()) ? (SESSION_NAMES[data.macro_state] || data.macro_state) : 'NO FEED');
    if (!live && !wsFresh()) showFeed('NO FEED', '#ffb4ab', 'Server has no fresh price from any source.');

    if (data.liquidity_matrix) {
        const lm = data.liquidity_matrix;
        const rr = lm.buyside.price > 0 && lm.sellside.price > 0;
        setText('liq-buy-price', fmt(lm.buyside.price, rr));
        setText('liq-buy-dist', rr ? `+${lm.buyside.distance.toFixed(2)} pts` : '--.-- pts');
        setText('liq-eq-price', fmt(lm.equilibrium.price, live));
        setText('liq-eq-dist', live ? `${lm.equilibrium.distance.toFixed(2)} pts` : '--.-- pts');
        setText('liq-sell-price', fmt(lm.sellside.price, rr));
        setText('liq-sell-dist', rr ? `-${lm.sellside.distance.toFixed(2)} pts` : '--.-- pts');
    }
    if (data.checklist) {
        const pill = (id, ok) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.className = ok ? "text-[#4cd7f6] font-bold" : "text-gray-500 font-bold";
            el.textContent = ok ? "✅" : "⏳";
        };
        pill('check-sweep', data.checklist.sweep);
        pill('check-disp', data.checklist.displacement);
        pill('check-fvg', data.checklist.fvg);
    }
    const deck = document.getElementById('execution-deck');
    const glow = ['border-[#4cd7f6]', 'shadow-[0_0_15px_rgba(76,215,246,0.2)]'];
    if (data.execution && data.execution.entry > 0) {
        setText('exec-grade', data.execution.grade);
        setText('exec-entry', data.execution.entry.toFixed(2));
        setText('exec-sl', data.execution.sl.toFixed(2));
        setText('exec-tp', data.execution.tp.toFixed(2));
        if (deck) deck.classList.add(...glow);
    } else {
        const g = data.gate || {};
        let gradeTxt = (data.execution && data.execution.grade && data.execution.grade !== 'WAITING') ? data.execution.grade : 'SCANNING...';
        if (g.state === 'REVIEW') gradeTxt = 'AI REVIEW…';
        else if (g.state === 'APPROVED') gradeTxt = 'APPROVED';
        else if (g.state === 'VETO' || g.state === 'TIMEOUT') gradeTxt = 'LOCKED · ' + String(g.reason || g.state).slice(0, 26);
        setText('exec-grade', gradeTxt);
        $all('exec-grade').forEach(el => { el.title = g.reason || ''; });
        setText('exec-entry', '----.--'); setText('exec-sl', '----.--'); setText('exec-tp', '----.--');
        if (deck) deck.classList.remove(...glow);
    }
    if (data.ai_briefing) {
        setText('ai-observation', data.ai_briefing.observation);       // textContent only, never innerHTML
        setText('ai-inference', data.ai_briefing.inference);
        const decEl = document.getElementById('ai-decision');
        if (decEl) {
            const d = String(data.ai_briefing.decision || 'WAIT');
            const prov = data.ai_briefing.provider;
            decEl.textContent = d + (prov ? ' · ' + String(prov).toUpperCase() : '');
            decEl.className = d.includes('BUY') ? "text-sm font-bold text-[#4cd7f6] mt-1 drop-shadow-[0_0_8px_rgba(76,215,246,0.5)]"
                : d.includes('SELL') ? "text-sm font-bold text-[#ffb4ab] mt-1 drop-shadow-[0_0_8px_rgba(255,180,171,0.5)]"
                : "text-sm font-bold text-white mt-1";
        }
    }
    bindLeftovers();
    // after a Render restart the server forgets your MT5 sync: re-send it once per page load
    if (!resynced && localOffset !== null && store.get(LS_TOKEN) && data.market_open !== false &&
        (feed.manual !== true || Math.abs((feed.offset || 0) - localOffset) > 0.02)) {
        resynced = true;
        pushOffset(localOffset);
    }
}

async function fetchMarketData() {
    if (inFlight) return;                    // never pile up requests when Render is slow
    inFlight = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
        const res = await fetch(`${API_BASE}/api/v1/market/xauusd`, { signal: ctl.signal, cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        applyData(await res.json());
        failStreak = 0;
    } catch (err) {
        failStreak++;
        applyOffline();
        if (failStreak === 1) console.warn('Market fetch failed:', err);
    } finally {
        clearTimeout(timer);
        inFlight = false;
    }
}

addDemoBanner();
connectWS();
setInterval(fetchMarketData, 1000);
setInterval(renderPrice, 1000);              // keeps the badge honest when the websocket goes quiet
fetchMarketData();
