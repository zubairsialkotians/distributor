import React, { useState } from 'react';
import { Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, BranchFilter, SearchBar } from '../components/ui';
import { useLoad } from '../components/useData';
import { api } from '../services/api';

export default function SuppliersScreen({ navigation }) {
  const [branchId, setBranchId] = useState(0);
  const [q, setQ] = useState('');
  const { data, loading, error, refresh, refreshing, reload } = useLoad(
    () => api.suppliers({ branch_id: branchId }).then((r) => r.suppliers), [branchId],
  );
  const list = (data || []).filter((s) => `${s.name} ${s.email} ${s.phone}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <>
      <Screen title="Order bookers" right={<BranchFilter value={branchId} onChange={setBranchId} />} onRefresh={refresh} refreshing={refreshing}>
        <SearchBar value={q} onChangeText={setQ} placeholder="Search order bookers" />
        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !list.length
          ? <Empty icon="people-outline" text="No order bookers yet. Order bookers book orders at shops and collect payments." />
          : list.map((s) => (
            <ListItem
              key={s.id}
              icon="person-outline"
              title={s.name}
              badge={s.status !== 'active' ? <Badge status={s.status} /> : null}
              subtitle={[s.phone, s.email].filter(Boolean).join(' · ')}
              meta={s.branch_name}
              onPress={() => navigation.navigate('SupplierForm', { supplier: s })}
            />
          ))}
      </Screen>
      <Fab label="Order booker" onPress={() => navigation.navigate('SupplierForm', { branchId })} />
    </>
  );
}
