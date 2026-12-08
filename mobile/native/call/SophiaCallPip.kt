package com.sophia.messenger.call

import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Rational
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import java.lang.ref.WeakReference

/**
 * Picture-in-picture for calls. MainActivity forwards its PiP callbacks here (wired by the
 * sophia-call-notifications config plugin) and JS is told through the SophiaCallEvent emitter.
 */
object SophiaCallPip {
  private var context: WeakReference<ReactApplicationContext>? = null
  @Volatile private var autoEnter = false
  @Volatile private var aspectW = 9
  @Volatile private var aspectH = 16
  @Volatile private var callId = ""
  @Volatile private var conversationId = ""
  @Volatile private var muted = false

  fun attach(reactContext: ReactApplicationContext) {
    context = WeakReference(reactContext)
  }

  fun emit(type: String, active: Boolean? = null, action: String? = null, dismissed: Boolean = false) {
    val reactContext = context?.get() ?: return
    try {
      val map = Arguments.createMap()
      map.putString("type", type)
      if (active != null) map.putBoolean("active", active)
      if (action != null) map.putString("action", action)
      map.putBoolean("dismissed", dismissed)
      map.putString("callId", callId)
      reactContext.emitDeviceEvent("SophiaCallEvent", map)
    } catch (_: Throwable) {
      // JS may be reloading; the pending action store still holds hangups.
    }
  }

  fun supported(activity: Activity): Boolean =
    activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

  private fun actions(activity: Activity): List<RemoteAction> {
    val hang = CallForegroundService.broadcast(activity, "hangup", callId, conversationId)
    val mute = CallForegroundService.broadcast(activity, "mute", callId, conversationId)
    return listOf(
      RemoteAction(
        Icon.createWithResource(activity, if (muted) android.R.drawable.ic_lock_silent_mode_off else android.R.drawable.ic_lock_silent_mode),
        if (muted) "Unmute" else "Mute",
        if (muted) "Unmute microphone" else "Mute microphone",
        mute,
      ),
      RemoteAction(
        Icon.createWithResource(activity, android.R.drawable.ic_menu_close_clear_cancel),
        "Hang up",
        "End the call",
        hang,
      ),
    )
  }

  fun params(activity: Activity): PictureInPictureParams {
    val builder = PictureInPictureParams.Builder()
      .setAspectRatio(Rational(aspectW, aspectH))
      .setActions(actions(activity))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setAutoEnterEnabled(autoEnter)
      builder.setSeamlessResizeEnabled(true)
    }
    return builder.build()
  }

  fun configure(activity: Activity?, enabled: Boolean, width: Int, height: Int, call: String, conversation: String, isMuted: Boolean) {
    autoEnter = enabled
    if (width > 0 && height > 0) { aspectW = width; aspectH = height }
    callId = call
    conversationId = conversation
    muted = isMuted
    val target = activity ?: return
    if (!supported(target)) return
    target.runOnUiThread {
      try { target.setPictureInPictureParams(params(target)) } catch (_: Throwable) { }
    }
  }

  fun enter(activity: Activity?): Boolean {
    val target = activity ?: return false
    if (!supported(target)) return false
    return try {
      target.enterPictureInPictureMode(params(target))
    } catch (_: Throwable) {
      false
    }
  }

  /** Called by MainActivity.onPictureInPictureModeChanged. */
  @JvmStatic
  fun onModeChanged(activity: Activity, inPip: Boolean) {
    if (inPip) {
      emit("pip", active = true)
      return
    }
    // Leaving PiP either restores the app (resumed soon) or the window was swiped away (stopped).
    Handler(Looper.getMainLooper()).postDelayed({
      val owner = activity as? LifecycleOwner
      val resumed = owner?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) ?: true
      emit("pip", active = false, dismissed = !resumed || activity.isFinishing)
    }, 350)
  }

  /** Called by MainActivity.onUserLeaveHint: older devices without auto-enter. */
  @JvmStatic
  fun onUserLeaveHint(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return
    if (autoEnter) enter(activity)
  }

  fun clear(activity: Activity?) {
    configure(activity, false, aspectW, aspectH, "", "", false)
  }

  @Suppress("unused")
  private fun pending(activity: Activity, intent: Intent): PendingIntent =
    PendingIntent.getBroadcast(activity, 0, intent, PendingIntent.FLAG_IMMUTABLE)
}
