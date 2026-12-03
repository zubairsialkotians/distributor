import { API_BASE } from '../config';

export class AuthError extends Error {}

const BASE = `${API_BASE}/wp-json/dist/v1`;

// Set by AuthContext after login / restore; every call sends it
let sessionToken = null;
let onAuthError = null;
export function setSessionToken(token) { sessionToken = token; }
export function setAuthErrorHandler(fn) { onAuthError = fn; }

function query(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && v !== false) q.set(k, String(v));
  });
  q.set('nocache', String(Date.now()));
  return q.toString();
}

// The token travels as a Bearer header and in the params: some hosts strip the
// Authorization header before PHP sees it.
async function request(method, path, data = {}) {
  const headers = { Accept: 'application/json' };
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  const withToken = sessionToken ? { ...data, token: sessionToken } : data;

  let res;
  try {
    if (method === 'GET') {
      res = await fetch(`${BASE}${path}?${query(withToken)}`, { headers });
    } else {
      headers['Content-Type'] = 'application/json';
      res = await fetch(`${BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(withToken) });
    }
  } catch (e) {
    throw new Error('No internet connection. Please try again.');
  }

  const body = await res.json().catch(() => null);
  if (res.status === 401 && path !== '/login') {
    onAuthError?.(body?.message);
    throw new AuthError(body?.message || 'Please log in again');
  }
  if (!res.ok || body?.success === false) {
    const err = new Error(body?.message || `Request failed (${res.status})`);
    err.data = body;
    throw err;
  }
  return body;
}

const get = (path, params) => request('GET', path, params);
const post = (path, data) => request('POST', path, data);

export const api = {
  // Account
  login: (email, password) => post('/login', { email, password }),
  logout: (push_token) => post('/logout', { push_token }),
  me: () => get('/me'),
  changePassword: (current_password, new_password) => post('/change-password', { current_password, new_password }),
  savePushToken: (push_token, remove = false) => post('/push-token', { push_token, remove }),

  saveCompany: (d) => post('/company/save', d),

  dashboard: (p) => get('/dashboard', p),

  branches: () => get('/branches'),

  // Attendance: once a day (time, IP and device are recorded)
  attendanceToday: () => get('/attendance/today'),
  markAttendance: (device, phone_ip) => post('/attendance/mark', { device, phone_ip }),
  attendance: (p) => get('/attendance', p),
  saveBranch: (d) => post('/branches/save', d),

  suppliers: (p) => get('/suppliers', p),
  saveSupplier: (d) => post('/suppliers/save', d),

  categories: (p) => get('/categories', p),
  saveCategory: (d) => post('/categories/save', d),
  items: (p) => get('/items', p),
  saveItem: (d) => post('/items/save', d),

  stock: (p) => get('/stock', p),
  adjustStock: (d) => post('/stock/adjust', d),
  stockMoves: (p) => get('/stock/moves', p),

  // Damaged stock (admins): mark damaged, then restore to stock or dispose
  damages: (p) => get('/damages', p),
  saveDamage: (d) => post('/damages/save', d),
  resolveDamage: (id, action, note) => post('/damages/resolve', { id, action, note }),
  // Damage out to a vendor: { ids, vendor_id, amount, settle: cash | deduct, date, note }
  claimDamages: (d) => post('/damages/claim', d),

  shops: (p) => get('/shops', p),
  saveShop: (d) => post('/shops/save', d),
  shopLedger: (shop_id) => get('/shops/ledger', { shop_id }),
  // Head office: balance carried over from the old software (negative = advance; 0 removes it)
  setOpeningBalance: (d) => post('/shops/opening-balance', d),
  credits: (p) => get('/credits', p),

  orders: (p) => get('/orders', p),
  order: (id) => get('/orders/view', { id }),
  saveOrder: (d) => post('/orders/save', d),
  setOrderStatus: (id, status, reason) => post('/orders/status', { id, status, reason }),
  // Head office: confirm every pending order matching these filters (branch_id, supplier_id, shop_id, from, to, search)
  confirmAllOrders: (filters) => post('/orders/confirm-all', filters),

  payments: (p) => get('/payments', p),
  savePayment: (d) => post('/payments/save', d),
  deletePayment: (id) => post('/payments/delete', { id }),

  expenses: (p) => get('/expenses', p),
  saveExpense: (d) => post('/expenses/save', d),
  deleteExpense: (id) => post('/expenses/delete', { id }),

  assets: (p) => get('/assets', p),
  saveAsset: (d) => post('/assets/save', d),
  deleteAsset: (id) => post('/assets/delete', { id }),

  orderSheet: (p) => get('/order-sheet', p),

  // Supplier routes (weekly by weekday, or for one date)
  routes: (p) => get('/routes', p),
  route: (id) => get('/routes/view', { id }),
  saveRoute: (d) => post('/routes/save', d),
  deleteRoute: (id) => post('/routes/delete', { id }),

  // Vendors (companies we buy from) & purchases
  vendors: (p) => get('/vendors', p),
  saveVendor: (d) => post('/vendors/save', d),
  vendorLedger: (vendor_id, p) => get('/vendors/ledger', { vendor_id, ...p }),
  // Head office: one branch's balance with a vendor from the old software (negative = advance; 0 removes)
  setVendorOpeningBalance: (d) => post('/vendors/opening-balance', d),
  purchases: (p) => get('/purchases', p),
  purchase: (id) => get('/purchases/view', { id }),
  savePurchase: (d) => post('/purchases/save', d),
  deletePurchase: (id) => post('/purchases/delete', { id }),
  saveVendorPayment: (d) => post('/vendor-payments/save', d),
  deleteVendorPayment: (id) => post('/vendor-payments/delete', { id }),
  attachVendorReceipt: (id, receipt) => post('/vendor-payments/receipt', { id, receipt }),

  salesReport: (p) => get('/reports/sales', p),
  profitLoss: (p) => get('/reports/profit-loss', p),
  collectionsReport: (p) => get('/reports/collections', p),
};
