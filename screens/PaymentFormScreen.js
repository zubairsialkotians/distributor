import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, SelectField, Segmented, Card, KV } from '../components/ui';
import { useLoad } from '../components/useData';
import { api } from '../services/api';
import { money, ymd, isYmd } from '../services/format';
import { colors } from '../theme';

export default function PaymentFormScreen({ navigation, route }) {
  const order = route.params?.order; // { id, order_no, due } when collecting for one order
  const [shopId, setShopId] = useState(route.params?.shop?.id || 0);
  const [amount, setAmount] = useState(order?.due > 0 ? String(order.due) : '');
  const [method, setMethod] = useState('cash');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(ymd(new Date()));
  const [saving, setSaving] = useState(false);
  const shops = useLoad(() => api.shops().then((r) => r.shops));
  const shop = (shops.data || []).find((x) => x.id === shopId) || route.params?.shop;
  const amt = parseFloat(amount) || 0;

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.savePayment({ shop_id: shopId, order_id: order?.id, amount: amt, method, note, paid_at: date });
      Toast.show({ type: 'success', text1: r.message, text2: `${money(amt)} from ${shop?.name}` });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title="Collect payment" subtitle={order ? `For order ${order.order_no} · due ${money(order.due)}` : undefined} footer={<Footer><Button title="Save payment" variant="success" onPress={save} loading={saving} disabled={!shopId || amt <= 0 || !isYmd(date)} /></Footer>}>
      <SelectField
        label="Shop" value={shopId} onChange={order ? () => {} : setShopId} placeholder={shops.loading ? 'Loading shops…' : 'Choose shop'}
        options={[...(shops.data || [])].sort((a, b) => b.balance - a.balance).map((x) => ({
          value: x.id, label: x.name, sub: [x.area, x.balance ? `owes ${money(x.balance)}` : 'no balance'].filter(Boolean).join(' · '),
        }))}
      />
      {order ? (
        <Card>
          <KV label={`Order ${order.order_no}`} value={money(order.total)} />
          {order.paid > 0 && <KV label="Already paid" value={money(order.paid)} tone="good" />}
          <KV label="Due on this order" value={money(order.due)} tone="bad" />
          {amt > 0 && <KV label={amt > order.due ? 'Extra (towards old balance)' : 'Due after this payment'} value={money(Math.abs(order.due - amt))} bold />}
          {order.status === 'pending' && (
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>
              The order is still pending, so this payment reaches the shop's balance when the order is confirmed.
            </Text>
          )}
        </Card>
      ) : shop && (
        <Card>
          <KV label="Current balance" value={money(shop.balance)} tone={shop.balance > 0 ? 'bad' : 'good'} />
          {amt > 0 && <KV label="After this payment" value={money(shop.balance - amt)} bold />}
          {shop.balance > 0 && (
            <Text style={{ color: colors.primary, fontWeight: '700', marginTop: 6 }} onPress={() => setAmount(String(shop.balance))}>
              Received full balance
            </Text>
          )}
        </Card>
      )}
      <Field label="Amount received" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
      <Segmented value={method} onChange={setMethod} options={[
        { value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' }, { value: 'cheque', label: 'Cheque' }, { value: 'online', label: 'Online' },
      ]} />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" error={date && !isYmd(date) ? 'Invalid date' : ''} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="Cheque no., reference…" />
    </Screen>
  );
}
