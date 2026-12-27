const fs = require("node:fs");
const path = require("node:path");
const {
  createRunOncePlugin,
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("@expo/config-plugins");

const PACKAGE_NAME = "com.sophia.messenger";
const SERVICE_CLASS = "com.sophia.messenger.wakeword.WakeWordService";
const PACKAGE_IMPORT = "import com.sophia.messenger.wakeword.WakeWordPackage";
const PACKAGE_ADD = "add(WakeWordPackage())";

const WAKE_WORD_SERVICE_KT = `package com.sophia.messenger.wakeword

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.ActivityManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.Manifest
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.Locale

class WakeWordService : Service() {

  companion object {
    const val CHANNEL_ID = "sophia_wake_word_channel"
    const val NOTIFICATION_ID = 42081
    const val WAKE_ALERT_ID = 42082
    const val ACTION_START = "com.sophia.messenger.wakeword.START"
    const val ACTION_STOP = "com.sophia.messenger.wakeword.STOP"
    private const val PREFS = "sophia_wake_word"
    private const val PREF_ENABLED = "enabled"
    /** How long the listener stays paused for a conversation before checking again. */
    private const val CONVERSATION_PAUSE_MS = 20_000L

    @Volatile
    private var instance: WakeWordService? = null

    fun isEnabledPref(context: Context): Boolean =
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(PREF_ENABLED, false)

    fun setEnabledPref(context: Context, enabled: Boolean) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(PREF_ENABLED, enabled).apply()
    }

    /** Pause wake listening while the app records the user's voice (the mic can't be shared reliably). */
    fun setConversationActive(active: Boolean) {
      val svc = instance ?: return
      svc.mainHandler.post { svc.applyConversationActive(active) }
    }

    fun onDeviceAvailable(context: Context): Boolean =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    @Volatile
    var isRunning: Boolean = false
      private set

    @Volatile
    var onWakeCallback: ((String) -> Unit)? = null

    private val SOPHIA_REGEX = Regex("\\b(sophia|sofia|sofea|sophie)\\b|صوفيا|سوفيا", RegexOption.IGNORE_CASE)
    private val OSCAR_REGEX = Regex("\\b(oscar|oskar|osker)\\b|أوسكار|اوسكار", RegexOption.IGNORE_CASE)

    fun matchWakeCharacter(text: String?): String? {
      if (text.isNullOrBlank()) return null
      if (OSCAR_REGEX.containsMatchIn(text)) return "oscar"
      if (SOPHIA_REGEX.containsMatchIn(text)) return "sophia"
      return null
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var lastTriggerMs: Long = 0L
  private var backoffMs: Long = 500L
  private var destroyed = false
  private var conversationActive = false
  private var pausedForConversation = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    createNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      setEnabledPref(this, false)
      stopSelf()
      return START_NOT_STICKY
    }
    if (!isEnabledPref(this)) {
      // Restarted by the system after the user turned it off: stay off.
      stopSelf()
      return START_NOT_STICKY
    }
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      setEnabledPref(this, false)
      stopSelf()
      return START_NOT_STICKY
    }
    if (!isRunning) {
      isRunning = true
      val notification = buildPersistentNotification("Listening on this phone for 'Sophia' or 'Oscar'")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      scheduleListening(200L)
    }
    return START_STICKY
  }

  override fun onDestroy() {
    destroyed = true
    if (instance === this) instance = null
    isRunning = false
    mainHandler.removeCallbacksAndMessages(null)
    destroyRecognizer()
    super.onDestroy()
  }

  private fun isBatteryConstrained(): Boolean {
    try {
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
      if (pm != null && pm.isPowerSaveMode) return true
      val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
      if (bm != null) {
        val level = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val charging = bm.isCharging
        if (level in 1..14 && !charging) return true
      }
    } catch (_: Throwable) {
      // ignore
    }
    return false
  }

  private fun appInForeground(): Boolean {
    return try {
      val am = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
      val procs = am.runningAppProcesses ?: return false
      procs.any {
        it.processName == packageName &&
          it.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun applyConversationActive(active: Boolean) {
    conversationActive = active
    if (destroyed || !isRunning) return
    if (active) {
      pausedForConversation = true
      mainHandler.removeCallbacksAndMessages(null)
      destroyRecognizer()
      updateNotification("Paused while you talk · resumes when the conversation ends")
    } else if (pausedForConversation) {
      pausedForConversation = false
      updateNotification("Listening on this phone for 'Sophia' or 'Oscar'")
      scheduleListening(600L)
    }
  }

  /** After a wake, free the microphone for the conversation, then resume when it is over. */
  private fun pauseForConversation() {
    pausedForConversation = true
    mainHandler.removeCallbacksAndMessages(null)
    destroyRecognizer()
    updateNotification("Paused while you talk · resumes when the conversation ends")
    mainHandler.postDelayed({ checkConversationOver() }, CONVERSATION_PAUSE_MS)
  }

  private fun checkConversationOver() {
    if (destroyed || !isRunning || !pausedForConversation) return
    if (conversationActive || appInForeground()) {
      mainHandler.postDelayed({ checkConversationOver() }, 10_000L)
      return
    }
    pausedForConversation = false
    updateNotification("Listening on this phone for 'Sophia' or 'Oscar'")
    scheduleListening(300L)
  }

  private fun scheduleListening(delayMs: Long) {
    if (destroyed || !isRunning || pausedForConversation) return
    mainHandler.removeCallbacksAndMessages(null)
    mainHandler.postDelayed({ startListeningSession() }, delayMs)
  }

  private fun destroyRecognizer() {
    try {
      recognizer?.cancel()
      recognizer?.destroy()
    } catch (_: Throwable) {
      // ignore
    }
    recognizer = null
  }

  private fun startListeningSession() {
    if (destroyed || !isRunning || pausedForConversation) return
    if (isBatteryConstrained()) {
      updateNotification("Paused to save battery · Tap to open")
      scheduleListening(60_000L)
      return
    }
    destroyRecognizer()
    try {
      // On-device only: never fall back to the default recognizer, which may send audio to the cloud.
      if (!onDeviceAvailable(this)) {
        updateNotification("Stopped: on-device speech recognition isn't available on this phone")
        setEnabledPref(this, false)
        stopSelf()
        return
      }
      val sr = SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
      recognizer = sr
      sr.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
          backoffMs = 450L
        }
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}

        override fun onError(error: Int) {
          val nextDelay = when (error) {
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> 400L
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> 1500L
            else -> {
              backoffMs = (backoffMs * 2).coerceAtMost(8000L)
              backoffMs
            }
          }
          scheduleListening(nextDelay)
        }

        override fun onResults(results: Bundle?) {
          inspectBundle(results)
          scheduleListening(450L)
        }

        override fun onPartialResults(partialResults: Bundle?) {
          inspectBundle(partialResults)
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}
      })

      val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
      }
      sr.startListening(intent)
    } catch (_: Throwable) {
      backoffMs = (backoffMs * 2).coerceAtMost(10_000L)
      scheduleListening(backoffMs)
    }
  }

  private fun inspectBundle(bundle: Bundle?) {
    val matches = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return
    for (phrase in matches) {
      val character = matchWakeCharacter(phrase)
      if (character != null) {
        triggerWake(character)
        return
      }
    }
  }

  private fun triggerWake(character: String) {
    val now = System.currentTimeMillis()
    if (now - lastTriggerMs < 3500L) return
    lastTriggerMs = now

    val foreground = appInForeground()
    pauseForConversation()

    // Notify JS if the app is open in front of the user.
    if (foreground) {
      try {
        onWakeCallback?.invoke(character)
      } catch (_: Throwable) {
        // ignore
      }
    }

    val uri = Uri.parse("sophia://wake?character=$character&listen=1")
    val launchIntent = Intent(Intent.ACTION_VIEW, uri).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    // Android blocks apps from opening screens from the background, and startActivity does not
    // throw when that happens. So whenever Sophia isn't already in front, also post a tap notification.
    if (!foreground) showWakeAlert(character, launchIntent)
    try {
      startActivity(launchIntent)
    } catch (_: Throwable) {
      if (foreground) showWakeAlert(character, launchIntent)
    }
  }

  private fun showWakeAlert(character: String, launchIntent: Intent) {
    try {
      val pending = PendingIntent.getActivity(
        this,
        WAKE_ALERT_ID,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val name = if (character == "oscar") "Oscar" else "Sophia"
      val alert = NotificationCompat.Builder(this, CHANNEL_ID)
        .setSmallIcon(applicationInfo.icon)
        .setContentTitle("$name is listening")
        .setContentText("Tap to talk with $name now")
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .setContentIntent(pending)
        .build()
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.notify(WAKE_ALERT_ID, alert)
    } catch (_: Throwable) {
      // ignore
    }
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Wake Word Listener",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Keeps listening for 'Sophia' or 'Oscar' when enabled."
        setShowBadge(false)
      }
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.createNotificationChannel(channel)
    }
  }

  private fun buildPersistentNotification(text: String): Notification {
    val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse("sophia://wake?character=sophia&listen=1")).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val openPending = PendingIntent.getActivity(
      this,
      1,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val stopIntent = Intent(this, WakeWordService::class.java).apply { action = ACTION_STOP }
    val stopPending = PendingIntent.getService(
      this,
      2,
      stopIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Sophia Wake Word Active")
      .setContentText(text)
      .setOngoing(true)
      .setSilent(true)
      .setContentIntent(openPending)
      .addAction(0, "Stop", stopPending)
      .build()
  }

  private fun updateNotification(text: String) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    nm.notify(NOTIFICATION_ID, buildPersistentNotification(text))
  }
}
`;

const WAKE_WORD_MODULE_KT = `package com.sophia.messenger.wakeword

import android.content.Intent
import android.os.Build
import android.speech.SpeechRecognizer
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class WakeWordModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "SophiaWakeWord"

  init {
    WakeWordService.onWakeCallback = { character ->
      try {
        if (reactContext.hasActiveReactInstance()) {
          val params = Arguments.createMap().apply {
            putString("character", character)
          }
          reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("SophiaWakeWordDetected", params)
        }
      } catch (_: Throwable) {
        // ignore
      }
    }
  }

  @ReactMethod
  fun isSupported(promise: Promise) {
    promise.resolve(WakeWordService.onDeviceAvailable(reactContext))
  }

  @ReactMethod
  fun isOnDeviceAvailable(promise: Promise) {
    promise.resolve(WakeWordService.onDeviceAvailable(reactContext))
  }

  @ReactMethod
  fun isEnabledPref(promise: Promise) {
    promise.resolve(WakeWordService.isEnabledPref(reactContext))
  }

  @ReactMethod
  fun setConversationActive(active: Boolean, promise: Promise) {
    WakeWordService.setConversationActive(active)
    promise.resolve(true)
  }

  @ReactMethod
  fun isRunning(promise: Promise) {
    promise.resolve(WakeWordService.isRunning)
  }

  @ReactMethod
  fun start(promise: Promise) {
    if (!WakeWordService.onDeviceAvailable(reactContext)) {
      promise.reject("WAKE_WORD_ON_DEVICE_UNAVAILABLE", "On-device speech recognition isn't available on this phone (needs Android 13 or newer with an on-device speech model).")
      return
    }
    try {
      WakeWordService.setEnabledPref(reactContext, true)
      val intent = Intent(reactContext, WakeWordService::class.java).apply {
        action = WakeWordService.ACTION_START
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.startForegroundService(intent)
      } else {
        reactContext.startService(intent)
      }
      promise.resolve(true)
    } catch (err: Throwable) {
      promise.reject("WAKE_WORD_START_FAILED", err.message, err)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    try {
      WakeWordService.setEnabledPref(reactContext, false)
      val intent = Intent(reactContext, WakeWordService::class.java)
      reactContext.stopService(intent)
      promise.resolve(true)
    } catch (err: Throwable) {
      promise.reject("WAKE_WORD_STOP_FAILED", err.message, err)
    }
  }

  @ReactMethod
  fun addListener(eventName: String) {}

  @ReactMethod
  fun removeListeners(count: Int) {}
}
`;

const WAKE_WORD_PACKAGE_KT = `package com.sophia.messenger.wakeword

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class WakeWordPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(WakeWordModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

/** Register WakeWordPackage in Kotlin MainApplication. Idempotent. */
function registerWakeWordPackage(contents) {
  if (contents.includes(PACKAGE_ADD)) return contents;
  let next = contents;
  if (!next.includes(PACKAGE_IMPORT)) {
    const pkg = /^package [^\n]*\n/m.exec(next);
    if (pkg) {
      const at = pkg.index + pkg[0].length;
      next = next.slice(0, at) + "\n" + PACKAGE_IMPORT + "\n" + next.slice(at);
    } else {
      next = PACKAGE_IMPORT + "\n" + next;
    }
  }
  const applyBlock = /PackageList\(this\)\.packages\.apply\s*\{/.exec(next);
  if (applyBlock) {
    const at = applyBlock.index + applyBlock[0].length;
    next = next.slice(0, at) + "\n              " + PACKAGE_ADD + next.slice(at);
    return next;
  }
  throw new Error("Sophia wake-word plugin could not find PackageList(this).packages.apply in MainApplication.kt");
}

function addWakeWordManifest(androidManifest) {
  const manifest = androidManifest.manifest;
  manifest["uses-permission"] = manifest["uses-permission"] || [];
  const needed = [
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  ];
  for (const perm of needed) {
    const exists = manifest["uses-permission"].some((item) => item.$?.["android:name"] === perm);
    if (!exists) {
      manifest["uses-permission"].push({ $: { "android:name": perm } });
    }
  }
  const app = manifest.application?.[0];
  if (app) {
    app.service = app.service || [];
    const hasService = app.service.some((svc) => svc.$?.["android:name"] === SERVICE_CLASS);
    if (!hasService) {
      app.service.push({
        $: {
          "android:name": SERVICE_CLASS,
          "android:exported": "false",
          "android:foregroundServiceType": "microphone",
        },
      });
    }
  }
  return androidManifest;
}

function withWakeWord(config) {
  config = withAndroidManifest(config, (next) => {
    next.modResults = addWakeWordManifest(next.modResults);
    return next;
  });

  config = withMainApplication(config, (next) => {
    if (next.modResults.language !== "kt") {
      throw new Error("Sophia wake-word plugin expects a Kotlin MainApplication.");
    }
    next.modResults.contents = registerWakeWordPackage(next.modResults.contents);
    return next;
  });

  config = withDangerousMod(config, [
    "android",
    async (next) => {
      const targetDir = path.join(
        next.modRequest.platformProjectRoot,
        "app/src/main/java",
        ...PACKAGE_NAME.split("."),
        "wakeword",
      );
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, "WakeWordService.kt"), WAKE_WORD_SERVICE_KT, "utf8");
      fs.writeFileSync(path.join(targetDir, "WakeWordModule.kt"), WAKE_WORD_MODULE_KT, "utf8");
      fs.writeFileSync(path.join(targetDir, "WakeWordPackage.kt"), WAKE_WORD_PACKAGE_KT, "utf8");
      return next;
    },
  ]);

  return config;
}

const plugin = createRunOncePlugin(withWakeWord, "sophia-wake-word");
plugin.registerWakeWordPackage = registerWakeWordPackage;
plugin.addWakeWordManifest = addWakeWordManifest;
module.exports = plugin;
