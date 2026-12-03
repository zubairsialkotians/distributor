import React, { useState } from 'react';
import { Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, BranchFilter, Stat, StatGrid } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty, niceDate } from '../services/format';

export default function AssetsScreen({ navigation }) {
  const { isSuper } = useAuth();
  const [branchId, setBranchId] = useState(0);
  const { data, loading, error, refresh, refreshing, reload } = useLoad(() => api.assets({ branch_id: branchId }), [branchId]);

  return (
    <>
      <Screen title="Assets" subtitle="Vehicles, equipment, furniture…" right={<BranchFilter value={branchId} onChange={setBranchId} />}
        onRefresh={refresh} refreshing={refreshing}>
        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
          <>
            <StatGrid>
              <Stat label="Total asset value" value={money(data.total_value)} tone="primary" />
              <Stat label="Assets" value={String(data.assets.filter((a) => a.status === 'active').length)} />
            </StatGrid>
            {!data.assets.length ? <Empty icon="briefcase-outline" text="No assets recorded" /> : data.assets.map((a) => (
              <ListItem
                key={a.id}
                icon="briefcase-outline"
                title={a.name}
                badge={a.status !== 'active' ? <Badge status={a.status} /> : null}
                subtitle={[a.category, a.quantity !== 1 ? `qty ${qty(a.quantity)}` : null, a.assigned_to ? `with ${a.assigned_to}` : null].filter(Boolean).join(' · ')}
                meta={[a.purchase_date ? `bought ${niceDate(a.purchase_date, false)}` : null, isSuper && !branchId ? a.branch_name : null].filter(Boolean).join(' · ')}
                right={money(a.value)}
                onPress={() => navigation.navigate('AssetForm', { asset: a })}
              />
            ))}
          </>
        )}
      </Screen>
      <Fab label="Asset" onPress={() => navigation.navigate('AssetForm', { branchId })} />
    </>
  );
}
