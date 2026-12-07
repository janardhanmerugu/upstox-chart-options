// ─────────────────────────────────────────────────────────────────────────────
// WEBSOCKET — Main connection for auth, spot data, and option chains
// Architecture: Single main WebSocket handles multiple message types
// ─────────────────────────────────────────────────────────────────────────────

function resolvedWebSocketUrl() {
  const configured = CONFIG.WEBSOCKET_URL;
  return configured;
}

let wsRetryTmr = null;
let wsAutoReconnect = true;
let wsReconnectPending = false;

function connectWS() {
  clearAlerts();  // Remove any old alert messages
  wsAutoReconnect = true;
  if (wsRetryTmr) {
    clearTimeout(wsRetryTmr);
    wsRetryTmr = null;
  }
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
  if (ws) ws.close();
  
  setStatus('connecting','CONNECTING…');
  const socketUrl = resolvedWebSocketUrl();
  connectionTracker.attempt(socketUrl);

  try {
    // Establish WebSocket to backend server
    ws = new WebSocket(socketUrl);
  } catch(e) {
    // Connection creation failed (network issue, etc.)
    showAlert('err','⚠ WebSocket creation failed: ' + e.message + '\n→ Check the server, cloud URL, and network access.', false);
    setStatus('err','ERROR');
    return;
  }

  const socket = ws;

  // ── CONNECTION ESTABLISHED ────────────────────────────────────────────
  socket.onopen = () => {
    connectionTracker.opened();
    setStatus('authed','● CONNECTED');
    setTok(null,'✅ Connected! Enter your token and server password to save or fetch.');
    
    // Enable buttons that require connection
    document.getElementById('connectBtn').disabled    = true;
    document.getElementById('disconnectBtn').disabled = false;
    document.getElementById('saveTokenBtn').disabled  = false;
    document.getElementById('fetchTokenBtn').disabled = false;
    renderActiveSubscriptions([]);
    
    showAlert('info','✅ Connected! Enter your token and server password to save or fetch.', false);
    
    // Start TPS (Ticks Per Second) monitoring
    // Measures data flow rate from server
    if (tpsTmr) clearInterval(tpsTmr);
    tpsTmr = setInterval(() => {
      const el = document.getElementById('s-tps');
      if (el) el.textContent = tickCnt;  // Display ticks received in last second
      tickCnt = 0;  // Reset counter for next second
    }, CONFIG.TPS_INTERVAL_MS);

    if (wsReconnectPending) {
      const savedToken = sessionStorage.getItem('upstox_token');
      if (savedToken) {
        socket.send(JSON.stringify({ type: 'auth', token: savedToken }));
        showAlert('info','🔄 Reconnected. Restoring your session…', false);
      } else {
        wsReconnectPending = false;
      }
    }
  };

  // ── MESSAGE HANDLER ────────────────────────────────────────────────────
  socket.onmessage = e => {
    let msg; 
    try { 
      msg = JSON.parse(e.data); 
    } catch(_) { 
      return;  // Ignore malformed messages
    }
    connectionTracker.message();
    
    tickCnt++;  // Increment tick counter for TPS monitoring
    const t = msg.type;

    // ── AUTH RESPONSE ──────────────────────────────────────────────────
    if (t === 'auth_ok') {
      setTok(true,'✅ Token accepted!');
      setStatus('live','● READY');
      showAlert('ok','✅ Token accepted. Pick underlying & click ⬇ Load Chain');
      if (wsReconnectPending) {
        wsReconnectPending = false;
        if (selSym) {
          const backendIv = (selIv === 5 || selIv === 15 || selIv === 30 ||
            selIv === 60 || selIv === 300 || selIv === 900) ? 1 : selIv;
          ws.send(JSON.stringify({ type: 'subscribe', symbol: selSym, interval: backendIv }));
        }
      }
      
      optOnAuthOk();  // Trigger option chain UI updates
      reconnectOptionSubscriptions();
    }
    else if (t === 'token_saved') {
      document.getElementById('token-store-password').value = '';
      showAlert('ok','✅ Token saved on the server.');
    }
    else if (t === 'saved_token') {
      document.getElementById('token-input').value = msg.token;
      sessionStorage.removeItem('upstox_token');
      tokSaved = false;
      document.getElementById('index-load-btn').disabled = true;
      document.getElementById('opt-fetch-btn').disabled = true;
      document.getElementById('opt-refresh-oi-btn').disabled = true;
      setTok(null,'Token fetched. Click Save on Server to authenticate.');
    }
    else if (t === 'token_store_error') {
      showAlert('err','⚠ '+msg.message,false);
    }
    else if (t === 'auth_fail') { 
      setTok(false,'❌ '+msg.message); 
      showAlert('err','⚠ '+msg.message, false); 
    }
    else if (t === 'subscriptions') {
      renderActiveSubscriptions(msg.instruments);
    }
    else if (t === 'unsubscribed') {
      removeActiveSubscription(msg.symbol);
      if (!msg.removed) showAlert('warn', `⚠ ${msg.symbol} was not active on the server.`);
    }

    else if (t === 'open_interest_data') {
      OIB.setData(msg.bubbles || []);
    }
    else if (t === 'open_interest_error') {
      const status = document.getElementById('oi-status');
      if (status) status.textContent = msg.message || 'Failed to load OI bubbles.';
    }
    else if (t === 'replay_started') {
      marketReplayState = 'playing';
      OIB.setReplayTime(Number(msg.first_timestamp) / 1000);
      if (!lwChart && !initCharts()) return;
      cData = []; vData = []; cMap = {};
      aggBucket = null;
      BUB.items = [];
      BUB.clearOptionBuckets();
      RD.clear();
      cSeries.setData([]);
      vSeries.setData([]);
      setLiveMode(true);
      const barCount = document.getElementById('s-bars');
      if (barCount) barCount.textContent = '0';
      updateMarketReplayControls();
      setMarketReplayStatus(
        `Replaying ${msg.instrument} @ ${ivLabel(selIv)} · ${msg.speed}×`
      );
      BUB.draw();
    }
    else if (t === 'replay_update') {
      if (!lwChart && !initCharts()) return;
      OIB.setReplayTime(Number(msg.ltt) / 1000);
      (msg.candles || []).forEach(candle => upsertCandle(candle, false, true));
      const currentCandle = msg.current_candle;
      if (currentCandle) {
        upsertCandle(currentCandle, false, true);
        updateTicker(currentCandle, msg.instrument);
      }
      updateLTP(msg.ltp);
      const lastEl = document.getElementById('s-last');
      if (lastEl) lastEl.textContent = fT(msg.ltt);
      const barCount = document.getElementById('s-bars');
      if (barCount) barCount.textContent = candleCount(cData);
      RD.draw();
      if (_atRealTime) lwChart.timeScale().scrollToRealTime();
      BUB.scheduleDraw();
    }
    else if (t === 'replay_paused') {
      marketReplayState = 'paused';
      updateMarketReplayControls();
      setMarketReplayStatus('Replay paused.');
    }
    else if (t === 'replay_resumed') {
      marketReplayState = 'playing';
      updateMarketReplayControls();
      setMarketReplayStatus('Replay resumed.');
    }
    else if (t === 'replay_speed_changed') {
      setMarketReplayStatus(`Replay speed: ${msg.speed}×`);
    }
    else if (t === 'replay_complete') {
      marketReplayState = 'completed';
      updateMarketReplayControls();
      setMarketReplayStatus(`Replay complete · ${msg.tick_count} ticks.`);
      BUB.draw();
    }
    else if (t === 'replay_stopped') {
      marketReplayState = 'stopped';
      updateMarketReplayControls();
      setMarketReplayStatus('Replay stopped.');
      BUB.draw();
    }
    else if (t === 'replay_error') {
      marketReplayState = 'stopped';
      OIB.setReplayTime(null);
      updateMarketReplayControls();
      setMarketReplayStatus(msg.message || 'Replay failed.');
    }
    else if (t === 'delta_change_history') {
      if (msg.instrument !== OPT_INDEX_KEY[optUL] ||
          msg.request_id !== deltaChangeHistoryRequestId) return;
      const added = mergeDeltaChangeHistory(msg.bubbles || []);
      const status = document.getElementById('delta-history-status');
      if (status) status.textContent = `${added} stored bubbles loaded.`;
    }
    else if (t === 'delta_change_history_error') {
      if (msg.request_id !== deltaChangeHistoryRequestId) return;
      const status = document.getElementById('delta-history-status');
      if (status) status.textContent = msg.message || 'Failed to load stored Delta Change bubbles.';
    }

    // ── INITIAL DATA LOAD (called when new symbol subscribed) ────────────
    else if (t === 'init') {
      if (msg.candles && msg.candles.length > 0) {
        if (!lwChart && !initCharts()) return;  // Initialize chart if needed
        aggBucket = null;
        
        // Batch-load historical candles
        msg.candles.forEach(c => upsertCandle(aggCandle(c), true));
        _flushBulk();  // Push all accumulated candles to chart in one setData() call
        RD.draw();

        // Flush all candles to chart in one operation
        setTimeout(() => {
          BUB.clear();
          fitChartContent();  // Fit time range and restore price autoscale
          requestAnimationFrame(() => { BUB.draw(); RD.draw(); });
        }, 120);
        
        // Update ticker display with latest candle
        updateTicker(msg.candles[msg.candles.length-1], msg.symbol || '');
        document.getElementById('s-iv').textContent = ivLabel(selIv);
      }
    }

    // ── HISTORY-FIRST INDEX LOAD ────────────────────────────────────────
    // Render stored candles before opening the live subscription. The server
    // already exposes this endpoint for the futures chart workflow.
    else if (t === 'symbol_history') {
      if (msg.instrument !== selSym) return;
      if (!lwChart && !initCharts()) return;

      aggBucket = null;
      BUB.clear();
      cData = []; vData = []; cMap = {};
      RD.clear();
      setTradeHistoricalTicks(msg.instrument, msg.ticks);
      msg.candles.forEach(c => upsertCandle(aggCandle(c), true));
      _flushBulk();
      RD.draw();

      if (msg.candles.length > 0) {
        updateTicker(msg.candles[msg.candles.length - 1], msg.instrument);
      }
      historyReadyForSubscribe = true;
      ws.send(JSON.stringify({
        type: 'subscribe', symbol: selSym,
        interval: msg.interval, display_interval: selIv,
      }));
      setLiveMode(true);
      document.getElementById('s-iv').textContent = ivLabel(selIv);
      setTimeout(() => {
        if (lwChart) {
          fitChartContent();
          requestAnimationFrame(() => { BUB.draw(); RD.draw(); });
        }
      }, 120);
    }

    // ── SWITCHING SYMBOLS (transitioning between different instruments) ───
    else if (t === 'switching') {
      clearAlerts();
      if (!lwChart && !initCharts()) return;
      if (historyReadyForSubscribe) {
        historyReadyForSubscribe = false;
      } else {
        BUB.clear();
        aggBucket = null;
      }
      showAlert('info',`🔄 Switching to ${msg.symbol} @ ${ivLabel(selIv)}…`);
      document.getElementById('s-sym').textContent     = msg.symbol;
      document.getElementById('s-iv').textContent      = ivLabel(selIv);
      document.getElementById('sym-disp').textContent  = msg.symbol;
    }

    // ── LIVE STATUS UPDATES ────────────────────────────────────────────
    else if (t === 'status') {
      connectionTracker.serverStatus(msg.status, msg.diagnostic);
      if (msg.status === 'connected') {
        document.getElementById('s-sym').textContent = msg.symbol;
        document.getElementById('s-iv').textContent  = ivLabel(selIv);
        setStatus('live','● LIVE');
      } 
      else if (msg.status === 'error') {
        showAlert('err','⚠ Feed error: '+msg.message, false);
      } 
      else if (msg.status === 'auth_error') {
        setStatus('err','⚠ FEED REJECTED');
        setTok(false,'❌ Upstox rejected feed (403); check token and active connections.');
        showAlert('err','🔑 Upstox rejected the market-data connection (403). Check token validity and active market-data connections.',false);
      } 
      else if (msg.status === 'reconnecting') {
        setStatus('connecting','RECONNECTING…');
        showAlert('warn','🔄 '+msg.message, false);
      }
    }

    // ── LIVE CANDLE (new 1-second candle arriving) ─────────────────────
    else if (t === 'candle') {
      if (!lwChart && !initCharts()) return;
      
      // Aggregate raw candle if needed
      const chartCandle = msg.replay ? msg.candle : aggCandle(msg.candle);
      
      // Add/update chart
      upsertCandle(chartCandle, false);
      RD.draw();
      updateTicker(chartCandle, msg.instrument);
      
      // Feed to bubbles system (for CE/PE calculations)
      if (!msg.replay) BUB.pushSpot5s(msg.candle);
      
      // Auto-scroll to latest if in live mode
      if (_atRealTime) lwChart.timeScale().scrollToRealTime();
      
      BUB.scheduleDraw();
    }

    // ── TICK (Last Trade Price update, between candles) ────────────────
    else if (t === 'tick') {
      if (!lwChart && !initCharts()) return;
      updateLTP(msg.ltp);  // Update single price value
      if (msg.replay) {
        OIB.setReplayTime(Number(msg.ltt) / 1000);
      } else {
        OIB.updateLivePrice(msg.ltp);
        autoStrikeCheck(msg.ltp);  // Auto strike re-select if enabled
      }
      
      // Update timestamp
      const lastEl = document.getElementById('s-last');
      if (lastEl) lastEl.textContent = fT(msg.ltt);
      
      // If mid-candle data available, update display
      if (msg.current_candle) {
        const chartCandle = msg.replay
          ? msg.current_candle
          : aggCandle(msg.current_candle);
        upsertCandle(chartCandle, false);
        RD.draw();
        updateTicker(chartCandle, msg.instrument);
      }
    }

    else if (t === 'option_expiries')       { onOptExpiries(msg); }
    else if (t === 'option_expiries_error') { onOptError(msg.message || 'Expiry fetch failed'); }
    else if (t === 'option_chain')          { onOptChain(msg); }
    else if (t === 'option_chain_error')    { onOptError(msg.message || 'Chain fetch failed'); }

    else if (t === 'error') { showAlert('err','⚠ '+msg.message, false); }
  };

  socket.onerror = (event) => {
    connectionTracker.error(event && event.message);
    setStatus('err','ERROR');
    showAlert('err',`⚠ Cannot connect to ${socketUrl}\n→ Start server first, then retry.`, false);
  };

  socket.onclose = (event) => {
    if (ws !== socket) return;
    connectionTracker.closed(event);
    try {
      setStatus('idle','DISCONNECTED');
      document.getElementById('connectBtn').disabled    = false;
      document.getElementById('disconnectBtn').disabled = true;
      document.getElementById('saveTokenBtn').disabled  = true;
      document.getElementById('fetchTokenBtn').disabled = true;
      document.getElementById('index-load-btn').disabled = true;
      if (tpsTmr) { clearInterval(tpsTmr); tpsTmr = null; }
      const tpsEl = document.getElementById('s-tps');
      if (tpsEl) tpsEl.textContent = '—';
      renderActiveSubscriptions([]);
      if (['loading', 'playing', 'paused'].includes(marketReplayState)) {
        marketReplayState = 'stopped';
        updateMarketReplayControls();
        setMarketReplayStatus('Connection lost; replay stopped. Start replay again after reconnecting.');
      }
      tokSaved = false; setTok(null,'Disconnected.');
      ws = null;
      if (wsAutoReconnect && !wsRetryTmr) {
        wsReconnectPending = true;
        wsRetryTmr = setTimeout(() => {
          wsRetryTmr = null;
          connectWS();
        }, CONFIG.WS_RETRY_MS || 5000);
      }
    } catch(e) { console.error('Disconnect handler error:', e); }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// OPTION WEBSOCKETS — one connection per selected instrument
// ─────────────────────────────────────────────────────────────────────────────
function optionBubbleSettings(subscription) {
  return {
    bubble_mode: true,
    option_type: subscription.optionType,
    strike: subscription.strike,
    expiry: subscription.expiry,
    trading_symbol: subscription.tradingSymbol || subscription.key,
    underlying: subscription.underlying || OPT_INDEX_KEY[optUL],
    min_ratio_ce: Math.max(0, Number(bubMinRatioCE) || 0),
    min_ratio_pe: Math.max(0, Number(bubMinRatioPE) || 0),
    min_spot_delta: Math.max(0, Number(bubSpotDeltaMin) || 0),
    min_oi_change: Math.max(0, Number(document.getElementById('oi-min-change')?.value) || 0),
  };
}

function notifyOptionBubbleConfig() {
  optionSubscriptions.forEach(subscription => {
    const socket = subscription.socket;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({
        type: 'bubble_config',
        enabled: true,
        ...optionBubbleSettings(subscription),
      }));
    }
  });
}

