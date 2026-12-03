import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import {
  Screen, Fab, ListItem, Loading, Empty, ErrorBox, BranchFilter, DateRangeBar, LoadMore, Stat, StatGrid, SelectField,
} from '../components/ui';
import { usePaged, useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { money, niceDate, rangeFor, rangeLabel } from '../services/format';
import { colors } from '../theme';

export default function PaymentsScreen({ navigation, route }) {
  const { isSuper, isAdmin, isSupplier } = useAuth();
  const params = route.params || {};
  const [range, setRange] = useState(rangeFor(params.collectedBy ? 'month' : 'today'));
  const [branchId, setBranchId] = useState(0);
  const [collectedBy, setCollectedBy] = useState(params.collectedBy || 0);

  const suppliers = useLoad(() => (isAdmin ? api.suppliers({ branch_id: branchId }).then((r) => r.suppliers) : Promise.resolve([])), [branchId]);
  const p = usePaged(
    (page) => api.payments({ page, from: range.from, to: range.to, branch_id: branchId, collected_by: collectedBy }),
    'payments', [range.from, range.to, branchId, collectedBy],
  );

  const remove = async (pay) => {
    if (!isAdmin) return;
    const ok = await confirmAction('Delete payment?', `${money(pay.amount)} from ${pay.shop_name} on ${niceDate(pay.paid_at, false)}. The shop's balance goes back up.`, 'Delete', true);
    if (!ok) return;
    try {
      await api.deletePayment(pay.id);
      Toast.show({ type: 'success', text1: 'Payment deleted' });
      p.reload();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not delete', text2: e.message });
    }
  };

  return (
    <>
      <Screen title={params.title ? `Collections · ${params.title}` : 'Collections'} right={<BranchFilter value={branchId} onChange={setBranchId} />}
        onRefresh={p.refresh} refreshing={p.refreshing}>
        <DateRangeBar value={range} onChange={setRange} />
        {isAdmin && !params.collectedBy && (
          <SelectField compact value={collectedBy} onChange={setCollectedBy} placeholder="Everyone" style={{ marginBottom: 10 }}
            options={[{ value: 0, label: 'Everyone' }, ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.branch_name }))]} />
        )}
        {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
          <>
            <StatGrid>
              <Stat label={`${isSupplier ? 'I collected' : 'Collected'} · ${rangeLabel(range)}`} value={money(p.meta.total)} tone="good" />
            </StatGrid>
            {!p.items.length ? <Empty icon="wallet-outline" text="No payments in this period" /> : p.items.map((x) => (
              <ListItem
                key={x.id}
                icon="cash-outline"
                title={x.shop_name}
                subtitle={[x.method, x.note].filter(Boolean).join(' · ')}
                meta={[niceDate(x.paid_at, false), isSupplier ? null : x.collector_name, isSuper && !branchId ? x.branch_name : null].filter(Boolean).join(' · ')}
                right={money(x.amount)}
                rightTone="good"
                onPress={() => navigation.navigate('ShopLedger', { id: x.shop_id })}
                onLongPress={isAdmin ? () => remove(x) : undefined}
              />
            ))}
            <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
            {isAdmin && p.items.length > 0 && <Text style={{ color: colors.faint, fontSize: 12, textAlign: 'center', marginTop: 8 }}>Long-press a payment to delete it</Text>}
          </>
        )}
      </Screen>
      {!isSuper && <Fab icon="cash-outline" label="Collect" onPress={() => navigation.navigate('PaymentForm')} />}
    </>
  );
}
