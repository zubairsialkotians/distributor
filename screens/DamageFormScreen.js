import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, ComboField, Button, Footer, SelectField, BranchField, Card, KV, Segmented, s } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty, ymd, isYmd } from '../services/format';

const REASONS = ['Expired', 'Broken', 'Leaking', 'Torn packaging', 'Spoiled', 'Short / missing', 'Returned by shop'];

/*
  Mark stock damaged: the quantity leaves the branch's stock and is listed as damaged
  stock. Optionally where it happened (the warehouse, or a shop) and which supplier.
  params: { itemId, branchId } to start with an item (from the Stock screen).
*/
export default function DamageFormScreen({ navigation, route }) {
  const { isSuper } = useAuth();
  const [f, setF] = useState({
    branch_id: route.params?.branchId || 0, item_id: route.params?.itemId || 0,
    qty: '', reason: 'Expired', note: '', damage_date: ymd(new Date()),
    place: 'warehouse', shop_id: 0, supplier_id: 0,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  // Stock of the chosen branch (head office picks it first)
  const stock = useLoad(
    () => (isSuper && !f.branch_id ? Promise.resolve([]) : api.stock({ branch_id: f.branch_id }).then((r) => r.stock)),
    [f.branch_id],
  );
  // Shops and suppliers of that branch
  const noBranch = isSuper && !f.branch_id;
  const shops = useLoad(() => (noBranch ? Promise.resolve([]) : api.shops({ branch_id: f.branch_id }).then((r) => r.shops)), [f.branch_id]);
  const suppliers = useLoad(() => (noBranch ? Promise.resolve([]) : api.suppliers({ branch_id: f.branch_id }).then((r) => r.suppliers)), [f.branch_id]);
  // Picking a shop fills in its supplier (still changeable)
  const pickShop = (id, opt) => setF((p) => ({ ...p, shop_id: id, supplier_id: p.supplier_id || opt?.supplierId || 0 }));

  const item = (stock.data || []).find((x) => x.item_id === f.item_id);
  const n = Number(f.qty) || 0;
  const tooMuch = item && n > item.qty;
  const valid = (!isSuper || f.branch_id) && item && n > 0 && !tooMuch && isYmd(f.damage_date) && (f.place === 'warehouse' || f.shop_id);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveDamage({ ...f, shop_id: f.place === 'shop' ? f.shop_id : 0 });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title="Mark damaged" footer={<Footer><Button title="Move to damaged stock" onPress={save} loading={saving} disabled={!valid} /></Footer>}>
      <Text style={[s.hint, { marginTop: 0, marginBottom: 14, fontSize: 13 }]}>
        The quantity is taken out of stock and listed under Damaged stock. You can restore it later if it was a mistake.
      </Text>
      <BranchField value={f.branch_id}
        onChange={(b) => setF((p) => (b === p.branch_id ? p : { ...p, branch_id: b, item_id: 0, shop_id: 0, supplier_id: 0 }))} />
      <SelectField label="Item" value={f.item_id} onChange={set('item_id')} alwaysSearch searchPlaceholder="Search item or SKU"
        placeholder={isSuper && !f.branch_id ? 'Choose the branch first' : stock.loading ? 'Loading stock…' : 'Choose item'}
        options={(stock.data || []).map((x) => ({ value: x.item_id, label: x.name, sub: `In stock: ${qty(x.qty)} ${x.unit}${x.sku ? ` · ${x.sku}` : ''}` }))} />
      <Field label={item ? `Damaged quantity (${item.unit})` : 'Damaged quantity'} value={f.qty} onChangeText={set('qty')} keyboardType="decimal-pad"
        error={tooMuch ? `Only ${qty(item.qty)} ${item.unit} in stock` : ''}
        hint={item ? `In stock: ${qty(item.qty)} ${item.unit}` : undefined} />
      <Text style={s.label}>Where was it damaged?</Text>
      <Segmented value={f.place} onChange={set('place')}
        options={[{ value: 'warehouse', label: 'In the warehouse' }, { value: 'shop', label: 'At a shop' }]} />
      {f.place === 'shop' && (
        <SelectField label="Shop" value={f.shop_id} onChange={pickShop} alwaysSearch searchPlaceholder="Search shop, area"
          placeholder={noBranch ? 'Choose the branch first' : shops.loading ? 'Loading shops…' : 'Choose shop'}
          options={(shops.data || []).map((x) => ({
            value: x.id, label: x.name, sub: [x.area, x.supplier_name].filter(Boolean).join(' · '), supplierId: x.supplier_id || 0,
          }))} />
      )}
      <SelectField label="Order booker (optional)" value={f.supplier_id} onChange={set('supplier_id')} alwaysSearch searchPlaceholder="Search order bookers"
        placeholder={noBranch ? 'Choose the branch first' : 'No order booker'}
        options={[{ value: 0, label: 'No order booker' }, ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.phone }))]} />
      <ComboField label="Reason" value={f.reason} onChangeText={set('reason')} options={REASONS} listTitle="Reasons" placeholder="e.g. Expired" />
      <Field label="Date (YYYY-MM-DD)" value={f.damage_date} onChangeText={set('damage_date')} autoCapitalize="none"
        keyboardType="numbers-and-punctuation" error={f.damage_date && !isYmd(f.damage_date) ? 'Invalid date' : ''} />
      <Field label="Note (optional)" value={f.note} onChangeText={set('note')} placeholder="e.g. Found in delivery van" multiline />
      {item && n > 0 && !tooMuch && (
        <Card>
          <KV label="Stock after" value={`${qty(item.qty - n)} ${item.unit}`} />
          <KV label="Damaged value (cost)" value={money(n * item.cost_price)} bold tone="bad" />
        </Card>
      )}
    </Screen>
  );
}
