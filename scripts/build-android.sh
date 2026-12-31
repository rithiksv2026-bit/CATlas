#!/usr/bin/env bash
# Build and sign the Android app (pwa/catlas.apk) with Ubuntu's own Android packages. No Gradle, no libraries.
#   sudo apt-get install aapt apksigner zipalign dalvik-exchange libandroid-23-java openjdk-17-jdk-headless
#   CATLAS_KEYSTORE=/path/catlas.keystore CATLAS_KEYSTORE_PASSWORD=... npm run build:android
# Every version must be signed with the same key, or phones refuse the update. The key is never in this repository.
# VERSION in MainActivity.java is the version code: raise it, and latestApp in src/ui/connect.ts, for each release.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CATLAS_KEYSTORE:?Set CATLAS_KEYSTORE to the signing key}" "${CATLAS_KEYSTORE_PASSWORD:?Set CATLAS_KEYSTORE_PASSWORD}"
export CATLAS_KEYSTORE_PASSWORD
sdk=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
javac=${JAVA17_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}/bin/javac
out=android/build; rm -rf "$out"; mkdir -p "$out"/{classes,stubs,gen,assets}
version=$(sed -n 's/.*int VERSION = \([0-9]*\);.*/\1/p' android/src/app/catlas/student/MainActivity.java)

node scripts/build-extension.mjs
cp pwa/catlas-app-reader.js "$out/assets/reader.js"
aapt2 compile --dir android/res -o "$out/res.zip"
aapt2 link -o "$out/base.apk" -I "$sdk" --manifest android/AndroidManifest.xml --java "$out/gen" -A "$out/assets" \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "$version" --version-name "1.$((version - 1))" "$out/res.zip"
"$javac" -nowarn -source 8 -target 8 -bootclasspath "$sdk" -d "$out/stubs" $(find android/stubs -name '*.java') 2>/dev/null
"$javac" -Xlint:-options -source 8 -target 8 -bootclasspath "$sdk" -classpath "$out/stubs" -d "$out/classes" $(find android/src "$out/gen" -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$out/classes.dex" "$out/classes"
(cd "$out" && cp base.apk unsigned.apk && zip -q -j unsigned.apk classes.dex)
zipalign -f 4 "$out/unsigned.apk" "$out/aligned.apk"
apksigner sign --ks "$CATLAS_KEYSTORE" --ks-pass env:CATLAS_KEYSTORE_PASSWORD --min-sdk-version 26 --out pwa/catlas.apk "$out/aligned.apk"
rm -f pwa/catlas.apk.idsig
apksigner verify --min-sdk-version 26 --print-certs pwa/catlas.apk | head -3
ls -l pwa/catlas.apk