function _makeOptWS(subscription) {
  if ((!tokSaved && !sessionStorage.getItem('upstox_token')) || !subscription.key) return null;
  const s = new WebSocket(resolvedWebSocketUrl());
  s.onopen = () => {
    const tok = sessionStorage.getItem('upstox_token') ||
      document.getElementById('token-input').value.trim();
    if (!tok) {
      s.close();
      return;
    }
    subscription.connectedAt = Date.now();
    s.send(JSON.stringify({ type: 'auth', token: tok }));
  };
  s.onmessage = e => {
    let msg; try { msg = JSON.parse(e.data); } catch(_) { return; }
    if (msg.type === 'subscriptions') {
      renderActiveSubscriptions(msg.instruments);
    } else if (msg.type === 'auth_ok') {
      const backendIv = (selIv === 5 || selIv === 15 || selIv === 30 || selIv === 60 || selIv === 300 || selIv === 900) ? 1 : selIv;
      subscription.status = 'SUBSCRIBING';
      s.send(JSON.stringify({
        type: 'subscribe',
        symbol: subscription.key,
        interval: backendIv,
        ...optionBubbleSettings(subscription),
      }));
      renderOptionSubscriptions();
    } else if (msg.type === 'premium_bubble') {
      BUB.pushServerBubble(msg.bubble);
    } else if (msg.type === 'oi_bubble') {
      OIB.pushServerLive(msg.bubble);
    } else if (msg.type === 'candle') {
      if (subscription.optionType === 'CE') BUB.pushCE5s(msg.candle, subscription.key);
      else BUB.pushPE5s(msg.candle, subscription.key);
      OIB.pushLive(subscription.optionType, subscription.key, msg.candle);
    } else if (msg.type === 'tick' && msg.current_candle) {
      if (subscription.optionType === 'CE') BUB.pushCE5s(msg.current_candle, subscription.key);
      else BUB.pushPE5s(msg.current_candle, subscription.key);
      OIB.pushLive(subscription.optionType, subscription.key, msg.current_candle);
    } else if (msg.type === 'status') {
      subscription.status = msg.status === 'connected' ? 'LIVE' :
        (msg.status === 'auth_error' || msg.status === 'error' ? 'ERROR' : msg.status.toUpperCase());
      renderOptionSubscriptions();
    }
  };
  s.onerror = () => {
    subscription.status = 'ERROR';
    renderOptionSubscriptions();
  };
  s.onclose = () => {
    if (subscription.socket === s && optionSubscriptions.includes(subscription)) {
      if (subscription.connectedAt && Date.now() - subscription.connectedAt > 30000) {
        subscription.retryCount = 0;
      }
      subscription.connectedAt = null;
      subscription.socket = null;
      subscription.status = 'OFFLINE';
      renderOptionSubscriptions();
      scheduleOptionReconnect(subscription);
    }
  };
  return s;
}

