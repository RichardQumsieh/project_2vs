package com.sophia.messenger.icons

import android.content.ComponentName
import android.content.pm.PackageManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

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
}
