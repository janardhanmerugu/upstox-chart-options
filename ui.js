// ─────────────────────────────────────────────────────────────────────────────
// UI CONTROLS and BUTTONS 
// ─────────────────────────────────────────────────────────────────────────────

let deltaChangeHistoryRequestId = 0;

// ──── Bubbles toggle ────
function toggleBubbles() {
  bubOn = !bubOn;
  const btn = document.getElementById('bubBtn');
  btn.textContent = bubOn ? '● Bubbles ON' : '○ Bubbles OFF';
  btn.classList.toggle('off', !bubOn);
  BUB.draw();
}

// ──── Crosshair / magnet mode ────
let crosshairMagnet = false;
function toggleCrosshair() {
  crosshairMagnet = !crosshairMagnet;
  const btn = document.getElementById('xhair-btn');
  if (lwChart) lwChart.applyOptions({ crosshair: { mode: crosshairMagnet ? 1 : 0 } });
  btn.textContent       = crosshairMagnet ? '🧲 Magnet' : '✥ Free';
  btn.style.borderColor = crosshairMagnet ? 'var(--accent)' : '';
  btn.style.color       = crosshairMagnet ? 'var(--accent)' : '';
  btn.style.background  = crosshairMagnet ? 'var(--accent)15' : '';
}

// ──── Token UI ────
function toggleTokenVis() {
  const i = document.getElementById('token-input'), b = document.getElementById('showHideBtn');
  i.type = i.type === 'password' ? 'text' : 'password';
  b.textContent = i.type === 'password' ? 'Show' : 'Hide';
}

function saveToken() {
  const t = document.getElementById('token-input').value.trim();
  const password = document.getElementById('token-store-password').value;
  if (!t) { setTok(false,'Token cannot be empty.'); return; }
  if (!password) { showAlert('err','⚠ Enter the server token password.'); return; }
  if (!ws || ws.readyState !== WebSocket.OPEN) { showAlert('err','⚠ Connect to server first.'); return; }
  ws.send(JSON.stringify({ type: 'save_token', token: t, password }));
}

function fetchSavedToken() {
  const password = document.getElementById('token-store-password').value;
  if (!password) { showAlert('err','⚠ Enter the server token password.'); return; }
  if (!ws || ws.readyState !== WebSocket.OPEN) { showAlert('err','⚠ Connect to server first.'); return; }
  ws.send(JSON.stringify({ type: 'get_saved_token', password }));
}

function clearToken() {
  document.getElementById('token-input').value = '';
  document.getElementById('token-input').className = '';
  sessionStorage.removeItem('upstox_token');
  tokSaved = false; setTok(null,'Token cleared.');
  document.getElementById('clearTokenBtn').disabled = true;
}

function setTok(ok, msg) {
  const dot = document.getElementById('tok-dot');
  const txt = document.getElementById('tok-msg');
  const inp = document.getElementById('token-input');
  txt.textContent = msg;
  if (ok === true) {
    dot.className = 'ok'; inp.className = 'tok-ok'; tokSaved = true;
    sessionStorage.setItem('upstox_token', inp.value.trim());  // persist for page refresh
    document.getElementById('clearTokenBtn').disabled = false;
  } else if (ok === false) {
    dot.className = 'fail'; inp.className = 'tok-fail'; tokSaved = false;
    sessionStorage.removeItem('upstox_token');  // bad token — don't restore it next time
  } else {
    dot.className = ''; inp.className = '';
  }
}

// ──── Status / alerts ────
function setStatus(cls, txt) { const e = document.getElementById('statusBadge'); e.className='badge '+cls; e.textContent=txt; }
function showAlert(type, msg, hide=true) {
  const b = document.getElementById('alerts'); b.style.display='block';
  const d = document.createElement('div'); d.className='alert '+type; d.textContent=msg; b.appendChild(d);
  if (hide) setTimeout(() => { d.remove(); if (!b.children.length) b.style.display='none'; }, 6000);
}
function clearAlerts() { const b = document.getElementById('alerts'); b.innerHTML=''; b.style.display='none'; }

// ──── Ticker helpers ────
function updateLTP(ltp) {
  const el = document.getElementById('t-ltp'), prev = parseFloat(el.dataset.p || ltp);
  el.textContent = fN(ltp); el.className = 'tv '+(ltp >= prev ? 'up' : 'dn'); el.dataset.p = ltp;
}

function updateTicker(c, sym) {
  if (sym) { document.getElementById('sym-disp').textContent=sym; document.getElementById('s-sym').textContent=sym; }
  document.getElementById('t-o').textContent = fN(c.open);
  document.getElementById('t-h').textContent = fN(c.high);
  document.getElementById('t-l').textContent = fN(c.low);
  document.getElementById('t-c').textContent = fN(c.close);
  document.getElementById('t-v').textContent = fV(c.volume);
  const chg = c.close - c.open, pct = ((chg / c.open) * 100).toFixed(2);
  const el = document.getElementById('t-chg');
  el.textContent = `${chg >= 0 ? '+' : ''}${fN(chg)} (${pct}%)`; el.className='tv '+(chg >= 0 ? 'up' : 'dn');
  if (c.volume > 0) {
    const rat = document.getElementById('t-rat');
    if (rat) rat.textContent = (Math.abs(chg) * 1000 / c.volume).toFixed(4) + '×10⁻³';
  }
}