function scheduleOptionReconnect(subscription) {
  if (!wsAutoReconnect || !optionSubscriptions.includes(subscription) ||
      !sessionStorage.getItem('upstox_token') || subscription.reconnectTimer) return;
  const attempt = subscription.retryCount || 0;
  const delay = Math.min(1000 * (2 ** attempt), 30000);
  subscription.retryCount = attempt + 1;
  subscription.reconnectTimer = setTimeout(() => {
    subscription.reconnectTimer = null;
    if (!wsAutoReconnect || !optionSubscriptions.includes(subscription) ||
        subscription.socket) return;
    subscription.socket = _makeOptWS(subscription);
    if (!subscription.socket) {
      subscription.status = 'ERROR';
      renderOptionSubscriptions();
    }
  }, delay);
}

function subscribeOptionInstrument(details) {
  const existing = optionSubscriptions.find(item => item.key === details.key);
  if (existing) return existing;

  const sameType = optionSubscriptions.filter(item => item.optionType === details.optionType);
  if (sameType.length >= 5) {
    if (!details.replaceOldest) {
      showAlert('warn', `⚠ You can subscribe to only five ${details.optionType} instruments.`);
      return null;
    }
    unsubscribeOptionInstrument(sameType[0].key);
  }

  if (!tokSaved) {
    showAlert('warn', '⚠ Save your token before subscribing to options.');
    return null;
  }

  const subscription = {
    ...details,
    underlying: details.underlying || OPT_INDEX_KEY[optUL],
    socket: null,
    status: 'CONNECTING',
  };
  optionSubscriptions.push(subscription);
  subscription.socket = _makeOptWS(subscription);
  renderOptionSubscriptions();
  return subscription;
}

