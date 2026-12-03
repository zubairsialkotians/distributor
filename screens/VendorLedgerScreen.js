import React, { useState } from 'react';
import { View, Text, Linking, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { Screen, Card, KV, ListItem, Loading, ErrorBox, Empty, SectionTitle, Button, HeaderButton, BranchFilter, DateRangeBar, Stat, StatGrid, ChipRow, Chip, SearchBar } from '../components/ui';
import { vendorStatement } from '../services/documents';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { ReceiptThumb, pickReceipt } from '../components/Receipt';
import { money, qty, niceDate, rangeFor, rangeLabel } from '../services/format';
import { colors } from '../theme';

// One vendor: what we bought, what we paid, and the running balance we owe
export default function VendorLedgerScreen({ navigation, route }) {
  const { isSuper, branches, user } = useAuth();
  const [branchId, setBranchId] = useState(route.params?.branchId || 0);
  // The period filters the credit history and the freight / tax totals; the balance at
  // the top is always the full balance
  const [range, setRange] = useState(rangeFor('all'));
  const [type, setType] = useState('all'); // all | purchase | payment
  const [invoice, setInvoice] = useState(''); // invoice no.: that invoice and the payments made with it
  const { data, loading, error, refresh, refreshing, reload } = useLoad(
    () => api.vendorLedger(route.params.id, { branch_id: branchId, from: range.from, to: range.to }),
    [route.params.id, branchId, range.from, range.to],
  );
  const sum = data?.summary;
  const [openPay, setOpenPay] = useState(null); // payment entry shown in the sheet
  const v = data?.vendor;
  const st = data ? vendorStatement(data.entries, range, type, invoice) : null;
  const shown = st ? st.rows.slice().reverse() : []; // newest first on screen

  // Printable statement of exactly what's filtered
  const preview = () => navigation.navigate('VendorStatementPreview', {
    vendorId: v.id, branchId, range: { from: range.from, to: range.to }, type, showBranch: isSuper && !branchId,
    labels: {
      period: rangeLabel(range),
      from: range.from,
      invoice: invoice.trim(),
      branch: isSuper ? (branchId ? branches.find((b) => b.id === branchId)?.name || '' : 'All branches') : user.branch?.name || '',
    },
  });

  // Head office: remove a wrong payment
  const removePayment = async (e) => {
    const ok = await confirmAction('Delete payment?', `${money(e.credit)} · ${e.ref} on ${niceDate(e.date, false)}. The vendor balance goes back up.`, 'Delete', true);
    if (!ok) return;
    try {
      const r = await api.deleteVendorPayment(e.id);
      Toast.show({ type: 'success', text1: r.message });
      setOpenPay(null);
      reload();
    } catch (err) {
      Toast.show({ type: 'error', text1: 'Could not delete', text2: err.message });
    }
  };

  return (
    <Screen
      title={v?.name || 'Vendor'}
      subtitle={v?.category || undefined}
      right={v && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <BranchFilter value={branchId} onChange={setBranchId} />
          <HeaderButton icon="create-outline" onPress={() => navigation.navigate('VendorForm', { vendor: v })} />
        </View>
      )}
      onRefresh={refresh} refreshing={refreshing}
    >
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <Card>
            {!!v.opening_balance && (
              <KV label={v.opening_balance > 0 ? 'Opening balance' : 'Opening advance'} value={money(Math.abs(v.opening_balance))} />
            )}
            <KV label="Total purchased" value={money(v.purchases_total)} />
            <KV label="Total paid" value={money(v.paid)} tone="good" />
            <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
            <KV label={v.balance >= 0 ? 'You owe' : 'Advance paid'} value={money(Math.abs(v.balance))} bold tone={v.balance > 0 ? 'bad' : 'good'} />
            {!!v.last_payment && <Text style={{ color: colors.faint, fontSize: 12, marginTop: 4 }}>Last payment {niceDate(v.last_payment, false)}</Text>}
          </Card>

          {/* Head office: balances carried over from the old software, per branch */}
          {isSuper && (
            <Button title={data.openings?.length ? 'Edit opening balances' : 'Add opening balance'} icon="archive-outline"
              variant="outline" small style={{ marginBottom: 12 }}
              onPress={() => navigation.navigate('VendorOpeningBalance', { vendor: v, openings: data.openings || [], branchId })} />
          )}

          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
            <Button title="Pay vendor" icon="cash-outline" variant="success" style={{ flex: 1 }}
              onPress={() => navigation.navigate('VendorPaymentForm', { vendor: v, branchId })} />
            <Button title="New purchase" icon="cart-outline" style={{ flex: 1 }} disabled={v.status !== 'active'}
              onPress={() => navigation.navigate('PurchaseForm', { vendorId: v.id, branchId })} />
          </View>
          {(!!v.phone || !!v.email) && (
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
              {!!v.phone && <Button title={v.phone} icon="call-outline" variant="ghost" small onPress={() => Linking.openURL(`tel:${v.phone}`)} />}
              {!!v.email && <Button title={v.email} icon="mail-outline" variant="ghost" small onPress={() => Linking.openURL(`mailto:${v.email}`)} />}
            </View>
          )}
          {!!v.address && <Text style={{ color: colors.muted, marginBottom: 12 }}>{v.address}</Text>}

          <SectionTitle>Period</SectionTitle>
          <DateRangeBar value={range} onChange={setRange} />

          <SectionTitle>Freight & taxes</SectionTitle>
          <StatGrid>
            <Stat label={`Freight · ${rangeLabel(range)}`} value={money(sum.freight)}
              sub={`${sum.purchases} purchase${sum.purchases === 1 ? '' : 's'}`} />
            <Stat label="Purchased" value={money(sum.total)} sub={`items ${money(sum.gross)}`} />
          </StatGrid>
          <Card>
            <KV label="Sales tax" value={money(sum.st_amount)} />
            <KV label="W.H tax" value={money(sum.wht_amount)} />
            <KV label="Compensation received" value={money(sum.comp_amount)} tone="good" />
          </Card>

          <SectionTitle right={(
            <Button small variant="ghost" icon="share-social-outline" title="Preview & share" onPress={preview} />
          )}>Credit history</SectionTitle>
          <SearchBar value={invoice} onChangeText={setInvoice} placeholder="Invoice number" />
          <ChipRow>
            <Chip label="All" active={type === 'all'} onPress={() => setType('all')} />
            <Chip label="Purchases" active={type === 'purchase'} onPress={() => setType('purchase')} />
            <Chip label="Payments" active={type === 'payment'} onPress={() => setType('payment')} />
          </ChipRow>
          {(range.from || range.to || invoice.trim()) && (
            <Card>
              {st.running && !!range.from && <KV label="Brought forward" value={money(st.broughtForward)} />}
              {type !== 'payment' && <KV label={`Purchased · ${invoice.trim() ? `invoice "${invoice.trim()}"` : rangeLabel(range)}`} value={money(st.purchased)} />}
              {type !== 'purchase' && <KV label={`Paid · ${invoice.trim() ? 'against it' : rangeLabel(range)}`} value={money(st.paid)} tone="good" />}
              {!!invoice.trim() && type === 'all' && (
                <KV label={st.purchased - st.paid >= 0 ? 'Still due on it' : 'Paid extra'} value={money(Math.abs(st.purchased - st.paid))} bold
                  tone={st.purchased - st.paid > 0 ? 'bad' : 'good'} />
              )}
              {st.running && (
                <KV label={st.closing >= 0 ? 'Closing balance (you owe)' : 'Closing balance (advance)'} value={money(Math.abs(st.closing))} bold
                  tone={st.closing > 0 ? 'bad' : 'good'} />
              )}
            </Card>
          )}
          {!shown.length ? <Empty icon="document-text-outline" text={!data.entries.length ? 'No purchases or payments yet' : invoice.trim() ? `No invoice matching "${invoice.trim()}" in this period` : 'Nothing in this period'} /> : shown.map((e) => (
            <ListItem
              key={`${e.type}-${e.id}`}
              icon={e.type === 'purchase' ? 'cart-outline' : e.type === 'opening' ? 'archive-outline' : e.type === 'damage' ? 'warning-outline' : 'cash-outline'}
              title={e.type === 'purchase' ? `Invoice ${e.ref}` : e.type === 'opening' ? e.ref
                : e.type === 'damage' ? `Damaged items · ${e.settle === 'deduct' ? 'deducted' : 'cash received'}` : `Payment · ${e.ref}`}
              subtitle={[
                e.type === 'damage' ? (e.lines || []).map((l) => `${l.name} ${qty(l.qty)} ${l.unit}`).join(', ') : null,
                e.by, isSuper && !branchId ? e.branch_name : null, e.type !== 'purchase' ? e.note : null,
              ].filter(Boolean).join(' · ')}
              meta={[niceDate(e.date, false), e.freight > 0 ? `freight ${money(e.freight)}` : null, `balance ${money(e.balance)}`].filter(Boolean).join(' · ')}
              right={e.debit ? `+${money(e.debit)}` : e.credit ? `-${money(e.credit)}` : money(e.amount)}
              rightTone={e.debit ? 'bad' : 'good'}
              rightSub={e.type === 'payment' && e.receipt_url ? '📎 receipt' : e.type === 'damage' && !e.credit ? 'cash · no balance change' : undefined}
              onPress={e.type === 'purchase'
                ? () => navigation.navigate('PurchaseDetail', { id: e.id })
                : e.type === 'opening'
                  ? (isSuper ? () => navigation.navigate('VendorOpeningBalance', { vendor: v, openings: data.openings || [], branchId: e.branch_id }) : undefined)
                  : e.type === 'damage' ? undefined : () => setOpenPay(e)}
            />
          ))}
          <PaymentSheet e={openPay} isSuper={isSuper} onClose={() => setOpenPay(null)} onDelete={removePayment}
            onReceipt={(url) => { setOpenPay((p) => (p ? { ...p, receipt_url: url } : p)); reload(); }}
            onOpenPurchase={(id) => { setOpenPay(null); navigation.navigate('PurchaseDetail', { id }); }} />
        </>
      )}
    </Screen>
  );
}

