import React, { useState } from 'react';
import { View, Text, Image } from 'react-native';
import Toast from 'react-native-toast-message';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Screen, Field, Button, Footer, SelectField, Segmented, SectionTitle, BranchField, ChipRow, Chip, s } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { colors } from '../theme';

const num = (v) => (v === undefined || v === null ? '' : String(v));

// value is what's stored and shown on orders/stock ("12 ctn"); sub groups them in the picker
export const UNITS = [
  // Count
  { value: 'pcs', label: 'Piece (pcs)', sub: 'Count' },
  { value: 'unit', label: 'Unit', sub: 'Count' },
  { value: 'pair', label: 'Pair', sub: 'Count' },
  { value: 'set', label: 'Set', sub: 'Count' },
  { value: 'dozen', label: 'Dozen (12)', sub: 'Count' },
  { value: 'gross', label: 'Gross (144)', sub: 'Count' },
  // Packaging
  { value: 'pack', label: 'Pack', sub: 'Packaging' },
  { value: 'packet', label: 'Packet', sub: 'Packaging' },
  { value: 'box', label: 'Box', sub: 'Packaging' },
  { value: 'ctn', label: 'Carton (ctn)', sub: 'Packaging' },
  { value: 'case', label: 'Case', sub: 'Packaging' },
  { value: 'bundle', label: 'Bundle', sub: 'Packaging' },
  { value: 'bag', label: 'Bag', sub: 'Packaging' },
  { value: 'sack', label: 'Sack', sub: 'Packaging' },
  { value: 'pouch', label: 'Pouch', sub: 'Packaging' },
  { value: 'sachet', label: 'Sachet', sub: 'Packaging' },
  { value: 'strip', label: 'Strip', sub: 'Packaging' },
  { value: 'roll', label: 'Roll', sub: 'Packaging' },
  { value: 'tray', label: 'Tray', sub: 'Packaging' },
  { value: 'crate', label: 'Crate', sub: 'Packaging' },
  { value: 'pallet', label: 'Pallet', sub: 'Packaging' },
  // Containers
  { value: 'bottle', label: 'Bottle', sub: 'Container' },
  { value: 'can', label: 'Can', sub: 'Container' },
  { value: 'jar', label: 'Jar', sub: 'Container' },
  { value: 'tin', label: 'Tin', sub: 'Container' },
  { value: 'tube', label: 'Tube', sub: 'Container' },
  { value: 'drum', label: 'Drum', sub: 'Container' },
  { value: 'jerrycan', label: 'Jerrycan', sub: 'Container' },
  { value: 'cylinder', label: 'Cylinder', sub: 'Container' },
  // Weight
  { value: 'mg', label: 'Milligram (mg)', sub: 'Weight' },
  { value: 'g', label: 'Gram (g)', sub: 'Weight' },
  { value: 'kg', label: 'Kilogram (kg)', sub: 'Weight' },
  { value: 'maund', label: 'Maund (40 kg)', sub: 'Weight' },
  { value: 'quintal', label: 'Quintal (100 kg)', sub: 'Weight' },
  { value: 'ton', label: 'Ton (1000 kg)', sub: 'Weight' },
  { value: 'oz', label: 'Ounce (oz)', sub: 'Weight' },
  { value: 'lb', label: 'Pound (lb)', sub: 'Weight' },
  // Volume
  { value: 'ml', label: 'Millilitre (ml)', sub: 'Volume' },
  { value: 'ltr', label: 'Litre (ltr)', sub: 'Volume' },
  { value: 'gal', label: 'Gallon (gal)', sub: 'Volume' },
  { value: 'fl oz', label: 'Fluid ounce (fl oz)', sub: 'Volume' },
  // Length / area
  { value: 'mm', label: 'Millimetre (mm)', sub: 'Length' },
  { value: 'cm', label: 'Centimetre (cm)', sub: 'Length' },
  { value: 'm', label: 'Metre (m)', sub: 'Length' },
  { value: 'inch', label: 'Inch', sub: 'Length' },
  { value: 'ft', label: 'Foot (ft)', sub: 'Length' },
  { value: 'yard', label: 'Yard', sub: 'Length' },
  { value: 'sq ft', label: 'Square foot (sq ft)', sub: 'Area' },
  { value: 'sq m', label: 'Square metre (sq m)', sub: 'Area' },
];

