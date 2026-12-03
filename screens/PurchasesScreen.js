import React, { useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import {
  Screen, Fab, ListItem, Loading, Empty, ErrorBox, BranchFilter, DateRangeBar, LoadMore, Stat, StatGrid, SelectField, HeaderButton, SearchBar,
} from '../components/ui';
import { usePaged, useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, niceDate, rangeFor, rangeLabel } from '../services/format';
import { colors } from '../theme';

export default function PurchasesScreen({ navigation }) {
  const { isSuper } = useAuth();
  const [range, setRange] = useState(rangeFor('month'));
  const [branchId, setBranchId] = useState(0);
  const [vendorId, setVendorId] = useState(0);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  // Search as you type, without a request per keystroke
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);

  const vendors = useLoad(() => api.vendors().then((r) => r.vendors));
  // An invoice search looks across all dates, so an older invoice is still found
  const from = search ? '' : range.from;
  const to = search ? '' : range.to;
  const p = usePaged(
    (page) => api.purchases({ page, from, to, branch_id: branchId, vendor_id: vendorId, search }),
    'purchases', [from, to, branchId, vendorId, search],
  );
  const period = search ? 'all dates' : rangeLabel(range);

  return (
    <>
      <Screen title="Purchases" subtitle={period}
        right={(
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <BranchFilter value={branchId} onChange={setBranchId} />
            <HeaderButton icon="id-card-outline" onPress={() => navigation.navigate('Vendors')} />
          </View>
        )}
        onRefresh={p.refresh} refreshing={p.refreshing}>
        <SearchBar value={q} onChangeText={setQ} placeholder="Search invoice number" />
        {search ? (
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: -4, marginBottom: 10 }}>
            Showing invoices matching "{search}" from all dates. Clear the search to filter by date again.
          </Text>
        ) : <DateRangeBar value={range} onChange={setRange} />}
        <View style={{ flexDirection: 'row', marginBottom: 10 }}>
          <SelectField compact value={vendorId} onChange={setVendorId} placeholder="Vendor" alwaysSearch searchPlaceholder="Search vendors"
            options={[{ value: 0, label: 'All vendors' }, ...(vendors.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.category }))]} />
        </View>
        {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
          <>
            <StatGrid>
              <Stat label={`Purchased · ${period}`} value={money(p.meta.total)} tone="primary" />
              <Stat label="Freight" value={money(p.meta.freight)} sub="deducted from purchases" />
            </StatGrid>
            {!p.items.length ? <Empty icon="cart-outline" text={search ? `No invoice matching "${search}"` : 'No purchases in this period'} /> : p.items.map((x) => (
              <ListItem
                key={x.id}
                icon="cart-outline"
                title={x.vendor_name}
                subtitle={`Invoice ${x.invoice_no} · ${x.lines} item${x.lines === 1 ? '' : 's'}`}
                meta={[niceDate(x.invoice_date, false), x.freight > 0 ? `freight ${money(x.freight)}` : null, x.by, isSuper && !branchId ? x.branch_name : null].filter(Boolean).join(' · ')}
                right={money(x.total)}
                rightSub={x.paid_now > 0 ? `paid ${money(x.paid_now)}` : 'on credit'}
                onPress={() => navigation.navigate('PurchaseDetail', { id: x.id })}
              />
            ))}
            <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
          </>
        )}
      </Screen>
      <Fab label="Purchase" onPress={() => navigation.navigate('PurchaseForm', { vendorId, branchId })} />
    </>
  );
}