function renderOptionSubscriptions() {
  document.querySelectorAll('#opt-strikes button[data-instrument-key]').forEach(button => {
    const subscription = optionSubscriptions.find(item => item.key === button.dataset.instrumentKey);
    button.classList.toggle('active', Boolean(subscription));
    button.querySelector('.opt-unsubscribe-mark')?.remove();
    if (!subscription) return;
    const mark = document.createElement('span');
    mark.className = 'opt-unsubscribe-mark';
    mark.textContent = '×';
    mark.setAttribute('aria-label', `Unsubscribe ${subscription.optionType} ${subscription.strike}`);
    mark.title = `Unsubscribe ${subscription.optionType} ${subscription.strike}`;
    mark.onclick = event => {
      event.stopPropagation();
      unsubscribeOptionInstrument(subscription.key);
    };
    button.appendChild(mark);
  });
}

function unsubscribeOptionInstrument(instrumentKey) {
  const index = optionSubscriptions.findIndex(item => item.key === instrumentKey);
  if (index < 0) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showAlert('warn', '⚠ Connect to the server to unsubscribe this instrument.');
    return;
  }

  ws.send(JSON.stringify({ type: 'unsubscribe', symbol: instrumentKey }));
  const [subscription] = optionSubscriptions.splice(index, 1);
  if (subscription.socket) {
    subscription.socket.onclose = null;
    try { subscription.socket.close(); } catch(_) {}
  }
  if (subscription.reconnectTimer) {
    clearTimeout(subscription.reconnectTimer);
    subscription.reconnectTimer = null;
  }
  BUB.clearOptionBucket(subscription.optionType, instrumentKey);

  const remaining = optionSubscriptions.filter(item => item.optionType === subscription.optionType).at(-1);
  if (subscription.optionType === 'CE') {
    selCEKey = remaining?.key || null;
    selCEStrike = remaining?.strike || null;
  } else {
    selPEKey = remaining?.key || null;
    selPEStrike = remaining?.strike || null;
  }
  syncOptionStrikeLines();
  renderOptionSubscriptions();
}