export default function ItemFormScreen({ navigation, route }) {
  const it = route.params?.item;
  const { isSuper, branches, user } = useAuth();
  // Which branches (and their suppliers) can use the item: [] = all branches.
  // Head office chooses; a branch admin's items are for their own branch.
  const [branchIds, setBranchIds] = useState(it?.branch_ids || []);
  const [allBranches, setAllBranches] = useState(!(it?.branch_ids || []).length);
  const toggleBranch = (id) => setBranchIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const cats = useLoad(() => api.categories().then((r) => r.categories));
  const [f, setF] = useState({
    name: it?.name || '', sku: it?.sku || '', unit: it?.unit || 'pcs',
    category_id: it?.category_id || route.params?.categoryId || 0,
    cost_price: num(it?.cost_price), sale_price: num(it?.sale_price), low_stock: num(it?.low_stock ?? 0),
    status: it?.status || 'active', opening_stock: '', branch_id: 0,
  });
  const [image, setImage] = useState(null); // { uri, base64 } picked, not saved yet
  const [removeImage, setRemoveImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const imageUri = image?.uri || (removeImage ? '' : it?.image_url || '');

  const pick = async (fromCamera) => {
    try {
      if (fromCamera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Toast.show({ type: 'error', text1: 'Camera permission is needed to take a photo' });
          return;
        }
      }
      const opts = { mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [1, 1] };
      const r = fromCamera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      // Small JPG uploads fast and is plenty for a product photo
      const actions = a.width > 800 ? [{ resize: { width: 800 } }] : [];
      const out = await ImageManipulator.manipulateAsync(a.uri, actions, { format: ImageManipulator.SaveFormat.JPEG, compress: 0.75, base64: true });
      setImage({ uri: out.uri, base64: out.base64 });
      setRemoveImage(false);
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not open the image', text2: e.message });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveItem({
        id: it?.id, ...f,
        ...(isSuper ? { branch_ids: allBranches ? [] : branchIds } : {}),
        ...(image ? { image: image.base64 } : {}),
        ...(removeImage && !image ? { remove_image: 1 } : {}),
      });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
    } finally {
      setSaving(false);
    }
  };

  const margin = Number(f.sale_price) - Number(f.cost_price);
  const branchName = (id) => branches.find((b) => b.id === id)?.name || '';
  const availability = isSuper
    ? (allBranches ? 'All branches' : branchIds.length ? branchIds.map(branchName).join(', ') : 'Choose branches')
    : `${user.branch?.name || 'Your branch'} only`;
  const canSave = !isSuper || allBranches || branchIds.length > 0;

  return (
    <Screen title={it ? 'Edit item' : 'New item'} subtitle={`For: ${availability}`}
      footer={<Footer><Button title={it ? 'Save changes' : 'Create item'} onPress={save} loading={saving} disabled={!canSave} /></Footer>}>
      <SectionTitle>Available in</SectionTitle>
      {isSuper ? (
        <>
          <Segmented value={allBranches ? 'all' : 'some'} onChange={(v) => setAllBranches(v === 'all')}
            options={[{ value: 'all', label: 'All branches' }, { value: 'some', label: 'Selected branches' }]} />
          {!allBranches && (
            <>
              <ChipRow>
                {branches.filter((b) => b.status === 'active' || branchIds.includes(b.id)).map((b) => (
                  <Chip key={b.id} label={b.name} icon={branchIds.includes(b.id) ? 'checkmark' : undefined}
                    active={branchIds.includes(b.id)} onPress={() => toggleBranch(b.id)} />
                ))}
              </ChipRow>
              <Text style={[s.hint, { marginTop: -4, marginBottom: 14 }]}>
                {branchIds.length ? 'Only these branches and their order bookers will see this item.' : 'Choose at least one branch.'}
              </Text>
            </>
          )}
        </>
      ) : (
        <Text style={[s.hint, { marginTop: 0, marginBottom: 14, fontSize: 13 }]}>
          {it ? 'This item is only for your branch and its order bookers.' : 'Items you add are only for your branch and its order bookers.'}
        </Text>
      )}

      <Text style={s.label}>Item image (optional)</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 }}>
        <View style={{ width: 84, height: 84, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, overflow: 'hidden' }}>
          {imageUri ? <Image source={{ uri: imageUri }} style={{ width: 84, height: 84 }} resizeMode="cover" />
            : <Text style={{ color: colors.faint, fontSize: 12 }}>No image</Text>}
        </View>
        <View style={{ flex: 1, gap: 8 }}>
          <Button small variant="ghost" icon="image-outline" title={imageUri ? 'Change image' : 'Choose image'} onPress={() => pick(false)} />
          <Button small variant="ghost" icon="camera-outline" title="Take photo" onPress={() => pick(true)} />
          {!!imageUri && <Button small variant="outline" icon="trash-outline" title="Remove" onPress={() => { setImage(null); setRemoveImage(true); }} />}
        </View>
      </View>
      <Field label="Item name" value={f.name} onChangeText={set('name')} />
      <SelectField label="Category" value={f.category_id} onChange={set('category_id')} placeholder="No category"
        options={[{ value: 0, label: 'No category' }, ...(cats.data || []).map((c) => ({ value: c.id, label: c.name }))]} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Field label="SKU / code" value={f.sku} onChangeText={set('sku')} autoCapitalize="characters" style={{ flex: 1 }} />
        <SelectField label="Unit" value={f.unit} onChange={set('unit')} style={{ flex: 1 }}
          options={[
            // An item saved earlier with a unit not in the list keeps it
            ...(UNITS.some((u) => u.value === f.unit) ? [] : [{ value: f.unit, label: f.unit }]),
            ...UNITS,
          ]} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Field label="Cost price" value={f.cost_price} onChangeText={set('cost_price')} keyboardType="decimal-pad" style={{ flex: 1 }} />
        <Field label="Sale price" value={f.sale_price} onChangeText={set('sale_price')} keyboardType="decimal-pad" style={{ flex: 1 }}
          hint={f.sale_price && f.cost_price ? `Margin ${margin.toFixed(2)}` : undefined} />
      </View>
      <Field label="Low stock alert at" value={f.low_stock} onChangeText={set('low_stock')} keyboardType="decimal-pad"
        hint="Stock at or below this shows as low" />

      {!it && (
        <>
          <SectionTitle>Opening stock (optional)</SectionTitle>
          {isSuper && <BranchField value={f.branch_id} onChange={set('branch_id')} />}
          <Field label="Quantity in stock now" value={f.opening_stock} onChangeText={set('opening_stock')} keyboardType="decimal-pad"
            hint={isSuper ? (allBranches ? 'Added to the branch chosen above' : 'Added to the branch chosen above (one of the branches this item is for)') : 'Added to your branch'} />
        </>
      )}
      {it && (
        <>
          <SectionTitle>Status</SectionTitle>
          <Segmented value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Hidden' }]} />
        </>
      )}
    </Screen>
  );
}
