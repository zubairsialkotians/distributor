import React, { useEffect, useMemo } from 'react';
import DocPreview from '../components/DocPreview';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildDamages } from '../services/documents';

const MAX_PAGES = 70; // 30 per page → about 2,000 entries

/*
  Printable damaged stock report for the filters chosen on the Damaged stock screen, to
  share as PDF or image. Loads every page, not just the one on screen.
  params: { filters, labels: { period, branch, status, place, supplier, item }, showBranch }
*/
export default function DamagesPreviewScreen({ route }) {
  const { filters, labels, showBranch } = route.params;
  const { user, refreshUser } = useAuth();
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, loading, error, reload } = useLoad(async () => {
    let page = 1;
    let res = await api.damages({ ...filters, page });
    const damages = [...res.damages];
    while (res.has_more && page < MAX_PAGES) {
      page += 1;
      res = await api.damages({ ...filters, page });
      damages.push(...res.damages);
    }
    return { damages, cut: res.has_more };
  }, [JSON.stringify(filters)]);

  const model = useMemo(() => {
    if (!data) return null;
    const m = buildDamages({ damages: data.damages, labels, company: user.company, showBranch });
    if (data.cut) m.notes = [...m.notes, `Only the latest ${data.damages.length} entries are listed. Narrow the dates to see the rest.`];
    return m;
  }, [data, labels, user.company, showBranch]);

  return (
    <DocPreview
      title="Damaged stock"
      subtitle={[labels.status, labels.place, labels.supplier].filter(Boolean).join(' · ') || labels.period}
      model={model}
      fileName={`Damaged-${[labels.status, labels.place, labels.supplier].filter(Boolean).join('-') || 'all'}-${filters.from || 'all'}${filters.to && filters.to !== filters.from ? `-to-${filters.to}` : ''}`}
      loading={loading}
      error={error}
      onRetry={reload}
    />
  );
}
