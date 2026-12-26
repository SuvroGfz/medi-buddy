const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withMainApplication,
  withMainActivity,
  withAppBuildGradle,
  withDangerousMod,
  AndroidConfig,
} = require('@expo/config-plugins');

const REMOVED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.RECORD_AUDIO',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

const ALARM_PERMISSIONS = [
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.VIBRATE',
];

const SOUND_FILES = [
  'gentle_chime.wav',
  'steady_pulse.wav',
  'bright_alert.wav',
];

const ALARM_LOCK_SCREEN_KT = `package com.medibuddy.app

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import org.json.JSONArray
import org.json.JSONObject

class AlarmLockScreenModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val PREFS_NAME = "medibuddy_alarm_prefs"
    const val KEY_TONE = "alarm_tone"
    const val KEY_SOUND_ENABLED = "sound_enabled"
    const val KEY_VIBRATION_ENABLED = "vibration_enabled"
    const val KEY_SNOOZE_MINUTES = "snooze_duration_minutes"
    const val KEY_PENDING_ACTIONS = "pending_alarm_actions"
    const val EVENT_HARDWARE_SILENCE = "alarmHardwareSilence"

    @Volatile
    var isInAppAlarmActive: Boolean = false

    @Volatile
    var isInAppAlarmSilenced: Boolean = false

    @Volatile
    private var reactContextRef: ReactApplicationContext? = null

    fun emitHardwareSilence() {
      val ctx = reactContextRef ?: return
      if (!ctx.hasActiveReactInstance()) return
      try {
        ctx
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(EVENT_HARDWARE_SILENCE, null)
      } catch (_: Throwable) {}
    }

    fun appendPendingAction(context: Context, actionObj: JSONObject) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val existingRaw = prefs.getString(KEY_PENDING_ACTIONS, "[]") ?: "[]"
      val arr = try {
        JSONArray(existingRaw)
      } catch (_: Throwable) {
        JSONArray()
      }
      arr.put(actionObj)
      prefs.edit().putString(KEY_PENDING_ACTIONS, arr.toString()).apply()
    }

    fun cancelNativeSnoozeInternal(context: Context, scheduleId: String) {
      if (scheduleId.isBlank()) return
      val requestCode = nativeSnoozeRequestCode(scheduleId)
      val intent = Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_SNOOZE_FIRE
      }
      val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
      } else {
        PendingIntent.FLAG_NO_CREATE
      }
      val pi = PendingIntent.getBroadcast(context, requestCode, intent, flags)
      if (pi != null) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        am?.cancel(pi)
        pi.cancel()
      }
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      nm?.cancel(nativeNotificationId(scheduleId))
    }

    fun nativeSnoozeRequestCode(scheduleId: String): Int =
      (scheduleId.hashCode() and 0x3FFFFFFF) + 10000

    fun nativeNotificationId(scheduleId: String): Int =
      (scheduleId.hashCode() and 0x3FFFFFFF) + 20000
  }

  init {
    reactContextRef = reactContext
  }

  override fun getName(): String = "AlarmLockScreen"

  @ReactMethod
  fun canUseFullScreenIntent(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val nm = reactApplicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        promise.resolve(nm?.canUseFullScreenIntent() ?: true)
      } else {
        promise.resolve(true)
      }
    } catch (_: Throwable) {
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun syncAlarmPreferences(
    tone: String,
    soundEnabled: Boolean,
    vibrationEnabled: Boolean,
    snoozeDurationMinutes: Int
  ) {
    val prefs = reactApplicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs.edit()
      .putString(KEY_TONE, tone)
      .putBoolean(KEY_SOUND_ENABLED, soundEnabled)
      .putBoolean(KEY_VIBRATION_ENABLED, vibrationEnabled)
      .putInt(KEY_SNOOZE_MINUTES, if (snoozeDurationMinutes > 0) snoozeDurationMinutes else 10)
      .apply()
  }

  @ReactMethod
  fun cancelNativeSnooze(scheduleId: String) {
    cancelNativeSnoozeInternal(reactApplicationContext, scheduleId)
  }

  @ReactMethod
  fun consumePendingAlarmActions(promise: Promise) {
    try {
      val prefs = reactApplicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_PENDING_ACTIONS, "[]") ?: "[]"
      prefs.edit().putString(KEY_PENDING_ACTIONS, "[]").apply()
      promise.resolve(raw)
    } catch (_: Throwable) {
      promise.resolve("[]")
    }
  }

  @ReactMethod
  fun setInAppAlarmActive(active: Boolean) {
    isInAppAlarmActive = active
    if (!active) {
      isInAppAlarmSilenced = false
    }
  }

  @ReactMethod
  fun setInAppAlarmSilenced(silenced: Boolean) {
    isInAppAlarmSilenced = silenced
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for NativeEventEmitter compatibility
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for NativeEventEmitter compatibility
  }
}

class AlarmLockScreenPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(AlarmLockScreenModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

const ALARM_SNOOZE_RECEIVER_KT = `package com.medibuddy.app

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONObject

class AlarmSnoozeReceiver : BroadcastReceiver() {

  companion object {
    const val ACTION_SNOOZE_FIRE = "com.medibuddy.app.ACTION_SNOOZE_FIRE"
    const val ACTION_TAKE = "com.medibuddy.app.ACTION_NATIVE_TAKE"
    const val ACTION_SNOOZE = "com.medibuddy.app.ACTION_NATIVE_SNOOZE"
    const val ACTION_SKIP = "com.medibuddy.app.ACTION_NATIVE_SKIP"
    const val EXTRA_AUTO_SNOOZE_COUNT = "autoSnoozeCount"
    const val AUTO_STOP_TIMEOUT_MS = 60_000L
    const val MAX_AUTO_SNOOZES = 5
    private const val SILENT_CHANNEL_ID = "med-alarm-silent"

    private fun readAutoSnoozeCount(source: Intent): Int {
      val asString = source.getStringExtra(EXTRA_AUTO_SNOOZE_COUNT)?.toIntOrNull()
      if (asString != null) return asString.coerceAtLeast(0)
      return source.getIntExtra(EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0)
    }

    fun copyPayloadExtras(target: Intent, source: Intent) {
      target.putExtra("scheduleId", source.getStringExtra("scheduleId") ?: "")
      target.putExtra("medicationId", source.getStringExtra("medicationId") ?: "")
      target.putExtra("medicationName", source.getStringExtra("medicationName") ?: "Medication")
      target.putExtra("dosage", source.getStringExtra("dosage") ?: "")
      target.putExtra("notes", source.getStringExtra("notes") ?: "")
      target.putExtra("scheduledTime", source.getStringExtra("scheduledTime") ?: "")
      target.putExtra("presetName", source.getStringExtra("presetName") ?: "")
      target.putExtra("daysSummary", source.getStringExtra("daysSummary") ?: "")
      target.putExtra("profileId", source.getStringExtra("profileId") ?: "")
      target.putExtra("profileName", source.getStringExtra("profileName") ?: "")
      target.putExtra("profileEmoji", source.getStringExtra("profileEmoji") ?: "")
      target.putExtra("profileAge", source.getStringExtra("profileAge") ?: "")
      target.putExtra(EXTRA_AUTO_SNOOZE_COUNT, readAutoSnoozeCount(source))
    }

    fun ensureSilentChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (nm.getNotificationChannel(SILENT_CHANNEL_ID) != null) return
      val ch = NotificationChannel(
        SILENT_CHANNEL_ID,
        "Medicine Alarms (Silent)",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        setSound(null, null)
        enableVibration(false)
        lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
      }
      nm.createNotificationChannel(ch)
    }

