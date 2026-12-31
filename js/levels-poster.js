// js/levels-poster.js — High-Visibility White-Background Levels Poster & Tall 5m Chart PNG Generator (v4.3.0)
// Pure HTML5 Canvas (zero external libraries). Clean Levels & Zones ONLY (zero Camarilla/PDH/CPR formula jargon).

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
 * 1080×1620 Crisp White-Background Institutional Levels & 5m Intraday Playbook Poster PNG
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
  const H = 1620;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const cmp = Number.isFinite(Number(spot)) ? Number(spot) : Number(prevClose);
  const dec = precision === 0 ? 0 : (cmp >= 1000 ? 1 : 2);

  // 1. Clean Pure White Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Crisp Outer Border
  drawRoundedRect(ctx, 20, 20, W - 40, H - 40, 26);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Header Card (Soft Ice-Slate on White)
  const padX = 48;
  const innerW = W - padX * 2;
  drawRoundedRect(ctx, padX, 42, innerW, 196, 22);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#BAE6FD';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Brand Eyebrow Pill
  drawRoundedRect(ctx, padX + 24, 62, 336, 32, 16);
  ctx.fillStyle = '#E0F2FE';
  ctx.fill();
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#0369A1';
  ctx.font = '800 13.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SUPERTREND PRO  ·  TRADE LIST LEVELS', padX + 40, 83);

  // Date & Time
  ctx.fillStyle = '#475569';
  ctx.font = '700 15.5px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${fmtISTDateShort()}  ·  ${fmtISTTimeShort()} IST`, padX + innerW - 24, 83);

  // Derivative Title
  ctx.fillStyle = '#0F172A';
  ctx.font = '900 40px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${name || symbol}  ·  ${exchange}`, padX + 24, 146);

  // Stage Badge
  const stageLabel = playbook?.stage || 'KEY LEVELS READY';
  ctx.font = '800 14.5px Inter, sans-serif';
  const stageW = Math.min(290, ctx.measureText(stageLabel).width + 34);
  drawRoundedRect(ctx, padX + innerW - 24 - stageW, 114, stageW, 36, 10);
  const stageIsBull = stageLabel.includes('SUPPORT') || stageLabel.includes('BREAKOUT');
  const stageIsBear = stageLabel.includes('RESISTANCE') || stageLabel.includes('BREAKDOWN');
  ctx.fillStyle = stageIsBull ? '#DCFCE7' : stageIsBear ? '#FFE4E6' : '#FEF3C7';
  ctx.fill();
  ctx.strokeStyle = stageIsBull ? '#10B981' : stageIsBear ? '#F43F5E' : '#F59E0B';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = stageIsBull ? '#047857' : stageIsBear ? '#BE123C' : '#B45309';
  ctx.textAlign = 'center';
  ctx.fillText(stageLabel, padX + innerW - 24 - stageW / 2, 137);

  // KPI Pill Strip
  const chgStr = Number.isFinite(Number(changePct)) ? ` (${Number(changePct) >= 0 ? '+' : ''}${Number(changePct).toFixed(2)}%)` : '';
  const kpis = [
    { lbl: 'SPOT REF', val: `${fmtPx(cmp, 2)}${chgStr}`, col: Number(changePct) >= 0 ? '#047857' : Number(changePct) < 0 ? '#BE123C' : '#0F172A' },
    { lbl: 'DAILY ATR', val: dailyATR ? `${Math.round(dailyATR)} pts` : '--', col: '#0369A1' },
    { lbl: 'REF SESSION', val: ohlcDate || 'Latest', col: '#0F172A' },
    { lbl: 'MODE', val: mode, col: mode === 'LIVE' ? '#BE123C' : '#047857' }
  ];
  const kpiGap = 12;
  const kpiW = (innerW - 48 - kpiGap * 3) / 4;
  kpis.forEach((k, idx) => {
    const kx = padX + 24 + idx * (kpiW + kpiGap);
    const ky = 172;
    drawRoundedRect(ctx, kx, ky, kpiW, 48, 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '700 11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(k.lbl, kx + 12, ky + 18);
    ctx.fillStyle = k.col;
    ctx.font = '800 15px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(k.val, kx + 12, ky + 38);
  });

  // 3. SECTION 1: 6-LEVEL CLEAN LADDER (Spacious White Surface)
  const sec1Y = 258;
  const sec1H = 568;
  drawRoundedRect(ctx, padX, sec1Y, innerW, sec1H, 22);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '800 18.5px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('KEY RESISTANCE & SUPPORT ZONES', padX + 24, sec1Y + 38);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 13.5px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('High → Low Clean Price Ladder', padX + innerW - 24, sec1Y + 38);

  const sortedLvls = [...(levels || [])].sort((a, b) => b.price - a.price).slice(0, 6);
  let spotInsertIdx = sortedLvls.findIndex((lv) => Number.isFinite(cmp) && cmp >= lv.price);
  if (spotInsertIdx === -1) spotInsertIdx = sortedLvls.length;

  let curY = sec1Y + 58;
  const rowH = 68;
  const rowGap = 10;

  const drawSpotDivider = (y) => {
    drawRoundedRect(ctx, padX + 20, y, innerW - 40, 44, 12);
    ctx.fillStyle = '#0284C7';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 16.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`▶  SPOT REF: ${fmtPx(cmp, 2)}${Number.isFinite(Number(prevClose)) ? `   ·   PREV CLOSE: ${fmtPx(prevClose, 2)}` : ''}`, W / 2, y + 28);
  };

  sortedLvls.forEach((lv, idx) => {
    if (idx === spotInsertIdx) {
      drawSpotDivider(curY);
      curY += 54;
    }
    const isRes = Number.isFinite(cmp) ? lv.price >= cmp : idx < 3;
    const accent = isRes ? '#DC2626' : '#059669';
    const rowBg = isRes ? '#FFF1F2' : '#ECFDF5';
    const rowBorder = isRes ? '#FECDD3' : '#A7F3D0';

    drawRoundedRect(ctx, padX + 20, curY, innerW - 40, rowH, 14);
    ctx.fillStyle = rowBg;
    ctx.fill();
    ctx.strokeStyle = rowBorder;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Accent strip
    drawRoundedRect(ctx, padX + 20, curY + 10, 6, rowH - 20, 3);
    ctx.fillStyle = accent;
    ctx.fill();

    // L6..L1 Badge
    drawRoundedRect(ctx, padX + 40, curY + 16, 66, 36, 10);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 17.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(lv.id || `L${6 - idx}`, padX + 73, curY + 40);

    // Exact Price
    ctx.fillStyle = '#0F172A';
    ctx.font = '900 27px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(fmtPx(lv.price, dec), padX + 124, curY + 43);

    // Clean Role Label
    const role = cleanRoleLabel(lv, idx, cmp);
    ctx.fillStyle = '#334155';
    ctx.font = '700 16px Inter, sans-serif';
    ctx.fillText(role, padX + 334, curY + 40);

    // Zone & Distance Right
    const distPts = Number.isFinite(cmp) ? (lv.price - cmp) : 0;
    const distPct = Number.isFinite(cmp) && cmp > 0 ? ((distPts / cmp) * 100) : 0;
    ctx.fillStyle = '#475569';
    ctx.font = '700 14.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`Zone ${fmtPx(lv.low, dec)} – ${fmtPx(lv.high, dec)}`, padX + innerW - 36, curY + 29);
    ctx.fillStyle = accent;
    ctx.font = '800 14px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(`${distPts >= 0 ? '+' : ''}${distPts.toFixed(0)} pts (${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%)`, padX + innerW - 36, curY + 51);

    curY += rowH + rowGap;
  });
  if (spotInsertIdx >= sortedLvls.length) {
    drawSpotDivider(curY);
  }

  // 4. SECTION 2: 5-MINUTE INTRADAY PLAYBOOK (Spacious Light Cards)
  const sec2Y = sec1Y + sec1H + 24;
  const sec2H = 690;
  drawRoundedRect(ctx, padX, sec2Y, innerW, sec2H, 22);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '800 18.5px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('5-MINUTE INTRADAY PLAYBOOK  ·  WHEN TO GO LONG OR SHORT', padX + 24, sec2Y + 38);

  ctx.fillStyle = '#0369A1';
  ctx.font = '700 13.5px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Exact Entry · SL · T1 / T2 / T3', padX + innerW - 24, sec2Y + 38);

  const setups = (playbook?.setups || []).slice(0, 4);
  const cardGap = 14;
  const cardH = 144;
  let py = sec2Y + 58;

  setups.forEach((s) => {
    const isLong = s.direction === 'LONG';
    const accent = isLong ? '#059669' : '#DC2626';
    const cardBg = '#FFFFFF';
    const cardBorder = isLong ? '#6EE7B7' : '#FDA4AF';

    drawRoundedRect(ctx, padX + 20, py, innerW - 40, cardH, 16);
    ctx.fillStyle = cardBg;
    ctx.fill();
    ctx.strokeStyle = cardBorder;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Left colored stripe
    drawRoundedRect(ctx, padX + 20, py + 14, 7, cardH - 28, 3.5);
    ctx.fillStyle = accent;
    ctx.fill();

    // LONG / SHORT pill
    drawRoundedRect(ctx, padX + 42, py + 16, 108, 34, 9);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 15px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isLong ? 'LONG · CE' : 'SHORT · PE', padX + 96, py + 39);

    // Title
    ctx.fillStyle = '#0F172A';
    ctx.font = '800 22.5px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(s.title, padX + 166, py + 41);

    // R:R Pill
    const rrText = `R:R ${s.rr || '--'}`;
    ctx.font = '800 14.5px "JetBrains Mono", Consolas, monospace';
    const rrW = ctx.measureText(rrText).width + 28;
    drawRoundedRect(ctx, padX + innerW - 36 - rrW, py + 16, rrW, 32, 9);
    ctx.fillStyle = '#FEF3C7';
    ctx.fill();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#B45309';
    ctx.textAlign = 'center';
    ctx.fillText(rrText, padX + innerW - 36 - rrW / 2, py + 37);

    // Trigger text
    ctx.fillStyle = '#334155';
    ctx.font = '600 16.5px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Trigger: ${s.confirmation}`, padX + 42, py + 76);

    // Bottom Entry/SL/T1/T2/T3 Pills
    const stripY = py + 94;
    const pillData = [
      { lbl: 'ENTRY', val: fmtPx(s.entry, dec), bg: '#E0F2FE', border: '#38BDF8', txt: '#0369A1' },
      { lbl: 'SL',    val: fmtPx(s.sl, dec),    bg: '#FFE4E6', border: '#FB7185', txt: '#BE123C' },
      { lbl: 'T1',    val: fmtPx(s.t1, dec),    bg: '#ECFDF5', border: '#34D399', txt: '#047857' },
      { lbl: 'T2',    val: fmtPx(s.t2, dec),    bg: '#ECFDF5', border: '#34D399', txt: '#047857' },
      { lbl: 'T3',    val: fmtPx(s.t3, dec),    bg: '#DCFCE7', border: '#10B981', txt: '#065F46' }
    ];
    const pGap = 10;
    const pW = (innerW - 84 - pGap * 4) / 5;
    pillData.forEach((pd, pIdx) => {
      const px = padX + 42 + pIdx * (pW + pGap);
      drawRoundedRect(ctx, px, stripY, pW, 34, 9);
      ctx.fillStyle = pd.bg;
      ctx.fill();
      ctx.strokeStyle = pd.border;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = pd.txt;
      ctx.font = '800 14px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${pd.lbl} ${pd.val}`, px + pW / 2, stripY + 22);
    });

    py += cardH + cardGap;
  });

  // 5. Footer
  ctx.fillStyle = '#475569';
  ctx.font = '700 14px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Supertrend Pro Auto Trader · Clean Levels & 5m Intraday Playbook', padX + 8, H - 40);
  ctx.textAlign = 'right';
  ctx.fillText('Intraday Square-Off: 15:15 IST', W - padX - 8, H - 40);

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
export function formatStrategyShortName(strategyId = '', entryTimeframe = '') {
  const id = String(strategyId || '').toUpperCase();
  if (id === 'HERO_ZERO_EXPIRY') return '⚡ Hero-Zero';
  if (id === 'ORB_930_935') return entryTimeframe === '1m' ? 'ORB 1m' : 'ORB 1m';
  if (id === 'VWAP_PRICE_ACTION') return 'VWAP PA';
  if (id.startsWith('SPREAD_')) return id.replace('SPREAD_', '').replace(/_/g, ' ');
  return 'Supertrend V2';
}

