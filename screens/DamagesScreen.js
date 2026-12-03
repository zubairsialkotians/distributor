import React, { useState } from 'react';
import { View, Text, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, BranchFilter, ChipRow, Chip, DateRangeBar, LoadMore,
  Stat, StatGrid, SectionTitle, Card, KV, Field, Button, Footer, SelectField, s,
} from '../components/ui';
import { usePaged, useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { money, qty, niceDate, rangeFor, rangeLabel } from '../services/format';
import { colors } from '../theme';

const STATUSES = [
  { value: 'damaged', label: 'Damaged now' },
  { value: 'claimed', label: 'Damaged out' },
  { value: 'disposed', label: 'Disposed' },
  { value: 'restored', label: 'Restored' },
  { value: '', label: 'All' },
];

/*
  Damaged stock (head office: all branches or one; branch admin: their own).
  "Damaged now" shows what's damaged per item, then each entry; an entry can be restored
  to stock (a mistake) or disposed of (thrown away). "Damage out" picks several entries of
  one branch and hands them to a vendor for their value (cash, or deducted from what we owe).
*/
export default function DamagesScreen({ navigation, route }) {
  const { isSuper, branches, user } = useAuth();
  const [branchId, setBranchId] = useState(route.params?.branchId || 0);
  const [where, setWhere] = useState(''); // '' all · 'warehouse' · 'shop' (any shop) · shop id
  const [supplierId, setSupplierId] = useState(0);
  const [status, setStatus] = useState('damaged');
  const [range, setRange] = useState(rangeFor('all'));
  const [itemId, setItemId] = useState(0);
  const [open, setOpen] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState({}); // id → entry
  const pickedList = Object.values(picked);
  const pickedValue = pickedList.reduce((a, d) => a + (Number(d.value) || 0), 0);

  const toggle = (d) => {
    if (picked[d.id]) { const n = { ...picked }; delete n[d.id]; setPicked(n); return; }
    if (pickedList.length && pickedList[0].branch_id !== d.branch_id) {
      Toast.show({ type: 'info', text1: 'One branch at a time', text2: `You've picked items from ${pickedList[0].branch_name}.` });
      return;
    }
    setPicked({ ...picked, [d.id]: d });
  };
  const stopSelecting = () => { setSelecting(false); setPicked({}); };
  const damageOut = () => { navigation.navigate('DamageOutForm', { entries: pickedList }); stopSelecting(); };

  const filters = {
    branch_id: branchId, status, item_id: itemId, from: range.from, to: range.to, supplier_id: supplierId,
    place: typeof where === 'string' ? where : '', shop_id: typeof where === 'number' ? where : 0,
  };
  const p = usePaged((page) => api.damages({ ...filters, page }), 'damages', [JSON.stringify(filters)]);

  // Shops and suppliers to filter by (head office: of the chosen branch, or all)
  const shops = useLoad(() => api.shops({ branch_id: branchId }).then((r) => r.shops), [branchId]);
  const suppliers = useLoad(() => api.suppliers({ branch_id: branchId }).then((r) => r.suppliers), [branchId]);
  const whereOptions = [
    { value: '', label: 'Everywhere' },
    { value: 'warehouse', label: 'Warehouse' },
    { value: 'shop', label: 'All shops' },
    ...(shops.data || []).map((x) => ({ value: x.id, label: x.name, sub: [x.area, isSuper && !branchId ? x.branch_name : null].filter(Boolean).join(' · ') })),
  ];
  const supplierOptions = [
    { value: 0, label: 'All order bookers' },
    ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.branch_name })),
  ];

  // Printable copy of exactly what's filtered
  const preview = () => navigation.navigate('DamagesPreview', {
    filters, showBranch: isSuper && !branchId,
    labels: {
      period: rangeLabel(range),
      branch: isSuper ? (branchId ? branches.find((b) => b.id === branchId)?.name || '' : 'All branches') : user.branch?.name || '',
      status: STATUSES.find((x) => x.value === status)?.value ? STATUSES.find((x) => x.value === status).label : '',
      place: where === '' ? '' : whereOptions.find((o) => o.value === where)?.label || '',
      supplier: supplierId ? supplierOptions.find((o) => o.value === supplierId)?.label || '' : '',
      item: itemId ? itemName : '',
    },
  });
  const byItem = p.meta.by_item || [];
  const itemName = itemId ? byItem.find((x) => x.item_id === itemId)?.item_name || p.items[0]?.item_name : '';

  return (
    <>
      <Screen title="Damaged stock" subtitle={itemName || rangeLabel(range)}
        right={<BranchFilter value={branchId} onChange={(b) => { setBranchId(b); setWhere(''); setSupplierId(0); stopSelecting(); }} />}
        onRefresh={p.refresh} refreshing={p.refreshing}
        footer={selecting ? (
          <Footer>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Cancel" variant="outline" onPress={stopSelecting} />
              <Button title={pickedList.length ? `Damage out ${pickedList.length} · ${money(pickedValue)}` : 'Tap items to pick them'}
                icon="arrow-redo-outline" disabled={!pickedList.length} onPress={damageOut} style={{ flex: 1 }} />
            </View>
          </Footer>
        ) : null}>
        <ChipRow>
          {STATUSES.map((x) => <Chip key={x.value} label={x.label} active={status === x.value} onPress={() => { setStatus(x.value); stopSelecting(); }} />)}
        </ChipRow>
        <DateRangeBar value={range} onChange={setRange} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <SelectField compact value={where} onChange={(v) => { setWhere(v); stopSelecting(); }} options={whereOptions}
            label="Where" placeholder="Everywhere" alwaysSearch searchPlaceholder="Search shops" />
          <SelectField compact value={supplierId} onChange={(v) => { setSupplierId(v); stopSelecting(); }} options={supplierOptions}
            label="Order booker" placeholder="All order bookers" alwaysSearch searchPlaceholder="Search order bookers" />
          <Button small variant="ghost" icon="share-social-outline" title="Preview & share" onPress={preview}
            disabled={p.loading || !p.items.length} />
        </View>
        {!!itemId && (
          <ChipRow><Chip icon="close" label={`Item: ${itemName || 'selected'}`} active onPress={() => setItemId(0)} /></ChipRow>
        )}

        {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
          <>
            <StatGrid>
              <Stat label={STATUSES.find((x) => x.value === status)?.label || 'All'} value={money(p.meta.summary?.value)} tone="bad"
                sub={`${p.meta.summary?.entries || 0} entries`} />
              <Stat label="Items damaged now" value={String(byItem.length)} />
            </StatGrid>

            {status === 'damaged' && p.items.length > 0 && !selecting && (
              <Button title="Damage out to a vendor" icon="arrow-redo-outline" variant="ghost" onPress={() => setSelecting(true)} style={{ marginBottom: 12 }} />
            )}
            {selecting && (
              <Text style={[s.hint, { marginTop: 0, marginBottom: 10, fontSize: 13 }]}>
                Tap the damaged entries to hand to one vendor (one branch at a time), then Damage out.
              </Text>
            )}

            {status === 'damaged' && !itemId && byItem.length > 0 && !selecting && (
              <>
                <SectionTitle>By item</SectionTitle>
                {byItem.map((x) => (
                  <ListItem key={x.item_id} icon="cube-outline" title={x.item_name} subtitle={`${x.entries} entr${x.entries === 1 ? 'y' : 'ies'}`}
                    right={`${qty(x.qty)} ${x.unit}`} rightSub={money(x.value)} rightTone="bad" onPress={() => setItemId(x.item_id)} />
                ))}
                <SectionTitle>Entries</SectionTitle>
              </>
            )}

            {!p.items.length ? <Empty icon="checkmark-done-outline" text={status === 'damaged' ? 'No damaged stock' : 'Nothing here for these filters'} />
              : p.items.map((d) => (
                <ListItem
                  key={d.id}
                  icon={selecting ? (picked[d.id] ? 'checkbox' : 'square-outline') : 'warning-outline'}
                  title={d.item_name}
                  badge={<Badge status={d.status} label={d.status === 'claimed' ? 'damaged out' : undefined} />}
                  subtitle={[
                    d.status === 'claimed' ? `${d.claim_vendor} · ${d.claim_settle === 'deduct' ? 'deducted' : 'cash'}` : null,
                    d.shop_name ? `at ${d.shop_name}` : 'warehouse',
                    d.supplier_name, d.reason, d.note,
                  ].filter(Boolean).join(' · ')}
                  meta={[niceDate(d.damage_date, false), d.by, isSuper && !branchId ? d.branch_name : null].filter(Boolean).join(' · ')}
                  right={`${qty(d.qty)} ${d.unit}`}
                  rightSub={money(d.value)}
                  rightTone="bad"
                  onPress={() => (selecting ? toggle(d) : setOpen(d))}
                />
              ))}
            <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
          </>
        )}
      </Screen>
      {!selecting && <Fab label="Damaged" icon="add" onPress={() => navigation.navigate('DamageForm', { branchId })} />}
      <EntrySheet d={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); p.reload(); }} />
    </>
  );
}

