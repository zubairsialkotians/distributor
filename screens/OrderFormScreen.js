import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, FlatList, TouchableOpacity, TextInput, Image, useWindowDimensions } from 'react-native';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Screen, Field, Button, Footer, SelectField, SectionTitle, Card, KV, Empty, Loading, SearchBar, ChipRow, Chip, s,
} from '../components/ui';
import { KInput, KeyboardSafeView, useKeyboardScroll } from '../components/keyboard';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty, currencySymbol } from '../services/format';
import { toNum, lineTotals, orderTotals, lineDiscountForServer, unitPrice } from '../services/pricing';
import { colors } from '../theme';

const blankAdj = { type: 'fixed', value: '' };
const adjFrom = (type, value) => ({ type: type || 'fixed', value: toNum(value) ? String(toNum(value)) : '' });

// Book a new order (supplier / branch admin) or edit a pending one
export default function OrderFormScreen({ navigation, route }) {
  const { isAdmin, isSuper, user } = useAuth();
  const orderId = route.params?.orderId;
  const [shopId, setShopId] = useState(route.params?.shop?.id || 0);
  const [supplierId, setSupplierId] = useState(0);
  // { item_id, name, unit, price, qty, stock, discount_type, discount_value }
  const [lines, setLines] = useState([]);
  const [discount, setDiscount] = useState(blankAdj);
  const [tax, setTax] = useState({ type: 'percent', value: '' });
  const [service, setService] = useState(blankAdj);
  const [note, setNote] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [picker, setPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadedOrder, setLoadedOrder] = useState(!orderId);
  const [branchId, setBranchId] = useState(0);

  const existing = useLoad(() => (orderId ? api.order(orderId).then((r) => r.order) : Promise.resolve(null)), [orderId]);
  const shops = useLoad(() => api.shops({ branch_id: branchId }).then((r) => r.shops), [branchId]);
  const items = useLoad(() => api.items({ active: 1, branch_id: branchId }).then((r) => r.items), [branchId]);
  const suppliers = useLoad(() => (isAdmin && !orderId ? api.suppliers({ branch_id: branchId }).then((r) => r.suppliers) : Promise.resolve([])), [branchId]);

  // Back from "Add new shop": reload the list and select the new shop
  const newShopId = route.params?.newShopId;
  useEffect(() => {
    if (!newShopId) return;
    shops.reload();
    setShopId(newShopId);
    navigation.setParams({ newShopId: undefined });
  }, [newShopId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Editing: prefill once the order and catalogue are in
  useEffect(() => {
    const o = existing.data;
    if (!o || loadedOrder || !items.data) return;
    if (isSuper) setBranchId(o.branch_id);
    setShopId(o.shop_id);
    setDiscount(adjFrom(o.discount_type, o.discount_value));
    setTax(adjFrom(o.tax_type || 'percent', o.tax_value));
    setService(adjFrom(o.service_type, o.service_value));
    setNote(o.note || '');
    setLines(o.items.map((it) => {
      const cat = items.data.find((i) => i.id === it.item_id);
      const list = toNum(it.list_price) || toNum(it.price);
      // Booked at a discounted price: reopen in "Price" mode with that price
      if (toNum(it.price) < list) {
        return {
          item_id: it.item_id, name: it.name, unit: it.unit, price: String(list), qty: String(it.qty), stock: cat?.stock,
          discount_type: 'net', discount_value: String(it.price),
        };
      }
      return {
        item_id: it.item_id, name: it.name, unit: it.unit, price: String(it.price), qty: String(it.qty), stock: cat?.stock,
        discount_type: it.discount_type || 'fixed', discount_value: toNum(it.discount_value) ? String(it.discount_value) : '',
      };
    }));
    setLoadedOrder(true);
  }, [existing.data, items.data, loadedOrder, isSuper]);

  const totals = orderTotals({
    lines,
    discount_type: discount.type, discount_value: discount.value,
    tax_type: tax.type, tax_value: tax.value,
    service_type: service.type, service_value: service.value,
  });
  const shop = (shops.data || []).find((x) => x.id === shopId);

  const addItem = (it) => {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.item_id === it.id);
      if (i >= 0) {
        const next = [...prev];
        next[i] = { ...next[i], qty: String(toNum(next[i].qty) + 1) };
        return next;
      }
      return [...prev, {
        item_id: it.id, name: it.name, unit: it.unit, price: String(it.sale_price), qty: '1', stock: it.stock,
        discount_type: 'fixed', discount_value: '',
      }];
    });
  };
  // Minus in the picker: one less, and off the order at zero
  const decItem = (itemId) => {
    setLines((prev) => prev.flatMap((l) => {
      if (l.item_id !== itemId) return [l];
      const n = toNum(l.qty) - 1;
      return n > 0 ? [{ ...l, qty: String(n) }] : [];
    }));
  };
  // Typed quantity in the picker: kept as typed (may be empty mid-edit); off the order
  // when the box is left at zero / empty
  const setItemQty = (itemId, text) => {
    setLines((prev) => prev.map((l) => (l.item_id === itemId ? { ...l, qty: cleanQty(text) } : l)));
  };
  const commitItemQty = (itemId) => {
    setLines((prev) => prev.filter((l) => l.item_id !== itemId || toNum(l.qty) > 0));
  };
  const update = (idx, patch) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const remove = (idx) => setLines((prev) => prev.filter((_, i) => i !== idx));

  const invalid = (() => {
    if (lines.some((l) => l.discount_type === 'percent' && toNum(l.discount_value) > 100)) return 'An item discount is over 100%';
    const high = lines.find((l) => l.discount_type === 'net' && toNum(l.discount_value) > toNum(l.price));
    if (high) return `Discounted price of ${high.name} is more than its price`;
    if (discount.type === 'percent' && toNum(discount.value) > 100) return 'Order discount is over 100%';
    return '';
  })();

  const save = async () => {
    if (!shopId) { Toast.show({ type: 'error', text1: 'Choose a shop' }); return; }
    const kept = lines.filter((l) => toNum(l.qty) > 0);
    if (!kept.length) { Toast.show({ type: 'error', text1: 'Add at least one item' }); return; }
    if (invalid) { Toast.show({ type: 'error', text1: invalid }); return; }
    setSaving(true);
    try {
      const r = await api.saveOrder({
        id: orderId, shop_id: shopId, supplier_id: supplierId || undefined, note, branch_id: shop?.branch_id,
        discount_type: discount.type, discount_value: toNum(discount.value),
        tax_type: tax.type, tax_value: toNum(tax.value),
        service_type: service.type, service_value: toNum(service.value),
        payment: !orderId && toNum(payAmount) > 0 ? { amount: toNum(payAmount), method: payMethod } : undefined,
        items: kept.map((l) => ({
          item_id: l.item_id, qty: toNum(l.qty),
          ...lineDiscountForServer(l),
        })),
      });
      Toast.show({ type: 'success', text1: r.message, text2: orderId ? undefined : 'Your branch admin has been notified' });
      if (orderId) navigation.goBack();
      else navigation.replace('OrderDetail', { id: r.id, justBooked: true });
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save order', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  if (orderId && !loadedOrder) return <Screen title="Edit order"><Loading /></Screen>;

  const addShop = () => navigation.navigate('ShopForm', { returnTo: 'OrderForm' });

  return (
    <Screen
      title={orderId ? `Edit ${existing.data?.order_no || 'order'}` : 'Book order'}
      footer={(
        <Footer>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{lines.length} item{lines.length === 1 ? '' : 's'}</Text>
              <Text style={{ fontSize: 20, fontWeight: '800', color: colors.black }}>{money(totals.total)}</Text>
            </View>
            <Button testID="order-submit" title={orderId ? 'Save order' : 'Book order'} onPress={save} loading={saving} style={{ flex: 1 }} />
          </View>
        </Footer>
      )}
    >
      {/* Shop: searchable list with "Add new shop", plus a button beside it */}
      <Text style={s.label}>Shop</Text>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <SelectField
          style={{ flex: 1 }}
          value={shopId}
          onChange={setShopId}
          placeholder={shops.loading ? 'Loading shops…' : 'Find or choose shop'}
          alwaysSearch
          searchPlaceholder="Search name, owner, phone, area"
          action={!isSuper ? { label: 'Add new shop', icon: 'add-circle', onPress: addShop } : undefined}
          options={(shops.data || []).filter((x) => x.status === 'active').map((x) => ({
            value: x.id,
            label: x.name,
            sub: [x.area, x.owner_name, x.phone, x.balance ? `balance ${money(x.balance)}` : null].filter(Boolean).join(' · '),
          }))}
        />
        {!isSuper && <Button icon="add" title="New" variant="ghost" onPress={addShop} style={{ height: 48 }} />}
      </View>
      {shop && shop.balance > 0 && (
        <Text style={{ color: shop.credit_limit && shop.balance + totals.total > shop.credit_limit ? colors.danger : colors.warning, marginTop: -6, marginBottom: 12, fontSize: 13 }}>
          Current balance {money(shop.balance)}{shop.credit_limit ? ` · limit ${money(shop.credit_limit)}` : ''}
        </Text>
      )}
      {isAdmin && !orderId && (suppliers.data || []).length > 0 && (
        <SelectField label="Booked by" value={supplierId} onChange={setSupplierId} placeholder="Me"
          options={[{ value: 0, label: 'Me' }, ...suppliers.data.map((x) => ({ value: x.id, label: x.name }))]} />
      )}

      <SectionTitle right={<Button small icon="add" title="Add items" onPress={() => setPicker(true)} />}>Items</SectionTitle>
      {!lines.length ? (
        // Head office can set an image (an offer, a new product…) to show here instead
        user?.company?.order_image_url ? (
          <Card onPress={() => setPicker(true)} style={{ padding: 0, overflow: 'hidden' }}>
            <Image source={{ uri: user.company.order_image_url }} style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.background }} resizeMode="cover" />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12 }}>
              <Ionicons name="cart-outline" size={18} color={colors.primary} />
              <Text style={{ color: colors.primary, fontWeight: '700' }}>Tap to add items</Text>
            </View>
          </Card>
        ) : <Card onPress={() => setPicker(true)}><Empty icon="cart-outline" text="Tap to add items" /></Card>
      ) : lines.map((l, idx) => {
        const over = l.stock != null && toNum(l.qty) > l.stock;
        const t = lineTotals(l);
        const isNet = l.discount_type === 'net';
        const pctBad = (l.discount_type === 'percent' && toNum(l.discount_value) > 100)
          || (isNet && toNum(l.discount_value) > toNum(l.price));
        const perUnitOff = Math.max(0, toNum(l.price) - toNum(l.discount_value));
        const charged = unitPrice(l);
        return (
          <Card key={l.item_id} style={{ padding: 12, marginBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Text style={s.itemTitle}>{l.name}</Text>
                {l.stock != null && <Text style={[s.itemMeta, over && { color: colors.danger }]}>In stock: {qty(l.stock)} {l.unit}</Text>}
              </View>
              <TouchableOpacity onPress={() => remove(idx)} hitSlop={10}><Ionicons name="trash-outline" size={20} color={colors.danger} /></TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
              <Stepper value={l.qty} onChange={(v) => update(idx, { qty: v })} />
              <Text style={{ color: colors.muted }}>×</Text>
              {/* Price comes from the item list; only head office / branch admin change it there */}
              <Text testID={`line-${l.item_id}-price`} style={{ flex: 1, fontSize: 15, fontWeight: '700', color: colors.text }}>
                {money(charged)}<Text style={{ color: colors.muted, fontWeight: '400', fontSize: 13 }}> / {l.unit}</Text>
                {charged < toNum(l.price) && (
                  <Text style={{ color: colors.faint, fontWeight: '400', fontSize: 12, textDecorationLine: 'line-through' }}>  {money(l.price)}</Text>
                )}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
              <Text style={{ color: colors.muted, fontSize: 13, width: 62 }}>Discount</Text>
              <AdjInput
                testID={`line-${l.item_id}-disc`}
                type={l.discount_type} value={l.discount_value} error={pctBad} withNet
                placeholder={isNet ? 'Discounted price' : '0'}
                onChange={(type, value) => update(idx, {
                  discount_type: type,
                  // The number means something else in each mode, so switching starts it fresh
                  discount_value: type === l.discount_type ? value : '',
                })}
              />
            </View>
            {isNet && pctBad && (
              <Text style={{ color: colors.danger, fontSize: 12, marginTop: 4 }}>Must not be more than {money(l.price)}</Text>
            )}
            {isNet && !pctBad && t.saved > 0 && (
              <Text testID={`line-${l.item_id}-net-calc`} style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
                ({money(l.price)} − {money(toNum(l.discount_value))}) × {qty(toNum(l.qty))} = {money(t.saved)} less
                {' '}({money(perUnitOff)} off per {l.unit}) · order and bill show {money(charged)} / {l.unit}
              </Text>
            )}

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'baseline', gap: 8, marginTop: 8 }}>
              {t.discount > 0 && (
                <Text style={{ color: colors.faint, textDecorationLine: 'line-through', fontSize: 13 }}>{money(t.gross)}</Text>
              )}
              <Text style={{ fontWeight: '800', color: colors.text, fontSize: 16 }}>{money(t.total)}</Text>
            </View>
            {t.discount > 0 && <Text style={{ color: colors.success, fontSize: 12, textAlign: 'right' }}>You save {money(t.discount)}</Text>}
          </Card>
        );
      })}

      <SectionTitle>Order discount, tax & charges</SectionTitle>
      <Card>
        <AdjRow testID="order-discount" label="Discount" hint="off the subtotal" adj={discount} onChange={setDiscount}
          error={discount.type === 'percent' && toNum(discount.value) > 100} />
        <AdjRow testID="order-tax" label="Tax" hint="on subtotal after discount" adj={tax} onChange={setTax} />
        <AdjRow testID="order-service" label="Service charges" hint="on subtotal after discount" adj={service} onChange={setService} last />
      </Card>

      {!orderId && (
        <PaymentCard
          total={totals.total}
          oldBalance={shop?.balance > 0 ? shop.balance : 0}
          amount={payAmount}
          method={payMethod}
          onAmount={setPayAmount}
          onMethod={setPayMethod}
        />
      )}

      <Field label="Note" value={note} onChangeText={setNote} multiline placeholder="Delivery instructions, payment terms…" />

      <Card>
        {totals.itemsDiscount > 0 && <KV label="Items before discount" value={money(totals.subtotal + totals.itemsDiscount)} />}
        {totals.itemsDiscount > 0 && <KV label="Item discounts" value={`-${money(totals.itemsDiscount)}`} tone="good" />}
        <KV label="Subtotal" value={money(totals.subtotal)} />
        {totals.discount > 0 && <KV label={`Order discount${discount.type === 'percent' ? ` (${toNum(discount.value)}%)` : ''}`} value={`-${money(totals.discount)}`} tone="good" />}
        {totals.tax > 0 && <KV label={`Tax${tax.type === 'percent' ? ` (${toNum(tax.value)}%)` : ''}`} value={`+${money(totals.tax)}`} />}
        {totals.service > 0 && <KV label={`Service charges${service.type === 'percent' ? ` (${toNum(service.value)}%)` : ''}`} value={`+${money(totals.service)}`} />}
        <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
        <KV label="Total" value={money(totals.total)} bold />
        {!orderId && toNum(payAmount) > 0 && (
          <>
            <KV label={`Paid now (${payMethod})`} value={`-${money(toNum(payAmount))}`} tone="good" />
            <KV label={totals.total - toNum(payAmount) >= 0 ? 'On credit' : 'Extra paid (towards old balance)'}
              value={money(Math.abs(totals.total - toNum(payAmount)))} bold tone={totals.total - toNum(payAmount) > 0 ? 'bad' : 'good'} />
          </>
        )}
      </Card>

      <ItemPicker visible={picker} items={items.data || []} loading={items.loading} lines={lines}
        onAdd={addItem} onDec={decItem} onSetQty={setItemQty} onCommitQty={commitItemQty}
        onClose={() => { lines.forEach((l) => commitItemQty(l.item_id)); setPicker(false); }} />
    </Screen>
  );
}

