// ─────────────────────────────────────────────────────────────────────────────
// BUBBLE OVERLAY
// Draws a transparent canvas EXACTLY over the LightweightCharts pane.
// Uses chart.timeScale().timeToCoordinate() and series.priceToCoordinate()
// to map (candle.time, candle.open) → canvas pixel (x, y).
// Redraws on: new candle, scroll, zoom, resize.
// ─────────────────────────────────────────────────────────────────────────────
const BUB = {
  canvas:  null,
  ctx:     null,
  items:   [],      // [{time, open, ratio, optType:'CE'|'PE', optDelta, spotDelta, ...}]
  ceBuckets: new Map(),
  peBuckets: new Map(),
  strikeRows: new Map(),
  selectedStrikes: null,
  MAX:     6000,
  MIN_R:   2,
  hovered: null,
  drawScheduled: false,
  lastBuySignals: [],
  lastSellSignals: [],
  signalDayCountsKey: '',
  buySignalCacheKey: '',
  sellSignalCacheKey: '',

  // ── Create canvas overlay inside #chart-con ──────────────────────────────
  mount() {
    const old = document.getElementById('bub-canvas');
    if (old) old.remove();
    const canvas = document.createElement('canvas');
    canvas.id = 'bub-canvas';
    canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:5;';
    document.getElementById('chart-con').appendChild(canvas);
    this.canvas = canvas;
    this.ctx    = canvas.getContext('2d');
    canvas.addEventListener('mousemove',  e => this._onMove(e));
    canvas.addEventListener('mouseleave', () => this._onLeave());
  },

  scheduleDraw() {
    if (this.drawScheduled) return;
    this.drawScheduled = true;
    requestAnimationFrame(() => {
      this.drawScheduled = false;
      this.draw();
    });
  },

  sync() {
    if (!this.canvas) return;
    const w = this.canvas.offsetWidth, h = this.canvas.offsetHeight;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }
  },

  _chartTime(t5s) {
    if (selIv === 5 || selIv === 15 || selIv === 30 || selIv === 60 || selIv === 300 || selIv === 900) {
      return Math.floor(t5s / selIv) * selIv;
    }
    return t5s;
  },

  _acc5s(bucket, raw) {
    const bt = Math.floor(raw.time / 5) * 5;
    let flushed = null;
    if (!bucket.cur || bucket.cur.time !== bt) {
      if (bucket.cur) flushed = { ...bucket.cur };
      bucket.cur = { time: bt, open: raw.open, high: raw.high,
                     low: raw.low, close: raw.close, volume: raw.volume || 0 };
    } else {
      bucket.cur.high   = Math.max(bucket.cur.high,  raw.high);
      bucket.cur.low    = Math.min(bucket.cur.low,   raw.low);
      bucket.cur.close  = raw.close;
      bucket.cur.volume = (bucket.cur.volume || 0) + (raw.volume || 0);
    }
    return flushed;
  },

  // ── CE bubble: ratio = ceDelta / spotAbs  →  +ve = premium rose, −ve = premium fell
  // ── color: ratio > 0 → green, ratio ≤ 0 → red
  _tryEmitCE(ceBucket, spotBucket, instrumentKey) {
    if (!ceBucket || !spotBucket) return;
    if (ceBucket.time !== spotBucket.time) return;
    const ceDelta   = ceBucket.close - ceBucket.open;
    if (ceDelta === 0) return;
    const spotDelta = Math.abs(spotBucket.close - spotBucket.open);
    const spotAbs   = spotDelta || 0.01;
    const ratio = ceDelta / spotAbs;
    if (Math.abs(ratio) < bubMinRatioCE) return;
    if (spotDelta < bubSpotDeltaMin) return;
    this._pushItem(spotBucket, ceDelta, spotDelta, ratio, 'CE', instrumentKey);
  },

  // ── PE bubble: negative ratio is bearish, positive ratio is bullish
  _tryEmitPE(peBucket, spotBucket, instrumentKey) {
    if (!peBucket || !spotBucket) return;
    if (peBucket.time !== spotBucket.time) return;
    const peDelta   = peBucket.close - peBucket.open;
    if (peDelta === 0) return;
    const spotDelta = Math.abs(spotBucket.close - spotBucket.open);
    const spotAbs   = spotDelta || 0.01;
    const ratio = peDelta / spotAbs;
    if (Math.abs(ratio) < bubMinRatioPE) return;
    if (spotDelta < bubSpotDeltaMin) return;
    this._pushItem(spotBucket, peDelta, spotDelta, ratio, 'PE', instrumentKey);
  },

  _pushItem(spotBucket, optDelta, spotDelta, ratio, optType, instrumentKey) {
    const selected = optionSubscriptions.find(item => item.key === instrumentKey);
    const strike = instrumentKey || (optType === 'CE' ? selCEKey : selPEKey);
    const strikePrice = selected?.strike ?? (optType === 'CE' ? selCEStrike : selPEStrike);
    // strikeLabel is what gets used as the filename: e.g. "NIFTY_22900_CE"
    const strikeLabel = strikePrice
      ? `${optUL}_${selected?.expiry || ''}_${strikePrice}_${optType}`
      : strike.replace(/[|/ ]/g, '_');
    this.items.push({
      time:      spotBucket.time,
      open:      spotBucket.open,
      spotClose: spotBucket.close,
      optDelta, spotDelta, ratio, optType, strike, strikeLabel,
    });
    if (this.items.length > this.MAX) this.items.shift();
    this.updateStrikeRows();
    const el = document.getElementById('s-bubs');
    if (el) el.textContent = this.items.length;
    this.draw();
  },

  pushServerBubble(raw) {
    if (!raw || !['CE', 'PE'].includes(raw.optType)) return;
    const item = {
      ...raw,
      time: Number(raw.time),
      open: Number(raw.open),
      spotClose: Number(raw.spotClose),
      optDelta: Number(raw.optDelta),
      spotDelta: Number(raw.spotDelta),
      ratio: Number(raw.ratio),
      _serverLive: true,
    };
    if (![item.time, item.open, item.spotClose, item.optDelta,
      item.spotDelta, item.ratio].every(Number.isFinite)) return;
    const key = `${item.instrument || item.strikeLabel || ''}|${item.optType}|${item.time}`;
    const existing = this.items.findIndex(candidate =>
      `${candidate.instrument || candidate.strikeLabel || ''}|${candidate.optType}|${candidate.time}` === key
    );
    if (existing >= 0) this.items[existing] = item;
    else this.items.push(item);
    while (this.items.length > this.MAX) this.items.shift();
    this.updateStrikeRows();
    const count = document.getElementById('s-bubs');
    if (count) count.textContent = this.items.length;
    this.draw();
  },

  _strikeKey(item) {
    return String(item.strikeLabel ?? item.instrument ?? item.strike ?? item.optType ?? '');
  },

  _dateTime(time) {
    const date = new Date((Number(time) + IST_OFFSET_S) * 1000);
    return {
      date: date.toISOString().slice(0, 10),
      time: date.toISOString().slice(11, 19),
    };
  },

  _strikeRowKey(item) {
    return `${this._dateTime(item.time).date}|${this._strikeKey(item)}|${item.optType}`;
  },

  updateStrikeRows() {
    const list = document.getElementById('bub-strikes-list');
    if (!list) return;
    const groups = new Map();
    this.items.forEach(item => {
      const dateTime = this._dateTime(item.time);
      const strikeKey = this._strikeKey(item);
      if (!strikeKey) return;
      if (!groups.has(dateTime.date)) {
        groups.set(dateTime.date, { date: dateTime.date, latest: Number(item.time), rows: new Map() });
      }
      const group = groups.get(dateTime.date);
      group.latest = Math.max(group.latest, Number(item.time));
      const strike = Number(item.strike);
      const labelMatch = strikeKey.match(/_(\d+(?:\.\d+)?)_(?:CE|PE)$/);
      const strikeValue = item.strike != null && Number.isFinite(strike)
        ? String(strike)
        : labelMatch?.[1] || null;
      const strikeLabel = strikeValue || strikeKey.replace(/_/g, ' ');
      const rowKey = `${dateTime.date}|${strikeValue || strikeKey.replace(/_(?:CE|PE)$/, '')}`;
      if (!group.rows.has(rowKey)) group.rows.set(rowKey, {
        strikeKey,
        strikeLabel,
        sides: {CE: new Set(), PE: new Set()},
      });
      const side = item.optType;
      if (side === 'CE' || side === 'PE') {
        group.rows.get(rowKey).sides[side].add(this._strikeRowKey(item));
      }
    });
    const rows = new Map();
    groups.forEach(group => group.rows.forEach((row, key) => rows.set(
      key,
      [...row.sides.CE, ...row.sides.PE],
    )));
    if (this.selectedStrikes) {
      rows.forEach((rowKeys, key) => {
        const previousKeys = new Set(this.strikeRows.get(key) || []);
        rowKeys.forEach(rowKey => {
          if (!previousKeys.has(rowKey)) this.selectedStrikes.add(rowKey);
        });
      });
    }
    this.strikeRows = rows;
    list.textContent = '';
    if (!rows.size) {
      const empty = document.createElement('tr');
      empty.innerHTML = '<td colspan="3">—</td>';
      list.appendChild(empty);
      return;
    }
    [...groups.values()].sort((a, b) => b.latest - a.latest).forEach(group => {
      const dateRow = document.createElement('tr');
      dateRow.className = 'oi-symbol-date-row';
      const dateCell = document.createElement('td');
      dateCell.colSpan = 3;
      const [year, month, day] = group.date.split('-').map(Number);
      const formattedDate = new Intl.DateTimeFormat('en-GB', {
        day: '2-digit', month: '2-digit', year: 'numeric',
      }).format(new Date(year, month - 1, day));
      dateCell.textContent = `${formattedDate} · ${this._dateTime(group.latest).time}`;
      dateRow.appendChild(dateCell);
      list.appendChild(dateRow);

      [...group.rows.values()].sort((a, b) =>
        a.strikeLabel.localeCompare(b.strikeLabel, undefined, {numeric: true})).forEach(rowData => {
        const row = document.createElement('tr');
        row.className = 'oi-symbol-entry-row';
        ['PE', null, 'CE'].forEach(side => {
          const cell = document.createElement('td');
          if (side === null) {
            cell.textContent = rowData.strikeLabel;
            cell.title = rowData.strikeLabel;
            cell.className = 'oi-symbol-strike';
          } else {
            const keys = [...rowData.sides[side]];
            if (keys.length) {
              const checkbox = document.createElement('input');
              checkbox.type = 'checkbox';
              checkbox.checked = this.selectedStrikes === null ||
                keys.every(key => this.selectedStrikes.has(key));
              checkbox.setAttribute('aria-label',
                `Show ${side} ${rowData.strikeLabel} delta bubbles on ${group.date}`);
              checkbox.onchange = () => {
                if (this.selectedStrikes === null) {
                  this.selectedStrikes = new Set(
                    [...this.strikeRows.values()].flat(),
                  );
                }
                keys.forEach(key => {
                  if (checkbox.checked) this.selectedStrikes.add(key);
                  else this.selectedStrikes.delete(key);
                });
                this.draw();
              };
              cell.appendChild(checkbox);
            }
            cell.className = `oi-symbol-side oi-symbol-${side.toLowerCase()}`;
          }
          row.appendChild(cell);
        });
        list.appendChild(row);
      });
    });
  },

  // ── Called with each raw candle from CE feed ──────────────────────────────
  pushCE5s(raw, instrumentKey = '__legacy_CE__') {
    if (!raw) return;
    const bucket = this.ceBuckets.get(instrumentKey) || { cur: null, _last: null };
    const flushed = this._acc5s(bucket, raw);
    if (flushed) { this._tryEmitCE(flushed, spot5Bucket._last, instrumentKey); bucket._last = flushed; }
    this.ceBuckets.set(instrumentKey, bucket);
  },

  // ── Called with each raw candle from PE feed ──────────────────────────────
  pushPE5s(raw, instrumentKey = '__legacy_PE__') {
    if (!raw) return;
    const bucket = this.peBuckets.get(instrumentKey) || { cur: null, _last: null };
    const flushed = this._acc5s(bucket, raw);
    if (flushed) { this._tryEmitPE(flushed, spot5Bucket._last, instrumentKey); bucket._last = flushed; }
    this.peBuckets.set(instrumentKey, bucket);
  },

  // ── Called with each raw candle from SPOT feed ────────────────────────────
  pushSpot5s(raw) {
    if (!raw) return;
    const flushed = this._acc5s(spot5Bucket, raw);
    if (flushed) {
      this.ceBuckets.forEach((bucket, instrumentKey) => this._tryEmitCE(bucket._last, flushed, instrumentKey));
      this.peBuckets.forEach((bucket, instrumentKey) => this._tryEmitPE(bucket._last, flushed, instrumentKey));
      spot5Bucket._last = flushed;
    }
  },

  clearOptionBucket(optionType, instrumentKey) {
    const buckets = optionType === 'CE' ? this.ceBuckets : this.peBuckets;
    buckets.delete(instrumentKey);
  },

  clearOptionBuckets() {
    this.ceBuckets.clear();
    this.peBuckets.clear();
  },

  // ── Map (time, price) → canvas pixel ──────────────────────────────────────
  toXY(time, price) {
    if (!lwChart || !cSeries) return null;
    try {
      const x = lwChart.timeScale().timeToCoordinate(time + IST_OFFSET_S);
      const y = cSeries.priceToCoordinate(price);
      if (x == null || y == null) return null;
      return { x, y };
    } catch(_) { return null; }
  },

  _radius(b) {
    return Math.min(bubMaxSize, Math.max(this.MIN_R, Math.abs(b.ratio) * bubScale * bubRadiusFactor));
  },

  // ── DRAW ──────────────────────────────────────────────────────────────────
  draw() {
    if (!this.ctx || !this.canvas) return;
    this.sync();
    const ctx = this.ctx;
    const W   = this.canvas.width;
    const H   = this.canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!bubOn || this.items.length === 0) {
      OIB.draw(ctx, W, H);
      if (typeof renderTradeMarkers === 'function') renderTradeMarkers();
      return;
    }

    // ── CLIP to plot area: exclude right price-scale panel ─────────────────
    // LightweightCharts renders price labels in a fixed-width strip on the
    // right. Clip the canvas so bubbles can never bleed into that area.
    let priceScaleW = 0;
    try { priceScaleW = lwChart.priceScale('right').width(); } catch(_) {}
    const plotW = W - priceScaleW;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, H);
    ctx.clip();

    // Read color pickers once per draw
    const clrCEBull = document.getElementById('clr-ce-bull')?.value || '#00e676';
    const clrCEBear = document.getElementById('clr-ce-bear')?.value || '#ff3d5a';
    const clrPEBull = document.getElementById('clr-pe-bull')?.value || '#ff3d5a';
    const clrPEBear = document.getElementById('clr-pe-bear')?.value || '#00e676';

    // Read direction checkboxes
    const chkCEBullPos = document.getElementById('chk-ce-bull-pos')?.checked ?? true;
    const chkCEBullNeg = document.getElementById('chk-ce-bull-neg')?.checked ?? true;
    const chkCEBearPos = document.getElementById('chk-ce-bear-pos')?.checked ?? true;
    const chkCEBearNeg = document.getElementById('chk-ce-bear-neg')?.checked ?? true;
    const chkPEBullPos = document.getElementById('chk-pe-bull-pos')?.checked ?? true;
    const chkPEBullNeg = document.getElementById('chk-pe-bull-neg')?.checked ?? true;
    const chkPEBearPos = document.getElementById('chk-pe-bear-pos')?.checked ?? true;
    const chkPEBearNeg = document.getElementById('chk-pe-bear-neg')?.checked ?? true;

    this.items.forEach((b) => {
      // Per-type min ratio filter
      const minRatio = b.optType === 'CE' ? bubMinRatioCE : bubMinRatioPE;
      if (Math.abs(b.ratio) < minRatio) { b._x = undefined; return; }
      if (this.selectedStrikes && !this.selectedStrikes.has(this._strikeRowKey(b))) { b._x = undefined; return; }

      // Spot delta magnitude filter — only apply when spotDelta is actually stored
      if (b.spotDelta > 0 && b.spotDelta < bubSpotDeltaMin) { b._x = undefined; return; }

      // ── Classify bubble type & index direction ────────────────────────────
      // CE Bullish  → CE ratio > 0  (premium rose  → calls bid up → bullish)
      // CE Bearish  → CE ratio ≤ 0  (premium fell  → calls sold   → bearish)
      // PE Bearish  → PE ratio < 0
      // PE Bullish  → PE ratio > 0
      const isCE    = b.optType === 'CE';
      const isBullish = b.ratio > 0;

      // Index direction: did spot move up (+ve) or down (−ve) during this 5s bar?
      // Use spotClose−open when available; fall back to ratio sign as proxy.
      let spotPos;
      if (b.spotClose !== undefined && b.open !== undefined && b.spotClose !== b.open) {
        spotPos = (b.spotClose - b.open) > 0;
      } else {
        // Proxy: positive option ratios imply bullish pressure
        spotPos = isBullish;
      }

      // ── Checkbox visibility gate ──────────────────────────────────────────
      // ▲ +ve checkbox = show this bubble type when index went UP
      // ▼ −ve checkbox = show this bubble type when index went DOWN
      let visible = false;
      if ( isCE &&  isBullish) visible = spotPos ? chkCEBullPos : chkCEBullNeg;
      if ( isCE && !isBullish) visible = spotPos ? chkCEBearPos : chkCEBearNeg;
      if (!isCE &&  isBullish) visible = spotPos ? chkPEBullPos : chkPEBullNeg;
      if (!isCE && !isBullish) visible = spotPos ? chkPEBearPos : chkPEBearNeg;
      if (!visible) { b._x = undefined; return; }

      let hexColor;
      if (isCE && isBullish)  hexColor = clrCEBull;
      else if (isCE)        hexColor = clrCEBear;
      else if (isBullish)   hexColor = clrPEBull;
      else                  hexColor = clrPEBear;
      const isGreenColor = isCE ? isBullish : !isBullish;

      // Recalculate chartTime based on current selIv
      b.chartTime = (selIv === 5 || selIv === 15 || selIv === 30 || selIv === 60 || selIv === 300 || selIv === 900)
        ? Math.floor(b.time / selIv) * selIv
        : b.time;

      const pt = this.toXY(b.chartTime, b.open);
      if (!pt) { b._x = undefined; return; }

      let { x, y } = pt;

      // Spread bubbles within candle bar for aggregated timeframes
      if (selIv === 5 || selIv === 15 || selIv === 30 || selIv === 60 || selIv === 300 || selIv === 900) {
        const slot       = Math.round((b.time - b.chartTime) / 5);
        const totalSlots = selIv / 5;
        const x2         = lwChart.timeScale().timeToCoordinate(b.chartTime + selIv + IST_OFFSET_S);
        const candleW    = (x2 != null) ? Math.abs(x2 - x) : 0;
        if (candleW > 1) x = x + ((slot + 0.5) / totalSlots - 0.5) * candleW;
      }

      const r     = this._radius(b);
      const isHov = this.hovered === b;
      const rr    = isHov ? r * 1.3 : r;

      b._x = x; b._y = y; b._r = r;

      if (x + rr < 0 || x - rr > W || y + rr < 0 || y - rr > H) return;

      const op = Math.min(bubOpacity + (isHov ? 0.15 : 0), 1.0);

      // Parse hex → rgba
      const hr = parseInt(hexColor.slice(1,3), 16);
      const hg = parseInt(hexColor.slice(3,5), 16);
      const hb = parseInt(hexColor.slice(5,7), 16);

      ctx.beginPath();
      ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${hr},${hg},${hb},${op})`;
      ctx.fill();

      ctx.strokeStyle = `rgba(${Math.max(0,hr-30)},${Math.max(0,hg-30)},${Math.max(0,hb-30)},${Math.min(op+0.15,1)})`;
      ctx.lineWidth = isHov ? 2 : 1;
      ctx.stroke();

      // Ratio label inside circle
      if (rr >= 10) {
        const txt      = Math.abs(b.ratio).toFixed(1);
        const fontSize = Math.max(7, Math.min(rr * 0.50, 13));
        ctx.save();
        ctx.font         = `bold ${fontSize}px "JetBrains Mono", monospace`;
        ctx.fillStyle    = isGreenColor ? 'rgba(0,30,15,0.95)' : 'rgba(255,220,220,0.95)';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, x, y);
        ctx.restore();
      }
    });

    // Restore canvas state (removes clip region)
    ctx.restore();
    OIB.draw(ctx, W, H);
    if (typeof renderTradeMarkers === 'function') renderTradeMarkers();
  },

  // ── Mouse move ─────────────────────────────────────────────────────────────
  _onMove(e) {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const mx   = e.clientX - rect.left;
    const my   = e.clientY - rect.top;
    let hit    = null;

    for (let i = this.items.length - 1; i >= 0; i--) {
      const b = this.items[i];
      if (b._x === undefined) continue;
      const dx = b._x - mx, dy = b._y - my;
      if (Math.sqrt(dx*dx + dy*dy) <= (b._r || 0) + 4) { hit = b; break; }
    }

    this.canvas.style.pointerEvents = hit ? 'all' : 'none';
    this.canvas.style.cursor        = hit ? 'crosshair' : '';

    if (hit !== this.hovered) { this.hovered = hit; this.draw(); }
    if (hit) this._showTip(e, hit);
    else     this._hideTip();
  },

  _onLeave() {
    this.canvas.style.pointerEvents = 'none';
    this.hovered = null;
    this._hideTip();
    this.draw();
  },

  _showTip(e, b) {
    const tip   = document.getElementById('bub-tip');
    const title = document.getElementById('btt-title');
    const body  = document.getElementById('btt-body');
    if (!tip || !title || !body) return;
    const isCE = b.optType === 'CE';
    const d    = new Date(b.time * 1000);
    // Apply IST (+5:30) manually via UTC getters to avoid double-shifting
    const totalMin = d.getUTCHours() * 60 + d.getUTCMinutes() + 330;  // 330 = 5h30m
    const hh = String(Math.floor(totalMin / 60) % 24).padStart(2,'0');
    const mm = String(totalMin % 60).padStart(2,'0');
    const ss = String(d.getUTCSeconds()).padStart(2,'0');
    const ts   = `${hh}:${mm}:${ss} IST`;

    const isGreenTip  = isCE ? (b.ratio > 0) : (b.ratio < 0);
    title.textContent = isCE
      ? (b.ratio > 0 ? '🟢 CE Rising' : '🔴 CE Falling')
      : (b.ratio > 0 ? '🔴 PE Rising' : '🟢 PE Falling');
    title.className   = 'btt ' + (isGreenTip ? 'bull' : 'bear');

    const optClass = isGreenTip ? 'bull' : 'bear';
    body.innerHTML =
      `<span style="color:var(--muted)">Time</span>  ${ts}<br>` +
      `<span style="color:var(--muted)">Spot Open</span>  ${b.open.toFixed(2)}<br>` +
      `<span style="color:var(--muted)">Spot |C-O|5s</span>  <span class="bull">${b.spotDelta.toFixed(2)}</span><br>` +
      `<span style="color:var(--muted)">${b.optType} C-O 5s</span>  <span class="${optClass}">${b.optDelta.toFixed(2)}</span><br>` +
      `<span style="color:var(--muted)">Ratio</span>  <b>${b.ratio.toFixed(2)}×</b>`;

    const hoverEl = document.getElementById('bub-hover-info');
    if (hoverEl) hoverEl.textContent = `${b.optType} ${b.ratio > 0 ? '▲' : '▼'}  ratio=${b.ratio.toFixed(2)}×`;

    tip.style.display     = 'block';
    tip.style.borderColor = isGreenTip ? 'var(--green)' : 'var(--red)';
    let tx = e.clientX + 14, ty = e.clientY - 20;
    if (tx + 260 > window.innerWidth)  tx = e.clientX - 270;
    if (ty + 160 > window.innerHeight) ty = e.clientY - 165;
    tip.style.left = tx + 'px';
    tip.style.top  = ty + 'px';
  },

  _hideTip() {
    const tip = document.getElementById('bub-tip');
    if (tip) tip.style.display = 'none';
    const hoverEl = document.getElementById('bub-hover-info');
    if (hoverEl) hoverEl.textContent = '';
  },

  clear() {
    this.items   = [];
    this.hovered = null;
    this.signalDayCountsKey = '';
    this.buySignalCacheKey = '';
    this.sellSignalCacheKey = '';
    this.strikeRows = new Map();
    this.selectedStrikes = null;
    this.updateStrikeRows();
    if (typeof OIB !== 'undefined') OIB.items = [];
    this._hideTip();
    if (this.ctx && this.canvas)
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const el = document.getElementById('s-bubs');
    if (el) el.textContent = '0';
    this.clearOptionBuckets();
    spot5Bucket = { cur: null, _last: null };
  },
};

const OIB = {
  items: [],
  signalDataVersion: 0,
  selectedRows: null,
  liveEnabled: false,
  liveOi: new Map(),
  liveIndexPrice: null,
  replayTime: null,
  setReplayTime(time) {
    const value = time == null ? null : Number(time);
    if (value == null || !Number.isFinite(value)) {
      this.replayTime = null;
      this.replayStartTime = null;
      return;
    }
    if (this.replayTime == null) this.replayStartTime = value;
    this.replayTime = value;
  },
  replayStartTime: null,
  updateLivePrice(price) {
    const value = Number(price);
    if (Number.isFinite(value)) this.liveIndexPrice = value;
  },
  pushLive(optionType, instrument, candle) {
    if (!instrument || !candle) return;
    const oi = Number(candle.open_interest);
    if (!Number.isFinite(oi)) return;
    const previous = this.liveOi.get(instrument);
    this.liveOi.set(instrument, oi);
    if (previous == null || oi === previous || !Number.isFinite(this.liveIndexPrice)) return;

    const item = {
      time: Number(candle.time),
      index_close: this.liveIndexPrice,
      option_type: optionType,
      symbol: instrument,
      strike: null,
      oi_change: oi - previous,
      instrument_id: instrument,
      live: true,
    };
    this.items.push(item);
    this.signalDataVersion += 1;
    if (this.selectedRows) this.selectedRows.add(this._rowKey(item));
    this.updateSymbols();
    this.draw();
  },
  pushServerLive(item) {
    if (!item || !['CE', 'PE'].includes(item.option_type)) return;
    const normalized = {
      ...item,
      time: Number(item.time),
      index_close: Number(item.index_close),
      oi_change: Number(item.oi_change),
      live: true,
    };
    if (![normalized.time, normalized.index_close, normalized.oi_change]
      .every(Number.isFinite)) return;
    const key = this._rowKey(normalized);
    const existing = this.items.findIndex(candidate =>
      this._rowKey(candidate) === key && Number(candidate.time) === normalized.time
    );
    if (normalized.oi_change === 0) {
      if (existing >= 0) this.items.splice(existing, 1);
      this.signalDataVersion += 1;
      this.updateSymbols();
      this.draw();
      return;
    }
    if (existing >= 0) this.items[existing] = normalized;
    else this.items.push(normalized);
    this.signalDataVersion += 1;
    if (this.selectedRows) this.selectedRows.add(key);
    this.updateSymbols();
    this.draw();
  },
  _dateTime(time) {
    const date = new Date((Number(time) + IST_OFFSET_S) * 1000);
    return {
      date: date.toISOString().slice(0, 10),
      time: date.toISOString().slice(11, 19),
    };
  },
  _rowKey(item) {
    const instrumentId = item.instrument_key ?? item.instrument_id ??
      item.instrumentId ?? item.symbol ?? '';
    return `${this._dateTime(item.time).date}|${String(instrumentId).trim()}`;
  },
  updateSymbols() {
    const list = document.querySelector('#oi-symbols .oi-symbols-list');
    if (!list) return;
    const rows = new Map();
    this.items.forEach(item => {
      const symbol = typeof item.symbol === 'string' ? item.symbol.trim() : '';
      const instrumentId = item.instrument_key ?? item.instrument_id ??
        item.instrumentId ?? symbol;
      if (!symbol || !instrumentId || item.time == null) return;
      const optionType = item.option_type;
      if (!['CE', 'PE'].includes(optionType)) return;
      const subscription = optionSubscriptions.find(entry => entry.key === instrumentId);
      const strike = item.strike != null && Number.isFinite(Number(item.strike))
        ? Number(item.strike)
        : subscription?.strike != null && Number.isFinite(Number(subscription.strike))
          ? Number(subscription.strike) : null;
      const strikeLabel = strike == null ? symbol : String(strike);
      const date = this._dateTime(item.time).date;
      const groupKey = `${date}|${strikeLabel}`;
      if (!rows.has(groupKey)) rows.set(groupKey, {
        strikeLabel,
        date,
        timestamp: Number(item.time),
        sides: { CE: new Map(), PE: new Map() },
      });
      const row = rows.get(groupKey);
      row.timestamp = Math.max(row.timestamp, Number(item.time));
      row.sides[optionType].set(this._rowKey(item), symbol);
    });
    list.textContent = '';
    if (!rows.size) {
      const empty = document.createElement('tr');
      empty.innerHTML = '<td colspan="3">—</td>';
      list.appendChild(empty);
      return;
    }
    const groups = new Map();
    rows.forEach(row => {
      if (!groups.has(row.date)) groups.set(row.date, { date: row.date, latest: row.timestamp, rows: [] });
      const group = groups.get(row.date);
      group.latest = Math.max(group.latest, row.timestamp);
      group.rows.push(row);
    });
    const allRowKeys = new Set(
      [...rows.values()].flatMap(row => [
        ...row.sides.CE.keys(),
        ...row.sides.PE.keys(),
      ]),
    );
    [...groups.values()].sort((a, b) => b.latest - a.latest).forEach(group => {
      const dateRow = document.createElement('tr');
      dateRow.className = 'oi-symbol-date-row';
      const dateCell = document.createElement('td');
      dateCell.colSpan = 3;
      const [year, month, day] = group.date.split('-').map(Number);
      const formattedDate = new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date(year, month - 1, day));
      dateCell.textContent = `${formattedDate} · ${this._dateTime(group.latest).time}`;
      dateRow.appendChild(dateCell);
      list.appendChild(dateRow);

      group.rows.sort((a, b) =>
        a.strikeLabel.localeCompare(b.strikeLabel, undefined, { numeric: true })).forEach(row => {
        const symbolRow = document.createElement('tr');
        symbolRow.className = 'oi-symbol-entry-row';
        ['PE', null, 'CE'].forEach(side => {
          const cell = document.createElement('td');
          if (side === null) {
            cell.textContent = row.strikeLabel;
            cell.title = row.strikeLabel;
            cell.className = 'oi-symbol-strike';
          } else {
            const sideRows = row.sides[side];
            if (sideRows.size) {
              const checkbox = document.createElement('input');
              checkbox.type = 'checkbox';
              const keys = [...sideRows.keys()];
              checkbox.checked = this.selectedRows === null ||
                keys.every(key => this.selectedRows.has(key));
              checkbox.setAttribute('aria-label',
                `Show ${side} ${row.strikeLabel} on ${row.date}`);
              checkbox.onchange = () => {
                if (this.selectedRows === null) this.selectedRows = new Set(allRowKeys);
                keys.forEach(key => {
                  if (checkbox.checked) this.selectedRows.add(key);
                  else this.selectedRows.delete(key);
                });
                BUB.draw();
              };
              cell.appendChild(checkbox);
            }
            cell.className = `oi-symbol-side oi-symbol-${side.toLowerCase()}`;
          }
          symbolRow.appendChild(cell);
        });
        list.appendChild(symbolRow);
      });
    });
  },
  clear() {
    this.items = [];
    this.signalDataVersion += 1;
    this.selectedRows = null;
    this.liveEnabled = false;
    this.liveOi.clear();
    this.liveIndexPrice = null;
    this.setReplayTime(null);
    this.signalDayCountsKey = '';
    this.updateSymbols();
    const status = document.getElementById('oi-status');
    if (status) status.textContent = `Uses the chart interval: ${ivLabel(selIv)}`;
    BUB.draw();
  },
  setData(items) {
    const liveItems = this.items.filter(item => item.live);
    const merged = new Map();
    (items || []).forEach(item => {
      const key = `${item.instrument_key ?? item.instrument_id ?? item.symbol ?? ''}|${item.time}`;
      merged.set(key, item);
    });
    liveItems.forEach(item => {
      const key = `${item.instrument_key ?? item.instrument_id ?? item.symbol ?? ''}|${item.time}`;
      merged.set(key, item);
    });
    this.items = [...merged.values()].sort((left, right) =>
      Number(left.time) - Number(right.time));
    this.signalDataVersion += 1;
    this.selectedRows = null;
    this.liveEnabled = true;
    this.liveOi.clear();
    this.updateSymbols();
    const status = document.getElementById('oi-status');
    if (status) {
      status.textContent = this.items.length
        ? `${this.items.length} OI bubbles @ ${ivLabel(selIv)}`
        : `No OI rows found @ ${ivLabel(selIv)}. Check dates and stored candles.`;
    }
    BUB.draw();
  },
  draw(ctx, width, height) {
    if (!lwChart || !cSeries) return;
    if (!oiBubOn) {
      this.drawBuySignals(ctx, width, height);
      this.drawSellSignals(ctx, width, height);
      this.updateSignalDayCounts();
      return;
    }
    const showCE = document.getElementById('oi-ce')?.checked ?? true;
    const showPE = document.getElementById('oi-pe')?.checked ?? true;
    let priceScaleW = 0;
    try { priceScaleW = lwChart.priceScale('right').width(); } catch(_) {}
    const plotW = Math.max(0, width - priceScaleW);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, height);
    ctx.clip();
    const radius = Math.max(0.001, Number(document.getElementById('oi-radius')?.value) / 3000 || oiBubbleRadiusMultiplier);
    const minOiChange = Math.max(0, Number(document.getElementById('oi-min-change')?.value) || 0);
    const maxRadius = 60;
    const defaultColors = {
      ceRise: '#C8191E',
      ceFall: '#A5D6A7',
      peRise: '#14C823',
      peFall: '#EF9A9A',
    };
    const ceRiseColor = document.getElementById('oi-ce-rise-color')?.value || defaultColors.ceRise;
    const ceFallColor = document.getElementById('oi-ce-fall-color')?.value || defaultColors.ceFall;
    const peRiseColor = document.getElementById('oi-pe-rise-color')?.value || defaultColors.peRise;
    const peFallColor = document.getElementById('oi-pe-fall-color')?.value || defaultColors.peFall;

    let firstItem = 0;
    let endItem = this.items.length;
    if (this.replayTime != null && this.replayStartTime != null) {
      let low = 0;
      let high = this.items.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (Number(this.items[middle].time) < this.replayStartTime) low = middle + 1;
        else high = middle;
      }
      firstItem = low;
      high = this.items.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (Number(this.items[middle].time) <= this.replayTime) low = middle + 1;
        else high = middle;
      }
      endItem = low;
    }
    for (let itemIndex = firstItem; itemIndex < endItem; itemIndex++) {
      const item = this.items[itemIndex];
      if ((item.option_type === 'CE' && !showCE) || (item.option_type === 'PE' && !showPE)) continue;
      const directionCheckbox = item.option_type === 'CE'
        ? (Number(item.oi_change) > 0 ? 'oi-show-ce-up' : 'oi-show-ce-down')
        : (Number(item.oi_change) > 0 ? 'oi-show-pe-up' : 'oi-show-pe-down');
      if (document.getElementById(directionCheckbox)?.checked === false) continue;
      if (this.selectedRows && !this.selectedRows.has(this._rowKey(item))) continue;
      if (Math.abs(Number(item.oi_change) || 0) < minOiChange) continue;
      const chartTime = (selIv === 5 || selIv === 15 || selIv === 30 || selIv === 60 || selIv === 300 || selIv === 900)
        ? Math.floor(item.time / selIv) * selIv
        : item.time;
      const point = BUB.toXY(chartTime, item.index_close);
      if (!point) continue;
      const bubbleRadius = Math.min(maxRadius, Math.max(2, Math.sqrt(Math.abs(item.oi_change)) * radius));
      if (point.x + bubbleRadius < 0 || point.x - bubbleRadius > width ||
          point.y + bubbleRadius < 0 || point.y - bubbleRadius > height) continue;
      const positive = item.oi_change > 0;
      const color = item.option_type === 'CE'
        ? (positive ? ceRiseColor : ceFallColor)
        : (positive ? peRiseColor : peFallColor);
      ctx.beginPath();
      ctx.arc(point.x, point.y, bubbleRadius, 0, Math.PI * 2);
      ctx.fillStyle = `${color}99`;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    this.drawBuySignals(ctx, width, height);
    this.drawSellSignals(ctx, width, height);
    this.updateSignalDayCounts();
  },
  drawBuySignals(ctx, width, height) {
    this.lastBuySignals = [];
    if (!buySignalsOn || selIv !== 60 || !cData.length) return;

    const minOiChange = Math.max(0,
      Number(document.getElementById('oi-min-change')?.value) || 0);
    const replaying = ['playing', 'paused'].includes(marketReplayState);
    const lastClose = replaying ? '' : cData[cData.length - 1]?.close;
    const cacheKey = `${cData.length}|${cData[cData.length - 1]?.time}|${lastClose}|${OIB.signalDataVersion}|${minOiChange}|${Math.floor(Date.now() / 60000)}`;
    if (cacheKey === this.buySignalCacheKey) {
      this.lastBuySignals = this.cachedBuySignals;
    } else {
      this.buySignalCacheKey = cacheKey;
      this.cachedBuySignals = this.calculateBuySignals(minOiChange);
      this.lastBuySignals = this.cachedBuySignals;
    }
    const signals = this.lastBuySignals;
    this.drawSignalLabels(ctx, width, height, signals, 'BUY', '#087f49', 'close');
    const status = document.getElementById('buy-signal-status');
    if (status) {
      const message = signals.length
        ? `${signals.length} BUY signal${signals.length === 1 ? '' : 's'} found.`
        : 'No BUY signals found for the loaded candles.';
      if (status.dataset.buyMessage !== message) {
        status.dataset.buyMessage = message;
        status.textContent = message;
      }
    }
  },
  calculateBuySignals(minOiChange) {
    const qualifyingMinutes = new Set();
    this.items.forEach(item => {
      const oiChange = Number(item.oi_change);
      if (this.replayTime != null && Number(item.time) > this.replayTime) return;
      if (item.option_type === 'CE' && oiChange < 0 &&
          Math.abs(oiChange) >= minOiChange && Number.isFinite(Number(item.time))) {
        qualifyingMinutes.add(Math.floor(Number(item.time) / 60) * 60);
      }
    });

    const candles = new Map();
    cData.forEach(candle => {
      if (candle.open == null || candle.close == null) return;
      const time = Number(candle.time) - IST_OFFSET_S;
      candles.set(time, { ...candle, time });
    });

    const signals = [];
    const currentMinute = Math.floor(Date.now() / 1000 / 60) * 60;
    candles.forEach((first, firstTime) => {
      const second = candles.get(firstTime + 60);
      if (!first || !second ||
          first.close >= first.open ||
          second.close <= second.open ||
          secondTimeIsOpen(second.time, currentMinute)) return;
      if (!qualifyingMinutes.has(firstTime) &&
          !qualifyingMinutes.has(firstTime + 60)) return;
      signals.push(second);
    });
    return signals;
  },
  drawSellSignals(ctx, width, height) {
    this.lastSellSignals = [];
    if (!sellSignalsOn || selIv !== 60 || !cData.length) return;

    const minOiChange = Math.max(0,
      Number(document.getElementById('oi-min-change')?.value) || 0);
    const replaying = ['playing', 'paused'].includes(marketReplayState);
    const lastClose = replaying ? '' : cData[cData.length - 1]?.close;
    const cacheKey = `${cData.length}|${cData[cData.length - 1]?.time}|${lastClose}|${OIB.signalDataVersion}|${minOiChange}|${Math.floor(Date.now() / 60000)}`;
    if (cacheKey === this.sellSignalCacheKey) {
      this.lastSellSignals = this.cachedSellSignals;
    } else {
      this.sellSignalCacheKey = cacheKey;
      this.cachedSellSignals = this.calculateSellSignals(minOiChange);
      this.lastSellSignals = this.cachedSellSignals;
    }
    const signals = this.lastSellSignals;
    this.drawSignalLabels(ctx, width, height, signals, 'SELL', '#a83232', 'close');
    const status = document.getElementById('buy-signal-status');
    if (status) {
      const buyMessage = status.dataset.buyMessage || '';
      const message = signals.length
        ? `${buyMessage} ${signals.length} SELL signal${signals.length === 1 ? '' : 's'} found.`
        : buyMessage;
      if (status.dataset.signalMessage !== message) {
        status.dataset.signalMessage = message;
        status.textContent = message;
      }
    }
  },
  calculateSellSignals(minOiChange) {
    const qualifyingMinutes = new Set();
    this.items.forEach(item => {
      const oiChange = Number(item.oi_change);
      if (this.replayTime != null && Number(item.time) > this.replayTime) return;
      if (item.option_type === 'PE' && oiChange < 0 &&
          Math.abs(oiChange) >= minOiChange && Number.isFinite(Number(item.time))) {
        qualifyingMinutes.add(Math.floor(Number(item.time) / 60) * 60);
      }
    });

    const candles = new Map();
    cData.forEach(candle => {
      if (candle.open == null || candle.close == null) return;
      const time = Number(candle.time) - IST_OFFSET_S;
      candles.set(time, { ...candle, time });
    });

    const signals = [];
    const currentMinute = Math.floor(Date.now() / 1000 / 60) * 60;
    candles.forEach((first, firstTime) => {
      const second = candles.get(firstTime + 60);
      if (!second ||
          first.close <= first.open ||
          second.close >= second.open ||
          secondTimeIsOpen(second.time, currentMinute)) return;
      if (!qualifyingMinutes.has(firstTime) &&
          !qualifyingMinutes.has(firstTime + 60)) return;
      signals.push(second);
    });
    return signals;
  },
  drawSignalLabels(ctx, width, height, signals, label, color, priceKey) {
    let priceScaleW = 0;
    try { priceScaleW = lwChart.priceScale('right').width(); } catch(_) {}
    const plotW = Math.max(0, width - priceScaleW);
    ctx.save();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.beginPath();
    ctx.rect(0, 0, plotW, height);
    ctx.clip();
    signals.forEach(candle => {
      const point = BUB.toXY(candle.time, candle[priceKey]);
      if (!point || point.x < 0 || point.x >= plotW || point.y < 0 || point.y > height) return;
      const boxWidth = ctx.measureText(label).width + 16;
      const boxHeight = 20;
      const x = Math.max(2, Math.min(plotW - boxWidth - 2, point.x - boxWidth / 2));
      const above = label === 'SELL'
        ? point.y - boxHeight - 13 >= 2
        : point.y + boxHeight + 13 > height - 2;
      const y = above
        ? Math.max(2, point.y - boxHeight - 13)
        : Math.min(height - boxHeight - 2, point.y + 13);
      const radius = boxHeight / 2;
      const anchorX = Math.max(x + radius + 3, Math.min(x + boxWidth - radius - 3, point.x));
      const tipY = above ? y + boxHeight + 7 : y - 7;

      ctx.save();
      ctx.shadowColor = `${color}88`;
      ctx.shadowBlur = 7;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(anchorX - 5, above ? y + boxHeight - 1 : y + 1);
      ctx.lineTo(anchorX, tipY);
      ctx.lineTo(anchorX + 5, above ? y + boxHeight - 1 : y + 1);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.roundRect(x, y, boxWidth, boxHeight, radius);
      ctx.fill();
      ctx.strokeStyle = `${color}cc`;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, x + boxWidth / 2, y + boxHeight / 2);
      ctx.restore();
    });
    ctx.restore();
  },
  updateSignalDayCounts() {
    const container = document.getElementById('signal-day-counts');
    if (!container) return;
    const days = new Map();
    const add = (signals, type) => signals.forEach(signal => {
      const date = new Date((Number(signal.time) + IST_OFFSET_S) * 1000)
        .toISOString().slice(0, 10);
      if (!days.has(date)) days.set(date, { buy: 0, sell: 0 });
      days.get(date)[type] += 1;
    });
    add(this.lastBuySignals, 'buy');
    add(this.lastSellSignals, 'sell');
    const key = JSON.stringify([...days.entries()]);
    if (key === this.signalDayCountsKey) return;
    this.signalDayCountsKey = key;
    container.textContent = '';
    if (!days.size) {
      const empty = document.createElement('div');
      empty.className = 'signal-day-empty';
      empty.textContent = 'No daily signals found.';
      container.appendChild(empty);
      return;
    }
    [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).forEach(([date, counts]) => {
      const row = document.createElement('div');
      row.className = 'signal-day-row';
      const dateCell = document.createElement('span');
      dateCell.className = 'signal-day-date';
      dateCell.textContent = date;
      const buyCell = document.createElement('span');
      buyCell.className = 'signal-day-buy';
      buyCell.textContent = `BUY ${counts.buy}`;
      const sellCell = document.createElement('span');
      sellCell.className = 'signal-day-sell';
      sellCell.textContent = `SELL ${counts.sell}`;
      row.append(dateCell, buyCell, sellCell);
      container.appendChild(row);
    });
  },
};

function secondTimeIsOpen(time, currentMinute) {
  return time >= currentMinute;
}

function setLiveMode(live) { _atRealTime = live; }
