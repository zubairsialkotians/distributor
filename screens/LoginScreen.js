import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, TouchableOpacity, KeyboardAvoidingView, ScrollView, ActivityIndicator, Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../components/AuthContext';
import { APP_NAME } from '../config';
import { colors } from '../theme';

export default function LoginScreen() {
  const { login } = useAuth();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!email.trim() || !password) { setError('Enter your email and password.'); return; }
    setError('');
    setLoading(true);
    try {
      await login(email, password);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={[st.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]} behavior="padding">
      <ScrollView contentContainerStyle={st.inner} keyboardShouldPersistTaps="handled">
        <Image source={require('../assets/icon.png')} style={st.logo} />
        <Text style={st.title}>{APP_NAME}</Text>
        <Text style={st.subtitle}>Head office, branches and order bookers — sign in with the email you were given</Text>

        <View style={st.inputWrap}>
          <Ionicons name="mail-outline" size={20} color={colors.muted} />
          <TextInput
            style={st.input} placeholder="Email" placeholderTextColor={colors.faint}
            value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false}
            keyboardType="email-address" textContentType="username" returnKeyType="next"
          />
        </View>
        <View style={[st.inputWrap, { marginTop: 12 }]}>
          <Ionicons name="lock-closed-outline" size={20} color={colors.muted} />
          <TextInput
            style={st.input} placeholder="Password" placeholderTextColor={colors.faint}
            value={password} onChangeText={setPassword} secureTextEntry={!show}
            textContentType="password" returnKeyType="go" onSubmitEditing={submit}
          />
          <TouchableOpacity onPress={() => setShow(!show)} hitSlop={10}>
            <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
          </TouchableOpacity>
        </View>
        {!!error && <Text style={st.error}>{error}</Text>}

        <TouchableOpacity style={[st.btn, loading && { opacity: 0.6 }]} onPress={submit} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={st.btnText}>Sign in</Text>}
        </TouchableOpacity>
        <Text style={st.hint}>Forgot your password? Ask your head office or branch admin to reset it.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  inner: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  logo: { width: 84, height: 84, borderRadius: 20, alignSelf: 'center', marginBottom: 16 },
  title: { fontSize: 26, fontWeight: '800', color: colors.black, textAlign: 'center' },
  subtitle: { fontSize: 14, color: colors.muted, textAlign: 'center', marginTop: 6, marginBottom: 28 },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 12,
    paddingHorizontal: 14, height: 54, borderWidth: 1.5, borderColor: colors.border,
  },
  input: { flex: 1, fontSize: 16, color: colors.text, outlineStyle: 'none' },
  error: { color: colors.danger, marginTop: 10, fontSize: 13 },
  btn: { marginTop: 20, backgroundColor: colors.primary, borderRadius: 12, height: 52, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  hint: { fontSize: 12, color: colors.faint, textAlign: 'center', marginTop: 16 },
});