    fun buildAlarmActivityIntent(context: Context, payload: Intent): Intent {
      return Intent(context, AlarmActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
        copyPayloadExtras(this, payload)
        putExtra("isSnooze", "true")
      }
    }

    fun dismissNotificationsForSchedule(context: Context, scheduleId: String) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        for (sbn in nm.activeNotifications) {
          val tag = sbn.tag ?: ""
          val key = sbn.key ?: ""
          if (scheduleId.isBlank() ||
            tag.contains(scheduleId) ||
            key.contains(scheduleId) ||
            sbn.id == AlarmLockScreenModule.nativeNotificationId(scheduleId)
          ) {
            if (sbn.tag != null) {
              nm.cancel(sbn.tag, sbn.id)
            } else {
              nm.cancel(sbn.id)
            }
          }
        }
      } else if (scheduleId.isNotBlank()) {
        nm.cancel(AlarmLockScreenModule.nativeNotificationId(scheduleId))
      }
    }

    fun scheduleNativeSnooze(
      context: Context,
      payload: Intent,
      snoozeMinutes: Int,
      autoSnoozeCount: Int = 0
    ) {
      val scheduleId = payload.getStringExtra("scheduleId") ?: return
      if (scheduleId.isBlank()) return
      val minutes = snoozeMinutes.coerceAtLeast(1)
      val triggerAt = System.currentTimeMillis() + minutes * 60_000L
      val requestCode = AlarmLockScreenModule.nativeSnoozeRequestCode(scheduleId)
      val receiverIntent = Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = ACTION_SNOOZE_FIRE
        copyPayloadExtras(this, payload)
        putExtra(EXTRA_AUTO_SNOOZE_COUNT, autoSnoozeCount.coerceAtLeast(0))
      }
      val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      } else {
        PendingIntent.FLAG_UPDATE_CURRENT
      }
      val pi = PendingIntent.getBroadcast(context, requestCode, receiverIntent, piFlags)
      val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return

      try {
        val showIntent = PendingIntent.getActivity(
          context,
          requestCode + 1,
          buildAlarmActivityIntent(context, receiverIntent),
          piFlags
        )
        am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAt, showIntent), pi)
      } catch (_: SecurityException) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
        } else {
          am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
        }
      }
    }

    private fun buildActionJson(payload: Intent, action: String, snoozeMinutes: Int): JSONObject =
      JSONObject().apply {
        put("action", action)
        put("scheduleId", payload.getStringExtra("scheduleId") ?: "")
        put("medicationId", payload.getStringExtra("medicationId") ?: "")
        put("medicationName", payload.getStringExtra("medicationName") ?: "Medication")
        put("dosage", payload.getStringExtra("dosage") ?: "")
        put("notes", payload.getStringExtra("notes") ?: "")
        put("scheduledTime", payload.getStringExtra("scheduledTime") ?: "")
        put("presetName", payload.getStringExtra("presetName") ?: "")
        put("daysSummary", payload.getStringExtra("daysSummary") ?: "")
        put("profileId", payload.getStringExtra("profileId") ?: "")
        put("profileName", payload.getStringExtra("profileName") ?: "")
        put("profileEmoji", payload.getStringExtra("profileEmoji") ?: "")
        put("profileAge", payload.getStringExtra("profileAge") ?: "")
        put("snoozeMinutes", snoozeMinutes)
        put("autoSnoozeCount", readAutoSnoozeCount(payload))
        put("timestamp", System.currentTimeMillis())
      }
  }

  override fun onReceive(context: Context, intent: Intent) {
    val scheduleId = intent.getStringExtra("scheduleId") ?: return
    val medicationId = intent.getStringExtra("medicationId") ?: ""
    val prefs = context.getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    when (intent.action) {
      ACTION_TAKE -> {
        AlarmLockScreenModule.cancelNativeSnoozeInternal(context, scheduleId)
        dismissNotificationsForSchedule(context, scheduleId)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            context,
            buildActionJson(intent, "taken", snoozeMinutes)
          )
        }
        return
      }
      ACTION_SKIP -> {
        AlarmLockScreenModule.cancelNativeSnoozeInternal(context, scheduleId)
        dismissNotificationsForSchedule(context, scheduleId)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            context,
            buildActionJson(intent, "skipped", snoozeMinutes)
          )
        }
        return
      }
      ACTION_SNOOZE -> {
        dismissNotificationsForSchedule(context, scheduleId)
        scheduleNativeSnooze(context, intent, snoozeMinutes, 0)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            context,
            buildActionJson(intent, "snoozed", snoozeMinutes)
          )
        }
        return
      }
    }

    val autoSnoozeCount = readAutoSnoozeCount(intent)
    val medicationName = intent.getStringExtra("medicationName") ?: "Medication"
    val dosage = intent.getStringExtra("dosage") ?: ""
    val profileName = intent.getStringExtra("profileName") ?: ""
    val profileEmoji = intent.getStringExtra("profileEmoji") ?: ""

    val soundEnabled = prefs.getBoolean(AlarmLockScreenModule.KEY_SOUND_ENABLED, true)
    val tone = prefs.getString(AlarmLockScreenModule.KEY_TONE, "gentle_chime") ?: "gentle_chime"

    val channelId = if (soundEnabled) "med-alarm-$tone" else SILENT_CHANNEL_ID
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(channelId) == null) {
      val ch = NotificationChannel(
        channelId,
        "Medicine Alarms ($tone)",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
        if (soundEnabled) {
          val rawId = context.resources.getIdentifier(tone, "raw", context.packageName)
          if (rawId != 0) {
            val uri = Uri.parse("android.resource://" + context.packageName + "/" + rawId)
            val attrs = AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_ALARM)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
            setSound(uri, attrs)
          }
          enableVibration(true)
        } else {
          setSound(null, null)
        }
      }
      nm.createNotificationChannel(ch)
    }

    val alarmIntent = buildAlarmActivityIntent(context, intent)
    val notifId = AlarmLockScreenModule.nativeNotificationId(scheduleId)
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val alarmPi = PendingIntent.getActivity(context, notifId, alarmIntent, piFlags)

    val takePi = PendingIntent.getBroadcast(
      context,
      notifId + 1,
      Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = ACTION_TAKE
        copyPayloadExtras(this, intent)
      },
      piFlags
    )
    val snoozePi = PendingIntent.getBroadcast(
      context,
      notifId + 2,
      Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = ACTION_SNOOZE
        copyPayloadExtras(this, intent)
      },
      piFlags
    )
    val skipPi = PendingIntent.getBroadcast(
      context,
      notifId + 3,
      Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = ACTION_SKIP
        copyPayloadExtras(this, intent)
      },
      piFlags
    )

    val prefix = if (profileName.isNotBlank()) {
      (if (profileEmoji.isNotBlank()) "$profileEmoji " else "") + "$profileName: "
    } else {
      ""
    }
    val title = if (autoSnoozeCount > 0) {
      "💊 \${prefix}Auto-Snoozed ($autoSnoozeCount/$MAX_AUTO_SNOOZES)"
    } else {
      "💊 \${prefix}Snoozed Reminder"
    }
    val body = if (dosage.isNotBlank()) {
      if (autoSnoozeCount > 0) "$medicationName ($dosage) — auto-snoozed ($autoSnoozeCount/$MAX_AUTO_SNOOZES)"
      else "$medicationName ($dosage) — snoozed"
    } else {
      if (autoSnoozeCount > 0) "$medicationName — auto-snoozed ($autoSnoozeCount/$MAX_AUTO_SNOOZES)"
      else "$medicationName — snoozed"
    }

    val iconRes = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      .takeIf { it != 0 } ?: context.applicationInfo.icon

    val notification = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(iconRes)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(alarmPi)
      .setFullScreenIntent(alarmPi, true)
      .addAction(0, "Take Now", takePi)
      .addAction(0, "Snooze \${snoozeMinutes}m", snoozePi)
      .addAction(0, "Skip", skipPi)
      .build()

    nm.notify(notifId, notification)
  }
}
`;

const ALARM_ACTIVITY_KT = `package com.medibuddy.app

