import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Screen, BranchFilter, DateRangeBar, ChipRow, Chip, SelectField, Stat, StatGrid, Card, Badge, ListItem,
  Loading, Empty, ErrorBox, LoadMore, SectionTitle, Button, s,
} from '../components/ui';
import { usePaged, useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty, niceDate, rangeFor, rangeLabel } from '../services/format';
import { colors } from '../theme';

/*
  Order sheet: what was ordered, in detail — no payment information.
  Supplier sees only their own orders; branch admin their branch; head office everything.
  "View by" switches between the orders themselves and totals per shop / supplier /
  item / category / date / branch. Tapping a total filters to it and shows its orders.
*/

const STATUSES = [
  { value: '', label: 'Active' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

const BOOKED_BY = [
  { value: '', label: 'Booked by anyone' },
  { value: 'me', label: 'Booked by me' },
  { value: 'suppliers', label: 'Booked by order bookers' },
];

export default function OrderSheetScreen({ navigation }) {
  const { isAdmin, isSuper, user, branches } = useAuth();
  const [range, setRange] = useState(rangeFor('today'));
  const [branchId, setBranchId] = useState(0);
  const [supplierId, setSupplierId] = useState(0);
  const [shopId, setShopId] = useState(0);
  const [categoryId, setCategoryId] = useState(0);
  const [itemId, setItemId] = useState(0);
  const [status, setStatus] = useState('');
  const [bookedBy, setBookedBy] = useState('');
  const [group, setGroup] = useState('orders');

  // "Me" and a chosen supplier can't both hold, so each clears the other
  const pickBookedBy = (v) => { setBookedBy(v); if (v === 'me') setSupplierId(0); };
  const pickSupplier = (v) => { setSupplierId(v); if (v && bookedBy === 'me') setBookedBy(''); };

  // Filter choices
  const suppliers = useLoad(() => (isAdmin ? api.suppliers({ branch_id: branchId }).then((r) => r.suppliers) : Promise.resolve([])), [branchId]);
  const shops = useLoad(() => api.shops({ branch_id: branchId }).then((r) => r.shops), [branchId]);
  const cats = useLoad(() => api.categories().then((r) => r.categories));
  const items = useLoad(() => api.items({ branch_id: branchId }).then((r) => r.items), [branchId]);

  const filters = {
    from: range.from, to: range.to, branch_id: branchId, supplier_id: supplierId,
    shop_id: shopId, category_id: categoryId, item_id: itemId, status,
    booked_by: isAdmin ? bookedBy : '',
  };
  const listKey = group === 'orders' ? 'orders' : 'rows';
  const p = usePaged(
    (page) => api.orderSheet({ ...filters, group, page }),
    listKey,
    [JSON.stringify(filters), group],
  );

  const name = (list, id) => (list || []).find((x) => x.id === id)?.name || '';
  const itemOptions = useMemo(
    () => (items.data || []).filter((i) => !categoryId || i.category_id === categoryId),
    [items.data, categoryId],
  );

  // Active filters as removable chips
  const active = [
    supplierId && { key: 'sup', label: `Order booker: ${name(suppliers.data, supplierId)}`, clear: () => setSupplierId(0) },
    shopId && { key: 'shop', label: `Shop: ${name(shops.data, shopId)}`, clear: () => setShopId(0) },
    categoryId && { key: 'cat', label: `Category: ${name(cats.data, categoryId)}`, clear: () => { setCategoryId(0); setItemId(0); } },
    itemId && { key: 'item', label: `Item: ${name(items.data, itemId)}`, clear: () => setItemId(0) },
  ].filter(Boolean);

  const groups = [
    { value: 'orders', label: 'Orders' },
    { value: 'shop', label: 'Shops' },
    ...(isAdmin ? [{ value: 'supplier', label: 'Order bookers' }] : []),
    { value: 'item', label: 'Items' },
    { value: 'category', label: 'Categories' },
    { value: 'day', label: 'Dates' },
    ...(isSuper && !branchId ? [{ value: 'branch', label: 'Branches' }] : []),
  ];

  // Tap a total → filter to it and list its orders
  const drill = (row) => {
    if (group === 'shop') setShopId(Number(row.key));
    if (group === 'supplier') setSupplierId(Number(row.key));
    if (group === 'item') setItemId(Number(row.key));
    if (group === 'category') setCategoryId(Number(row.key));
    if (group === 'branch') setBranchId(Number(row.key));
    if (group === 'day') setRange(rangeFor('custom', { from: row.key, to: row.key }));
    setGroup('orders');
  };

  // Printable copy of exactly what's on screen
  const preview = () => {
    const itemRow = (items.data || []).find((i) => i.id === itemId);
    navigation.navigate('OrderSheetPreview', {
      filters, group,
      showSupplier: isAdmin, showBranch: isSuper && !branchId,
      labels: {
        period: rangeLabel(range),
        branch: isSuper ? (branchId ? (branches.find((b) => b.id === branchId)?.name || '') : 'All branches') : user.branch?.name || '',
        status: STATUSES.find((x) => x.value === status)?.label || '',
        bookedBy: isAdmin && bookedBy ? (bookedBy === 'me' ? user.name || 'Me' : 'Order bookers') : '',
        supplier: supplierId ? name(suppliers.data, supplierId) : '',
        shop: shopId ? name(shops.data, shopId) : '',
        category: categoryId ? name(cats.data, categoryId) : '',
        item: itemRow?.name || '',
        unit: itemRow?.unit || '',
      },
    });
  };

  const sum = p.meta.summary;
  const stale = !p.error && p.meta.group !== group;

  return (
    <Screen title="Order sheet" subtitle={rangeLabel(range)} right={<BranchFilter value={branchId} onChange={(b) => { setBranchId(b); setSupplierId(0); setShopId(0); }} />}
      onRefresh={p.refresh} refreshing={p.refreshing}>
      <DateRangeBar value={range} onChange={setRange} />

      {/* Filters */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        {isAdmin && (
          <SelectField compact value={supplierId} onChange={pickSupplier} placeholder="Order booker" alwaysSearch
            options={[{ value: 0, label: 'All order bookers' }, ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.branch_name }))]} />
        )}
        <SelectField compact value={shopId} onChange={setShopId} placeholder="Shop" alwaysSearch searchPlaceholder="Search shops"
          options={[{ value: 0, label: 'All shops' }, ...(shops.data || []).map((x) => ({ value: x.id, label: x.name, sub: [x.area, x.owner_name].filter(Boolean).join(' · ') }))]} />
        <SelectField compact value={categoryId} onChange={(v) => { setCategoryId(v); setItemId(0); }} placeholder="Category"
          options={[{ value: 0, label: 'All categories' }, ...(cats.data || []).map((x) => ({ value: x.id, label: x.name }))]} />
        <SelectField compact value={itemId} onChange={setItemId} placeholder="Item" alwaysSearch searchPlaceholder="Search items"
          options={[{ value: 0, label: 'All items' }, ...itemOptions.map((x) => ({ value: x.id, label: x.name, sub: [x.category_name, x.sku].filter(Boolean).join(' · ') }))]} />
      </View>
      {active.length > 0 && (
        <ChipRow>
          {active.map((f) => <Chip key={f.key} icon="close" label={f.label} active onPress={f.clear} />)}
          {active.length > 1 && <Chip label="Clear all" onPress={() => { setSupplierId(0); setShopId(0); setCategoryId(0); setItemId(0); }} />}
        </ChipRow>
      )}
      {isAdmin && (
        <ChipRow>{BOOKED_BY.map((x) => <Chip key={x.value || 'any'} label={x.label} active={bookedBy === x.value} onPress={() => pickBookedBy(x.value)} />)}</ChipRow>
      )}
      <ChipRow>{STATUSES.map((x) => <Chip key={x.value} label={x.label} active={status === x.value} onPress={() => setStatus(x.value)} />)}</ChipRow>

      <SectionTitle right={<Button testID="sheet-preview" small variant="ghost" icon="share-social-outline" title="Preview · share" onPress={preview} />}>View by</SectionTitle>
      <ChipRow>{groups.map((g) => <Chip key={g.value} label={g.label} active={group === g.value} onPress={() => setGroup(g.value)} />)}</ChipRow>

      {/* stale = the list still holds the previous view's data (e.g. shop totals right
          after tapping one); orders and totals have different shapes, so wait for the reload */}
      {p.loading || stale ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
        <>
          {sum && (
            <StatGrid>
              <Stat label="Ordered amount" value={money(sum.amount)} tone="primary" sub={sum.discount > 0 ? `after ${money(sum.discount)} item discounts` : 'items total'} />
              <Stat label="Orders" value={String(sum.orders)} sub={`${sum.shops} shop${sum.shops === 1 ? '' : 's'}`} />
              {itemId ? <Stat label="Quantity" value={`${qty(sum.qty)} ${(items.data || []).find((i) => i.id === itemId)?.unit || ''}`} /> : null}
            </StatGrid>
          )}

          {!p.items.length ? <Empty icon="document-text-outline" text="No orders match these filters" /> : group === 'orders'
            ? p.items.map((o) => <OrderCard key={o.id} o={o} showBranch={isSuper && !branchId} showSupplier={isAdmin} filtered={!!(categoryId || itemId)} />)
            : p.items.map((r) => (
              <ListItem
                key={String(r.key)}
                title={group === 'day' ? niceDate(r.label, false) : r.label}
                subtitle={[
                  r.sub,
                  `${r.orders} order${r.orders === 1 ? '' : 's'}`,
                  group !== 'shop' ? `${r.shops} shop${r.shops === 1 ? '' : 's'}` : null,
                ].filter(Boolean).join(' · ')}
                meta={r.qty != null ? `Qty ${qty(r.qty)} ${r.unit}` : `${r.lines} line${r.lines === 1 ? '' : 's'}`}
                right={money(r.amount)}
                onPress={() => drill(r)}
              />
            ))}
          <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
          {p.items.length > 0 && (
            <Text style={{ color: colors.faint, fontSize: 12, textAlign: 'center', marginTop: 8 }}>
              Amounts are item totals after item discounts, by booking date. Order discount, tax and service charges are in the order total.
            </Text>
          )}
        </>
      )}
    </Screen>
  );
}

