// Order pricing — mirrors dist_adj_amount / dist_order_lines / dist_order_save in
// function_distributor_app_api.php. The server recalculates everything; this is the
// live preview while booking, so keep both in sync.
//
//   line:   gross = qty × price; discount = fixed off the line or % of gross (≤ gross)
//           'net': value is the discounted unit price agreed with the shop. It
//           replaces the price (gross = qty × net price, no line discount) and is
//           sent as net_price; the server keeps the catalogue price in list_price
//   order:  subtotal = Σ line totals
//           discount = fixed or % of subtotal (≤ subtotal)
//           taxable  = subtotal − discount
//           tax      = fixed or % of taxable;  service = fixed or % of taxable
//           total    = taxable + tax + service

export const toNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
};

// Half-up to cents, identical to dist_money() on the server: the nudge makes
// 833.325 (stored as 833.32499…) round to 833.33
const round2 = (n) => (n < 0 ? -1 : 1) * Math.round(Math.abs(n) * 100 + 1e-6) / 100;

export function adjAmount(base, type, value, cap = false) {
  const v = Math.max(0, round2(toNum(value)));
  let amount = type === 'percent' ? (base * Math.min(v, cap ? 100 : 1000)) / 100 : v;
  if (cap) amount = Math.min(amount, base);
  return round2(amount);
}

const hasNet = (l) => l.discount_type === 'net' && String(l.discount_value ?? '').trim() !== '';

// Unit price the line is charged at: the discounted price in 'net' mode, else the list price
export function unitPrice(l) {
  return hasNet(l) ? Math.min(toNum(l.price), Math.max(0, round2(toNum(l.discount_value)))) : toNum(l.price);
}

export function lineTotals(l) {
  const gross = round2(unitPrice(l) * toNum(l.qty));
  const discount = l.discount_type === 'net' ? 0 : adjAmount(gross, l.discount_type, l.discount_value, true);
  // saved: what the discounted price takes off the list price (shown while booking only)
  const saved = hasNet(l) ? round2(Math.max(0, round2(toNum(l.price) * toNum(l.qty)) - gross)) : 0;
  return { gross, discount, total: round2(gross - discount), saved };
}

// Discount fields of a line as the server takes them
export function lineDiscountForServer(l) {
  if (l.discount_type === 'net') {
    return hasNet(l)
      ? { net_price: toNum(l.discount_value), discount_type: 'fixed', discount_value: 0 }
      : { discount_type: 'fixed', discount_value: 0 };
  }
  return { discount_type: l.discount_type, discount_value: toNum(l.discount_value) };
}

// order: { lines, discount_type, discount_value, tax_type, tax_value, service_type, service_value }
export function orderTotals(o) {
  let subtotal = 0;
  let itemsDiscount = 0;
  for (const l of o.lines) {
    const t = lineTotals(l);
    subtotal += t.total;
    itemsDiscount += t.discount;
  }
  subtotal = round2(subtotal);
  const discount = adjAmount(subtotal, o.discount_type, o.discount_value, true);
  const taxable = round2(subtotal - discount);
  const tax = adjAmount(taxable, o.tax_type, o.tax_value);
  const service = adjAmount(taxable, o.service_type, o.service_value);
  return {
    subtotal, itemsDiscount: round2(itemsDiscount), discount, taxable, tax, service,
    total: round2(taxable + tax + service),
  };
}

// Purchase invoice — mirrors dist_purchase_totals() on the server:
//   gross = Σ qty × distributor rate; sales tax = gross × ST%; W.H tax = gross × WHT%
//   compensation = fixed (≤ amount after tax) or % of gross
//   total = gross + sales tax + W.H tax − compensation − freight (freight we paid is deducted)
export function purchaseTotals({ lines, comp_type, comp_value, st_percent, wht_percent, freight }) {
  const gross = round2(lines.reduce((a, l) => a + round2(toNum(l.qty) * toNum(l.rate)), 0));
  const st = round2((gross * toNum(st_percent)) / 100);
  const wht = round2((gross * toNum(wht_percent)) / 100);
  const afterTax = round2(gross + st + wht);
  const comp = comp_type === 'percent'
    ? adjAmount(gross, 'percent', comp_value, true)
    : round2(Math.min(Math.max(0, toNum(comp_value)), afterTax));
  const beforeFreight = round2(afterTax - comp);
  const fr = round2(toNum(freight));
  return { gross, st, wht, afterTax, comp, beforeFreight, freight: fr, total: round2(beforeFreight - fr) };
}

// "10%" or "Rs 50" for showing a saved adjustment
export function adjLabel(type, value, money) {
  return type === 'percent' ? `${toNum(value)}%` : money(value);
}
