// Distributor: one app for every distributor company. Identity comes from .env.
const fs = require('fs');

// eas-cli evaluates this file with dotenv loading disabled — read .env here so
// EAS commands also see APP_* and EAS_PROJECT_ID. Variables already set win.
const envFile = require('path').join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const name     = process.env.APP_NAME      || 'Distributor';
const slug     = process.env.APP_SLUG      || 'distributor';
const bundleId = process.env.APP_BUNDLE_ID || 'com.sialkotians.distributor';

const projectId          = process.env.EAS_PROJECT_ID || undefined;
const googleServicesFile = process.env.GOOGLE_SERVICES_FILE || './google-services.json';

module.exports = {
  expo: {
    name,
    slug,
    owner: process.env.EXPO_OWNER || 'zbhaientheo',
    version: '1.0.0',
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'light',
    splash: {
      image: './assets/splash-icon.png',
      resizeMode: 'contain',
      backgroundColor: '#ffffff',
    },
    plugins: [
      ['expo-notifications', { color: '#1d4ed8' }],
      'expo-system-ui',
      // Logo for bills, item photos, and photos / screenshots of vendor payment receipts
      ['expo-image-picker', {
        photosPermission: 'Choose your company logo, an item photo or a payment receipt screenshot.',
        cameraPermission: 'Take a photo of an item or a payment receipt.',
        microphonePermission: false,
      }],
      // Embedded icon font so icons never depend on runtime font loading
      ['expo-font', { fonts: ['./assets/fonts/ionicons.ttf'] }],
      './plugins/withNoForceDark',
      // Open WhatsApp straight into a shop's chat with the bill image
      './plugins/withWhatsAppQueries',
    ],
    ios: {
      supportsTablet: true,
      bundleIdentifier: bundleId,
      infoPlist: { ITSAppUsesNonExemptEncryption: false, LSApplicationQueriesSchemes: ['whatsapp'] },
    },
    android: {
      package: bundleId,
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#ffffff',
      },
      edgeToEdgeEnabled: true,
      ...(fs.existsSync(googleServicesFile) ? { googleServicesFile } : {}),
    },
    web: { favicon: './assets/favicon.png' },
    extra: {
      ...(projectId ? { eas: { projectId } } : {}),
    },
  },
};
