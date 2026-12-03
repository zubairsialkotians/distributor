import React from 'react';
import { Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';

export default function BranchesScreen({ navigation }) {
  const { reloadBranches, user } = useAuth();
  const { data, loading, error, refresh, refreshing, reload } = useLoad(async () => {
    const r = await api.branches();
    reloadBranches();
    return r.branches;
  });
  const max = user.company?.max_branches;

  return (
    <>
      <Screen title="Branches" subtitle={max ? `${data?.length || 0} of ${max} on your plan` : undefined} onRefresh={refresh} refreshing={refreshing}>
        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !data.length
          ? <Empty icon="business-outline" text="No branches yet. Add a branch to give its admin a login." />
          : data.map((b) => (
            <ListItem
              key={b.id}
              icon="business-outline"
              title={b.name}
              badge={b.status !== 'active' ? <Badge status={b.status} /> : null}
              subtitle={[b.location, b.admin?.email].filter(Boolean).join(' · ')}
              meta={`${b.suppliers} order booker${b.suppliers === 1 ? '' : 's'}`}
              onPress={() => navigation.navigate('BranchForm', { branch: b })}
            />
          ))}
      </Screen>
      <Fab label="Branch" onPress={() => navigation.navigate('BranchForm')} />
    </>
  );
}
