import React, { useState } from 'react';
import { Screen, ListItem, Loading, Empty, ErrorBox, LoadMore, BranchFilter, DateRangeBar } from '../components/ui';
import { usePaged } from '../components/useData';
import { api } from '../services/api';
import { qty, niceDate, rangeFor } from '../services/format';

const TYPE_LABELS = {
  opening: 'Opening stock', purchase: 'Stock in', out: 'Stock out', adjust: 'Count adjusted',
  order: 'Order confirmed', order_cancel: 'Order cancelled', purchase_void: 'Purchase deleted',
  damage: 'Damaged', damage_return: 'Restored from damaged',
};

export default function StockMovesScreen({ route }) {
  const itemId = route.params?.itemId;
  const [branchId, setBranchId] = useState(route.params?.branchId || 0);
  const [range, setRange] = useState(rangeFor('month'));
  const p = usePaged(
    (page) => api.stockMoves({ page, item_id: itemId, branch_id: branchId, from: range.from, to: range.to }),
    'moves', [branchId, range.from, range.to],
  );

  return (
    <Screen title="Stock history" subtitle={route.params?.title} right={<BranchFilter value={branchId} onChange={setBranchId} />}
      onRefresh={p.refresh} refreshing={p.refreshing}>
      <DateRangeBar value={range} onChange={setRange} />
      {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : !p.items.length
        ? <Empty icon="time-outline" text="No stock movements in this period" />
        : p.items.map((m) => (
          <ListItem
            key={m.id}
            title={itemId ? (TYPE_LABELS[m.type] || m.type) : m.item_name}
            subtitle={[itemId ? null : TYPE_LABELS[m.type] || m.type, m.note, m.branch_name].filter(Boolean).join(' · ')}
            meta={`${niceDate(m.created_at)}${m.user_name ? ` · ${m.user_name}` : ''}`}
            right={`${m.qty > 0 ? '+' : ''}${qty(m.qty)}`}
            rightTone={m.qty > 0 ? 'good' : 'bad'}
            rightSub={`bal ${qty(m.balance)} ${m.unit}`}
          />
        ))}
      <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
    </Screen>
  );
}
