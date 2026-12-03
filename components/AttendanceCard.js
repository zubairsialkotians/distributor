import React, { useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Device from 'expo-device';
import Toast from 'react-native-toast-message';
import { Button } from './ui';
import { useLoad } from './useData';
import { api } from '../services/api';
import { niceDate } from '../services/format';
import { colors } from '../theme';

// "Samsung SM-A155F · Android 14"
function deviceLabel() {
  if (Platform.OS === 'web') return 'Web browser';
  return [Device.manufacturer && Device.modelName && !Device.modelName.startsWith(Device.manufacturer) ? `${Device.manufacturer} ${Device.modelName}` : Device.modelName,
    [Device.osName, Device.osVersion].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}

const time = (dt) => niceDate(dt).split(', ').pop();

// The phone's public internet IP (what websites see), from ipify; '' if it can't be reached
// in a few seconds — attendance is still marked, with the IP the server saw
async function publicIp() {
  for (const url of ['https://api.ipify.org?format=json', 'https://api64.ipify.org?format=json']) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      const ip = (await res.json())?.ip;
      if (ip) return String(ip);
    } catch (_) {}
  }
  return '';
}

/*
  Home screen card for branch admins and order bookers: today's attendance, marked once a
  day (the server records the time, IP and device).
*/
export default function AttendanceCard({ onOpen }) {
  const { data, loading, reload } = useLoad(() => api.attendanceToday(), []);
  const [busy, setBusy] = useState(false);
  if (loading || !data || !data.can_mark) return null;

  const mark = async () => {
    setBusy(true);
    try {
      const r = await api.markAttendance(deviceLabel(), await publicIp());
      Toast.show({ type: 'success', text1: 'Attendance marked', text2: r.message });
      reload();
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not mark attendance', text2: e.message, visibilityTime: 6000 });
      reload();
    } finally {
      setBusy(false);
    }
  };

  const r = data.record;
  return (
    <View style={[st.card, r ? st.done : null]}>
      <Ionicons name={r ? 'checkmark-circle' : 'finger-print-outline'} size={26} color={r ? colors.success : colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={st.title}>{r ? `Present today · ${time(r.marked_at)}` : 'Attendance'}</Text>
        <Text style={st.sub} numberOfLines={2}>
          {r ? `Marked on ${niceDate(r.date, false)}${r.ip ? ` · IP ${r.ip}` : ''}` : "You haven't marked today's attendance yet."}
        </Text>
      </View>
      {r ? (
        <Button small variant="ghost" title="History" onPress={onOpen} />
      ) : (
        <Button small title="Mark" icon="checkmark" loading={busy} onPress={mark} />
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 14, padding: 12,
    borderWidth: 1, borderColor: colors.border, marginBottom: 12,
  },
  done: { backgroundColor: colors.successSoft, borderColor: colors.successSoft },
  title: { fontSize: 15, fontWeight: '800', color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
});
