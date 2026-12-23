/**
 * Connects this copy to a real Firebase project. Needs `npx firebase login` first.
 *
 *   node scripts/connect.mjs PROJECT_ID                 fetch the web app settings
 *   node scripts/connect.mjs PROJECT_ID --deploy        also upload the rules and indexes
 *
 * Writes only untracked files: .env.live.local, .live/ and, on first use, invited.txt.
 * invited.txt lists who may create a journal, one Google email per line.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [project, ...flags] = process.argv.slice(2);
if (!/^[a-z][a-z0-9-]{4,29}$/.test(project ?? '')) {
  console.error('Usage: node scripts/connect.mjs PROJECT_ID [--deploy]');
  process.exit(1);
}
const firebase = (...args) =>
  execFileSync('npx', ['firebase', ...args, '--project', project], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
const json = (...args) => JSON.parse(firebase(...args, '--json').replace(/^[^{]*/, '')).result;

const NAME = 'Haven';
const apps = json('apps:list', 'WEB');
const app = apps.find((a) => a.displayName === NAME) ?? apps[0] ?? json('apps:create', 'WEB', NAME);
const { sdkConfig: c } = json('apps:sdkconfig', 'WEB', app.appId);

writeFileSync(
  '.env.live.local',
  [
    `VITE_FIREBASE_PROJECT_ID=${c.projectId}`,
    `VITE_FIREBASE_API_KEY=${c.apiKey}`,
    `VITE_FIREBASE_AUTH_DOMAIN=${c.authDomain}`,
    `VITE_FIREBASE_APP_ID=${c.appId}`,
    `VITE_FIREBASE_STORAGE_BUCKET=${c.storageBucket ?? ''}`,
    'VITE_APP_HOST=localhost',
    '# Free plan: encrypted files go into Firestore. Remove this line once Cloud Storage is set up.',
    'VITE_MEDIA_STORE=firestore',
    '',
  ].join('\n'),
);
console.log(`Connected to ${project} (web app "${app.displayName ?? app.appId}").`);

if (flags.includes('--deploy')) {
  if (!existsSync('invited.txt')) writeFileSync('invited.txt', '');
  const invited = readFileSync('invited.txt', 'utf8').split('\n').map((l) => l.trim().toLowerCase()).filter(Boolean);
  const bad = invited.find((e) => !/^[^\s'"\\]+@[^\s'"\\]+$/.test(e));
  if (bad) throw new Error(`Not an email address in invited.txt: ${bad}`);
  if (!invited.length) console.warn('invited.txt is empty, so nobody can create a journal yet.');
  const marker = '[/* invited.txt */]';
  const rules = readFileSync('firestore.rules', 'utf8');
  if (!rules.includes(marker)) throw new Error('firestore.rules has no invite list marker');
  mkdirSync('.live', { recursive: true });
  writeFileSync('.live/firestore.rules', rules.replace(marker, JSON.stringify(invited).replaceAll('"', "'")));
  writeFileSync('.live/firebase.json', JSON.stringify({ firestore: { rules: 'firestore.rules', indexes: 'firestore.indexes.json' } }));
  copyFileSync('firestore.indexes.json', '.live/firestore.indexes.json');
  process.stdout.write(firebase('deploy', '--only', 'firestore', '--config', '.live/firebase.json'));
}
