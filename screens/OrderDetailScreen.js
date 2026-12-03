import React, { useState } from 'react';
import { View, Text, Modal } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Card, KV, Badge, Loading, ErrorBox, SectionTitle, Button, Footer, Field, s } from '../components/ui';
import { KeyboardSafeView } from '../components/keyboard';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { money, qty, niceDate } from '../services/format';
import { adjLabel } from '../services/pricing';
import { colors } from '../theme';

export default function OrderDetailScreen({ navigation, route }) {
  const { isAdmin, isSupplier, isSuper } = useAuth();
  const { data: o, loading, error, reload, refresh, refreshing } = useLoad(
    () => api.order(route.params.id).then((r) => r.order), [route.params.id],
  );
  const [busy, setBusy] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');

  const setStatus = async (status, why) => {
    setBusy(status);
    try {
      const r = await api.setOrderStatus(o.id, status, why);
      Toast.show({ type: 'success', text1: r.message });
      setCancelOpen(false);
      reload();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not update order', text2: e.message, visibilityTime: 6000 });
    } finally {
      setBusy('');
    }
  };

  const confirm = async () => {
    const after = o.shop_balance + o.total;
    const overLimit = o.shop_credit_limit > 0 && after > o.shop_credit_limit;
    const ok = await confirmAction(
      'Confirm order?',
      `Stock will be deducted and ${money(o.total)} added to ${o.shop_name}'s account.` +
        (overLimit ? `\n\nWarning: balance becomes ${money(after)}, over the credit limit of ${money(o.shop_credit_limit)}.` : ''),
      'Confirm',
    );
    if (ok) setStatus('confirmed');
  };

  if (loading) return <Screen title="Order"><Loading /></Screen>;
  if (error) return <Screen title="Order"><ErrorBox message={error} onRetry={reload} /></Screen>;

  // Older server versions don't send payment fields
  o.payments = o.payments || [];
  o.paid = o.paid || 0;
  o.due = o.due ?? o.total;

  const canEdit = o.status === 'pending';
  const actions = [];
  if (isAdmin && o.status === 'pending') {
    actions.push(<Button key="c" title="Confirm order" variant="success" icon="checkmark-circle-outline" loading={busy === 'confirmed'} onPress={confirm} style={{ flex: 1 }} />);
  }
  if (isAdmin && o.status === 'confirmed') {
    actions.push(<Button key="d" title="Mark delivered" variant="success" icon="checkmark-done-outline" loading={busy === 'delivered'}
      onPress={() => setStatus('delivered')} style={{ flex: 1 }} />);
  }
  if ((o.status === 'pending') || (isAdmin && o.status === 'confirmed')) {
    actions.push(<Button key="x" title="Cancel" variant="outline" onPress={() => setCancelOpen(true)} style={{ flex: actions.length ? 0 : 1, minWidth: 100 }} />);
  }

  return (
    <Screen
      title={o.order_no}
      subtitle={o.branch_name}
      onRefresh={refresh} refreshing={refreshing}
      footer={actions.length ? <Footer><View style={{ flexDirection: 'row', gap: 10 }}>{actions}</View></Footer> : null}
    >
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.black, flex: 1 }} onPress={() => navigation.navigate('ShopLedger', { id: o.shop_id })}>
            {o.shop_name}
          </Text>
          <Badge status={o.status} />
        </View>
        <Text style={s.itemSub}>{[o.shop_area, o.shop_address, o.shop_phone].filter(Boolean).join(' · ')}</Text>
        <View style={{ height: 8 }} />
        <KV label="Booked by" value={o.supplier_name || '—'} />
        <KV label="Booked" value={niceDate(o.created_at)} />
        {!!o.confirmed_at && <KV label="Confirmed" value={`${niceDate(o.confirmed_at)}${o.confirmed_by ? ` · ${o.confirmed_by}` : ''}`} />}
        {!!o.delivered_at && <KV label="Delivered" value={niceDate(o.delivered_at)} />}
        {o.status === 'cancelled' && !!o.cancel_reason && <KV label="Cancel reason" value={o.cancel_reason} tone="bad" />}
        <KV label="Shop balance" value={money(o.shop_balance)} tone={o.shop_balance > 0 ? 'bad' : 'good'} />
      </Card>

      {route.params.justBooked && (
        <Text style={{ color: colors.success, fontWeight: '700', textAlign: 'center', marginBottom: 6 }}>Order booked. Send the bill to the shop:</Text>
      )}
      <Button testID="preview-bill" title="Preview bill · share on WhatsApp" icon="receipt-outline" variant={route.params.justBooked ? 'success' : 'ghost'}
        onPress={() => navigation.navigate('Bill', { id: o.id })} style={{ marginBottom: 6 }} />

      <SectionTitle right={canEdit ? <Button small variant="ghost" icon="create-outline" title="Edit" onPress={() => navigation.navigate('OrderForm', { orderId: o.id })} /> : null}>
        Items
      </SectionTitle>
      <Card style={{ paddingVertical: 6 }}>
        {o.items.map((it, i) => (
          <View key={it.id} style={{ flexDirection: 'row', paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{it.name}</Text>
              <Text style={s.itemMeta}>{qty(it.qty)} {it.unit} × {money(it.price)}{it.cost != null && o.status !== 'pending' && o.status !== 'cancelled' ? ` · cost ${money(it.cost)}` : ''}</Text>
              {it.discount_amount > 0 && (
                <Text style={[s.itemMeta, { color: colors.success }]}>
                  Discount {adjLabel(it.discount_type, it.discount_value, money)} · -{money(it.discount_amount)}
                </Text>
              )}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              {it.discount_amount > 0 && <Text style={{ color: colors.faint, fontSize: 12, textDecorationLine: 'line-through' }}>{money(it.gross)}</Text>}
              <Text style={{ fontWeight: '700', color: colors.text }}>{money(it.line_total)}</Text>
            </View>
          </View>
        ))}
      </Card>

      <Card>
        {o.items_discount > 0 && <KV label="Items before discount" value={money(o.subtotal + o.items_discount)} />}
        {o.items_discount > 0 && <KV label="Item discounts" value={`-${money(o.items_discount)}`} tone="good" />}
        <KV label="Subtotal" value={money(o.subtotal)} />
        {o.discount > 0 && <KV label={`Order discount${o.discount_type === 'percent' ? ` (${o.discount_value}%)` : ''}`} value={`-${money(o.discount)}`} tone="good" />}
        {o.tax_amount > 0 && <KV label={`Tax${o.tax_type === 'percent' ? ` (${o.tax_value}%)` : ''}`} value={`+${money(o.tax_amount)}`} />}
        {o.service_amount > 0 && <KV label={`Service charges${o.service_type === 'percent' ? ` (${o.service_value}%)` : ''}`} value={`+${money(o.service_amount)}`} />}
        <KV label="Total" value={money(o.total)} bold />
        {o.profit != null && <KV label="Profit" value={money(o.profit)} tone={o.profit >= 0 ? 'good' : 'bad'} />}
      </Card>
      <SectionTitle right={!isSuper && o.status !== 'cancelled' && o.due > 0 ? (
        <Button small variant="success" icon="cash-outline" title="Collect"
          onPress={() => navigation.navigate('PaymentForm', {
            shop: { id: o.shop_id, name: o.shop_name, balance: o.shop_balance },
            order: { id: o.id, order_no: o.order_no, total: o.total, paid: o.paid, due: o.due, status: o.status },
          })} />
      ) : null}>
        Payment
      </SectionTitle>
      <Card>
        {o.payments.map((p) => (
          <KV key={p.id} label={`${niceDate(p.paid_at, false)} · ${p.method}${p.collector_name ? ` · ${p.collector_name}` : ''}`} value={money(p.amount)} tone="good" />
        ))}
        {o.payments.length > 0 && <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />}
        <KV label="Paid" value={money(o.paid)} tone={o.paid > 0 ? 'good' : undefined} />
        <KV label={o.due >= 0 ? 'Due on this order' : 'Paid extra (towards old balance)'} value={money(Math.abs(o.due))} bold tone={o.due > 0 ? 'bad' : 'good'} />
        {o.status === 'pending' && o.paid > 0 && (
          <Text style={[s.itemMeta, { marginTop: 4 }]}>This payment is applied to the shop's balance when the order is confirmed.</Text>
        )}
      </Card>

      {!!o.note && <Card><Text style={s.label}>Note</Text><Text style={{ color: colors.text }}>{o.note}</Text></Card>}

      {isSupplier && o.status === 'pending' && (
        <Text style={{ color: colors.muted, textAlign: 'center', marginTop: 4 }}>Waiting for your branch admin to confirm</Text>
      )}

      <Modal visible={cancelOpen} transparent animationType="fade" onRequestClose={() => setCancelOpen(false)}>
        <KeyboardSafeView modal style={[s.modalBack, { justifyContent: 'center', padding: 24 }]}>
          <View style={[s.card, { padding: 18 }]}>
            <Text style={[s.sheetTitle, { marginBottom: 8 }]}>Cancel order?</Text>
            {o.status === 'confirmed' && <Text style={{ color: colors.muted, marginBottom: 10 }}>Stock will be returned and the shop's balance reduced.</Text>}
            {o.paid > 0 && (
              <Text style={{ color: colors.warning, marginBottom: 10 }}>
                {money(o.paid)} was collected with this order. It stays on {o.shop_name}'s account as an advance.
              </Text>
            )}
            <Field label="Reason (optional)" value={reason} onChangeText={setReason} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Keep" variant="outline" onPress={() => setCancelOpen(false)} style={{ flex: 1 }} />
              <Button title="Cancel order" variant="danger" loading={busy === 'cancelled'} onPress={() => setStatus('cancelled', reason)} style={{ flex: 1 }} />
            </View>
          </View>
        </KeyboardSafeView>
      </Modal>
    </Screen>
  );
}