// ──── Drawer toggle ────
function toggleDrawer() {
  const drawer = document.getElementById('side-drawer');
  const toggle = document.getElementById('drawer-toggle');
  const open   = drawer.classList.toggle('collapsed');
  toggle.classList.toggle('collapsed', open);
  toggle.textContent = open ? '›' : '‹';
  setTimeout(() => {
    if (lwChart) {
      const con = document.getElementById('chart-con');
      lwChart.resize(Math.max(con.clientWidth,200), Math.max(con.clientHeight,200));
      BUB.sync(); BUB.draw();
    }
  }, 280);
}

let activeSubscriptions = [];

function renderActiveSubscriptions(instruments) {
  const list = document.getElementById('active-subscription-list');
  const count = document.getElementById('active-subscription-count');
  const button = document.getElementById('unsubscribe-all-btn');
  if (!list || !count) return;
  activeSubscriptions = Array.isArray(instruments) ? instruments.slice() : [];
  const active = activeSubscriptions;
  count.textContent = active.length;
  if (button) button.disabled = active.length === 0 || !ws || ws.readyState !== WebSocket.OPEN;
  list.replaceChildren();
  if (!active.length) {
    const empty = document.createElement('div');
    empty.className = 'active-subscription-empty';
    empty.textContent = 'No active instruments';
    list.appendChild(empty);
    return;
  }
  active.forEach(instrument => {
    const item = document.createElement('div');
    item.className = 'active-subscription-item';
    const name = typeof instrument === 'string' ? instrument : instrument.name;
    const key = typeof instrument === 'string' ? instrument : instrument.key;
    item.title = key;
    const dot = document.createElement('span');
    dot.className = 'active-subscription-dot';
    const label = document.createElement('span');
    label.className = 'active-subscription-name';
    label.textContent = name;
    const unsubscribe = document.createElement('button');
    unsubscribe.type = 'button';
    unsubscribe.className = 'active-subscription-unsubscribe';
    unsubscribe.textContent = 'Unsubscribe';
    unsubscribe.setAttribute('aria-label', `Unsubscribe ${name}`);
    unsubscribe.disabled = !ws || ws.readyState !== WebSocket.OPEN;
    unsubscribe.addEventListener('click', () => unsubscribeActiveInstrument(key));
    item.append(dot, label, unsubscribe);
    list.appendChild(item);
  });
}

function unsubscribeActiveInstrument(instrumentKey) {
  const optionSubscription = optionSubscriptions.find(item => item.key === instrumentKey);
  if (optionSubscription) {
    unsubscribeOptionInstrument(instrumentKey);
    return;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showAlert('warn', '⚠ Connect to the server to unsubscribe this instrument.');
    return;
  }
  ws.send(JSON.stringify({ type: 'unsubscribe', symbol: instrumentKey }));
}

function removeActiveSubscription(instrumentKey) {
  renderActiveSubscriptions(activeSubscriptions.filter(instrument =>
    (typeof instrument === 'string' ? instrument : instrument.key) !== instrumentKey
  ));
}

function restoreActiveSubscriptionsState() {
  const panel = document.getElementById('active-subscriptions-panel');
  const title = panel?.querySelector('.ds-title');
  const collapsed = sessionStorage.getItem('active_subscriptions_collapsed') === 'true';
  if (!panel || !title) return;
  panel.classList.toggle('expanded', !collapsed);
  title.setAttribute('aria-expanded', String(!collapsed));
}

function unsubscribeAll() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  [...optionSubscriptions].forEach(subscription => unsubscribeOptionInstrument(subscription.key));
  ws.send(JSON.stringify({ type: 'unsubscribe_all' }));
}

function applyResponsiveLayout() {
  const mobile = window.matchMedia('(max-width: 760px)').matches;
  const drawer = document.getElementById('side-drawer');
  const drawerToggle = document.getElementById('drawer-toggle');
  const rightDrawer = document.getElementById('right-drawer');
  const rightDrawerToggle = document.getElementById('right-drawer-toggle');

  if (!drawer || !drawerToggle || !rightDrawer || !rightDrawerToggle) return;

  if (mobile) {
    drawer.classList.add('collapsed');
    drawerToggle.classList.add('collapsed');
    drawerToggle.textContent = '›';
    rightDrawer.classList.add('collapsed');
    rightDrawerToggle.classList.add('collapsed');
    rightDrawerToggle.textContent = '‹';
  } else {
    drawer.classList.remove('collapsed');
    drawerToggle.classList.remove('collapsed');
    drawerToggle.textContent = '‹';
    rightDrawer.classList.remove('collapsed');
    rightDrawerToggle.classList.remove('collapsed');
    rightDrawerToggle.textContent = '›';
  }

  setTimeout(() => {
    const con = document.getElementById('chart-con');
    if (lwChart && con) {
      lwChart.resize(Math.max(con.clientWidth, 200), Math.max(con.clientHeight, 100));
    }
    if (typeof BUB !== 'undefined') BUB.draw();
  }, 50);
}

function toggleRightDrawer() {
  const drawer = document.getElementById('right-drawer');
  const toggle = document.getElementById('right-drawer-toggle');
  const open = drawer.classList.toggle('collapsed');
  toggle.classList.toggle('collapsed', open);
  toggle.textContent = open ? '‹' : '›';
  setTimeout(() => {
    if (lwChart) {
      const con = document.getElementById('chart-con');
      lwChart.resize(Math.max(con.clientWidth, 200), Math.max(con.clientHeight, 200));
      BUB.sync(); BUB.draw();
    }
  }, 280);
}

