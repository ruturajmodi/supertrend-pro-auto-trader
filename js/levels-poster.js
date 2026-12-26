// js/levels-poster.js — Institutional Aesthetic Derivative Levels & 5m Intraday Playbook PNG Generator (v3.7.0)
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

/**
 * Analyze how each Clean Level (L6..L1) performed during a completed 5m trading session:
 * detects Support Bounces, Resistance Rejections, Clean Breakouts, and Breakdowns + max move in pts.
 */
export function analyzeSessionLevelReactions(sessionBars = [], levels = [], dailyATR = 150) {
  const atr = Number.isFinite(Number(dailyATR)) && Number(dailyATR) > 10 ? Number(dailyATR) : 150;
  const minFollowMove = Math.max(12, atr * 0.18);
  const events = [];
  const levelStats = (levels || []).map((lv) => ({
    id: lv.id,
    price: Number(lv.price),
    low: Number(lv.low ?? (lv.price - 10)),
    high: Number(lv.high ?? (lv.price + 10)),
    touches: 0,
    bounces: 0,
    rejections: 0,
    breakouts: 0,
    breakdowns: 0,
    bestMovePts: 0,
    summaryTag: 'UNTESTED'
  }));

  if (!Array.isArray(sessionBars) || sessionBars.length < 3 || !levelStats.length) {
    return { events: [], levelStats, testedCount: 0, bounceCount: 0, rejectCount: 0, breakCount: 0 };
  }

  for (const st of levelStats) {
    const tol = Math.max(8, (st.high - st.low) * 0.9, st.price * 0.00055);
    let lastEvtBar = -6;

    for (let i = 1; i < sessionBars.length - 1; i++) {
      const b = sessionBars[i];
      const prev = sessionBars[i - 1];
      const touched = b.low <= (st.high + tol) && b.high >= (st.low - tol);
      if (!touched) continue;
      st.touches++;
      if ((i - lastEvtBar) < 5) continue;

      // Measure subsequent 6-bar directional follow-through after bar i
      const lookEnd = Math.min(sessionBars.length - 1, i + 6);
      let maxUp = 0, maxDn = 0;
      for (let k = i + 1; k <= lookEnd; k++) {
        maxUp = Math.max(maxUp, sessionBars[k].high - b.close);
        maxDn = Math.max(maxDn, b.close - sessionBars[k].low);
      }

      const prevAbove = prev.close >= st.low;
      const prevBelow = prev.close <= st.high;

      // 1. Resistance Breakout (crossed from below to cleanly above zone)
      if (prev.close < st.price && b.close > (st.high + tol * 0.25) && b.close > b.open && maxUp >= minFollowMove * 0.7) {
        st.breakouts++;
        const pts = Math.round(maxUp);
        if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.close, levelId: st.id, levelPrice: st.price, kind: 'BREAKOUT', label: `${st.id} BRK +${pts}`, pts, isBull: true });
        lastEvtBar = i;
        continue;
      }

      // 2. Support Breakdown (crossed from above to cleanly below zone)
      if (prev.close > st.price && b.close < (st.low - tol * 0.25) && b.close < b.open && maxDn >= minFollowMove * 0.7) {
        st.breakdowns++;
        const pts = Math.round(maxDn);
        if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.close, levelId: st.id, levelPrice: st.price, kind: 'BREAKDOWN', label: `${st.id} BDN -${pts}`, pts, isBull: false });
        lastEvtBar = i;
        continue;
      }

      // 3. Support Bounce (dipped into zone from above & closed above with upward move)
      if (prevAbove && b.low <= (st.high + tol) && b.close >= st.low && maxUp >= minFollowMove) {
        st.bounces++;
        const pts = Math.round(maxUp);
        if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.low, levelId: st.id, levelPrice: st.price, kind: 'BOUNCE', label: `${st.id} BOUNCE +${pts}`, pts, isBull: true });
        lastEvtBar = i;
        continue;
      }

      // 4. Resistance Rejection (poked into zone from below & closed below with downward move)
      if (prevBelow && b.high >= (st.low - tol) && b.close <= st.high && maxDn >= minFollowMove) {
        st.rejections++;
        const pts = Math.round(maxDn);
        if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.high, levelId: st.id, levelPrice: st.price, kind: 'REJECT', label: `${st.id} REJECT -${pts}`, pts, isBull: false });
        lastEvtBar = i;
      }
    }

    const parts = [];
    if (st.bounces) parts.push(`Bounce ${st.bounces}×`);
    if (st.rejections) parts.push(`Reject ${st.rejections}×`);
    if (st.breakouts) parts.push(`Breakout ${st.breakouts}×`);
    if (st.breakdowns) parts.push(`Breakdown ${st.breakdowns}×`);
    if (parts.length) st.summaryTag = `${parts.join(' · ')} (${st.bestMovePts}pt)`;
    else if (st.touches > 0) st.summaryTag = `Touched (${st.touches}×)`;
  }

  // Keep highest-impact distinct events (up to 7 non-overlapping markers on chart)
  const sortedEvents = events.sort((a, b) => b.pts - a.pts);
  const pickedEvents = [];
  for (const ev of sortedEvents) {
    if (pickedEvents.length >= 7) break;
    if (!pickedEvents.some((p) => Math.abs(p.barIdx - ev.barIdx) < 4)) pickedEvents.push(ev);
  }
  pickedEvents.sort((a, b) => a.barIdx - b.barIdx);

  return {
    events: pickedEvents,
    allEvents: events,
    levelStats,
    testedCount: levelStats.filter((x) => x.touches > 0).length,
    bounceCount: levelStats.reduce((s, x) => s + x.bounces, 0),
    rejectCount: levelStats.reduce((s, x) => s + x.rejections, 0),
    breakCount: levelStats.reduce((s, x) => s + x.breakouts + x.breakdowns, 0)
  };
}

