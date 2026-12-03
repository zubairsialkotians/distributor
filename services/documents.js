import { money, qty, niceDate, currencySymbol } from './format';

/*
  Printable documents (bill, order sheet, expenses, vendor statement, shop list, damaged stock, attendance) as one plain "model".
  The same model is drawn twice:
    components/DocView.js  → on screen, and captured as the shared image
    docHtml() below        → the shared PDF (expo-print)
  so the image and the PDF always show the same thing.

  model = {
    title, stamp?,                       // stamp: big red word, e.g. CANCELLED
    company: { name, logo_url, support_phone, bill_caption },
    from: [lines],                       // branch name / address / phone
    meta: [[label, value]],              // bill no, date …
    party?: { heading, lines: [first line is bold] },
    summary?: [[label, value]],          // boxes under the header (order sheet)
    blocks: [{ heading?, sub?, columns: [{ label, w, align }], rows: [{ cells, bold? }], foot?: [label, value] }],
    totals?: [{ label, value, bold?, big?, tone? }],
    notes?: [text],
  }
  A cell is a string or { text, sub }.
*/

// Plain number for table cells (the currency is in the column header)
export const num = (v) => (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');

const companyOf = (c = {}) => ({
  name: c.name || '', logo_url: c.logo_url || '', support_phone: c.support_phone || '', bill_caption: c.bill_caption || '',
});

export function buildBill(o, company, { showBalance = true } = {}) {
  const cancelled = o.status === 'cancelled';
  const items = o.items || [];
  const hasDisc = items.some((it) => it.discount_amount > 0);
  const cur = currencySymbol();

  const columns = [
    { label: '#', w: 0.5 },
    { label: 'Item', w: 3.2 },
    { label: 'Qty', w: 1.3, align: 'right' },
    { label: 'Rate', w: 1.3, align: 'right' },
    ...(hasDisc ? [{ label: 'Disc', w: 1.1, align: 'right' }] : []),
    { label: `Amount (${cur})`, w: 1.7, align: 'right' },
  ];
  const rows = items.map((it, i) => ({
    cells: [
      String(i + 1),
      { text: it.name, sub: it.discount_amount > 0 && it.discount_type === 'percent' ? `${num(it.discount_value)}% off` : '' },
      `${qty(it.qty)} ${it.unit || ''}`.trim(),
      num(it.price),
      ...(hasDisc ? [it.discount_amount > 0 ? `-${num(it.discount_amount)}` : '—'] : []),
      num(it.line_total),
    ],
  }));

  const pct = (type, value) => (type === 'percent' ? ` (${num(value)}%)` : '');
  const totals = [];
  if (o.items_discount > 0) {
    totals.push({ label: 'Items total', value: money(o.subtotal + o.items_discount) });
    totals.push({ label: 'Item discounts', value: `-${money(o.items_discount)}`, tone: 'good' });
  }
  totals.push({ label: 'Subtotal', value: money(o.subtotal) });
  if (o.discount > 0) totals.push({ label: `Discount${pct(o.discount_type, o.discount_value)}`, value: `-${money(o.discount)}`, tone: 'good' });
  if (o.tax_amount > 0) totals.push({ label: `Tax${pct(o.tax_type, o.tax_value)}`, value: `+${money(o.tax_amount)}` });
  if (o.service_amount > 0) totals.push({ label: `Service charges${pct(o.service_type, o.service_value)}`, value: `+${money(o.service_amount)}` });
  totals.push({ label: 'Total', value: money(o.total), bold: true, big: true });

  if (!cancelled) {
    const paid = o.paid || 0;
    const due = o.due ?? o.total;
    if (paid > 0) {
      totals.push({ label: 'Paid', value: money(paid), tone: 'good' });
      totals.push({ label: due >= 0 ? 'Due on this bill' : 'Paid extra', value: money(Math.abs(due)), bold: true, tone: due > 0 ? 'bad' : 'good' });
    }
    if (showBalance && o.shop_balance != null) {
      // While pending, the shop balance doesn't include this bill yet; after confirming it does
      const after = o.status === 'pending' ? o.shop_balance + due : o.shop_balance;
      const before = after - due;
      if (Math.abs(before) >= 0.005) {
        totals.push({ label: 'Previous balance', value: money(before), divider: true });
        totals.push({ label: 'Total balance', value: money(after), bold: true, tone: after > 0 ? 'bad' : 'good' });
      }
    }
  }

  return {
    title: 'BILL',
    stamp: cancelled ? 'CANCELLED' : '',
    company: companyOf(company),
    from: [o.branch_name, o.branch_location, o.branch_phone ? `Ph: ${o.branch_phone}` : ''].filter(Boolean),
    meta: [
      ['Bill no', o.order_no],
      ['Date', niceDate(o.created_at)],
      ['Status', cap(o.status)],
      ...(o.supplier_name ? [['Booked by', o.supplier_name]] : []),
    ],
    party: {
      heading: 'Bill to',
      lines: [o.shop_name, [o.shop_area, o.shop_address].filter(Boolean).join(', '), o.shop_phone ? `Ph: ${o.shop_phone}` : ''].filter(Boolean),
    },
    blocks: [{ columns, rows }],
    totals,
    notes: [o.note ? `Note: ${o.note}` : '', cancelled && o.cancel_reason ? `Cancelled: ${o.cancel_reason}` : ''].filter(Boolean),
  };
}

const GROUP_HEAD = { shop: 'Shop', supplier: 'Order booker', item: 'Item', category: 'Category', day: 'Date', branch: 'Branch' };

/*
  data:  /order-sheet response for the chosen group (all=1 for orders)
  items: /order-sheet group=item (only for the orders view: the item totals at the end)
  labels: { period, branch, status, supplier, shop, category, item }
*/
export function buildOrderSheet({ data, items, group, labels, company, showSupplier, showBranch }) {
  const cur = currencySymbol();
  const sum = data.summary || {};
  const amountCol = { label: `Amount (${cur})`, w: 1.7, align: 'right' };

  const totalsBlock = (rows, head) => ({
    heading: head === 'Item' && group === 'orders' ? 'Item totals' : undefined,
    columns: [
      { label: head, w: 3.2 },
      { label: 'Orders', w: 1, align: 'right' },
      ...(head !== 'Shop' ? [{ label: 'Shops', w: 1, align: 'right' }] : []),
      { label: 'Qty', w: 1.4, align: 'right' },
      amountCol,
    ],
    rows: rows.map((r) => ({
      cells: [
        { text: head === 'Date' ? niceDate(r.label, false) : r.label, sub: r.sub || '' },
        String(r.orders),
        ...(head !== 'Shop' ? [String(r.shops)] : []),
        r.qty != null ? `${qty(r.qty)} ${r.unit || ''}`.trim() : '—',
        num(r.amount),
      ],
    })),
    foot: ['Total', num(rows.reduce((a, r) => a + (Number(r.amount) || 0), 0))],
  });

  let blocks;
  if (group === 'orders') {
    blocks = (data.orders || []).map((o) => {
      const hasDisc = o.lines.some((l) => l.discount_amount > 0);
      return {
        heading: o.shop_name,
        sub: [o.order_no, niceDate(o.created_at), showSupplier ? o.supplier_name : '', showBranch ? o.branch_name : '', o.shop_area, cap(o.status)]
          .filter(Boolean).join(' · '),
        columns: [
          { label: 'Item', w: 3.2 },
          { label: 'Qty', w: 1.3, align: 'right' },
          { label: 'Rate', w: 1.3, align: 'right' },
          ...(hasDisc ? [{ label: 'Disc', w: 1.1, align: 'right' }] : []),
          amountCol,
        ],
        rows: o.lines.map((l) => ({
          cells: [
            { text: l.name, sub: l.category_name || '' },
            `${qty(l.qty)} ${l.unit || ''}`.trim(),
            num(l.price),
            ...(hasDisc ? [l.discount_amount > 0 ? `-${num(l.discount_amount)}` : '—'] : []),
            num(l.line_total),
          ],
        })),
        foot: [o.order_total !== o.amount ? `Items (order total ${num(o.order_total)})` : 'Items', num(o.amount)],
      };
    });
    if (items?.rows?.length) blocks.push(totalsBlock(items.rows, 'Item'));
  } else {
    blocks = [totalsBlock(data.rows || [], GROUP_HEAD[group] || 'Name')];
  }

  const filters = [
    ['Booked by', labels.bookedBy], ['Order booker', labels.supplier], ['Shop', labels.shop], ['Category', labels.category], ['Item', labels.item],
  ].filter(([, v]) => v);

  return {
    title: 'ORDER SHEET',
    company: companyOf(company),
    from: [labels.branch].filter(Boolean),
    meta: [
      ['Period', labels.period],
      ['Status', labels.status],
      ...filters,
      ['Printed', niceDate(nowStamp())],
    ],
    summary: [
      ['Orders', String(sum.orders || 0)],
      ['Shops', String(sum.shops || 0)],
      ...(labels.item ? [['Quantity', `${qty(sum.qty)} ${labels.unit || ''}`.trim()]] : []),
      ...(sum.discount > 0 ? [['Item discounts', money(sum.discount)]] : []),
      ['Ordered amount', money(sum.amount)],
    ],
    blocks,
    notes: [
      'Amounts are item totals after item discounts, by booking date. Order discount, tax and service charges are in each order total.',
      ...(group === 'orders' && data.has_more ? ['Only the latest 1000 orders are listed. Narrow the dates to see the rest.'] : []),
    ],
  };
}

/*
  Expenses for the filters chosen on the Expenses screen.
  expenses: every matching expense (all pages), newest first
  labels:   { period, branch, category }
*/
export function buildExpenses({ expenses, total, labels, company, showBranch }) {
  const cur = currencySymbol();
  const amountCol = { label: `Amount (${cur})`, w: 1.6, align: 'right' };

  // Totals per category, biggest first (skipped when one category is filtered)
  const byCat = {};
  expenses.forEach((e) => {
    const k = e.category || 'General';
    byCat[k] = byCat[k] || { count: 0, amount: 0 };
    byCat[k].count += 1;
    byCat[k].amount += Number(e.amount) || 0;
  });
  const cats = Object.entries(byCat).sort((a, b) => b[1].amount - a[1].amount);

  const blocks = [];
  if (!labels.category && cats.length > 1) {
    blocks.push({
      heading: 'By category',
      columns: [{ label: 'Category', w: 3.2 }, { label: 'Entries', w: 1, align: 'right' }, amountCol],
      rows: cats.map(([k, v]) => ({ cells: [k, String(v.count), num(v.amount)] })),
      foot: ['Total', num(total)],
    });
  }
  blocks.push({
    heading: blocks.length ? 'Details' : undefined,
    columns: [
      { label: 'Date', w: 1.4 },
      { label: 'Category', w: 3 },
      { label: 'Added by', w: 1.8 },
      amountCol,
    ],
    rows: expenses.map((e) => ({
      cells: [
        niceDate(e.expense_date, false),
        { text: e.category || 'General', sub: e.note || '' },
        { text: e.user_name || '', sub: showBranch ? e.branch_name || '' : '' },
        num(e.amount),
      ],
    })),
    foot: ['Total', num(total)],
  });

  return {
    title: 'EXPENSES',
    company: companyOf(company),
    from: [labels.branch].filter(Boolean),
    meta: [
      ['Period', labels.period],
      ...(labels.category ? [['Category', labels.category]] : []),
      ['Printed', niceDate(nowStamp())],
    ],
    summary: [
      ['Entries', String(expenses.length)],
      ...(!labels.category ? [['Categories', String(cats.length)]] : []),
      ['Total expenses', money(total)],
    ],
    blocks,
    notes: expenses.length ? [] : ['No expenses for these filters.'],
  };
}

/*
  Vendor credit history for a period and type, as shown on the vendor page and printed.
    entries: /vendors/ledger entries (newest first, each with its running balance)
    range:   { from, to } ('' = open)     type: all | purchase | payment
    invoice: text in the invoice number: those invoices and the payments made with them
  → { rows (oldest first), broughtForward, purchased, paid, closing, running }
  running: false when rows are a subset (type or invoice), so a running balance would mislead
  The balance before the period is brought forward; opening balances from the old
  software count as purchases (or payments when they're an advance).
*/
export function vendorStatement(entries, range, type = 'all', invoice = '') {
  const day = (e) => String(e.date).slice(0, 10);
  const inRange = (e) => (!range.from || day(e) >= range.from) && (!range.to || day(e) <= range.to);
  const before = entries.filter((e) => range.from && day(e) < range.from);
  const broughtForward = before.length ? Number(before[0].balance) : 0;
  const inPeriod = entries.filter(inRange);
  // Opening balances count as purchases (or payments when an advance); damage out as payments
  const kind = (e) => (e.type === 'opening' ? (e.debit ? 'purchase' : 'payment') : e.type === 'damage' ? 'payment' : e.type);
  const q = String(invoice || '').trim().toLowerCase();
  const invoiceIds = q ? new Set(entries.filter((e) => e.type === 'purchase' && String(e.ref).toLowerCase().includes(q)).map((e) => e.id)) : null;
  const matches = (e) => !invoiceIds || (e.type === 'purchase' ? invoiceIds.has(e.id) : e.type === 'payment' && invoiceIds.has(e.purchase_id));
  const rows = inPeriod.filter((e) => (type === 'all' || kind(e) === type) && matches(e)).slice().reverse();
  const counted = invoiceIds ? rows : inPeriod;
  const purchased = counted.reduce((a, e) => a + (Number(e.debit) || 0), 0);
  const paid = counted.reduce((a, e) => a + (Number(e.credit) || 0), 0);
  return { rows, broughtForward, purchased, paid, closing: broughtForward + purchased - paid, running: type === 'all' && !invoiceIds };
}

const TYPE_LABEL = { all: 'Purchases & payments', purchase: 'Purchases only', payment: 'Payments only' };

// Quantities added up per unit: [{ qty, unit }] → "12 ctn · 5 pcs"
function qtyByUnit(lines) {
  const by = {};
  lines.forEach((l) => { const u = l.unit || ''; by[u] = (by[u] || 0) + (Number(l.qty) || 0); });
  return Object.entries(by).map(([u, q]) => `${qty(q)} ${u}`.trim()).join(' · ');
}

/*
  Vendor statement. st: vendorStatement(); labels: { period, branch, from, invoice }; type as above.
  The running balance column shows only with both purchases and payments.
  Invoices show their quantity (per unit) in Details and, with showItems, a line per item
  under them (name, quantity and rate).
*/
export function buildVendorStatement({ vendor, st, labels, type, company, showBranch, showItems = true }) {
  const cur = currencySymbol();
  const withBal = st.running;
  const owe = (v) => (v < 0 ? `${money(-v)} advance` : money(v));
  const withQty = type !== 'payment';
  const rows = [];
  if (withBal && labels.from) {
    rows.push({ cells: [niceDate(labels.from, false), 'Balance brought forward', '', '', num(st.broughtForward)], bold: true });
  }
  st.rows.forEach((e) => {
    const title = e.type === 'purchase' ? `Invoice ${e.ref}`
      : e.type === 'opening' ? 'Opening balance'
        : e.type === 'damage' ? (e.settle === 'deduct' ? 'Damaged items returned · deducted' : `Damaged items returned · cash received ${num(e.amount)}`)
          : `Payment · ${e.ref}`;
    const lines = e.type === 'purchase' || e.type === 'damage' ? e.lines || [] : [];
    const sub = [
      withQty && lines.length ? `Qty ${qtyByUnit(lines)}` : '',
      e.type !== 'purchase' ? e.note : '', e.freight > 0 ? `freight ${num(e.freight)}` : '', showBranch ? e.branch_name : '', e.by,
    ].filter(Boolean).join(' · ');
    rows.push({
      cells: [
        niceDate(e.date, false),
        { text: title, sub },
        e.debit ? num(e.debit) : '',
        e.credit ? num(e.credit) : '',
        ...(withBal ? [num(e.balance)] : []),
      ],
    });
    // The invoice's items underneath: name, quantity and rate
    if (showItems && (withQty || e.type === 'damage')) {
      lines.forEach((l) => rows.push({
        cells: ['', { text: `   • ${l.name} · ${qty(l.qty)} ${l.unit || ''}`.trim(), sub: `     @ ${num(l.rate)} / ${l.unit || 'unit'}` }, '', '', ...(withBal ? [''] : [])],
      }));
    }
  });
  const allLines = withQty ? st.rows.flatMap((e) => (e.type === 'purchase' ? e.lines || [] : [])) : []; // purchased qty only

  const totals = [];
  if (withBal && labels.from) totals.push({ label: 'Brought forward', value: owe(st.broughtForward) });
  if (allLines.length) totals.push({ label: 'Quantity purchased', value: qtyByUnit(allLines) });
  if (type !== 'payment') totals.push({ label: 'Purchased', value: money(st.purchased) });
  if (type !== 'purchase') totals.push({ label: 'Paid', value: money(st.paid), tone: 'good' });
  if (withBal) {
    totals.push({ label: st.closing >= 0 ? 'Closing balance (we owe)' : 'Closing balance (advance)', value: money(Math.abs(st.closing)), bold: true, big: true, tone: st.closing > 0 ? 'bad' : 'good' });
  }

  return {
    title: 'VENDOR STATEMENT',
    company: companyOf(company),
    from: [labels.branch].filter(Boolean),
    meta: [
      ['Period', labels.period],
      ['Showing', TYPE_LABEL[type]],
      ...(labels.invoice ? [['Invoice', labels.invoice]] : []),
      ['Printed', niceDate(nowStamp())],
    ],
    party: {
      heading: 'Vendor',
      lines: [vendor.name, vendor.address, vendor.phone ? `Ph: ${vendor.phone}` : '', vendor.email].filter(Boolean),
    },
    blocks: [{
      columns: [
        { label: 'Date', w: 1.4 },
        { label: 'Details', w: 3.6 },
        { label: `Purchase (${cur})`, w: 1.6, align: 'right' },
        { label: `Paid (${cur})`, w: 1.5, align: 'right' },
        ...(withBal ? [{ label: 'Balance', w: 1.6, align: 'right' }] : []),
      ],
      rows,
    }],
    totals,
    notes: st.rows.length ? [] : ['Nothing recorded for these filters.'],
  };
}

/*
  Shop list for the filters chosen on the Shops screen.
  shops: /shops rows; labels: { branch, assigned, search }
  showBranch / showAssigned: add those columns (when not already filtered to one)
  showBalance: balance column and outstanding totals
*/
export function buildShopList({ shops, labels, company, showBranch, showAssigned: wantAssigned, showBalance = true }) {
  const cur = currencySymbol();
  // Older servers don't send who a shop is assigned to: leave the column out then
  const showAssigned = wantAssigned && shops.some((x) => x.supplier_id !== undefined);
  const owed = shops.reduce((a, x) => a + Math.max(0, Number(x.balance) || 0), 0);
  const owing = shops.filter((x) => Number(x.balance) >= 0.01).length;
  return {
    title: 'SHOP LIST',
    company: companyOf(company),
    from: [labels.branch].filter(Boolean),
    meta: [
      ['Assigned to', labels.assigned || 'All'],
      ...(labels.search ? [['Search', labels.search]] : []),
      ['Printed', niceDate(nowStamp())],
    ],
    summary: [
      ['Shops', String(shops.length)],
      ...(showBalance ? [['Shops with balance', String(owing)], ['Outstanding', money(owed)]] : []),
    ],
    blocks: [{
      columns: [
        { label: '#', w: 0.5 },
        { label: 'Shop', w: 2.6 },
        { label: 'Area / address', w: 2.6 },
        ...(showAssigned ? [{ label: 'Assigned to', w: 1.6 }] : []),
        ...(showBranch ? [{ label: 'Branch', w: 1.4 }] : []),
        ...(showBalance ? [{ label: `Balance (${cur})`, w: 1.6, align: 'right' }] : []),
      ],
      rows: shops.map((x, i) => ({
        cells: [
          String(i + 1),
          { text: x.name + (x.status !== 'active' ? ' (inactive)' : ''), sub: [x.owner_name, x.phone].filter(Boolean).join(' · ') },
          { text: x.area || '', sub: x.address || '' },
          ...(showAssigned ? [x.supplier_id ? x.supplier_name : 'Branch'] : []),
          ...(showBranch ? [x.branch_name || ''] : []),
          ...(showBalance ? [Number(x.balance) < 0 ? `${num(-x.balance)} adv` : num(x.balance)] : []),
        ],
      })),
      ...(showBalance ? { foot: ['Outstanding', num(owed)] } : {}),
    }],
    notes: shops.length ? [] : ['No shops for these filters.'],
  };
}

/*
  Damaged stock report for the filters chosen on the Damaged stock screen.
  damages: every matching entry (newest first); labels: { period, branch, status, place, supplier, item }
  showBranch: add the branch under "Where" (head office, all branches)
*/
const DAMAGE_STATUS = { damaged: 'Damaged', restored: 'Restored', disposed: 'Disposed', claimed: 'Damaged out' };
export function buildDamages({ damages, labels, company, showBranch }) {
  const cur = currencySymbol();
  const value = damages.reduce((a, d) => a + (Number(d.value) || 0), 0);

  // Totals per item, biggest value first
  const byItem = {};
  damages.forEach((d) => {
    const k = d.item_id;
    byItem[k] = byItem[k] || { name: d.item_name, lines: [], value: 0, n: 0 };
    byItem[k].lines.push({ qty: d.qty, unit: d.unit });
    byItem[k].value += Number(d.value) || 0;
    byItem[k].n += 1;
  });
  const items = Object.values(byItem).sort((a, b) => b.value - a.value);

  const blocks = [];
  if (items.length > 1) {
    blocks.push({
      heading: 'By item',
      columns: [{ label: 'Item', w: 3.2 }, { label: 'Entries', w: 1, align: 'right' }, { label: 'Qty', w: 1.6, align: 'right' }, { label: `Value (${cur})`, w: 1.6, align: 'right' }],
      rows: items.map((x) => ({ cells: [x.name, String(x.n), qtyByUnit(x.lines), num(x.value)] })),
      foot: ['Total', num(value)],
    });
  }
  blocks.push({
    heading: blocks.length ? 'Details' : undefined,
    columns: [
      { label: 'Date', w: 1.3 },
      { label: 'Item', w: 2.6 },
      { label: 'Where', w: 2.2 },
      { label: 'Qty', w: 1.2, align: 'right' },
      { label: `Value (${cur})`, w: 1.4, align: 'right' },
    ],
    rows: damages.map((d) => ({
      cells: [
        niceDate(d.damage_date, false),
        {
          text: d.item_name,
          sub: [d.reason, d.note, labels.status ? '' : DAMAGE_STATUS[d.status], d.status === 'claimed' && d.claim_vendor ? `to ${d.claim_vendor}` : ''].filter(Boolean).join(' · '),
        },
        { text: d.shop_name || 'Warehouse', sub: [d.supplier_name, showBranch ? d.branch_name : ''].filter(Boolean).join(' · ') },
        `${qty(d.qty)} ${d.unit || ''}`.trim(),
        num(d.value),
      ],
    })),
    foot: ['Total', num(value)],
  });

  return {
    title: 'DAMAGED STOCK',
    company: companyOf(company),
    from: [labels.branch].filter(Boolean),
    meta: [
      ['Period', labels.period],
      ['Status', labels.status || 'All'],
      ...(labels.place ? [['Where', labels.place]] : []),
      ...(labels.supplier ? [['Order booker', labels.supplier]] : []),
      ...(labels.item ? [['Item', labels.item]] : []),
      ['Printed', niceDate(nowStamp())],
    ],
    summary: [
      ['Entries', String(damages.length)],
      ['Items', String(items.length)],
      ['Value (cost)', money(value)],
    ],
    blocks,
    notes: damages.length ? ['Values are at the item cost when it was marked damaged.'] : ['No damaged stock for these filters.'],
  };
}

/*
  Attendance report for the filters chosen on the Attendance screen.
  records: every matching mark (newest first); people: days present per person (admins)
  labels: { period, branch, person }; showBranch / showPerson: add those details
*/
const hmText = (t) => {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
export function buildAttendance({ records, people, labels, company, roleLabels = {}, showBranch, showPerson }) {
  const blocks = [];
  if (showPerson && people.length > 1) {
    blocks.push({
      heading: 'Days present',
      columns: [{ label: 'Name', w: 2.8 }, { label: 'Role', w: 1.6 }, { label: 'Days', w: 0.9, align: 'right' }, { label: 'Earliest', w: 1.3, align: 'right' }, { label: 'Latest', w: 1.3, align: 'right' }],
      rows: people.map((p) => ({
        cells: [{ text: p.name, sub: showBranch ? p.branch_name : '' }, roleLabels[p.role] || p.role, String(p.days), hmText(p.earliest), hmText(p.latest)],
      })),
    });
  }
  blocks.push({
    heading: blocks.length ? 'Records' : undefined,
    columns: [
      { label: 'Date', w: 1.4 },
      ...(showPerson ? [{ label: 'Name', w: 2.2 }] : []),
      { label: 'Time', w: 1.1 },
      { label: 'IP address', w: 1.7 },
      { label: 'Device', w: 2.2 },
    ],
    rows: records.map((a) => ({
      cells: [
        niceDate(a.date, false),
        ...(showPerson ? [{ text: a.name, sub: [roleLabels[a.role] || a.role, showBranch ? a.branch_name : ''].filter(Boolean).join(' · ') }] : []),
        hmText(String(a.marked_at).split(' ')[1]),
        // Order bookers: same internet as their branch admin that day?
        {
          text: a.ip || '',
          sub: a.role !== 'distributor_supplier' ? '' : a.ip_match === true ? '✓ same as branch admin'
            : a.ip_match === false ? '✗ differs from branch admin' : 'branch admin not marked',
        },
        a.device || '',
      ],
    })),
  });
  return {
    title: 'ATTENDANCE',
    company: companyOf(company),
    from: [labels.branch].filter(Boolean),
    meta: [
      ['Period', labels.period],
      ...(labels.person ? [['Person', labels.person]] : []),
      ['Printed', niceDate(nowStamp())],
    ],
    summary: [
      ['Attendance marks', String(records.length)],
      ...(showPerson ? [['People', String(people.length)]] : []),
    ],
    blocks,
    notes: records.length
      ? ['Times are when attendance was marked (server clock). ✓ / ✗: whether an order booker marked from the same internet IP as their branch admin that day.']
      : ['No attendance for these filters.'],
  };
}

function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

/* ---------------- HTML (PDF) ---------------- */

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cellHtml = (c) => (typeof c === 'object' && c
  ? `${esc(c.text)}${c.sub ? `<div class="sub">${esc(c.sub)}</div>` : ''}`
  : esc(c));

// logoSrc: a data: URI (so the PDF never waits on the network) or the URL
export function docHtml(m, logoSrc) {
  const c = m.company;
  const toneCls = (t) => (t === 'good' ? 'good' : t === 'bad' ? 'bad' : '');
  const blocks = m.blocks.map((b) => {
    const total = b.columns.reduce((a, col) => a + col.w, 0);
    const cols = b.columns.map((col) => `<col style="width:${((col.w / total) * 100).toFixed(2)}%">`).join('');
    const head = b.columns.map((col) => `<th class="${col.align === 'right' ? 'r' : ''}">${esc(col.label)}</th>`).join('');
    const rows = b.rows.map((r) => `<tr class="${r.bold ? 'b' : ''}">${r.cells.map((cell, i) =>
      `<td class="${b.columns[i]?.align === 'right' ? 'r' : ''}">${cellHtml(cell)}</td>`).join('')}</tr>`).join('');
    const foot = b.foot ? `<tr class="foot"><td colspan="${b.columns.length - 1}">${esc(b.foot[0])}</td><td class="r">${esc(b.foot[1])}</td></tr>` : '';
    return `<div class="block">${b.heading ? `<div class="bh">${esc(b.heading)}</div>` : ''}${b.sub ? `<div class="bs">${esc(b.sub)}</div>` : ''}
      <table class="grid"><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${rows}${foot}</tbody></table></div>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(m.title)}</title>
<style>
  @page { margin: 28px; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Roboto, "Segoe UI", Arial, sans-serif; color: #111827; font-size: 12px; margin: 0; }
  .top { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #1d4ed8; padding-bottom: 12px; }
  .co { display: flex; gap: 12px; align-items: center; min-width: 0; flex: 1; }
  .right { flex-shrink: 0; }
  .co img { width: 64px; height: 64px; object-fit: contain; }
  .name { font-size: 20px; font-weight: 800; color: #0b1020; }
  .muted { color: #64748b; }
  .title { font-size: 22px; font-weight: 800; color: #1d4ed8; text-align: right; letter-spacing: 1px; }
  .meta { margin-top: 4px; border-collapse: collapse; margin-left: auto; }
  .meta td { padding: 1px 0 1px 10px; text-align: right; white-space: nowrap; border: none; }
  .meta td:first-child { color: #64748b; }
  .stamp { color: #c0392b; border: 2px solid #c0392b; display: inline-block; padding: 2px 10px; font-weight: 800; margin-top: 6px; letter-spacing: 2px; }
  .party { margin: 12px 0; }
  .party .h { font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700; letter-spacing: .5px; }
  .party .l1 { font-size: 15px; font-weight: 800; }
  .summary { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
  .summary div { border: 1px solid #e2e7f0; border-radius: 6px; padding: 6px 10px; }
  .summary b { display: block; font-size: 14px; }
  .summary span { font-size: 10px; color: #64748b; }
  .block { margin-top: 12px; page-break-inside: avoid; }
  .bh { font-weight: 800; font-size: 13px; }
  .bs { color: #64748b; font-size: 11px; margin-bottom: 4px; }
  table.grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .grid th { background: #e8eefc; color: #1e3a8a; font-size: 11px; text-align: left; padding: 6px; }
  .grid td { padding: 6px; border-bottom: 1px solid #e2e7f0; vertical-align: top; word-wrap: break-word; }
  .grid .r { text-align: right; }
  .sub { color: #64748b; font-size: 10px; }
  .grid tr.foot td { font-weight: 800; border-bottom: none; background: #f3f5f9; }
  .totals { margin: 12px 0 0 auto; width: 60%; border-collapse: collapse; }
  .totals td { border: none; padding: 3px 6px; }
  .totals td:last-child { text-align: right; white-space: nowrap; }
  .totals tr.b td { font-weight: 800; }
  .totals tr.big td { font-size: 15px; border-top: 1px solid #111827; padding-top: 6px; }
  .totals tr.div td { border-top: 1px dashed #94a3b8; padding-top: 6px; }
  .good { color: #15803d; } .bad { color: #c0392b; }
  .notes { margin-top: 12px; color: #64748b; font-size: 11px; }
  .pfoot { margin-top: 18px; text-align: center; border-top: 1px solid #e2e7f0; padding-top: 10px; }
  .caption { font-style: italic; white-space: pre-line; }
</style></head><body>
<div class="top">
  <div class="co">${logoSrc ? `<img src="${esc(logoSrc)}">` : ''}<div>
    <div class="name">${esc(c.name)}</div>
    ${m.from.map((l) => `<div class="muted">${esc(l)}</div>`).join('')}
  </div></div>
  <div class="right">
    <div class="title">${esc(m.title)}</div>
    <table class="meta">${m.meta.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table>
    ${m.stamp ? `<div style="text-align:right"><span class="stamp">${esc(m.stamp)}</span></div>` : ''}
  </div>
</div>
${m.party ? `<div class="party"><div class="h">${esc(m.party.heading)}</div>${m.party.lines.map((l, i) =>
    `<div class="${i ? 'muted' : 'l1'}">${esc(l)}</div>`).join('')}</div>` : ''}
${m.summary ? `<div class="summary">${m.summary.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
${blocks}
${m.totals ? `<table class="totals">${m.totals.map((t) =>
    `<tr class="${[t.bold && 'b', t.big && 'big', t.divider && 'div'].filter(Boolean).join(' ')}"><td>${esc(t.label)}</td><td class="${toneCls(t.tone)}">${esc(t.value)}</td></tr>`).join('')}</table>` : ''}
${m.notes?.length ? `<div class="notes">${m.notes.map((n) => `<div>${esc(n)}</div>`).join('')}</div>` : ''}
${c.bill_caption || c.support_phone ? `<div class="pfoot">
  ${c.bill_caption ? `<div class="caption">${esc(c.bill_caption)}</div>` : ''}
  ${c.support_phone ? `<div class="muted">For support call: <b>${esc(c.support_phone)}</b></div>` : ''}
</div>` : ''}
</body></html>`;
}