import android.app.Activity
import android.app.KeyguardManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import androidx.core.app.NotificationCompat
import org.json.JSONObject

class AlarmActivity : Activity() {

  private var mediaPlayer: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var isRinging: Boolean = false
  private var hadScreenOn: Boolean = false
  private var resumedAtMs: Long = 0L
  private var screenOffReceiverRegistered: Boolean = false

  private var scheduleId: String = ""
  private var medicationId: String = ""
  private var medicationName: String = "Medication"
  private var dosage: String = ""
  private var notes: String = ""
  private var scheduledTime: String = ""
  private var presetName: String = ""
  private var daysSummary: String = ""
  private var profileId: String = ""
  private var profileName: String = ""
  private var profileEmoji: String = ""
  private var profileAge: String = ""
  private var isSnooze: Boolean = false
  private var snoozeMinutes: Int = 10
  private var autoSnoozeCount: Int = 0

  private val autoStopHandler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable {
    if (isRinging) {
      handleAutoTimeout()
    }
  }

  private lateinit var silencedBanner: TextView

  private val screenOffReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF) {
        val elapsed = System.currentTimeMillis() - resumedAtMs
        if (hadScreenOn && elapsed > 600L && isRinging) {
          silenceAlarm()
          postSilentReminderNotification()
        }
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableLockScreenFlags()
    super.onCreate(savedInstanceState)
    setContentView(R.layout.activity_alarm)

    val root = findViewById<View>(R.id.alarmRoot)
    root.setOnApplyWindowInsetsListener { v, insets ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bars = insets.getInsets(WindowInsets.Type.systemBars())
        v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      } else {
        @Suppress("DEPRECATION")
        v.setPadding(
          insets.systemWindowInsetLeft,
          insets.systemWindowInsetTop,
          insets.systemWindowInsetRight,
          insets.systemWindowInsetBottom
        )
      }
      insets
    }

    val prefs = getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    silencedBanner = findViewById(R.id.alarmSilencedBanner)

    extractPayload(intent)
    bindUI()
    dismissActiveNotificationsForSchedule()
    startAlarmFeedback()
    registerScreenOffReceiver()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    extractPayload(intent)
    bindUI()
    dismissActiveNotificationsForSchedule()
    silencedBanner.visibility = View.GONE
    startAlarmFeedback()
  }

  override fun onResume() {
    super.onResume()
    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
    if (pm?.isInteractive == true) {
      hadScreenOn = true
    }
    resumedAtMs = System.currentTimeMillis()
  }

  override fun onDestroy() {
    stopAlarmFeedback()
    unregisterScreenOffReceiver()
    super.onDestroy()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_DOWN && isRinging) {
      when (event.keyCode) {
        KeyEvent.KEYCODE_VOLUME_UP,
        KeyEvent.KEYCODE_VOLUME_DOWN,
        KeyEvent.KEYCODE_VOLUME_MUTE -> {
          silenceAlarm()
          return true
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun enableLockScreenFlags() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      )
    }
  }

  private fun extractPayload(srcIntent: Intent?) {
    val notifBundle = srcIntent?.getBundleExtra("notification")
    val dataBundle = notifBundle?.getBundle("data")

    fun read(key: String, fallback: String = ""): String {
      val fromData = dataBundle?.getString(key)
      if (!fromData.isNullOrBlank()) return fromData
      val fromIntent = srcIntent?.getStringExtra(key)
      if (!fromIntent.isNullOrBlank()) return fromIntent
      return fallback
    }

    scheduleId = read("scheduleId")
    medicationId = read("medicationId")
    medicationName = read("medicationName", "Medication")
    dosage = read("dosage")
    notes = read("notes")
    scheduledTime = read("scheduledTime")
    presetName = read("presetName")
    daysSummary = read("daysSummary")
    profileId = read("profileId")
    profileName = read("profileName")
    profileEmoji = read("profileEmoji")
    profileAge = read("profileAge")
    isSnooze = read("isSnooze") == "true"
    autoSnoozeCount = dataBundle?.getString(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT)?.toIntOrNull()
      ?: srcIntent?.getStringExtra(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT)?.toIntOrNull()
      ?: srcIntent?.getIntExtra(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, 0)
      ?: 0

    // Fallback to activeNotifications if intent lacked data
    if (scheduleId.isBlank() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      val active = nm?.activeNotifications?.firstOrNull {
        val extras = it.notification.extras
        extras != null && !extras.getString("scheduleId").isNullOrBlank()
      }
      val extras = active?.notification?.extras
      if (extras != null) {
        scheduleId = extras.getString("scheduleId") ?: ""
        medicationId = extras.getString("medicationId") ?: ""
        medicationName = extras.getString("medicationName") ?: "Medication"
        dosage = extras.getString("dosage") ?: ""
        notes = extras.getString("notes") ?: ""
        scheduledTime = extras.getString("scheduledTime") ?: ""
        presetName = extras.getString("presetName") ?: ""
        daysSummary = extras.getString("daysSummary") ?: ""
        profileId = extras.getString("profileId") ?: ""
        profileName = extras.getString("profileName") ?: ""
        profileEmoji = extras.getString("profileEmoji") ?: ""
        profileAge = extras.getString("profileAge") ?: ""
        isSnooze = extras.getString("isSnooze") == "true"
        autoSnoozeCount = extras.getString(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT)?.toIntOrNull()
          ?: extras.getInt(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, 0)
      }
    }
    autoSnoozeCount = autoSnoozeCount.coerceAtLeast(0)
  }

  private fun formatTime12h(hhmm: String): String {
    if (!hhmm.contains(":")) return hhmm
    val parts = hhmm.split(":")
    val hour = parts.getOrNull(0)?.toIntOrNull() ?: return hhmm
    val min = parts.getOrNull(1)?.toIntOrNull() ?: return hhmm
    val ampm = if (hour >= 12) "PM" else "AM"
    val h12 = when {
      hour == 0 -> 12
      hour > 12 -> hour - 12
      else -> hour
    }
    return String.format("%d:%02d %s", h12, min, ampm)
  }

  private fun bindUI() {
    val statusBadge = findViewById<TextView>(R.id.alarmStatusBadge)
    val headline = findViewById<TextView>(R.id.alarmHeadline)
    val patientSection = findViewById<View>(R.id.alarmPatientSection)
    val patientText = findViewById<TextView>(R.id.alarmPatientText)
    val medNameView = findViewById<TextView>(R.id.alarmMedName)
    val medDosageView = findViewById<TextView>(R.id.alarmMedDosage)
    val notesBox = findViewById<View>(R.id.alarmNotesBox)
    val notesText = findViewById<TextView>(R.id.alarmNotesText)
    val presetView = findViewById<TextView>(R.id.alarmPresetLabel)
    val daysView = findViewById<TextView>(R.id.alarmDaysLabel)
    val timeView = findViewById<TextView>(R.id.alarmTimeLabel)
    val takeBtn = findViewById<Button>(R.id.alarmTakeBtn)
    val snoozeBtn = findViewById<Button>(R.id.alarmSnoozeBtn)
    val detailsLink = findViewById<TextView>(R.id.alarmDetailsLink)

    if (isSnooze && autoSnoozeCount > 0) {
      statusBadge.text = "💤  AUTO-SNOOZE $autoSnoozeCount/\${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES}"
      statusBadge.visibility = View.VISIBLE
      headline.text = "Snoozed Medicine Alarm"
    } else if (isSnooze) {
      statusBadge.text = "💤  SNOOZED REMINDER"
      statusBadge.visibility = View.VISIBLE
      headline.text = "Snoozed Medicine Alarm"
    } else {
      statusBadge.text = "⏰  SCHEDULED ALARM"
      statusBadge.visibility = View.VISIBLE
      headline.text = "Time for your medicine!"
    }

    val patientParts = mutableListOf<String>()
    if (profileName.isNotBlank()) {
      val label = if (profileEmoji.isNotBlank()) "$profileEmoji $profileName" else profileName
      patientParts.add(label)
    }
    if (profileAge.isNotBlank() && profileAge != "0") {
      patientParts.add("Age $profileAge")
    }

    if (patientParts.isNotEmpty()) {
      patientText.text = patientParts.joinToString("  •  ")
      patientSection.visibility = View.VISIBLE
    } else {
      patientSection.visibility = View.GONE
    }

    medNameView.text = medicationName

    if (dosage.isNotBlank()) {
      medDosageView.text = "Dosage: $dosage"
      medDosageView.visibility = View.VISIBLE
    } else {
      medDosageView.visibility = View.GONE
    }

    if (notes.isNotBlank()) {
      notesText.text = notes
      notesBox.visibility = View.VISIBLE
    } else {
      notesBox.visibility = View.GONE
    }

    if (presetName.isNotBlank()) {
      presetView.text = presetName
      presetView.visibility = View.VISIBLE
    } else {
      presetView.visibility = View.GONE
    }

    if (daysSummary.isNotBlank()) {
      daysView.text = daysSummary
      daysView.visibility = View.VISIBLE
    } else {
      daysView.visibility = View.GONE
    }

    if (scheduledTime.isNotBlank()) {
      timeView.text = formatTime12h(scheduledTime)
      timeView.visibility = View.VISIBLE
    } else {
      timeView.visibility = View.GONE
    }

    snoozeBtn.text = "⏰  Snooze \${snoozeMinutes}m"

    takeBtn.setOnClickListener { handleTake() }
    snoozeBtn.setOnClickListener { handleSnooze() }

    if (medicationId.isNotBlank() && medicationId != "test-med") {
      detailsLink.visibility = View.VISIBLE
      detailsLink.setOnClickListener { handleViewDetails() }
    } else {
      detailsLink.visibility = View.GONE
    }
  }

  private fun dismissActiveNotificationsForSchedule() {
    AlarmSnoozeReceiver.dismissNotificationsForSchedule(this, scheduleId)
  }

  private fun postSilentReminderNotification() {
    if (scheduleId.isBlank()) return
    AlarmSnoozeReceiver.ensureSilentChannel(this)
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val openIntent = Intent(this, AlarmActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      putExtra("scheduleId", scheduleId)
      putExtra("medicationId", medicationId)
      putExtra("medicationName", medicationName)
      putExtra("dosage", dosage)
      putExtra("notes", notes)
      putExtra("scheduledTime", scheduledTime)
      putExtra("presetName", presetName)
      putExtra("daysSummary", daysSummary)
      putExtra("profileId", profileId)
      putExtra("profileName", profileName)
      putExtra("profileEmoji", profileEmoji)
      putExtra("profileAge", profileAge)
      putExtra("isSnooze", if (isSnooze) "true" else "false")
    }
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val pi = PendingIntent.getActivity(
      this,
      AlarmLockScreenModule.nativeNotificationId(scheduleId),
      openIntent,
      piFlags
    )
    val iconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
      .takeIf { it != 0 } ?: applicationInfo.icon
    val prefix = if (profileName.isNotBlank()) {
      (if (profileEmoji.isNotBlank()) "$profileEmoji " else "") + "$profileName: "
    } else {
      ""
    }
    val notification = NotificationCompat.Builder(this, "med-alarm-silent")
      .setSmallIcon(iconRes)
      .setContentTitle("💊 \${prefix}Alarm Silenced")
      .setContentText(if (dosage.isNotBlank()) "$medicationName ($dosage) — tap to take or snooze" else "$medicationName — tap to take or snooze")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setContentIntent(pi)
      .build()
    nm.notify(AlarmLockScreenModule.nativeNotificationId(scheduleId), notification)
  }

  private fun startAlarmFeedback() {
    stopAlarmFeedback()
    isRinging = true

    // Keep the screen awake ONLY during the bounded 60-second ringing window
    // so a 15s/30s system display timeout does not cut off the alarm before
    // the auto-snooze timer fires; cleared immediately in stopAlarmFeedback().
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    autoStopHandler.postDelayed(autoStopRunnable, AlarmSnoozeReceiver.AUTO_STOP_TIMEOUT_MS)

    val prefs = getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val soundEnabled = prefs.getBoolean(AlarmLockScreenModule.KEY_SOUND_ENABLED, true)
    val vibrationEnabled = prefs.getBoolean(AlarmLockScreenModule.KEY_VIBRATION_ENABLED, true)
    val tone = prefs.getString(AlarmLockScreenModule.KEY_TONE, "gentle_chime") ?: "gentle_chime"

    if (soundEnabled) {
      try {
        val rawId = resources.getIdentifier(tone, "raw", packageName)
          .takeIf { it != 0 } ?: resources.getIdentifier("gentle_chime", "raw", packageName)
        if (rawId != 0) {
          val uri = Uri.parse("android.resource://$packageName/$rawId")
          val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
          mediaPlayer = MediaPlayer().apply {
            setAudioAttributes(attrs)
            setDataSource(this@AlarmActivity, uri)
            isLooping = true
            prepare()
            start()
          }
        }
      } catch (_: Throwable) {}
    }

    if (vibrationEnabled) {
      try {
        val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
          vm?.defaultVibrator
        } else {
          @Suppress("DEPRECATION")
          getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        vibrator = vib
        val pattern = longArrayOf(0, 500, 300, 500, 800)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vib?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
          @Suppress("DEPRECATION")
          vib?.vibrate(pattern, 0)
        }
      } catch (_: Throwable) {}
    }
  }

  private fun silenceAlarm() {
    stopAlarmFeedback()
    silencedBanner.visibility = View.VISIBLE
  }

  private fun stopAlarmFeedback() {
    isRinging = false
    autoStopHandler.removeCallbacks(autoStopRunnable)
    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    try {
      mediaPlayer?.let {
        if (it.isPlaying) it.stop()
        it.release()
      }
    } catch (_: Throwable) {}
    mediaPlayer = null
    try {
      vibrator?.cancel()
    } catch (_: Throwable) {}
    vibrator = null
  }

  private fun handleTake() {
    stopAlarmFeedback()
    dismissActiveNotificationsForSchedule()
    if (scheduleId.isNotBlank()) {
      AlarmLockScreenModule.cancelNativeSnoozeInternal(this, scheduleId)
      if (medicationId.isNotBlank() && medicationId != "test-med") {
        AlarmLockScreenModule.appendPendingAction(
          this,
          buildActionJson("taken")
        )
      }
    }
    finish()
  }

  private fun handleSnooze() {
    stopAlarmFeedback()
    dismissActiveNotificationsForSchedule()
    if (scheduleId.isNotBlank()) {
      scheduleNativeSnooze(0)
      if (medicationId.isNotBlank() && medicationId != "test-med") {
        AlarmLockScreenModule.appendPendingAction(
          this,
          buildActionJson("snoozed", 0)
        )
      }
    }
    finish()
  }

  private fun handleAutoTimeout() {
    stopAlarmFeedback()
    dismissActiveNotificationsForSchedule()
    if (scheduleId.isNotBlank()) {
      if (autoSnoozeCount < AlarmSnoozeReceiver.MAX_AUTO_SNOOZES) {
        val nextCount = autoSnoozeCount + 1
        scheduleNativeSnooze(nextCount)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            this,
            buildActionJson("snoozed", nextCount)
          )
        }
        val label = if (dosage.isNotBlank()) "$medicationName ($dosage)" else medicationName
        postStatusNotification(
          title = "💤 \${profilePrefix()}Auto-Snoozed ($nextCount/\${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES})",
          body = "$label — next reminder in \${snoozeMinutes}m",
          count = nextCount
        )
      } else {
        AlarmLockScreenModule.cancelNativeSnoozeInternal(this, scheduleId)
        val label = if (dosage.isNotBlank()) "$medicationName ($dosage)" else medicationName
        postStatusNotification(
          title = "⏰ \${profilePrefix()}Missed Medicine",
          body = "$label — unanswered after \${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES} auto-snoozes",
          count = autoSnoozeCount
        )
      }
    }
    finish()
  }

  private fun profilePrefix(): String =
    if (profileName.isNotBlank()) {
      (if (profileEmoji.isNotBlank()) "$profileEmoji " else "") + "$profileName: "
    } else {
      ""
    }

  private fun buildPayloadIntent(count: Int = autoSnoozeCount): Intent = Intent().apply {
    putExtra("scheduleId", scheduleId)
    putExtra("medicationId", medicationId)
    putExtra("medicationName", medicationName)
    putExtra("dosage", dosage)
    putExtra("notes", notes)
    putExtra("scheduledTime", scheduledTime)
    putExtra("presetName", presetName)
    putExtra("daysSummary", daysSummary)
    putExtra("profileId", profileId)
    putExtra("profileName", profileName)
    putExtra("profileEmoji", profileEmoji)
    putExtra("profileAge", profileAge)
    putExtra(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, count)
  }

  private fun scheduleNativeSnooze(nextAutoSnoozeCount: Int = 0) {
    AlarmSnoozeReceiver.scheduleNativeSnooze(
      this,
      buildPayloadIntent(nextAutoSnoozeCount),
      snoozeMinutes,
      nextAutoSnoozeCount
    )
  }

  private fun postStatusNotification(title: String, body: String, count: Int) {
    if (scheduleId.isBlank()) return
    AlarmSnoozeReceiver.ensureSilentChannel(this)
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val payload = buildPayloadIntent(count)
    val notifId = AlarmLockScreenModule.nativeNotificationId(scheduleId)
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val openIntent = Intent(this, AlarmActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      AlarmSnoozeReceiver.copyPayloadExtras(this, payload)
      putExtra("isSnooze", "true")
    }
    val openPi = PendingIntent.getActivity(this, notifId, openIntent, piFlags)
    val takePi = PendingIntent.getBroadcast(
      this,
      notifId + 1,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_TAKE
        AlarmSnoozeReceiver.copyPayloadExtras(this, payload)
      },
      piFlags
    )
    val skipPi = PendingIntent.getBroadcast(
      this,
      notifId + 3,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_SKIP
        AlarmSnoozeReceiver.copyPayloadExtras(this, payload)
      },
      piFlags
    )
    val iconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
      .takeIf { it != 0 } ?: applicationInfo.icon
    val notification = NotificationCompat.Builder(this, "med-alarm-silent")
      .setSmallIcon(iconRes)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setContentIntent(openPi)
      .addAction(0, "Take Now", takePi)
      .addAction(0, "Skip", skipPi)
      .build()
    nm.notify(notifId, notification)
  }

  private fun handleViewDetails() {
    stopAlarmFeedback()
    dismissActiveNotificationsForSchedule()

    val openDetails = {
      val uri = Uri.parse("medibuddy://medication/$medicationId")
      val intent = Intent(Intent.ACTION_VIEW, uri).apply {
        setPackage(packageName)
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      startActivity(intent)
      finish()
    }

    val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && km?.isKeyguardLocked == true) {
      km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() {
          openDetails()
        }
        override fun onDismissCancelled() {
          finish()
        }
      })
    } else {
      openDetails()
    }
  }

  private fun buildActionJson(action: String, count: Int = autoSnoozeCount): JSONObject = JSONObject().apply {
    put("action", action)
    put("scheduleId", scheduleId)
    put("medicationId", medicationId)
    put("medicationName", medicationName)
    put("dosage", dosage)
    put("notes", notes)
    put("scheduledTime", scheduledTime)
    put("presetName", presetName)
    put("daysSummary", daysSummary)
    put("profileId", profileId)
    put("profileName", profileName)
    put("profileEmoji", profileEmoji)
    put("profileAge", profileAge)
    put("snoozeMinutes", snoozeMinutes)
    put("autoSnoozeCount", count)
    put("timestamp", System.currentTimeMillis())
  }

  private fun registerScreenOffReceiver() {
    if (screenOffReceiverRegistered) return
    val filter = IntentFilter(Intent.ACTION_SCREEN_OFF)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      registerReceiver(screenOffReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      registerReceiver(screenOffReceiver, filter)
    }
    screenOffReceiverRegistered = true
  }

  private fun unregisterScreenOffReceiver() {
    if (!screenOffReceiverRegistered) return
    try {
      unregisterReceiver(screenOffReceiver)
    } catch (_: Throwable) {}
    screenOffReceiverRegistered = false
  }
}
`;

const DRAWABLES = {
  'alarm_card_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#22FFFFFF" />
  <corners android:radius="20dp" />
  <stroke android:width="1dp" android:color="#33FFFFFF" />
</shape>`,
  'alarm_badge_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#337ED9A6" />
  <corners android:radius="999dp" />
