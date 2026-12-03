import React, { useEffect, useMemo } from 'react';
import DocPreview from '../components/DocPreview';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildExpenses } from '../services/documents';

const MAX_PAGES = 70; // 30 per page → about 2,000 expenses

/*
  Printable expenses list for the filters chosen on the Expenses screen, to share as
  PDF or image (WhatsApp). params: { filters: { from, to, branch_id, category }, labels, showBranch }
  Loads every page, not just the one on screen.
*/
export default function ExpensesPreviewScreen({ route }) {
  const { filters, labels, showBranch } = route.params;
  const { user, refreshUser } = useAuth();
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, loading, error, reload } = useLoad(async () => {
    let page = 1;
    let res = await api.expenses({ ...filters, page });
    const expenses = [...res.expenses];
    const total = res.total;
    while (res.has_more && page < MAX_PAGES) {
      page += 1;
      res = await api.expenses({ ...filters, page });
      expenses.push(...res.expenses);
    }
    return { expenses, total, cut: res.has_more };
  }, [JSON.stringify(filters)]);

  const model = useMemo(() => {
    if (!data) return null;
    const m = buildExpenses({ ...data, labels, company: user.company, showBranch });
    if (data.cut) m.notes = [...m.notes, `Only the latest ${data.expenses.length} expenses are listed; the total covers all of them. Narrow the dates to see the rest.`];
    return m;
  }, [data, labels, user.company, showBranch]);

  return (
    <DocPreview
      title="Expenses"
      subtitle={[labels.period, labels.category].filter(Boolean).join(' · ')}
      model={model}
      fileName={`Expenses-${labels.category ? `${labels.category}-` : ''}${filters.from || 'all'}${filters.to && filters.to !== filters.from ? `-to-${filters.to}` : ''}`}
      loading={loading}
      error={error}
      onRetry={reload}
    />
  );
}
