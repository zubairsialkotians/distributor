import React, { useState } from 'react';
import { View, Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, Segmented, Card, KV, BranchField, s } from '../components/ui';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { money, ymd, isYmd } from '../services/format';

/*
  Head office: what one branch owed a vendor in the software used before this one.
  Vendor balances are kept per branch, so the opening balance is too.
  "We owe them" adds to what the branch owes; "Advance" is money paid ahead.
  params: { vendor, openings: [{ branch_id, amount, as_of, note }], branchId }
  Saving 0 removes it.
*/
export default function VendorOpeningBalanceScreen({ navigation, route }) {
  const { vendor, openings = [] } = route.params;
  const find = (b) => openings.find((o) => o.branch_id === b);

  const fill = (b) => {
    const o = find(b);
    return {
      branch_id: b,
      side: o && o.amount < 0 ? 'advance' : 'owe',
      amount: o ? String(Math.abs(o.amount)) : '',
      date: o?.as_of || ymd(new Date()),
      note: o?.note || '',
    };
  };
  const [f, setF] = useState(fill(route.params.branchId || 0));
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const current = find(f.branch_id);
  const validAmount = f.amount.trim() !== '' && !isNaN(Number(f.amount)) && Number(f.amount) >= 0;
  const value = (Number(f.amount) || 0) * (f.side === 'advance' ? -1 : 1);

  const save = async (v = value) => {
    setSaving(true);
    try {
      const r = await api.setVendorOpeningBalance({ vendor_id: vendor.id, branch_id: f.branch_id, amount: v, date: f.date, note: f.note });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (await confirmAction('Remove opening balance?', `${current.branch_name}'s balance with ${vendor.name} will change by ${money(-current.amount)}.`, 'Remove', true)) save(0);
  };

  return (
    <Screen title="Opening balance" subtitle={vendor.name} footer={(
      <Footer>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {!!current && <Button title="Remove" variant="outline" onPress={remove} disabled={saving} />}
          <Button title="Save" onPress={() => save()} loading={saving} style={{ flex: 1 }}
            disabled={!f.branch_id || !validAmount || !isYmd(f.date)} />
        </View>
      </Footer>
    )}>
      <Text style={[s.hint, { marginTop: 0, marginBottom: 14, fontSize: 13 }]}>
        What this branch owed {vendor.name} in your old software. It's added to the purchases and payments recorded here.
      </Text>
      <BranchField value={f.branch_id} onChange={(b) => setF(fill(b))} />
      {f.branch_id ? (
        <>
          <Segmented value={f.side} onChange={set('side')}
            options={[{ value: 'owe', label: 'We owe them' }, { value: 'advance', label: 'Advance (paid ahead)' }]} />
          <Field label="Amount" value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad" placeholder="0"
            error={f.amount && !validAmount ? 'Enter a valid amount' : ''} />
          <Field label="As of date (YYYY-MM-DD)" value={f.date} onChangeText={set('date')} autoCapitalize="none"
            keyboardType="numbers-and-punctuation" error={f.date && !isYmd(f.date) ? 'Invalid date' : ''}
            hint="The date of the balance in the old software." />
          <Field label="Note (optional)" value={f.note} onChangeText={set('note')} placeholder="e.g. From old software, ledger page 4" />
        </>
      ) : null}

      {openings.length > 0 && (
        <Card>
          <Text style={[s.label, { marginBottom: 4 }]}>Opening balances set</Text>
          {openings.map((o) => (
            <KV key={o.branch_id} label={o.branch_name} value={o.amount < 0 ? `${money(-o.amount)} advance` : money(o.amount)} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
