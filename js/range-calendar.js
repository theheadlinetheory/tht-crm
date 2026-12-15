// ═══════════════════════════════════════════════════════════
// RANGE CALENDAR — pick any stretch of days: first click the start, second the end.
// One calendar for the Sales pipeline period bar and the per-day chart (Aidan, 2026-12-15).
// The caller owns the state `pick` { month 'YYYY-MM', start, end } and exposes
// window[fn + 'Nav'](months), window[fn + 'Day'](ymd) and window[fn + 'Toggle']().
// ═══════════════════════════════════════════════════════════
import { esc } from './utils.js?v=20261215114743';
import { rangeLabel, rangeDays, todayYmdLA } from './funnel-period.js?v=20261215114743';

export function rangeCalendar({ id, pick, cur = null, fn, min = null, align = 'left' }) {
  const today = todayYmdLA();
  const selFrom = pick.start || (cur && cur.from) || null, selTo = pick.end || (pick.start ? null : (cur && cur.to)) || null;
  const [y, m] = pick.month.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const M = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const nDays = selFrom && selTo ? rangeDays({ from: selFrom, to: selTo }) : selFrom ? 1 : 0;
  const nav = (fn, dis, glyph) => `<button onclick="${fn}" ${dis ? 'disabled' : ''} style="width:28px;height:28px;border:none;border-radius:50%;background:${dis ? 'transparent' : '#f3f4f6'};color:#6b7280;font-size:16px;cursor:${dis ? 'default' : 'pointer'};opacity:${dis ? .3 : 1}">${glyph}</button>`;
  const monthKey = `${y}-${String(m).padStart(2, '0')}`;
  let cells = '';
  for (let i = 0; i < dow; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const ymd = `${monthKey}-${String(d).padStart(2, '0')}`;
    const future = ymd > today || (!!min && ymd < min), isStart = ymd === selFrom, isEnd = ymd === selTo;
    const span = selFrom && selTo && selFrom !== selTo, inRange = span && ymd > selFrom && ymd < selTo;
    const band = inRange || (span && (isStart || isEnd));
    const radius = !span ? '0' : (isStart ? '18px 0 0 18px' : isEnd ? '0 18px 18px 0' : '0');
    cells += `<div style="height:36px;display:flex;align-items:center;justify-content:center;background:${band ? '#e0dcff' : 'transparent'};border-radius:${radius}">
      <button onclick="${fn}Day('${ymd}')" ${future ? 'disabled' : ''} style="width:34px;height:34px;border:none;border-radius:50%;cursor:${future ? 'default' : 'pointer'};font-size:13px;font-family:var(--font);background:${(isStart || isEnd) ? '#6b5cf6' : 'transparent'};color:${(isStart || isEnd) ? '#fff' : future ? '#d1d5db' : '#1f2937'};font-weight:${(isStart || isEnd) ? 700 : 400}">${d}</button></div>`;
  }
  return `<div id="${id}" style="position:absolute;top:calc(100% + 6px);${align}:0;z-index:50;width:330px;background:#fff;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.18);overflow:hidden;border:1px solid var(--border)">
    <div style="background:#6b5cf6;color:#fff;padding:14px 18px">
      <div style="font-size:12px;opacity:.85">${selFrom ? esc(rangeLabel({ from: selFrom, to: selTo || selFrom })) : 'Pick a start day'}</div>
      <div style="font-size:22px;font-weight:700;margin-top:2px">${nDays ? nDays + (nDays === 1 ? ' day' : ' days') : (selFrom ? 'now the end day' : 'Any stretch of days')}</div>
    </div>
    <div style="padding:10px 12px 12px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <div style="display:flex;align-items:center;gap:4px">${nav(`${fn}Nav(-1)`, false, '‹')}<span style="font-size:14px;font-weight:600;min-width:96px;text-align:center">${M[m - 1]}</span>${nav(`${fn}Nav(1)`, monthKey >= today.slice(0, 7), '›')}</div>
        <div style="display:flex;align-items:center;gap:4px">${nav(`${fn}Nav(-12)`, false, '‹')}<span style="font-size:14px;font-weight:600">${y}</span>${nav(`${fn}Nav(12)`, String(y + 1) > today.slice(0, 4), '›')}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(7,1fr);font-size:11px;color:#9ca3af;text-align:center;margin-bottom:2px">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => `<div>${d}</div>`).join('')}</div>
      <div style="display:grid;grid-template-columns:repeat(7,1fr)">${cells}</div>
      <div style="display:flex;justify-content:flex-end;margin-top:6px"><button onclick="${fn}Toggle()" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;background:var(--card);font-size:11px;cursor:pointer">Close</button></div>
    </div></div>`;
}
