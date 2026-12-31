# Google Play signing for Sophia

**Recommendation: give Google Play a copy of the existing Sophia signing key, and use a new, separate upload key for the bundles uploaded to Play.** Choose this before the first release is rolled out to any tester, including internal testing.

Current testers already have the sideloaded APK. With the existing key as the Play app signing key, a Play update installs over that APK and keeps the app's local data.

## Keys

| Key | Purpose | Public certificate |
| --- | --- | --- |
| Existing Sophia key (app signing key) | Signs sideloaded APKs today. After the export, Google Play also signs Play installs with it. | SHA-1 DB:41:2E:FA:89:6E:CB:6F:50:DD:86:D3:46:11:FC:31:79:16:C3:B8; SHA-256 2a1c54c95c70b8ca134e4f05a7b7c7fc16a8ae23b843d2dcafcd4c098486da79 |
| New upload key | Signs the .aab files uploaded to Play. Google checks it, then re-signs the app for users. | Record here after creating it: <UPLOAD_KEY_SHA1> |

Leave the default Expo (EAS) keystore unchanged, because sideloaded APK builds still need the existing key. The Play build script re-signs only the .aab with the new upload key.

## Tradeoff

| Option | Advantage | Cost |
| --- | --- | --- |
| **Export existing key with PEPK (recommended)** | Existing testers update in place. Google sign-in keeps using the existing SHA-1. Further sideloaded APKs and Play builds remain compatible. | The existing key has lived outside Google's key management, so it carries more exposure than a fresh Google-generated key. If it were compromised, both sideload and Play releases would be affected. Back it up offline and don't use it for anything else. |
| Let Google generate a new app signing key (alternative) | Google creates and holds a fresh key. This is Play Console's default for new apps. | The Play app has a different signature. Every existing user must back up their data, uninstall the sideloaded APK, install from Play and restore their encrypted history. Google sign-in and Firebase need the new certificate registered. |

## Before uploading anything

Play Console labels change over time; follow the current Google guide if a label differs. New apps default to Google-generated signing (including hybrid signing). If the signing page isn't available until an app exists or a first bundle has been saved, save the internal release as a **draft only** and change the key before rolling anything out. If you accidentally released with a Google-generated key, change it before any open testing or production release; see Google's limits on when the key can be changed.

Reference: [Use Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756?hl=en).

## 1. Get the existing key from Expo

Work in a private terminal and a private folder **outside this public repository**. Don't run the terminal with shell tracing, and don't paste passwords into chat, docs or commands.

```bash
umask 077
mkdir -p ~/.sophia-signing
chmod 700 ~/.sophia-signing
cd <REPO>/mobile
npx eas-cli credentials -p android
```

Choose the production (or preview) profile, then the keystore menu, and download the credentials. Expo saves credentials.json and a keystore in the project. Both are gitignored, but move them out of the repository immediately:

```bash
cd <REPO>/mobile
node - <<'NODE'
const fs = require("fs"), os = require("os"), path = require("path");
const c = JSON.parse(fs.readFileSync("credentials.json", "utf8"));
const k = c.android.keystore;
const dir = path.join(os.homedir(), ".sophia-signing");
const dest = path.join(dir, "sophia-existing.jks");
if (fs.existsSync(dest)) throw new Error("Destination already exists; not overwriting it.");
fs.renameSync(path.resolve(k.keystorePath), dest);
fs.chmodSync(dest, 0o600);
k.keystorePath = dest;
fs.writeFileSync(path.join(dir, "existing-credentials.json"), JSON.stringify(c, null, 2), { mode: 0o600 });
fs.unlinkSync("credentials.json");
console.log("Moved the existing key. Alias:", k.keyAlias);
NODE
mkdir -p ~/.sophia-signing/pepk
```

The original key remains stored in Expo; downloading a copy doesn't remove it. Back up the downloaded key and store its passwords in a password manager.

Back up the private credentials to a password manager or encrypted offline storage. Enter passwords only when the tools ask.

List the alias and confirm the certificate:

```bash
cd ~/.sophia-signing
keytool -list -v -keystore ~/.sophia-signing/sophia-existing.jks | grep -E 'Alias name|SHA1:|SHA256:|Subject Public Key Algorithm'
```

SHA1 must be DB:41:2E:FA:89:6E:CB:6F:50:DD:86:D3:46:11:FC:31:79:16:C3:B8. Stop if it differs.

## 2. Export the existing key with Google's PEPK tool

1. In Play Console, open Sophia → **Protected with Play** → **Play Store distribution** → **Go to Play app signing** (or **App integrity**). In a new release this choice may also appear under **Change app signing key**.
2. Accept the Play App Signing terms if asked.
3. Choose **Change key** (or **Choose signing key**) → provide a copy of your app signing key → **Export and upload a key from a Java keystore**.
4. Download the PEPK tool from that Play Console page only, and save it as ~/.sophia-signing/pepk/pepk.jar. Don't use a copy from another website.
5. Copy the command that Play Console shows. It already contains Google's encryption key. Running Play Console's exact command, with only the keystore, alias and output replaced, is the safest option. Its usual form is:

