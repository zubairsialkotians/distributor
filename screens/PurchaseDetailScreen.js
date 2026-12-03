import React from 'react';
import { View, Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Card, KV, Loading, ErrorBox, SectionTitle, Button, ListItem } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { ReceiptThumb, pickReceipt } from '../components/Receipt';
import { money, qty, niceDate } from '../services/format';
import { colors } from '../theme';

// Bottom of "Items received": item count, total quantity (with the unit when every
// line uses the same one) and the items amount
function ItemsFooter({ lines }) {
  const units = [...new Set(lines.map((l) => l.unit).filter(Boolean))];
  const totalQty = lines.reduce((a, l) => a + (Number(l.qty) || 0), 0);
  const amount = lines.reduce((a, l) => a + (Number(l.line_total) || 0), 0);
  const cell = { flex: 1 };
  const label = { color: colors.muted, fontSize: 12 };
  const value = { fontWeight: '800', color: colors.text, fontSize: 15, marginTop: 2 };
  return (
    <View style={{ flexDirection: 'row', borderTopWidth: 1.5, borderTopColor: colors.text, paddingVertical: 10, marginTop: 2 }}>
      <View style={cell}>
        <Text style={label}>Items</Text>
        <Text style={value}>{lines.length}</Text>
      </View>
      <View style={cell}>
        <Text style={label}>Total qty</Text>
        <Text style={value}>{qty(totalQty)}{units.length === 1 ? ` ${units[0]}` : ''}</Text>
        {units.length > 1 && <Text style={[label, { fontSize: 11 }]}>mixed units</Text>}
      </View>
      <View style={[cell, { alignItems: 'flex-end' }]}>
        <Text style={label}>Total amount</Text>
        <Text style={value}>{money(amount)}</Text>
      </View>
    </View>
  );
}

export default function PurchaseDetailScreen({ navigation, route }) {
  const { isSuper } = useAuth();
  const { data: p, loading, error, reload, refresh, refreshing } = useLoad(() => api.purchase(route.params.id).then((r) => r.purchase), [route.params.id]);
  const paid = (p?.payments || []).reduce((a, x) => a + x.amount, 0);

  // A payment saved without its receipt: attach one now (screenshot from the gallery)
  const addReceipt = async (x) => {
    const r = await pickReceipt('library');
    if (!r) return;
    try {
      const res = await api.attachVendorReceipt(x.id, r.base64);
      Toast.show({ type: 'success', text1: res.message });
      reload();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save the receipt', text2: e.message });
    }
  };

  // Head office only: undo a wrong purchase (stock comes back out, the payment made with it goes too)
  const remove = async () => {
    const ok = await confirmAction(
      'Delete purchase?',
      `Invoice ${p.invoice_no} from ${p.vendor_name}. The ${p.lines.length} item${p.lines.length === 1 ? '' : 's'} are taken back out of stock${paid > 0 ? ` and the ${money(paid)} paid with it is removed` : ''}. This cannot be undone.`,
      'Delete', true,
    );
    if (!ok) return;
    try {
      const r = await api.deletePurchase(p.id);
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not delete', text2: e.message });
    }
  };

  return (
    <Screen title={p ? `Invoice ${p.invoice_no}` : 'Purchase'} subtitle={p?.vendor_name} onRefresh={refresh} refreshing={refreshing}>
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <Card>
            <KV label="Vendor" value={p.vendor_name} />
            <KV label="Invoice no." value={p.invoice_no} />
            <KV label="Invoice date" value={niceDate(p.invoice_date, false)} />
            {isSuper && <KV label="Branch" value={p.branch_name} />}
            <KV label="Recorded by" value={`${p.by} · ${niceDate(p.created_at)}`} />
          </Card>

          <SectionTitle>Items received</SectionTitle>
          <Card style={{ paddingVertical: 4 }}>
            {p.lines.map((l, i) => (
              <View key={`${l.item_id}-${i}`} style={{ flexDirection: 'row', paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '600', color: colors.text }}>{l.name}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>
                    {[l.sku, `${qty(l.qty)} ${l.unit} × ${money(l.rate)}`].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Text style={{ fontWeight: '700', color: colors.text }}>{money(l.line_total)}</Text>
              </View>
            ))}
            <ItemsFooter lines={p.lines} />
          </Card>

          <Card>
            <KV label="Items total (gross)" value={money(p.gross)} />
            {p.st_amount > 0 && <KV label={`Sales tax ${p.st_percent}%`} value={`+${money(p.st_amount)}`} />}
            {p.wht_amount > 0 && <KV label={`W.H tax ${p.wht_percent}%`} value={`+${money(p.wht_amount)}`} />}
            {(p.st_amount > 0 || p.wht_amount > 0) && <KV label="Amount after tax" value={money(p.after_tax)} />}
            {p.comp_amount > 0 && <KV label={`Compensation${p.comp_type === 'percent' ? ` ${p.comp_value}%` : ''}`} value={`-${money(p.comp_amount)}`} tone="good" />}
            {p.freight > 0 && <KV label="Freight paid (deducted)" value={`-${money(p.freight)}`} tone="good" />}
            <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
            <KV label="Invoice total" value={money(p.total)} bold />
            <KV label="Paid with invoice" value={money(paid)} tone="good" />
            {p.payments.map((x) => (
              <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
                <Text style={{ flex: 1, color: colors.muted, fontSize: 13 }}>
                  {money(x.amount)} · {x.method}{x.receipt_url ? ' · tap to view receipt' : ' · no receipt'}
                </Text>
                {x.receipt_url ? <ReceiptThumb url={x.receipt_url} size={48} />
                  : <Button small variant="ghost" icon="attach-outline" title="Add receipt" onPress={() => addReceipt(x)} />}
              </View>
            ))}
            <KV label="Went on credit" value={money(Math.max(0, p.total - paid))} tone={p.total - paid > 0 ? 'bad' : 'good'} />
            {!!p.note && <Text style={{ color: colors.muted, marginTop: 6 }}>{p.note}</Text>}
          </Card>

          <ListItem icon="id-card-outline" title={`${p.vendor_name} · credit history`} subtitle="All purchases and payments with this vendor"
            onPress={() => navigation.navigate('VendorLedger', { id: p.vendor_id })} />

          {isSuper && <Button title="Delete purchase" variant="outline" icon="trash-outline" style={{ marginTop: 16 }} onPress={remove} />}
        </>
      )}
    </Screen>
  );
}
