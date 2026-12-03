import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import {
  Screen, Field, Button, Footer, SelectField, Segmented, Card, KV, SectionTitle, BranchField, Empty, s,
} from '../components/ui';
import { KInput, KeyboardSafeView, useKeyboardScroll } from '../components/keyboard';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { toNum, purchaseTotals } from '../services/pricing';
import { money, qty, ymd, isYmd } from '../services/format';
import { colors } from '../theme';
import { UNITS } from './ItemFormScreen';
import { AdjInput } from './OrderFormScreen';
import { ReceiptPicker } from '../components/Receipt';

/*
  Record a vendor invoice into one branch's stock.
  Lines are either an existing catalogue item, or a new item (name, SKU, unit,
  distributor rate, retail price). A new item whose SKU already exists is stocked
  into that item instead. Existing items only get stock: their prices stay as they are.
  Line total = qty × distributor rate. Invoice (services/pricing.js purchaseTotals):
  gross + sales tax (gross × ST%) + W.H tax (gross × WHT%) − compensation
  − freight (we paid it, so it's deducted) = total owed for the invoice.
*/

// Numbers only, never negative: digits and one decimal point
function clean(text) {
  const t = String(text ?? '').replace(',', '.').replace(/[^0-9.]/g, '');
  const dot = t.indexOf('.');
  return dot < 0 ? t : t.slice(0, dot + 1) + t.slice(dot + 1).replace(/\./g, '');
}

