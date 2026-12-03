import React, { useEffect, useMemo, useState } from 'react';
import DocPreview from '../components/DocPreview';
import { ChipRow, Chip } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildBill } from '../services/documents';

// Bill for one order: preview, then share as PDF or image (WhatsApp)
export default function BillScreen({ route }) {
  const { user, refreshUser } = useAuth();
  const [showBalance, setShowBalance] = useState(true);
  const { data: order, loading, error, reload } = useLoad(() => api.order(route.params.id).then((r) => r.order), [route.params.id]);

  // Pick up a logo / caption the head office changed since login
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const model = useMemo(
    () => (order ? buildBill({ ...order, payments: order.payments || [], paid: order.paid || 0 }, user.company, { showBalance }) : null),
    [order, user.company, showBalance],
  );

  return (
    <DocPreview
      title="Bill"
      subtitle={order ? `${order.order_no} · ${order.shop_name}` : ''}
      model={model}
      fileName={order ? `Bill-${order.order_no}-${order.shop_name}` : 'Bill'}
      loading={loading}
      error={error}
      onRetry={reload}
      // Straight into the shop's WhatsApp chat (shown when the shop has a phone number)
      whatsApp={order?.shop_phone ? {
        phone: order.shop_phone,
        name: order.shop_name,
        text: `${order.shop_name}: bill ${order.order_no}`,
      } : undefined}
    >
      {order?.status !== 'cancelled' && (
        <ChipRow>
          <Chip label="Show shop balance" icon={showBalance ? 'checkbox' : 'square-outline'} active={showBalance} onPress={() => setShowBalance(!showBalance)} />
        </ChipRow>
      )}
    </DocPreview>
  );
}
