# Haven

A private journal for text, voice, video and photos. Everything is encrypted on your device before it reaches Firebase. The original design is in [implementation.md](implementation.md). See [what changed](#what-changed-from-the-plan) for where the app differs.

## Run it on your Cloudtop with Jetski

There are two ways to run it:

| | Real project | Offline |
| --- | --- | --- |
| Sign-in | Your Google account | A made-up account |
| Data | The team's Firebase project | Only on your Cloudtop |
| You need | Access to the Firebase project and an invite | Nothing |
| Command | `npm start` | `npm run start:offline` |

### 1. Set it up

Open Jetski on your Cloudtop and paste this:

```text
Clone https://github.com/tanya-goyan/hackathon-journal into ~/Projects/hackathon-journal and follow its README to run it on this Cloudtop.
Install npm and openjdk-21-jre-headless with apt if they are missing. Run npm install in the project folder and in functions/.
Ask me whether I want the real project or offline mode. For the real project, tell me when to run "npx firebase login", and ask me for the project ID.
Start the app as a background task that keeps running, check that http://localhost:5173/app returns 200, and tell me when I can open it.
Don't push anything to GitHub and don't deploy anything.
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
```

Real project:

```bash
npx firebase login --no-localhost   # use the account that can see the project
npm run connect -- PROJECT_ID       # fetches the app settings, changes nothing in Firebase
npm start
```

Offline:

```bash
npm run start:offline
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

Always use the `localhost` address. Browsers only allow encryption on `localhost` or HTTPS.

### 3. First time in

1. **Continue with Google.**
2. **Create a 6-digit PIN**, then repeat it. It unlocks Haven on this device only.
3. **Save your recovery code**, then pick the two groups it asks for. You need it on every new device, and if you forget your PIN. If you lose it and your PIN, nobody can open your journal.

### If something goes wrong

| What you see | What to do |
| --- | --- |
| "This site can't be reached" on your laptop | Start the `ssh -L` command on the laptop and keep it open |
| `Address already in use` from `ssh` | You ran it on the Cloudtop, or an old tunnel is still open. Close it and run it on the laptop |
| "Port 5173 is already in use" | The app or its tests are already running. Stop the other one first |
| "This address isn't allowed yet" | In Firebase, add `localhost` under Authentication, Settings, Authorized domains |
| "Google sign-in isn't turned on" | In Firebase, enable Google under Authentication, Sign-in method |
| "Haven is invite-only for now" | Ask the project owner to add your email. See below |
| Firestore emulator exits with code 1 | Install Java 21. It does not start on Java 24 or newer |

## Try each flow

| Flow | Steps | What you should see |
| --- | --- | --- |
| Write | **Write**, add text, **Done** | The entry under Today |
| Undo | In an entry, type, then **Undo** and **Redo** | Text, photos and clips come and go |
| Streak | Add entries for the last 4 days by changing the date, then one for today | A flower and "5 days in a row" |
| Calendar | Open the calendar, click a past day, or click the month name for the year | That day's entries |
| Search | Search for a word from an entry, caption or transcript | The matching entries |
| Photo, video, voice | Use the buttons at the bottom of an entry. Record, or choose a file | The file with a caption box |
| Crash recovery | Record for 10 seconds, reload, enter your PIN | "Recovered recording" |
| Wrong PIN | Enter a wrong PIN 10 times | The PIN is removed and only recovery works |
| Forgot PIN | **Forgot PIN?**, **Use a recovery code** | A new PIN and a new code. The old code stops working |
| Second device | Open an Incognito window with the same account and the recovery code | The same entries |
| Conflict | Open the same entry in both windows. Set one offline in DevTools, edit both, go online | "Two versions" |
| Export | Settings, **Export** | A ZIP you can open without the app |

## Automated tests

Stop the app first, because the last two use the same ports. These always use emulators, never the real project.

```bash
npm test             # encryption, PIN, recovery code, streaks, merging
npm run test:rules   # Firestore and Storage rules
npm run test:e2e     # the flows above, in Chrome
```

## For the project owner

Put the Google email of each person who may create a journal in `invited.txt`, one per line, then upload the rules:

```bash
npm run connect -- PROJECT_ID --deploy
```

`invited.txt` is not committed, because this repository is public. Deploying replaces the project's Firestore rules.

**Free plan.** Without billing, encrypted files go into Firestore: about 1 GB in total, 20 MB per file, 4 minutes per video. Deleting an account is not available, because it needs a Cloud Function.

**With billing (Blaze).** Set up Cloud Storage, remove `VITE_MEDIA_STORE` from `.env.live.local`, and deploy `storage.rules` and `functions/`.

There is no public website yet. Before one, choose the final domain: passkeys only work on the domain they were made on.

## What changed from the plan

- **PIN instead of passkey for daily unlock,** to match the current mock. Passkeys are now an optional way to recover. The PIN never leaves the device. It is weaker than a passkey if someone copies the browser's files, because six digits can be guessed.
- **Video was added.** The plan left it out.
- **Invites by email,** as well as by account ID.
- **Files can live in Firestore** on the free plan.

## Not built or not checked

- "Use a trusted device" from the mock, where one device approves another.
- "Keep all media offline" and "Temporary files" from the mock.
- Phones, Safari and Firefox. Tested only in desktop Chrome, with a simulated camera, microphone and passkey.
- Speech-to-text with a real voice.
- App Check, CI, backups and an outside security review.
