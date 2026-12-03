// Android 11+ hides other apps unless the manifest asks for them: declare WhatsApp and
// WhatsApp Business so a bill image can be sent straight into a shop's chat.
const { withAndroidManifest } = require('expo/config-plugins');

const PACKAGES = ['com.whatsapp', 'com.whatsapp.w4b'];

module.exports = function withWhatsAppQueries(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.queries = manifest.queries || [{}];
    const q = manifest.queries[0];
    q.package = q.package || [];
    PACKAGES.forEach((name) => {
      if (!q.package.some((p) => p.$?.['android:name'] === name)) q.package.push({ $: { 'android:name': name } });
    });
    return cfg;
  });
};
