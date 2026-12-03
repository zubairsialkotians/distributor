import React, { useState } from 'react';
import Toast from 'react-native-toast-message';
import { Screen, Field, ComboField, Button, Footer, SectionTitle, Segmented, BranchField } from '../components/ui';
import { useAuth } from '../components/AuthContext';
import { ymd, isYmd } from '../services/format';
import { useLoad } from '../components/useData';
import { api } from '../services/api';

// Add / edit a vendor. Opened from "Add new vendor" on the purchase form (returnTo),
// it goes back there with the new vendor selected. Head office adding a vendor from the
// old software can set one branch's opening balance (more from the vendor's ledger later).
export default function VendorFormScreen({ navigation, route }) {
  const vendor = route.params?.vendor;
  const { isSuper } = useAuth();
  const [opening, setOpening] = useState({ branch_id: route.params?.branchId || 0, side: 'owe', amount: '', date: ymd(new Date()), note: '' });
  const setO = (k) => (v) => setOpening((p) => ({ ...p, [k]: v }));
  const withOpening = isSuper && !vendor;
  const openingAmount = Number(opening.amount) || 0;
  const openingOk = !opening.amount.trim()
    || (!isNaN(Number(opening.amount)) && openingAmount >= 0 && (!openingAmount || (opening.branch_id && isYmd(opening.date))));
  const saved = useLoad(() => (route.params?.categories ? Promise.resolve(route.params.categories) : api.vendors().then((r) => r.categories)));
  const [f, setF] = useState({
    name: vendor?.name || '', phone: vendor?.phone || '', email: vendor?.email || '',
    address: vendor?.address || '', category: vendor?.category || '', status: vendor?.status || 'active',
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveVendor({
        id: vendor?.id, ...f,
        ...(withOpening && openingAmount ? {
          opening_balance: openingAmount * (opening.side === 'advance' ? -1 : 1),
          opening_branch_id: opening.branch_id, opening_date: opening.date, opening_note: opening.note,
        } : {}),
      });
      Toast.show({ type: 'success', text1: r.message });
      if (!vendor && route.params?.returnTo) {
        navigation.popTo(route.params.returnTo, { newVendorId: r.id }, { merge: true });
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
    <Screen title={vendor ? 'Edit vendor' : 'New vendor'}
      footer={<Footer><Button title={vendor ? 'Save changes' : 'Add vendor'} onPress={save} loading={saving} disabled={!f.name.trim() || (withOpening && !openingOk)} /></Footer>}>
      <Field label="Company name" value={f.name} onChangeText={set('name')} placeholder="e.g. Nestlé Pakistan" />
      <ComboField label="What they supply" value={f.category} onChangeText={set('category')} options={saved.data || []}
        listTitle="Saved categories" placeholder="e.g. Beverages, Biscuits"
        hint="Tap ▾ to pick one used before, or type a new one." />
      <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
      <Field label="Email" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
      <Field label="Address" value={f.address} onChangeText={set('address')} multiline />
      {vendor && (
        <>
          <SectionTitle>Status</SectionTitle>
          <Segmented value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
        </>
      )}
      {withOpening && (
        <>
          <SectionTitle>Opening balance (optional)</SectionTitle>
          <Segmented value={opening.side} onChange={setO('side')}
            options={[{ value: 'owe', label: 'We owe them' }, { value: 'advance', label: 'Advance (paid ahead)' }]} />
          <Field label="Amount" value={opening.amount} onChangeText={setO('amount')} keyboardType="decimal-pad" placeholder="0"
            hint="What one branch owed this vendor in your old software. Add other branches from the vendor's page." />
          {!!openingAmount && (
            <>
              <BranchField value={opening.branch_id} onChange={setO('branch_id')} error={!opening.branch_id ? 'Choose the branch' : ''} />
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
