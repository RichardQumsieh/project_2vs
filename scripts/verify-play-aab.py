#!/usr/bin/env python3
"""Verify a Sophia Google Play app bundle. Prints public certificate fingerprints only."""
import argparse, os, re, subprocess, sys, zipfile
import xml.etree.ElementTree as ET

APK_KEY = "DB412EFA896ECB6F50DD86D34611FC317916C3B8"
FORBIDDEN = [
    "READ_MEDIA_IMAGES", "READ_MEDIA_VIDEO", "READ_MEDIA_VISUAL_USER_SELECTED",
    "SYSTEM_ALERT_WINDOW", "WRITE_CONTACTS", "QUERY_ALL_PACKAGES",
    "REQUEST_INSTALL_PACKAGES", "SCHEDULE_EXACT_ALARM", "USE_EXACT_ALARM",
    "ACCESS_BACKGROUND_LOCATION", "MANAGE_EXTERNAL_STORAGE",
]

def run(args, check=True):
    p = subprocess.run(args, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                       env={**os.environ, "LC_ALL": "C"})
    if check and p.returncode:
        sys.exit(f"Command failed: {args[0]} {args[1] if len(args)>1 else ''}\n{p.stdout[-3000:]}")
    return p

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("aab")
    ap.add_argument("--bundletool", default=os.environ.get("BUNDLETOOL_JAR", ""))
    ap.add_argument("--manifest-out")
    ap.add_argument("--test", action="store_true", help="label the result as a test build")
    a = ap.parse_args()

    with zipfile.ZipFile(a.aab) as z:
        if "base/manifest/AndroidManifest.xml" not in z.namelist():
            sys.exit("Not an Android app bundle.")
    sig = run(["jarsigner", "-verify", a.aab])
    if "jar verified" not in sig.stdout:
        sys.exit("AAB signature could not be verified.")

    certs = run(["keytool", "-printcert", "-jarfile", a.aab]).stdout
    m = re.search(r"SHA1:\s*([0-9A-Fa-f:]+)", certs)
    if not m:
        sys.exit("Could not read the AAB signing certificate.")
    fp = m.group(1).replace(":", "").upper()
    print("AAB signer SHA-1:", ":".join(fp[i:i+2] for i in range(0, len(fp), 2)))
    expected = os.environ.get("SOPHIA_EXPECTED_UPLOAD_SHA1", "").replace(":", "").upper()
    if expected and fp != expected:
        sys.exit("AAB signer does not match SOPHIA_EXPECTED_UPLOAD_SHA1.")
    if fp == APK_KEY:
        print("NOTE: this AAB is signed with the existing APK key. Before the first Play upload, "
              "sign with the new separate upload key (docs/play/signing.md).")

    if not a.bundletool or not os.path.isfile(a.bundletool):
        sys.exit("bundletool is required to check the manifest. Set BUNDLETOOL_JAR to the official bundletool-all jar.")
    java = ["java", "-jar", a.bundletool]
    run(java + ["validate", "--bundle", a.aab])
    xml = run(java + ["dump", "manifest", "--bundle", a.aab, "--module", "base"]).stdout
    if a.manifest_out:
        with open(a.manifest_out, "w") as f:
            f.write(xml)
    root = ET.fromstring(xml)
    ns = "{http://schemas.android.com/apk/res/android}"
    errors = []
    if root.get("package") != "com.sophia.messenger":
        errors.append("Unexpected package: " + str(root.get("package")))
    sdk = root.find("uses-sdk")
    target = int(sdk.get(ns + "targetSdkVersion", "0")) if sdk is not None else 0
    minimum = sdk.get(ns + "minSdkVersion") if sdk is not None else None
    print(f"Package {root.get('package')}, versionCode {root.get(ns + 'versionCode')}, "
          f"minSdk {minimum}, targetSdk {target}, compileSdk {root.get(ns + 'compileSdkVersion')}")
    if target < 36:
        errors.append(f"targetSdk {target} is below Google Play's required 36.")
    perms = []
    for tag in ("uses-permission", "uses-permission-sdk-23"):
        perms += [e.get(ns + "name", "") for e in root.findall(tag)]
    for p in FORBIDDEN:
        if "android.permission." + p in perms:
            errors.append("Forbidden permission present: " + p)
    # READ_EXTERNAL_STORAGE is allowed only for Android 12 (API 32) and below, where the music
    # library needs it to list songs. It must carry maxSdkVersion 32 so newer phones never get it.
    for tag in ("uses-permission", "uses-permission-sdk-23"):
        for e in root.findall(tag):
            if e.get(ns + "name") == "android.permission.READ_EXTERNAL_STORAGE":
                max_sdk = e.get(ns + "maxSdkVersion")
                if max_sdk is None or int(max_sdk) > 32:
                    errors.append("READ_EXTERNAL_STORAGE must be limited with maxSdkVersion 32 (found: " + str(max_sdk) + ").")
                else:
                    print("READ_EXTERNAL_STORAGE limited to maxSdkVersion", max_sdk, "(music library on Android 12 and below)")
    if "android.permission.READ_MEDIA_AUDIO" not in perms:
        errors.append("READ_MEDIA_AUDIO is missing; the music library needs it.")
    app = root.find("application")
    if app is not None:
        if app.get(ns + "debuggable") == "true":
            errors.append("The bundle is debuggable.")
        for e in app:
            name = e.get(ns + "name", "")
            if "wakeword" in name.lower():
                errors.append("Wake-word component present: " + name)
            if e.tag == "service" and e.get(ns + "foregroundServiceType"):
                print("Foreground service:", name, e.get(ns + "foregroundServiceType"))
    print("Permissions:")
    for p in sorted(set(perms)):
        print("  " + p)
    absent = [p for p in FORBIDDEN if "android.permission." + p not in perms]
    print("Absent:", ", ".join(absent))
    if errors:
        sys.exit("Verification failed:\n- " + "\n- ".join(errors))
    print("AAB verification passed." + (" (test build)" if a.test else ""))

if __name__ == "__main__":
    main()
