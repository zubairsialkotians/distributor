import React, { useState } from 'react';
import Toast from 'react-native-toast-message';
import { Text } from 'react-native';
import { Screen, Field, Button, Footer, Segmented, SectionTitle, BranchField, SelectField, s } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { ymd, isYmd } from '../services/format';

/*
  Add / edit a shop.
    params.shop     — editing
    params.branchId — head office: branch to preselect for a new shop
    params.supplierId — supplier to assign a new shop to (e.g. from a route form)
    params.returnTo — opened from "Add new shop" on a form: go back there with newShopId
  Head office picks the branch and can bring the shop's balance from the old software.
  Admins assign the shop to one supplier, or keep it for the branch (admins only);
  a supplier's own shops are only theirs (the server sets that).
*/
export default function ShopFormScreen({ navigation, route }) {
  const shop = route.params?.shop;
  const { isSupplier, isSuper, isBranchAdmin } = useAuth();
  const [f, setF] = useState({
    name: shop?.name || '', owner_name: shop?.owner_name || '', phone: shop?.phone || '',
    address: shop?.address || '', area: shop?.area || '',
    credit_limit: shop?.credit_limit ? String(shop.credit_limit) : '', status: shop?.status || 'active',
    branch_id: route.params?.branchId || shop?.branch_id || 0,
    supplier_id: shop ? shop.supplier_id || 0 : route.params?.supplierId || 0,
  });
  const [opening, setOpening] = useState({ side: 'owes', amount: '', date: ymd(new Date()), note: '' });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));
  const setO = (k) => (v) => setOpening((p) => ({ ...p, [k]: v }));

  // Suppliers of the shop's branch, to assign it to
  const suppliers = useLoad(
    () => (isSupplier || (isSuper && !f.branch_id) ? Promise.resolve([]) : api.suppliers({ branch_id: isSuper ? f.branch_id : 0 }).then((r) => r.suppliers)),
    [f.branch_id],
  );
  const supplierOptions = [
    { value: 0, label: isBranchAdmin ? 'Me (branch admin)' : 'Branch (no order booker)', sub: 'Only admins see this shop' },
    ...(suppliers.data || []).filter((x) => x.status === 'active' || x.id === f.supplier_id)
      .map((x) => ({ value: x.id, label: x.name, sub: 'Only this order booker (and admins) see this shop' })),
  ];
  const pickBranch = (b) => setF((p) => ({ ...p, branch_id: b, supplier_id: b === p.branch_id ? p.supplier_id : 0 }));

  const newBySuper = isSuper && !shop;
  const openingAmount = Number(opening.amount) || 0;
  const openingValid = !opening.amount.trim() || (!isNaN(Number(opening.amount)) && openingAmount >= 0);
  const valid = !newBySuper || (f.branch_id && openingValid && (!openingAmount || isYmd(opening.date)));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveShop({
        id: shop?.id, ...f,
        ...(newBySuper && openingAmount ? {
          opening_balance: openingAmount * (opening.side === 'advance' ? -1 : 1),
          opening_date: opening.date, opening_note: opening.note,
        } : {}),
      });
      Toast.show({ type: 'success', text1: r.message });
      // Opened from "Add new shop" on a form: go back and pre-select the new shop there
      if (!shop && route.params?.returnTo) {
        navigation.popTo(route.params.returnTo, { newShopId: r.id }, { merge: true });
      } else {
        navigation.goBack();
      }
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title={shop ? 'Edit shop' : 'New shop'} footer={(
      <Footer><Button title={shop ? 'Save changes' : 'Add shop'} onPress={save} loading={saving} disabled={!valid} /></Footer>
    )}>
      {newBySuper && <BranchField value={f.branch_id} onChange={pickBranch} />}
      {!isSupplier && (!isSuper || f.branch_id) ? (
        <SelectField label="Assigned to" value={f.supplier_id} onChange={set('supplier_id')} options={supplierOptions}
          placeholder={suppliers.loading ? 'Loading order bookers…' : 'Choose'} alwaysSearch searchPlaceholder="Search order bookers" />
      ) : isSupplier && !shop ? (
        <Text style={[s.hint, { marginTop: 0, marginBottom: 14, fontSize: 13 }]}>Only you (and your admins) will see this shop.</Text>
      ) : null}
      <Field label="Shop name" value={f.name} onChangeText={set('name')} />
      <Field label="Owner name" value={f.owner_name} onChangeText={set('owner_name')} />
      <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
      <Field label="Area / route" value={f.area} onChangeText={set('area')} placeholder="e.g. Saddar, Route 3" />
      <Field label="Address" value={f.address} onChangeText={set('address')} multiline />
      {!isSupplier && (
        <>
          <Field label="Credit limit" value={f.credit_limit} onChangeText={set('credit_limit')} keyboardType="decimal-pad"
            hint="Shown as a warning when confirming orders. 0 = no limit." />
          {shop && (
            <>
              <SectionTitle>Status</SectionTitle>
              <Segmented value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
            </>
          )}
        </>
      )}

      {/* Moving from other software: the shop's balance there (can be changed later from its ledger) */}
      {newBySuper && (
        <>
          <SectionTitle>Opening balance (optional)</SectionTitle>
          <Segmented value={opening.side} onChange={setO('side')}
            options={[{ value: 'owes', label: 'Shop owes us' }, { value: 'advance', label: 'Advance (we owe)' }]} />
          <Field label="Amount" value={opening.amount} onChangeText={setO('amount')} keyboardType="decimal-pad" placeholder="0"
            error={!openingValid ? 'Enter a valid amount' : ''} hint="The balance this shop had in your old software." />
          {!!openingAmount && (
            <>
              <Field label="As of date (YYYY-MM-DD)" value={opening.date} onChangeText={setO('date')} autoCapitalize="none"
                keyboardType="numbers-and-punctuation" error={opening.date && !isYmd(opening.date) ? 'Invalid date' : ''} />
              <Field label="Note (optional)" value={opening.note} onChangeText={setO('note')} placeholder="e.g. From old software" />
            </>
          )}
        </>
      )}
    </Screen>
  );
}