window.addEventListener('resize', applyResponsiveLayout);
document.addEventListener('DOMContentLoaded', applyResponsiveLayout);

// ──── Interval picker ────
function pickIv(v) {
  if (['loading', 'playing', 'paused'].includes(marketReplayState)) return;
  selIv = v;
  document.querySelectorAll('.ivbtn').forEach(b => b.classList.toggle('active', +b.dataset.iv === v));
  const intervalEl = document.getElementById('oi-interval');
  if (intervalEl) intervalEl.textContent = ivLabel(v);
  if (oiBubOn) loadOpenInterest();
}

function openInterestTypes() {
  return ['CE', 'PE'].filter(type => document.getElementById(`oi-${type.toLowerCase()}`)?.checked);
}

function validateHistoryRange(startDate, endDate, maxDays = 7) {
  if (!startDate || !endDate) return { ok: false, msg: '⚠ Choose a valid history date range.' };

  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return { ok: false, msg: '⚠ Choose a valid history date range.' };
  }

  const diffDays = (end - start) / (1000 * 60 * 60 * 24);
  if (diffDays > maxDays) {
    return { ok: false, msg: `⚠ History range must be ${maxDays} days or less.` };
  }

  return { ok: true };
}

function loadOpenInterest() {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showAlert('err', '⚠ Connect to server first.');
    return;
  }
  const startDate = document.getElementById('oi-from').value;
  const endDate = document.getElementById('oi-to').value;
  const optionTypes = openInterestTypes();
  const rangeCheck = validateHistoryRange(startDate, endDate, 7);
  if (!startDate || !endDate || !optionTypes.length) {
    showAlert('warn', '⚠ Choose a date range and at least one option type.');
    return;
  }
  if (!rangeCheck.ok) {
    showAlert('warn', rangeCheck.msg);
    return;
  }
  oiBubbleRadiusMultiplier = Math.max(0.001, Number(document.getElementById('oi-radius').value) / 1000 || 0.001);
  const indexKey = OPT_INDEX_KEY[optUL];
  if (!indexKey) {
    showAlert('warn', '⚠ Select an index in the Option Chain first.');
    return;
  }
  if (selSym !== indexKey) {
    selSym = indexKey;
    BUB.clear();
    loadSym();
  }
  OIB.clear();
  document.getElementById('oi-status').textContent = 'Loading Open Interest…';
  ws.send(JSON.stringify({
    type: 'get_open_interest',
    index: indexKey,
    start_date: startDate,
    end_date: endDate,
    interval: chartIntervalSeconds(),
    option_types: optionTypes,
    min_oi_change: Math.max(0, Number(document.getElementById('oi-min-change').value) || 0),
  }));
}

function updateMarketReplayControls() {
  const active = ['loading', 'playing', 'paused'].includes(marketReplayState);
  const start = document.getElementById('market-replay-start');
  const pause = document.getElementById('market-replay-pause');
  const stop = document.getElementById('market-replay-stop');
  const date = document.getElementById('market-replay-date');
  const speed = document.getElementById('market-replay-speed');
  if (start) start.disabled = active;
  if (pause) {
    pause.disabled = !['playing', 'paused'].includes(marketReplayState);
    pause.textContent = marketReplayState === 'paused' ? '▶ Resume' : 'Ⅱ Pause';
  }
  if (stop) stop.disabled = !active;
  if (date) date.disabled = active;
  if (speed) speed.disabled = marketReplayState === 'loading';
  document.querySelectorAll('.ivbtn').forEach(button => {
    button.disabled = active;
  });
}

function setMarketReplayStatus(message) {
  const status = document.getElementById('market-replay-status');
  if (status) status.textContent = message;
}

function startMarketReplay() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !tokSaved) {
    setMarketReplayStatus('Connect and authenticate before starting replay.');
    return;
  }
  if (!selSym) {
    setMarketReplayStatus('Load an index chart before starting replay.');
    return;
  }
  const date = document.getElementById('market-replay-date')?.value || '';
  const speed = Number(document.getElementById('market-replay-speed')?.value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(speed)) {
    setMarketReplayStatus('Choose a valid replay date and speed.');
    return;
  }
  marketReplayState = 'loading';
  OIB.setReplayTime(null);
  updateMarketReplayControls();
  setMarketReplayStatus(`Loading saved ticks for ${date}…`);
  ws.send(JSON.stringify({
    type: 'replay_start',
    instrument: selSym,
    date,
    interval: chartIntervalSeconds(),
    speed,
    batched: true,
  }));
}

function toggleMarketReplay() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (marketReplayState === 'playing') {
    ws.send(JSON.stringify({ type: 'replay_pause' }));
  } else if (marketReplayState === 'paused') {
    ws.send(JSON.stringify({ type: 'replay_resume' }));
  }
}

function changeMarketReplaySpeed() {
  if (!ws || ws.readyState !== WebSocket.OPEN ||
      !['playing', 'paused'].includes(marketReplayState)) return;
  const speed = Number(document.getElementById('market-replay-speed')?.value);
  if (Number.isFinite(speed)) ws.send(JSON.stringify({ type: 'replay_speed', speed }));
}

