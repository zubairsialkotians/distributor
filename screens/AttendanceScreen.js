import React, { useState } from 'react';
import { View } from 'react-native';
import {
  Screen, ListItem, Loading, Empty, ErrorBox, BranchFilter, DateRangeBar, LoadMore, SelectField, SectionTitle, Stat, StatGrid, Badge, Button,
} from '../components/ui';
import AttendanceCard from '../components/AttendanceCard';
import { usePaged } from '../components/useData';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { niceDate, rangeFor, rangeLabel, ROLE_LABELS } from '../services/format';

// "09:12:00" → "9:12 AM"
const hm = (t) => {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const time = (dt) => hm(String(dt).split(' ')[1]);

// Order booker's IP vs their branch admin's that day: ✓ same, ✗ different, or no admin mark
export function IpCheck({ match }) {
  if (match === true) return <Badge status="active" label="✓ IP ok" />;
  if (match === false) return <Badge status="cancelled" label="✗ IP differs" />;
  return <Badge status="inactive" label="No admin mark" />;
}

/*
  Attendance records. Head office: everyone (all branches or one); branch admin: their
  branch (themselves and their order bookers); order booker: their own.
*/
export default function AttendanceScreen({ navigation }) {
  const { isSuper, isSupplier, branches, user } = useAuth();
  const [range, setRange] = useState(rangeFor('month'));
  const [branchId, setBranchId] = useState(0);
  const [userId, setUserId] = useState(0);

  const p = usePaged(
    (page) => api.attendance({ page, from: range.from, to: range.to, branch_id: branchId, user_id: userId }),
    'records', [range.from, range.to, branchId, userId],
  );
  const people = p.meta.people || [];

  // Printable copy of exactly what's filtered
  const preview = () => navigation.navigate('AttendancePreview', {
    filters: { from: range.from, to: range.to, branch_id: branchId, user_id: userId },
    showBranch: isSuper && !branchId,
    showPerson: !isSupplier && !userId,
    labels: {
      period: rangeLabel(range),
      branch: isSuper ? (branchId ? branches.find((b) => b.id === branchId)?.name || '' : 'All branches') : user.branch?.name || '',
      person: isSupplier ? user.name : userId ? people.find((x) => x.user_id === userId)?.name || '' : '',
    },
  });

  return (
    <Screen title={isSupplier ? 'My attendance' : 'Attendance'} subtitle={rangeLabel(range)}
      right={<BranchFilter value={branchId} onChange={(b) => { setBranchId(b); setUserId(0); }} />}
      onRefresh={p.refresh} refreshing={p.refreshing}>
      {!isSuper && <AttendanceCard onOpen={p.refresh} />}
      <DateRangeBar value={range} onChange={setRange} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
        {!isSupplier && (people.length > 0 || userId) ? (
          <SelectField compact value={userId} onChange={setUserId} label="Person" placeholder="Everyone" alwaysSearch searchPlaceholder="Search people"
            options={[{ value: 0, label: 'Everyone' }, ...people.map((x) => ({ value: x.user_id, label: x.name, sub: [ROLE_LABELS[x.role], x.branch_name].filter(Boolean).join(' · ') }))]} />
        ) : <View />}
        <Button small variant="ghost" icon="share-social-outline" title="Preview & share" onPress={preview} disabled={p.loading || !p.items.length} />
      </View>

      {p.loading ? <Loading /> : p.error ? <ErrorBox message={p.error} onRetry={p.reload} /> : (
        <>
          <StatGrid>
            <Stat label={isSupplier || userId ? 'Days present' : 'Attendance marks'} value={String(p.meta.total || 0)} tone="primary" />
            {!isSupplier && !userId && <Stat label="People" value={String(people.length)} />}
          </StatGrid>

          {!isSupplier && !userId && people.length > 0 && (
            <>
              <SectionTitle>Days present · {rangeLabel(range)}</SectionTitle>
              {people.map((x) => (
                <ListItem key={`${x.user_id}`} icon="person-outline" title={x.name}
                  subtitle={[ROLE_LABELS[x.role], isSuper && !branchId ? x.branch_name : null].filter(Boolean).join(' · ')}
                  meta={`Earliest ${hm(x.earliest)} · latest ${hm(x.latest)}`}
                  right={`${x.days} day${x.days === 1 ? '' : 's'}`} onPress={() => setUserId(x.user_id)} />
              ))}
              <SectionTitle>Records</SectionTitle>
            </>
          )}

          {!p.items.length ? <Empty icon="finger-print-outline" text="No attendance in this period" /> : p.items.map((a) => (
            <ListItem
              key={a.id}
              icon="checkmark-circle-outline"
              title={isSupplier ? niceDate(a.date, false) : a.name}
              badge={(
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {!isSupplier && <Badge status="restored" label={ROLE_LABELS[a.role] || a.role} />}
                  {a.role === 'distributor_supplier' && <IpCheck match={a.ip_match} />}
                </View>
              )}
              subtitle={[!isSupplier ? niceDate(a.date, false) : null, `IP ${a.ip}`, isSuper && !branchId ? a.branch_name : null].filter(Boolean).join(' · ')}
              meta={a.device || undefined}
              right={time(a.marked_at)}
            />
          ))}
          <LoadMore hasMore={p.hasMore} loading={p.loadingMore} onPress={p.loadMore} />
        </>
      )}
    </Screen>
  );
}
