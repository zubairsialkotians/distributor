import React, { useState } from 'react';
import { Screen, ListItem, Loading, Empty, ErrorBox, SearchBar, BranchFilter, Stat, StatGrid } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, niceDate } from '../services/format';

// Shops that bought on credit: opening balance (from the old software), billed, paid, and what's left
export default function CreditsScreen({ navigation }) {
  const { isSuper } = useAuth();
  const [branchId, setBranchId] = useState(0);
  const [q, setQ] = useState('');
  const { data, loading, error, refresh, refreshing, reload } = useLoad(() => api.credits({ branch_id: branchId }), [branchId]);
  const t = q.trim().toLowerCase();
  const list = (data?.shops || []).filter((s) => !t || `${s.name} ${s.owner_name} ${s.phone} ${s.area}`.toLowerCase().includes(t));

  return (
    <Screen title="Credits" subtitle="Shops with an open balance" right={<BranchFilter value={branchId} onChange={setBranchId} />}
      onRefresh={refresh} refreshing={refreshing}>
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <StatGrid>
            <Stat label="Outstanding" value={money(data.totals.balance)} tone="bad" />
            <Stat label="Shops" value={String(data.shops.length)} />
            <Stat label="Billed + opening" value={money(data.totals.billed)} />
            <Stat label="Received" value={money(data.totals.paid)} tone="good" />
          </StatGrid>
          <SearchBar value={q} onChangeText={setQ} placeholder="Search shops" />
          {!list.length ? <Empty icon="checkmark-done-outline" text="No outstanding credit" /> : list.map((s) => (
            <ListItem
              key={s.id}
              title={s.name}
              subtitle={[s.opening_balance ? `Opening ${money(s.opening_balance)}` : null, `Billed ${money(s.orders_billed)}`, `paid ${money(s.paid)}`].filter(Boolean).join(' · ')}
              meta={[s.area, isSuper && !branchId ? s.branch_name : null, s.last_payment ? `last paid ${niceDate(s.last_payment, false)}` : 'never paid']
                .filter(Boolean).join(' · ')}
              right={money(s.balance)}
              rightTone={s.balance > 0 ? 'bad' : 'good'}
              rightSub={s.credit_limit > 0 && s.balance > s.credit_limit ? 'over limit' : undefined}
              onPress={() => navigation.navigate('ShopLedger', { id: s.id })}
            />
          ))}
        </>
      )}
    </Screen>
  );
}
