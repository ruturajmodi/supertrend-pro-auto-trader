// js/levels-poster.js — Institutional Aesthetic Derivative Levels & 5m Intraday Playbook PNG Generator (v3.6.2)
// Pure HTML5 Canvas (zero external libraries). Clean Levels & Zones ONLY (no Camarilla/PDH/CPR formula jargon)
// + 5-Minute Intraday Playbook cards (Entry, SL, T1/T2/T3, R:R) + Redesigned Telegram Signal HTML cards.

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtISTDateShort(ts = Date.now()) {
  const d = new Date(ts + 19800000);
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function fmtISTTimeShort(ts = Date.now(), withSec = false) {
  const d = new Date(ts + 19800000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return withSec ? `${hh}:${mi}:${ss}` : `${hh}:${mi}`;
}

function fmtPx(val, decimals = 2) {
  if (!Number.isFinite(Number(val))) return '--';
  return Number(val).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function cleanRoleLabel(level, idxFromTop, cmp) {
  const isRes = Number.isFinite(cmp) ? level.price >= cmp : idxFromTop < 3;
  if (isRes) {
    if (idxFromTop === 0) return 'Major Resistance Zone';
    if (idxFromTop === 1) return 'Key Resistance Zone';
    return 'Upper Breakout Zone';
  }
  if (idxFromTop === 5) return 'Major Support Floor';
  if (idxFromTop === 4) return 'Key Support Zone';
  return 'Lower Pivot Support Zone';
}

/**
 * Render an institutional, high-contrast 1080×1440 PNG poster for any Trade-List derivative:
 * - Clean Header (Symbol, Exchange, Date, Spot Ref, Prev Close, Daily ATR, Live Stage)
 * - 6-Level Clean Ladder (L6..L1 with Zones & % Distance ONLY — zero Camarilla/PDH/CPR jargon)
 * - 5-Minute Intraday Playbook (exact 4 setups from `buildIntradayPlaybook`: SHORT/LONG badge,
 *   Title, 5m Confirmation, R:R badge, Entry, SL, T1/T2/T3 — zero volume text!)
 */
export function renderLevelsPosterCanvas({
  symbol = 'NIFTY',
  name = 'NIFTY 50',
  exchange = 'NSE',
  levels = [],
  playbook = null,
  spot = null,
  prevClose = null,
  changePct = null,
  dailyATR = null,
  ohlcDate = '',
  precision = 2,
  mode = 'PAPER'
}) {
  const W = 1080;
  const H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const cmp = Number.isFinite(Number(spot)) ? Number(spot) : Number(prevClose);
  const dec = precision === 0 ? 0 : (cmp >= 1000 ? 1 : 2);

  // 1. Rich Deep Obsidian-Navy Gradient Background + Subtle Ambient Glows
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#070D19');
  bgGrad.addColorStop(0.5, '#0B1324');
  bgGrad.addColorStop(1, '#060B15');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Top-left cyan/blue ambient aura & bottom-right emerald/rose subtle glow
  const glow1 = ctx.createRadialGradient(180, 120, 10, 180, 120, 420);
  glow1.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  glow1.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, 560);

  const glow2 = ctx.createRadialGradient(W - 140, H - 180, 10, W - 140, H - 180, 460);
  glow2.addColorStop(0, 'rgba(16, 185, 129, 0.10)');
  glow2.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, H - 620, W, 620);

  // Outer sleek border frame
  drawRoundedRect(ctx, 24, 24, W - 48, H - 48, 28);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Header Card
  const padX = 52;
  const innerW = W - padX * 2;
  drawRoundedRect(ctx, padX, 46, innerW, 178, 22);
  const hdrGrad = ctx.createLinearGradient(padX, 46, padX + innerW, 224);
  hdrGrad.addColorStop(0, '#101D35');
  hdrGrad.addColorStop(1, '#0C1628');
  ctx.fillStyle = hdrGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Brand Eyebrow Pill
  drawRoundedRect(ctx, padX + 24, 66, 308, 30, 15);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.15)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#38BDF8';
  ctx.font = '800 13px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SUPERTREND PRO  ·  TRADE LIST LEVELS', padX + 40, 86);

  // Date & Time right top
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 15px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${fmtISTDateShort()}  ·  ${fmtISTTimeShort()} IST`, padX + innerW - 24, 86);

  // Big Derivative Title
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '900 38px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${name || symbol}  ·  ${exchange}`, padX + 24, 142);

  // Live Stage Badge right side
  const stageLabel = playbook?.stage || 'KEY LEVELS READY';
  ctx.font = '800 14px Inter, sans-serif';
  const stageW = Math.min(270, ctx.measureText(stageLabel).width + 32);
  drawRoundedRect(ctx, padX + innerW - 24 - stageW, 112, stageW, 34, 10);
  const stageIsBull = stageLabel.includes('SUPPORT') || stageLabel.includes('BREAKOUT');
  const stageIsBear = stageLabel.includes('RESISTANCE') || stageLabel.includes('BREAKDOWN');
  ctx.fillStyle = stageIsBull ? 'rgba(16, 185, 129, 0.18)' : stageIsBear ? 'rgba(244, 63, 94, 0.18)' : 'rgba(245, 158, 11, 0.18)';
  ctx.fill();
  ctx.strokeStyle = stageIsBull ? 'rgba(16, 185, 129, 0.55)' : stageIsBear ? 'rgba(244, 63, 94, 0.55)' : 'rgba(245, 158, 11, 0.55)';
  ctx.stroke();
  ctx.fillStyle = stageIsBull ? '#34D399' : stageIsBear ? '#FB7185' : '#FBBF24';
  ctx.textAlign = 'center';
  ctx.fillText(stageLabel, padX + innerW - 24 - stageW / 2, 134);

  // KPI Pill Strip inside Header
  const chgStr = Number.isFinite(Number(changePct)) ? ` (${Number(changePct) >= 0 ? '+' : ''}${Number(changePct).toFixed(2)}%)` : '';
  const kpis = [
    { lbl: 'SPOT REF', val: `${fmtPx(cmp, 2)}${chgStr}`, col: Number(changePct) >= 0 ? '#34D399' : Number(changePct) < 0 ? '#FB7185' : '#F8FAFC' },
    { lbl: 'DAILY ATR', val: dailyATR ? `${Math.round(dailyATR)} pts` : '--', col: '#38BDF8' },
    { lbl: 'REF SESSION', val: ohlcDate || 'Latest', col: '#E2E8F0' },
    { lbl: 'MODE', val: mode, col: mode === 'LIVE' ? '#FB7185' : '#34D399' }
  ];
  const kpiGap = 12;
  const kpiW = (innerW - 48 - kpiGap * 3) / 4;
  kpis.forEach((k, idx) => {
    const kx = padX + 24 + idx * (kpiW + kpiGap);
    const ky = 166;
    drawRoundedRect(ctx, kx, ky, kpiW, 42, 10);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '700 10.5px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(k.lbl, kx + 12, ky + 16);
    ctx.fillStyle = k.col;
    ctx.font = '800 14.5px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(k.val, kx + 12, ky + 34);
  });

  // 3. SECTION 1: 6-LEVEL CLEAN LADDER (Levels & Zones ONLY!)
  const sec1Y = 244;
  const sec1H = 492;
  drawRoundedRect(ctx, padX, sec1Y, innerW, sec1H, 22);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '800 17px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('KEY RESISTANCE & SUPPORT ZONES', padX + 24, sec1Y + 34);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('High → Low Clean Price Ladder', padX + innerW - 24, sec1Y + 34);

  const sortedLvls = [...(levels || [])].sort((a, b) => b.price - a.price).slice(0, 6);
  let spotInsertIdx = sortedLvls.findIndex((lv) => Number.isFinite(cmp) && cmp >= lv.price);
  if (spotInsertIdx === -1) spotInsertIdx = sortedLvls.length;

  let curY = sec1Y + 54;
  const rowH = 58;
  const rowGap = 8;

  const drawSpotDivider = (y) => {
    drawRoundedRect(ctx, padX + 20, y, innerW - 40, 38, 11);
    const sGrad = ctx.createLinearGradient(padX + 20, y, padX + innerW - 20, y);
    sGrad.addColorStop(0, 'rgba(37, 99, 235, 0.30)');
    sGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.38)');
    sGrad.addColorStop(1, 'rgba(37, 99, 235, 0.30)');
    ctx.fillStyle = sGrad;
    ctx.fill();
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 15px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`▶  SPOT REF: ${fmtPx(cmp, 2)}${Number.isFinite(Number(prevClose)) ? `   ·   PREV CLOSE: ${fmtPx(prevClose, 2)}` : ''}`, W / 2, y + 24);
  };

  sortedLvls.forEach((lv, idx) => {
    if (idx === spotInsertIdx) {
      drawSpotDivider(curY);
      curY += 46;
    }
    const isRes = Number.isFinite(cmp) ? lv.price >= cmp : idx < 3;
    const accent = isRes ? '#F43F5E' : '#10B981';
    const pillBg = isRes ? 'rgba(244, 63, 94, 0.18)' : 'rgba(16, 185, 129, 0.18)';
    const pillBorder = isRes ? 'rgba(244, 63, 94, 0.50)' : 'rgba(16, 185, 129, 0.50)';
    const rowBg = isRes ? 'rgba(244, 63, 94, 0.055)' : 'rgba(16, 185, 129, 0.055)';

    drawRoundedRect(ctx, padX + 20, curY, innerW - 40, rowH, 13);
    ctx.fillStyle = rowBg;
    ctx.fill();
    ctx.strokeStyle = isRes ? 'rgba(244, 63, 94, 0.22)' : 'rgba(16, 185, 129, 0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Left colored accent bar
    drawRoundedRect(ctx, padX + 20, curY + 8, 5, rowH - 16, 3);
    ctx.fillStyle = accent;
    ctx.fill();

    // L6..L1 Badge
    drawRoundedRect(ctx, padX + 38, curY + 13, 62, 32, 9);
    ctx.fillStyle = pillBg;
    ctx.fill();
    ctx.strokeStyle = pillBorder;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = isRes ? '#FDA4AF' : '#6EE7B7';
    ctx.font = '900 16px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(lv.id || `L${6 - idx}`, padX + 69, curY + 35);

    // Exact Price
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 24px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(fmtPx(lv.price, dec), padX + 118, curY + 37);

    // Clean Role Label (NO Camarilla / PDH / CPR text!)
    const role = cleanRoleLabel(lv, idx, cmp);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '700 15px Inter, sans-serif';
    ctx.fillText(role, padX + 318, curY + 35);

    // Zone & Distance on Right
    const distPts = Number.isFinite(cmp) ? (lv.price - cmp) : 0;
    const distPct = Number.isFinite(cmp) && cmp > 0 ? ((distPts / cmp) * 100) : 0;
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 13.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`Zone ${fmtPx(lv.low, dec)} – ${fmtPx(lv.high, dec)}`, padX + innerW - 36, curY + 25);
    ctx.fillStyle = isRes ? '#FB7185' : '#34D399';
    ctx.font = '700 13px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(`${distPts >= 0 ? '+' : ''}${distPts.toFixed(0)} pts (${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%)`, padX + innerW - 36, curY + 45);

    curY += rowH + rowGap;
  });
  if (spotInsertIdx >= sortedLvls.length) {
    drawSpotDivider(curY);
  }

  // 4. SECTION 2: 5-MINUTE INTRADAY PLAYBOOK (4 Aesthetic Color Cards matching in-app Playbook!)
  const sec2Y = sec1Y + sec1H + 22;
  const sec2H = 602;
  drawRoundedRect(ctx, padX, sec2Y, innerW, sec2H, 22);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.80)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 17px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('5-MINUTE INTRADAY PLAYBOOK  ·  WHEN TO GO LONG OR SHORT', padX + 24, sec2Y + 34);

  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 12.5px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Exact Entry · SL · T1 / T2 / T3', padX + innerW - 24, sec2Y + 34);

  const setups = (playbook?.setups || []).slice(0, 4);
  const cardGap = 12;
  const cardH = 124;
  let py = sec2Y + 52;

  setups.forEach((s) => {
    const isLong = s.direction === 'LONG';
    const accent = isLong ? '#10B981' : '#F43F5E';
    const cardBg = isLong ? 'rgba(16, 185, 129, 0.08)' : 'rgba(244, 63, 94, 0.08)';
    const cardBorder = isLong ? 'rgba(16, 185, 129, 0.34)' : 'rgba(244, 63, 94, 0.34)';

    drawRoundedRect(ctx, padX + 20, py, innerW - 40, cardH, 16);
    ctx.fillStyle = cardBg;
    ctx.fill();
    ctx.strokeStyle = cardBorder;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Glowing left side bar
    drawRoundedRect(ctx, padX + 20, py + 14, 6, cardH - 28, 3);
    ctx.fillStyle = accent;
    ctx.fill();

    // LONG / SHORT pill badge
    drawRoundedRect(ctx, padX + 42, py + 16, 94, 30, 8);
    ctx.fillStyle = isLong ? 'rgba(16, 185, 129, 0.24)' : 'rgba(244, 63, 94, 0.24)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = isLong ? '#6EE7B7' : '#FDA4AF';
    ctx.font = '900 14px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isLong ? 'LONG · CE' : 'SHORT · PE', padX + 89, py + 36);

    // Setup Title
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 21px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(s.title, padX + 150, py + 38);

    // R:R Pill right top
    const rrText = `R:R ${s.rr || '--'}`;
    ctx.font = '800 13.5px "JetBrains Mono", Consolas, monospace';
    const rrW = ctx.measureText(rrText).width + 26;
    drawRoundedRect(ctx, padX + innerW - 36 - rrW, py + 16, rrW, 28, 8);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#FBBF24';
    ctx.textAlign = 'center';
    ctx.fillText(rrText, padX + innerW - 36 - rrW / 2, py + 35);

    // Confirmation rule (clean 5m price action, no volume mention)
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '600 15px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Trigger: ${s.confirmation}`, padX + 42, py + 68);

    // Bottom Strip: Entry / SL / T1 / T2 / T3 boxes
    const stripY = py + 82;
    const pillData = [
      { lbl: 'ENTRY', val: fmtPx(s.entry, dec), bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.4)', txt: '#E0F2FE' },
      { lbl: 'SL', val: fmtPx(s.sl, dec), bg: 'rgba(244, 63, 94, 0.16)', border: 'rgba(244, 63, 94, 0.45)', txt: '#FDA4AF' },
      { lbl: 'T1', val: fmtPx(s.t1, dec), bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(16, 185, 129, 0.38)', txt: '#6EE7B7' },
      { lbl: 'T2', val: fmtPx(s.t2, dec), bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(16, 185, 129, 0.38)', txt: '#6EE7B7' },
      { lbl: 'T3', val: fmtPx(s.t3, dec), bg: 'rgba(16, 185, 129, 0.18)', border: 'rgba(16, 185, 129, 0.48)', txt: '#34D399' }
    ];
    const pGap = 10;
    const pW = (innerW - 84 - pGap * 4) / 5;
    pillData.forEach((pd, pIdx) => {
      const px = padX + 42 + pIdx * (pW + pGap);
      drawRoundedRect(ctx, px, stripY, pW, 30, 8);
      ctx.fillStyle = pd.bg;
      ctx.fill();
      ctx.strokeStyle = pd.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = pd.txt;
      ctx.font = '800 13px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${pd.lbl} ${pd.val}`, px + pW / 2, stripY + 20);
    });

    py += cardH + cardGap;
  });

  // 5. Sleek Footer
  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Supertrend Pro Auto Trader · Clean Levels & 5m Intraday Playbook', padX + 8, H - 44);
  ctx.textAlign = 'right';
  ctx.fillText('Intraday Square-Off: 15:15 IST', W - padX - 8, H - 44);

  return canvas;
}

export function renderLevelsPosterPNGBlob(params) {
  return new Promise((resolve, reject) => {
    try {
      const canvas = renderLevelsPosterCanvas(params);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG export failed on this browser.'));
      }, 'image/png', 1.0);
    } catch (err) {
      reject(err);
    }
  });
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildLevelsTelegramCaption({ symbol, name, spot, dailyATR, playbook, mode = 'PAPER' }) {
  const setups = (playbook?.setups || []).slice(0, 4);
  const lines = [
    `📊 <b>${escHtml(name || symbol)} · DERIVATIVE LEVELS &amp; 5m PLAYBOOK</b>`,
    `📅 <code>${fmtISTDateShort()}</code> · Spot <code>${fmtPx(spot, 2)}</code> · ATR <code>${dailyATR ? Math.round(dailyATR) + ' pts' : '--'}</code> · Mode <code>${escHtml(mode)}</code>`,
    ''
  ];
  setups.forEach((s) => {
    const ic = s.direction === 'LONG' ? '🟢' : '🔴';
    lines.push(`${ic} <b>${escHtml(s.direction)} · ${escHtml(s.title)}</b>`);
    lines.push(`Entry <code>${s.entry}</code> · SL <code>${s.sl}</code> · T1 <code>${s.t1}</code> · T2 <code>${s.t2}</code> (${escHtml(s.rr)})`);
  });
  return lines.join('\n').slice(0, 1000);
}

