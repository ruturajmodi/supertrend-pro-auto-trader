// js/levels-poster.js — High-Visibility White-Background Levels Poster & Tall 5m Chart PNG Generator (v4.7.0)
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
  } else if (eventKind === 'T3_MANUAL') {
    title = `🏆 T3 HIT (TAP BOOK NOW) · ${trade.instrument} @ ₹${pxVal.toFixed(2)}`;
    body = `${strengthTxt} · ${stratShort} · SL Trailed → T2 (${spotSL}) · Tap Book Now to lock profit`;
    lines = [
      `🏆 <b>T3 HIT (MANUAL BOOK) · ${inst} @ ₹${pxVal.toFixed(2)}</b>`,
      `<b>${escHtml(strengthTxt)}</b> · <code>${escHtml(stratShort)}</code> · 🛡️ SL → T2 (${spotSL})`,
      `📈 <b>Running ${trade.remainingQuantity} Qty · Tap 💰 Book Now or Ride Breakout</b>`,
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

  const bounceCount = levelStats.reduce((s, x) => s + x.bounces, 0);
  const rejectCount = levelStats.reduce((s, x) => s + x.rejections, 0);
  const breakCount = levelStats.reduce((s, x) => s + x.breakouts + x.breakdowns, 0);
  const totalReactions = bounceCount + rejectCount + breakCount;
  const respectPct = totalReactions > 0 ? Math.round(((bounceCount + rejectCount) / totalReactions) * 100) : 0;
  return {
    events: pickedEvents,
    allEvents: events,
    levelStats,
    testedCount: levelStats.filter((x) => x.touches > 0).length,
    bounceCount,
    rejectCount,
    breakCount,
    respectPct
  };
}

/**
 * Tall Ultra-HD 1280×1120 Crisp WHITE-Background Candlestick Chart PNG with Drawn Clean Levels:
 * - Extra vertical height (`plotH = 738px`) & bold fonts so every candle, level zone & label is crystal-clear on phone!
 */
function _calcChartEma(vals = [], len = 8) {
  const out = [];
  if (!vals.length) return out;
  const k = 2 / (len + 1);
  let prev = vals[0];
  for (let i = 0; i < vals.length; i++) { prev = vals[i] * k + prev * (1 - k); out.push(prev); }
  return out;
}

function _calcChartSessionVwap(bars = []) {
  const out = []; let cpv = 0, cv = 0, ctp = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (Number.isFinite(b.mappedVwap) && b.mappedVwap > 0) { out.push(b.mappedVwap); continue; }
    const tp = (b.high + b.low + b.close) / 3, v = Number(b.volume) || 0;
    if (v > 0) { cpv += tp * v; cv += v; }
    ctp += tp;
    out.push(cv > 0 ? (cpv / cv) : (ctp / (i + 1)));
  }
  return out;
}

function _resolveRightAxisTags(tags = [], minGap = 30, yMin = 0, yMax = 9999) {
  const ordered = [...tags].sort((a, b) => a.y - b.y);
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 1; i < ordered.length; i++) {
      const diff = ordered[i].y - ordered[i - 1].y;
      if (diff < minGap) {
        const shift = (minGap - diff) / 2;
        ordered[i - 1].y = Math.max(yMin, ordered[i - 1].y - shift);
        ordered[i].y = Math.min(yMax, ordered[i].y + shift);
      }
    }
  }
  return ordered;
}

function _selectSingleSessionBars(bars5m = [], isPost = false) {
  const getDayIST = (ts) => new Date(ts + 19800000).toISOString().slice(0, 10);
  const clean = (bars5m || [])
    .filter((b) => b && Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close))
    .sort((a, b) => a.time - b.time);
  if (!clean.length) return { plotBars: [], targetDay: '' };

  const byDay = new Map();
  for (const b of clean) {
    const d = getDayIST(b.time);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(b);
  }
  const days = Array.from(byDay.keys()).sort();
  const todayIST = getDayIST(Date.now());
  let pickedDay = days[days.length - 1];

  if (!isPost) {
    // Pre-Market: prefer the latest COMPLETED full session (strictly < todayIST if today has < 65 bars)
    const todayBars = byDay.get(todayIST) || [];
    if (pickedDay === todayIST && todayBars.length < 65 && days.length >= 2) {
      pickedDay = days[days.length - 2];
    }
  } else {
    // Post-Market: if today just opened with < 3 bars, show the latest substantial session instead of mixing days
    if ((byDay.get(pickedDay)?.length || 0) < 3 && days.length >= 2) {
      pickedDay = days[days.length - 2];
    }
  }

  // Deduplicate by 5m IST slot (0..74 for 09:15..15:25 IST) so all 75 candles align cleanly
  const dayBars = (byDay.get(pickedDay) || []).slice(0, 78);
  return { plotBars: dayBars, targetDay: pickedDay };
}

