const fs = require('fs');

const adminEmails = (process.env.ADMIN_EMAIL || 'kokulwarnilesh01@gmail.com')
  .split(',')
  .map(e => e.trim().replace(/^['"]|['"]$/g, '').toLowerCase())
  .filter(Boolean);

const configContent = `export const ADMIN_EMAILS = ${JSON.stringify(adminEmails)};
export const SYNC_DEBOUNCE_MS = ${Number(process.env.SYNC_DEBOUNCE_MS) || 5000};
export const LOGIN_UPDATE_INTERVAL_MS = ${
  Number(process.env.LOGIN_UPDATE_INTERVAL_MS) || 6 * 60 * 60 * 1000
};
export const MAX_CLOUD_HISTORY_DAYS = ${
  Number(process.env.MAX_CLOUD_HISTORY_DAYS) || 60
};
export const QUOTA_LIMIT_MESSAGE =
  "Today's data limit exceeded. Please sync now on tomorrow. Till that your data is safely stored in local. For precaution purpose, you can take the backup from the backup section.";

export const firebaseConfig = {
  apiKey: ${JSON.stringify(process.env.FIREBASE_API_KEY || '')},
  authDomain: ${JSON.stringify(
    process.env.FIREBASE_AUTH_DOMAIN || 'day-schedule-tracker.firebaseapp.com'
  )},
  projectId: ${JSON.stringify(
    process.env.FIREBASE_PROJECT_ID || 'day-schedule-tracker'
  )},
  storageBucket: ${JSON.stringify(
    process.env.FIREBASE_STORAGE_BUCKET || 'day-schedule-tracker.firebasestorage.app'
  )},
  messagingSenderId: ${JSON.stringify(
    process.env.FIREBASE_MESSAGING_SENDER_ID || '1070841593577'
  )},
  appId: ${JSON.stringify(
    process.env.FIREBASE_APP_ID || '1:1070841593577:web:61f7cba0c83730523f3a78'
  )}
};
`;

fs.writeFileSync('config.js', configContent, 'utf8');
console.log('config.js generated successfully from Netlify environment variables.');