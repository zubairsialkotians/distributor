import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import {
  Screen, Field, Button, Footer, Segmented, SectionTitle, SelectField, ChipRow, Chip, Empty, s,
} from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { WEEKDAYS, weekdayOf, ymd, isYmd } from '../services/format';
import { colors } from '../theme';

/*
  Add / edit a route.
    params.route        — the full route from RouteDetail (with shops) when editing
    params.weekday / route_date / supplierId — defaults for a new route
  Suppliers plan their own routes; admins pick the supplier, and the shops come from
  that supplier's branch.
*/
export default function RouteFormScreen({ navigation, route }) {
  const { user, isSupplier, isSuper } = useAuth();
  const r = route.params?.route;
  const p = route.params || {};

  const [supplierId, setSupplierId] = useState(r?.supplier_id || p.supplierId || (isSupplier ? user.id : 0));
  const [kind, setKind] = useState(r?.kind || (p.route_date ? 'dated' : 'weekly'));
  const [weekday, setWeekday] = useState(r?.weekday || p.weekday || weekdayOf());
  const [routeDate, setRouteDate] = useState(r?.route_date || p.route_date || ymd(new Date()));
  const [name, setName] = useState(r?.name || '');
  const [note, setNote] = useState(r?.note || '');
  const [stops, setStops] = useState(
    (r?.shops || []).map((x) => ({ shop_id: x.id, name: x.name, area: x.area, road: x.road || '' })),
  );
  const [saving, setSaving] = useState(false);

  const suppliers = useLoad(
    () => (isSupplier ? Promise.resolve([]) : api.suppliers({}).then((x) => x.suppliers)), [],
  );
  const supplier = (suppliers.data || []).find((x) => x.id === supplierId);
  // Head office sees every branch's shops, so ask only for the supplier's branch
  const branchId = isSuper ? supplier?.branch_id || r?.branch_id || 0 : 0;
  // A route only has the supplier's own shops
  const shops = useLoad(
    () => (!supplierId || (isSuper && !branchId) ? Promise.resolve([])
      : api.shops({ branch_id: branchId, supplier_id: isSupplier ? undefined : supplierId }).then((x) => x.shops)),
    [branchId, supplierId],
  );

  // Admin switched to another supplier: the previous supplier's shops can't be used
  const [lastSupplier, setLastSupplier] = useState(supplierId);
  useEffect(() => {
    if (isSupplier || supplierId === lastSupplier) return;
    if (lastSupplier && stops.length) {
      setStops([]);
      Toast.show({ type: 'info', text1: 'Shops cleared', text2: "A route only has the chosen order booker's shops." });
    }
    setLastSupplier(supplierId);
  }, [supplierId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addShop = (shop) => {
    if (!shop || stops.some((x) => x.shop_id === shop.id)) return;
    setStops((prev) => [...prev, { shop_id: shop.id, name: shop.name, area: shop.area, road: shop.address || shop.area || '' }]);
  };

  // Back from "Add new shop": put the new shop on the route once the list has it
  const newShopId = p.newShopId;
  useEffect(() => {
    if (!newShopId) return;
    const shop = (shops.data || []).find((x) => x.id === newShopId);
    if (shop) { addShop(shop); navigation.setParams({ newShopId: undefined }); } else shops.silentReload();
  }, [newShopId, shops.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const shopOptions = useMemo(() => (shops.data || [])
    .filter((x) => x.status === 'active' && !stops.some((st) => st.shop_id === x.id))
    .map((x) => ({ value: x.id, label: x.name, sub: [x.address, x.area].filter(Boolean).join(' · ') })), [shops.data, stops]);

  const setRoad = (i, road) => setStops((prev) => prev.map((x, j) => (j === i ? { ...x, road } : x)));
  const move = (i, dir) => setStops((prev) => {
    const j = i + dir;
    if (j < 0 || j >= prev.length) return prev;
    const next = [...prev];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const remove = (i) => setStops((prev) => prev.filter((_, j) => j !== i));

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.saveRoute({
        id: r?.id, supplier_id: isSupplier ? undefined : supplierId, kind, name, note,
        weekday: kind === 'weekly' ? weekday : undefined,
        route_date: kind === 'dated' ? routeDate : undefined,
        stops: stops.map((x) => ({ shop_id: x.shop_id, road: x.road })),
      });
      Toast.show({ type: 'success', text1: res.message });
      if (r) navigation.goBack();
      else navigation.replace('RouteDetail', { id: res.id });
    } catch (e) {
      // Already a route for that day/date: offer to open it instead
      if (e.data?.route_id) {
        if (await confirmAction('Route already exists', e.message, 'Open it')) navigation.replace('RouteDetail', { id: e.data.route_id });
      } else {
        Toast.show({ type: 'error', text1: 'Could not save', text2: e.message });
      }
    } finally {
      setSaving(false);
    }
  };

  const del = async () => {
    if (!(await confirmAction('Delete route?', 'The shops stay; only this route is removed.', 'Delete', true))) return;
    try {
      await api.deleteRoute(r.id);
      Toast.show({ type: 'success', text1: 'Route deleted' });
      navigation.popTo('Routes');
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Could not delete', text2: e.message });
    }
  };

  const valid = (isSupplier || supplierId) && stops.length && (kind === 'weekly' ? weekday : isYmd(routeDate));

  return (
    <Screen title={r ? 'Edit route' : 'New route'} footer={(
      <Footer>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {r && <Button title="Delete" variant="outline" onPress={del} />}
          <Button title={r ? 'Save changes' : 'Add route'} onPress={save} loading={saving} disabled={!valid} style={{ flex: 1 }} />
        </View>
      </Footer>
    )}>
      {!isSupplier && (
        <SelectField label="Order booker" value={supplierId} onChange={setSupplierId} placeholder="Choose order booker" alwaysSearch
          searchPlaceholder="Search order bookers"
          options={(suppliers.data || []).filter((x) => x.status === 'active' || x.id === supplierId)
            .map((x) => ({ value: x.id, label: x.name, sub: [x.branch_name, x.phone].filter(Boolean).join(' · ') }))} />
      )}

      <SectionTitle>When</SectionTitle>
      <Segmented value={kind} onChange={setKind}
        options={[{ value: 'weekly', label: 'Every week' }, { value: 'dated', label: 'Specific date' }]} />
      {kind === 'weekly' ? (
        <ChipRow style={{ marginBottom: 14 }}>
          {WEEKDAYS.map((d) => <Chip key={d.value} label={d.short} active={weekday === d.value} onPress={() => setWeekday(d.value)} />)}
        </ChipRow>
      ) : (
        <Field label="Date (YYYY-MM-DD)" value={routeDate} onChangeText={setRouteDate} autoCapitalize="none"
          keyboardType="numbers-and-punctuation" error={routeDate && !isYmd(routeDate) ? 'Invalid date' : ''}
          hint="On this date it replaces the order booker's weekly route for that day." />
      )}

      <Field label="Route name (optional)" value={name} onChangeText={setName} placeholder="e.g. Saddar – GT Road" />

      <SectionTitle>Shops in visiting order ({stops.length})</SectionTitle>
      {!stops.length && <Empty icon="storefront-outline" text="Add the shops to visit, in the order you go to them." />}
      {stops.map((x, i) => (
        <View key={x.shop_id} style={st.stop}>
          <View style={st.head}>
            <View style={st.num}><Text style={st.numText}>{i + 1}</Text></View>
            <Text style={st.title} numberOfLines={1}>{x.name}</Text>
            <TouchableOpacity onPress={() => move(i, -1)} disabled={i === 0} hitSlop={6} style={st.icon}>
              <Ionicons name="arrow-up" size={18} color={i === 0 ? colors.border : colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => move(i, 1)} disabled={i === stops.length - 1} hitSlop={6} style={st.icon}>
              <Ionicons name="arrow-down" size={18} color={i === stops.length - 1 ? colors.border : colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => remove(i)} hitSlop={6} style={st.icon}>
              <Ionicons name="close-circle" size={20} color={colors.danger} />
            </TouchableOpacity>
          </View>
          <Field value={x.road} onChangeText={(v) => setRoad(i, v)} placeholder="Road / address" style={{ marginBottom: 0, marginTop: 8 }} />
        </View>
      ))}

      {!supplierId || (isSuper && !branchId) ? (
        <Text style={[s.hint, { marginBottom: 14 }]}>Choose the order booker first: the route uses the shops assigned to them.</Text>
      ) : (
        <SelectField
          label={stops.length ? 'Add another shop' : 'Add shop'}
          value={0}
          options={shopOptions}
          onChange={(v) => addShop((shops.data || []).find((x) => x.id === v))}
          placeholder={shops.loading ? 'Loading shops…' : 'Choose shop'}
          alwaysSearch
          searchPlaceholder="Search shop, address, area"
          // The new shop is assigned to this route's supplier (in their branch)
          action={{ label: 'Add new shop', onPress: () => navigation.navigate('ShopForm', { returnTo: 'RouteForm', branchId, supplierId }) }}
        />
      )}

      <Field label="Note (optional)" value={note} onChangeText={setNote} multiline />
    </Screen>
  );
}

const st = StyleSheet.create({
  stop: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 10, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center' },
  num: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  numText: { color: colors.primary, fontWeight: '800', fontSize: 12 },
  title: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.text },
  icon: { paddingHorizontal: 6 },
});