/**
 * Redesigned Institutional Signal Notification Formatter (Telegram HTML + Compact Lock-Screen Push)
 */
export function buildSignalNotificationMessages({ signal, gk = null, scenario = null, mode = 'PAPER' }) {
  const isLong = signal.direction === 'LONG';
  const dirIcon = isLong ? '🟢' : '🔴';
  const stratLabel = signal.strategyId === 'ORB_930_935'
    ? 'ORB 9:30'
    : signal.strategyId === 'VWAP_PRICE_ACTION'
      ? 'VWAP PA'
      : 'SUPERTREND V2';

  const closeMs = signal.signalCloseTime || (signal.timestamp + 300000);
  const entryMs = signal.entryTime || (closeMs + 1000);
  const dateStr = fmtISTDateShort(entryMs);
  const closeStr = fmtISTTimeShort(closeMs, false);
  const entryStr = fmtISTTimeShort(entryMs, true);
  const riskPts = Math.abs(Number(signal.entry) - Number(signal.sl)).toFixed(1);

  const shortTitle = `${dirIcon} ${signal.tier} ${signal.direction} · ${signal.instrument} [${stratLabel}]`;
  const shortBody = gk
    ? `${gk.leg.strike} ${gk.leg.optionType} @ ₹${gk.optEntry.toFixed(1)} (SL ₹${gk.optSL.toFixed(1)} · T1 ₹${gk.optT1.toFixed(1)}) | Spot ${signal.entry} | ${entryStr} IST`
    : `Spot Entry ${signal.entry} · SL ${signal.sl} · T1 ${signal.t1} · ${signal.setup} (${entryStr} IST)`;

  const htmlLines = [
    `${dirIcon} <b>${escHtml(signal.tier)} ${escHtml(signal.direction)} · ${escHtml(signal.instrument)}</b>  <code>[${escHtml(stratLabel)}]</code>`,
    `📅 <code>${dateStr}</code> · Close <code>${closeStr}</code> → <b>Entry <code>${entryStr} IST</code></b>`,
    `Setup: <code>${escHtml(signal.setup)}</code> · Quality: <code>${escHtml(signal.quality?.label || '--')}</code> · Mode: <code>${escHtml(mode)}</code>`,
    '',
    `<b>📍 INDEX SPOT LEVELS</b>`,
    `Entry: <code>${signal.entry}</code> · SL: <code>${signal.sl}</code> <i>(-${riskPts} pts)</i>`,
    `T1: <code>${signal.t1}</code> · T2: <code>${signal.t2}</code> · T3: <code>${signal.t3}</code> <i>(${escHtml(signal.riskReward || '1:1 / 1:2 / 1:3')})</i>`
  ];

  if (gk) {
    htmlLines.push(
      '',
      `<b>🎯 OPTION LEVELS (${escHtml(gk.sourceTag)})</b>`,
      `Contract: <b><code>${gk.leg.strike} ${gk.leg.optionType}</code></b> · LTP <code>₹${gk.ltp.toFixed(1)}</code>`,
      `Greeks: <code>Δ ${gk.delta.toFixed(2)}</code> · <code>Γ ${gk.gamma.toFixed(4)}</code> · <code>Θ ${gk.theta.toFixed(1)}/d</code> · <code>IV ${gk.iv.toFixed(1)}%</code>`,
      `<b>Opt Entry:</b> <code>₹${gk.optEntry.toFixed(1)}</code> · <b>Opt SL:</b> <code>₹${gk.optSL.toFixed(1)}</code> · <b>Risk/Lot:</b> <code>₹${Math.round(gk.estRiskPerLot).toLocaleString('en-IN')}</code>`,
      `<b>Opt Targets:</b> T1 <code>₹${gk.optT1.toFixed(1)}</code> · T2 <code>₹${gk.optT2.toFixed(1)}</code> · T3 <code>₹${gk.optT3.toFixed(1)}</code>`
    );
  }

  const confItems = [];
  if (Number.isFinite(signal.quality?.volRatio)) {
    confItems.push(`Vol <code>${signal.quality.volRatio.toFixed(1)}×</code> (${escHtml(signal.quality.volState || 'OK')})`);
  }
  if (gk?.oiConfirm?.label) confItems.push(`Chain: <code>${escHtml(gk.oiConfirm.label)}</code>`);
  if (signal.levelConfluence?.alignment) confItems.push(`Levels: <code>${escHtml(signal.levelConfluence.alignment)}</code>`);
  if (scenario?.label) confItems.push(`Status: <code>${escHtml(scenario.label)}</code>`);

  if (confItems.length) {
    htmlLines.push('', `<b>📊 CONFLUENCE</b>`, `• ${confItems.join(' · ')}`);
  }

  return {
    title: shortTitle,
    body: shortBody,
    telegramHtml: htmlLines.join('\n')
  };
}
