import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Screen, Segmented, DateRangeBar, BranchFilter, ChipRow, Chip, Loading, ErrorBox, Empty, Card, KV, Stat, StatGrid,
  SectionTitle, ListItem, SelectField,
} from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, qty, niceDate, rangeFor, rangeLabel } from '../services/format';
import { colors } from '../theme';

// Shortcuts at the top of Reports: same icons as the home screen tiles; `admin` = head office / branch admin only
const LINKS = [
  { key: 'OrderSheet', icon: 'document-text-outline', label: 'Order sheet' },
  { key: 'Credits', icon: 'card-outline', label: 'Credits' },
  { key: 'Purchases', icon: 'cart-outline', label: 'Purchases', admin: true },
  { key: 'Items', icon: 'pricetags-outline', label: 'Items' },
  { key: 'Expenses', icon: 'trending-down-outline', label: 'Expenses', admin: true },
  { key: 'Stock', icon: 'cube-outline', label: 'Stock', admin: true },
  { key: 'Damages', icon: 'warning-outline', label: 'Damaged', admin: true },
];

export default function ReportsScreen({ navigation, route }) {
  const { isAdmin, isSuper, canSeeProfit } = useAuth();
  // Profit & Loss only when allowed (head office can turn it off for branch admins)
  const [tab, setTab] = useState(route.params?.tab === 'pl' && !canSeeProfit ? 'sales' : route.params?.tab || 'sales');
  const [range, setRange] = useState(rangeFor('month'));
  const [branchId, setBranchId] = useState(0);
  const [supplierId, setSupplierId] = useState(0);

  const suppliers = useLoad(() => (isAdmin ? api.suppliers({ branch_id: branchId }).then((r) => r.suppliers) : Promise.resolve([])), [branchId]);
  const common = { from: range.from, to: range.to, branch_id: branchId, supplier_id: supplierId };

  const tabs = [
    { value: 'sales', label: 'Sales' },
    ...(canSeeProfit ? [{ value: 'pl', label: 'Profit & Loss' }] : []),
    { value: 'collections', label: 'Collections' },
  ];

  return (
    <Screen title="Reports" subtitle={rangeLabel(range)} right={<BranchFilter value={branchId} onChange={setBranchId} />}>
      <View style={st.tiles}>
        {LINKS.filter((l) => !l.admin || isAdmin).map((l) => (
          <TouchableOpacity key={l.key} style={st.tile} onPress={() => navigation.navigate(l.key)}>
            <View style={st.tileIcon}><Ionicons name={l.icon} size={22} color={colors.primary} /></View>
            <Text style={st.tileText} numberOfLines={1}>{l.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Segmented options={tabs} value={tab} onChange={setTab} />
      <DateRangeBar value={range} onChange={setRange} />
      {isAdmin && tab !== 'pl' && (
        <SelectField compact value={supplierId} onChange={setSupplierId} placeholder="All order bookers" style={{ marginBottom: 10 }}
          options={[{ value: 0, label: 'All order bookers' }, ...(suppliers.data || []).map((x) => ({ value: x.id, label: x.name, sub: x.branch_name }))]} />
      )}
      {tab === 'sales' && <SalesReport params={common} />}
      {tab === 'pl' && <ProfitLoss params={common} isSuper={isSuper && !branchId} />}
      {tab === 'collections' && <Collections params={{ ...common, collected_by: supplierId }} />}
    </Screen>
  );
}

function SalesReport({ params }) {
  const { isAdmin, isSuper, isSupplier } = useAuth();
  const groups = [
    { value: 'day', label: 'By day' },
    { value: 'month', label: 'By month' },
    ...(isSuper ? [{ value: 'branch', label: 'By branch' }] : []),
    ...(isAdmin ? [{ value: 'supplier', label: 'By order booker' }] : []),
    { value: 'shop', label: 'By shop' },
    { value: 'item', label: 'By item' },
    { value: 'category', label: 'By category' },
  ];
  const [group, setGroup] = useState('day');
  const { data, loading, error, reload } = useLoad(() => api.salesReport({ ...params, group }), [JSON.stringify(params), group]);

  return (
    <>
      <ChipRow>{groups.map((g) => <Chip key={g.value} label={g.label} active={group === g.value} onPress={() => setGroup(g.value)} />)}</ChipRow>
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <StatGrid>
            <Stat label="Net sales" value={money(data.summary.sales)} tone="primary" sub={`${data.summary.orders} orders`} />
            {data.summary.profit != null && <Stat label="Gross profit" value={money(data.summary.profit)} tone={data.summary.profit >= 0 ? 'good' : 'bad'} sub={`cost ${money(data.summary.cost)}`} />}
            {data.summary.discount > 0 && <Stat label="Discounts" value={money(data.summary.discount)} />}
            {data.summary.tax > 0 && <Stat label="Tax charged" value={money(data.summary.tax)} sub="not in sales" />}
          </StatGrid>
          {!data.rows.length ? <Empty icon="bar-chart-outline" text="No confirmed sales in this period" /> : data.rows.map((r) => (
            <ListItem
              key={String(r.key)}
              title={group === 'day' ? niceDate(r.label, false) : r.label}
              subtitle={[`${r.orders} orders`, r.qty != null ? `qty ${qty(r.qty)}` : null].filter(Boolean).join(' · ')}
              right={money(r.sales)}
              rightSub={r.profit != null ? `profit ${money(r.profit)}` : undefined}
            />
          ))}
          <Text style={{ color: colors.faint, fontSize: 12, textAlign: 'center', marginTop: 8 }}>
            Sales count confirmed and delivered orders, dated when confirmed. Sales exclude tax and include service charges.
          </Text>
        </>
      )}
    </>
  );
}

function ProfitLoss({ params, isSuper }) {
  const { data, loading, error, reload } = useLoad(() => api.profitLoss(params), [JSON.stringify(params)]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const t = data.total;
  return (
    <>
      <Card>
        <KV label="Gross sales" value={money(t.gross_sales)} />
        <KV label="Discounts (items + orders)" value={`-${money(t.discount)}`} />
        {t.service > 0 && <KV label="Service charges" value={`+${money(t.service)}`} />}
        <KV label="Net sales" value={money(t.net_sales)} bold />
        <KV label="Cost of goods sold" value={`-${money(t.cogs)}`} />
        <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
        <KV label="Gross profit" value={money(t.gross_profit)} bold tone={t.gross_profit >= 0 ? 'good' : 'bad'} />
        <KV label="Expenses" value={`-${money(t.expenses)}`} />
        <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
        <KV label="Net profit" value={money(t.net_profit)} bold tone={t.net_profit >= 0 ? 'good' : 'bad'} />
        <Text style={{ color: colors.faint, fontSize: 12, marginTop: 6 }}>
          {t.orders} orders · margin {t.net_sales ? ((t.gross_profit / t.net_sales) * 100).toFixed(1) : '0.0'}% · cash collected {money(t.collected)}
          {t.tax > 0 ? `\nTax charged to shops: ${money(t.tax)} (owed to the government, not counted as income)` : ''}
        </Text>
      </Card>

      {t.expense_breakdown.length > 0 && (
        <>
          <SectionTitle>Expenses by category</SectionTitle>
          <Card style={{ paddingVertical: 6 }}>
            {t.expense_breakdown.map((e) => <KV key={e.category} label={e.category} value={money(e.amount)} />)}
          </Card>
        </>
      )}

      {isSuper && data.branches?.length > 0 && (
        <>
          <SectionTitle>By branch</SectionTitle>
          {data.branches.map((b) => (
            <ListItem
              key={b.branch_id}
              icon="business-outline"
              title={b.branch_name}
              subtitle={`Sales ${money(b.net_sales)} · expenses ${money(b.expenses)}`}
              meta={`Gross profit ${money(b.gross_profit)}`}
              right={money(b.net_profit)}
              rightTone={b.net_profit >= 0 ? 'good' : 'bad'}
              rightSub="net"
            />
          ))}
        </>
      )}
    </>
  );
}

function Collections({ params }) {
  const { isAdmin } = useAuth();
  const groups = [
    { value: 'day', label: 'By day' },
    ...(isAdmin ? [{ value: 'supplier', label: 'By order booker' }] : []),
    { value: 'method', label: 'By method' },
  ];
  const [group, setGroup] = useState('day');
  const { data, loading, error, reload } = useLoad(() => api.collectionsReport({ ...params, group }), [JSON.stringify(params), group]);
  return (
    <>
      <ChipRow>{groups.map((g) => <Chip key={g.value} label={g.label} active={group === g.value} onPress={() => setGroup(g.value)} />)}</ChipRow>
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <StatGrid><Stat label="Total collected" value={money(data.total)} tone="good" /></StatGrid>
          {!data.rows.length ? <Empty icon="wallet-outline" text="No collections in this period" /> : data.rows.map((r) => (
            <ListItem
              key={String(r.key)}
              title={group === 'day' ? niceDate(r.label, false) : r.label.charAt(0).toUpperCase() + r.label.slice(1)}
              subtitle={`${r.count} payment${r.count === 1 ? '' : 's'}`}
              right={money(r.amount)}
              rightTone="good"
            />
          ))}
        </>
      )}
    </>
  );
}

// Same look as the home screen tiles
const st = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5, marginBottom: 6 },
  tile: { width: '25%', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 5 },
  tileIcon: {
    width: 52, height: 52, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center', marginBottom: 6,
  },
  tileText: { fontSize: 12, fontWeight: '600', color: colors.text },
});