export function renderChartWithLevelsCanvas({
  phase = 'PRE', symbol = 'NIFTY', name = 'NIFTY 50', exchange = 'NSE',
  bars5m = [], levels = [], spot = null, prevClose = null, dailyATR = null,
  sessionDate = '', precision = 2, mode = 'PAPER', giftBrief = null
}) {
  const isPost = String(phase || 'PRE').toUpperCase() === 'POST';
  const W = 960, H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  const getMinIST = (ts) => { const d = new Date(ts + 19800000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const slotOfBar = (b, fallbackIdx) => {
    const mins = getMinIST(b.time);
    if (mins >= 550 && mins <= 940) return Math.max(0, Math.min(74, Math.floor((mins - 555) / 5)));
    return Math.max(0, Math.min(74, fallbackIdx));
  };

  const { plotBars, targetDay } = _selectSingleSessionBars(bars5m, isPost);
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

  const ACCENT = isPost ? '#10B981' : '#0284C7';
  const ACCENT_DARK = isPost ? '#047857' : '#0369A1';
  const ACCENT_BG = isPost ? '#DCFCE7' : '#E0F2FE';

  // 1. Crisp White Card + Top Accent Ribbon
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);
  drawRoundedRect(ctx, 10, 10, W - 20, H - 20, 22);
  ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 2; ctx.stroke();
  drawRoundedRect(ctx, 12, 12, W - 24, 10, 6); ctx.fillStyle = ACCENT; ctx.fill();

  // 2. Clean Header Card with KPI Chips
  const hx = 24, hy = 30, hw = W - 48, hh = 136;
  drawRoundedRect(ctx, hx, hy, hw, hh, 14);
  ctx.fillStyle = '#F8FAFC'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1.6; ctx.stroke();

  const pillTxt = isPost ? 'POST-MARKET  |  HOW LEVELS WORKED' : 'PRE-MARKET  |  LEVELS FOR TODAY';
  const pillW = isPost ? 326 : 306;
  drawRoundedRect(ctx, hx + 16, hy + 14, pillW, 28, 14);
  ctx.fillStyle = ACCENT_BG; ctx.fill(); ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.1; ctx.stroke();
  ctx.fillStyle = ACCENT_DARK; ctx.font = '800 13px Inter, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(pillTxt, hx + 30, hy + 33);

  const dispDate = sessionDate || targetDay || fmtISTDateShort();
  ctx.textAlign = 'right'; ctx.fillStyle = '#64748B'; ctx.font = '700 12.5px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`${dispDate} · ${isPost ? 'ALL' : 'PREV'} ${plotBars.length}/75 (5M) · ${mode}`, hx + hw - 16, hy + 32);

  ctx.textAlign = 'left'; ctx.fillStyle = '#0F172A'; ctx.font = '900 30px Inter, sans-serif';
  ctx.fillText(name || symbol, hx + 16, hy + 78);
  const nameW = ctx.measureText(name || symbol).width;
  ctx.fillStyle = '#64748B'; ctx.font = '700 13px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`${exchange} · 5 MIN`, hx + 26 + nameW, hy + 77);

  ctx.textAlign = 'right';
  if (isPost) {
    ctx.fillStyle = dayChg >= 0 ? '#059669' : '#DC2626'; ctx.font = '800 21px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(`${fmtPx(dayClose, dec)}  ${dayChg >= 0 ? '+' : ''}${dayChg.toFixed(1)} (${dayChg >= 0 ? '+' : ''}${dayChgPct.toFixed(2)}%)`, hx + hw - 16, hy + 78);
  } else {
    ctx.fillStyle = ACCENT_DARK; ctx.font = '800 18px "JetBrains Mono", Consolas, monospace';
    ctx.fillText(`Prev Close ${fmtPx(refPrev, dec)} · ATR ${dailyATR ? Math.round(dailyATR) : '--'}`, hx + hw - 16, hy + 77);
  }

  // Header KPI Chips Row
  const slBufPts = dailyATR ? Math.max(15, Math.round(dailyATR * 0.22)) : 35;
  const r1Chip = sortedLvls.filter((x) => x.price >= refPrev).slice(-1)[0];
  const s1Chip = sortedLvls.find((x) => x.price < refPrev);
  const hasGift = !isPost && giftBrief?.ok && giftBrief?.giftNifty && Number.isFinite(giftBrief.giftNifty.ltp);
  const chips = isPost
    ? [
        { t: `O ${fmtPx(dayOpen, 0)}  H ${fmtPx(dayHigh, 0)}  L ${fmtPx(dayLow, 0)}  C ${fmtPx(dayClose, 0)}`, bg: '#F1F5F9', fg: '#0F172A' },
        { t: `TESTED ${analysis?.testedCount ?? 0}/6${(analysis?.respectPct ?? 0) > 0 ? ` · ${analysis.respectPct}% RESPECTED` : ''}`, bg: '#DCFCE7', fg: '#047857' },
        { t: `BNC ${analysis?.bounceCount ?? 0} · BRK ${analysis?.breakCount ?? 0} · REJ ${analysis?.rejectCount ?? 0}`, bg: '#E0F2FE', fg: '#0369A1' }
      ]
    : [
        { t: `${sortedLvls.length} LOCKED LEVELS (L1-L6)`, bg: '#F1F5F9', fg: '#0F172A' },
        { t: `SL BUF: ±${slBufPts} PTS`, bg: '#FEF3C7', fg: '#B45309' },
        hasGift
          ? {
              t: `GIFT ${fmtPx(giftBrief.giftNifty.ltp, 0)} (${giftBrief.gapPts >= 0 ? '+' : ''}${giftBrief.gapPts} · ${giftBrief.gapTag})`,
              bg: giftBrief.gapTag === 'GAP UP' ? '#DCFCE7' : giftBrief.gapTag === 'GAP DOWN' ? '#FEE2E2' : '#E0F2FE',
              fg: giftBrief.gapTag === 'GAP UP' ? '#047857' : giftBrief.gapTag === 'GAP DOWN' ? '#B91C1C' : '#0369A1'
            }
          : { t: `WATCH: R1 ${r1Chip ? fmtPx(r1Chip.price, 0) : '--'} / S1 ${s1Chip ? fmtPx(s1Chip.price, 0) : '--'}`, bg: '#E0F2FE', fg: '#0369A1' }
      ];
  ctx.textAlign = 'left'; ctx.font = '700 11.5px "JetBrains Mono", Consolas, monospace';
  let cx = hx + 16;
  for (const ch of chips) {
    const tw = ctx.measureText(ch.t).width + 18;
    if (cx + tw > hx + hw - 10) break;
    drawRoundedRect(ctx, cx, hy + 98, tw, 24, 7);
    ctx.fillStyle = ch.bg; ctx.fill(); ctx.fillStyle = ch.fg; ctx.fillText(ch.t, cx + 9, hy + 114);
    cx += tw + 8;
  }

  // 3. MAIN CHART PLOT (FIXED 75-SLOT 09:15–15:30 IST GRID + FUTURES VOL + EMA 8/13 + VWAP + LEVELS)
  const px = 24, py = hy + hh + 14, axisW = 142, pw = W - 48 - axisW, ph = 940;
  const volH = 112, priceH = ph - volH - 14;
  drawRoundedRect(ctx, px, py, pw, ph, 12);
  ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#CBD5E1'; ctx.lineWidth = 1.6; ctx.stroke();

  const allP = [];
  plotBars.forEach((b) => { allP.push(b.high, b.low); });
  sortedLvls.forEach((lv) => { allP.push(lv.high ?? lv.price, lv.low ?? lv.price); });
  if (Number.isFinite(refPrev) && refPrev > 0) allP.push(refPrev);
  let minP = Math.min(...allP), maxP = Math.max(...allP);
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) { minP = refSpot - 100; maxP = refSpot + 100; }
  const padP = (maxP - minP) * 0.065;
  minP -= padP; maxP += padP;
  const yOf = (p) => py + 18 + ((maxP - p) / (maxP - minP)) * (priceH - 26);

  const TOTAL_SLOTS = 75; // Exact 09:15 -> 15:30 IST (75 five-minute candles!)
  const candleAreaW = isPost ? (pw - 24) : Math.round((pw - 24) * 0.79);
  const leftPad = 12;
  const stepX = candleAreaW / TOTAL_SLOTS;
  const xOfSlot = (slot) => px + leftPad + (slot + 0.5) * stepX;
  const barSlots = plotBars.map((b, idx) => slotOfBar(b, idx));
  const xOfBar = (idx) => xOfSlot(barSlots[idx] ?? idx);

  ctx.save();
  drawRoundedRect(ctx, px, py, pw, ph, 12);
  ctx.clip();

  // Horizontal subtle grid lines
  ctx.strokeStyle = '#EAF0F8'; ctx.lineWidth = 1;
  for (let g = 1; g < 9; g++) {
    const gy = Math.round(py + (priceH * g) / 9) + 0.5;
    ctx.beginPath(); ctx.moveTo(px, gy); ctx.lineTo(px + pw, gy); ctx.stroke();
  }
  const volTop = py + priceH + 6;
  ctx.strokeStyle = '#D8E0EA'; ctx.beginPath(); ctx.moveTo(px, volTop); ctx.lineTo(px + pw, volTop); ctx.stroke();

  // Exact Fixed Hourly Vertical Gridlines (09:15, 10:15, 11:15, 12:15, 13:15, 14:15, 15:15)
  const HOUR_TICKS = [
    { slot: 0, lbl: '09:15' }, { slot: 12, lbl: '10:15' }, { slot: 24, lbl: '11:15' },
    { slot: 36, lbl: '12:15' }, { slot: 48, lbl: '13:15' }, { slot: 60, lbl: '14:15' }, { slot: 72, lbl: '15:15' }
  ];
  ctx.strokeStyle = '#EEF3F9';
  HOUR_TICKS.forEach((tk) => {
    const vx = Math.round(xOfSlot(tk.slot)) + 0.5;
    ctx.beginPath(); ctx.moveTo(vx, py); ctx.lineTo(vx, py + ph); ctx.stroke();
  });

  // Pre-Market Right 21% "TODAY PLAN" Projection Zone
  const splitX = px + leftPad + candleAreaW + 6;
  if (!isPost) {
    ctx.fillStyle = 'rgba(224, 242, 254, 0.34)'; ctx.fillRect(splitX, py, pw - (splitX - px), ph);
    // Subtle neutral Chop Zone between S1 and R1 inside TODAY PLAN
    if (r1Chip && s1Chip && r1Chip.price > s1Chip.price) {
      const yChopTop = yOf(r1Chip.price), yChopBot = yOf(s1Chip.price);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.fillRect(splitX + 2, yChopTop, (px + pw - splitX) - 4, Math.max(4, yChopBot - yChopTop));
      if (yChopBot - yChopTop > 34) {
        ctx.fillStyle = '#B45309'; ctx.font = '700 9.5px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
        ctx.fillText('RANGE / CHOP', (splitX + px + pw) / 2, (yChopTop + yChopBot) / 2 + 3);
      }
    }
    ctx.strokeStyle = 'rgba(2, 132, 199, 0.85)'; ctx.lineWidth = 1.8; ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.moveTo(splitX, py); ctx.lineTo(splitX, py + ph); ctx.stroke(); ctx.setLineDash([]);
    const midZ = (splitX + px + pw) / 2;
    drawRoundedRect(ctx, splitX + 10, py + 12, (px + pw - splitX) - 20, 24, 6);
    ctx.fillStyle = '#E0F2FE'; ctx.fill(); ctx.strokeStyle = '#0284C7'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#0369A1'; ctx.font = '800 11px Inter, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('TODAY PLAN', midZ, py + 28);
  }

  // Post-Market 09:30–09:35 ORB Box Highlight
  if (isPost && plotBars.length >= 4) {
    const orbIdx = plotBars.findIndex((b) => getMinIST(b.time) === 570);
    if (orbIdx >= 0) {
      const ob = plotBars[orbIdx];
      const ox0 = xOfBar(orbIdx) - stepX * 0.45, ox1 = xOfBar(orbIdx) + stepX * 0.45;
      const yOh = yOf(ob.high), yOl = yOf(ob.low);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)'; ctx.fillRect(ox0, yOh, Math.max(8, ox1 - ox0), Math.max(4, yOl - yOh));
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.85)'; ctx.lineWidth = 1.2; ctx.strokeRect(ox0, yOh, Math.max(8, ox1 - ox0), Math.max(4, yOl - yOh));
      ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(217, 119, 6, 0.55)';
      ctx.beginPath(); ctx.moveTo(ox1, yOh); ctx.lineTo(px + pw - 8, yOh); ctx.moveTo(ox1, yOl); ctx.lineTo(px + pw - 8, yOl); ctx.stroke(); ctx.setLineDash([]);
      drawRoundedRect(ctx, ox0, Math.max(py + 38, yOh - 18), 58, 15, 4); ctx.fillStyle = '#FEF3C7'; ctx.fill();
      ctx.fillStyle = '#B45309'; ctx.font = '800 9.5px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
      ctx.fillText('ORB 9:30', ox0 + 29, Math.max(py + 38, yOh - 18) + 11);
    }
  }

  // Translucent 6 Clean Level Zones + Dashed Midlines + Inline Left Pills
  const dividerRef = isPost ? dayOpen : refPrev;
  const axisTags = [];
  sortedLvls.forEach((lv) => {
    const isRes = lv.price >= dividerRef;
    const yMid = yOf(lv.price), yHi = yOf(lv.high ?? (lv.price + 6)), yLo = yOf(lv.low ?? (lv.price - 6));
    const bandCol = isRes ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.13)';
    const lineCol = isRes ? 'rgba(220, 38, 38, 0.72)' : 'rgba(5, 150, 105, 0.72)';
    const tagBg = isRes ? '#FEE2E2' : '#D1FAE5', tagFg = isRes ? '#B91C1C' : '#047857';
    ctx.fillStyle = bandCol; ctx.fillRect(px, yHi, pw, Math.max(4, yLo - yHi));
    ctx.strokeStyle = lineCol; ctx.lineWidth = 1.6; ctx.setLineDash([8, 5]);
    ctx.beginPath(); ctx.moveTo(px, Math.round(yMid) + 0.5); ctx.lineTo(px + pw, Math.round(yMid) + 0.5); ctx.stroke(); ctx.setLineDash([]);
    const shortId = lv.id || (isRes ? 'R' : 'S');
    drawRoundedRect(ctx, px + 8, yMid - 10, 34, 20, 5); ctx.fillStyle = tagBg; ctx.fill(); ctx.strokeStyle = lineCol; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = tagFg; ctx.font = '800 10.5px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
    ctx.fillText(shortId, px + 25, yMid + 4);
    axisTags.push({ y: yMid, origY: yMid, text: `${shortId} ${fmtPx(lv.price, 0)}`, bg: tagBg, fg: tagFg, outline: lineCol });
  });

  // Pre-Market Directional Arrows inside TODAY PLAN (`BUY CE` & `BUY PE`)
  if (!isPost && sortedLvls.length >= 4) {
    const midZ = (splitX + px + pw) / 2;
    const resLvls = sortedLvls.filter((x) => x.price >= refPrev), supLvls = sortedLvls.filter((x) => x.price < refPrev);
    const r1 = resLvls[resLvls.length - 1], r2 = resLvls[resLvls.length - 2], s1 = supLvls[0], s2 = supLvls[1];
    if (r1 && r2) {
      const y1 = yOf(r1.price) - 10, y2 = yOf(r2.price) + 18;
      if (y1 - y2 > 28) {
        ctx.strokeStyle = '#059669'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(midZ, y1); ctx.lineTo(midZ, y2); ctx.stroke();
        ctx.fillStyle = '#059669'; ctx.beginPath(); ctx.moveTo(midZ, y2 - 8); ctx.lineTo(midZ - 7, y2 + 4); ctx.lineTo(midZ + 7, y2 + 4); ctx.closePath(); ctx.fill();
        drawRoundedRect(ctx, midZ - 26, (y1 + y2) / 2 - 10, 52, 20, 6); ctx.fillStyle = '#D1FAE5'; ctx.fill(); ctx.strokeStyle = '#059669'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#047857'; ctx.font = '800 10px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('BUY CE', midZ, (y1 + y2) / 2 + 3.5);
      }
    }
    if (s1 && s2) {
      const y1 = yOf(s1.price) + 10, y2 = yOf(s2.price) - 18;
      if (y2 - y1 > 28) {
        ctx.strokeStyle = '#DC2626'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(midZ, y1); ctx.lineTo(midZ, y2); ctx.stroke();
        ctx.fillStyle = '#DC2626'; ctx.beginPath(); ctx.moveTo(midZ, y2 + 8); ctx.lineTo(midZ - 7, y2 - 4); ctx.lineTo(midZ + 7, y2 - 4); ctx.closePath(); ctx.fill();
        drawRoundedRect(ctx, midZ - 26, (y1 + y2) / 2 - 10, 52, 20, 6); ctx.fillStyle = '#FEE2E2'; ctx.fill(); ctx.strokeStyle = '#DC2626'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#B91C1C'; ctx.font = '800 10px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('BUY PE', midZ, (y1 + y2) / 2 + 3.5);
      }
    }
  }

  // Prev Close dashed reference line + Day High/Low/Close tags
  if (Number.isFinite(refPrev) && refPrev > 0) {
    const yPdc = yOf(refPrev);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.72)'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(px, yPdc); ctx.lineTo(px + pw, yPdc); ctx.stroke(); ctx.setLineDash([]);
    if (!isPost) axisTags.push({ y: yPdc, origY: yPdc, text: `PDC ${fmtPx(refPrev, 1)}`, bg: '#F1F5F9', fg: '#0F172A', outline: '#94A3B8' });
  }
  if (isPost) {
    const yCls = yOf(dayClose);
    axisTags.push({ y: yCls, origY: yCls, text: `CLS ${fmtPx(dayClose, 0)}`, bg: dayChg >= 0 ? '#059669' : '#DC2626', fg: '#FFFFFF', outline: dayChg >= 0 ? '#059669' : '#DC2626' });
  }

  // Docked Futures Volume Pane (all plotted 5m candles aligned to exact IST slots!)
  ctx.fillStyle = '#64748B'; ctx.font = '700 10px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
  const hasVol = plotBars.some((b) => (Number(b.volume) || 0) > 0);
  ctx.fillText(hasVol ? 'FUTURES / EXCH VOL' : 'RANGE ACTIVITY', px + 10, volTop + 14);
  const volVals = plotBars.map((b) => hasVol ? (Number(b.volume) || 0) : Math.max(1, b.high - b.low));
  const maxV = Math.max(1, ...volVals), volBarW = Math.max(2, stepX * 0.62);
  for (let i = 0; i < plotBars.length; i++) {
    const xc = xOfBar(i), vh = Math.max(2, (volVals[i] / maxV) * (volH - 24));
    ctx.fillStyle = plotBars[i].close >= plotBars[i].open ? 'rgba(16, 185, 129, 0.44)' : 'rgba(239, 68, 68, 0.44)';
    ctx.fillRect(xc - volBarW / 2, py + ph - 4 - vh, volBarW, vh);
  }

  // ALL 5-Min Candlesticks (exact 09:15–15:30 IST 75-slot alignment!)
  const bodyW = Math.max(3, Math.min(9, stepX * 0.64));
  let hiIdx = 0, loIdx = 0;
  for (let i = 0; i < plotBars.length; i++) {
    const b = plotBars[i], xc = Math.round(xOfBar(i)) + 0.5, col = b.close >= b.open ? '#059669' : '#DC2626';
    if (b.high > plotBars[hiIdx].high) hiIdx = i;
    if (b.low < plotBars[loIdx].low) loIdx = i;
    ctx.strokeStyle = col; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(xc, yOf(b.high)); ctx.lineTo(xc, yOf(b.low)); ctx.stroke();
    const yTop = yOf(Math.max(b.open, b.close)), yBot = yOf(Math.min(b.open, b.close));
    ctx.fillStyle = col; ctx.fillRect(xc - bodyW / 2, yTop, bodyW, Math.max(2, yBot - yTop));
  }

  // Smooth Overlays: EMA 13 (cyan), EMA 8 (blue), Session VWAP (purple)
  if (plotBars.length >= 2) {
    const closes = plotBars.map((b) => b.close);
    const ema8 = _calcChartEma(closes, 8), ema13 = _calcChartEma(closes, 13), vwap = _calcChartSessionVwap(plotBars);
    const drawOverlay = (arr, color, lw = 1.8) => {
      ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath();
      for (let i = 0; i < arr.length; i++) { const xi = xOfBar(i), yi = yOf(arr[i]); if (i === 0) ctx.moveTo(xi, yi); else ctx.lineTo(xi, yi); }
      ctx.stroke();
    };
    drawOverlay(ema13, '#0891B2', 1.7); drawOverlay(ema8, '#2563EB', 1.9); drawOverlay(vwap, '#7C3AED', 2.0);
  }

  // Subtle Day High / Day Low Markers on Post-Market chart
  if (isPost && plotBars.length >= 3) {
    const xH = xOfBar(hiIdx), yH = Math.max(py + 42, yOf(plotBars[hiIdx].high) - 10);
    const xL = xOfBar(loIdx), yL = Math.min(py + priceH - 8, yOf(plotBars[loIdx].low) + 14);
    ctx.font = '800 10px "JetBrains Mono", monospace'; ctx.textAlign = 'center';
    ctx.fillStyle = '#047857'; ctx.fillText(`H ${fmtPx(plotBars[hiIdx].high, 0)}`, Math.max(px + 60, Math.min(px + pw - 50, xH)), yH);
    ctx.fillStyle = '#B91C1C'; ctx.fillText(`L ${fmtPx(plotBars[loIdx].low, 0)}`, Math.max(px + 60, Math.min(px + pw - 50, xL)), yL);
  }

  // Top-left Legend Pill inside Plot
  drawRoundedRect(ctx, px + 48, py + 10, 326, 24, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1; ctx.stroke();
  ctx.font = '700 11px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
  ctx.fillStyle = '#2563EB'; ctx.fillText('— EMA8', px + 58, py + 26);
  ctx.fillStyle = '#0891B2'; ctx.fillText('— EMA13', px + 124, py + 26);
  ctx.fillStyle = '#7C3AED'; ctx.fillText('— VWAP', px + 198, py + 26);
  ctx.fillStyle = '#64748B'; ctx.fillText(`${plotBars.length}/75 5M`, px + 264, py + 26);

  // Post-Market Reaction Callout Pins (FIXED `ev.barIdx` + Anti-Overlap Staggering!)
  if (isPost && analysis?.events?.length && plotBars.length) {
    const placedBoxes = [];
    analysis.events.slice(0, 5).forEach((ev) => {
      const rawIdx = Number.isFinite(ev.barIdx) ? ev.barIdx : Number(ev.barIndex);
      if (!Number.isFinite(rawIdx)) return;
      const idx = Math.max(0, Math.min(plotBars.length - 1, Math.floor(rawIdx)));
      const b = plotBars[idx];
      if (!b) return;
      const xp = xOfBar(idx);
      const isUpPin = ev.kind === 'REJECT' || ev.kind === 'BREAKOUT';
      const yp = yOf(isUpPin ? b.high : b.low);
      const fg = ev.kind === 'BOUNCE' ? '#059669' : (ev.kind === 'REJECT' || ev.kind === 'BREAKDOWN') ? '#DC2626' : '#0284C7';
      const bg = ev.kind === 'BOUNCE' ? '#D1FAE5' : (ev.kind === 'REJECT' || ev.kind === 'BREAKDOWN') ? '#FEE2E2' : '#E0F2FE';
      const ptsTag = Number.isFinite(ev.pts) && ev.pts > 0 ? ` ${ev.isBull ? '+' : '-'}${ev.pts}` : '';
      const lbl = `${ev.kind} ${ev.levelId}${ptsTag}`;
      ctx.font = '800 10.5px Inter, sans-serif';
      const tw = ctx.measureText(lbl).width + 22;
      const bx0 = Math.max(px + 8, Math.min(px + pw - tw - 8, xp - tw / 2));
      let by0 = isUpPin ? Math.max(py + 40, yp - 42) : Math.min(py + priceH - 28, yp + 22);

      // Stagger vertically if colliding with an already placed reaction pin
      for (let tries = 0; tries < 4; tries++) {
        const hit = placedBoxes.some((pb) => !(bx0 + tw + 4 < pb.x || bx0 > pb.x + pb.w + 4 || by0 + 22 < pb.y || by0 > pb.y + 22));
        if (!hit) break;
        by0 = isUpPin ? Math.max(py + 40, by0 - 24) : Math.min(py + priceH - 28, by0 + 24);
      }
      placedBoxes.push({ x: bx0, y: by0, w: tw });

      ctx.strokeStyle = fg; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(xp, yp + (isUpPin ? -4 : 4)); ctx.lineTo(xp, isUpPin ? (by0 + 20) : by0); ctx.stroke();
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(xp, yp, 3.5, 0, Math.PI * 2); ctx.fill();
      drawRoundedRect(ctx, bx0, by0, tw, 20, 6); ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = fg; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(bx0 + 9, by0 + 10, 3, 0, Math.PI * 2); ctx.fill();
      ctx.textAlign = 'left'; ctx.fillText(lbl, bx0 + 16, by0 + 13.5);
    });
  }
  ctx.restore();

  // Exact Hourly X-Axis Time Labels under chart
  ctx.font = '700 11px "JetBrains Mono", monospace'; ctx.fillStyle = '#64748B'; ctx.textAlign = 'center';
  HOUR_TICKS.forEach((tk) => ctx.fillText(tk.lbl, xOfSlot(tk.slot), py + ph + 16));
  if (!isPost) { ctx.fillStyle = ACCENT_DARK; ctx.fillText('TODAY', (splitX + px + pw) / 2, py + ph + 16); }

  // Collision-Free Right-Axis Price Tags
  const axisX = px + pw + 8, tagW = axisW - 10;
  _resolveRightAxisTags(axisTags, 30, py + 16, py + priceH - 16).forEach((t) => {
    if (Math.abs(t.y - t.origY) > 2) { ctx.strokeStyle = t.outline; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px + pw, t.origY); ctx.lineTo(axisX, t.y); ctx.stroke(); }
    drawRoundedRect(ctx, axisX, t.y - 12, tagW, 24, 6); ctx.fillStyle = t.bg; ctx.fill(); ctx.strokeStyle = t.outline; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.fillStyle = t.fg; ctx.font = '800 11.5px "JetBrains Mono", monospace'; ctx.textAlign = 'left'; ctx.fillText(t.text, axisX + 8, t.y + 4);
  });

  // 4. BOTTOM PLAYBOOK (PRE) OR 6-CARD LEVEL REACTION SCORECARD (POST)
  const fx = 24, fy = py + ph + 28, fw = W - 48, fh = H - fy - 28;
  drawRoundedRect(ctx, fx, fy, fw, fh, 14); ctx.fillStyle = '#F8FAFC'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1.6; ctx.stroke();

  if (!isPost) {
    ctx.fillStyle = '#0F172A'; ctx.font = '800 13px Inter, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText("TODAY'S LEVEL-TO-LEVEL PLAYBOOK (09:15 - 15:30 IST)", fx + 16, fy + 24);
    const colW = (fw - 44) / 2;
    const resL = sortedLvls.filter((x) => x.price >= refPrev), supL = sortedLvls.filter((x) => x.price < refPrev);
    const r1 = resL[resL.length - 1], r2 = resL[resL.length - 2], r3 = resL[0], s1 = supL[0], s2 = supL[1], s3 = supL[supL.length - 1];
    drawRoundedRect(ctx, fx + 16, fy + 38, colW, fh - 52, 10); ctx.fillStyle = '#ECFDF5'; ctx.fill(); ctx.strokeStyle = 'rgba(16, 185, 129, 0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = '#047857'; ctx.font = '800 13px Inter, sans-serif'; ctx.fillText('BULLISH SCENARIOS (CE)', fx + 28, fy + 60);
    ctx.fillStyle = '#0F172A'; ctx.font = '700 11.5px "JetBrains Mono", monospace';
    ctx.fillText(`• Breakout > ${r1?.id || 'R1'} (${r1 ? fmtPx(r1.price, 0) : '--'}) + Vol >= 1.2x`, fx + 28, fy + 84);
    ctx.fillStyle = '#047857'; ctx.fillText(`  T1 ${r2 ? fmtPx(r2.price, 0) : '--'} · T2 ${r3 ? fmtPx(r3.price, 0) : '--'}`, fx + 28, fy + 104);
    ctx.fillStyle = '#0F172A'; ctx.fillText(`• Demand Bounce @ ${s1?.id || 'S1'} (${s1 ? fmtPx(s1.price, 0) : '--'})`, fx + 28, fy + 132);
    ctx.fillStyle = '#047857'; ctx.fillText(`  T1 ${fmtPx(refPrev, 0)} (PDC) · T2 ${r1 ? fmtPx(r1.price, 0) : '--'}`, fx + 28, fy + 152);
    ctx.fillStyle = '#64748B'; ctx.font = '600 11px Inter, sans-serif'; ctx.fillText(`Suggested SL Buffer: ±${slBufPts} pts (22% ATR)`, fx + 28, fy + 184);

    const rx = fx + 28 + colW;
    drawRoundedRect(ctx, rx, fy + 38, colW, fh - 52, 10); ctx.fillStyle = '#FEF2F2'; ctx.fill(); ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = '#B91C1C'; ctx.font = '800 13px Inter, sans-serif'; ctx.fillText('BEARISH SCENARIOS (PE)', rx + 12, fy + 60);
    ctx.fillStyle = '#0F172A'; ctx.font = '700 11.5px "JetBrains Mono", monospace';
    ctx.fillText(`• Breakdown < ${s1?.id || 'S1'} (${s1 ? fmtPx(s1.price, 0) : '--'}) + Vol >= 1.2x`, rx + 12, fy + 84);
    ctx.fillStyle = '#B91C1C'; ctx.fillText(`  T1 ${s2 ? fmtPx(s2.price, 0) : '--'} · T2 ${s3 ? fmtPx(s3.price, 0) : '--'}`, rx + 12, fy + 104);
    ctx.fillStyle = '#0F172A'; ctx.fillText(`• Supply Reject @ ${r1?.id || 'R1'} (${r1 ? fmtPx(r1.price, 0) : '--'})`, rx + 12, fy + 132);
    ctx.fillStyle = '#B91C1C'; ctx.fillText(`  T1 ${fmtPx(refPrev, 0)} (PDC) · T2 ${s1 ? fmtPx(s1.price, 0) : '--'}`, rx + 12, fy + 152);
    ctx.fillStyle = '#64748B'; ctx.font = '600 11px Inter, sans-serif'; ctx.fillText('ORB 1m Window: 09:30–09:35 (Wick Retest)', rx + 12, fy + 184);
  } else {
    ctx.fillStyle = '#0F172A'; ctx.font = '800 13px Inter, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('LOCKED LEVEL REACTION SCORECARD (HOW EACH LEVEL PERFORMED)', fx + 16, fy + 24);
    const stats = (analysis?.levelStats || []).slice(0, 6);
    const cw = (fw - 52) / 3, ch = 78;
    stats.forEach((st, idx) => {
      const rI = Math.floor(idx / 3), cI = idx % 3, bx = fx + 16 + cI * (cw + 10), by = fy + 38 + rI * (ch + 10);
      drawRoundedRect(ctx, bx, by, cw, ch, 9); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#0F172A'; ctx.font = '800 12px "JetBrains Mono", monospace'; ctx.fillText(`${st.id} · ${fmtPx(st.price, 0)}`, bx + 10, by + 20);
      const tested = st.touches > 0;
      const tagBg = !tested ? '#F1F5F9' : (st.bounces > 0 ? '#D1FAE5' : st.rejections > 0 ? '#FEE2E2' : '#E0F2FE');
      const tagFg = !tested ? '#64748B' : (st.bounces > 0 ? '#047857' : st.rejections > 0 ? '#B91C1C' : '#0369A1');
      drawRoundedRect(ctx, bx + 10, by + 28, cw - 20, 20, 5); ctx.fillStyle = tagBg; ctx.fill();
      ctx.fillStyle = tagFg; ctx.font = '800 10.5px Inter, sans-serif'; ctx.fillText(tested ? (st.summaryTag || 'TESTED').slice(0, 26) : 'UNTESTED', bx + 16, by + 41.5);
      const bestMove = Math.round(st.bestMovePts ?? st.maxMovePts ?? 0);
      ctx.fillStyle = '#64748B'; ctx.font = '600 10px Inter, sans-serif';
      ctx.fillText(tested ? `${st.touches} touch(es) · Best Move ${bestMove} pts` : 'Outside active day range', bx + 10, by + 65);
    });
  }
  ctx.textAlign = 'center'; ctx.fillStyle = '#94A3B8'; ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillText('SUPERTREND PRO WORKSTATION  ·  CLEAN LEVELS ENGINE  ·  AUTO TELEGRAM BRIEFING', W / 2, H - 14);
  return { canvas, analysis };
}

export function renderChartWithLevelsPNGBlob(params) {
  return new Promise((resolve, reject) => {
    try {
      const rendered = renderChartWithLevelsCanvas(params);
      const canvas = rendered?.canvas || rendered;
      const analysis = rendered?.analysis || null;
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