function reconnectOptionSubscriptions() {
  optionSubscriptions.forEach(subscription => {
    if (!subscription.socket || subscription.socket.readyState === WebSocket.CLOSED) {
      subscription.status = 'CONNECTING';
      subscription.socket = _makeOptWS(subscription);
    }
  });
  renderOptionSubscriptions();
}

function sanitizeLatin1String(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018/g, "'")
    .replace(/\u2019/g, "'")
    .replace(/\u201c/g, '"')
    .replace(/\u201d/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x00-\xFF]/g, '?');
}

function disconnectWS() {
  wsAutoReconnect = false;
  wsReconnectPending = false;
  if (wsRetryTmr) {
    clearTimeout(wsRetryTmr);
    wsRetryTmr = null;
  }
  // Close browser connections without sending provider unsubscribe requests.
  if (ws)   { try { ws.close();   } catch(_){} ws   = null; }
  optionSubscriptions.forEach(subscription => {
    if (subscription.reconnectTimer) {
      clearTimeout(subscription.reconnectTimer);
      subscription.reconnectTimer = null;
    }
    if (subscription.socket) {
      subscription.socket.onclose = null;
      try { subscription.socket.close(); } catch(_) {}
      subscription.socket = null;
      subscription.status = 'OFFLINE';
    }
  });
  renderOptionSubscriptions();
  
  // Reset bubble accumulators
  BUB.clearOptionBuckets();
  spot5Bucket = { cur: null, _last: null };
  
  // Update UI to show disconnected state
  setStatus('idle', 'DISCONNECTED');
  document.getElementById('connectBtn').disabled    = false;
  document.getElementById('disconnectBtn').disabled = true;
  document.getElementById('saveTokenBtn').disabled  = true;
  document.getElementById('fetchTokenBtn').disabled = true;
  document.getElementById('index-load-btn').disabled = true;
  
  // Stop TPS monitoring timer
  if (tpsTmr) { clearInterval(tpsTmr); tpsTmr = null; }
  const tpsEl = document.getElementById('s-tps');
  if (tpsEl) tpsEl.textContent = '—';
  
  // Clear auth state
  tokSaved = false;
  setTok(null, 'Disconnected.');
}