```bash
cd ~/.sophia-signing/pepk
java -jar pepk.jar \
  --keystore="$HOME/.sophia-signing/sophia-existing.jks" \
  --alias=<EXISTING_KEY_ALIAS> \
  --output="$HOME/.sophia-signing/pepk-output.zip" \
  --include-cert \
  --encryptionkey=<ENCRYPTION_KEY_FROM_PLAY_CONSOLE>
```

PEPK asks for the keystore password and key password. Enter them at the prompt; never add passwords to the command line.

6. Upload ~/.sophia-signing/pepk-output.zip to Play Console. The private key inside is encrypted so that only Google can read it.
7. If Play Console asks separately for the certificate, export the public one:

```bash
keytool -export -rfc \
  -keystore ~/.sophia-signing/sophia-existing.jks \
  -alias <EXISTING_KEY_ALIAS> \
  -file ~/.sophia-signing/app-signing-certificate.pem
```

8. Confirm that Play Console shows the app signing key SHA-1 as DB:41:2E:FA:89:6E:CB:6F:50:DD:86:D3:46:11:FC:31:79:16:C3:B8. If it also lists another key for newer Android versions, check with Google's instructions whether those devices will still update existing installs, before releasing to testers.

## 3. Create and register a new upload key

```bash
keytool -genkeypair -v \
  -storetype PKCS12 \
  -keystore ~/.sophia-signing/sophia-play-upload.jks \
  -alias sophia-upload \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Sophia Play Upload"
```

keytool prompts for a new password. Use a strong password and save it in a password manager. With PKCS12, the key password and keystore password are the same.

Export only the public certificate:

```bash
keytool -export -rfc \
  -keystore ~/.sophia-signing/sophia-play-upload.jks \
  -alias sophia-upload \
  -file ~/.sophia-signing/upload-certificate.pem

keytool -list -v -keystore ~/.sophia-signing/sophia-play-upload.jks -alias sophia-upload | grep -E 'SHA1:|SHA256:'
```

Upload upload-certificate.pem in Play Console as the **upload key certificate**. Do this before the first bundle upload if the Console allows it. If the first uploaded bundle instead registers its own signer as the upload key, make sure that first bundle is already signed with this new upload key. If a lost upload key ever needs replacing, Play Console has **Request upload key reset**; the app signing key itself doesn't change.

Back up both keystores to an encrypted offline location.

## 4. Build bundles signed with the upload key

Create ~/.sophia-signing/play-upload-credentials.json with a text editor (not by typing passwords into a shell command), then run chmod 600 on it:

```json
{
  "android": {
    "keystore": {
      "keystorePath": "<ABSOLUTE_PATH_TO>/.sophia-signing/sophia-play-upload.jks",
      "keyAlias": "sophia-upload",
      "keystorePassword": "<UPLOAD_KEY_PASSWORD>",
      "keyPassword": "<UPLOAD_KEY_PASSWORD>"
    }
  }
}
```

Build:

```bash
cd <REPO>
export ANDROID_HOME=<ANDROID_SDK>
export BUNDLETOOL_JAR=<PATH>/bundletool-all.jar
export SOPHIA_UPLOAD_CREDENTIALS="$HOME/.sophia-signing/play-upload-credentials.json"
export SOPHIA_EXPECTED_UPLOAD_SHA1=<UPLOAD_KEY_SHA1>
scripts/build-play-aab.sh "$HOME/sophia-play/sophia-play.aab"
```

The script builds with the EAS production profile locally, replaces the bundle signature with the upload key, and verifies the bundle and its merged manifest. Sideloaded APK builds (preview profile) continue to use the original key.

After Play Console accepts the signing export, delete the temporary pepk-output.zip and don't leave extra copies of either keystore around.

## 5. First Play release

1. Upload the verified .aab to **Internal testing**. The versionCode must be higher than the installed sideloaded version; both profiles share Expo's remote counter, so this happens automatically.
2. Install from Play on a phone that has the sideloaded APK. Confirm that it updates without uninstalling and that chats remain.
3. Check that **You → Check for updates** opens Google Play.
4. Only then promote the build to closed testing.

## Updates

Google Play builds open Sophia's Play listing when the user taps Update (EXPO_PUBLIC_PLAY_STORE=1 in the production profile). Sideloaded APKs keep their existing update notice and download link.

The update notice comes from one shared server release record (see ../releasing.md). Publish a new notice only after the same or a newer build is available on Google Play, and be careful with minSupportedBuild: a sideload release can otherwise prompt Play users before that version has reached Play.