function stopMarketReplay() {
  if (!ws || ws.readyState !== WebSocket.OPEN ||
      !['loading', 'playing', 'paused'].includes(marketReplayState)) return;
  ws.send(JSON.stringify({ type: 'replay_stop' }));
}

function adjustOiMinChange(delta) {
  const input = document.getElementById('oi-min-change');
  if (!input) return;
  const currentValue = Number(input.value);
  const nextValue = Math.max(0, (Number.isFinite(currentValue) ? currentValue : 0) + delta);
  input.value = String(nextValue);
  notifyOptionBubbleConfig();
  BUB.draw();
}

function loadDeltaChangeHistory() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !tokSaved) {
    showAlert('err', '⚠ Connect and authenticate with the server first.');
    return;
  }
  const startDate = document.getElementById('delta-history-from').value;
  const endDate = document.getElementById('delta-history-to').value;
  const rangeCheck = validateHistoryRange(startDate, endDate, 7);
  if (!rangeCheck.ok) {
    showAlert('warn', rangeCheck.msg);
    return;
  }
  const indexKey = OPT_INDEX_KEY[optUL];
  if (!indexKey) {
    showAlert('warn', '⚠ Select an underlying first.');
    return;
  }
  if (selSym !== indexKey || !lwChart) {
    selSym = indexKey;
    loadSym();
  }

  const requestId = ++deltaChangeHistoryRequestId;
  const minRatioCE = Math.max(0, Number(document.getElementById('bub-minrat-ce').value) || 0);
  const minRatioPE = Math.max(0, Number(document.getElementById('bub-minrat-pe').value) || 0);
  const minSpotDelta = Math.max(0, Number(document.getElementById('bub-spot-min').value) || 0);
  const status = document.getElementById('delta-history-status');
  if (status) status.textContent = `Loading ${startDate} to ${endDate}…`;
  ws.send(JSON.stringify({
    type: 'load_delta_change_history',
    instrument: indexKey,
    start_date: startDate,
    end_date: endDate,
    min_ratio_ce: minRatioCE,
    min_ratio_pe: minRatioPE,
    min_spot_delta: minSpotDelta,
    request_id: requestId,
  }));
}

function mergeDeltaChangeHistory(bubbles) {
  if (!Array.isArray(bubbles)) return 0;

  BUB.items = BUB.items.filter(item => !item._deltaHistory);
  const keyOf = item => `${item.instrument || item.strike || item.strikeLabel || ''}|${item.optType}|${item.time}`;
  const seen = new Set(BUB.items.map(keyOf));
  let added = 0;

  bubbles.forEach(raw => {
    if (!raw || !['CE', 'PE'].includes(raw.optType)) return;
    const item = {
      ...raw,
      time: Number(raw.time),
      open: Number(raw.open),
      spotClose: Number(raw.spotClose),
      optDelta: Number(raw.optDelta),
      spotDelta: Number(raw.spotDelta),
      ratio: Number(raw.ratio),
      _deltaHistory: true,
    };
    if (!Number.isFinite(item.time) || !Number.isFinite(item.open) ||
        !Number.isFinite(item.spotClose) || !Number.isFinite(item.optDelta) ||
        !Number.isFinite(item.spotDelta) || !Number.isFinite(item.ratio)) return;
    const key = keyOf(item);
    if (seen.has(key)) return;
    seen.add(key);
    BUB.items.push(item);
    added++;
  });

  while (BUB.items.length > BUB.MAX) BUB.items.shift();
  BUB.updateStrikeRows();
  const count = document.getElementById('s-bubs');
  if (count) count.textContent = BUB.items.length;
  BUB.draw();
  return added;
}

function toggleOpenInterest() {
  oiBubOn = !oiBubOn;
  const button = document.getElementById('oi-toggle');
  button.textContent = oiBubOn ? '● ON' : '○ OFF';
  button.classList.toggle('off', !oiBubOn);
  if (oiBubOn) loadOpenInterest();
  else { OIB.clear(); BUB.draw(); }
}

function toggleBuySignals() {
  buySignalsOn = !buySignalsOn;
  const button = document.getElementById('buy-signal-toggle');
  if (button) {
    button.textContent = buySignalsOn ? '● ON' : '○ OFF';
    button.classList.toggle('off', !buySignalsOn);
  }
  BUB.draw();
}

function toggleSellSignals() {
  sellSignalsOn = !sellSignalsOn;
  const button = document.getElementById('sell-signal-toggle');
  if (button) {
    button.textContent = sellSignalsOn ? '● ON' : '○ OFF';
    button.classList.toggle('off', !sellSignalsOn);
  }
  BUB.draw();
}

function refreshBuySignals() {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showAlert('err', '⚠ Connect to server first.');
    return;
  }
  const button = document.getElementById('buy-signal-refresh');
  if (button) button.disabled = true;
  const status = document.getElementById('buy-signal-status');
  if (status) status.textContent = 'Refreshing OI history and signal data…';
  try {
    loadOpenInterest();
    if (tokSaved && optChain) optFetchChain(true);
  } finally {
    if (button) setTimeout(() => { button.disabled = false; }, 800);
  }
}