const METHODS = [
  { value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' }, { value: 'cheque', label: 'Cheque' }, { value: 'online', label: 'Online' },
];

export default function PurchaseFormScreen({ navigation, route }) {
  const { isSuper } = useAuth();
  const [branchId, setBranchId] = useState(route.params?.branchId || 0);
  const [vendorId, setVendorId] = useState(route.params?.vendorId || 0);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(ymd(new Date()));
  const [lines, setLines] = useState([]);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [receipt, setReceipt] = useState(null); // { uri, base64 } optional
  const [note, setNote] = useState('');
  const [comp, setComp] = useState({ type: 'fixed', value: '' });
  const [stPct, setStPct] = useState('');
  const [whtPct, setWhtPct] = useState('');
  const [freight, setFreight] = useState('');
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(1);

  const vendors = useLoad(() => api.vendors({ active: 1 }).then((r) => r.vendors));
  // Stock shown per line is for the chosen branch (head office must pick one first)
  const items = useLoad(() => api.items({ active: 1, branch_id: branchId }).then((r) => r.items), [branchId]);
  const vendor = (vendors.data || []).find((x) => x.id === vendorId);

  // Back from "Add new vendor": reload and select it
  const newVendorId = route.params?.newVendorId;
  useEffect(() => {
    if (!newVendorId) return;
    vendors.reload();
    setVendorId(newVendorId);
    navigation.setParams({ newVendorId: undefined });
  }, [newVendorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const bySku = useMemo(() => {
    const m = {};
    (items.data || []).forEach((i) => { if (i.sku) m[i.sku.trim().toLowerCase()] = i; });
    return m;
  }, [items.data]);

  const addExisting = (id) => {
    if (!id) return;
    if (lines.some((l) => l.item_id === id)) { Toast.show({ type: 'info', text1: 'Already on this purchase' }); return; }
    const it = (items.data || []).find((i) => i.id === id);
    if (!it) return;
    setLines((p) => [...p, {
      key: nextKey.current++, item_id: it.id, name: it.name, sku: it.sku, unit: it.unit, stock: it.stock,
      rate: it.cost_price ? String(it.cost_price) : '', qty: '',
    }]);
  };
  const addNew = () => setLines((p) => [...p, {
    key: nextKey.current++, item_id: 0, isNew: true, name: '', sku: '', unit: 'pcs', rate: '', retail_price: '', qty: '',
  }]);
  const update = (key, patch) => setLines((p) => p.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const remove = (key) => setLines((p) => p.filter((l) => l.key !== key));

  const lineTotal = (l) => Math.round(toNum(l.qty) * toNum(l.rate) * 100) / 100;
  const t = purchaseTotals({ lines, comp_type: comp.type, comp_value: comp.value, st_percent: stPct, wht_percent: whtPct, freight });
  const total = t.total;
  const paid = toNum(payAmount);

  const problem = (() => {
    if (isSuper && !branchId) return 'Choose the branch receiving the stock';
    if (!vendorId) return 'Choose a vendor';
    if (!invoiceNo.trim()) return 'Enter the invoice number';
    if (!isYmd(invoiceDate)) return 'Enter the invoice date';
    if (invoiceDate > ymd(new Date())) return 'Invoice date cannot be in the future';
    if (!lines.length) return 'Add at least one item';
    if (comp.type === 'percent' && toNum(comp.value) > 100) return 'Compensation cannot be more than 100%';
    if (comp.type === 'fixed' && toNum(comp.value) > t.afterTax) return `Compensation cannot be more than ${money(t.afterTax)}`;
    if (toNum(stPct) > 100) return 'Sales tax cannot be more than 100%';
    if (toNum(whtPct) > 100) return 'W.H tax cannot be more than 100%';
    if (t.freight > t.beforeFreight) return `Freight cannot be more than ${money(t.beforeFreight)}`;
    const i = lines.findIndex((l) => toNum(l.qty) <= 0 || (l.isNew && !bySku[l.sku.trim().toLowerCase()] && !l.name.trim()));
    if (i >= 0) return toNum(lines[i].qty) <= 0 ? `Item ${i + 1}: enter the quantity` : `Item ${i + 1}: enter the item name`;
    return '';
  })();

  const save = async () => {
    if (problem) { Toast.show({ type: 'error', text1: problem }); return; }
    const credit = total - paid;
    const ok = await confirmAction(
      'Save purchase?',
      `Invoice ${invoiceNo.trim()} from ${vendor?.name}: ${money(total)}` +
      (paid > 0 ? `, paid ${money(paid)}` : '') +
      (credit > 0 ? `, ${money(credit)} on credit` : '') +
      `. Stock is added now${isSuper ? '' : ', and only head office can delete it later'}.`,
      'Save',
    );
    if (!ok) return;
    setSaving(true);
    try {
      const r = await api.savePurchase({
        branch_id: branchId, vendor_id: vendorId, invoice_no: invoiceNo.trim(), invoice_date: invoiceDate, note,
        comp_type: comp.type, comp_value: toNum(comp.value), st_percent: toNum(stPct), wht_percent: toNum(whtPct), freight: toNum(freight),
        lines: lines.map((l) => (l.item_id
          ? { item_id: l.item_id, qty: toNum(l.qty), rate: toNum(l.rate) }
          : { name: l.name.trim(), sku: l.sku.trim(), unit: l.unit, rate: toNum(l.rate), retail_price: toNum(l.retail_price), qty: toNum(l.qty) })),
        payment: paid > 0 ? { amount: paid, method: payMethod, ...(receipt ? { receipt: receipt.base64 } : {}) } : null,
      });
      Toast.show({ type: 'success', text1: r.message, text2: money(r.total) });
      navigation.replace('PurchaseDetail', { id: r.id });
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title="New purchase" subtitle={vendor?.name}
      footer={<Footer><Button title={`Save purchase · ${money(total)}`} onPress={save} loading={saving} disabled={!!problem} /></Footer>}>
      <BranchField value={branchId} onChange={setBranchId} />
      <SelectField label="Vendor" value={vendorId} onChange={setVendorId} alwaysSearch searchPlaceholder="Search vendors"
        placeholder={vendors.loading ? 'Loading vendors…' : 'Choose vendor'}
        action={{ label: 'Add new vendor', icon: 'add-circle', onPress: () => navigation.navigate('VendorForm', { returnTo: 'PurchaseForm' }) }}
        options={(vendors.data || []).map((x) => ({
          value: x.id, label: x.name, sub: [x.category, x.balance > 0 ? `you owe ${money(x.balance)}` : null].filter(Boolean).join(' · '),
        }))} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Field label="Invoice no." value={invoiceNo} onChangeText={setInvoiceNo} autoCapitalize="characters" style={{ flex: 1 }} />
        <Field label="Invoice date" value={invoiceDate} onChangeText={setInvoiceDate} autoCapitalize="none" placeholder="YYYY-MM-DD" style={{ flex: 1 }}
          error={invoiceDate && !isYmd(invoiceDate) ? 'Use YYYY-MM-DD' : ''} />
      </View>

      <SectionTitle>Items</SectionTitle>
      {!lines.length && <Empty icon="cube-outline" text="Add the items on this invoice" />}
      {lines.map((l, idx) => (
        <Card key={l.key} style={{ padding: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Text style={[s.itemTitle, { flex: 1 }]} numberOfLines={1}>
              {idx + 1}. {l.isNew ? (l.name.trim() || 'New item') : l.name}
            </Text>
            {l.isNew && <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>NEW</Text>}
            <TouchableOpacity onPress={() => remove(l.key)} hitSlop={10}><Ionicons name="trash-outline" size={20} color={colors.danger} /></TouchableOpacity>
          </View>
          {l.isNew ? <NewItemFields l={l} match={bySku[l.sku.trim().toLowerCase()]} onChange={(patch) => update(l.key, patch)} /> : (
            <Text style={[s.itemMeta, { marginTop: -4, marginBottom: 8 }]}>
              {[l.sku, `in stock ${qty(l.stock)} ${l.unit}`].filter(Boolean).join(' · ')}
            </Text>
          )}
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
            <Num label={`Qty (${(l.isNew && bySku[l.sku.trim().toLowerCase()]?.unit) || l.unit})`} value={l.qty} onChange={(v) => update(l.key, { qty: v })} />
            <Num label="Distributor rate" value={l.rate} onChange={(v) => update(l.key, { rate: v })} />
            <View style={{ flex: 1, alignItems: 'flex-end', paddingBottom: 26 }}>
              <Text style={{ fontWeight: '800', color: colors.text }}>{money(lineTotal(l))}</Text>
            </View>
          </View>
        </Card>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        <SelectField compact value={0} onChange={addExisting} alwaysSearch searchPlaceholder="Search items or SKU"
          placeholder={isSuper && !branchId ? 'Choose a branch first' : items.loading ? 'Loading items…' : '+ Existing item'}
          options={(isSuper && !branchId ? [] : items.data || []).map((i) => ({
            value: i.id, label: i.name, sub: [i.sku, `stock ${qty(i.stock)} ${i.unit}`, i.cost_price ? `cost ${money(i.cost_price)}` : null].filter(Boolean).join(' · '),
          }))} />
        <Button small variant="outline" icon="add" title="New item" onPress={addNew} />
      </View>

      <SectionTitle>Invoice charges</SectionTitle>
      <Card>
        <KV label="Items total (gross)" value={money(t.gross)} />
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <Pct label="Sales tax %" value={stPct} onChange={setStPct} />
          <Pct label="W.H tax %" value={whtPct} onChange={setWhtPct} />
        </View>
        <View style={{ height: 8 }} />
        {t.st > 0 && <KV label={`Sales tax ${toNum(stPct)}% of items total`} value={`+${money(t.st)}`} />}
        {t.wht > 0 && <KV label={`W.H tax ${toNum(whtPct)}% of items total`} value={`+${money(t.wht)}`} />}
        {(t.st > 0 || t.wht > 0) && <KV label="Amount after tax" value={money(t.afterTax)} />}

        <Text style={[s.label, { marginTop: 10 }]}>Compensation</Text>
        <AdjInput type={comp.type} value={comp.value} onChange={(type, value) => setComp({ type, value: clean(value) })} />
        {t.comp > 0 && <KV label={`Compensation${comp.type === 'percent' ? ` ${toNum(comp.value)}% of items total` : ''}`} value={`-${money(t.comp)}`} tone="good" />}

        <Text style={[s.label, { marginTop: 10 }]}>Freight paid</Text>
        <KInput value={freight} onChangeText={(v) => setFreight(clean(v))} keyboardType="decimal-pad" placeholder="0"
          placeholderTextColor={colors.faint} selectTextOnFocus style={s.input} />
        {t.freight > 0 && <KV label="Freight paid (deducted)" value={`-${money(t.freight)}`} tone="good" />}
        <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
        <KV label="Invoice total" value={money(total)} bold />
      </Card>

      <SectionTitle>Payment</SectionTitle>
      <Card>
        <Text style={s.label}>Paid now</Text>
        <KInput value={payAmount} onChangeText={(t) => setPayAmount(clean(t))} keyboardType="decimal-pad" placeholder="0"
          placeholderTextColor={colors.faint} style={[s.input, { marginBottom: 10 }]} />
        {paid > 0 && <Segmented value={payMethod} onChange={setPayMethod} options={METHODS} />}
        {paid > 0 && <ReceiptPicker value={receipt} onChange={setReceipt} />}
        {total > 0 && (
          <Text style={{ color: colors.primary, fontWeight: '700', marginBottom: 6 }} onPress={() => setPayAmount(String(Math.round(total * 100) / 100))}>
            Paid in full
          </Text>
        )}
        <KV label={total - paid >= 0 ? 'Goes on credit (you owe)' : 'Paid in advance'} value={money(Math.abs(total - paid))}
          tone={total - paid > 0 ? 'bad' : 'good'} />
        {vendor && <KV label={`${vendor.name}: balance after`} value={money(vendor.balance + total - paid)} />}
      </Card>
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" />
    </Screen>
  );
}

function Pct({ label, value, onChange }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.label} numberOfLines={1}>{label}</Text>
      <KInput value={value} onChangeText={(v) => onChange(clean(v))} keyboardType="decimal-pad" placeholder="0"
        placeholderTextColor={colors.faint} selectTextOnFocus style={s.input} />
    </View>
  );
}

function Num({ label, value, onChange }) {
  return (
    <View style={{ width: 110 }}>
      <Text style={s.label} numberOfLines={1}>{label}</Text>
      <KInput value={value} onChangeText={(t) => onChange(clean(t))} keyboardType="decimal-pad" placeholder="0"
        placeholderTextColor={colors.faint} selectTextOnFocus style={[s.input, { marginBottom: 14 }]} />
    </View>
  );
}

function NewItemFields({ l, match, onChange }) {
  return (
    <>
      <Field label="SKU" value={l.sku} onChangeText={(v) => onChange({ sku: v })} autoCapitalize="characters"
        hint={match ? `Matches "${match.name}": stock is added to that item (its prices stay as they are).` : 'If this SKU already exists, stock is added to that item.'} />
      {!match && (
        <>
          <Field label="Item name" value={l.name} onChangeText={(v) => onChange({ name: v })} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <SelectField label="Unit" value={l.unit} onChange={(v) => onChange({ unit: v })} options={UNITS} alwaysSearch style={{ flex: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={s.label}>Retail price</Text>
              <KInput value={l.retail_price} onChangeText={(t) => onChange({ retail_price: clean(t) })} keyboardType="decimal-pad" placeholder="0"
                placeholderTextColor={colors.faint} style={[s.input, { marginBottom: 14 }]} />
            </View>
          </View>
        </>
      )}
    </>
  );
}
