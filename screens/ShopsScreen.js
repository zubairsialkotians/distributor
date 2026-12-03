import React, { useState } from 'react';
import { View } from 'react-native';
import { Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, SearchBar, BranchFilter, SelectField, Button } from '../components/ui';
import { matchShop } from './ShopsPreviewScreen';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money } from '../services/format';

export default function ShopsScreen({ navigation, route }) {
  const { isSuper, isSupplier, isAdmin, branches, user } = useAuth();
  const [branchId, setBranchId] = useState(0);
  const [supplierId, setSupplierId] = useState(''); // '' all · -1 branch-level · id
  const [q, setQ] = useState('');
  const { data, loading, error, refresh, refreshing, reload } = useLoad(
    () => api.shops({ branch_id: branchId, supplier_id: supplierId === '' ? undefined : supplierId }).then((r) => r.shops), [branchId, supplierId],
  );
  const suppliers = useLoad(
    () => (isSupplier ? Promise.resolve([]) : api.suppliers({ branch_id: branchId }).then((r) => r.suppliers)), [branchId],
  );
  const t = q.trim();
  const list = (data || []).filter((s) => matchShop(s, t));

  // Admins: printable list of exactly what's filtered (a branch, a supplier, a search)
  const preview = () => {
    const sup = supplierId === -1 ? 'Branch shops (no order booker)' : supplierId ? (suppliers.data || []).find((x) => x.id === supplierId)?.name || '' : '';
    navigation.navigate('ShopsPreview', {
      filters: { branch_id: branchId, supplier_id: supplierId === '' ? undefined : supplierId },
      search: t,
      showBranch: isSuper && !branchId,
      showAssigned: !supplierId,
      labels: {
        branch: isSuper ? (branchId ? branches.find((b) => b.id === branchId)?.name || '' : 'All branches') : user.branch?.name || '',
        assigned: sup,
        search: t,
      },
    });
  };

  return (
    <>
      <Screen title="Shops" subtitle={`${list.length} shops`} right={<BranchFilter value={branchId} onChange={setBranchId} />}
        onRefresh={refresh} refreshing={refreshing}>
        <SearchBar value={q} onChangeText={setQ} placeholder="Search shop, owner, phone, area" />
        {!isSupplier && (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
            <SelectField compact value={supplierId} onChange={setSupplierId} label="Assigned to" placeholder="Assigned to" alwaysSearch
              searchPlaceholder="Search order bookers"
              options={[
                { value: '', label: 'All shops' },
                { value: -1, label: 'Branch shops (no order booker)' },
                ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.branch_name })),
              ]} />
            {isAdmin && (
              <Button small variant="ghost" icon="share-social-outline" title="Preview & share" onPress={preview} disabled={loading || !list.length} />
            )}
          </View>
        )}
        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !list.length
          ? <Empty icon="storefront-outline" text="No shops yet. Add the shops you supply to." />
          : list.map((s) => (
            <ListItem
              key={s.id}
              icon="storefront-outline"
              title={s.name}
              badge={s.status !== 'active' ? <Badge status={s.status} /> : null}
              subtitle={[s.owner_name, s.phone].filter(Boolean).join(' · ')}
              meta={[
                s.area,
                isSuper && !branchId ? s.branch_name : null,
                !isSupplier ? (s.supplier_id ? s.supplier_name : 'Branch') : null,
              ].filter(Boolean).join(' · ')}
              right={money(s.balance)}
              rightTone={s.balance > 0 ? 'bad' : s.balance < 0 ? 'good' : undefined}
              rightSub={s.balance > 0 ? 'owes' : s.balance < 0 ? 'advance' : 'clear'}
              onPress={() => navigation.navigate('ShopLedger', { id: s.id })}
            />
          ))}
      </Screen>
      <Fab label="Shop" onPress={() => navigation.navigate('ShopForm', { branchId, supplierId: supplierId > 0 ? supplierId : undefined })} />
    </>
  );
}
