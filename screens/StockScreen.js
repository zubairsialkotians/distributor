import React, { useState } from 'react';
import { View, Text, Modal, TouchableOpacity } from 'react-native';
import Toast from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import {
  Screen, Loading, Empty, ErrorBox, SearchBar, ChipRow, Chip, BranchFilter, Stat, StatGrid, Card, Field, Button,
  Segmented, SelectField, HeaderButton, s,
} from '../components/ui';
import { KeyboardSafeView } from '../components/keyboard';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty } from '../services/format';
import { colors } from '../theme';

export default function StockScreen({ navigation, route }) {
  const { isSuper, branches } = useAuth();
  const [branchId, setBranchId] = useState(0);
  const [cat, setCat] = useState(0);
  const [q, setQ] = useState('');
  const [low, setLow] = useState(!!route.params?.low);
  const [adjust, setAdjust] = useState(null);

  const cats = useLoad(() => api.categories({ active: 1 }).then((r) => r.categories));
  const { data, loading, error, refresh, refreshing, reload } = useLoad(
    () => api.stock({ branch_id: branchId, category_id: cat, low: low ? 1 : 0 }), [branchId, cat, low],
  );
  const t = q.trim().toLowerCase();
  const rows = (data?.stock || []).filter((r) => !t || `${r.name} ${r.sku}`.toLowerCase().includes(t));
  const showBranches = isSuper && !branchId;

  return (
    <>
      <Screen
        title="Stock"
        subtitle={isSuper ? (branchId ? branches.find((b) => b.id === branchId)?.name : 'All branches') : undefined}
        right={(
          <View style={{ flexDirection: 'row' }}>
            <HeaderButton icon="warning-outline" onPress={() => navigation.navigate('Damages', { branchId })} />
            <HeaderButton icon="time-outline" onPress={() => navigation.navigate('StockMoves', { branchId })} />
          </View>
        )}
        onRefresh={refresh} refreshing={refreshing}
      >
        {isSuper && <View style={{ marginBottom: 10 }}><BranchFilter value={branchId} onChange={setBranchId} /></View>}
        <SearchBar value={q} onChangeText={setQ} placeholder="Search item or SKU" />
        <ChipRow>
          <Chip icon="alert-circle-outline" label="Low stock" active={low} onPress={() => setLow(!low)} />
          <Chip label="All categories" active={!cat} onPress={() => setCat(0)} />
          {(cats.data || []).map((c) => <Chip key={c.id} label={c.name} active={cat === c.id} onPress={() => setCat(c.id)} />)}
        </ChipRow>

        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
          <>
            <StatGrid>
              <Stat label="Stock value (cost)" value={money(data.totals.cost_value)} tone="primary" />
              <Stat label="Stock value (sale)" value={money(data.totals.sale_value)} />
              <Stat label="Items" value={String(data.stock.length)} />
              <Stat label="Low stock" value={String(data.totals.low_count)} tone={data.totals.low_count ? 'warn' : 'default'} />
            </StatGrid>
            {!rows.length ? <Empty icon="cube-outline" text={low ? 'No low stock items' : 'No items. Add items first.'} /> : rows.map((r) => (
              <Card key={r.item_id} onPress={() => setAdjust(r)} style={{ padding: 12, marginBottom: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.itemTitle}>{r.name}</Text>
                    <Text style={s.itemMeta}>{[r.category_name, r.sku].filter(Boolean).join(' · ')} · cost {money(r.cost_price)}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[s.itemRight, r.is_low && { color: colors.warning }]}>{qty(r.qty)} {r.unit}</Text>
                    <Text style={s.itemMeta}>{money(r.qty * r.cost_price)}</Text>
                  </View>
                </View>
                {showBranches && r.branches.length > 1 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {r.branches.map((b) => (
                      <View key={b.branch_id} style={{ backgroundColor: b.qty <= r.low_stock ? colors.warningSoft : colors.primarySoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
                        <Text style={{ fontSize: 12, color: b.qty <= r.low_stock ? colors.warning : colors.primary, fontWeight: '600' }}>{b.branch_name}: {qty(b.qty)}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </Card>
            ))}
          </>
        )}
      </Screen>
      {adjust && (
        <AdjustModal
          row={adjust}
          branchId={branchId}
          onClose={() => setAdjust(null)}
          onDone={() => { setAdjust(null); reload(); }}
          onHistory={() => { const id = adjust.item_id; setAdjust(null); navigation.navigate('StockMoves', { itemId: id, branchId, title: adjust.name }); }}
          onDamaged={(b) => { const id = adjust.item_id; setAdjust(null); navigation.navigate('DamageForm', { itemId: id, branchId: b }); }}
        />
      )}
    </>
  );
}

function AdjustModal({ row, branchId, onClose, onDone, onHistory, onDamaged }) {
  const { isSuper, branches } = useAuth();
  const [type, setType] = useState('in');
  const [branch, setBranch] = useState(branchId || (isSuper && branches.length === 1 ? branches[0].id : 0));
  const [amount, setAmount] = useState('');
  const [cost, setCost] = useState(String(row.cost_price || ''));
  const [updateCost, setUpdateCost] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const current = isSuper ? (row.branches.find((b) => b.branch_id === branch)?.qty ?? 0) : row.qty;

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.adjustStock({
        branch_id: branch, item_id: row.item_id, type, qty: amount, unit_cost: cost, update_cost: updateCost ? 1 : 0, note,
      });
      Toast.show({ type: 'success', text1: r.message, text2: `${row.name}: ${qty(r.qty)} ${row.unit}` });
      onDone();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not update stock', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView modal style={s.modalBack}>
        <View style={[s.sheet, { maxHeight: '90%' }]}>
          <View style={s.sheetHead}>
            <View style={{ flex: 1 }}>
              <Text style={s.sheetTitle}>{row.name}</Text>
              <Text style={s.itemMeta}>In stock: {qty(current)} {row.unit}</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={10}><Ionicons name="close" size={24} color={colors.text} /></TouchableOpacity>
          </View>
          {isSuper && (
            <SelectField label="Branch" value={branch} onChange={setBranch} placeholder="Choose branch"
              options={branches.map((b) => ({ value: b.id, label: b.name }))} />
          )}
          <Segmented value={type} onChange={setType} options={[
            { value: 'in', label: 'Stock in' }, { value: 'out', label: 'Stock out' }, { value: 'set', label: 'Set count' },
          ]} />
          <Field label={type === 'set' ? 'Counted quantity' : 'Quantity'} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" autoFocus />
          {type === 'in' && (
            <>
              <Field label="Unit cost" value={cost} onChangeText={setCost} keyboardType="decimal-pad" />
              <TouchableOpacity onPress={() => setUpdateCost(!updateCost)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <Ionicons name={updateCost ? 'checkbox' : 'square-outline'} size={22} color={colors.primary} />
                <Text style={{ color: colors.text }}>Use this as the item's cost price</Text>
              </TouchableOpacity>
            </>
          )}
          <Field label="Note" value={note} onChangeText={setNote} placeholder={type === 'in' ? 'e.g. Invoice #, company delivery' : 'Reason'} />
          <Button title="Mark damaged" variant="ghost" icon="warning-outline" small onPress={() => onDamaged(branch)} style={{ marginBottom: 10 }} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="History" variant="outline" icon="time-outline" onPress={onHistory} style={{ flex: 1 }} />
            <Button title="Save" onPress={save} loading={saving} disabled={!amount || (isSuper && !branch)} style={{ flex: 1 }} />
          </View>
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}
