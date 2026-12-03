import React, { useState } from 'react';
import { View, Text, Image, Modal, TouchableOpacity, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import Toast from 'react-native-toast-message';
import { Button, s } from './ui';
import { colors } from '../theme';

/*
  Payment receipt photo / screenshot (optional).
  ReceiptPicker: camera or gallery → { uri, base64 } (JPEG, max 1600px wide, ~200–500 KB)
  ReceiptThumb:  a saved receipt's URL → thumbnail that opens full screen
*/

async function prepare(asset) {
  const actions = asset.width > 1600 ? [{ resize: { width: 1600 } }] : [];
  const out = await ImageManipulator.manipulateAsync(asset.uri, actions, {
    compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true,
  });
  return { uri: out.uri, base64: out.base64 };
}

// Opens the camera or the gallery; resolves to { uri, base64 } or null
export async function pickReceipt(source) {
  try {
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Toast.show({ type: 'error', text1: 'Camera not allowed', text2: 'Allow camera access in settings, or choose from gallery.' });
        return null;
      }
    }
    const opts = { mediaTypes: ['images'], quality: 1 };
    const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled || !r.assets?.[0]) return null;
    return await prepare(r.assets[0]);
  } catch (e) {
    Toast.show({ type: 'error', text1: 'Could not open the image', text2: e.message });
    return null;
  }
}

export function ReceiptPicker({ value, onChange, label = 'Payment receipt (optional)' }) {
  const [viewing, setViewing] = useState(false);
  const pick = async (source) => { const r = await pickReceipt(source); if (r) onChange(r); };
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.label}>{label}</Text>
      {value ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <TouchableOpacity onPress={() => setViewing(true)}>
            <Image source={{ uri: value.uri }} style={st.thumb} />
          </TouchableOpacity>
          <View style={{ gap: 8 }}>
            <Button small variant="ghost" icon="images-outline" title="Change" onPress={() => pick('library')} />
            <Button small variant="outline" icon="trash-outline" title="Remove" onPress={() => onChange(null)} />
          </View>
          <ReceiptViewer uri={value.uri} visible={viewing} onClose={() => setViewing(false)} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {Platform.OS !== 'web' && <Button small variant="outline" icon="camera-outline" title="Take photo" onPress={() => pick('camera')} />}
          <Button small variant="outline" icon="images-outline" title="Choose screenshot" onPress={() => pick('library')} />
        </View>
      )}
    </View>
  );
}

export function ReceiptThumb({ url, size = 56 }) {
  const [viewing, setViewing] = useState(false);
  if (!url) return null;
  return (
    <>
      <TouchableOpacity onPress={() => setViewing(true)} hitSlop={6}>
        <Image source={{ uri: url }} style={[st.thumb, { width: size, height: size }]} />
      </TouchableOpacity>
      <ReceiptViewer uri={url} visible={viewing} onClose={() => setViewing(false)} />
    </>
  );
}

export function ReceiptViewer({ uri, visible, onClose }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 }}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Payment receipt</Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}><Ionicons name="close" size={28} color="#fff" /></TouchableOpacity>
        </View>
        <Image source={{ uri }} style={{ flex: 1 }} resizeMode="contain" />
      </View>
    </Modal>
  );
}

const st = {
  thumb: { width: 72, height: 72, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: '#f3f4f6' },
};
