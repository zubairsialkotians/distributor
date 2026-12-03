import React, { useState } from 'react';
import { View } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, Segmented, SectionTitle, BranchField } from '../components/ui';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { isYmd } from '../services/format';

export default function AssetFormScreen({ navigation, route }) {
  const a = route.params?.asset;
  const [f, setF] = useState({
    name: a?.name || '', category: a?.category || '', quantity: a ? String(a.quantity) : '1', value: a ? String(a.value) : '',
    purchase_date: a?.purchase_date || '', assigned_to: a?.assigned_to || '', note: a?.note || '', status: a?.status || 'active',
    branch_id: route.params?.branchId || 0,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));
  const dateBad = !!f.purchase_date && !isYmd(f.purchase_date);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveAsset({ id: a?.id, ...f });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await confirmAction('Delete asset?', 'Use "Disposed" instead to keep its history.', 'Delete', true))) return;
    try {
      await api.deleteAsset(a.id);
      Toast.show({ type: 'success', text1: 'Asset deleted' });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not delete', text2: e.message });
    }
  };

  return (
    <Screen title={a ? 'Edit asset' : 'New asset'} footer={(
      <Footer>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {a && <Button title="Delete" variant="outline" onPress={remove} />}
          <Button title="Save" onPress={save} loading={saving} disabled={dateBad} style={{ flex: 1 }} />
        </View>
      </Footer>
    )}>
      {!a && <BranchField value={f.branch_id} onChange={set('branch_id')} />}
      <Field label="Asset name" value={f.name} onChangeText={set('name')} placeholder="e.g. Suzuki pickup LEB-1234" />
      <Field label="Category" value={f.category} onChangeText={set('category')} placeholder="Vehicle, Equipment, Furniture…" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Field label="Quantity" value={f.quantity} onChangeText={set('quantity')} keyboardType="decimal-pad" style={{ flex: 1 }} />
        <Field label="Value" value={f.value} onChangeText={set('value')} keyboardType="decimal-pad" style={{ flex: 1 }} />
      </View>
      <Field label="Purchase date (YYYY-MM-DD)" value={f.purchase_date} onChangeText={set('purchase_date')} autoCapitalize="none" error={dateBad ? 'Invalid date' : ''} />
      <Field label="Assigned to" value={f.assigned_to} onChangeText={set('assigned_to')} placeholder="Person or route" />
      <Field label="Note" value={f.note} onChangeText={set('note')} multiline />
      {a && (
        <>
          <SectionTitle>Status</SectionTitle>
          <Segmented value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'In use' }, { value: 'disposed', label: 'Disposed' }]} />
        </>
      )}
    </Screen>
  );
}
