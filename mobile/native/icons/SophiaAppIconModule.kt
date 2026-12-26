package com.sophia.messenger.icons

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.drawable.Icon
import android.net.Uri
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

class SophiaAppIconModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "SophiaAppIcon"

  companion object {
    private val ALIASES = mapOf(
      "default" to "com.sophia.messenger.MainActivity",
      "obsidian" to "com.sophia.messenger.MainActivityObsidian",
      "aurora" to "com.sophia.messenger.MainActivityAurora",
      "rose" to "com.sophia.messenger.MainActivityRose",
      "emerald" to "com.sophia.messenger.MainActivityEmerald",
      "gold" to "com.sophia.messenger.MainActivityGold"
    )
    private const val PINNED_SHORTCUT_ID = "sophia-ai-icon"
    private const val ADAPTIVE_SIZE = 432
    /** Adaptive icons are masked by the launcher; keep art inside the central ~72% safe zone. */
    private const val SAFE_FRACTION = 0.72f
  }

  @ReactMethod
  fun getCurrentIcon(promise: Promise) {
    try {
      val pm = reactContext.packageManager
      val pkg = reactContext.packageName
      for ((id, className) in ALIASES) {
        val state = pm.getComponentEnabledSetting(ComponentName(pkg, className))
        if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
          promise.resolve(id)
          return
        }
      }
      promise.resolve("default")
    } catch (e: Exception) {
      promise.resolve("default")
    }
  }

  @ReactMethod
  fun setIcon(iconName: String, promise: Promise) {
    val targetClass = ALIASES[iconName]
    if (targetClass == null) {
      promise.reject("INVALID_ICON", "Unknown app icon variant: $iconName")
      return
    }
    try {
      val pm = reactContext.packageManager
      val pkg = reactContext.packageName
      // Enable the target first so the launcher always has an active entry point.
      pm.setComponentEnabledSetting(
        ComponentName(pkg, targetClass),
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
        PackageManager.DONT_KILL_APP
      )
      for ((id, className) in ALIASES) {
        if (id == iconName) continue
        pm.setComponentEnabledSetting(
          ComponentName(pkg, className),
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          PackageManager.DONT_KILL_APP
        )
      }
      promise.resolve(iconName)
    } catch (e: Exception) {
      promise.reject("ICON_SWITCH_FAILED", e.message ?: "Could not switch app icon", e)
    }
  }

  /**
   * Android only lets an app switch its launcher icon between icons compiled into the APK,
   * so an AI-generated image can never become the launcher icon itself. What Android does
   * allow is a pinned home-screen shortcut with any bitmap. This reports whether the
   * current launcher supports pinning.
   */
  @ReactMethod
  fun isPinShortcutSupported(promise: Promise) {
    try {
      val sm = reactContext.getSystemService(ShortcutManager::class.java)
      promise.resolve(sm != null && sm.isRequestPinShortcutSupported)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /**
   * Asks the launcher to pin a home-screen shortcut that opens Sophia and shows the given
   * image. The launcher shows its own confirmation dialog, so a resolved promise means the
   * request was handed to the launcher, not that the user accepted it.
   */
  @ReactMethod
  fun pinShortcut(imageUri: String, label: String, promise: Promise) {
    try {
      val sm = reactContext.getSystemService(ShortcutManager::class.java)
      if (sm == null || !sm.isRequestPinShortcutSupported) {
        promise.reject("PIN_UNSUPPORTED", "This home screen does not support adding shortcuts.")
        return
      }
      val path = if (imageUri.startsWith("file://")) Uri.parse(imageUri).path ?: imageUri.removePrefix("file://") else imageUri
      val file = File(path)
      if (!file.exists()) {
        promise.reject("PIN_IMAGE_MISSING", "The AI icon image could not be found on this device.")
        return
      }
      val source = decodeSampled(file, ADAPTIVE_SIZE)
      if (source == null) {
        promise.reject("PIN_IMAGE_INVALID", "The AI icon image could not be read.")
        return
      }
      val bitmap = adaptiveBitmap(source)
      if (bitmap !== source) source.recycle()

      val launch = launchIntent()
      if (launch == null) {
        promise.reject("PIN_NO_LAUNCH", "Could not find Sophia's launch screen.")
        return
      }
      val shortLabel = label.trim().ifEmpty { "Sophia" }.take(24)
      val shortcut = ShortcutInfo.Builder(reactContext, PINNED_SHORTCUT_ID)
        .setShortLabel(shortLabel)
        .setLongLabel(shortLabel)
        .setIcon(Icon.createWithAdaptiveBitmap(bitmap))
        .setIntent(launch)
        .build()
      val requested = sm.requestPinShortcut(shortcut, null)
      if (requested) promise.resolve(true) else promise.reject("PIN_REFUSED", "The home screen did not accept the shortcut request.")
    } catch (e: Exception) {
      promise.reject("PIN_FAILED", e.message ?: "Could not add the shortcut.", e)
    }
  }

  /**
   * Launch intent that works whichever launcher-icon alias is currently enabled: the default
   * MainActivity is disabled while an alternate icon is active, so target the enabled one.
   */
  private fun launchIntent(): Intent? {
    val pm = reactContext.packageManager
    val pkg = reactContext.packageName
    var target = ALIASES["default"]!!
    for ((_, className) in ALIASES) {
      if (pm.getComponentEnabledSetting(ComponentName(pkg, className)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
        target = className
        break
      }
    }
    return Intent(Intent.ACTION_MAIN)
      .addCategory(Intent.CATEGORY_LAUNCHER)
      .setComponent(ComponentName(pkg, target))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
  }

  private fun decodeSampled(file: File, target: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= target && bounds.outHeight / (sample * 2) >= target) sample *= 2
    val opts = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    return BitmapFactory.decodeFile(file.absolutePath, opts)
  }

  /** Centre-crops to a square and places it inside the adaptive safe zone over a matching backdrop. */
  private fun adaptiveBitmap(source: Bitmap): Bitmap {
    val out = Bitmap.createBitmap(ADAPTIVE_SIZE, ADAPTIVE_SIZE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    val side = minOf(source.width, source.height)
    val left = (source.width - side) / 2
    val top = (source.height - side) / 2
    val backdrop = averageEdgeColor(source, left, top, side)
    canvas.drawColor(backdrop)
    val inner = (ADAPTIVE_SIZE * SAFE_FRACTION).toInt()
    val offset = (ADAPTIVE_SIZE - inner) / 2
    val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    canvas.drawBitmap(
      source,
      Rect(left, top, left + side, top + side),
      Rect(offset, offset, offset + inner, offset + inner),
      paint,
    )
    return out
  }

  private fun averageEdgeColor(source: Bitmap, left: Int, top: Int, side: Int): Int {
    var r = 0L
    var g = 0L
    var b = 0L
    var n = 0
    val step = maxOf(1, side / 24)
    var i = 0
    while (i < side) {
      val pts = arrayOf(
        Pair(left + i, top),
        Pair(left + i, top + side - 1),
        Pair(left, top + i),
        Pair(left + side - 1, top + i),
      )
      for ((x, y) in pts) {
        val c = source.getPixel(x.coerceIn(0, source.width - 1), y.coerceIn(0, source.height - 1))
        r += Color.red(c)
        g += Color.green(c)
        b += Color.blue(c)
        n++
      }
      i += step
    }
    if (n == 0) return Color.rgb(56, 36, 118)
    return Color.rgb((r / n).toInt(), (g / n).toInt(), (b / n).toInt())
  }
}
