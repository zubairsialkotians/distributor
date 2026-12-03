import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, Segmented, Card, KV, BranchField } from '../components/ui';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { ReceiptPicker } from '../components/Receipt';
import { money, ymd, isYmd } from '../services/format';
import { colors } from '../theme';

// Money paid to a vendor against what we owe them
export default function VendorPaymentFormScreen({ navigation, route }) {
  const { isSuper } = useAuth();
  const v = route.params.vendor;
  const [branchId, setBranchId] = useState(route.params?.branchId || 0);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(ymd(new Date()));
  const [receipt, setReceipt] = useState(null); // { uri, base64 } optional
  const [saving, setSaving] = useState(false);
  const amt = parseFloat(amount) || 0;

  const save = async () => {
    if (!isSuper) {
      const ok = await confirmAction('Save payment?', `${money(amt)} to ${v.name}. Only head office can delete it after it's saved.`, 'Save');
      if (!ok) return;
    }
    setSaving(true);
    try {
      const r = await api.saveVendorPayment({
        vendor_id: v.id, branch_id: branchId, amount: amt, method, note, paid_at: date, ...(receipt ? { receipt: receipt.base64 } : {}),
      });
      Toast.show({ type: 'success', text1: r.message, text2: `${money(amt)} to ${v.name}` });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title="Pay vendor" subtitle={v.name}
      footer={<Footer><Button title="Save payment" variant="success" onPress={save} loading={saving}
        disabled={amt <= 0 || !isYmd(date) || (isSuper && !branchId)} /></Footer>}>
      <BranchField value={branchId} onChange={setBranchId} />
      <Card>
        <KV label="You owe now" value={money(v.balance)} tone={v.balance > 0 ? 'bad' : 'good'} />
        {amt > 0 && <KV label="After this payment" value={money(v.balance - amt)} bold />}
        {v.balance > 0 && (
          <Text style={{ color: colors.primary, fontWeight: '700', marginTop: 6 }} onPress={() => setAmount(String(v.balance))}>
            Pay full balance
          </Text>
        )}
      </Card>
      <Field label="Amount paid" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
      <Segmented value={method} onChange={setMethod} options={[
        { value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' }, { value: 'cheque', label: 'Cheque' }, { value: 'online', label: 'Online' },
      ]} />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" error={date && !isYmd(date) ? 'Invalid date' : ''} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Cheque no., bank reference…" />
      <ReceiptPicker value={receipt} onChange={setReceipt} />
    </Screen>
  );
}
