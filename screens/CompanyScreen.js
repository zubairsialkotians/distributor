import React, { useMemo, useState } from 'react';
import { View, Text, Image, Switch, useWindowDimensions } from 'react-native';
import Toast from 'react-native-toast-message';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Screen, Card, Field, Button, Footer, SectionTitle, s } from '../components/ui';
import DocView from '../components/DocView';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildBill } from '../services/documents';
import { ymd } from '../services/format';
import { colors } from '../theme';

// Head office settings: logo, support phone and caption printed on every bill and order sheet;
// the image on the Book order screen; whether branch admins see profit
export default function CompanyScreen({ navigation }) {
  const { user, refreshUser } = useAuth();
  const company = user.company || {};
  const [phone, setPhone] = useState(company.support_phone || '');
  const [caption, setCaption] = useState(company.bill_caption || '');
  const [logo, setLogo] = useState(null); // { uri, base64 } picked, not saved yet
  const [removeLogo, setRemoveLogo] = useState(false);
  const [orderImage, setOrderImage] = useState(null); // { uri, base64 } picked, not saved yet
  const [removeOrderImage, setRemoveOrderImage] = useState(false);
  const [branchProfit, setBranchProfit] = useState(company.branch_profit !== false);
  const [saving, setSaving] = useState(false);
  const { width } = useWindowDimensions();

  const logoUri = logo?.uri || (removeLogo ? '' : company.logo_url);
  const orderImageUri = orderImage?.uri || (removeOrderImage ? '' : company.order_image_url);

  const pick = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      // Small PNG keeps transparency and uploads fast
      const actions = a.width > 600 ? [{ resize: { width: 600 } }] : [];
      const out = await ImageManipulator.manipulateAsync(a.uri, actions, { format: ImageManipulator.SaveFormat.PNG, base64: true });
      setLogo({ uri: out.uri, base64: out.base64 });
      setRemoveLogo(false);
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not open the image', text2: e.message });
    }
  };

  // Image for the Book order screen: a JPG up to 1000 px wide is sharp and still small
  const pickOrderImage = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      const actions = a.width > 1000 ? [{ resize: { width: 1000 } }] : [];
      const out = await ImageManipulator.manipulateAsync(a.uri, actions, { format: ImageManipulator.SaveFormat.JPEG, compress: 0.8, base64: true });
      setOrderImage({ uri: out.uri, base64: out.base64 });
      setRemoveOrderImage(false);
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not open the image', text2: e.message });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveCompany({
        support_phone: phone.trim(),
        bill_caption: caption.trim(),
        ...(logo ? { logo: logo.base64 } : {}),
        ...(removeLogo && !logo ? { remove_logo: 1 } : {}),
        ...(orderImage ? { order_image: orderImage.base64 } : {}),
        ...(removeOrderImage && !orderImage ? { remove_order_image: 1 } : {}),
        branch_profit: branchProfit ? 1 : 0,
      });
      await refreshUser();
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: e.message, visibilityTime: 6000 });
    } finally {
      setSaving(false);
    }
  };

  // A sample bill so the head office sees how it looks
  const sample = useMemo(() => buildBill({
    order_no: 'ORD-00001', status: 'confirmed', created_at: `${ymd(new Date())} 10:30:00`,
    branch_name: user.branch?.name || 'Main branch', branch_location: 'Branch address',
    shop_name: 'Sample shop', shop_area: 'Market area', shop_phone: '0300 0000000', supplier_name: 'Order booker',
    items: [
      { name: 'Sample item', qty: 10, unit: 'pcs', price: 120, line_total: 1200, discount_amount: 0 },
      { name: 'Another item', qty: 2, unit: 'box', price: 850, line_total: 1700, discount_amount: 0 },
    ],
    subtotal: 2900, items_discount: 0, discount: 0, tax_amount: 0, service_amount: 0, total: 2900, paid: 0, due: 2900,
  }, { ...company, support_phone: phone.trim(), bill_caption: caption.trim(), logo_url: logoUri }, { showBalance: false }),
  [user, company, phone, caption, logoUri]);

  return (
    <Screen
      title="Settings"
      subtitle={company.name}
      footer={<Footer><Button testID="company-save" title="Save" onPress={save} loading={saving} /></Footer>}
    >
      <Card>
        <Text style={s.label}>Company logo</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View style={{ width: 84, height: 84, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
            {logoUri ? <Image source={{ uri: logoUri }} style={{ width: 76, height: 76 }} resizeMode="contain" />
              : <Text style={{ color: colors.faint, fontSize: 12 }}>No logo</Text>}
          </View>
          <View style={{ flex: 1, gap: 8 }}>
            <Button small variant="ghost" icon="image-outline" title={logoUri ? 'Change logo' : 'Choose logo'} onPress={pick} />
            {!!logoUri && <Button small variant="outline" icon="trash-outline" title="Remove" onPress={() => { setLogo(null); setRemoveLogo(true); }} />}
          </View>
        </View>
        <Text style={[s.itemMeta, { marginTop: 8 }]}>PNG or JPG, square works best. Shown on every bill and order sheet.</Text>
      </Card>

      <Field label="Support phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="e.g. 0300 1234567" maxLength={40}
        hint="Printed as “For support call …”" />
      <Field label="Bill caption" value={caption} onChangeText={setCaption} multiline maxLength={300}
        placeholder="e.g. Thank you for your business. Goods once sold will not be returned."
        hint={`Shown at the bottom of every bill · ${caption.length}/300`} />

      <SectionTitle>Book order screen</SectionTitle>
      <Card>
        <Text style={s.label}>Image before items are added</Text>
        {orderImageUri ? (
          <Image source={{ uri: orderImageUri }} style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 10, backgroundColor: colors.background }} resizeMode="cover" />
        ) : (
          <View style={{ height: 90, borderRadius: 10, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: colors.faint, fontSize: 12 }}>No image: "Tap to add items" is shown</Text>
          </View>
        )}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Button small variant="ghost" icon="image-outline" title={orderImageUri ? 'Change image' : 'Choose image'} onPress={pickOrderImage} style={{ flex: 1 }} />
          {!!orderImageUri && <Button small variant="outline" icon="trash-outline" title="Remove" onPress={() => { setOrderImage(null); setRemoveOrderImage(true); }} />}
        </View>
        <Text style={[s.itemMeta, { marginTop: 8 }]}>Shown to everyone booking an order until they add the first item (an offer, a new product…). Wide images work best.</Text>
      </Card>

      <SectionTitle>Branch admins</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.itemTitle}>Show profit to branch admins</Text>
            <Text style={[s.itemMeta, { marginTop: 4 }]}>
              {branchProfit
                ? 'Branch admins see net and gross profit, the Profit & Loss report, and profit on orders and sales.'
                : 'Hidden: branch admins see sales and expenses, but no profit, no Profit & Loss report and no order profit.'}
            </Text>
          </View>
          <Switch value={branchProfit} onValueChange={setBranchProfit} trackColor={{ true: colors.primary }} />
        </View>
      </Card>

      <SectionTitle>Bill preview</SectionTitle>
      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 6, alignSelf: 'center' }}>
        <DocView model={sample} width={Math.min(width - 28, 520)} />
      </View>
    </Screen>
  );
}