/**
 * Render an Ultra-HD 1280×840 Institutional Candlestick Chart PNG with Drawn Clean Levels:
 * - phase === 'PRE'  -> Pre-Market Chart: Previous session 5m candles + forward projection space + 6 locked Clean Levels (L6..L1 zones)
 * - phase === 'POST' -> Post-Market Review Chart: Today's completed 5m session candles + 6 Clean Levels + Bounce / Reject / Breakout markers & session review strip!
 */
export function renderChartWithLevelsCanvas({
  phase = 'PRE',
  symbol = 'NIFTY',
  name = 'NIFTY 50',
  exchange = 'NSE',
  bars5m = [],
  levels = [],
  spot = null,
  prevClose = null,
  dailyATR = null,
  sessionDate = '',
  precision = 2,
  mode = 'PAPER'
}) {
  const isPost = String(phase || 'PRE').toUpperCase() === 'POST';
  const W = 1280;
  const H = 840;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Slice relevant 5m bars: latest full trading day (or last 78 bars)
  const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
  const cleanBars = (bars5m || []).filter((b) => Number.isFinite(b?.open) && Number.isFinite(b?.close));
  const uniqueDays = Array.from(new Set(cleanBars.map((b) => getDayIST(b.time)))).sort();
  const targetDay = uniqueDays.length ? uniqueDays[uniqueDays.length - 1] : '';
  let plotBars = targetDay ? cleanBars.filter((b) => getDayIST(b.time) === targetDay) : cleanBars.slice(-78);
  if (plotBars.length < 8) plotBars = cleanBars.slice(-78);

  const lastBar = plotBars[plotBars.length - 1] || null;
  const firstBar = plotBars[0] || null;
  const refSpot = Number.isFinite(Number(spot)) ? Number(spot) : (lastBar?.close ?? Number(prevClose) ?? 0);
  const refPrev = Number.isFinite(Number(prevClose)) ? Number(prevClose) : (firstBar?.open ?? refSpot);
  const dayOpen = firstBar?.open ?? refSpot;
  const dayHigh = plotBars.length ? Math.max(...plotBars.map((b) => b.high)) : refSpot;
  const dayLow = plotBars.length ? Math.min(...plotBars.map((b) => b.low)) : refSpot;
  const dayClose = lastBar?.close ?? refSpot;
  const dayChg = dayClose - refPrev;
  const dayChgPct = refPrev > 0 ? (dayChg / refPrev) * 100 : 0;
  const dec = precision === 0 ? 0 : (refSpot >= 1000 ? 1 : 2);

  const sortedLvls = [...(levels || [])].sort((a, b) => b.price - a.price).slice(0, 6);
  const analysis = isPost ? analyzeSessionLevelReactions(plotBars, sortedLvls, dailyATR) : null;

  // 1. Deep Obsidian-Navy Background
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#070D19');
  bgGrad.addColorStop(1, '#0B1325');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  drawRoundedRect(ctx, 14, 14, W - 28, H - 28, 20);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 2. Top Institutional Header Bar
  const hdrX = 28, hdrY = 26, hdrW = W - 56, hdrH = 88;
  drawRoundedRect(ctx, hdrX, hdrY, hdrW, hdrH, 16);
  ctx.fillStyle = '#0F1B31';
  ctx.fill();
  ctx.strokeStyle = isPost ? 'rgba(16, 185, 129, 0.42)' : 'rgba(56, 189, 248, 0.42)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Phase Pill
  const phaseLabel = isPost ? 'POST-MARKET  ·  HOW LEVELS WORKED' : 'PRE-MARKET  ·  DRAWN LEVELS CHART';
  drawRoundedRect(ctx, hdrX + 18, hdrY + 14, isPost ? 316 : 310, 26, 13);
  ctx.fillStyle = isPost ? 'rgba(16, 185, 129, 0.18)' : 'rgba(56, 189, 248, 0.18)';
  ctx.fill();
  ctx.strokeStyle = isPost ? 'rgba(16, 185, 129, 0.55)' : 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = isPost ? '#34D399' : '#38BDF8';
  ctx.font = '800 12px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(phaseLabel, hdrX + 32, hdrY + 31);

  // Title
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '900 28px Inter, sans-serif';
  ctx.fillText(`${name || symbol} · ${exchange} (5m)`, hdrX + 18, hdrY + 72);

  // Right-side session stats
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 13px "JetBrains Mono", Consolas, monospace';
  const dispDate = sessionDate || targetDay || fmtISTDateShort();
  ctx.fillText(`Session: ${dispDate}  ·  ${fmtISTTimeShort()} IST  ·  ${mode}`, hdrX + hdrW - 18, hdrY + 30);

  const chgColor = dayChg >= 0 ? '#34D399' : '#FB7185';
  ctx.font = '800 16px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = '#E2E8F0';
  const statLine = isPost
    ? `O ${fmtPx(dayOpen, dec)}  H ${fmtPx(dayHigh, dec)}  L ${fmtPx(dayLow, dec)}  C ${fmtPx(dayClose, dec)}  (${dayChg >= 0 ? '+' : ''}${dayChgPct.toFixed(2)}%)`
    : `Spot Ref ${fmtPx(refSpot, dec)}  ·  Prev Close ${fmtPx(refPrev, dec)}  ·  Daily ATR ${dailyATR ? Math.round(dailyATR) + ' pts' : '--'}`;
  ctx.fillStyle = isPost ? chgColor : '#38BDF8';
  ctx.fillText(statLine, hdrX + hdrW - 18, hdrY + 68);

  // 3. Chart Plot Frame
  const plotX = 42, plotY = 130, plotW = W - 188, plotH = H - 266;
  drawRoundedRect(ctx, plotX, plotY, plotW, plotH, 14);
  ctx.fillStyle = '#09101E';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Compute Y Price Range including BOTH candles AND all 6 Clean Levels!
  const allPrices = [];
  plotBars.forEach((b) => { allPrices.push(b.high, b.low); });
  sortedLvls.forEach((lv) => { allPrices.push(lv.high ?? lv.price, lv.low ?? lv.price); });
  if (Number.isFinite(refSpot) && refSpot > 0) allPrices.push(refSpot);

  let minP = Math.min(...allPrices);
  let maxP = Math.max(...allPrices);
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) { minP = refSpot - 100; maxP = refSpot + 100; }
  const padP = (maxP - minP) * 0.08;
  minP -= padP;
  maxP += padP;
  const yOf = (p) => plotY + ((maxP - p) / (maxP - minP)) * plotH;

  // Clip inside plot area for grid, zones & candles
  ctx.save();
  drawRoundedRect(ctx, plotX, plotY, plotW, plotH, 14);
  ctx.clip();

  // Horizontal & Vertical subtle grid lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let g = 1; g <= 5; g++) {
    const gy = Math.round(plotY + (plotH * g) / 6) + 0.5;
    ctx.beginPath(); ctx.moveTo(plotX, gy); ctx.lineTo(plotX + plotW, gy); ctx.stroke();
  }

  // Reserve forward right zone on Pre-Market chart (`TODAY'S SESSION`)
  const candleAreaW = isPost ? (plotW - 24) : Math.round(plotW * 0.77);
  if (!isPost) {
    const splitX = plotX + candleAreaW + 10;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.04)';
    ctx.fillRect(splitX, plotY, plotW - (splitX - plotX), plotH);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.moveTo(splitX, plotY); ctx.lineTo(splitX, plotY + plotH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.75)';
    ctx.font = '800 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TODAY SESSION LEVELS', splitX + (plotX + plotW - splitX) / 2, plotY + 22);
  }

  // Draw 6 Clean Level Bands & Horizontal Lines
  const refDivider = isPost ? dayOpen : refSpot;
  sortedLvls.forEach((lv, idx) => {
    const isRes = lv.price >= refDivider;
    const yMid = Math.round(yOf(lv.price)) + 0.5;
    const yTop = yOf(lv.high ?? (lv.price + 8));
    const yBot = yOf(lv.low ?? (lv.price - 8));
    const bandH = Math.max(6, yBot - yTop);

    // Translucent zone band
    ctx.fillStyle = isRes ? 'rgba(244, 63, 94, 0.11)' : 'rgba(16, 185, 129, 0.11)';
    ctx.fillRect(plotX, yTop, plotW, bandH);

    // Crisp horizontal level line
    ctx.strokeStyle = isRes ? 'rgba(251, 113, 133, 0.82)' : 'rgba(52, 211, 153, 0.82)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash(idx === 0 || idx === 5 ? [] : [8, 4]);
    ctx.beginPath(); ctx.moveTo(plotX, yMid); ctx.lineTo(plotX + plotW, yMid); ctx.stroke();
    ctx.setLineDash([]);

    // Left subtle zone badge inside chart
    ctx.fillStyle = isRes ? '#FDA4AF' : '#6EE7B7';
    ctx.font = '800 11px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    const statRow = analysis?.levelStats?.find((s) => s.id === lv.id);
    const leftTxt = isPost && statRow && statRow.touches > 0
      ? `${lv.id} · ${statRow.summaryTag}`
      : `${lv.id} ${isRes ? 'RES' : 'SUP'} (${fmtPx(lv.low, dec)}–${fmtPx(lv.high, dec)})`;
    ctx.fillText(leftTxt, plotX + 10, yMid - 5);
  });

  // Draw Reference Line (Prev Close / Spot Ref)
  if (Number.isFinite(refPrev) && refPrev >= minP && refPrev <= maxP) {
    const ry = Math.round(yOf(refPrev)) + 0.5;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(plotX, ry); ctx.lineTo(plotX + plotW, ry); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Draw 5-Minute Candlesticks
  const nBars = Math.max(1, plotBars.length);
  const stepX = (candleAreaW - 16) / Math.max(nBars, 12);
  const bodyW = Math.max(3, Math.min(11, Math.floor(stepX * 0.66)));
  const xOf = (idx) => plotX + 14 + idx * stepX + stepX * 0.5;

  for (let i = 0; i < plotBars.length; i++) {
    const b = plotBars[i];
    const cx = Math.round(xOf(i)) + 0.5;
    const isUp = b.close >= b.open;
    const col = isUp ? '#10B981' : '#F43F5E';
    const yH = yOf(b.high), yL = yOf(b.low);
    const yO = yOf(b.open), yC = yOf(b.close);
    const topY = Math.min(yO, yC);
    const hBody = Math.max(1.5, Math.abs(yC - yO));

    // Wick
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(cx, yH); ctx.lineTo(cx, yL); ctx.stroke();

    // Body
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(cx - bodyW / 2), Math.round(topY), bodyW, Math.max(2, Math.round(hBody)));
  }

  // Post-Market Reaction Callout Markers directly on Candles!
  if (isPost && analysis?.events?.length) {
    analysis.events.forEach((ev) => {
      const cx = xOf(ev.barIdx);
      const cy = yOf(ev.price);
      const col = ev.kind === 'BREAKOUT' ? '#38BDF8' : ev.kind === 'BREAKDOWN' ? '#F59E0B' : ev.isBull ? '#34D399' : '#FB7185';

      // Glowing outer ring + center dot
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.fillStyle = ev.isBull ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Callout Pill above or below candle
      ctx.font = '800 10.5px "JetBrains Mono", Consolas, monospace';
      const lblW = ctx.measureText(ev.label).width + 14;
      const boxX = Math.max(plotX + 6, Math.min(plotX + plotW - lblW - 6, cx - lblW / 2));
      const boxY = ev.isBull ? Math.min(plotY + plotH - 26, cy + 14) : Math.max(plotY + 6, cy - 34);
      drawRoundedRect(ctx, boxX, boxY, lblW, 20, 6);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.fillText(ev.label, boxX + lblW / 2, boxY + 13.5);
    });
  }

  ctx.restore(); // End chart clip

  // 4. Right Price Axis + Colored Level Price Tags (`L6 25482`)
  const axisX = plotX + plotW + 8;
  const tagW = W - axisX - 24;
  // Base grid axis ticks
  ctx.fillStyle = '#64748B';
  ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  for (let g = 0; g <= 6; g++) {
    const pVal = maxP - ((maxP - minP) * g) / 6;
    const ty = plotY + (plotH * g) / 6;
    ctx.fillText(fmtPx(pVal, dec), axisX + 6, ty + 4);
  }

  // Colored L6..L1 Price Pills on Right Axis (collision-guarded)
  const placedYs = [];
  sortedLvls.forEach((lv) => {
    const isRes = lv.price >= refDivider;
    let ty = yOf(lv.price);
    for (const py of placedYs) {
      if (Math.abs(ty - py) < 25) ty = py + 25;
    }
    ty = Math.max(plotY + 12, Math.min(plotY + plotH - 12, ty));
    placedYs.push(ty);

    drawRoundedRect(ctx, axisX, ty - 12, tagW, 24, 6);
    ctx.fillStyle = isRes ? '#9F1239' : '#065F46';
    ctx.fill();
    ctx.strokeStyle = isRes ? '#FB7185' : '#34D399';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 11.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${lv.id} ${fmtPx(lv.price, dec)}`, axisX + tagW / 2, ty + 4);
  });

  // Live/Close Spot Pill on Right Axis
  const spotY = Math.max(plotY + 14, Math.min(plotY + plotH - 14, yOf(dayClose)));
  drawRoundedRect(ctx, axisX, spotY - 12, tagW, 24, 6);
  ctx.fillStyle = '#0284C7';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 11.5px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(fmtPx(dayClose, dec), axisX + tagW / 2, spotY + 4);

  // X-Axis Time Labels (IST)
  const timeTicks = Math.min(7, plotBars.length);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  for (let t = 0; t < timeTicks; t++) {
    const bi = Math.min(plotBars.length - 1, Math.round((t * (plotBars.length - 1)) / Math.max(1, timeTicks - 1)));
    const cx = xOf(bi);
    ctx.fillText(fmtISTTimeShort(plotBars[bi].time, false), cx, plotY + plotH + 18);
  }

  // 5. Bottom Summary Strip (Pre-Market Levels Legend OR Post-Market Session Review Scorecard!)
  const ftrY = plotY + plotH + 30;
  const ftrH = H - ftrY - 26;
  drawRoundedRect(ctx, hdrX, ftrY, hdrW, ftrH, 14);
  ctx.fillStyle = '#0F1B31';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.20)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  if (isPost && analysis) {
    ctx.fillStyle = '#34D399';
    ctx.font = '800 13px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      `SESSION LEVELS SCORECARD  ·  ${analysis.testedCount}/6 Levels Tested  ·  Bounces: ${analysis.bounceCount}  ·  Rejections: ${analysis.rejectCount}  ·  Breakouts/Downs: ${analysis.breakCount}`,
      hdrX + 18,
      ftrY + 26
    );
    const activeStats = analysis.levelStats.filter((x) => x.touches > 0).slice(0, 4);
    const chipRowY = ftrY + 40;
    if (activeStats.length) {
      const cw = (hdrW - 36 - (activeStats.length - 1) * 10) / activeStats.length;
      activeStats.forEach((st, k) => {
        const cx = hdrX + 18 + k * (cw + 10);
        drawRoundedRect(ctx, cx, chipRowY, cw, 34, 8);
        const goodHold = st.bounces > 0 || st.rejections > 0;
        ctx.fillStyle = goodHold ? 'rgba(16, 185, 129, 0.14)' : 'rgba(56, 189, 248, 0.14)';
        ctx.fill();
        ctx.strokeStyle = goodHold ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.font = '700 12px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${st.id} (${fmtPx(st.price, dec)}): ${st.summaryTag}`, cx + cw / 2, chipRowY + 21);
      });
    } else {
      ctx.fillStyle = '#94A3B8';
      ctx.font = '600 13px Inter, sans-serif';
      ctx.fillText('Session remained inside mid-range without major outer zone test.', hdrX + 18, chipRowY + 21);
    }
  } else {
    ctx.fillStyle = '#38BDF8';
    ctx.font = '800 13px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('LOCKED PRE-MARKET RESISTANCE & SUPPORT LEVELS (RED = RESISTANCE · GREEN = SUPPORT)', hdrX + 18, ftrY + 26);
    const cw = (hdrW - 36 - 50) / Math.max(1, sortedLvls.length);
    sortedLvls.forEach((lv, k) => {
      const isRes = lv.price >= refDivider;
      const cx = hdrX + 18 + k * (cw + 10);
      drawRoundedRect(ctx, cx, ftrY + 40, cw, 34, 8);
      ctx.fillStyle = isRes ? 'rgba(244, 63, 94, 0.14)' : 'rgba(16, 185, 129, 0.14)';
      ctx.fill();
      ctx.strokeStyle = isRes ? 'rgba(244, 63, 94, 0.45)' : 'rgba(16, 185, 129, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = isRes ? '#FDA4AF' : '#6EE7B7';
      ctx.font = '800 12.5px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${lv.id}  ${fmtPx(lv.price, dec)}`, cx + cw / 2, ftrY + 61);
    });
  }

  return { canvas, analysis };
}

