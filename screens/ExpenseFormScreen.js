import React, { useState } from 'react';
import { View, Text } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Field, ComboField, Button, Footer, BranchField, s } from '../components/ui';
import { useAuth } from '../components/AuthContext';
import { api } from '../services/api';
import { confirmAction } from '../services/confirm';
import { ymd, isYmd, money } from '../services/format';

const DEFAULT_CATEGORIES = ['Fuel', 'Salary', 'Rent', 'Vehicle', 'Utilities', 'Loading', 'Food', 'General'];

// Anyone who records expenses can add one; once added, only head office can edit or
// delete it (the server enforces this too)
export default function ExpenseFormScreen({ navigation, route }) {
  const { isSuper } = useAuth();
  const e = isSuper ? route.params?.expense : undefined;
  // Saved ones first (most recently used, e.g. "Loader – Ali"), then the defaults not used yet
  const cats = [...new Set([...(route.params?.categories || []), ...DEFAULT_CATEGORIES].map((c) => String(c).trim()).filter(Boolean))];
  const [f, setF] = useState({
    category: e?.category || 'General', amount: e ? String(e.amount) : '', note: e?.note || '',
    expense_date: e?.expense_date || ymd(new Date()), branch_id: route.params?.branchId || 0,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    // Branch admins can't fix a mistake later, so they confirm a new expense first
    if (!e && !isSuper) {
      const ok = await confirmAction(
        'Add expense?',
        `${f.category || 'General'} · ${money(f.amount)} on ${f.expense_date}. Only head office can edit or delete it after it's added.`,
        'Add',
      );
      if (!ok) return;
    }
    setSaving(true);
    try {
      const r = await api.saveExpense({ id: e?.id, ...f });
      Toast.show({ type: 'success', text1: r.message });
      navigation.goBack();
    } catch (err) {
      Toast.show({ type: 'error', text1: 'Could not save', text2: err.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await confirmAction('Delete expense?', 'This cannot be undone.', 'Delete', true))) return;
    try {
      await api.deleteExpense(e.id);
      Toast.show({ type: 'success', text1: 'Expense deleted' });
      navigation.goBack();
    } catch (err) {
      Toast.show({ type: 'error', text1: 'Could not delete', text2: err.message });
    }
  };

  return (
    <Screen title={e ? 'Edit expense' : 'New expense'} footer={(
      <Footer>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {e && <Button title="Delete" variant="outline" onPress={remove} />}
          <Button title="Save" onPress={save} loading={saving} disabled={!isYmd(f.expense_date)} style={{ flex: 1 }} />
        </View>
      </Footer>
    )}>
      {!e && <BranchField value={f.branch_id} onChange={set('branch_id')} />}
      <ComboField testID="expense-category" label="Category" value={f.category} onChangeText={set('category')} options={cats}
        listTitle="Saved categories" placeholder="e.g. Loader – Ali"
        hint="Tap ▾ to pick one used before, or type a new one (it's saved for next time)." />
      <Field label="Amount" value={f.amount} onChangeText={set('amount')} keyboardType="decimal-pad" />
      <Field label="Date (YYYY-MM-DD)" value={f.expense_date} onChangeText={set('expense_date')} autoCapitalize="none"
        error={f.expense_date && !isYmd(f.expense_date) ? 'Invalid date' : ''} />
      <Field label="Note" value={f.note} onChangeText={set('note')} multiline />
      {!isSuper && (
        <Text style={[s.itemMeta, { marginTop: 4 }]}>Check the details before saving: only head office can edit or delete an expense once it's added.</Text>
      )}
    </Screen>
  );
}