export function formatTradeStrengthBadge(tier = 'NORMAL', qualityLabel = '') {
  const t = String(tier || 'NORMAL').toUpperCase();
  const q = qualityLabel && qualityLabel !== '--' && !String(qualityLabel).toLowerCase().includes('not scored')
    ? ` (${qualityLabel})`
    : '';
  if (t === 'STRONG') return `🔥 STRONG${q}`;
  if (t === 'REVERSAL') return `🔄 REVERSAL${q}`;
  return `✅ NORMAL${q}`;
}

export function buildSignalNotificationMessages({ signal, gk = null, scenario = null, mode = 'PAPER' }) {
  const isLong = signal.direction === 'LONG';
  const isHZ = Boolean(signal.isHeroZero || signal.strategyId === 'HERO_ZERO_EXPIRY');
  const dirIcon = isHZ ? '⚡' : (isLong ? '🟢' : '🔴');
  const stratShort = formatStrategyShortName(signal.strategyId, signal.entryTimeframe);
  const strengthTxt = formatTradeStrengthBadge(signal.tier, signal.quality?.label || '');
  const setupShort = String(signal.setup || '').replace(/_/g, ' ');

  const closeMs = signal.signalCloseTime || (signal.timestamp + (signal.entryTimeframe === '1m' ? 60000 : 300000));
  const entryMs = signal.entryTime || (closeMs + 1000);
  const dateStr = fmtISTDateShort(entryMs);
  const entryStr = fmtISTTimeShort(entryMs, true);
  const rrParts = String(signal.riskReward || '1:1 / 1:2 / 1:3').split('/').map((s) => s.trim());

  const optStr = gk ? `${gk.leg.strike} ${gk.leg.optionType}` : `${signal.refStrike} ${signal.optionBias}`;
  const optPx = gk ? `₹${gk.optEntry.toFixed(1)}` : `Spot ${fmtPx(signal.entry, 1)}`;

  const shortTitle = isHZ
    ? `⚡ HERO-ZERO · ${signal.instrument} ${signal.direction} · ${optStr} @ ${optPx}`
    : `${dirIcon} ${signal.instrument} ${signal.direction} · ${optStr} @ ${optPx}`;

  const shortBody = isHZ
    ? `${strengthTxt} · 2× ₹${gk ? gk.optT1.toFixed(1) : '--'} | 4× ₹${gk ? gk.optT2.toFixed(1) : '--'} | Spot SL ${fmtPx(signal.sl, 1)}`
    : gk
      ? `${strengthTxt} · ${stratShort} | T1 ₹${gk.optT1.toFixed(1)} | T2 ₹${gk.optT2.toFixed(1)} | SL ₹${gk.optSL.toFixed(1)}`
      : `${strengthTxt} · ${stratShort} | Spot ${fmtPx(signal.entry, 1)} → T1 ${fmtPx(signal.t1, 1)} | SL ${fmtPx(signal.sl, 1)}`;

  const htmlLines = [];
  if (isHZ) {
    htmlLines.push(
      `⚡ <b>HERO-ZERO · ${escHtml(signal.instrument)} ${escHtml(signal.direction)} · ${escHtml(optStr)} @ ${escHtml(optPx)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>0-DTE Gamma Breakout</code>`,
      gk
        ? `🎯 <b>2× ₹${gk.optT1.toFixed(1)} (Free-Roll) | 4× ₹${gk.optT2.toFixed(1)} | 🛑 Spot SL ${fmtPx(signal.sl, 1)}</b>`
        : `🎯 <b>Spot T1 ${fmtPx(signal.t1, 1)} | T2 ${fmtPx(signal.t2, 1)} | 🛑 SL ${fmtPx(signal.sl, 1)}</b>`,
      `📍 <b>Spot ${fmtPx(signal.entry, 1)}${gk ? ` · Risk/Lot ₹${Math.round(gk.estRiskPerLot).toLocaleString('en-IN')}` : ''}</b>`,
      `────────────────────`,
      `Time: <code>${entryStr} IST</code> (<code>${dateStr}</code>) · Mode: <code>${escHtml(mode)}</code>`,
      `Fuel: <code>${escHtml(signal.quality?.note || setupShort)}</code>`,
      `Exit Plan: <code>50% @ 2× → SL Cost → Trail Runner</code>`
    );
  } else {
    htmlLines.push(
      `${dirIcon} <b>${escHtml(signal.instrument)} ${escHtml(signal.direction)} · ${escHtml(optStr)} @ ${escHtml(optPx)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> (${escHtml(setupShort)})`,
      gk
        ? `🎯 <b>T1 ₹${gk.optT1.toFixed(1)} | T2 ₹${gk.optT2.toFixed(1)} | 🛑 SL ₹${gk.optSL.toFixed(1)}</b>`
        : `🎯 <b>Spot T1 ${fmtPx(signal.t1, 1)} | T2 ${fmtPx(signal.t2, 1)} | 🛑 SL ${fmtPx(signal.sl, 1)}</b>`,
      `📍 <b>Spot ${fmtPx(signal.entry, 1)} → T1 ${fmtPx(signal.t1, 1)} | SL ${fmtPx(signal.sl, 1)}</b>`,
      `────────────────────`,
      `Mode: <code>${escHtml(mode)}</code> · Time: <code>${entryStr} IST</code> (<code>${dateStr}</code>)`,
      `Spot T2: <code>${fmtPx(signal.t2, 1)}</code> · T3: <code>${fmtPx(signal.t3, 1)}</code> (${escHtml(rrParts.join(' / '))})`
    );
    if (gk) {
      htmlLines.push(
        `Opt T3: <code>₹${gk.optT3.toFixed(1)}</code> · Risk/Lot: <code>₹${Math.round(gk.estRiskPerLot).toLocaleString('en-IN')}</code>`,
        `Greeks: <code>Δ ${gk.delta.toFixed(2)} | Θ ${gk.theta.toFixed(1)} | IV ${gk.iv.toFixed(1)}%</code>`
      );
    }
    const checks = [];
    if (Number.isFinite(signal.quality?.volRatio)) {
      const srcTag = signal.quality.volSource === 'FUTURES' ? 'Fut' : (signal.quality.volSource === 'ETF_PROXY' ? 'ETF' : 'Exch');
      checks.push(`Vol ${signal.quality.volRatio.toFixed(1)}× (${srcTag})`);
    }
    if (gk?.oiConfirm?.label) checks.push(gk.oiConfirm.label);
    if (signal.levelConfluence?.alignment) checks.push(signal.levelConfluence.alignment);
    if (checks.length) htmlLines.push(`Check: <code>${escHtml(checks.join(' | '))}</code>`);
    if (signal.gammaBlast?.active) htmlLines.push(`⚡ <b>Expiry: <code>${escHtml(signal.gammaBlast.label)}</code></b>`);
  }

  return {
    title: shortTitle,
    body: shortBody,
    telegramHtml: htmlLines.join('\n')
  };
}