</shape>`,
  'alarm_icon_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="oval">
  <solid android:color="#337ED9A6" />
</shape>`,
  'alarm_notes_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#26000000" />
  <corners android:radius="12dp" />
  <stroke android:width="1dp" android:color="#337ED9A6" />
</shape>`,
  'alarm_silenced_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#33F59E0B" />
  <corners android:radius="12dp" />
  <stroke android:width="1dp" android:color="#88F59E0B" />
</shape>`,
  'alarm_btn_take_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#2E7D32" />
  <corners android:radius="14dp" />
</shape>`,
  'alarm_btn_snooze_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#1AFFFFFF" />
  <corners android:radius="14dp" />
  <stroke android:width="1.5dp" android:color="#FFFFFFFF" />
</shape>`,
};

const ACTIVITY_ALARM_XML = `<?xml version="1.0" encoding="utf-8"?>
<ScrollView xmlns:android="http://schemas.android.com/apk/res/android"
  android:id="@+id/alarmRoot"
  android:layout_width="match_parent"
  android:layout_height="match_parent"
  android:background="#0F3D3E"
  android:fillViewport="true">

  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="vertical"
    android:gravity="center_horizontal"
    android:paddingStart="24dp"
    android:paddingEnd="24dp"
    android:paddingTop="28dp"
    android:paddingBottom="28dp">

    <!-- Status pill -->
    <TextView
      android:id="@+id/alarmStatusBadge"
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:background="@drawable/alarm_badge_bg"
      android:paddingStart="14dp"
      android:paddingEnd="14dp"
      android:paddingTop="6dp"
      android:paddingBottom="6dp"
      android:text="⏰  SCHEDULED ALARM"
      android:textColor="#7ED9A6"
      android:textSize="12sp"
      android:textStyle="bold"
      android:letterSpacing="0.06"
      android:layout_marginBottom="20dp" />

    <!-- Pill icon -->
    <FrameLayout
      android:layout_width="88dp"
      android:layout_height="88dp"
      android:background="@drawable/alarm_icon_bg"
      android:layout_marginBottom="16dp">
      <TextView
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_gravity="center"
        android:text="💊"
        android:textSize="42sp" />
    </FrameLayout>

    <!-- Headline -->
    <TextView
      android:id="@+id/alarmHeadline"
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:text="Time for your medicine!"
      android:textColor="#FFFFFF"
      android:textSize="24sp"
      android:textStyle="bold"
      android:gravity="center"
      android:layout_marginBottom="20dp" />

    <!-- Patient & Medication Info Card -->
    <LinearLayout
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:orientation="vertical"
      android:gravity="center_horizontal"
      android:background="@drawable/alarm_card_bg"
      android:padding="22dp"
      android:layout_marginBottom="20dp">

      <!-- Patient Section -->
      <LinearLayout
        android:id="@+id/alarmPatientSection"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:gravity="center_horizontal"
        android:background="@drawable/alarm_badge_bg"
        android:paddingStart="16dp"
        android:paddingEnd="16dp"
        android:paddingTop="8dp"
        android:paddingBottom="8dp"
        android:layout_marginBottom="16dp">

        <TextView
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:text="PATIENT"
          android:textColor="#B0FFFFFF"
          android:textSize="10sp"
          android:textStyle="bold"
          android:letterSpacing="0.08" />

        <TextView
          android:id="@+id/alarmPatientText"
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:textColor="#7ED9A6"
          android:textSize="16sp"
          android:textStyle="bold"
          android:gravity="center"
          android:layout_marginTop="2dp" />
      </LinearLayout>

      <!-- Medication Name -->
      <TextView
        android:id="@+id/alarmMedName"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="Medication"
        android:textColor="#FFFFFF"
        android:textSize="28sp"
        android:textStyle="bold"
        android:gravity="center" />

      <!-- Dosage -->
      <TextView
        android:id="@+id/alarmMedDosage"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:textColor="#7ED9A6"
        android:textSize="19sp"
        android:textStyle="bold"
        android:gravity="center"
        android:layout_marginTop="6dp" />

      <!-- Notes / Instructions -->
      <LinearLayout
        android:id="@+id/alarmNotesBox"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="@drawable/alarm_notes_bg"
        android:padding="12dp"
        android:layout_marginTop="14dp"
        android:visibility="gone">

        <TextView
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:text="📋  INSTRUCTIONS / NOTES"
          android:textColor="#B07ED9A6"
          android:textSize="11sp"
          android:textStyle="bold"
          android:letterSpacing="0.06"
          android:layout_marginBottom="4dp" />

        <TextView
          android:id="@+id/alarmNotesText"
          android:layout_width="match_parent"
          android:layout_height="wrap_content"
          android:textColor="#EEFFFFFF"
          android:textSize="15sp"
          android:lineSpacingExtra="2dp" />
      </LinearLayout>

      <!-- Divider -->
      <View
        android:layout_width="match_parent"
        android:layout_height="1dp"
        android:background="#26FFFFFF"
        android:layout_marginTop="16dp"
        android:layout_marginBottom="14dp" />

      <!-- Schedule Info -->
      <TextView
        android:id="@+id/alarmPresetLabel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:textColor="#CCFFFFFF"
        android:textSize="16sp"
        android:textStyle="bold" />

      <TextView
        android:id="@+id/alarmTimeLabel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:textColor="#7ED9A6"
        android:textSize="36sp"
        android:textStyle="bold"
        android:layout_marginTop="4dp" />

      <TextView
        android:id="@+id/alarmDaysLabel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:textColor="#AAFFFFFF"
        android:textSize="13sp"
        android:layout_marginTop="4dp" />
    </LinearLayout>

    <!-- Silenced Banner -->
    <TextView
      android:id="@+id/alarmSilencedBanner"
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:background="@drawable/alarm_silenced_bg"
      android:padding="12dp"
      android:text="🔇  Alarm silenced — tap Take or Snooze"
      android:textColor="#FCD34D"
      android:textSize="14sp"
      android:textStyle="bold"
      android:gravity="center"
      android:layout_marginBottom="16dp"
      android:visibility="gone" />

    <!-- Action Buttons -->
    <Button
      android:id="@+id/alarmTakeBtn"
      android:layout_width="match_parent"
      android:layout_height="58dp"
      android:background="@drawable/alarm_btn_take_bg"
      android:text="✅  Take Medicine"
      android:textAllCaps="false"
      android:textColor="#FFFFFF"
      android:textSize="18sp"
      android:textStyle="bold"
      android:layout_marginBottom="12dp" />

    <Button
      android:id="@+id/alarmSnoozeBtn"
      android:layout_width="match_parent"
      android:layout_height="56dp"
      android:background="@drawable/alarm_btn_snooze_bg"
      android:text="⏰  Snooze 10m"
      android:textAllCaps="false"
      android:textColor="#FFFFFF"
      android:textSize="17sp"
      android:textStyle="bold"
      android:layout_marginBottom="16dp" />

    <TextView
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:text="Press Volume or Power to silence the alarm"
      android:textColor="#88FFFFFF"
      android:textSize="12sp"
      android:gravity="center" />

    <TextView
      android:id="@+id/alarmDetailsLink"
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:text="View Medicine Details →"
      android:textColor="#7ED9A6"
      android:textSize="14sp"
      android:textStyle="bold"
      android:padding="12dp"
      android:layout_marginTop="8dp" />
  </LinearLayout>
</ScrollView>
`;

