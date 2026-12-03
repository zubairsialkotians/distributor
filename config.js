// EXPO_PUBLIC_* values are inlined at build time from .env
export const APP_NAME = process.env.EXPO_PUBLIC_APP_NAME || 'Distributor';
export const API_BASE = process.env.EXPO_PUBLIC_API_BASE || 'https://sialkotians.com';
// Added to local numbers (0300 1234567 → 923001234567) for WhatsApp
export const PHONE_COUNTRY_CODE = process.env.EXPO_PUBLIC_PHONE_COUNTRY_CODE || '92';
