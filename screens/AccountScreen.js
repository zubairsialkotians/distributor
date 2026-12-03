import React, { useState } from 'react';
import { Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Card, KV, SectionTitle, Field, Button } from '../components/ui';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { niceDate, ROLE_LABELS } from '../services/format';
import { colors } from '../theme';

export default function AccountScreen({ navigation }) {
  const { user, logout, isSuper } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [saving, setSaving] = useState(false);

  const change = async () => {
    setSaving(true);
    try {
      const r = await api.changePassword(current, next);
      Toast.show({ type: 'success', text1: r.message, text2: 'Other devices have been signed out' });
      setCurrent(''); setNext('');
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not change password', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    if (await confirmAction('Sign out?', '', 'Sign out', true)) logout();
  };

  return (
    <Screen title="My account">
      <Card>
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.black }}>{user.name}</Text>
        <Text style={{ color: colors.muted, marginBottom: 8 }}>{user.email}</Text>
        <KV label="Role" value={ROLE_LABELS[user.role]} />
        <KV label="Company" value={user.company?.name} />
        {user.branch && <KV label="Branch" value={user.branch.name} />}
        {user.branch?.location ? <KV label="Location" value={user.branch.location} /> : null}
        {isSuper && <KV label="Subscription until" value={user.company?.subscription_until ? niceDate(user.company.subscription_until, false) : 'No expiry'} />}
      </Card>
      {isSuper && (
        <Button title="Bill settings (logo, support phone, caption)" variant="ghost" icon="color-palette-outline"
          onPress={() => navigation.navigate('Company')} style={{ marginBottom: 6 }} />
      )}

      <SectionTitle>Change password</SectionTitle>
      <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry />
      <Field label="New password" value={next} onChangeText={setNext} secureTextEntry hint="At least 6 characters" />
      <Button title="Change password" variant="outline" onPress={change} loading={saving} disabled={!current || next.length < 6} />

      <Button title="Sign out" variant="danger" icon="log-out-outline" onPress={signOut} style={{ marginTop: 28 }} />
    </Screen>
  );
}