/**
 * Configures Android manifest permissions (deduplicated), a dedicated lock-screen-only
 * AlarmActivity for true USE_FULL_SCREEN_INTENT delivery, native USAGE_ALARM playback,
 * Volume/Power silencing, AlarmSnoozeReceiver, AlarmLockScreenModule, and bundled WAV tones.
 */
function withAlarmSupport(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults;

    for (const permission of ALARM_PERMISSIONS) {
      AndroidConfig.Permissions.addPermission(manifest, permission);
    }

    // Deduplicate <uses-permission> entries and strip unused high-risk permissions
    manifest.manifest.$ = manifest.manifest.$ || {};
    if (!manifest.manifest.$['xmlns:tools']) {
      manifest.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    const removedSet = new Set(REMOVED_PERMISSIONS);
    const existingPerms = Array.isArray(manifest.manifest['uses-permission'])
      ? manifest.manifest['uses-permission']
      : [];
    const seen = new Set();
    const cleanedPerms = existingPerms.filter((entry) => {
      const name = entry.$?.['android:name'];
      if (!name || removedSet.has(name) || seen.has(name)) return false;
      seen.add(name);
      return true;
    });
    for (const perm of REMOVED_PERMISSIONS) {
      cleanedPerms.push({
        $: {
          'android:name': perm,
          'tools:node': 'remove',
        },
      });
    }
    manifest.manifest['uses-permission'] = cleanedPerms;

    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const activities = mainApp.activity || [];
    const mainActivity = activities.find(
      (a) =>
        a.$?.['android:name'] === '.MainActivity' ||
        a.$?.['android:name']?.endsWith('.MainActivity')
    );

    // MainActivity stays strictly behind the lock screen at all times
    if (mainActivity && mainActivity.$) {
      delete mainActivity.$['android:showWhenLocked'];
      delete mainActivity.$['android:turnScreenOn'];
    }

    // Register dedicated lock-screen-only AlarmActivity
    const existingAlarmActivity = activities.find(
      (a) =>
        a.$?.['android:name'] === '.AlarmActivity' ||
        a.$?.['android:name']?.endsWith('.AlarmActivity')
    );
    const alarmActivityEntry = {
      $: {
        'android:name': '.AlarmActivity',
        'android:exported': 'false',
        'android:showWhenLocked': 'true',
        'android:turnScreenOn': 'true',
        'android:excludeFromRecents': 'true',
        'android:launchMode': 'singleInstance',
        'android:taskAffinity': '',
        'android:screenOrientation': 'portrait',
        'android:theme': '@android:style/Theme.DeviceDefault.NoActionBar',
      },
    };
    if (existingAlarmActivity) {
      existingAlarmActivity.$ = alarmActivityEntry.$;
    } else {
      activities.push(alarmActivityEntry);
      mainApp.activity = activities;
    }

    // Register AlarmSnoozeReceiver
    const receivers = mainApp.receiver || [];
    const existingReceiver = receivers.find(
      (r) =>
        r.$?.['android:name'] === '.AlarmSnoozeReceiver' ||
        r.$?.['android:name']?.endsWith('.AlarmSnoozeReceiver')
    );
    const receiverEntry = {
      $: {
        'android:name': '.AlarmSnoozeReceiver',
        'android:exported': 'false',
      },
    };
    if (existingReceiver) {
      existingReceiver.$ = receiverEntry.$;
    } else {
      receivers.push(receiverEntry);
      mainApp.receiver = receivers;
    }

    return mod;
  });

  config = withMainApplication(config, (mod) => {
    if (!mod.modResults.contents.includes('AlarmLockScreenPackage()')) {
      mod.modResults.contents = mod.modResults.contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n          add(AlarmLockScreenPackage())'
      );
    }
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    let src = mod.modResults.contents;

    // Remove legacy MainActivity lock-screen hack if present
    src = src.replace(/\s*AlarmLockScreenModule\.handleLaunchWhileLocked\(this\)\n?/g, '\n');

    const importsToAdd = [
      'import android.content.BroadcastReceiver',
      'import android.content.Context',
      'import android.content.Intent',
      'import android.content.IntentFilter',
      'import android.view.KeyEvent',
      'import androidx.core.view.WindowCompat',
      'import androidx.core.view.WindowInsetsCompat',
      'import androidx.core.view.WindowInsetsControllerCompat',
    ];
    for (const imp of importsToAdd) {
      if (!src.includes(imp)) {
        src = src.replace('import android.os.Bundle', `${imp}\nimport android.os.Bundle`);
      }
    }

    if (!src.includes('alarmScreenOffReceiver')) {
      src = src.replace(
        'override fun getMainComponentName(): String = "main"',
        `private var alarmScreenOffRegistered = false
  private val alarmScreenOffReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF &&
        AlarmLockScreenModule.isInAppAlarmActive &&
        !AlarmLockScreenModule.isInAppAlarmSilenced
      ) {
        AlarmLockScreenModule.isInAppAlarmSilenced = true
        AlarmLockScreenModule.emitHardwareSilence()
      }
    }
  }

  private fun hideSystemNavigationBar() {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    controller.hide(WindowInsetsCompat.Type.navigationBars())
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      hideSystemNavigationBar()
    }
  }

  override fun onResume() {
    super.onResume()
    hideSystemNavigationBar()
    if (!alarmScreenOffRegistered) {
      val filter = IntentFilter(Intent.ACTION_SCREEN_OFF)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        registerReceiver(alarmScreenOffReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        registerReceiver(alarmScreenOffReceiver, filter)
      }
      alarmScreenOffRegistered = true
    }
  }

  override fun onPause() {
    if (alarmScreenOffRegistered) {
      try {
        unregisterReceiver(alarmScreenOffReceiver)
      } catch (_: Throwable) {}
      alarmScreenOffRegistered = false
    }
    super.onPause()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_DOWN &&
      AlarmLockScreenModule.isInAppAlarmActive &&
      !AlarmLockScreenModule.isInAppAlarmSilenced
    ) {
      when (event.keyCode) {
        KeyEvent.KEYCODE_VOLUME_UP,
        KeyEvent.KEYCODE_VOLUME_DOWN,
        KeyEvent.KEYCODE_VOLUME_MUTE -> {
          AlarmLockScreenModule.isInAppAlarmSilenced = true
          AlarmLockScreenModule.emitHardwareSilence()
          return true
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  override fun getMainComponentName(): String = "main"`
      );
    }

    mod.modResults.contents = src;
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    const releaseSigningSnippet = `
def medibuddyKeystorePropsFile = new File(System.getProperty("user.home"), ".config/medibuddy/keystore.properties")
def medibuddyKeystoreProps = new Properties()
if (medibuddyKeystorePropsFile.exists()) {
    medibuddyKeystorePropsFile.withInputStream { medibuddyKeystoreProps.load(it) }
}
def medibuddyStoreFile = System.getenv("MEDIBUDDY_UPLOAD_STORE_FILE") ?: medibuddyKeystoreProps.getProperty("storeFile")
def medibuddyStorePassword = System.getenv("MEDIBUDDY_UPLOAD_STORE_PASSWORD") ?: medibuddyKeystoreProps.getProperty("storePassword")
def medibuddyKeyAlias = System.getenv("MEDIBUDDY_UPLOAD_KEY_ALIAS") ?: medibuddyKeystoreProps.getProperty("keyAlias")
def medibuddyKeyPassword = System.getenv("MEDIBUDDY_UPLOAD_KEY_PASSWORD") ?: medibuddyKeystoreProps.getProperty("keyPassword")
def hasMedibuddyReleaseSigning = medibuddyStoreFile != null && new File(medibuddyStoreFile).exists() && medibuddyStorePassword != null && medibuddyKeyAlias != null && medibuddyKeyPassword != null
`;

    if (!contents.includes('medibuddyKeystorePropsFile')) {
      contents = contents.replace('android {', `${releaseSigningSnippet}\nandroid {`);
    }

    if (!contents.includes('signingConfigs.release') && contents.includes('signingConfigs {')) {
      contents = contents.replace(
        /signingConfigs\s*\{\s*\n\s*debug\s*\{([\s\S]*?)\}\s*\n\s*\}/,
        `signingConfigs {
        debug {$1}
        release {
            if (hasMedibuddyReleaseSigning) {
                storeFile file(medibuddyStoreFile)
                storePassword medibuddyStorePassword
                keyAlias medibuddyKeyAlias
                keyPassword medibuddyKeyPassword
                enableV1Signing false
                enableV2Signing true
                enableV3Signing true
            }
        }
    }`
      );

      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?\n\s{8}release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
        '$1signingConfig hasMedibuddyReleaseSigning ? signingConfigs.release : signingConfigs.debug'
      );
    }

    mod.modResults.contents = contents;
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const platformRoot = mod.modRequest.platformProjectRoot;

      // Copy WAV alarm sounds into res/raw
      const rawDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(rawDir, { recursive: true });
      for (const file of SOUND_FILES) {
        const src = path.join(projectRoot, 'assets', 'sounds', file);
        const dest = path.join(rawDir, file);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dest);
        }
      }

      // Write drawable XML resources
      const drawableDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'drawable');
      fs.mkdirSync(drawableDir, { recursive: true });
      for (const [name, content] of Object.entries(DRAWABLES)) {
        fs.writeFileSync(path.join(drawableDir, name), content, 'utf8');
      }

      // Write layout/activity_alarm.xml
      const layoutDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'layout');
      fs.mkdirSync(layoutDir, { recursive: true });
      fs.writeFileSync(path.join(layoutDir, 'activity_alarm.xml'), ACTIVITY_ALARM_XML, 'utf8');

      // Write Kotlin native files
      const pkgDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'medibuddy',
        'app'
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'AlarmLockScreenModule.kt'), ALARM_LOCK_SCREEN_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'AlarmSnoozeReceiver.kt'), ALARM_SNOOZE_RECEIVER_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'AlarmActivity.kt'), ALARM_ACTIVITY_KT, 'utf8');

      return mod;
    },
  ]);

  return config;
}

module.exports = withAlarmSupport;
