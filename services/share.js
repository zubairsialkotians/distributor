import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import { captureRef } from 'react-native-view-shot';
import { Linking } from 'react-native';
import { docHtml } from './documents';
import { PHONE_COUNTRY_CODE } from '../config';

/*
  Share a document as PDF or image through the phone's share sheet (pick WhatsApp,
  then the contact). Files get readable names like "Bill-ORD-00012.pdf".
*/

const safeName = (n) => String(n).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'document';

// The PDF embeds the logo so printing never waits on (or misses) the download
const logoCache = {};
async function logoDataUri(url) {
  if (!url || Platform.OS === 'web') return url || '';
  if (logoCache[url]) return logoCache[url];
  try {
    const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext] || 'image/png';
    const dest = `${FileSystem.cacheDirectory}logo-${safeName(url.split('/').pop())}`;
    await FileSystem.downloadAsync(url, dest);
    const b64 = await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
    logoCache[url] = `data:${mime};base64,${b64}`;
    return logoCache[url];
  } catch (_) {
    return url;
  }
}

async function shareFile(uri, mimeType, UTI, title) {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(uri, { mimeType, UTI, dialogTitle: title });
}

export async function sharePdf(model, name) {
  if (Platform.OS === 'web') {
    // Browser: open the document and its print dialog ("Save as PDF")
    const w = window.open('', '_blank');
    if (!w) throw new Error('Allow pop-ups to open the PDF');
    w.document.write(docHtml(model, model.company.logo_url));
    w.document.close();
    // Print once the logo has loaded (or give up waiting after 3 s)
    let done = false;
    const go = () => { if (!done) { done = true; w.focus(); w.print(); } };
    const imgs = Array.from(w.document.images);
    if (imgs.every((i) => i.complete)) setTimeout(go, 200);
    else { imgs.forEach((i) => { i.onload = i.onerror = () => imgs.every((x) => x.complete) && go(); }); setTimeout(go, 3000); }
    return;
  }
  const html = docHtml(model, await logoDataUri(model.company.logo_url));
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 }); // A4
  const dest = `${FileSystem.cacheDirectory}${safeName(name)}.pdf`;
  await FileSystem.deleteAsync(dest, { idempotent: true });
  await FileSystem.moveAsync({ from: uri, to: dest });
  await shareFile(dest, 'application/pdf', 'com.adobe.pdf', name);
}

// viewRef: the DocView on screen
export async function shareImage(viewRef, name) {
  if (Platform.OS === 'web') throw new Error('Image sharing works in the mobile app. Use PDF in the browser.');
  const uri = await captureRef(viewRef, { format: 'png', quality: 1, result: 'tmpfile', fileName: safeName(name) });
  await shareFile(uri, 'image/png', 'public.png', name);
}

/*
  WhatsApp number in international form without "+": "0300-1234567" → "923001234567",
  "+92 300 1234567" / "0092…" → "923001234567". '' when it doesn't look like a phone.
*/
export function whatsAppNumber(phone) {
  let d = String(phone || '').replace(/[^0-9+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = PHONE_COUNTRY_CODE + d.slice(1);
  d = d.replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? d : '';
}

// react-native-share is native: missing in Expo Go / web, so load it only when needed
function nativeShare() {
  try { return require('react-native-share').default; } catch (_) { return null; }
}

/*
  Send the document image straight into one contact's WhatsApp chat.
    Android: opens that chat with the image attached (WhatsApp, or WhatsApp Business)
    iPhone:  WhatsApp doesn't allow choosing the chat, so the share sheet opens
  Without the native module (Expo Go) it opens the chat with `text` instead.
  Returns 'sent' | 'sheet' | 'chat'.
*/
export async function shareImageToWhatsApp(viewRef, name, phone, text = '') {
  const number = whatsAppNumber(phone);
  if (!number) throw new Error('This shop has no valid phone number');
  if (Platform.OS === 'web') {
    window.open(`https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}`, '_blank');
    return 'chat';
  }
  const Share = nativeShare();
  if (!Share) {
    await Linking.openURL(`https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}`);
    return 'chat';
  }
  const uri = await captureRef(viewRef, { format: 'png', quality: 1, result: 'tmpfile', fileName: safeName(name) });
  const url = uri.startsWith('file://') ? uri : `file://${uri}`;
  if (Platform.OS !== 'android') {
    await shareFile(url, 'image/png', 'public.png', name);
    return 'sheet';
  }
  const has = async (pkg) => {
    try { return !!(await Share.isPackageInstalled(pkg))?.isInstalled; } catch (_) { return false; }
  };
  const social = (await has('com.whatsapp')) ? Share.Social.WHATSAPP
    : (await has('com.whatsapp.w4b')) ? Share.Social.WHATSAPPBUSINESS : null;
  if (!social) throw new Error('WhatsApp is not installed on this phone');
  await Share.shareSingle({ social, url, type: 'image/png', filename: safeName(name), whatsAppNumber: number, failOnCancel: false });
  return 'sent';
}
