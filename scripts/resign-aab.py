#!/usr/bin/env python3
"""Replace an AAB's signature with the separate Google Play upload key.
Usage: resign-aab.py <aab> <credentials.json outside the repo>
The credentials file has the EAS credentials.json shape. No secret is printed or passed on a command line."""
import json, os, re, subprocess, sys, tempfile, zipfile

aab, cred_path = sys.argv[1], os.path.abspath(sys.argv[2])
with open(cred_path) as f:
    c = json.load(f)["android"]["keystore"]
keystore = c["keystorePath"]
if not os.path.isabs(keystore):
    keystore = os.path.join(os.path.dirname(cred_path), keystore)
for k in ("keyAlias", "keystorePassword", "keyPassword"):
    if not c.get(k):
        sys.exit("Upload credentials are missing android.keystore." + k)

fd, unsigned = tempfile.mkstemp(suffix=".aab", dir=os.path.dirname(os.path.abspath(aab)))
os.close(fd)
try:
    with zipfile.ZipFile(aab) as src, zipfile.ZipFile(unsigned, "w") as dst:
        for info in src.infolist():
            n = info.filename
            if re.fullmatch(r"META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))", n, re.I):
                continue
            dst.writestr(info, src.read(n))
    env = dict(os.environ)
    env["SOPHIA_UPLOAD_STOREPASS"] = c["keystorePassword"]
    env["SOPHIA_UPLOAD_KEYPASS"] = c["keyPassword"]
    p = subprocess.run([
        "jarsigner", "-keystore", keystore,
        "-storepass:env", "SOPHIA_UPLOAD_STOREPASS",
        "-keypass:env", "SOPHIA_UPLOAD_KEYPASS",
        "-digestalg", "SHA-256", "-sigalg", "SHA256withRSA",
        unsigned, c["keyAlias"],
    ], env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if p.returncode:
        sys.exit("Re-signing with the upload key failed. Check the credentials file and that the upload key is RSA.")
    os.replace(unsigned, aab)
    print("AAB re-signed with the separate upload key.")
finally:
    if os.path.exists(unsigned):
        os.remove(unsigned)
