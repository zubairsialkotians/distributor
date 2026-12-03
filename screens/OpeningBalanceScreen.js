import React, { useState } from 'react';
import { View, Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, Segmented, Card, KV, s } from '../components/ui';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { money, ymd, isYmd } from '../services/format';

/*
  Head office: the balance a shop had in the software used before this one.
  "Owes us" adds to the shop's credit; "Advance" is money the shop had paid ahead.
  It's added on top of the orders and payments recorded here, and shows as the first
  line of the shop's ledger. Saving 0 removes it.
*/
export default function OpeningBalanceScreen({ navigation, route }) {
  const shop = route.params.shop;
  const current = Number(shop.opening_balance) || 0;
  const [side, setSide] = useState(current < 0 ? 'advance' : 'owes');
  const [amount, setAmount] = useState(current ? String(Math.abs(current)) : '');
  const [date, setDate] = useState(shop.opening_date || ymd(new Date()));
  const [note, setNote] = useState(shop.opening_note || '');
  const [saving, setSaving] = useState(false);

  const value = (Number(amount) || 0) * (side === 'advance' ? -1 : 1);
  const validAmount = amount.trim() !== '' && !isNaN(Number(amount)) && Number(amount) >= 0;
  const newBalance = (Number(shop.balance) || 0) - current + value;

  const save = async (v = value) => {
    setSaving(true);
    try {
      const r = await api.setOpeningBalance({ shop_id: shop.id, amount: v, date, note });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (await confirmAction('Remove opening balance?', `${shop.name}'s balance will change by ${money(-current)}.`, 'Remove', true)) save(0);
  };

  return (
    <Screen title="Opening balance" subtitle={shop.name} footer={(
      <Footer>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {!!current && <Button title="Remove" variant="outline" onPress={remove} disabled={saving} />}
          <Button title="Save" onPress={() => save()} loading={saving} disabled={!validAmount || !isYmd(date)} style={{ flex: 1 }} />
        </View>
      </Footer>
    )}>
      <Text style={[s.hint, { marginTop: 0, marginBottom: 14, fontSize: 13 }]}>
        The balance this shop had in your old software. It's added to the orders and payments recorded here.
      </Text>
      <Segmented value={side} onChange={setSide}
        options={[{ value: 'owes', label: 'Shop owes us' }, { value: 'advance', label: 'Advance (we owe)' }]} />
      <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0"
        error={amount && !validAmount ? 'Enter a valid amount' : ''} />
      <Field label="As of date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none"
        keyboardType="numbers-and-punctuation" error={date && !isYmd(date) ? 'Invalid date' : ''}
        hint="The date of the balance in the old software." />
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. From old software, ledger page 12" />

      {validAmount && (
        <Card>
          <KV label="Opening balance" value={value < 0 ? `${money(-value)} advance` : money(value)} />
          <KV label="Balance after saving" value={newBalance < 0 ? `${money(-newBalance)} advance` : money(newBalance)} bold
            tone={newBalance > 0 ? 'bad' : 'good'} />
        </Card>
      )}
    </Screen>
  );
}
