import React, { useState } from 'react';
import { Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, SearchBar, ChipRow, Chip, BranchFilter } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty } from '../services/format';

export default function ItemsScreen({ navigation, route }) {
  const { isAdmin, isSupplier } = useAuth();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(route.params?.categoryId || 0);
  const [branchId, setBranchId] = useState(0);
  const cats = useLoad(() => api.categories({ active: 1 }).then((r) => r.categories));
  const { data, loading, error, refresh, refreshing, reload } = useLoad(
    () => api.items({ category_id: cat, branch_id: branchId }).then((r) => r.items), [cat, branchId],
  );
  const t = q.trim().toLowerCase();
  const list = (data || []).filter((i) => !t || `${i.name} ${i.sku}`.toLowerCase().includes(t));

  return (
    <>
      <Screen title="Items" subtitle={`${list.length} items`} right={<BranchFilter value={branchId} onChange={setBranchId} />} onRefresh={refresh} refreshing={refreshing}>
        <SearchBar value={q} onChangeText={setQ} placeholder="Search name or SKU" />
        <ChipRow>
          <Chip label="All" active={!cat} onPress={() => setCat(0)} />
          {(cats.data || []).map((c) => <Chip key={c.id} label={c.name} active={cat === c.id} onPress={() => setCat(c.id)} />)}
        </ChipRow>
        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !list.length
          ? <Empty icon="pricetags-outline" text="No items found" />
          : list.map((i) => (
            <ListItem
              key={i.id}
              title={i.name}
              image={i.image_url || undefined}
              badge={i.status !== 'active' ? <Badge status={i.status} /> : null}
              subtitle={[i.category_name, i.sku].filter(Boolean).join(' · ')}
              meta={[
                `Stock ${qty(i.stock)} ${i.unit}${isAdmin ? ` · cost ${money(i.cost_price)}` : ''}`,
                // Admins see who the item is for; branch admins can't change head office's shared items
                !isSupplier ? (i.branch_ids?.length ? i.branch_names.join(', ') : 'All branches') : null,
                isAdmin && !i.can_edit ? 'shared by head office' : null,
              ].filter(Boolean).join(' · ')}
              right={money(i.sale_price)}
              rightSub={`per ${i.unit}`}
              rightTone={i.stock <= i.low_stock ? 'warn' : undefined}
              onPress={isAdmin && i.can_edit ? () => navigation.navigate('ItemForm', { item: i }) : undefined}
            />
          ))}
      </Screen>
      {isAdmin && <Fab label="Item" onPress={() => navigation.navigate('ItemForm', { categoryId: cat })} />}
    </>
  );
}