// One payment: details and its receipt. Admins can add a missing receipt; head office can
// replace it or delete the payment.
function PaymentSheet({ e, isSuper, onClose, onDelete, onReceipt, onOpenPurchase }) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  if (!e) return null;
  const attach = async (source) => {
    const r = await pickReceipt(source);
    if (!r) return;
    setBusy(true);
    try {
      const res = await api.attachVendorReceipt(e.id, r.base64);
      Toast.show({ type: 'success', text1: res.message });
      onReceipt(res.receipt_url);
    } catch (err) {
      Toast.show({ type: 'error', text1: 'Could not save the receipt', text2: err.message });
    } finally {
      setBusy(false);
    }
  };
  const canAttach = !e.receipt_url || isSuper;
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' }}>
        <View style={{ backgroundColor: colors.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 16 + insets.bottom }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <Text style={{ flex: 1, fontSize: 18, fontWeight: '800', color: colors.text }}>Payment · {money(e.credit)}</Text>
            <Button small variant="ghost" icon="close" title="Close" onPress={onClose} />
          </View>
          <Card>
            <KV label="Method" value={e.ref} />
            <KV label="Date" value={niceDate(e.date, false)} />
            {!!e.by && <KV label="Recorded by" value={e.by} />}
            {!!e.branch_name && <KV label="Branch" value={e.branch_name} />}
            {!!e.note && <Text style={{ color: colors.muted, marginTop: 6 }}>{e.note}</Text>}
          </Card>
          <Text style={{ fontWeight: '700', color: colors.text, marginBottom: 8 }}>Receipt</Text>
          {e.receipt_url ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
              <ReceiptThumb url={e.receipt_url} size={96} />
              <Text style={{ color: colors.muted, fontSize: 12, flex: 1 }}>Tap the receipt to view it full screen.</Text>
            </View>
          ) : (
            <Text style={{ color: colors.faint, marginBottom: 10 }}>No receipt attached.</Text>
          )}
          {canAttach && (
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
              <Button small variant="outline" icon="camera-outline" title={e.receipt_url ? 'Replace: photo' : 'Take photo'} loading={busy} onPress={() => attach('camera')} />
              <Button small variant="outline" icon="images-outline" title={e.receipt_url ? 'Replace: screenshot' : 'Choose screenshot'} loading={busy} onPress={() => attach('library')} />
            </View>
          )}
          {!!e.purchase_id && <Button small variant="ghost" icon="cart-outline" title="Open the invoice it was paid with" onPress={() => onOpenPurchase(e.purchase_id)} />}
          {isSuper && <Button variant="outline" icon="trash-outline" title="Delete payment" style={{ marginTop: 8 }} onPress={() => onDelete(e)} />}
        </View>
      </View>
    </Modal>
  );
}