/**
 * Notification-First Telegram Formatter for ALL Trade Lifecycle Events (Entry, T1, T2, T3, SL, Trail SL, Exits, Hero-Zero 2x/4x)
 * Shows Instrument + Price in Line 1, Trade Strength + Strategy in Line 2, and Actionable Levels / Net P&L in Line 3!
 */
export function buildTradeEventNotificationMessages({
  eventKind = 'ENTRY',
  trade = {},
  price = null,
  spotPrice = null,
  reason = '',
  bookedQty = 0,
  bookedPnl = 0,
  todayNet = null,
  overallEquity = null,
  activeCount = null,
  maxOpen = 3,
  tradesToday = null,
  maxDailyTrades = 15,
  mode = 'PAPER'
}) {
  const inst = escHtml(trade.instrument || 'INSTRUMENT');
  const stratShort = formatStrategyShortName(trade.strategyId, trade.entryTimeframe || '');
  const strengthTxt = formatTradeStrengthBadge(trade.signalTier || (trade.isHeroZero ? 'STRONG' : 'NORMAL'), trade.signalStrength || '');
  const tmStr = fmtISTTimeShort(Date.now(), true);
  const pxVal = Number.isFinite(Number(price)) ? Number(price) : Number(trade.exitPrice ?? trade.lastMarkedPrice ?? trade.originalEntry ?? 0);
  const entryVal = Number(trade.originalEntry || 0);
  const netVal = Number(trade.netPnL ?? trade.realizedPnL ?? 0);
  const chgVal = Number(trade.charges || 0);
  const fmtSignedRs = (v) => `${Number(v) >= 0 ? '+' : '-'}₹${Math.abs(Math.round(Number(v) || 0)).toLocaleString('en-IN')}`;
  const pctMove = (entryVal > 0 && Number.isFinite(pxVal)) ? `${pxVal >= entryVal ? '+' : ''}${(((pxVal - entryVal) / entryVal) * 100).toFixed(1)}%` : '';
  const st = trade.spotTracking;
  const spotSL = st?.currentSpotSL ?? trade.currentSL;
  const spotT1 = st?.spotTargets?.t1 ?? trade.targets?.t1;
  const spotT2 = st?.spotTargets?.t2 ?? trade.targets?.t2;
  const spotT3 = st?.spotTargets?.t3 ?? trade.targets?.t3;
  const equityFooter = (Number.isFinite(todayNet) && Number.isFinite(overallEquity))
    ? `Today Net: <code>${fmtSignedRs(todayNet)}</code> · Equity: <code>₹${Math.round(overallEquity).toLocaleString('en-IN')}</code>`
    : (Number.isFinite(todayNet) ? `Today Net: <code>${fmtSignedRs(todayNet)}</code>` : '');

  let title = '', body = '', lines = [];

  if (eventKind === 'ENTRY_SPREAD') {
    const isCr = Boolean(trade.spreadMeta?.isCredit);
    const maxP = Math.round(trade.spreadMeta?.maxProfitTotal || 0);
    const legsTxt = (trade.legs || []).map((l) => `${l.side} ${l.strike}${l.optionType} @ ₹${Number(l.entryPrice).toFixed(1)}`).join(' + ');
    title = `✅ ENTERED SPREAD · ${trade.instrument}`;
    body = `${strengthTxt} · ${stratShort} · Net ${isCr ? 'Cr' : 'Dr'} ₹${entryVal.toFixed(2)} | Spot SL ${spotSL}`;
    lines = [
      `✅ <b>ENTERED SPREAD · ${inst}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · Net ${isCr ? 'Cr' : 'Dr'} ₹${entryVal.toFixed(2)}`,
      `📦 <b>Qty ${trade.executedQuantity} (${trade.lots || 1}L) · 🛑 Spot SL ${spotSL} · MaxP ₹${maxP.toLocaleString('en-IN')}</b>`,
      `────────────────────`,
      `Legs: <code>${escHtml(legsTxt)}</code>`,
      `Mode: <code>${escHtml(mode)}</code> · <code>${tmStr} IST</code>${activeCount != null ? ` · Active: <code>${activeCount}/${maxOpen}</code>` : ''}${tradesToday != null ? ` · Today: <code>${tradesToday}/${maxDailyTrades}</code>` : ''}`
    ];
  } else if (eventKind === 'ENTRY') {
    const sideLbl = trade.direction === 'SHORT' ? 'SELL' : 'BUY';
    title = `✅ ENTERED ${sideLbl} · ${trade.instrument} @ ₹${entryVal.toFixed(2)}`;
    body = `${strengthTxt} · ${stratShort} · Qty ${trade.executedQuantity} (${trade.lots || 1}L) | Spot SL ${spotSL} | T1 ${spotT1}`;
    lines = [
      `✅ <b>ENTERED ${sideLbl} · ${inst} @ ₹${entryVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · Qty ${trade.executedQuantity} (${trade.lots || 1}L)`,
      `🛑 <b>${st ? 'Spot SL' : 'SL'} ${spotSL} | 🎯 T1 ${spotT1} / T2 ${spotT2}</b>`,
      `────────────────────`,
      `Mode: <code>${escHtml(mode)}</code> · <code>${tmStr} IST</code> · Exit: <code>${escHtml(trade.exitRule || 'PARTIAL_T1_TRAIL')}</code>`,
      `T3: <code>${spotT3}</code>${activeCount != null ? ` · Active: <code>${activeCount}/${maxOpen}</code>` : ''}${tradesToday != null ? ` · Today: <code>${tradesToday}/${maxDailyTrades}</code>` : ''}`
    ];
  } else if (eventKind === 'HZ_2X') {
    title = `⚡ HERO-ZERO 2× FREE-ROLL · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ⚡ Hero-Zero · Booked 50% · Runner 100% Risk-Free`;
    lines = [
      `⚡ <b>HERO-ZERO 2× FREE-ROLL · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>⚡ Hero-Zero</code> · Booked 50% (${fmtSignedRs(bookedPnl)})`,
      `🛡️ <b>SL → Cost (₹${entryVal.toFixed(2)}) · Next 4× (₹${(entryVal * 4).toFixed(1)}) · Risk-Free</b>`,
      `────────────────────`,
      `Peak: <code>₹${Number(trade.peakOptPrice || pxVal).toFixed(2)}</code> · Running: <code>${trade.remainingQuantity} Qty</code> · <code>${tmStr} IST</code>`
    ];
  } else if (eventKind === 'HZ_4X') {
    title = `🚀 HERO-ZERO 4× HIT · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ⚡ Hero-Zero · Partial booked · Trailing runner`;
    lines = [
      `🚀 <b>HERO-ZERO 4× HIT · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>⚡ Hero-Zero</code> · Partial Booked (${fmtSignedRs(bookedPnl)})`,
      `🛡️ <b>SL Locked @ 2.5× (₹${(entryVal * 2.5).toFixed(1)}) · Trailing Runner</b>`,
      `────────────────────`,
      `Running: <code>${trade.remainingQuantity} Qty</code> · <code>${tmStr} IST</code>`
    ];
  } else if (eventKind === 'T1_PARTIAL') {
    title = `🎯 T1 HIT (50% BOOKED) · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ${stratShort} · Booked ${fmtSignedRs(bookedPnl)} (${bookedQty} Qty) · SL → Cost (${spotSL})`;
    lines = [
      `🎯 <b>T1 HIT (50% BOOKED) · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · Booked ${fmtSignedRs(bookedPnl)} (${bookedQty} Qty)`,
      `🛡️ <b>SL → Cost (${spotSL}) · Next T2 ${spotT2}</b>`,
      `────────────────────`,
      `Running: <code>${trade.remainingQuantity} Qty</code>${Number.isFinite(spotPrice) ? ` · Spot: <code>${Number(spotPrice).toFixed(1)}</code>` : ''} · <code>${tmStr} IST</code>`
    ];
  } else if (eventKind === 'T1_TRAIL') {
    title = `🎯 T1 HIT · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ${stratShort} · SL Trailed → Cost (${spotSL}) · Next T2 ${spotT2}`;
    lines = [
      `🎯 <b>T1 HIT · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · 🛡️ SL → Cost (${spotSL})`,
      `📈 <b>Running ${trade.remainingQuantity} Qty → Next T2 ${spotT2}</b>`,
      `────────────────────`,
      `${Number.isFinite(spotPrice) ? `Spot: <code>${Number(spotPrice).toFixed(1)}</code> · ` : ''}Mode: <code>${escHtml(mode)}</code> · <code>${tmStr} IST</code>`
    ];
  } else if (eventKind === 'T2') {
    title = `🚀 T2 HIT · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ${stratShort} · SL Trailed → T1 (${spotSL}) · Final T3 ${spotT3}`;
    lines = [
      `🚀 <b>T2 HIT · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · 🛡️ SL → T1 (${spotSL})`,
      `📈 <b>Running ${trade.remainingQuantity} Qty → Final T3 ${spotT3}</b>`,
      `────────────────────`,
      `${Number.isFinite(spotPrice) ? `Spot: <code>${Number(spotPrice).toFixed(1)}</code> · ` : ''}Mode: <code>${escHtml(mode)}</code> · <code>${tmStr} IST</code>`
    ];
  } else {
    // CLOSED / EXIT events: T1_BOOKED, T3, SL_HIT, TRAIL_SL, OPPOSITE, EOD, TIME_STOP, MANUAL, SPREAD_EXIT
    const rUp = String(reason || eventKind || 'EXIT').toUpperCase();
    let hdrIcon = '✋', hdrLbl = 'MANUAL EXIT';
    if (rUp.includes('T3')) { hdrIcon = '🏆'; hdrLbl = 'T3 TARGET HIT'; }
    else if (rUp.includes('T1_BOOKED')) { hdrIcon = '🎯'; hdrLbl = 'T1 FULL BOOKED'; }
    else if (rUp.includes('HZ_TRAIL') || rUp.includes('FREE_ROLL')) { hdrIcon = '⚡'; hdrLbl = 'HERO-ZERO PROFIT EXIT'; }
    else if (rUp.includes('TRAILING_SL')) { hdrIcon = '🛡️'; hdrLbl = 'TRAIL SL EXIT'; }
    else if (rUp.includes('SL')) { hdrIcon = '🛑'; hdrLbl = 'SL HIT'; }
    else if (rUp.includes('OPPOSITE') || rUp.includes('REVERSAL')) { hdrIcon = '🔄'; hdrLbl = 'OPPOSITE SIGNAL EXIT'; }
    else if (rUp.includes('EOD') || rUp.includes('1515')) { hdrIcon = '🕒'; hdrLbl = 'EOD 15:15 EXIT'; }
    else if (rUp.includes('TIME_STOP')) { hdrIcon = '⏱️'; hdrLbl = '0-DTE TIME-STOP EXIT'; }
    else if (rUp.includes('SPREAD')) { hdrIcon = netVal >= 0 ? '🏆' : '🛑'; hdrLbl = 'SPREAD CLOSED'; }

    const pnlBadge = `${fmtSignedRs(netVal)}${pctMove ? ` (${pctMove})` : ''}`;
    title = `${hdrIcon} ${hdrLbl} · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ${stratShort} · Net ${pnlBadge} (Qty ${trade.executedQuantity})`;
    lines = [
      `${hdrIcon} <b>${hdrLbl} · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · Net <b>${pnlBadge}</b>`,
      `────────────────────`,
      `Entry: <code>₹${entryVal.toFixed(2)}</code> → Exit: <code>₹${pxVal.toFixed(2)}</code> · Qty: <code>${trade.executedQuantity}</code>${chgVal > 0 ? ` · Chg: <code>-₹${Math.round(chgVal)}</code>` : ''}`
    ];
    if (Number.isFinite(spotPrice) && st) {
      lines.push(`Spot: <code>${Number(spotPrice).toFixed(1)}</code> (SL <code>${spotSL}</code>) · <code>${tmStr} IST</code>`);
    } else {
      lines.push(`Reason: <code>${escHtml(rUp)}</code> · Mode: <code>${escHtml(mode)}</code> · <code>${tmStr} IST</code>`);
    }
    if (equityFooter) lines.push(equityFooter);
  }

  return { title, body, telegramHtml: lines.join('\n') };
}

