import React, { useState } from 'react';
import { View } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, SectionTitle, Segmented, BranchField } from '../components/ui';
import { api } from '../services/api';

export default function SupplierFormScreen({ navigation, route }) {
  const sup = route.params?.supplier;
  const [f, setF] = useState({
    name: sup?.name || '', email: sup?.email || '', phone: sup?.phone || '', password: '',
    status: sup?.status || 'active', branch_id: route.params?.branchId || 0,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveSupplier({ id: sup?.id, ...f });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  const viewHistory = sup && (
    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
      <Button small variant="ghost" icon="receipt-outline" title="Orders" style={{ flex: 1 }}
        onPress={() => navigation.navigate('Orders', { supplierId: sup.id, title: sup.name })} />
      <Button small variant="ghost" icon="wallet-outline" title="Collections" style={{ flex: 1 }}
        onPress={() => navigation.navigate('Payments', { collectedBy: sup.id, title: sup.name })} />
    </View>
  );

  return (
    <Screen title={sup ? sup.name : 'New order booker'} subtitle={sup?.branch_name}
      footer={<Footer><Button title={sup ? 'Save changes' : 'Create order booker'} onPress={save} loading={saving} /></Footer>}>
      {viewHistory}
      {!sup && <BranchField value={f.branch_id} onChange={set('branch_id')} />}
      <Field label="Name" value={f.name} onChangeText={set('name')} />
      <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
      <SectionTitle>Login</SectionTitle>
      <Field label="Email" value={f.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" />
      <Field
        label={sup ? 'New password' : 'Password'} value={f.password} onChangeText={set('password')} secureTextEntry
        hint={sup ? 'Leave empty to keep the current password' : 'At least 6 characters'}
      />
      {sup && (
        <>
          <SectionTitle>Status</SectionTitle>
          <Segmented value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Disabled' }]} />
        </>
      )}
    </Screen>
  );
}
