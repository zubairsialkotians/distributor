import React from 'react';
import { View, Text, Linking } from 'react-native';
import { Screen, Card, KV, ListItem, Loading, ErrorBox, Empty, SectionTitle, Button, HeaderButton } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { money, niceDate } from '../services/format';
import { colors } from '../theme';

export default function ShopLedgerScreen({ navigation, route }) {
  const { isSuper, isSupplier } = useAuth();
  const { data, loading, error, refresh, refreshing, reload } = useLoad(() => api.shopLedger(route.params.id), [route.params.id]);
  const shop = data?.shop;

  return (
    <Screen
      title={shop?.name || 'Shop'}
      subtitle={shop ? [shop.owner_name, shop.area].filter(Boolean).join(' · ') : undefined}
      right={shop && <HeaderButton icon="create-outline" onPress={() => navigation.navigate('ShopForm', { shop })} />}
      onRefresh={refresh} refreshing={refreshing}
    >
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <Card>
            {!!shop.opening_balance && (
              <KV label={shop.opening_balance > 0 ? 'Opening balance' : 'Opening advance'} value={money(Math.abs(shop.opening_balance))} />
            )}
            <KV label={shop.opening_balance ? 'Orders billed' : 'Total billed'} value={money(shop.orders_billed)} />
            <KV label="Total paid" value={money(shop.paid)} tone="good" />
            <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
            <KV label={shop.balance >= 0 ? 'Balance due' : 'Advance'} value={money(Math.abs(shop.balance))} bold tone={shop.balance > 0 ? 'bad' : 'good'} />
            {shop.credit_limit > 0 && <KV label="Credit limit" value={money(shop.credit_limit)} />}
            {!isSupplier && <KV label="Assigned to" value={shop.supplier_id ? shop.supplier_name : 'Branch (admins only)'} />}
            {!!shop.last_payment && <Text style={{ color: colors.faint, fontSize: 12, marginTop: 4 }}>Last payment {niceDate(shop.last_payment, false)}</Text>}
          </Card>

          {/* Head office: balance carried over from the old software */}
          {isSuper && (
            <Button title={shop.opening_balance ? 'Edit opening balance' : 'Add opening balance'} icon="archive-outline"
              variant="outline" small style={{ marginBottom: 12 }}
              onPress={() => navigation.navigate('OpeningBalance', { shop })} />
          )}

          {!isSuper && (
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
              <Button title="Collect payment" icon="cash-outline" variant="success" style={{ flex: 1 }}
                onPress={() => navigation.navigate('PaymentForm', { shop })} />
              <Button title="Book order" icon="add-circle-outline" style={{ flex: 1 }}
                onPress={() => navigation.navigate('OrderForm', { shop })} />
            </View>
          )}
          {!!shop.phone && (
            <Button title={`Call ${shop.phone}`} icon="call-outline" variant="ghost" small style={{ marginBottom: 12 }}
              onPress={() => Linking.openURL(`tel:${shop.phone}`)} />
          )}

          <SectionTitle>Ledger</SectionTitle>
          {!data.entries.length ? <Empty icon="document-text-outline" text="No confirmed orders or payments yet" /> : data.entries.map((e) => (
            <ListItem
              key={`${e.type}-${e.id}`}
              icon={e.type === 'order' ? 'receipt-outline' : e.type === 'opening' ? 'archive-outline' : 'cash-outline'}
              title={e.type === 'order' ? `Order ${e.ref}` : e.type === 'opening' ? e.ref : `Payment · ${e.ref}`}
              subtitle={[e.by, e.type !== 'order' ? e.note : null].filter(Boolean).join(' · ')}
              meta={`${niceDate(e.date)} · balance ${money(e.balance)}`}
              right={e.debit ? `+${money(e.debit)}` : `-${money(e.credit)}`}
              rightTone={e.debit ? 'bad' : 'good'}
              onPress={e.type === 'order' ? () => navigation.navigate('OrderDetail', { id: e.id })
                : e.type === 'opening' && isSuper ? () => navigation.navigate('OpeningBalance', { shop }) : undefined}
            />
          ))}
          <Button title="All orders for this shop" variant="outline" small style={{ marginTop: 8 }}
            onPress={() => navigation.navigate('Orders', { shopId: shop.id, title: shop.name })} />
        </>
      )}
    </Screen>
  );
}
