# Somewhere

A personal location journal. Mark places you've visited, attach photographs and
write little descriptions of what happened there.

- Map with a pin for every place (OpenStreetMap)
- Tap the map to drop a pin, or use GPS to mark where you are right now
- Photos from your gallery or camera, shrunk so the journal stays light
- Journal view grouped by month, with search
- Everything is stored on your phone (no account, no server)

## Getting the APK

### Easiest: build it in the cloud (nothing to install)
1. Create a free GitHub account and a new empty repository.
2. Upload everything in this folder to it (drag and drop works, keep the `.github` folder).
3. Open the repository's **Actions** tab, choose **Build Android APK**, press **Run workflow**.
4. After ~5 minutes, open the finished run and download **Somewhere-APK**.
   Unzip it to get `app-debug.apk`.
5. Copy the APK to your phone and open it. Android will ask you to allow
   "install unknown apps" for your file manager or browser. Say yes.

### Or build it on your computer
Needs Node 18+, Java 17 and the Android SDK (easiest via Android Studio).
```bash
npm install
npm run android:add     # creates the android/ project and adds the camera permission
npm run android:apk     # APK ends up in android/app/build/outputs/apk/debug/
```
Or run `npm run android:open` to open the project in Android Studio and press Run.

### Just try it in a browser first
```bash
npm install
npm run serve
```

## Good to know
- The map needs an internet connection to show tiles. Your places, notes and
  photos work offline.
- Your journal lives inside the app. **Uninstalling the app deletes it.** Updating
  by installing a newer APK over the old one keeps it, as long as it's built the
  same way (same repository / same signing key).
- This builds a *debug* APK, fine for your own phone. For the Play Store you'd
  need a signed release build.
- App name and id are in `capacitor.config.json` (`com.somewhere.journal`).
  To change the icon, see `@capacitor/assets`.
- Map data (c) OpenStreetMap contributors. The public OSM tile server is meant for
  light personal use.
