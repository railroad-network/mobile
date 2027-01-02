#!/usr/bin/env bash
# Builds the release APK for one ABI, signed with a throwaway key, as ./e2e.apk.
# Needs ANDROID_HOME, a JDK, cargo-ndk and the station checkout at ../station.
set -euo pipefail
cd "$(dirname "$0")/../.."

abi=${1:?usage: ci/e2e/build.sh x86_64|arm64-v8a}
: "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK}"
# A later build signed with the same key installs over an earlier one.
keystore=${E2E_KEYSTORE:-$PWD/e2e-throwaway.keystore}
yarn=(node "$(awk '/^yarnPath:/ {print $2}' .yarnrc.yml)")

gradle_value() {
  awk -F'"' -v name="$1" '$0 ~ name " *=" {print $2; exit}' android/build.gradle
}
ndk=$(gradle_value ndkVersion)
tools=$(gradle_value buildToolsVersion)
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/$ndk" ANDROID_NDK_ROOT="$ANDROID_HOME/ndk/$ndk"
RUSTUP_TOOLCHAIN=$(cd ../station && rustup show active-toolchain | cut -d' ' -f1)
export RUSTUP_TOOLCHAIN

bash ci/lockBindingTool.sh
"${yarn[@]}" uniffi-bindgen-react-native build android --release -t "$abi"
(cd android && ORG_GRADLE_PROJECT_reactNativeArchitectures="$abi" ./gradlew assembleRelease --no-daemon)

[ -f "$keystore" ] || keytool -genkeypair -keystore "$keystore" -storepass throwaway \
  -alias throwaway -keyalg RSA -keysize 2048 -validity 30 -dname CN=throwaway
"$ANDROID_HOME/build-tools/$tools/apksigner" sign --ks "$keystore" \
  --ks-pass pass:throwaway --out e2e.apk \
  android/app/build/outputs/apk/release/app-release-unsigned.apk