// One entry: details, and restore / dispose while it's still damaged
function EntrySheet({ d, onClose, onDone }) {
  const insets = useSafeAreaInsets();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  if (!d) return null;

  const resolve = async (action) => {
    const ok = await confirmAction(
      action === 'restore' ? 'Restore to stock?' : 'Mark disposed?',
      action === 'restore'
        ? `${qty(d.qty)} ${d.unit} ${d.item_name} goes back into ${d.branch_name || 'the branch'}'s stock.`
        : `${qty(d.qty)} ${d.unit} ${d.item_name} stays out of stock and leaves the damaged list.`,
      action === 'restore' ? 'Restore' : 'Dispose',
      action === 'dispose',
    );
    if (!ok) return;
    setBusy(action);
    try {
      const r = await api.resolveDamage(d.id, action, note);
      Toast.show({ type: 'success', text1: r.message });
      setNote('');
      onDone();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not update', text2: e.message });
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={[s.modalBack]}>
        <View style={[s.sheet, { paddingBottom: 16 + insets.bottom }]}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>{d.item_name}</Text>
            <Button small variant="ghost" icon="close" title="Close" onPress={onClose} />
          </View>
          <Card>
            <KV label="Quantity" value={`${qty(d.qty)} ${d.unit}`} />
            <KV label="Value (cost)" value={money(d.value)} />
            <KV label="Reason" value={d.reason} />
            <KV label="Where" value={d.shop_name ? `${d.shop_name}${d.shop_area ? ` · ${d.shop_area}` : ''}` : 'Warehouse'} />
            {!!d.supplier_name && <KV label="Order booker" value={d.supplier_name} />}
            <KV label="Date" value={niceDate(d.damage_date, false)} />
            {!!d.branch_name && <KV label="Branch" value={d.branch_name} />}
            {!!d.by && <KV label="Recorded by" value={d.by} />}
            <KV label="Status" value={d.status === 'claimed' ? 'Damaged out' : d.status.charAt(0).toUpperCase() + d.status.slice(1)} />
            {d.status === 'claimed' && <KV label="Vendor" value={`${d.claim_vendor} · ${d.claim_settle === 'deduct' ? 'deducted from what we owe' : 'cash received'}`} />}
            {d.status !== 'damaged' && !!d.resolved_by && <KV label={d.status === 'restored' ? 'Restored by' : d.status === 'claimed' ? 'Damaged out by' : 'Disposed by'} value={`${d.resolved_by} · ${niceDate(d.resolved_at, false)}`} />}
            {!!d.note && <Text style={{ color: colors.muted, marginTop: 6 }}>{d.note}</Text>}
            {!!d.resolved_note && <Text style={{ color: colors.muted, marginTop: 4 }}>{d.resolved_note}</Text>}
          </Card>
          {d.status === 'damaged' && (
            <>
              <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. Returned to company, thrown away" />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button title="Restore to stock" variant="outline" icon="arrow-undo-outline" loading={busy === 'restore'} disabled={!!busy}
                  onPress={() => resolve('restore')} style={{ flex: 1 }} />
                <Button title="Dispose" variant="danger" icon="trash-outline" loading={busy === 'dispose'} disabled={!!busy}
                  onPress={() => resolve('dispose')} style={{ flex: 1 }} />
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}
