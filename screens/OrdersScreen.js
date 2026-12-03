import React, { useEffect, useState } from 'react';
import { View, Alert, Platform } from 'react-native';
import Toast from 'react-native-toast-message';
import {
  Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, SearchBar, BranchFilter, ChipRow, Chip, DateRangeBar,
  LoadMore, SelectField, Stat, StatGrid, Button,
} from '../components/ui';
import { usePaged, useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { money, niceDate, rangeFor, rangeLabel } from '../services/format';

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'cancelled', label: 'Cancelled' },
];

export default function OrdersScreen({ navigation, route }) {
  const { isSuper, isAdmin, isSupplier } = useAuth();
  const params = route.params || {};
  const [status, setStatus] = useState(params.status || '');
  const [range, setRange] = useState(rangeFor(params.status === 'pending' || params.shopId || params.supplierId ? 'all' : 'week'));
  const [branchId, setBranchId] = useState(0);
  const [supplierId, setSupplierId] = useState(params.supplierId || 0);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');

  // Search runs on the server; wait for typing to pause
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 400); return () => clearTimeout(t); }, [search]);

  const suppliers = useLoad(() => (isAdmin ? api.suppliers({ branch_id: branchId }).then((r) => r.suppliers) : Promise.resolve([])), [branchId]);

  const p = usePaged(
    (page) => api.orders({
      page, status, from: range.from, to: range.to, branch_id: branchId, supplier_id: supplierId, shop_id: params.shopId, search: q,
    }),
    'orders', [status, range.from, range.to, branchId, supplierId, q],
  );

  // Head office: confirm every pending order matching the filters in one go
  const [confirming, setConfirming] = useState(false);
  const confirmAll = async () => {
    const n = p.meta.count || 0;
    const scope = [
      rangeLabel(range),
      supplierId ? (suppliers.data || []).find((x) => x.id === supplierId)?.name : null,
      q ? `matching "${q}"` : null,
    ].filter(Boolean).join(' · ');
    const ok = await confirmAction(
      `Confirm ${n} pending order${n === 1 ? '' : 's'}?`,
      `${scope}. Stock is deducted and shop balances go up for each one. Orders without enough stock are skipped.`,
      'Confirm all',
    );
    if (!ok) return;
    setConfirming(true);
    try {
      const r = await api.confirmAllOrders({ branch_id: branchId, supplier_id: supplierId, shop_id: params.shopId, from: range.from, to: range.to, search: q });
      if (r.failed?.length) {
        const list = r.failed.slice(0, 8).map((f) => `• ${f.order_no} ${f.shop_name}: ${f.message}`).join('\n');
        const text = `${r.message}\n\n${list}${r.failed.length > 8 ? `\n…and ${r.failed.length - 8} more` : ''}`;
        if (Platform.OS === 'web') window.alert(text); else Alert.alert('Confirm all', text);
      } else {
        Toast.show({ type: 'success', text1: r.message });
      }
      p.reload();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not confirm', text2: e.message });
    } finally {
      setConfirming(false);
    }
  };

  // New orders show up for admins without pulling to refresh
  useEffect(() => {
    if (!isAdmin) return undefined;
    const t = setInterval(p.silentReload, 20000);
    return () => clearInterval(t);
  }, [isAdmin, status, range.from, range.to, branchId, supplierId, q]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Screen title={params.title ? `Orders · ${params.title}` : 'Orders'} right={<BranchFilter value={branchId} onChange={setBranchId} />}
        onRefresh={p.refresh} refreshing={p.refreshing}>
        <SearchBar value={search} onChangeText={setSearch} placeholder="Order no. or shop" />
        <ChipRow>
          {STATUSES.map((s) => (
            <Chip key={s.value} label={s.value === 'pending' && p.meta.pending ? `Pending (${p.meta.pending})` : s.label}
              active={status === s.value} onPress={() => setStatus(s.value)} />
          ))}
        </ChipRow>
        <DateRangeBar value={range} onChange={setRange} />
        {isAdmin && !params.supplierId && (
          <View style={{ marginBottom: 10 }}>
            <SelectField compact value={supplierId} onChange={setSupplierId} placeholder="All order bookers"
              options={[{ value: 0, label: 'All order bookers' }, ...(suppliers.data || []).map((s) => ({ value: s.id, label: s.name, sub: s.branch_name }))]} />
          </View>
        )}

        {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
          <>
            <StatGrid>
              <Stat label="Orders" value={String(p.meta.count || 0)} />
              <Stat label="Value" value={money(p.meta.total)} tone="primary" />
            </StatGrid>
            {isSuper && status === 'pending' && p.meta.count > 0 && (
              <Button title={`Confirm all ${p.meta.count} pending`} icon="checkmark-done-outline" variant="success"
                loading={confirming} onPress={confirmAll} style={{ marginBottom: 12 }} />
            )}
            {!p.items.length ? <Empty icon="receipt-outline" text="No orders found" /> : p.items.map((o) => (
              <ListItem
                key={o.id}
                title={o.shop_name}
                badge={<Badge status={o.status} />}
                subtitle={[o.order_no, `${o.item_count} items`, isSupplier ? null : o.supplier_name].filter(Boolean).join(' · ')}
                meta={[niceDate(o.created_at), isSuper && !branchId ? o.branch_name : null, o.shop_area].filter(Boolean).join(' · ')}
                right={money(o.total)}
                rightSub={o.profit != null ? `profit ${money(o.profit)}` : undefined}
                onPress={() => navigation.navigate('OrderDetail', { id: o.id })}
              />
            ))}
            <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
          </>
        )}
      </Screen>
      {!isSuper && <Fab label="Order" onPress={() => navigation.navigate('OrderForm')} />}
    </>
  );
}
