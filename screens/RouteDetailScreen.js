import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen, HeaderButton, Card, KV, SectionTitle, Loading, ErrorBox, Empty, Badge, Button } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, routeWhen } from '../services/format';
import { colors } from '../theme';

// One route: its shops in visiting order, with the road for each and quick actions
export default function RouteDetailScreen({ navigation, route }) {
  const id = route.params?.id;
  const { isSuper, isSupplier } = useAuth();
  const { data: r, loading, error, reload, refresh, refreshing } = useLoad(() => api.route(id).then((x) => x.route), [id]);

  return (
    <Screen
      title={r ? routeWhen(r) : 'Route'}
      subtitle={r ? [r.name, !isSupplier ? r.supplier_name : null].filter(Boolean).join(' · ') : undefined}
      right={r && <HeaderButton icon="create-outline" onPress={() => navigation.navigate('RouteForm', { route: r })} />}
      onRefresh={refresh} refreshing={refreshing}
    >
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : r && (
        <>
          <Card>
            <KV label={r.kind === 'dated' ? 'Date' : 'Every'} value={routeWhen(r)} />
            {!isSupplier && <KV label="Order booker" value={r.supplier_name} />}
            {isSuper && <KV label="Branch" value={r.branch_name} />}
            <KV label="Shops" value={String(r.shops.length)} />
            {!!r.roads.length && <KV label="Roads" value={r.roads.join(', ')} />}
            {!!r.note && <Text style={st.note}>{r.note}</Text>}
          </Card>

          <SectionTitle>Visiting order</SectionTitle>
          {!r.shops.length ? <Empty icon="storefront-outline" text="No shops on this route" /> : r.shops.map((shop, i) => (
            <View key={shop.id} style={st.stop}>
              <TouchableOpacity style={st.row} onPress={() => navigation.navigate('ShopLedger', { id: shop.id })} activeOpacity={0.7}>
                <View style={st.num}><Text style={st.numText}>{i + 1}</Text></View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={st.title} numberOfLines={1}>{shop.name}</Text>
                    {shop.status !== 'active' && <Badge status={shop.status} />}
                  </View>
                  {!!(shop.road || shop.address) && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                      <Ionicons name="location-outline" size={13} color={colors.muted} />
                      <Text style={st.sub} numberOfLines={2}>{shop.road || shop.address}</Text>
                    </View>
                  )}
                  <Text style={st.meta} numberOfLines={1}>{[shop.owner_name, shop.phone, shop.area].filter(Boolean).join(' · ')}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', marginLeft: 8 }}>
                  <Text style={[st.bal, { color: shop.balance > 0 ? colors.danger : shop.balance < 0 ? colors.success : colors.text }]}>{money(shop.balance)}</Text>
                  <Text style={st.meta}>{shop.balance > 0 ? 'owes' : shop.balance < 0 ? 'advance' : 'clear'}</Text>
                </View>
              </TouchableOpacity>
              {/* Head office doesn't book orders or collect; the others can, right from the route */}
              {!isSuper && shop.status === 'active' && (
                <View style={st.actions}>
                  <Button small variant="ghost" icon="add-circle-outline" title="Book order" style={{ flex: 1 }}
                    onPress={() => navigation.navigate('OrderForm', { shop })} />
                  {isSupplier && (
                    <Button small variant="ghost" icon="cash-outline" title="Collect" style={{ flex: 1 }}
                      onPress={() => navigation.navigate('PaymentForm', { shop })} />
                  )}
                </View>
              )}
            </View>
          ))}
        </>
      )}
    </Screen>
  );
}

const st = StyleSheet.create({
  note: { marginTop: 6, color: colors.muted, fontSize: 13 },
  stop: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 8, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center' },
  num: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  numText: { color: colors.primary, fontWeight: '800', fontSize: 13 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text, flexShrink: 1 },
  sub: { fontSize: 13, color: colors.muted, flexShrink: 1 },
  meta: { fontSize: 12, color: colors.faint, marginTop: 2 },
  bal: { fontSize: 14, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
});