// ──── Symbol loader ────
function loadSym() {
  if (!selSym) { showAlert('warn','⚠ No symbol selected.'); return; }
  if (!tokSaved) { showAlert('err','⚠ Save your Access Token first.'); return; }
  if (!ws || ws.readyState !== WebSocket.OPEN) { showAlert('err','⚠ Not connected. Click Connect.'); return; }
  clearAlerts();
  aggBucket = null;
  BUB.clear();
  RD.clear();
  const backendIv = (selIv === 5 || selIv === 15 || selIv === 30 || selIv === 60 || selIv === 300 || selIv === 900) ? 1 : selIv;
  const startDate = document.getElementById('index-history-from')?.value;
  const endDate = document.getElementById('index-history-to')?.value;
  const rangeCheck = validateHistoryRange(startDate, endDate, 7);
  if (!rangeCheck.ok) {
    showAlert('warn', rangeCheck.msg);
    return;
  }
  historyReadyForSubscribe = false;
  ws.send(JSON.stringify({
    type: 'load_symbol_history', instrument: selSym, interval: backendIv,
    start_date: startDate, end_date: endDate,
  }));
}

// ──── Line Drawing ────
// Lines added/removed via Ctrl + Left-click on chart
// All lines cleared via Ctrl + C
let hLines = [];
let optionStrikeLines = new Map();

function addHLine(price, options = {}) {
  if (!cSeries) return;
  const pl = cSeries.createPriceLine({
    price,
    color: options.color || '#ffe033cc',
    lineWidth: 1,
    lineStyle: options.lineStyle ?? 2,
    lineVisible: options.lineVisible ?? true,
    axisLabelVisible: options.axisLabelVisible ?? true,
    axisLabelColor: options.axisLabelColor,
    axisLabelTextColor: options.axisLabelTextColor,
    title: options.title || '',
  });
  hLines.push({ priceLine: pl, price, optionKey: options.optionKey || null });
  return pl;
}

function syncOptionStrikeLines() {
  optionStrikeLines.forEach(line => {
    if (cSeries) cSeries.removePriceLine(line);
  });
  hLines = hLines.filter(line => !line.optionKey);
  optionStrikeLines.clear();
  if (!cSeries) return;

  optionSubscriptions.forEach(subscription => {
    const strike = Number(subscription.strike);
    if (!subscription.key || !Number.isFinite(strike)) return;
    const axisColor = subscription.optionType === 'CE' ? '#0284c7' : '#db2777';
    const line = addHLine(strike, {
      optionKey: subscription.key,
      color: `${axisColor}cc`,
      lineStyle: subscription.optionType === 'CE' ? 0 : 1,
      lineVisible: false,
      title: '',
      axisLabelVisible: true,
      axisLabelColor: axisColor,
      axisLabelTextColor: '#ffffff',
    });
    if (line) optionStrikeLines.set(subscription.key, line);
  });
}

function removeNearestHLine(clientY, rect) {
  if (!cSeries || hLines.length === 0) return false;
  const SNAP_PX = 6;
  let closest = null, minDiff = Infinity, idx = -1;
  hLines.forEach((h, i) => {
    const lineY = cSeries.priceToCoordinate(h.price);
    if (lineY == null) return;
    const diff = Math.abs((clientY - rect.top) - lineY);
    if (diff <= SNAP_PX && diff < minDiff) { minDiff = diff; closest = h; idx = i; }
  });
  if (closest) { cSeries.removePriceLine(closest.priceLine); hLines.splice(idx, 1); return true; }
  return false;
}

function clearAllLines() {
  if (!cSeries) return;
  hLines.forEach(h => cSeries.removePriceLine(h.priceLine));
  hLines = [];
  optionStrikeLines.clear();
}

