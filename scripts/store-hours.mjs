// Closing-time statistics per chain, computed from locations.json (the chains' own store locators, via the open
// All The Places dataset; see build-locations.mjs). Used by the late-night guide and the chain pages.
// "Weeknight" is Wednesday's hours; "weekend" is the later of Friday and Saturday.
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

// One opening_hours string -> closing time per day in minutes after midnight (1440 = midnight, more = after midnight).
export function closingTimes(h) {
  h = String(h || "").trim();
  if (h === "24/7") return DAYS.map(() => 2880);
  const out = DAYS.map(() => null);
  let read = false;
  for (const part of h.split(";").map(s => s.trim()).filter(Boolean)) {
    const m = part.match(/^([A-Za-z,\- ]+?)\s+(.+)$/);
    if (!m) return null;
    const days = [];
    for (const seg of m[1].replace(/\s/g, "").split(",")) {
      const [a, b] = seg.split("-");
      const i = DAYS.indexOf(a), j = b ? DAYS.indexOf(b) : i;
      if (i < 0 || j < 0) return null;
      for (let k = i; ; k = (k + 1) % 7) { days.push(k); if (k === j) break; }
    }
    if (/^(closed|off)$/i.test(m[2])) { days.forEach(d => { out[d] = null; }); read = true; continue; }
    let close = -1;
    for (const r of m[2].split(",")) {
      const t = r.trim().match(/^(\d\d?):(\d\d)-(\d\d?):(\d\d)$/);
      if (!t) return null;
      const open = +t[1] * 60 + +t[2];
      let c = +t[3] * 60 + +t[4];
      if (c <= open) c += 1440;
      close = Math.max(close, c);
    }
    days.forEach(d => { out[d] = close; });
    read = true;
  }
  return read ? out : null;
}

export const clock = min => {
  const m = min % 1440, h = Math.floor(m / 60), mm = m % 60;
  if (m === 0) return "midnight";
  return `${h % 12 || 12}${mm ? ":" + String(mm).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`;
};

// { stores, past10, past11, midnight, weekendPast10, usualClose, usualShare } in whole percent, or null under 20 stores.
export function hoursFor(locations, key) {
  const b = locations && locations.b && locations.b[key];
  if (!b) return null;
  let n = 0, past10 = 0, past11 = 0, midnight = 0, weekendPast10 = 0;
  const closes = new Map();
  for (let i = 0; i < b.p.length; i += 3) {
    const c = b.p[i + 2] >= 0 ? closingTimes(b.h[b.p[i + 2]]) : null;
    if (!c) continue;
    n++;
    const wk = c[2] ?? 0, we = Math.max(c[4] ?? 0, c[5] ?? 0);
    if (wk > 1320) past10++;
    if (wk > 1380) past11++;
    if (wk >= 1440) midnight++;
    if (we > 1320) weekendPast10++;
    if (wk) closes.set(wk, (closes.get(wk) || 0) + 1);
  }
  if (n < 20 || !closes.size) return null;
  const [usualClose, count] = [...closes].sort((x, y) => y[1] - x[1])[0];
  const pct = x => Math.round(100 * x / n);
  return { stores: n, past10: pct(past10), past11: pct(past11), midnight: pct(midnight), weekendPast10: pct(weekendPast10), usualClose, usualShare: pct(count) };
}
