import React, { useState } from 'react';
import { View, Modal, Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Fab, ListItem, Badge, Loading, Empty, ErrorBox, Field, Button, Segmented, s } from '../components/ui';
import { KeyboardSafeView } from '../components/keyboard';
import { useLoad } from '../components/useData';
import { api } from '../services/api';

export default function CategoriesScreen({ navigation }) {
  const { data, loading, error, refresh, refreshing, reload } = useLoad(() => api.categories().then((r) => r.categories));
  const [edit, setEdit] = useState(null); // { id?, name, status }
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveCategory(edit);
      Toast.show({ type: 'success', text1: r.message });
      setEdit(null);
      reload();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Screen title="Categories" subtitle="Shared by all branches" onRefresh={refresh} refreshing={refreshing}>
        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !data.length
          ? <Empty icon="grid-outline" text="No categories yet" />
          : data.map((c) => (
            <ListItem
              key={c.id}
              icon="grid-outline"
              title={c.name}
              badge={c.status !== 'active' ? <Badge status={c.status} /> : null}
              subtitle={`${c.item_count} item${c.item_count === 1 ? '' : 's'}`}
              onPress={() => setEdit({ id: c.id, name: c.name, status: c.status })}
            />
          ))}
      </Screen>
      <Fab label="Category" onPress={() => setEdit({ name: '', status: 'active' })} />

      <Modal visible={!!edit} transparent animationType="fade" onRequestClose={() => setEdit(null)}>
        <KeyboardSafeView modal style={[s.modalBack, { justifyContent: 'center', padding: 24 }]}>
          <View style={[s.card, { padding: 18 }]}>
            <Text style={[s.sheetTitle, { marginBottom: 12 }]}>{edit?.id ? 'Edit category' : 'New category'}</Text>
            <Field label="Name" value={edit?.name} onChangeText={(name) => setEdit((p) => ({ ...p, name }))} autoFocus />
            {!!edit?.id && (
              <Segmented value={edit.status} onChange={(status) => setEdit((p) => ({ ...p, status }))}
                options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Hidden' }]} />
            )}
            {!!edit?.id && (
              <Button small variant="ghost" title="View items" style={{ marginBottom: 12 }}
                onPress={() => { const id = edit.id; setEdit(null); navigation.navigate('Items', { categoryId: id }); }} />
            )}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Cancel" variant="outline" onPress={() => setEdit(null)} style={{ flex: 1 }} />
              <Button title="Save" onPress={save} loading={saving} style={{ flex: 1 }} />
            </View>
          </View>
        </KeyboardSafeView>
      </Modal>
    </>
  );
}