function OrderCard({ o, showBranch, showSupplier, filtered }) {
  const [open, setOpen] = useState(true);
  return (
    <Card style={{ padding: 12, marginBottom: 10 }}>
      <TouchableOpacity onPress={() => setOpen(!open)} activeOpacity={0.7}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[s.itemTitle, { flex: 1 }]} numberOfLines={1}>{o.shop_name}</Text>
          <Badge status={o.status} />
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.faint} />
        </View>
        <Text style={s.itemMeta}>
          {[o.order_no, niceDate(o.created_at), showSupplier ? o.supplier_name : null, showBranch ? o.branch_name : null, o.shop_area]
            .filter(Boolean).join(' · ')}
        </Text>
      </TouchableOpacity>

      {open && o.lines.map((l, i) => (
        <View key={`${l.item_id}-${i}`} style={{ flexDirection: 'row', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, marginTop: i ? 0 : 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', color: colors.text }}>{l.name}</Text>
            <Text style={s.itemMeta}>
              {[l.category_name, `${qty(l.qty)} ${l.unit} × ${money(l.price)}`, l.discount_amount > 0 ? `disc -${money(l.discount_amount)}` : null]
                .filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Text style={{ fontWeight: '700', color: colors.text }}>{money(l.line_total)}</Text>
        </View>
      ))}

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8, marginTop: open ? 0 : 8 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {filtered ? `${o.lines.length} matching item${o.lines.length === 1 ? '' : 's'}` : `${o.lines.length} item${o.lines.length === 1 ? '' : 's'}`}
          {o.order_total !== o.amount ? ` · order total ${money(o.order_total)}` : ''}
        </Text>
        <Text style={{ fontWeight: '800', color: colors.black }}>{money(o.amount)}</Text>
      </View>
    </Card>
  );
}
