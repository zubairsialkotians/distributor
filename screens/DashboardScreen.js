import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Screen, HeaderButton, Stat, StatGrid, SectionTitle, DateRangeBar, BranchFilter, Card, Loading, ErrorBox, ListItem,
} from '../components/ui';
import { useAuth } from '../components/AuthContext';
import AttendanceCard from '../components/AttendanceCard';
import { useLoad } from '../components/useData';
import { api } from '../services/api';
import { money, rangeFor, rangeLabel, ROLE_LABELS } from '../services/format';
import { colors } from '../theme';

// Menu tiles per role; `roles` limits who sees each
const TILES = [
  { key: 'Orders', icon: 'receipt-outline', label: 'Orders' },
  { key: 'OrderForm', icon: 'add-circle-outline', label: 'Book order', roles: ['distributor_supplier', 'distributor_branch_admin'] },
  { key: 'OrderSheet', icon: 'document-text-outline', label: 'Order sheet' },
  { key: 'Shops', icon: 'storefront-outline', label: 'Shops' },
  { key: 'Routes', icon: 'map-outline', label: 'Routes' },
  { key: 'PaymentForm', icon: 'cash-outline', label: 'Collect payment', roles: ['distributor_supplier'] },
  { key: 'Payments', icon: 'wallet-outline', label: 'Collections' },
  { key: 'Credits', icon: 'card-outline', label: 'Credits' },
  { key: 'Purchases', icon: 'cart-outline', label: 'Purchases', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Vendors', icon: 'id-card-outline', label: 'Vendors', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Stock', icon: 'cube-outline', label: 'Stock', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Damages', icon: 'warning-outline', label: 'Damaged', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Items', icon: 'pricetags-outline', label: 'Items' },
  { key: 'Categories', icon: 'grid-outline', label: 'Categories', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Branches', icon: 'business-outline', label: 'Branches', roles: ['distributor_superadmin'] },
  { key: 'Company', icon: 'settings-outline', label: 'Settings', roles: ['distributor_superadmin'] },
  { key: 'Suppliers', icon: 'people-outline', label: 'Order bookers', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Expenses', icon: 'trending-down-outline', label: 'Expenses', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Assets', icon: 'briefcase-outline', label: 'Assets', roles: ['distributor_superadmin', 'distributor_branch_admin'] },
  { key: 'Reports', icon: 'bar-chart-outline', label: 'Reports' },
  { key: 'Attendance', icon: 'finger-print-outline', label: 'Attendance' },
];

export default function DashboardScreen({ navigation }) {
  const { user, role, isSuper, isSupplier, canSeeProfit, reloadBranches } = useAuth();
  const [range, setRange] = useState(rangeFor('today'));
  const [branchId, setBranchId] = useState(0);

  const { data, loading, error, refreshing, refresh, reload, silentReload } = useLoad(
    () => api.dashboard({ from: range.from, to: range.to, branch_id: branchId }).then((r) => r.dashboard),
    [range.from, range.to, branchId],
  );

  // Pending orders arrive while the admin is looking at the home screen
  useEffect(() => {
    const t = setInterval(silentReload, 30000);
    return () => clearInterval(t);
  }, [range.from, range.to, branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  const tiles = TILES.filter((t) => !t.roles || t.roles.includes(role));
  const subtitle = isSuper
    ? `${user.company?.name} · ${ROLE_LABELS[role]}`
    : `${user.branch?.name || ''} · ${ROLE_LABELS[role]}`;

  const go = (screen, params) => navigation.navigate(screen, params);

  return (
    <Screen
      title={`Hi, ${user.name?.split(' ')[0] || ''}`}
      subtitle={subtitle}
      back={false}
      right={<HeaderButton icon="person-circle-outline" onPress={() => go('Account')} />}
      onRefresh={() => { refresh(); if (isSuper) reloadBranches(); }}
      refreshing={refreshing}
    >
      {data?.pending_all > 0 && (
        <TouchableOpacity style={st.alert} onPress={() => go('Orders', { status: 'pending' })}>
          <Ionicons name="notifications" size={20} color={colors.warning} />
          <Text style={st.alertText}>
            {data.pending_all} pending order{data.pending_all > 1 ? 's' : ''} {isSupplier ? 'waiting for confirmation' : 'need your confirmation'}
          </Text>
          <Ionicons name="chevron-forward" size={18} color={colors.warning} />
        </TouchableOpacity>
      )}

      {/* Branch admins and order bookers: mark today's attendance (office internet only) */}
      {!isSuper && <AttendanceCard onOpen={() => go('Attendance')} />}

      <View style={st.tiles}>
        {tiles.map((t) => (
          <TouchableOpacity key={t.key} style={st.tile} onPress={() => go(t.key)}>
            <View style={st.tileIcon}><Ionicons name={t.icon} size={22} color={colors.primary} /></View>
            <Text style={st.tileText} numberOfLines={1}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <SectionTitle right={<BranchFilter value={branchId} onChange={setBranchId} />}>{rangeLabel(range)}</SectionTitle>
      <DateRangeBar value={range} onChange={setRange} />

      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : data && (
        <>
          <StatGrid>
            <Stat label={isSupplier ? 'My sales' : 'Sales'} value={money(data.sales)} sub={`${data.sales_orders} confirmed orders`} tone="primary" icon="trending-up" onPress={() => go('Reports')} />
            {canSeeProfit && data.net_profit != null && <Stat label="Net profit" value={money(data.net_profit)} sub={`Gross ${money(data.gross_profit)}`} tone={data.net_profit >= 0 ? 'good' : 'bad'} icon="analytics" onPress={() => go('Reports', { tab: 'pl' })} />}
            <Stat label={isSupplier ? 'I collected' : 'Collected'} value={money(data.collected)} tone="good" icon="cash" onPress={() => go('Payments')} />
            {!isSupplier && <Stat label="Expenses" value={money(data.expenses)} tone="bad" icon="trending-down" onPress={() => go('Expenses')} />}
            <Stat label="Credit outstanding" value={money(data.credit_balance)} sub={`${data.credit_shops} shops`} tone="warn" icon="card" onPress={() => go('Credits')} />
            <Stat label="Booked orders" value={String(Object.values(data.orders).reduce((a, o) => a + o.count, 0))}
              sub={`${data.orders.pending.count} pending · ${data.orders.cancelled.count} cancelled`} icon="receipt" onPress={() => go('Orders')} />
            {!isSupplier && <Stat label="Stock value (cost)" value={money(data.stock_value)} icon="cube" onPress={() => go('Stock')} />}
            {!isSupplier && <Stat label="Low stock items" value={String(data.low_stock)} tone={data.low_stock ? 'warn' : 'default'} icon="alert-circle" onPress={() => go('Stock', { low: true })} />}
          </StatGrid>

          {data.branches && (
            <>
              <SectionTitle>Branches</SectionTitle>
              {data.branches.length === 0 && (
                <Card onPress={() => go('BranchForm')}>
                  <Text style={{ color: colors.primary, fontWeight: '700' }}>+ Add your first branch</Text>
                </Card>
              )}
              {data.branches.map((b) => (
                <ListItem
                  key={b.branch_id}
                  icon="business-outline"
                  title={b.branch_name}
                  subtitle={`${b.orders} orders · profit ${money(b.profit)}`}
                  meta={b.pending ? `${b.pending} pending` : undefined}
                  right={money(b.sales)}
                  onPress={() => setBranchId(b.branch_id)}
                />
              ))}
            </>
          )}
        </>
      )}
    </Screen>
  );
}

const st = StyleSheet.create({
  alert: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.warningSoft,
    borderRadius: 12, padding: 12, marginBottom: 12,
  },
  alertText: { flex: 1, color: colors.warning, fontWeight: '700' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5, marginBottom: 6 },
  tile: { width: '25%', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 5 },
  tileIcon: {
    width: 52, height: 52, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center', marginBottom: 6,
  },
  tileText: { fontSize: 12, fontWeight: '600', color: colors.text },
});
