import React, { useState } from 'react';
import { View, Text, Modal } from 'react-native';
import {
  Screen, Fab, ListItem, Loading, Empty, ErrorBox, BranchFilter, ChipRow, Chip, SelectField, Field, Button, Badge, s,
} from '../components/ui';
import { KeyboardSafeView } from '../components/keyboard';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { WEEKDAYS, weekdayOf, routeWhen, ymd, isYmd, niceDate } from '../services/format';

/*
  Supplier routes, filtered by day:
    Today / a picked date → the routes that apply that day (a dated route replaces
                            the supplier's weekly route for that day)
    Mon … Sun             → the weekly routes for that weekday
    Dates                 → routes set for specific dates
  Suppliers see their own; branch admins pick a supplier; head office also picks a branch.
*/
export default function RoutesScreen({ navigation }) {
  const { isSupplier, isSuper } = useAuth();
  const today = ymd(new Date());
  const [filter, setFilter] = useState({ type: 'date', date: today });
  const [branchId, setBranchId] = useState(0);
  const [supplierId, setSupplierId] = useState(0);
  const [picking, setPicking] = useState(false);
  const [pickDate, setPickDate] = useState(today);

  const suppliers = useLoad(
    () => (isSupplier ? Promise.resolve([]) : api.suppliers({ branch_id: branchId }).then((r) => r.suppliers)),
    [branchId],
  );

  const params = { branch_id: branchId, supplier_id: supplierId || undefined };
  if (filter.type === 'date') params.date = filter.date;
  if (filter.type === 'weekday') params.weekday = filter.weekday;
  if (filter.type === 'dated') params.kind = 'dated';

  const { data, loading, error, refresh, refreshing, reload } = useLoad(
    () => api.routes(params).then((r) => r.routes),
    [filter.type, filter.date, filter.weekday, branchId, supplierId],
  );
  const list = data || [];

  const isDay = (d) => filter.type === 'date' && filter.date === d;
  const pickedOther = filter.type === 'date' && filter.date !== today;

  const heading = filter.type === 'date'
    ? `${filter.date === today ? 'Today' : niceDate(filter.date, false)} · ${WEEKDAYS[weekdayOf(new Date(`${filter.date}T00:00:00`)) - 1].label}`
    : filter.type === 'weekday' ? `Every ${WEEKDAYS[filter.weekday - 1].label}`
      : filter.type === 'dated' ? 'Routes for specific dates' : 'All routes';

  // New route starts on the day being looked at
  const addParams = {
    supplierId: supplierId || undefined,
    ...(filter.type === 'weekday' ? { weekday: filter.weekday } : {}),
    ...(filter.type === 'date' ? (filter.date === today ? { weekday: weekdayOf() } : { route_date: filter.date }) : {}),
    ...(filter.type === 'dated' ? { route_date: today } : {}),
  };

  const supplierOptions = [
    { value: 0, label: 'All order bookers' },
    ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: [x.branch_name, x.status !== 'active' ? 'inactive' : ''].filter(Boolean).join(' · ') })),
  ];

  return (
    <>
      <Screen title={isSupplier ? 'My routes' : 'Routes'} subtitle={`${list.length} route${list.length === 1 ? '' : 's'}`}
        right={<BranchFilter value={branchId} onChange={(b) => { setBranchId(b); setSupplierId(0); }} />}
        onRefresh={refresh} refreshing={refreshing}>
        <ChipRow>
          <Chip label="Today" active={isDay(today)} onPress={() => setFilter({ type: 'date', date: today })} />
          {WEEKDAYS.map((d) => (
            <Chip key={d.value} label={d.short} active={filter.type === 'weekday' && filter.weekday === d.value}
              onPress={() => setFilter({ type: 'weekday', weekday: d.value })} />
          ))}
          <Chip icon="calendar-outline" label={pickedOther ? niceDate(filter.date, false) : 'Pick date'} active={pickedOther}
            onPress={() => { setPickDate(filter.type === 'date' ? filter.date : today); setPicking(true); }} />
          <Chip label="Dated" active={filter.type === 'dated'} onPress={() => setFilter({ type: 'dated' })} />
          <Chip label="All" active={filter.type === 'all'} onPress={() => setFilter({ type: 'all' })} />
        </ChipRow>

        {!isSupplier && (
          <View style={{ flexDirection: 'row', marginBottom: 10 }}>
            <SelectField compact value={supplierId} onChange={setSupplierId} options={supplierOptions}
              placeholder="Order booker" label="Order booker" alwaysSearch searchPlaceholder="Search order bookers" />
          </View>
        )}

        <Text style={[s.section, { marginBottom: 8 }]}>{heading}</Text>

        {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : !list.length
          ? <Empty icon="map-outline" text={filter.type === 'date'
            ? 'No route for this day. Add a weekly route, or one just for this date.'
            : 'No routes here yet. Add the shops to visit on each day.'} />
          : list.map((r) => (
            <ListItem
              key={r.id}
              icon={r.kind === 'dated' ? 'calendar-outline' : 'map-outline'}
              title={[routeWhen(r), r.name].filter(Boolean).join(' · ')}
              badge={r.kind === 'dated' && filter.type === 'date' ? <Badge status="confirmed" label="this date" /> : null}
              subtitle={[!isSupplier ? r.supplier_name : null, r.roads.join(', ')].filter(Boolean).join(' · ') || 'No roads entered'}
              meta={[`${r.stops} shop${r.stops === 1 ? '' : 's'}`, isSuper && !branchId ? r.branch_name : null].filter(Boolean).join(' · ')}
              onPress={() => navigation.navigate('RouteDetail', { id: r.id })}
            />
          ))}
      </Screen>
      <Fab label="Route" onPress={() => navigation.navigate('RouteForm', addParams)} />

      <Modal visible={picking} transparent animationType="fade" onRequestClose={() => setPicking(false)}>
        <KeyboardSafeView modal style={[s.modalBack, { justifyContent: 'center', padding: 24 }]}>
          <View style={[s.card, { padding: 18 }]}>
            <Text style={[s.sheetTitle, { marginBottom: 12 }]}>Routes on a date</Text>
            <Field label="Date (YYYY-MM-DD)" value={pickDate} onChangeText={setPickDate} autoCapitalize="none"
              keyboardType="numbers-and-punctuation" error={pickDate && !isYmd(pickDate) ? 'Invalid date' : ''} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Cancel" variant="outline" onPress={() => setPicking(false)} style={{ flex: 1 }} />
              <Button title="Show" disabled={!isYmd(pickDate)} style={{ flex: 1 }}
                onPress={() => { setFilter({ type: 'date', date: pickDate }); setPicking(false); }} />
            </View>
          </View>
        </KeyboardSafeView>
      </Modal>
    </>
  );
}
