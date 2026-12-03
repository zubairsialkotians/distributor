// Money, quantities and date ranges shared by every screen

let currency = 'Rs';
export function setCurrency(c) { currency = c || 'Rs'; }
export function currencySymbol() { return currency; }

export function money(v) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}${currency} ${s}`;
}

export function qty(v) {
  const n = Number(v) || 0;
  return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

const pad = (n) => String(n).padStart(2, '0');
export function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "2026-11-13 14:05:00" → "13 Nov 2026, 2:05 PM"; date-only strings drop the time
export function niceDate(s, withTime = true) {
  if (!s) return '';
  const [d, t] = String(s).split(' ');
  const [y, m, day] = d.split('-').map(Number);
  let out = `${day} ${MONTHS[(m || 1) - 1]} ${y}`;
  if (withTime && t) {
    const [h, min] = t.split(':').map(Number);
    out += `, ${((h + 11) % 12) + 1}:${pad(min)} ${h >= 12 ? 'PM' : 'AM'}`;
  }
  return out;
}

export function isYmd(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s).getTime());
}

export const RANGE_PRESETS = ['today', 'yesterday', 'week', 'month', 'last_month', 'year', 'all'];

export const RANGE_LABELS = {
  today: 'Today', yesterday: 'Yesterday', week: 'Last 7 days', month: 'This month',
  last_month: 'Last month', year: 'This year', all: 'All time', custom: 'Custom',
};

// → { key, from, to } with from/to as YYYY-MM-DD ('' = open)
export function rangeFor(key, custom = {}) {
  const now = new Date();
  const today = ymd(now);
  const back = (days) => { const d = new Date(now); d.setDate(d.getDate() - days); return ymd(d); };
  switch (key) {
    case 'today': return { key, from: today, to: today };
    case 'yesterday': return { key, from: back(1), to: back(1) };
    case 'week': return { key, from: back(6), to: today };
    case 'month': return { key, from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
    case 'last_month': return {
      key,
      from: ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: ymd(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
    case 'year': return { key, from: `${now.getFullYear()}-01-01`, to: today };
    case 'custom': return { key, from: custom.from || '', to: custom.to || '' };
    default: return { key: 'all', from: '', to: '' };
  }
}

export function rangeLabel(r) {
  if (r.key !== 'custom') return RANGE_LABELS[r.key];
  if (r.from && r.to) return `${niceDate(r.from, false)} – ${niceDate(r.to, false)}`;
  return 'Custom';
}

export const ROLE_LABELS = {
  distributor_superadmin: 'Head Office',
  distributor_branch_admin: 'Branch Admin',
  distributor_supplier: 'Order booker',
};

// Route days: 1 = Monday … 7 = Sunday (same numbering as the server)
export const WEEKDAYS = [
  { value: 1, short: 'Mon', label: 'Monday' },
  { value: 2, short: 'Tue', label: 'Tuesday' },
  { value: 3, short: 'Wed', label: 'Wednesday' },
  { value: 4, short: 'Thu', label: 'Thursday' },
  { value: 5, short: 'Fri', label: 'Friday' },
  { value: 6, short: 'Sat', label: 'Saturday' },
  { value: 7, short: 'Sun', label: 'Sunday' },
];

export function weekdayOf(d = new Date()) {
  return ((d.getDay() + 6) % 7) + 1;
}

// "Monday", or "5 Dec 2026 (Sat)" for a dated route
export function routeWhen(r) {
  if (r.kind !== 'dated') return r.weekday_name || WEEKDAYS[r.weekday - 1]?.label || '';
  const [y, m, d] = String(r.route_date).split('-').map(Number);
  const wd = WEEKDAYS[weekdayOf(new Date(y, m - 1, d)) - 1]?.short;
  return `${niceDate(r.route_date, false)} (${wd})`;
}
