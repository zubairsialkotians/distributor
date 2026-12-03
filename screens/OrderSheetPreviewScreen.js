import React, { useEffect, useMemo } from 'react';
import DocPreview from '../components/DocPreview';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildOrderSheet } from '../services/documents';

/*
  Printable order sheet for the filters chosen on the Order sheet screen.
  params: { filters, group, labels, showSupplier, showBranch }
  The orders view lists every matching order (not just one page) plus item totals.
*/
export default function OrderSheetPreviewScreen({ route }) {
  const { filters, group, labels, showSupplier, showBranch } = route.params;
  const { user, refreshUser } = useAuth();
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, loading, error, reload } = useLoad(async () => {
    if (group !== 'orders') return { data: await api.orderSheet({ ...filters, group }) };
    const [orders, items] = await Promise.all([
      api.orderSheet({ ...filters, group: 'orders', all: 1 }),
      api.orderSheet({ ...filters, group: 'item' }),
    ]);
    return { data: orders, items };
  }, [JSON.stringify(filters), group]);

  const model = useMemo(
    () => (data ? buildOrderSheet({ ...data, group, labels, company: user.company, showSupplier, showBranch }) : null),
    [data, group, labels, user.company, showSupplier, showBranch],
  );

  return (
    <DocPreview
      title="Order sheet"
      subtitle={labels.period}
      model={model}
      fileName={`Order-sheet-${filters.from || 'all'}${filters.to && filters.to !== filters.from ? `-to-${filters.to}` : ''}`}
      loading={loading}
      error={error}
      onRetry={reload}
    />
  );
}
