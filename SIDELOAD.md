# Sideloading the Railroad Network Android app

There is no app store distribution. **No version has been published yet.**
Signed test builds were made in August and October 2026. They were not
published, and they cannot pair with a current station. Once a version is
published, members install its signed APK from this repository's
[releases page](https://github.com/railroad-network/mobile/releases). GitHub
builds that APK from a commit on `main`, without the signing key. The owner then
signs it on a separate computer and publishes it.

The release build is for **arm64-v8a** only (every Android phone from about 2017
on) and is not minified. The member-facing install steps, with the pairing that
follows, are at
[Install the app](https://railroadnetwork.org/members/install-the-app.html).

- [Install or update the app](#install-or-update-the-app)
- [Check a file you were handed](#check-a-file-you-were-handed)
- [Publish a release](#publish-a-release) (owner)
- [If the key is lost or stolen](#if-the-key-is-lost-or-stolen)

## Install or update the app

1. Get `railroad-<number>.apk` from the
   [releases page](https://github.com/railroad-network/mobile/releases), or from
   your organizer. [Check a file you were handed](#check-a-file-you-were-handed)
   before you install it.
2. Open the file on your phone. Android asks to allow "install unknown apps" for
   the app you opened it from (Files, Chrome, and so on). Allow it, then tap
   **Install**.
3. Open the app and follow the setup to join your community.

**To update**, install the newer file over the old app. Your wallet and data
stay. **Do not uninstall first. Uninstalling erases the wallet.** If Android
refuses to update, stop and ask your organizer: the file may be signed with a
different key.

**If the app cannot reach the station in the background**, some phones (notably
Motorola) need an exemption: Settings → Apps → **Railroad Network** → Battery →
**Unrestricted** (the wording varies). See
[Keeping phones in sync](https://railroadnetwork.org/operators/keeping-phones-in-sync.html).

## Check a file you were handed

Run one or both of these on a computer.

Compare the checksum with the one in that release's notes on the releases page.
If they are equal, you have the published file.

```sh
shasum -a 256 railroad-3.apk     # Windows: certutil -hashfile railroad-3.apk SHA256
```

Compare the signing certificate with `android/release-cert.sha256`, which is
added to the repository before the first release and which the release notes
repeat. It shows that the release key signed the file. This command needs
Java and `apksigner` from the Android build tools.

```sh
apksigner verify --print-certs railroad-3.apk   # "certificate SHA-256 digest"
```

## Publish a release

Only the owner publishes a release.

### Set up once

**The signing computer.** Use one that no coding agent uses and that never
installs this app's packages or builds it. It needs a clone of this repository,
Java, [`gh`](https://cli.github.com) signed in to GitHub, and `apksigner` on the
`PATH` (from the Android SDK build tools, or `apt install apksigner` on Debian
and Ubuntu). After you clone, read `scripts/sign-release.sh` once, and update
the clone only as [Each release](#each-release) says.

**The key.** If members already run an APK signed with a release key, keep that
key and copy it to `~/.railroad/rrn-release.keystore` on the signing computer.
For a first release with a new key, make it there:

```sh
mkdir -p ~/.railroad
keytool -genkeypair -v \
  -keystore ~/.railroad/rrn-release.keystore \
  -alias rrn-release \
  -keyalg RSA -keysize 2048 -validity 10000
```

The script looks for the key at that path. Set `RRN_KEYSTORE` to use another.
`apksigner` asks for the password each time. Do not write the password into a
file in your home directory or this repository.

**The fingerprint.** Record which key is yours, once, in
`android/release-cert.sha256`, and merge that file to `main`. The fingerprint is
public. To read it:

```sh
keytool -list -v -keystore ~/.railroad/rrn-release.keystore   # "SHA256:"
apksigner verify --print-certs an-apk-members-run.apk          # or from an APK
```

**One offline backup.** Copy the keystore to a removable drive, and keep the
drive away from the signing computer. Write the password on paper and keep it
apart from the drive. Do not put either in cloud storage, email, or on a
computer that an agent uses. Then prove the copy works: run
`keytool -list -v -keystore` on the file on the drive, typing the password from
the paper, and compare its `SHA256:` line with `android/release-cert.sha256`.
Repeat this check once a year.

**Last, clean up a computer that built releases before.** Wait until the signing
computer's copy and the backup have each opened with the password on your paper.
Then delete every other copy of the keystore, and the `RRN_UPLOAD_` lines in
`~/.gradle/gradle.properties`, which may be the only other place the password is
written. Until you do, the key and its passwords sit where packages run.

### Each release

1. In [`version.json`](version.json), add at least 1 to `versionCode`. Change
   `versionName` when members should see a new version. Merge to `main`.
2. Start the build, then read its run ID:

   ```sh
   gh workflow run release.yml --ref main
   gh run list --workflow release.yml --limit 1 --json databaseId,headSha,status
   ```

   `databaseId` is the run ID. A new run can take a few seconds to appear, so
   check that `headSha` is the commit you merged. The run takes about 25
   minutes. It also creates a wallet in the release app on an emulator. If any
   step fails, there is nothing to sign.
3. When the run is green, on the signing computer, see what changed in the
   script that will run beside your key:

   ```sh
   git switch main && git fetch
   git diff HEAD origin/main -- scripts/sign-release.sh android/release-cert.sha256
   ```

   Read it. No output means that neither file changed since you last updated.
   Then update and sign:

   ```sh
   git merge --ff-only origin/main
   scripts/sign-release.sh RUN_ID
   ```

   The script checks that GitHub's own runners built the file with `release.yml`
   from that run's commit on `main`. It then shows the version, commit and hash,
   and `apksigner` asks for the key password. Press Ctrl-C there to stop. It
   refuses a version code that is already published and a key that does not
   match the fingerprint.
4. To publish, run the `gh release create` command that the script prints.
   Nothing is public before that.

GitHub keeps a run's unsigned APK for a limited time (90 days by default). The
check proves which commit and workflow built a file. It does not prove that the
packages used in the build are harmless.

## If the key is lost or stolen

Android updates an app only with a file signed by the same key. **If the
keystore and its backup are lost, or the password is forgotten, no update is
possible.** Every member must uninstall the app and install one signed with a
new key, and **uninstalling erases the wallet**.

Before a member uninstalls, they need a way back to their identity:

- **Settings → Export wallet**, and save the export outside the phone, with its
  passphrase remembered; or
- a working **social recovery** circle.

After the new install, they choose **Recover an existing identity** and pair the
phone again.

If someone else gets the keystore and its password, they can make an update that
installs over members' apps and reads their wallets. Tell members at once to
install nothing new from anywhere else, and move to a new app signing key as
above.

A member who did install a file the thief made has an identity key that someone
else may hold. Do not recover that identity. The operator unpairs it and retires
it with `station enroll <address> --retire-key`. The member uninstalls that app,
installs the file signed with the new app signing key, and only then creates a
new wallet. The station's guide covers this in section 4.3, "The disaster table".
