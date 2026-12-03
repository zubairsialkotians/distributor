import React, { useRef, useState } from 'react';
import { View, Text, useWindowDimensions } from 'react-native';
import Toast from 'react-native-toast-message';
import { Screen, Footer, Button, Loading, ErrorBox } from './ui';
import DocView from './DocView';
import { sharePdf, shareImage, shareImageToWhatsApp, whatsAppNumber } from '../services/share';
import { colors } from '../theme';

/*
  Preview of a bill / order sheet with "Share PDF" and "Share image" (→ WhatsApp).
  whatsApp: { phone, name, text } — adds a button that sends the image straight into
  that contact's WhatsApp chat (e.g. the shop on a bill).
*/
export default function DocPreview({ title, subtitle, model, fileName, loading, error, onRetry, children, whatsApp }) {
  const { width } = useWindowDimensions();
  const docWidth = Math.min(width - 28, 520);
  const ref = useRef(null);
  const [busy, setBusy] = useState('');
  const waNumber = whatsApp ? whatsAppNumber(whatsApp.phone) : '';

  const run = async (kind) => {
    setBusy(kind);
    try {
      if (kind === 'pdf') await sharePdf(model, fileName);
      else if (kind === 'wa') {
        const how = await shareImageToWhatsApp(ref, fileName, whatsApp.phone, whatsApp.text);
        if (how === 'sheet') Toast.show({ type: 'info', text1: `Choose WhatsApp, then ${whatsApp.name || 'the shop'}` });
        if (how === 'chat') Toast.show({ type: 'info', text1: 'Chat opened', text2: 'Sending the image straight to the chat needs the installed app (not Expo Go)', visibilityTime: 5000 });
      } else await shareImage(ref, fileName);
    } catch (e) {
      Toast.show({ type: 'error', text1: kind === 'pdf' ? 'Could not create the PDF' : kind === 'wa' ? 'Could not open WhatsApp' : 'Could not create the image', text2: e.message, visibilityTime: 5000 });
    } finally {
      setBusy('');
    }
  };

  return (
    <Screen
      title={title}
      subtitle={subtitle}
      footer={model ? (
        <Footer>
          {waNumber ? (
            <Button testID="share-whatsapp" icon="logo-whatsapp" variant="success" loading={busy === 'wa'} disabled={!!busy && busy !== 'wa'}
              title={`WhatsApp ${whatsApp.name || 'shop'}`} onPress={() => run('wa')} style={{ marginBottom: 10 }} />
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button testID="share-pdf" title="Share PDF" icon="document-outline" loading={busy === 'pdf'} disabled={!!busy && busy !== 'pdf'}
              onPress={() => run('pdf')} style={{ flex: 1 }} />
            <Button testID="share-image" title="Share image" icon="image-outline" variant="success" loading={busy === 'image'} disabled={!!busy && busy !== 'image'}
              onPress={() => run('image')} style={{ flex: 1 }} />
          </View>
          <Text style={{ color: colors.faint, fontSize: 12, textAlign: 'center', marginTop: 6 }}>Choose WhatsApp in the share menu, then the contact</Text>
        </Footer>
      ) : null}
    >
      {loading ? <Loading /> : error ? <ErrorBox message={error} onRetry={onRetry} /> : model ? (
        <>
          {children}
          <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 6, alignSelf: 'center' }}>
            <DocView ref={ref} model={model} width={docWidth} />
          </View>
        </>
      ) : null}
    </Screen>
  );
}