export function renderChartWithLevelsPNGBlob(params) {
  return new Promise((resolve, reject) => {
    try {
      const { canvas, analysis } = renderChartWithLevelsCanvas(params);
      canvas.toBlob((blob) => {
        if (blob) resolve({ blob, analysis });
        else reject(new Error('Chart PNG export failed.'));
      }, 'image/png', 1.0);
    } catch (err) {
      reject(err);
    }
  });
}

export function buildChartTelegramCaption({ phase = 'PRE', symbol, name, spot, prevClose, levels = [], playbook = null, analysis = null, sessionDate = '' }) {
  const isPost = String(phase || 'PRE').toUpperCase() === 'POST';
  const sorted = [...(levels || [])].sort((a, b) => b.price - a.price).slice(0, 6);
  const dt = sessionDate || fmtISTDateShort();

  if (isPost) {
    const lines = [
      `🏁 <b>${escHtml(name || symbol)} · POST-MARKET LEVELS REVIEW CHART</b>`,
      `📅 <code>${escHtml(dt)}</code> · Close <code>${fmtPx(spot, 2)}</code> · Tested <code>${analysis?.testedCount ?? 0}/6</code>`,
      `📊 Bounces: <code>${analysis?.bounceCount ?? 0}</code> · Rejections: <code>${analysis?.rejectCount ?? 0}</code> · Breakouts/Downs: <code>${analysis?.breakCount ?? 0}</code>`,
      ''
    ];
    const tested = (analysis?.levelStats || []).filter((x) => x.touches > 0);
    if (tested.length) {
      lines.push(`<b>HOW LEVELS WORKED TODAY</b>`);
      tested.forEach((x) => {
        lines.push(`• <b>${x.id}</b> (<code>${x.price}</code>): ${escHtml(x.summaryTag)}`);
      });
    } else {
      lines.push(`<i>Price stayed range-bound between inner levels today.</i>`);
    }
    return lines.join('\n').slice(0, 1000);
  }

  const lines = [
    `🌅 <b>${escHtml(name || symbol)} · PRE-MARKET CHART &amp; DRAWN LEVELS</b>`,
    `📅 <code>${escHtml(dt)}</code> · Spot Ref <code>${fmtPx(spot, 2)}</code>`,
    '',
    ...sorted.map((x) => `${x.price >= (spot || prevClose || 0) ? '🔴' : '🟢'} <b>${x.id}</b> <code>${x.price}</code> <i>(${x.low}–${x.high})</i>`)
  ];
  const setups = (playbook?.setups || []).slice(0, 2);
  if (setups.length) {
    lines.push('', `<b>5m PLAYBOOK TRIGGERS</b>`);
    setups.forEach((s) => {
      lines.push(`${s.direction === 'LONG' ? '🟢' : '🔴'} ${escHtml(s.title)} · E <code>${s.entry}</code> · SL <code>${s.sl}</code> · T1 <code>${s.t1}</code>`);
    });
  }
  return lines.join('\n').slice(0, 1000);
}
