# Haven

A private journal for text, voice and photos. Everything is encrypted on the device before it reaches Firebase. The design is in [implementation.md](implementation.md).

## Run it on your machine

You need Node 22 or newer, Chrome, and Java 21. The Firestore emulator does not start on Java 24 or newer. If Java 21 is not in `/usr/lib/jvm/java-21-openjdk-amd64`, set `HAVEN_JAVA_HOME`.

```bash
npm install
npm --prefix functions install
npm start
```

Open http://localhost:5173. This uses Firebase emulators and made-up accounts, never a real project. Your test journal is kept in `.emulator-data/` when you stop with Ctrl+C.

If the app runs on another machine, forward the port from the computer your browser is on: `ssh -L 5173:localhost:5173 HOST`. Use the `localhost` address, because browsers only allow encryption and passkeys on `localhost` or HTTPS.

## Try each flow

| Flow | Steps | What you should see |
| --- | --- | --- |
| Set up | Continue with the test account, choose a passkey or passphrase, save the code, type groups 2 and 5, then **Allow this account (local only)** | An empty journal |
| Write | **Write**, add text, **Done** | The entry under Today |
| Accidental tap | **Write**, then **Done** with nothing typed | Nothing is saved |
| Streak | Add entries for the last 4 days by changing the date, then one for today | A flower and "5 days in a row" |
| Calendar | Open the calendar and click a past day | That day's entries and **New journal** |
| Search | Search for a word from an entry, caption or transcript | The matching entries |
| Photo | **Photo**, choose a JPEG, PNG or WebP | The photo with a caption box |
| Voice | **Voice**, **Record only**, **Stop and keep** | A player and **Add transcript** |
| Crash recovery | Record for 10 seconds, reload the page, unlock | "Recovered recording" |
| Lock | Menu, **Lock now**, then unlock | Nothing readable until you unlock |
| Second device | Open an Incognito window with the same email and passphrase | The same entries |
| Conflict | In both windows open the same entry. Set one offline in DevTools, edit both, go online | "Two versions" |
| Recovery code | Reload, **Use a recovery code** | It asks for a new way in, and the old code stops working |
| Export | Settings, **Export** | A ZIP you can open without the app |
| New key | Settings, **Privacy & unlock**, **Change the vault key** | The old passphrase stops working |
| Delete | Settings, **Delete account**, type DELETE | Back at sign-in with nothing left |

The emulator dashboard at http://localhost:4000 shows what the server stores. Entries should be unreadable bytes.

## Automated tests

Stop `npm start` first, because the last two use the same ports.

```bash
npm test             # encryption, recovery code, streak table, merging
npm run test:rules   # Firestore and Storage rules
npm run test:e2e     # the flows above, in Chrome
```

## Deploying

Not done yet. A real project needs the Blaze plan, Google sign-in turned on, and these steps:

1. Copy `.env.example` to `.env.production.local` and fill it in. `VITE_APP_HOST` must be the final domain, because passkeys only work on the domain they were made on.
2. Put that domain in `storage.cors.json` and apply it to the bucket.
3. Check the hosts in the `firebase.json` security headers against real traffic.
4. `npm run build`, then `firebase deploy`.
5. Add each person by creating an empty document `allowedUsers/{uid}`. They see their ID after setup.

## Not built or not checked

- Tested only in desktop Chrome with a simulated passkey and microphone. Real iPhone, Android, Safari, Firefox and Windows Hello checks are milestone 0 in the plan.
- Speech-to-text has not been tested with a real voice.
- App Check, staging, CI, backups, email login and an outside security review.
- Encryption runs on the main thread, not in a worker. Search is not measured at 10,000 entries.
- Auto-lock saves the draft but does not warn first.
- From the mock: video (out of scope in the plan), undo and redo buttons, growth music, the year view, and the other four designs.