// Money the shop hands over while the order is booked
function PaymentCard({ total, oldBalance, amount, method, onAmount, onMethod }) {
  const paid = toNum(amount);
  const quick = [
    { label: 'Nothing (credit)', value: '' },
    { label: `Full order ${money(total)}`, value: total > 0 ? String(total) : '' },
    ...(oldBalance > 0 ? [{ label: `Order + old balance ${money(total + oldBalance)}`, value: String(Math.round((total + oldBalance) * 100) / 100) }] : []),
  ];
  return (
    <>
      <SectionTitle>Payment received now</SectionTitle>
      <Card>
        <ChipRow>
          {quick.map((q) => (
            <Chip key={q.label} label={q.label} active={amount === q.value || (!amount && !q.value)} onPress={() => onAmount(q.value)} />
          ))}
        </ChipRow>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontWeight: '800', color: colors.muted }}>{currencySymbol()}</Text>
          <KInput
            testID="pay-amount"
            value={amount} onChangeText={onAmount} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.faint}
            selectTextOnFocus style={[s.input, { flex: 1, minWidth: 0 }]}
          />
        </View>
        {paid > 0 && (
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
            {[['cash', 'Cash'], ['bank', 'Bank'], ['cheque', 'Cheque'], ['online', 'Online']].map(([v, label]) => (
              <Chip key={v} label={label} active={method === v} onPress={() => onMethod(v)} />
            ))}
          </View>
        )}
        <Text style={[s.itemMeta, { marginTop: 8 }]}>
          {paid <= 0
            ? 'Leave empty if the shop pays later. The full amount goes on credit.'
            : paid < total
              ? `${money(total - paid)} goes on the shop's credit.`
              : paid > total
                ? `${money(paid - total)} extra goes towards the shop's old balance.`
                : 'Order fully paid.'}
        </Text>
      </Card>
    </>
  );
}

