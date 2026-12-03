import React, { useEffect, useMemo, useState } from 'react';
import DocPreview from '../components/DocPreview';
import { ChipRow, Chip } from '../components/ui';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { vendorStatement, buildVendorStatement } from '../services/documents';

/*
  Printable vendor statement for the filters chosen on the vendor page, to share as PDF,
  image, or straight into the vendor's WhatsApp.
  params: { vendorId, branchId, range: { from, to }, type, labels: { period, branch, from, invoice }, showBranch }
*/
export default function VendorStatementPreviewScreen({ route }) {
  const { vendorId, branchId, range, type, labels, showBranch } = route.params;
  const { user, refreshUser } = useAuth();
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [showItems, setShowItems] = useState(true);

  // Invoices carry their item lines (for quantities). A server from before that change
  // doesn't send them: fetch the shown invoices' lines one by one instead.
  const { data, loading, error, reload } = useLoad(async () => {
    const res = await api.vendorLedger(vendorId, { branch_id: branchId });
    const need = vendorStatement(res.entries, range, type, labels.invoice).rows.filter((e) => e.type === 'purchase' && !e.lines);
    const lines = {};
    for (let i = 0; i < need.length; i += 6) {
      await Promise.all(need.slice(i, i + 6).map((e) => api.purchase(e.id)
        .then((r) => { lines[e.id] = r.purchase.lines; })
        .catch(() => { lines[e.id] = []; })));
    }
    return need.length
      ? { ...res, entries: res.entries.map((e) => (lines[e.id] && e.type === 'purchase' ? { ...e, lines: lines[e.id] } : e)) }
      : res;
  }, [vendorId, branchId]);

  const model = useMemo(() => {
    if (!data) return null;
    const st = vendorStatement(data.entries, range, type, labels.invoice);
    return buildVendorStatement({ vendor: data.vendor, st, labels, type, company: user.company, showBranch, showItems });
  }, [data, range, type, labels, user.company, showBranch, showItems]);

  const v = data?.vendor;
  return (
    <DocPreview
      title="Vendor statement"
      subtitle={[v?.name, labels.period].filter(Boolean).join(' · ')}
      model={model}
      fileName={`Statement-${v?.name || 'vendor'}-${labels.invoice ? `inv-${labels.invoice}-` : ''}${range.from || 'all'}${range.to && range.to !== range.from ? `-to-${range.to}` : ''}`}
      loading={loading}
      error={error}
      onRetry={reload}
      whatsApp={v?.phone ? { phone: v.phone, name: v.name, text: `Statement for ${v.name} · ${labels.period}` } : undefined}
    >
      {type !== 'payment' && (
        <ChipRow>
          <Chip label="Show items under each invoice" icon={showItems ? 'checkbox' : 'square-outline'} active={showItems}
            onPress={() => setShowItems(!showItems)} />
        </ChipRow>
      )}
    </DocPreview>
  );
}
