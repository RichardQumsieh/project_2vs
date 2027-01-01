# Google Play permissions for Sophia

Package: com.sophia.messenger. The Android project is generated from mobile/app.json and mobile/plugins/, so change permissions there.

## SDK levels

- Minimum: Android 13 (API 33). Target: Android 16 (API 36). Compile: API 37.
- Since August 31, 2026, new apps and updates submitted to Google Play must target Android 16 (API 36) or higher. Sophia meets this requirement. See [Google Play's target API level requirement](https://developer.android.com/google/play/requirements/target-sdk).
- Check the target again before August 31, 2027, when Google normally raises it to the next Android version.
- Build verification: scripts/verify-play-aab.py fails if the target is below 36 or a forbidden permission is present.

## Removed or not used

| Permission or feature | Status |
| --- | --- |
| SYSTEM_ALERT_WINDOW | Removed with android.blockedPermissions. It came from Expo's default template. Sophia doesn't draw over other apps. |
| WRITE_CONTACTS | Removed with android.blockedPermissions. expo-contacts added it, but Sophia never edits contacts. Sharing a contact now requests read access only. |
| READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, READ_MEDIA_VISUAL_USER_SELECTED | Removed with android.blockedPermissions. Picking uses the Android system photo picker. |
| QUERY_ALL_PACKAGES | Not requested. mobile/plugins/with-app-queries.js lists specific apps, including Uber (com.ubercab), Careem (com.careem.acma) and Talabat (com.talabat), plus the link types Sophia opens. Sophia opens ride and food services through https links and never lists all installed apps. |
| SCHEDULE_EXACT_ALARM, USE_EXACT_ALARM | Not requested. Reminders use ordinary local notifications. |
| REQUEST_INSTALL_PACKAGES | Not requested. Play builds open Google Play for updates. |
| ACCESS_BACKGROUND_LOCATION, MANAGE_EXTERNAL_STORAGE | Not requested. |
| Wake-word listening ("Sophia", "Oscar") | Removed before this release. Build 78 still contained com.sophia.messenger.wakeword.WakeWordService; it is absent from Build 79 onward. |

## Foreground services

Fill in **Play Console → App content → Foreground service permissions**. Record a short screen video for each type and provide an unlisted link.

| Type | When it runs | Declaration text |
| --- | --- | --- |
| microphone | CallForegroundService during a voice or video call the user started or answered. It stops when the call ends or the app is swiped away. | Sophia provides voice and video calls between users. When a user starts or answers a call, a foreground service keeps the call audio running while the user switches to another app or the screen turns off. A persistent notification offers mute and hang-up controls. The microphone is not used for continuous or wake-word listening. |
| camera | CallForegroundService during a video call, when camera permission is granted. | During a video call that the user started or answered, Sophia keeps the camera available when the user briefly switches apps or uses picture-in-picture. The service ends when the call ends. |
| shortService | CallForegroundService while an incoming call is ringing on Android 14 and later. Short services are exempt from the Play declaration. | Incoming calls only. |
| dataSync | Fallback for incoming calls and for calls without microphone or camera permission in CallForegroundService. The declared type exists mainly for compatibility below Android 14. | If Play Console lists dataSync in the declaration, select it and write: Sophia uses this short-lived service to maintain the connection while an incoming call is ringing, or while a connected call has neither microphone nor camera permission. It stops when the call is answered, declined or ended. |
| mediaPlayback | expo-audio AudioControlsService. | Sophia plays music and audio that the user chose to play in its music player. Playback continues with standard media controls when the user leaves the screen, and stops when the user pauses or stops it. |

The verified app bundle also contains library services for screen capture (WebRTC `MediaProjectionService`) and background location (`expo-location`). The corresponding `FOREGROUND_SERVICE_MEDIA_PROJECTION` and `FOREGROUND_SERVICE_LOCATION` permissions are **not** requested, and Sophia's own code doesn't start background location tracking. If Play Console still lists these service types in the foreground service form, check the form's requirements before submitting.

## Sensitive permissions to justify

### Incoming calls: USE_FULL_SCREEN_INTENT

Declare the calling use case under **App content → Full-screen intent permissions**.

> Sophia is a messaging app with incoming voice and video calls. The full-screen intent is used only to show an incoming call, with Accept and Decline buttons, when the phone is locked. It is not used for messages, reminders or promotions.

The main activity can also show over the lock screen so the user can answer. Check during testing that chat content isn't needlessly exposed there.

### Contacts: READ_CONTACTS

> Sophia asks for contacts access only when the user chooses to share a contact in a chat. The user picks one contact, and Sophia prepares a message with that contact's name and phone number or email. Sophia does not upload the address book and never modifies contacts.

### Microphone: RECORD_AUDIO, MODIFY_AUDIO_SETTINGS

> The microphone is used after the user taps to record a voice message, starts a voice conversation with the assistant, records music, or joins a call. Voice conversations pause when the user stops them. Sophia does not listen continuously for wake words.

Disclose that voice or text sent to the AI assistant is processed by the AI service. Keep this consistent with the privacy policy and Data safety form.

### Camera: CAMERA

> Used when the user takes a photo or video, scans a contact QR code, or joins a video call.

### Photos and videos

READ_MEDIA_IMAGES, READ_MEDIA_VIDEO and READ_MEDIA_VISUAL_USER_SELECTED are removed with android.blockedPermissions. No photo and video declaration is needed. See [Google's Photo and Video Permissions policy](https://support.google.com/googleplay/android-developer/answer/14115180).

Choosing photos or videos opens Android's system photo picker, which gives Sophia access only to the items the user selects. This covers chat attachments, the profile picture, journeys, Glow posts, the studio and the avatar screen. Camera capture still asks for camera permission.

Saving photos, videos and QR codes to the gallery writes new items through MediaStore and doesn't need read permission. This covers the media, image and journey photo viewers, My files, the studio and the contact QR screen.

### Music on Android 10 to 12

READ_EXTERNAL_STORAGE stays declared, limited to Android 12 (API 32) and below with `android:maxSdkVersion="32"`. On those versions Android has no READ_MEDIA_AUDIO permission, so listing the songs on the phone for the music library needs READ_EXTERNAL_STORAGE. The media, file system, image and image picker libraries already declare it with that limit, so no config plugin is needed. Android 13 and newer never receive it; they use READ_MEDIA_AUDIO. It does not give access to photos or videos on Android 13 and newer, and photo and video picking uses the system photo picker on every version. `scripts/verify-play-aab.py` fails if READ_EXTERNAL_STORAGE appears without `maxSdkVersion` 32 or lower.

### Audio files: READ_MEDIA_AUDIO

> The music studio lists audio files stored on the phone when the user opens My Library, so the user can play them and add them to playlists. Access is requested only when the user opens that library.

### Location: ACCESS_COARSE_LOCATION, ACCESS_FINE_LOCATION

> Sophia reads the location only while the app is in use, when the user shares their location in a chat, views places, or adds a location to a journey. There is no background location tracking.

### Calendar: READ_CALENDAR, WRITE_CALENDAR

> When the user asks the assistant to plan or schedule something, Sophia reads calendar events to find free time and adds events the user requests.

### Bluetooth: BLUETOOTH_CONNECT

> Used to route call audio to a Bluetooth headset or earbuds that the user has connected.

## Other permissions

| Permission | Reason |
| --- | --- |
| INTERNET, ACCESS_NETWORK_STATE | Messaging, the assistant, and detecting when the connection drops or returns. |
| POST_NOTIFICATIONS, VIBRATE | Message alerts, calls and reminders, with haptic feedback. |
| WAKE_LOCK | Keeps the device active during an ongoing call or audio playback. |
| RECEIVE_BOOT_COMPLETED | Added by notification libraries to restore scheduled local notifications after a restart. |
| WRITE_EXTERNAL_STORAGE | Legacy storage access, limited to Android 12 (API 32) and below. Used only when saving to the gallery on those versions. |
| READ_EXTERNAL_STORAGE | Legacy storage access, limited to Android 12 (API 32) and below. Lets the music library list songs on Android 10 to 12. See "Music on Android 10 to 12" above. |
| USE_BIOMETRIC, USE_FINGERPRINT | Device authentication for secure storage and app lock. |
| com.google.android.c2dm.permission.RECEIVE | Firebase messaging library used for push notifications. |
| com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE | Added by expo-application's install referrer library. |
| Launcher badge permissions (Samsung, HTC, Sony, Huawei, Oppo and others) | Added by the notification badge library to show unread counts on the app icon. |
| com.sophia.messenger.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION | App-specific AndroidX permission that protects internal receivers. |

Sophia has no ads and does not request the advertising ID permission.

## Re-checking

After building an .aab:

```bash
java -jar bundletool-all.jar dump manifest --bundle sophia-play.aab --module base
```
