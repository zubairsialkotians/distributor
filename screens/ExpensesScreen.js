import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  Screen, Fab, ListItem, Loading, Empty, ErrorBox, BranchFilter, DateRangeBar, LoadMore, Stat, StatGrid, SelectField, Button,
} from '../components/ui';
import { usePaged } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, niceDate, rangeFor, rangeLabel } from '../services/format';

export default function ExpensesScreen({ navigation }) {
  const { isSuper, user, branches } = useAuth();
  const [range, setRange] = useState(rangeFor('month'));
  const [branchId, setBranchId] = useState(0);
  const [category, setCategory] = useState('');
  const p = usePaged(
    (page) => api.expenses({ page, from: range.from, to: range.to, branch_id: branchId, category }),
    'expenses', [range.from, range.to, branchId, category],
  );

  // The company's saved categories (most recently used first). Kept between reloads so
  // the filter list doesn't empty out while a new filter is loading.
  const [cats, setCats] = useState([]);
  useEffect(() => { if (p.meta.categories?.length) setCats(p.meta.categories); }, [p.meta.categories]);

  // Printable copy of exactly what's filtered, to share as PDF / image (WhatsApp)
  const preview = () => navigation.navigate('ExpensesPreview', {
    filters: { from: range.from, to: range.to, branch_id: branchId, category },
    showBranch: isSuper && !branchId,
    labels: {
      period: rangeLabel(range),
      category,
      branch: isSuper ? (branchId ? branches.find((b) => b.id === branchId)?.name || '' : 'All branches') : user.branch?.name || '',
    },
  });

  return (
    <>
      <Screen title="Expenses" right={<BranchFilter value={branchId} onChange={setBranchId} />}
        onRefresh={p.refresh} refreshing={p.refreshing}>
        <DateRangeBar value={range} onChange={setRange} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
          <SelectField compact value={category} onChange={setCategory} placeholder="Category" alwaysSearch searchPlaceholder="Search categories"
            options={[{ value: '', label: 'All categories' }, ...cats.map((c) => ({ value: c, label: c }))]} />
          <Button small variant="ghost" icon="share-social-outline" title="Preview & share" onPress={preview}
            disabled={p.loading || !p.items.length} />
        </View>
        {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
          <>
            <StatGrid>
              <Stat label={`${category || 'Total'} · ${rangeLabel(range)}`} value={money(p.meta.total)} tone="bad" />
            </StatGrid>
            {!p.items.length
              ? <Empty icon="trending-down-outline" text={category ? `No "${category}" expenses in this period` : 'No expenses in this period'} />
              : p.items.map((e) => (
                <ListItem
                  key={e.id}
                  title={e.category}
                  subtitle={e.note}
                  meta={[niceDate(e.expense_date, false), e.user_name, isSuper && !branchId ? e.branch_name : null].filter(Boolean).join(' · ')}
                  right={money(e.amount)}
                  rightTone="bad"
                  // Only head office can change an expense once it's added
                  onPress={isSuper ? () => navigation.navigate('ExpenseForm', { expense: e, categories: cats }) : undefined}
                />
              ))}
            <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
          </>
        )}
      </Screen>
      <Fab label="Expense" onPress={() => navigation.navigate('ExpenseForm', { categories: cats, branchId })} />
    </>
  );
}
