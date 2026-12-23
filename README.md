# Haven

A private journal for text, voice and photos. Everything is encrypted on the device before it reaches Firebase. The design is in [implementation.md](implementation.md).

## Run it on your Cloudtop with Jetski

It runs on Firebase emulators with made-up accounts. You don't need a Firebase project, a Google login for the app, or any keys.

### 1. Ask Jetski to set it up

Open Jetski on your Cloudtop and paste this:

```text
Clone https://github.com/tanya-goyan/hackathon-journal into ~/Projects/hackathon-journal and follow its README to run it on this Cloudtop.
Install npm and openjdk-21-jre-headless with apt if they are missing. Run npm install in the project folder and in functions/.
Then start it with npm start as a background task that keeps running, check that http://localhost:5173/app returns 200, and tell me when I can open it.
Don't push anything to GitHub.
```

Approve the commands it asks to run outside the sandbox. The first install takes several minutes.

<details>
<summary>Or do it yourself in a Cloudtop terminal</summary>

```bash
sudo apt install -y npm openjdk-21-jre-headless
git clone https://github.com/tanya-goyan/hackathon-journal ~/Projects/hackathon-journal
cd ~/Projects/hackathon-journal
npm install
npm --prefix functions install
npm start
```

Wait for `Haven is running`, and leave that terminal open.
</details>

### 2. Open it

**Browser on your laptop (most people):** in a terminal on your **laptop**, not the Cloudtop, run this and leave it open. Replace `YOUR_CLOUDTOP` with your Cloudtop's full host name.

```bash
ssh -L 5173:localhost:5173 YOUR_CLOUDTOP
```

Then open http://localhost:5173 on the laptop.

**Browser inside the Cloudtop (remote desktop):** just open http://localhost:5173. No tunnel needed.

Always use the `localhost` address. Browsers only allow encryption and passkeys on `localhost` or HTTPS, so the Cloudtop's own name won't work.

### 3. First time in

1. Click **Continue with test account**. Any name or email works. Use the same one to get back to the same journal.
2. Click **Create a passkey** and approve it twice: once to create it, once to check it works.
3. Start writing.

If the passkey doesn't work in your browser, click **Passkey not working? Use a passphrase**. After the first time, you only unlock.

**Add a backup** is optional and appears after your first entry. Without it, losing your passkey or passphrase means the journal can't be opened. The plan asks for the recovery code during setup, but it was moved here to keep the start simple.

Your data stays on your own Cloudtop. It is not shared with other collaborators. Stopping with Ctrl+C keeps it in `.emulator-data/` for next time.

### If something goes wrong

| What you see | What to do |
| --- | --- |
| "This site can't be reached" on your laptop | Start the `ssh -L` command on the laptop and keep it open |
| The page never loads on the Cloudtop | Close any `ssh -L 5173...` you started on the Cloudtop itself |
| "Port taken" or "address already in use" | The app or its tests are already running. Stop the other one first |
| Firestore emulator exits with code 1 | Install Java 21. It does not start on Java 24 or newer. If Java 21 is somewhere unusual, set `HAVEN_JAVA_HOME` |
| `npm: command not found` | `sudo apt install -y npm` |

### Changing the code with Jetski

Ask for the change, then ask Jetski to stop the app, run `npm run test:all`, and start it again. Work on a branch and open a pull request.

## Try each flow

| Flow | Steps | What you should see |
| --- | --- | --- |
| Set up | Continue with the test account, then create a passkey or passphrase | An empty journal |
| Backup | After your first entry, **Add a backup**, unlock, save the code, type groups 2 and 5 | "Recovery code saved" |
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
| Recovery code | After adding a backup, reload, **Use a recovery code** | It asks for a new way in, and the old code stops working |
| Export | Settings, **Export** | A ZIP you can open without the app |
| New key | Settings, **Privacy & unlock**, **Change the vault key** | The old passphrase stops working |
| Delete | Settings, **Delete account**, type DELETE | Back at sign-in with nothing left |

On the Cloudtop, the emulator dashboard at http://localhost:4000 shows what the server stores. Entries should be unreadable bytes.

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