// ─────────────────────────────────────────────────────────────────────────────
// OPTION CHAIN WS HANDLERS
// ─────────────────────────────────────────────────────────────────────────────
function optFetchExpiries() {
  if (!ws || ws.readyState !== WebSocket.OPEN) { showAlert('err','⚠ Connect first.'); return; }
  const underlying = OPT_INDEX_KEY[optUL];
  if (!underlying) { showAlert('warn','⚠ Pick an underlying first.'); return; }
  document.getElementById('opt-chain-status').textContent = '⏳ Fetching expiries…';
  ws.send(JSON.stringify({ type: 'get_option_expiries', underlying: sanitizeLatin1String(underlying) }));
}

async function optFetchChain(refreshOi = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !tokSaved) {
    showAlert('err','⚠ Connect & save token first.'); return;
  }
  const exp = document.getElementById('opt-expiry').value;
  if (!exp) { showAlert('warn','⚠ Select an expiry first.'); return; }

  document.getElementById('opt-fetch-btn').disabled = true;
  const refreshOiBtn = document.getElementById('opt-refresh-oi-btn');
  refreshOiBtn.disabled = true;
  document.getElementById('opt-chain-status').textContent =
    refreshOi ? '⏳ Updating option-chain OI…' : '⏳ Loading option chain…';
  if (!refreshOi) {
    document.getElementById('opt-strikes').innerHTML = '';
    document.getElementById('opt-strikes-row').style.display = 'none';
  }

  // Fetch live spot from Upstox REST
  const spotKey = OPT_INDEX_KEY[optUL] || selSym;
  let spotHint  = null;
  const token   = document.getElementById('token-input').value.trim();
  if (token) {
    try {
      const resp = await fetch(
        `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${encodeURIComponent(spotKey)}`,
        { headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' } }
      );
      const data = await resp.json();
      for (const v of Object.values(data?.data || {})) {
        const price = v?.last_price ?? v?.ltp;
        if (price && parseFloat(price) > 100) { spotHint = parseFloat(price); break; }
      }
    } catch(e) { console.warn('Browser spot fetch failed:', e); }
  }
  if (!spotHint) {
    const ltpVal = parseFloat((document.getElementById('t-ltp').textContent || '').replace(/,/g,''));
    if (ltpVal > 100) spotHint = ltpVal;
  }

  ws.send(JSON.stringify({
    type: 'get_option_chain',
    underlying: sanitizeLatin1String(spotKey),
    expiry: sanitizeLatin1String(exp),
    spot_hint: spotHint
  }));
}

