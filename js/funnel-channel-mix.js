// ═══════════════════════════════════════════════════════════
// FUNNEL CHANNEL MIX — where the lead flow comes from (Aidan, 2026-12-03)
// ═══════════════════════════════════════════════════════════
//
// The trend panel's "By channel" view: one line per channel for one stage, and
// a donut of each channel's share of that stage over the range. pipeline-daily
// answers split=channel with the same day rows once per channel (they add up
// to the all-channel rows); this module turns them into chart series. Pure, so
// funnel-channel-mix.test.mjs pins it with node:test.

// Each channel keeps its colour on every chart (the trend panel's validated palette, 2026-11-10).
export const CHANNEL_SERIES = [
  { key: 'email',     label: 'Email',        color: '#4f46e5', hint: 'Cold email (Smartlead), plus cards reps made from an email reply' },
  { key: 'cold_call', label: 'Cold calling', color: '#d97706', hint: 'Acquisition dialer: Demo booked, Disco booked or Interested – call back' },
  { key: 'linkedin',  label: 'LinkedIn',     color: '#0284c7', hint: 'Aimfox replies the rep kept' },
  { key: 'sms',       label: 'SMS',          color: '#059669', hint: 'Text replies the rep kept' },
  { key: 'aeo',       label: 'AEO/GEO',      color: '#db2777', hint: 'Booked us without being on any of our lists' },
  { key: 'referral',  label: 'Referral',     color: '#e11d48', hint: 'Someone sent them to us (said so on the booking form, or set on the card)' },
  { key: 'reactivation', label: 'Reactivation', color: '#0d9488', hint: 'A former client we went back to' },
  { key: 'other',     label: 'Other',        color: '#7c3aed', hint: 'Any other inbound booking' },
];

/** by_channel ({ email: [{ day, qualified, … }], … }) → one row per day with each channel's count of `metric`. */
export function channelDayRows(byChannel, metric) {
  const days = new Map();
  for (const s of CHANNEL_SERIES) {
    for (const r of (byChannel && byChannel[s.key]) || []) {
      if (!days.has(r.day)) days.set(r.day, { day: r.day, ...Object.fromEntries(CHANNEL_SERIES.map(c => [c.key, 0])) });
      days.get(r.day)[s.key] = r[metric] || 0;
    }
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Each channel's total over the groups and its share of all of them, biggest first; channels with none left out. */
export function channelShares(groups) {
  const rows = CHANNEL_SERIES.map(s => ({ ...s, total: groups.reduce((n, g) => n + (g[s.key] || 0), 0) })).filter(s => s.total > 0);
  const all = rows.reduce((n, s) => n + s.total, 0);
  return rows.map(s => ({ ...s, share: all ? s.total / all : 0 })).sort((a, b) => b.total - a.total);
}

/** The donut: each channel's share of the stage, the total in the middle, a legend with counts and percentages. */
export function donutHtml(shares, stageLabel) {
  const all = shares.reduce((n, s) => n + s.total, 0);
  const R = 70, r = 44, C = 90;
  const arc = (a0, a1) => {
    const p = (a, rad) => `${(C + rad * Math.sin(a)).toFixed(2)},${(C - rad * Math.cos(a)).toFixed(2)}`;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    return `M${p(a0, R)} A${R},${R} 0 ${big} 1 ${p(a1, R)} L${p(a1, r)} A${r},${r} 0 ${big} 0 ${p(a0, r)} Z`;
  };
  let a = 0, paths = '';
  for (const s of shares) {
    const sweep = s.share * 2 * Math.PI;
    // Hover names the slice, its count and its share (Aidan, 2026-12-03): funnelMixHover below.
    const hover = `class="funnel-mix-slice" data-key="${s.key}" style="cursor:pointer;transition:opacity .12s" onmousemove="funnelMixHover(event,'${s.key}')" onmouseleave="funnelMixLeave()"`;
    paths += shares.length === 1
      ? `<circle ${hover} cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${s.color}" stroke-width="${R - r}"/>`
      : `<path ${hover} d="${arc(a, a + sweep)}" fill="${s.color}" stroke="#fff" stroke-width="1.5"/>`;
    a += sweep;
  }
  _shares = shares; _stage = stageLabel;
  if (!all) paths = `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="#eef0f3" stroke-width="${R - r}"/>`;
  const legend = shares.map(s => `<div class="funnel-mix-slice" data-key="${s.key}" onmousemove="funnelMixHover(event,'${s.key}')" onmouseleave="funnelMixLeave()" style="cursor:default;display:grid;grid-template-columns:10px 1fr auto auto;gap:6px;align-items:center;font-size:12px;color:#374151" title="${s.hint}">
      <span style="width:9px;height:9px;border-radius:50%;background:${s.color}"></span><span>${s.label}</span>
      <span style="font-weight:700;color:#1f2937;font-variant-numeric:tabular-nums;text-align:right">${s.total}</span>
      <span style="color:#6b7280;font-variant-numeric:tabular-nums;text-align:right;min-width:34px">${Math.round(s.share * 100)}%</span></div>`).join('');
  return `<div id="funnel-mix" style="position:relative;display:flex;flex-direction:column;align-items:center;gap:8px">
    <div id="funnel-mix-tip" style="display:none;position:absolute;pointer-events:none;background:#fff;border:1px solid var(--border);border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.12);padding:7px 10px;font-size:12px;white-space:nowrap;z-index:6"></div>
    <svg viewBox="0 0 180 180" style="width:170px;height:170px">${paths}
      <text x="${C}" y="${C + 2}" text-anchor="middle" font-size="24" font-weight="800" fill="#1e1b4b">${all}</text>
      <text x="${C}" y="${C + 18}" text-anchor="middle" font-size="10" fill="#9ca3af">${all ? 'share by channel' : 'none in range'}</text></svg>
    <div style="display:flex;flex-direction:column;gap:3px;width:100%" aria-label="${stageLabel} by channel">${legend}</div></div>`;
}

// ── Hover: the slice (or its legend row) under the mouse lights up, the others dim, a tooltip names it ──
let _shares = [], _stage = '';
if (typeof window !== 'undefined') {
  window.funnelMixHover = (ev, key) => {
    const s = _shares.find(x => x.key === key), wrap = document.getElementById('funnel-mix'), tip = document.getElementById('funnel-mix-tip');
    if (!s || !wrap || !tip) return;
    wrap.querySelectorAll('.funnel-mix-slice').forEach(el => { el.style.opacity = el.dataset.key === key ? '1' : '0.35'; });
    tip.innerHTML = `<div style="display:flex;align-items:center;gap:6px;font-weight:700;color:#1f2937"><span style="width:9px;height:9px;border-radius:50%;background:${s.color}"></span>${s.label}</div>
      <div style="margin-top:3px;color:#374151"><b style="font-size:15px;color:#1e1b4b">${(s.share * 100).toFixed(1)}%</b> of ${_stage.toLowerCase()}</div>
      <div style="color:#6b7280">${s.total} of ${_shares.reduce((n, x) => n + x.total, 0)}</div>`;
    const b = wrap.getBoundingClientRect();
    tip.style.display = '';
    tip.style.left = `${Math.min(ev.clientX - b.left + 12, b.width - 40)}px`;
    tip.style.top = `${ev.clientY - b.top + 12}px`;
  };
  window.funnelMixLeave = () => {
    document.querySelectorAll('#funnel-mix .funnel-mix-slice').forEach(el => { el.style.opacity = '1'; });
    const tip = document.getElementById('funnel-mix-tip'); if (tip) tip.style.display = 'none';
  };
}