/**
 * Analyze how each Clean Level (L6..L1) performed during a completed 5m trading session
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
    touches: 0, bounces: 0, rejections: 0, breakouts: 0, breakdowns: 0, bestMovePts: 0,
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

      const lookEnd = Math.min(sessionBars.length - 1, i + 6);
      let maxUp = 0, maxDn = 0;
      for (let k = i + 1; k <= lookEnd; k++) {
        maxUp = Math.max(maxUp, sessionBars[k].high - b.close);
        maxDn = Math.max(maxDn, b.close - sessionBars[k].low);
      }

      if (prev.close < st.price && b.close > (st.high + tol * 0.25) && b.close > b.open && maxUp >= minFollowMove * 0.7) {
        st.breakouts++; const pts = Math.round(maxUp); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.close, levelId: st.id, levelPrice: st.price, kind: 'BREAKOUT', label: `${st.id} BRK +${pts}`, pts, isBull: true });
        lastEvtBar = i; continue;
      }
      if (prev.close > st.price && b.close < (st.low - tol * 0.25) && b.close < b.open && maxDn >= minFollowMove * 0.7) {
        st.breakdowns++; const pts = Math.round(maxDn); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.close, levelId: st.id, levelPrice: st.price, kind: 'BREAKDOWN', label: `${st.id} BDN -${pts}`, pts, isBull: false });
        lastEvtBar = i; continue;
      }
      if (prev.close >= st.low && b.low <= (st.high + tol) && b.close >= st.low && maxUp >= minFollowMove) {
        st.bounces++; const pts = Math.round(maxUp); if (pts > st.bestMovePts) st.bestMovePts = pts;
        events.push({ barIdx: i, time: b.time, price: b.low, levelId: st.id, levelPrice: st.price, kind: 'BOUNCE', label: `${st.id} BOUNCE +${pts}`, pts, isBull: true });
        lastEvtBar = i; continue;
      }
      if (prev.close <= st.high && b.high >= (st.low - tol) && b.close <= st.high && maxDn >= minFollowMove) {
        st.rejections++; const pts = Math.round(maxDn); if (pts > st.bestMovePts) st.bestMovePts = pts;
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

  const pickedEvents = [];
  for (const ev of events.sort((a, b) => b.pts - a.pts)) {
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
 * Tall Ultra-HD 1280×1120 Crisp WHITE-Background Candlestick Chart PNG with Drawn Clean Levels:
 * - Extra vertical height (`plotH = 738px`) & bold fonts so every candle, level zone & label is crystal-clear on phone!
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
  // PORTRAIT LAYOUT (Height > Width) so real captured moves, candle wicks & level bounces are huge on mobile!
  const W = 960;
  const H = 1480;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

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

  // 1. Crisp Pure WHITE Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  drawRoundedRect(ctx, 14, 14, W - 28, H - 28, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Clean Header Card (Compact stacked portrait header)
  const hdrX = 28, hdrY = 26, hdrW = W - 56, hdrH = 128;
  drawRoundedRect(ctx, hdrX, hdrY, hdrW, hdrH, 16);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = isPost ? '#10B981' : '#0284C7';
  ctx.lineWidth = 2;
  ctx.stroke();

  const phaseLabel = isPost ? 'POST-MARKET  ·  HOW LEVELS WORKED' : 'PRE-MARKET  ·  DRAWN LEVELS CHART';
  drawRoundedRect(ctx, hdrX + 18, hdrY + 14, isPost ? 344 : 338, 30, 15);
  ctx.fillStyle = isPost ? '#DCFCE7' : '#E0F2FE';
  ctx.fill();
  ctx.strokeStyle = isPost ? '#10B981' : '#0284C7';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = isPost ? '#047857' : '#0369A1';
  ctx.font = '800 13.5px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(phaseLabel, hdrX + 34, hdrY + 34);

  const dispDate = sessionDate || targetDay || fmtISTDateShort();
  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.font = '700 14.5px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`${dispDate} · ${fmtISTTimeShort()} IST · ${mode}`, hdrX + hdrW - 18, hdrY + 34);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = '900 32px Inter, sans-serif';
  ctx.fillText(`${name || symbol} · ${exchange} (5m)`, hdrX + 18, hdrY + 82);

  const chgColor = dayChg >= 0 ? '#047857' : '#BE123C';
  ctx.font = '800 16.5px "JetBrains Mono", Consolas, monospace';
  const statLine = isPost
    ? `O ${fmtPx(dayOpen, dec)}  H ${fmtPx(dayHigh, dec)}  L ${fmtPx(dayLow, dec)}  C ${fmtPx(dayClose, dec)}  (${dayChg >= 0 ? '+' : ''}${dayChgPct.toFixed(2)}%)`
    : `Spot Ref ${fmtPx(refSpot, dec)}  ·  Prev Close ${fmtPx(refPrev, dec)}  ·  Daily ATR ${dailyATR ? Math.round(dailyATR) + ' pts' : '--'}`;
  ctx.fillStyle = isPost ? chgColor : '#0369A1';
  ctx.fillText(statLine, hdrX + 18, hdrY + 114);

  // 3. TALL PORTRAIT Chart Plot (`plotH = 1020px` — huge vertical clarity!)
  const plotX = 32, plotY = 170, plotW = W - 196, plotH = 1020;
  drawRoundedRect(ctx, plotX, plotY, plotW, plotH, 14);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const allPrices = [];
  plotBars.forEach((b) => { allPrices.push(b.high, b.low); });
  sortedLvls.forEach((lv) => { allPrices.push(lv.high ?? lv.price, lv.low ?? lv.price); });
  if (Number.isFinite(refSpot) && refSpot > 0) allPrices.push(refSpot);

  let minP = Math.min(...allPrices), maxP = Math.max(...allPrices);
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) { minP = refSpot - 100; maxP = refSpot + 100; }
  const padP = (maxP - minP) * 0.06;
  minP -= padP; maxP += padP;
  const yOf = (p) => plotY + ((maxP - p) / (maxP - minP)) * plotH;

  ctx.save();
  drawRoundedRect(ctx, plotX, plotY, plotW, plotH, 14);
  ctx.clip();

  // Soft Light Grid Lines
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  for (let g = 1; g <= 9; g++) {
    const gy = Math.round(plotY + (plotH * g) / 10) + 0.5;
    ctx.beginPath(); ctx.moveTo(plotX, gy); ctx.lineTo(plotX + plotW, gy); ctx.stroke();
  }

  const candleAreaW = isPost ? (plotW - 22) : Math.round(plotW * 0.77);
  if (!isPost) {
    const splitX = plotX + candleAreaW + 8;
    ctx.fillStyle = '#F0F9FF';
    ctx.fillRect(splitX, plotY, plotW - (splitX - plotX), plotH);
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(splitX, plotY); ctx.lineTo(splitX, plotY + plotH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#0369A1';
    ctx.font = '800 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TODAY LEVELS', splitX + (plotX + plotW - splitX) / 2, plotY + 26);
  }

  // Draw 6 Clean Level Bands & Horizontal Lines
  const refDivider = isPost ? dayOpen : refSpot;
  sortedLvls.forEach((lv, idx) => {
    const isRes = lv.price >= refDivider;
    const yMid = Math.round(yOf(lv.price)) + 0.5;
    const yTop = yOf(lv.high ?? (lv.price + 8));
    const yBot = yOf(lv.low ?? (lv.price - 8));
    const bandH = Math.max(10, yBot - yTop);

    ctx.fillStyle = isRes ? 'rgba(220, 38, 38, 0.11)' : 'rgba(5, 150, 105, 0.11)';
    ctx.fillRect(plotX, yTop, plotW, bandH);

    ctx.strokeStyle = isRes ? '#DC2626' : '#059669';
    ctx.lineWidth = 2.2;
    ctx.setLineDash(idx === 0 || idx === 5 ? [] : [9, 5]);
    ctx.beginPath(); ctx.moveTo(plotX, yMid); ctx.lineTo(plotX + plotW, yMid); ctx.stroke();
    ctx.setLineDash([]);

    const statRow = analysis?.levelStats?.find((s) => s.id === lv.id);
    const leftTxt = isPost && statRow && statRow.touches > 0
      ? `${lv.id} · ${statRow.summaryTag}`
      : `${lv.id} ${isRes ? 'RES' : 'SUP'} (${fmtPx(lv.low, dec)}–${fmtPx(lv.high, dec)})`;
    ctx.font = '800 13.5px "JetBrains Mono", Consolas, monospace';
    const lw = ctx.measureText(leftTxt).width + 16;
    const ly = Math.max(plotY + 8, yMid - 26);
    drawRoundedRect(ctx, plotX + 10, ly, lw, 22, 6);
    ctx.fillStyle = isRes ? 'rgba(255, 241, 242, 0.95)' : 'rgba(236, 253, 245, 0.95)';
    ctx.fill();
    ctx.strokeStyle = isRes ? '#FCA5A5' : '#6EE7B7';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = isRes ? '#B91C1C' : '#047857';
    ctx.textAlign = 'left';
    ctx.fillText(leftTxt, plotX + 18, ly + 15.5);
  });

  // Prev Close reference dashed blue line
  if (Number.isFinite(refPrev) && refPrev >= minP && refPrev <= maxP) {
    const ry = Math.round(yOf(refPrev)) + 0.5;
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.moveTo(plotX, ry); ctx.lineTo(plotX + plotW, ry); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Draw Tall Crisp 5-Minute Candlesticks
  const nBars = Math.max(1, plotBars.length);
  const stepX = (candleAreaW - 18) / Math.max(nBars, 12);
  const bodyW = Math.max(4, Math.min(11, Math.floor(stepX * 0.70)));
  const xOf = (idx) => plotX + 12 + idx * stepX + stepX * 0.5;

  for (let i = 0; i < plotBars.length; i++) {
    const b = plotBars[i];
    const cx = Math.round(xOf(i)) + 0.5;
    const isUp = b.close >= b.open;
    const col = isUp ? '#059669' : '#DC2626';
    const yH = yOf(b.high), yL = yOf(b.low);
    const yO = yOf(b.open), yC = yOf(b.close);
    const topY = Math.min(yO, yC);
    const hBody = Math.max(2.5, Math.abs(yC - yO));

    ctx.strokeStyle = col;
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(cx, yH); ctx.lineTo(cx, yL); ctx.stroke();

    ctx.fillStyle = col;
    ctx.fillRect(Math.round(cx - bodyW / 2), Math.round(topY), bodyW, Math.max(2.5, Math.round(hBody)));
  }

  // Post-Market Reaction Callout Markers on Candles
  if (isPost && analysis?.events?.length) {
    analysis.events.forEach((ev) => {
      const cx = xOf(ev.barIdx);
      const cy = yOf(ev.price);
      const col = ev.kind === 'BREAKOUT' ? '#0284C7' : ev.kind === 'BREAKDOWN' ? '#D97706' : ev.isBull ? '#059669' : '#DC2626';

      ctx.beginPath();
      ctx.arc(cx, cy, 10, 0, Math.PI * 2);
      ctx.fillStyle = ev.isBull ? 'rgba(5, 150, 105, 0.22)' : 'rgba(220, 38, 38, 0.22)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.font = '800 13px "JetBrains Mono", Consolas, monospace';
      const lblW = ctx.measureText(ev.label).width + 18;
      const boxX = Math.max(plotX + 6, Math.min(plotX + plotW - lblW - 6, cx - lblW / 2));
      const boxY = ev.isBull ? Math.min(plotY + plotH - 32, cy + 16) : Math.max(plotY + 8, cy - 40);
      drawRoundedRect(ctx, boxX, boxY, lblW, 25, 7);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.fillText(ev.label, boxX + lblW / 2, boxY + 17);
    });
  }
  ctx.restore();

  // 4. Right Price Axis + Large Bold Colored Level Price Pills
  const axisX = plotX + plotW + 10;
  const tagW = W - axisX - 24;
  ctx.fillStyle = '#475569';
  ctx.font = '700 12.5px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  for (let g = 0; g <= 10; g++) {
    const pVal = maxP - ((maxP - minP) * g) / 10;
    const ty = plotY + (plotH * g) / 10;
    ctx.fillText(fmtPx(pVal, dec), axisX + 6, ty + 4);
  }

  const placedYs = [];
  sortedLvls.forEach((lv) => {
    const isRes = lv.price >= refDivider;
    let ty = yOf(lv.price);
    for (const py of placedYs) { if (Math.abs(ty - py) < 34) ty = py + 34; }
    ty = Math.max(plotY + 16, Math.min(plotY + plotH - 16, ty));
    placedYs.push(ty);

    drawRoundedRect(ctx, axisX, ty - 15, tagW, 30, 7);
    ctx.fillStyle = isRes ? '#DC2626' : '#059669';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 13.5px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${lv.id} ${fmtPx(lv.price, dec)}`, axisX + tagW / 2, ty + 5);
  });

  const spotY = Math.max(plotY + 16, Math.min(plotY + plotH - 16, yOf(dayClose)));
  drawRoundedRect(ctx, axisX, spotY - 15, tagW, 30, 7);
  ctx.fillStyle = '#0284C7';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 13.5px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(fmtPx(dayClose, dec), axisX + tagW / 2, spotY + 5);

  // X-Axis Time Labels
  const timeTicks = Math.min(6, plotBars.length);
  ctx.fillStyle = '#334155';
  ctx.font = '700 13.5px "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  for (let t = 0; t < timeTicks; t++) {
    const bi = Math.min(plotBars.length - 1, Math.round((t * (plotBars.length - 1)) / Math.max(1, timeTicks - 1)));
    ctx.fillText(fmtISTTimeShort(plotBars[bi].time, false), xOf(bi), plotY + plotH + 26);
  }

  // 5. Spacious Portrait Bottom Scorecard / Levels Grid (2x3 or 2x2 cards!)
  const ftrY = plotY + plotH + 42;
  const ftrH = H - ftrY - 26;
  drawRoundedRect(ctx, hdrX, ftrY, hdrW, ftrH, 16);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  if (isPost && analysis) {
    ctx.fillStyle = '#047857';
    ctx.font = '800 16px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      `SESSION REVIEW  ·  Tested ${analysis.testedCount}/6  ·  Bounces ${analysis.bounceCount}  ·  Rejections ${analysis.rejectCount}  ·  Breaks ${analysis.breakCount}`,
      hdrX + 18,
      ftrY + 34
    );
    const activeStats = analysis.levelStats.filter((x) => x.touches > 0).slice(0, 4);
    if (activeStats.length) {
      const cols = 2, gapX = 12, gapY = 10;
      const cw = (hdrW - 36 - gapX) / cols;
      const ch = 64;
      activeStats.forEach((st, k) => {
        const col = k % cols, row = Math.floor(k / cols);
        const cx = hdrX + 18 + col * (cw + gapX);
        const cy = ftrY + 50 + row * (ch + gapY);
        drawRoundedRect(ctx, cx, cy, cw, ch, 10);
        const goodHold = st.bounces > 0 || st.rejections > 0;
        ctx.fillStyle = goodHold ? '#ECFDF5' : '#E0F2FE';
        ctx.fill();
        ctx.strokeStyle = goodHold ? '#10B981' : '#0284C7';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#0F172A';
        ctx.font = '800 14.5px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${st.id}  (${fmtPx(st.price, dec)})`, cx + 14, cy + 26);
        ctx.fillStyle = goodHold ? '#047857' : '#0369A1';
        ctx.font = '700 13.5px Inter, sans-serif';
        ctx.fillText(st.summaryTag, cx + 14, cy + 49);
      });
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = '600 15px Inter, sans-serif';
      ctx.fillText('Session stayed range-bound between inner levels without outer zone test.', hdrX + 18, ftrY + 78);
    }
  } else {
    ctx.fillStyle = '#0369A1';
    ctx.font = '800 16px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('LOCKED PRE-MARKET LEVELS (RED = RESISTANCE  ·  GREEN = SUPPORT)', hdrX + 18, ftrY + 34);
    const cols = 3, gapX = 12, gapY = 10;
    const cw = (hdrW - 36 - gapX * 2) / cols;
    const ch = 64;
    sortedLvls.forEach((lv, k) => {
      const isRes = lv.price >= refDivider;
      const col = k % cols, row = Math.floor(k / cols);
      const cx = hdrX + 18 + col * (cw + gapX);
      const cy = ftrY + 50 + row * (ch + gapY);
      drawRoundedRect(ctx, cx, cy, cw, ch, 10);
      ctx.fillStyle = isRes ? '#FFF1F2' : '#ECFDF5';
      ctx.fill();
      ctx.strokeStyle = isRes ? '#FCA5A5' : '#6EE7B7';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isRes ? '#B91C1C' : '#047857';
      ctx.font = '900 16.5px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${lv.id}  ${fmtPx(lv.price, dec)}`, cx + cw / 2, cy + 28);
      ctx.fillStyle = '#475569';
      ctx.font = '700 12.5px "JetBrains Mono", Consolas, monospace';
      ctx.fillText(`${fmtPx(lv.low, dec)}–${fmtPx(lv.high, dec)}`, cx + cw / 2, cy + 50);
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
      tested.forEach((x) => { lines.push(`• <b>${x.id}</b> (<code>${x.price}</code>): ${escHtml(x.summaryTag)}`); });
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
