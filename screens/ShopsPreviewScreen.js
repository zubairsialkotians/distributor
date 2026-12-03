import React, { useEffect, useMemo, useState } from 'react';
import DocPreview from '../components/DocPreview';
import { ChipRow, Chip } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildShopList } from '../services/documents';

// Same search as the Shops screen
export const matchShop = (s, q) => !q || `${s.name} ${s.owner_name} ${s.phone} ${s.area}`.toLowerCase().includes(q.toLowerCase());

/*
  Printable shop list for the filters chosen on the Shops screen (head office / branch
  admin), to share as PDF or image.
  params: { filters: { branch_id, supplier_id }, search, labels: { branch, assigned, search }, showBranch, showAssigned }
*/
export default function ShopsPreviewScreen({ route }) {
  const { filters, search, labels, showBranch, showAssigned } = route.params;
  const { user, refreshUser } = useAuth();
  const [showBalance, setShowBalance] = useState(true);
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, loading, error, reload } = useLoad(() => api.shops(filters).then((r) => r.shops), [JSON.stringify(filters)]);

  const model = useMemo(() => (data ? buildShopList({
    shops: data.filter((x) => matchShop(x, search)), labels, company: user.company, showBranch, showAssigned, showBalance,
  }) : null), [data, search, labels, user.company, showBranch, showAssigned, showBalance]);

  return (
    <DocPreview
      title="Shop list"
      subtitle={[labels.branch, labels.assigned].filter(Boolean).join(' · ')}
      model={model}
      fileName={`Shops-${[labels.branch, labels.assigned].filter(Boolean).join('-') || 'all'}`}
      loading={loading}
      error={error}
      onRetry={reload}
    >
      <ChipRow>
        <Chip label="Show balances" icon={showBalance ? 'checkbox' : 'square-outline'} active={showBalance} onPress={() => setShowBalance(!showBalance)} />
      </ChipRow>
    </DocPreview>
  );
}