// ──── Option Chain UI ────
function optPickUL(ul, btn) {
  optUL = ul;
  const oiIndex = document.getElementById('oi-selected-index');
  if (oiIndex) oiIndex.textContent = ul;
  document.querySelectorAll('.opt-ul-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  // NOTE: do NOT set selSym here — selSym is only updated when the spot chart
  // actually subscribes (inside optSelectStrike → loadSym).

  optChain    = null;
  optExpiries = [];
  const exp = document.getElementById('opt-expiry');
  exp.innerHTML = '<option value="">— load chain —</option>';
  const refreshOiBtn = document.getElementById('opt-refresh-oi-btn');
  refreshOiBtn.disabled = true;
  document.getElementById('opt-strikes-row').style.display = 'none';
  document.getElementById('opt-strikes').innerHTML         = '';
  document.getElementById('opt-chain-status').textContent  = 'Pick expiry → Load Chain';

  if (tokSaved && ws && ws.readyState === WebSocket.OPEN) {
    optFetchExpiries();
  }
}

function loadIndexChart() {
  if (!tokSaved) { showAlert('err','⚠ Save your Access Token first.'); return; }
  if (!ws || ws.readyState !== WebSocket.OPEN) { showAlert('err','⚠ Not connected. Click Connect.'); return; }

  const startDate = document.getElementById('index-history-from').value;
  const endDate = document.getElementById('index-history-to').value;
  const rangeCheck = validateHistoryRange(startDate, endDate, 7);
  if (!rangeCheck.ok) {
    showAlert('warn', rangeCheck.msg);
    return;
  }

  const indexKey = OPT_INDEX_KEY[optUL];
  if (!indexKey) { showAlert('warn','⚠ Pick an index first.'); return; }

  selSym = indexKey;
  BUB.clear();
  loadSym();
  showAlert('info', `Loading ${optUL} index chart...`);
}

function optOnExpiry() {
  const val = document.getElementById('opt-expiry').value;
  if (!val) return;
  optChain = null;
  const refreshOiBtn = document.getElementById('opt-refresh-oi-btn');
  refreshOiBtn.disabled = true;
  document.getElementById('opt-strikes-row').style.display = 'none';
  document.getElementById('opt-strikes').innerHTML         = '';
  document.getElementById('opt-fetch-btn').disabled        = false;
  document.getElementById('opt-chain-status').textContent  = `Expiry: ${val}  →  Click ⬇ Load Chain`;
}

// Called when range/ATM selection changes → refetch with new parameters
function optBuildStrikes() {
  if (!optChain) return;
  const range   = parseInt(document.getElementById('opt-range').value) || 5;
  const strikes = optChain.strikes;
  const spot    = optChain.spot;
  const atmIdx  = optChain.atm_index;

  const lo  = Math.max(0, atmIdx - range);
  const hi  = Math.min(strikes.length - 1, atmIdx + range);
  const sub = strikes.slice(lo, hi + 1);
  const maxCeOi = Math.max(0, ...sub
    .map(s => s.ce_oi == null ? 0 : Number(s.ce_oi))
    .filter(Number.isFinite));
  const maxPeOi = Math.max(0, ...sub
    .map(s => s.pe_oi == null ? 0 : Number(s.pe_oi))
    .filter(Number.isFinite));
  const topCeOi = sub
    .map((strike, index) => ({ strike, index, oi: Number(strike.ce_oi) }))
    .filter(item => Number.isFinite(item.oi) && item.oi > 0)
    .sort((a, b) => b.oi - a.oi)
    .slice(0, 5);
  const topPeOi = sub
    .map((strike, index) => ({ strike, index, oi: Number(strike.pe_oi) }))
    .filter(item => Number.isFinite(item.oi) && item.oi > 0)
    .sort((a, b) => b.oi - a.oi)
    .slice(0, 5);
  const ceOiRanks = new Map(topCeOi.map((item, rank) => [item.index, rank + 1]));
  const peOiRanks = new Map(topPeOi.map((item, rank) => [item.index, rank + 1]));

  const cont = document.getElementById('opt-strikes');
  cont.innerHTML = '';

  sub.forEach((s, idx) => {
    const isAtm = (lo + idx) === atmIdx;
    const row   = document.createElement('div');
    row.className = 'strike-row';

    const ceBtn = document.createElement('button');
    ceBtn.className   = 'ce-btn';
    ceBtn.textContent = s.strike;
    const ceOi = s.ce_oi == null ? NaN : Number(s.ce_oi);
    const ceOiRank = ceOiRanks.get(idx);
    if (ceOiRank) ceBtn.classList.add(`oi-rank-${ceOiRank}`);
    ceBtn.title = `CE ${s.ce_key || ''} | OI: ${
      Number.isFinite(ceOi) ? ceOi.toLocaleString('en-IN') : 'unavailable'
    }${ceOiRank ? ` | #${ceOiRank} CE OI in visible range` : ''}`;
    ceBtn.style.setProperty('--oi-fill', `${
      Number.isFinite(ceOi) && ceOi > 0 && maxCeOi > 0 ? (ceOi / maxCeOi) * 100 : 0
    }%`);
    ceBtn.dataset.instrumentKey = s.ce_key;
    ceBtn.onclick     = () => optSelectStrike(s.strike, 'CE', s.ce_key, ceBtn);

    const lbl = document.createElement('div');
    lbl.className   = isAtm ? 'strike-label atm' : 'strike-label';
    lbl.textContent = isAtm ? '◆ ATM' : s.strike;
    lbl.title       = `Spot: ${spot ? spot.toFixed(2) : '—'}`;

    const peBtn = document.createElement('button');
    peBtn.className   = 'pe-btn';
    peBtn.textContent = s.strike;
    const peOi = s.pe_oi == null ? NaN : Number(s.pe_oi);
    const peOiRank = peOiRanks.get(idx);
    if (peOiRank) peBtn.classList.add(`oi-rank-${peOiRank}`);
    peBtn.title = `PE ${s.pe_key || ''} | OI: ${
      Number.isFinite(peOi) ? peOi.toLocaleString('en-IN') : 'unavailable'
    }${peOiRank ? ` | #${peOiRank} PE OI in visible range` : ''}`;
    peBtn.style.setProperty('--oi-fill', `${
      Number.isFinite(peOi) && peOi > 0 && maxPeOi > 0 ? (peOi / maxPeOi) * 100 : 0
    }%`);
    peBtn.dataset.instrumentKey = s.pe_key;
    peBtn.onclick     = () => optSelectStrike(s.strike, 'PE', s.pe_key, peBtn);

    row.appendChild(ceBtn);
    row.appendChild(lbl);
    row.appendChild(peBtn);
    cont.appendChild(row);
  });

  let spotEl = cont.parentElement.querySelector('.strikes-spot');
  if (!spotEl) {
    spotEl = document.createElement('div');
    spotEl.className = 'strikes-spot';
    cont.parentElement.appendChild(spotEl);
  }
  spotEl.textContent = `Spot: ${spot ? spot.toFixed(2) : '—'}  |  ATM ± ${range}  |  ${sub.length} strikes`;

  document.getElementById('opt-strikes-row').style.display = 'flex';
  document.getElementById('opt-chain-status').textContent  =
    `✅ ${sub.length} strikes loaded  |  Spot: ${spot ? spot.toFixed(2) : '—'}`;
  renderOptionSubscriptions();
}

function optSelectStrike(strike, optType, instrKey, btn, replaceOldest = false) {
  if (!instrKey) { showAlert('warn','⚠ No instrument key for this strike.'); return; }
  const expiry = document.getElementById('opt-expiry').value;
  const subscription = subscribeOptionInstrument({
    key: instrKey, optionType: optType, strike, expiry, replaceOldest,
  });
  if (!subscription) return;
  BUB.clearOptionBucket(optType, instrKey);
  if (btn) btn.classList.add('active');

  if (optType === 'CE') {
    selCEKey = instrKey; selCEStrike = strike;
    showAlert('info',`🔴 CE: ${optUL} ${strike}  |  Expiry: ${expiry}`);
  } else {
    selPEKey = instrKey; selPEStrike = strike;
    showAlert('info',`🟢 PE: ${optUL} ${strike}  |  Expiry: ${expiry}`);
  }
  syncOptionStrikeLines();

  // Load spot chart — always use the correct index key for the current underlying.
  // selSym drives the spot WebSocket subscription; set it here (not in optPickUL).
  const spotKey = OPT_INDEX_KEY[optUL];
  if (selSym !== spotKey) {
    selSym = spotKey;
    BUB.clear();
    loadSym();
  } else if (!lwChart) {
    // Underlying already selected but chart not yet initialised
    BUB.clear();
    loadSym();
  }
}

// ──── Auto Strike Selection ────

// Toggle Auto/Manual mode from button click
function toggleAutoStrike() {
  autoStrikeMode = !autoStrikeMode;
  const btn = document.getElementById('auto-strike-btn');
  btn.textContent       = autoStrikeMode ? '⚡ Auto' : '✋ Manual';
  btn.classList.toggle('active', autoStrikeMode);

  if (autoStrikeMode) {
    // Read threshold from input on enable
    const inp = document.getElementById('auto-strike-thresh');
    autoThreshold = parseFloat(inp.value) || 75;

    // Immediately try to select ATM using current spot LTP
    const spotNow = parseFloat((document.getElementById('t-ltp').textContent || '').replace(/,/g,''));
    if (spotNow > 100) {
      autoSelectATM(spotNow);
    } else {
      showAlert('warn','⚠ Auto: Waiting for spot price…');
    }
  } else {
    autoRefPrice = null;
    showAlert('info','✋ Manual mode — auto strike disabled.');
  }
}

// Core auto-select logic: compute ATM strike and call optSelectStrike for CE + PE
function autoSelectATM(spot) {
  if (!optChain || !optChain.strikes || optChain.strikes.length === 0) {
    showAlert('warn','⚠ Auto: Load option chain first.');
    return;
  }

  // Step size based on current underlying
  const step = OPT_STEP[optUL] || 50;

  // Round spot to nearest step → ATM strike
  const atm = Math.round(spot / step) * step;

  // Find matching strike row in optChain
  const found = optChain.strikes.find(s => s.strike === atm)
             || optChain.strikes.reduce((best, s) =>
                  Math.abs(s.strike - atm) < Math.abs(best.strike - atm) ? s : best,
                  optChain.strikes[0]);

  if (!found) { showAlert('warn','⚠ Auto: ATM strike not found in chain.'); return; }

  // Find the DOM buttons for this strike to pass into optSelectStrike
  // (optSelectStrike needs the btn reference to mark it active)
  const rows = document.querySelectorAll('.strike-row');
  let ceBtn = null, peBtn = null;
  rows.forEach(row => {
    const btns = row.querySelectorAll('button');
    if (btns.length >= 2 && parseInt(btns[0].textContent) === found.strike) {
      ceBtn = btns[0];
      peBtn = btns[1];
    }
  });

  // Select CE
  if (found.ce_key) optSelectStrike(found.strike, 'CE', found.ce_key, ceBtn, true);
  // Select PE
  if (found.pe_key) optSelectStrike(found.strike, 'PE', found.pe_key, peBtn, true);

  // Set new reference price to the ATM strike (not raw spot)
  autoRefPrice = atm;

  showAlert('ok', `⚡ Auto ATM: ${found.strike}  (Spot: ${spot.toFixed(2)},  Step: ${step})`);
}

// Called on every spot LTP update — checks if drift ≥ threshold
function autoStrikeCheck(spot) {
  if (!autoStrikeMode || autoRefPrice === null) return;
  if (Math.abs(spot - autoRefPrice) >= autoThreshold) {
    showAlert('info', `⚡ Auto re-select: spot moved ${(spot - autoRefPrice).toFixed(1)} pts from ${autoRefPrice}`);
    autoSelectATM(spot);
  }
}

// ──── Bubble Presets ────
const BUB_PRESETS = {
  smart: {
    // Smart Money: writers confirming direction
    // CE falling while spot falls + PE falling while spot rises
    'chk-ce-bull-pos': false, 'chk-ce-bull-neg': false,
    'chk-ce-bear-pos': false, 'chk-ce-bear-neg': true,
    'chk-pe-bear-pos': true,  'chk-pe-bear-neg': false,
    'chk-pe-bull-pos': false, 'chk-pe-bull-neg': false,
  },
  aggressive_buyers: {
    // CE premium rising with the index + PE premium rising against the index
    'chk-ce-bull-pos': true,  'chk-ce-bull-neg': false,
    'chk-ce-bear-pos': false, 'chk-ce-bear-neg': false,
    'chk-pe-bear-pos': false, 'chk-pe-bear-neg': false,
    'chk-pe-bull-pos': false, 'chk-pe-bull-neg': true,
  },
  positive: {
    // Positive Direction: all ▲ +ve — spot genuinely moving up
    'chk-ce-bull-pos': true,  'chk-ce-bull-neg': false,
    'chk-ce-bear-pos': false,  'chk-ce-bear-neg': false,
    'chk-pe-bear-pos': true,  'chk-pe-bear-neg': false,
    'chk-pe-bull-pos': false, 'chk-pe-bull-neg': false,
  },
  negative: {
    // Negative Direction: all ▼ −ve — spot genuinely moving down
    'chk-ce-bull-pos': false, 'chk-ce-bull-neg': false,
    'chk-ce-bear-pos': false, 'chk-ce-bear-neg': true,
    'chk-pe-bear-pos': false, 'chk-pe-bear-neg': false,
    'chk-pe-bull-pos': false, 'chk-pe-bull-neg': true,
  },
  fake: {
    // Fake Move: options contradicting price direction
    // CE rising while spot falls + PE falling while spot falls + PE rising while spot rises
    'chk-ce-bull-pos': false, 'chk-ce-bull-neg': true,
    'chk-ce-bear-pos': true, 'chk-ce-bear-neg': false,
    'chk-pe-bear-pos': false, 'chk-pe-bear-neg': true,
    'chk-pe-bull-pos': true,  'chk-pe-bull-neg': false,
  },
  inverse_fake: {
    // Inverse Fake: options confirming price from contrarian side
    // CE rising while spot rises + CE falling while spot rises + PE falling while spot rises + PE rising while spot falls
    'chk-ce-bull-pos': true,  'chk-ce-bull-neg': false,
    'chk-ce-bear-pos': false,  'chk-ce-bear-neg': true,
    'chk-pe-bear-pos': true,  'chk-pe-bear-neg': false,
    'chk-pe-bull-pos': false, 'chk-pe-bull-neg': true,
  },
  all: {
    'chk-ce-bull-pos': true,  'chk-ce-bull-neg': true,
    'chk-ce-bear-pos': true,  'chk-ce-bear-neg': true,
    'chk-pe-bear-pos': true,  'chk-pe-bear-neg': true,
    'chk-pe-bull-pos': true,  'chk-pe-bull-neg': true,
  },
  none: {
    'chk-ce-bull-pos': false, 'chk-ce-bull-neg': false,
    'chk-ce-bear-pos': false, 'chk-ce-bear-neg': false,
    'chk-pe-bear-pos': false, 'chk-pe-bear-neg': false,
    'chk-pe-bull-pos': false, 'chk-pe-bull-neg': false,
  },
};

function bubApplyPreset(val) {
  if (val === 'custom') return; // user selected custom manually — do nothing
  const preset = BUB_PRESETS[val];
  if (!preset) return;
  Object.entries(preset).forEach(([id, checked]) => {
    const el = document.getElementById(id);
    if (el) el.checked = checked;
  });
  BUB.draw();
}

// Called by every checkbox onchange — switches dropdown to Custom
function bubPresetCustom() {
  const sel = document.getElementById('bub-preset');
  if (sel && sel.value !== 'custom') sel.value = 'custom';
  BUB.draw();
}

const OI_LEGEND_PRESETS = {
  'smart-sellers': {
    'oi-show-ce-up': false, 'oi-show-ce-down': true,
    'oi-show-pe-up': false, 'oi-show-pe-down': true,
  },
  builders: {
    'oi-show-ce-up': true, 'oi-show-ce-down': false,
    'oi-show-pe-up': true, 'oi-show-pe-down': false,
  },
  'index-rise': {
    'oi-show-ce-up': false, 'oi-show-ce-down': true,
    'oi-show-pe-up': true, 'oi-show-pe-down': false,
  },
  'index-fall': {
    'oi-show-ce-up': true, 'oi-show-ce-down': false,
    'oi-show-pe-up': false, 'oi-show-pe-down': true,
  },
  all: {
    'oi-show-ce-up': true, 'oi-show-ce-down': true,
    'oi-show-pe-up': true, 'oi-show-pe-down': true,
  },
  none: {
    'oi-show-ce-up': false, 'oi-show-ce-down': false,
    'oi-show-pe-up': false, 'oi-show-pe-down': false,
  },
};

function applyOiLegendPreset(value) {
  if (value === 'custom') return;
  const preset = OI_LEGEND_PRESETS[value];
  if (!preset) return;
  Object.entries(preset).forEach(([id, checked]) => {
    const checkbox = document.getElementById(id);
    if (checkbox) checkbox.checked = checked;
  });
  BUB.draw();
}

function oiLegendCustom() {
  const select = document.getElementById('oi-legend-preset');
  if (select) select.value = 'custom';
  BUB.draw();
}
