import React, { useEffect, useMemo } from 'react';
import DocPreview from '../components/DocPreview';
import { useLoad } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { buildAttendance } from '../services/documents';
import { ROLE_LABELS } from '../services/format';

const MAX_PAGES = 70; // 30 per page → about 2,000 marks

/*
  Printable attendance report for the filters chosen on the Attendance screen, to share
  as PDF or image. Loads every page, not just the one on screen.
  params: { filters: { from, to, branch_id, user_id }, labels: { period, branch, person }, showBranch, showPerson }
*/
export default function AttendancePreviewScreen({ route }) {
  const { filters, labels, showBranch, showPerson } = route.params;
  const { user, refreshUser } = useAuth();
  useEffect(() => { refreshUser(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, loading, error, reload } = useLoad(async () => {
    let page = 1;
    let res = await api.attendance({ ...filters, page });
    const records = [...res.records];
    const people = res.people || [];
    while (res.has_more && page < MAX_PAGES) {
      page += 1;
      res = await api.attendance({ ...filters, page });
      records.push(...res.records);
    }
    return { records, people, cut: res.has_more };
  }, [JSON.stringify(filters)]);

  const model = useMemo(() => {
    if (!data) return null;
    const m = buildAttendance({ ...data, labels, company: user.company, roleLabels: ROLE_LABELS, showBranch, showPerson });
    if (data.cut) m.notes = [...m.notes, `Only the latest ${data.records.length} marks are listed. Narrow the dates to see the rest.`];
    return m;
  }, [data, labels, user.company, showBranch, showPerson]);

  return (
    <DocPreview
      title="Attendance"
      subtitle={[labels.person, labels.period].filter(Boolean).join(' · ')}
      model={model}
      fileName={`Attendance-${labels.person ? `${labels.person}-` : ''}${filters.from || 'all'}${filters.to && filters.to !== filters.from ? `-to-${filters.to}` : ''}`}
      loading={loading}
      error={error}
      onRetry={reload}
    />
  );
}