function onOptExpiries(msg) {
  const expiries = msg.expiries || [];
  optExpiries = expiries;
  const sel = document.getElementById('opt-expiry');
  sel.innerHTML = '<option value="">— select expiry —</option>';
  expiries.forEach(e => {
    const opt = document.createElement('option');
    opt.value = e; opt.textContent = e;
    sel.appendChild(opt);
  });
  if (expiries.length > 0) sel.value = expiries[0];
  document.getElementById('opt-fetch-btn').disabled = false;
  const refreshOiBtn = document.getElementById('opt-refresh-oi-btn');
  refreshOiBtn.disabled = !optChain;
  document.getElementById('opt-chain-status').textContent =
    `${expiries.length} expiries loaded  →  Click ⬇ Load Chain`;
}

function onOptChain(msg) {
  optChain = msg;
  document.getElementById('opt-fetch-btn').disabled = false;
  const refreshOiBtn = document.getElementById('opt-refresh-oi-btn');
  refreshOiBtn.disabled = false;
  optBuildStrikes();
}

function onOptError(msg) {
  document.getElementById('opt-fetch-btn').disabled = false;
  const refreshOiBtn = document.getElementById('opt-refresh-oi-btn');
  refreshOiBtn.disabled = !optChain;
  document.getElementById('opt-chain-status').textContent = '⚠ ' + msg;
  showAlert('err','⚠ Option chain error: ' + msg, false);
}

function optOnAuthOk() {
  document.getElementById('index-load-btn').disabled = false;
  document.getElementById('opt-chain-status').textContent = 'Token ready → select underlying & Load Chain';
  optFetchExpiries();
}
