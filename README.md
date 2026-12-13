# Pool Logger (web app)

Hands-free pool visit logger for Chrome on Android. Visits are saved in the "Pool visit logger" Google Sheet, which emails the customer report.

## Put it online (GitHub Pages, free)
1. On github.com click **+** (top right) > **New repository**. Name: `pool-logger`. Choose **Public**. Click **Create repository**.
2. Click **uploading an existing file**. Drag in **all the files from this folder** (not the folder itself). Click **Commit changes**.
3. Go to **Settings > Pages**. Under "Branch" choose **main** and **/(root)**, then **Save**.
4. After 1–2 minutes the app is at `https://YOUR-USERNAME.github.io/pool-logger/`.

The code is public, but no customer data is in it. Your data stays in your Google Sheet, protected by the app key.

## Update the sheet script
Paste the new **Code.gs** into Extensions > Apps Script, Save, then **Deploy > Manage deployments > edit (pencil) > Version: New version > Deploy**. The URL stays the same. (If you never deployed, use Deploy > New deployment > Web app, Execute as Me, Access Anyone.)

## On the phone
1. Open the app address in **Chrome**. Menu (⋮) > **Add to home screen** / **Install app**.
2. In the sheet: **Pool reports > Show phone app connection details**. In the app: **Settings**, type the URL and key, tap **Save and load clients**.
3. Allow **location, microphone and camera** when asked. Tap **Start NFC** in Settings once and allow it.
4. Bluetooth button: pair it in Android Bluetooth settings, then in the app Settings use **Learn main button** and **Learn second button**.

## Buttons
- Main, short press: speak / confirm / take photo
- Second, short press: photo / cancel / next client
- Main, long press: close visit
- Second, long press: set up this pool (save location + register the 4 tags)

## Limits of the web version
- Keep the app open on screen (phone in its mount). The drive-away alarm only works while the app is on screen.
- Voice recognition in Chrome usually needs mobile data.
- To update the app: upload the changed files to the same GitHub repository.
