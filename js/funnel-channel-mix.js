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
    paths += shares.length === 1
      ? `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${s.color}" stroke-width="${R - r}"><title>${s.label}: ${s.total}</title></circle>`
      : `<path d="${arc(a, a + sweep)}" fill="${s.color}" stroke="#fff" stroke-width="1.5"><title>${s.label}: ${s.total} (${Math.round(s.share * 100)}%)</title></path>`;
    a += sweep;
  }
  if (!all) paths = `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="#eef0f3" stroke-width="${R - r}"/>`;
  const legend = shares.map(s => `<div style="display:grid;grid-template-columns:10px 1fr auto auto;gap:6px;align-items:center;font-size:12px;color:#374151" title="${s.hint}">
      <span style="width:9px;height:9px;border-radius:50%;background:${s.color}"></span><span>${s.label}</span>
      <span style="font-weight:700;color:#1f2937;font-variant-numeric:tabular-nums;text-align:right">${s.total}</span>
      <span style="color:#6b7280;font-variant-numeric:tabular-nums;text-align:right;min-width:34px">${Math.round(s.share * 100)}%</span></div>`).join('');
  return `<div style="display:flex;flex-direction:column;align-items:center;gap:8px">
    <svg viewBox="0 0 180 180" style="width:170px;height:170px">${paths}
      <text x="${C}" y="${C + 2}" text-anchor="middle" font-size="24" font-weight="800" fill="#1e1b4b">${all}</text>
      <text x="${C}" y="${C + 18}" text-anchor="middle" font-size="10" fill="#9ca3af">${all ? 'share by channel' : 'none in range'}</text></svg>
    <div style="display:flex;flex-direction:column;gap:3px;width:100%" aria-label="${stageLabel} by channel">${legend}</div></div>`;
}