// Quantities are never negative: keep digits and one decimal point only
// (a comma is taken as the decimal point, as toNum does)
function cleanQty(text) {
  const t = String(text ?? '').replace(',', '.').replace(/[^0-9.]/g, '');
  const dot = t.indexOf('.');
  return dot < 0 ? t : t.slice(0, dot + 1) + t.slice(dot + 1).replace(/\./g, '');
}

function Stepper({ value, onChange }) {
  return (
    <View style={st.stepper}>
      <TouchableOpacity onPress={() => onChange(String(Math.max(0, toNum(value) - 1)))} style={st.stepBtn}>
        <Ionicons name="remove" size={18} color={colors.primary} />
      </TouchableOpacity>
      <KInput value={value} onChangeText={(t) => onChange(cleanQty(t))} keyboardType="decimal-pad" style={st.stepInput} selectTextOnFocus />
      <TouchableOpacity onPress={() => onChange(String(toNum(value) + 1))} style={st.stepBtn}>
        <Ionicons name="add" size={18} color={colors.primary} />
      </TouchableOpacity>
    </View>
  );
}

// Amount input with a Rs / % switch
// withNet adds a "Price" mode: type the discounted unit price instead of the discount
export function AdjInput({ type, value, onChange, error, testID, withNet, placeholder = '0' }) {
  const modes = [['fixed', currencySymbol()], ['percent', '%'], ...(withNet ? [['net', 'Price']] : [])];
  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={st.toggle}>
        {modes.map(([t, label]) => (
          <TouchableOpacity key={t} testID={testID && `${testID}-${t}`} onPress={() => onChange(t, value)} style={[st.toggleBtn, type === t && st.toggleOn]}>
            <Text style={[st.toggleText, type === t && { color: '#fff' }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <KInput
        testID={testID && `${testID}-value`}
        value={value} onChangeText={(v) => onChange(type, v)} keyboardType="decimal-pad" placeholder={placeholder}
        placeholderTextColor={colors.faint} selectTextOnFocus
        style={[s.input, { flex: 1, minWidth: 0, width: '100%', height: 38 }, error && { borderColor: colors.danger }]}
      />
    </View>
  );
}

function AdjRow({ label, hint, adj, onChange, error, last, testID }) {
  return (
    <View style={{ paddingVertical: 8, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border }}>
      <Text style={{ fontWeight: '700', color: colors.text }}>{label}</Text>
      <Text style={[s.itemMeta, { marginTop: 0, marginBottom: 6 }]}>{error ? 'Cannot be more than 100%' : hint}</Text>
      <AdjInput testID={testID} type={adj.type} value={adj.value} error={error} onChange={(type, value) => onChange({ type, value })} />
    </View>
  );
}

function ItemPicker({ visible, items, loading, lines, onAdd, onDec, onSetQty, onCommitQty, onClose }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const cats = useMemo(() => [...new Set(items.map((i) => i.category_name).filter(Boolean))].sort(), [items]);
  const t = q.trim().toLowerCase();
  const list = items.filter((i) => (!cat || i.category_name === cat) && (!t || `${i.name} ${i.sku}`.toLowerCase().includes(t)));
  // The line itself, not its qty: an emptied box (qty '') must keep its stepper on screen
  const inCart = (id) => lines.find((l) => l.item_id === id);
  const count = lines.length;
  // At least 3 columns (phones), more on tablets / web; narrow cards use the compact layout
  const kb = useKeyboardScroll();
  const avail = Math.min(width, 1100) - 28;
  const cols = Math.max(3, Math.min(6, Math.floor(avail / 150)));
  const gap = cols >= 3 && avail / cols < 150 ? 8 : 10;
  const compact = (avail - gap * (cols - 1)) / cols < 150;
  const c = compact ? cst : {}; // compact overrides
  // Blank cells fill the last row so every card has the same width
  const pad = list.length % cols ? cols - (list.length % cols) : 0;
  const cells = [...list, ...Array.from({ length: pad }, (_, i) => ({ id: `pad-${i}`, pad: true }))];

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {/* Lifts the sheet above the keyboard; a qty box being typed in is scrolled into view */}
      <KeyboardSafeView modal style={s.modalBack} scrollRef={kb.ref} scrollY={kb.y}>
        <View style={[s.sheet, { height: '90%', maxHeight: '90%', paddingBottom: 12 + insets.bottom }]}>
          <View style={s.sheetHead}>
            <View>
              <Text style={s.sheetTitle}>Add items</Text>
              <Text style={s.itemMeta}>{count ? `${count} item${count === 1 ? '' : 's'} in this order` : 'Tap Add to put items in the order'}</Text>
            </View>
            <Button small title="Done" onPress={onClose} />
          </View>
          <SearchBar value={q} onChangeText={setQ} placeholder="Search items" />
          {cats.length > 1 && (
            // flexShrink 0: in the fixed-height sheet the row would otherwise be squashed under the grid
            <View style={{ flexShrink: 0 }}>
              <ChipRow>
                <Chip label="All" active={!cat} onPress={() => setCat('')} />
                {cats.map((c) => <Chip key={c} label={c} active={cat === c} onPress={() => setCat(c)} />)}
              </ChipRow>
            </View>
          )}
          {loading ? <Loading /> : (
            <FlatList
              ref={kb.ref}
              onScroll={kb.onScroll}
              scrollEventThrottle={32}
              key={`grid-${cols}`}
              style={{ flex: 1 }}
              data={cells}
              numColumns={cols}
              keyExtractor={(i) => String(i.id)}
              keyboardShouldPersistTaps="handled"
              columnWrapperStyle={{ gap }}
              contentContainerStyle={{ gap, paddingBottom: 8 }}
              ListEmptyComponent={<Empty text="No items" />}
              renderItem={({ item }) => {
                if (item.pad) return <View style={{ flex: 1 }} />;
                const line = inCart(item.id);
                const n = line?.qty;
                const out = item.stock <= 0;
                return (
                  <View style={[st.card, { flex: 1 }, line && st.cardOn]}>
                    {/* Out of stock: stamped, faded and can't be added */}
                    <TouchableOpacity activeOpacity={0.8} onPress={() => onAdd(item)} disabled={out}>
                      <View style={st.cardImg}>
                        {item.image_url
                          ? <Image source={{ uri: item.image_url }} style={[{ width: '100%', height: '100%' }, out && { opacity: 0.35 }]} resizeMode="cover" />
                          : <Ionicons name="cube-outline" size={compact ? 26 : 34} color={colors.faint} style={out && { opacity: 0.35 }} />}
                        {out && (
                          <View style={st.stampWrap} pointerEvents="none">
                            <View style={[st.stamp, compact && st.stampSm]}>
                              <Text style={[st.stampText, compact && st.stampTextSm]} numberOfLines={1}>OUT OF STOCK</Text>
                            </View>
                          </View>
                        )}
                        {line && (
                          <View style={[st.cardBadge, c.cardBadge]}><Text style={st.cardBadgeText}>{qty(toNum(n))}</Text></View>
                        )}
                      </View>
                      <View style={[{ paddingHorizontal: 8, paddingTop: 8 }, c.cardBody]}>
                        <Text style={[st.cardName, c.cardName]} numberOfLines={2}>{item.name}</Text>
                        <Text style={[st.cardPrice, c.cardPrice]} numberOfLines={1} adjustsFontSizeToFit>
                          {money(item.sale_price)}<Text style={[st.cardUnit, c.cardUnit]}> / {item.unit}</Text>
                        </Text>
                        <Text style={[s.itemMeta, { marginTop: 2 }, c.cardStock, out && { color: colors.danger }]} numberOfLines={1}>
                          {out ? 'Out of stock' : `Stock ${qty(item.stock)}`}
                        </Text>
                      </View>
                    </TouchableOpacity>
                    <View style={[{ padding: 8 }, c.cardFoot]}>
                      {line ? (
                        <View style={[st.pickStepper, c.pickStepper]}>
                          <TouchableOpacity testID={`pick-dec-${item.id}`} onPress={() => onDec(item.id)} style={[st.pickBtn, c.pickBtn]} hitSlop={6}>
                            <Ionicons name={toNum(n) <= 1 ? 'trash-outline' : 'remove'} size={compact ? 15 : 18} color={toNum(n) <= 1 ? colors.danger : colors.primary} />
                          </TouchableOpacity>
                          <KInput testID={`pick-qty-${item.id}`} value={n} onChangeText={(v) => onSetQty(item.id, v)}
                            onBlur={() => onCommitQty(item.id)} keyboardType="decimal-pad" selectTextOnFocus style={[st.pickInput, c.pickInput]} />
                          <TouchableOpacity testID={`pick-inc-${item.id}`} onPress={() => onAdd(item)} disabled={out} style={[st.pickBtn, c.pickBtn]} hitSlop={6}>
                            <Ionicons name="add" size={compact ? 15 : 18} color={out ? colors.faint : colors.primary} />
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <TouchableOpacity testID={`pick-add-${item.id}`} onPress={() => onAdd(item)} disabled={out}
                          style={[st.addBtn, c.addBtn, out && st.addBtnOff]} activeOpacity={0.8}>
                          <Ionicons name={out ? 'ban-outline' : 'cart-outline'} size={compact ? 14 : 16} color={out ? colors.faint : '#fff'} />
                          <Text style={[st.addBtnText, c.addBtnText, out && { color: colors.faint }]}>{out ? 'Sold out' : 'Add'}</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              }}
            />
          )}
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

const st = {
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: colors.border, borderRadius: 10, height: 40 },
  stepBtn: { width: 34, height: 38, alignItems: 'center', justifyContent: 'center' },
  stepInput: { width: 48, textAlign: 'center', fontSize: 15, fontWeight: '700', color: colors.text, outlineStyle: 'none' },
  toggle: { flexDirection: 'row', borderWidth: 1.5, borderColor: colors.border, borderRadius: 10, overflow: 'hidden', height: 38 },
  toggleBtn: { paddingHorizontal: 12, justifyContent: 'center', backgroundColor: '#fff' },
  toggleOn: { backgroundColor: colors.primary },
  toggleText: { fontWeight: '800', color: colors.muted, fontSize: 13 },
  pickStepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff', borderRadius: 18, borderWidth: 1.5, borderColor: colors.primary, height: 36 },
  pickBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  pickInput: { flex: 1, minWidth: 0, height: 34, padding: 0, textAlign: 'center', fontSize: 15, fontWeight: '800', color: colors.primary, outlineStyle: 'none' },
  card: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1.5, borderColor: colors.border, overflow: 'hidden' },
  cardOn: { borderColor: colors.primary },
  cardImg: { aspectRatio: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  cardBadge: { position: 'absolute', top: 6, right: 6, minWidth: 26, height: 26, paddingHorizontal: 7, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  cardBadgeText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  cardName: { fontSize: 14, fontWeight: '700', color: colors.text, minHeight: 36 },
  cardPrice: { fontSize: 15, fontWeight: '800', color: colors.primary, marginTop: 4 },
  cardUnit: { fontSize: 12, fontWeight: '400', color: colors.muted },
  addBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 36, borderRadius: 18, backgroundColor: colors.primary },
  addBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  addBtnOff: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  // Rubber-stamp look across the item photo
  stampWrap: { ...{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }, alignItems: 'center', justifyContent: 'center' },
  stamp: {
    borderWidth: 2.5, borderColor: colors.danger, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4,
    backgroundColor: 'rgba(255,255,255,0.85)', transform: [{ rotate: '-18deg' }],
  },
  stampSm: { borderWidth: 2, paddingHorizontal: 4, paddingVertical: 2, borderRadius: 4 },
  stampText: { color: colors.danger, fontWeight: '900', fontSize: 15, letterSpacing: 1 },
  stampTextSm: { fontSize: 10, letterSpacing: 0.5 },
};

// Compact item cards for 3 per row on phones (about 105 pt wide)
const cst = {
  cardBody: { paddingHorizontal: 6, paddingTop: 6 },
  cardFoot: { padding: 6 },
  cardBadge: { top: 4, right: 4, minWidth: 22, height: 22, paddingHorizontal: 5, borderRadius: 11 },
  cardName: { fontSize: 12, minHeight: 30 },
  cardPrice: { fontSize: 13, marginTop: 2 },
  cardUnit: { fontSize: 10 },
  cardStock: { fontSize: 10, marginTop: 1 },
  pickStepper: { height: 30, borderRadius: 15, borderWidth: 1.2 },
  pickBtn: { width: 26, height: 28 },
  pickInput: { height: 28, fontSize: 13 },
  addBtn: { height: 30, borderRadius: 15, gap: 4 },
  addBtnText: { fontSize: 12 },
};
