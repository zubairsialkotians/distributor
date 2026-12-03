import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, Button, Footer, SectionTitle, Segmented, Card } from '../components/ui';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { colors } from '../theme';

export default function BranchFormScreen({ navigation, route }) {
  const b = route.params?.branch;
  const { reloadBranches } = useAuth();
  const [f, setF] = useState({
    name: b?.name || '', location: b?.location || '', phone: b?.phone || '',
    admin_name: b?.admin?.name || '', email: b?.admin?.email || '', password: '', status: b?.status || 'active',
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveBranch({ id: b?.id, ...f });
      Toast.show({ type: 'success', text1: r.message });
      reloadBranches();
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen title={b ? 'Edit branch' : 'New branch'} footer={<Footer><Button title={b ? 'Save changes' : 'Create branch'} onPress={save} loading={saving} /></Footer>}>
      <Field label="Branch name" value={f.name} onChangeText={set('name')} placeholder="e.g. Lahore North" />
      <Field label="Location" value={f.location} onChangeText={set('location')} placeholder="City / address" />
      <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />

      <SectionTitle>Branch admin login</SectionTitle>
      <Field label="Admin name" value={f.admin_name} onChangeText={set('admin_name')} placeholder="Defaults to the branch name" />
      <Field label="Email" value={f.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" />
      <Field
        label={b ? 'New password' : 'Password'} value={f.password} onChangeText={set('password')} secureTextEntry
        hint={b ? 'Leave empty to keep the current password. Changing it signs the admin out.' : 'At least 6 characters'}
      />

      {b && (
        <>
          <SectionTitle>Status</SectionTitle>
          <Segmented value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Disabled' }]} />
          {f.status === 'inactive' && (
            <Card style={{ backgroundColor: colors.dangerSoft, borderColor: colors.dangerSoft }}>
              <Text style={{ color: colors.danger }}>A disabled branch's admin and order bookers are signed out and can't log in. Its data is kept.</Text>
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}
