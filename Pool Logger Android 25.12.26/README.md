# Pool Logger – Android app

The Android version of Pool Logger. GitHub builds the app automatically every time files change here.

## Get the app on the phone
1. Open the **Actions** tab. Wait for "Build Pool Logger app" to show a green tick (about 5–10 minutes the first time).
2. On the phone, signed in to GitHub in Chrome, open this repository's **Releases** (right-hand side of the main page) and download **PoolLogger.apk** from the newest one.
3. Open the downloaded file. Allow Chrome to install apps when asked. If Play Protect warns about an unknown developer, choose **More details > Install anyway** (it is your own app).
4. Open Pool Logger, allow location, microphone, camera and notifications. In **Settings**, enter the web app URL and key and tap **Save and load clients**.
5. In Settings, tap the three buttons **Battery: don't restrict**, **Allow alarm pop-ups** and **App permissions** (set Location to "Allow all the time" if offered). This keeps alarms working with the screen off.

## Updating
Upload the changed files here (Add file > Upload files > Commit). A new build appears in Releases; install it over the old one. Your data is kept.

## If a build fails
Open the Actions tab, click the red run, then the failed step, and copy the error text to Claude.

## Files
- `app/src/main/assets/www/` – the app screens (same as the web version)
- `app/src/main/java/.../MainActivity.kt` – voice, speech, NFC, screen
- `app/src/main/java/.../VisitService.kt` – GPS, alarms and notifications with the screen off
- `.github/workflows/build.yml` – the automatic build
- `keystore/` – created by the first build; keeps updates installable. Keep this repository **private**.
