import React, { useState } from 'react';
import { Screen, Fab, ListItem, Loading, Empty, ErrorBox, BranchFilter, SearchBar, Stat, StatGrid } from '../components/ui';
import { useLoad } from '../components/useData';
import { api } from '../services/api';
import { money } from '../services/format';

// Vendors: the companies we buy stock from, with what we owe each one
export default function VendorsScreen({ navigation }) {
  const [branchId, setBranchId] = useState(0);
  const [q, setQ] = useState('');
  const v = useLoad(() => api.vendors({ branch_id: branchId }), [branchId]);

  const t = q.trim().toLowerCase();
  const list = (v.data?.vendors || []).filter((x) => !t || `${x.name} ${x.phone} ${x.email} ${x.category}`.toLowerCase().includes(t));
  const owed = (v.data?.vendors || []).reduce((a, x) => a + Math.max(0, x.balance), 0);

  return (
    <>
      <Screen title="Vendors" subtitle="Companies you buy from" right={<BranchFilter value={branchId} onChange={setBranchId} />}
        onRefresh={v.refresh} refreshing={v.refreshing}>
        <SearchBar value={q} onChangeText={setQ} placeholder="Search name, phone, category" />
        {v.loading ? <Loading /> : v.error ? <ErrorBox message={v.error} onRetry={v.reload} /> : (
          <>
            <StatGrid><Stat label="You owe vendors" value={money(owed)} tone="bad" /></StatGrid>
            {!list.length ? <Empty icon="id-card-outline" text={t ? 'No vendors match' : 'No vendors yet. Add the companies you buy from.'} /> : list.map((x) => (
              <ListItem
                key={x.id}
                icon="id-card-outline"
                title={x.name}
                subtitle={[x.category, x.status === 'inactive' ? 'Inactive' : null].filter(Boolean).join(' · ')}
                meta={[x.phone, x.email].filter(Boolean).join(' · ')}
                right={money(Math.abs(x.balance))}
                rightSub={x.balance > 0 ? 'you owe' : x.balance < 0 ? 'advance' : 'clear'}
                rightTone={x.balance > 0 ? 'bad' : 'good'}
                onPress={() => navigation.navigate('VendorLedger', { id: x.id, branchId })}
              />
            ))}
          </>
        )}
      </Screen>
      <Fab label="Vendor" onPress={() => navigation.navigate('VendorForm', { categories: v.data?.categories })} />
    </>
  );
}
