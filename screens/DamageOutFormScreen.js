import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, SelectField, Segmented, SectionTitle, Card, KV, ListItem, s } from '../components/ui';
import { useLoad } from '../components/useData';
import { api } from '../services/api';
import { money, qty, ymd, isYmd } from '../services/format';

/*
  Damage out: hand damaged items to a vendor for their value. They leave the damaged list
  (stock doesn't change) and show on the vendor's sheet:
    cash   — the vendor paid us; what we owe them doesn't change
    deduct — lowers what the branch owes the vendor, like a payment
  params: { entries: damaged entries (one branch) }
*/
export default function DamageOutFormScreen({ navigation, route }) {
  const entries = route.params.entries;
  const value = entries.reduce((a, d) => a + (Number(d.value) || 0), 0);
  const vendors = useLoad(() => api.vendors({ active: 1, branch_id: entries[0]?.branch_id }).then((r) => r.vendors));
  const [f, setF] = useState({ vendor_id: 0, amount: String(Math.round(value * 100) / 100), settle: 'cash', date: ymd(new Date()), note: '' });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const vendor = (vendors.data || []).find((x) => x.id === f.vendor_id);
  const amount = Number(f.amount) || 0;
  const valid = f.vendor_id && amount > 0 && isYmd(f.date);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.claimDamages({ ids: entries.map((d) => d.id), ...f });
      Toast.show({ type: 'success', text1: 'Damaged out', text2: r.message, visibilityTime: 5000 });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title="Damage out" subtitle={`${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} · ${entries[0]?.branch_name || ''}`}
      footer={<Footer><Button title="Damage out" icon="checkmark-outline" onPress={save} loading={saving} disabled={!valid} /></Footer>}>
      <SectionTitle>Damaged items</SectionTitle>
      {entries.map((d) => (
        <ListItem key={d.id} icon="warning-outline" title={d.item_name} subtitle={[d.reason, d.note].filter(Boolean).join(' · ')}
          right={`${qty(d.qty)} ${d.unit}`} rightSub={money(d.value)} />
      ))}

      <SectionTitle>Vendor</SectionTitle>
      <SelectField label="Vendor" value={f.vendor_id} onChange={set('vendor_id')} placeholder={vendors.loading ? 'Loading vendors…' : 'Choose vendor'}
        alwaysSearch searchPlaceholder="Search vendors"
        options={(vendors.data || []).map((x) => ({ value: x.id, label: x.name, sub: [x.category, x.balance ? `you owe ${money(x.balance)}` : null].filter(Boolean).join(' · ') }))} />
      <Field label="Amount" value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad"
        hint={`Cost value of these items: ${money(value)}. Change it if the vendor pays a different amount.`} />

      <SectionTitle>How the vendor settles</SectionTitle>
      <Segmented value={f.settle} onChange={set('settle')}
        options={[{ value: 'cash', label: 'Vendor paid us cash' }, { value: 'deduct', label: 'Deduct from what we owe' }]} />
      <Text style={[s.hint, { marginTop: -4, marginBottom: 14, fontSize: 13 }]}>
        {f.settle === 'cash'
          ? "Shown on the vendor's sheet as cash received. What you owe them doesn't change."
          : "Lowers what this branch owes the vendor, like a payment."}
      </Text>
      <Field label="Date (YYYY-MM-DD)" value={f.date} onChangeText={set('date')} autoCapitalize="none"
        keyboardType="numbers-and-punctuation" error={f.date && !isYmd(f.date) ? 'Invalid date' : ''} />
      <Field label="Note (optional)" value={f.note} onChangeText={set('note')} placeholder="e.g. Claim slip #, collected by" />

      {vendor && amount > 0 && (
        <Card>
          <KV label="Vendor" value={vendor.name} />
          <KV label={f.settle === 'cash' ? 'Cash to collect' : 'Deducted from balance'} value={money(amount)} bold tone="good" />
          {f.settle === 'deduct' && <KV label="You'll owe them" value={money((vendor.balance || 0) - amount)} />}
        </Card>
      )}
    </Screen>
  );
}
