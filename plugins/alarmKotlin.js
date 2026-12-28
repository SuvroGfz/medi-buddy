const ALARM_LOCK_SCREEN_KT = `package com.suvrogfz.medibuddy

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
import java.util.Calendar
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
    const val KEY_PENDING_ALARM_QUEUE = "pending_alarm_queue"
    const val KEY_SCHEDULED_ALARMS = "scheduled_alarms"
    const val EVENT_HARDWARE_SILENCE = "alarmHardwareSilence"
    const val EVENT_ALARM_STATE = "alarmServiceStateChanged"
    const val ACTIVE_ALARM_NOTIFICATION_ID = 42001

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

    fun emitAlarmState(
      payload: JSONObject?,
      isRinging: Boolean,
      isSilenced: Boolean,
      queuedCount: Int
    ) {
      val ctx = reactContextRef ?: return
      if (!ctx.hasActiveReactInstance()) return
      try {
        val state = JSONObject().apply {
          put("active", payload != null)
          put("isRinging", isRinging)
          put("isSilenced", isSilenced)
          put("queuedCount", queuedCount.coerceAtLeast(0))
          if (payload != null) {
            put("payload", payload)
          }
        }
        ctx
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(EVENT_ALARM_STATE, state.toString())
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

    private fun readAlarmQueue(context: Context): JSONArray {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_PENDING_ALARM_QUEUE, "[]") ?: "[]"
      return try {
        JSONArray(raw)
      } catch (_: Throwable) {
        JSONArray()
      }
    }

    private fun writeAlarmQueue(context: Context, arr: JSONArray) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit().putString(KEY_PENDING_ALARM_QUEUE, arr.toString()).apply()
    }

    @Synchronized
    fun enqueueAlarmPayload(context: Context, payload: JSONObject) {
      val scheduleId = payload.optString("scheduleId", "")
      if (scheduleId.isBlank()) return
      val arr = readAlarmQueue(context)
      val updated = JSONArray()
      var replaced = false
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        if (item.optString("scheduleId", "") == scheduleId) {
          updated.put(payload)
          replaced = true
        } else {
          updated.put(item)
        }
      }
      if (!replaced) {
        updated.put(payload)
      }
      writeAlarmQueue(context, updated)
    }

    @Synchronized
    fun dequeueNextAlarmPayload(context: Context): JSONObject? {
      val arr = readAlarmQueue(context)
      if (arr.length() == 0) return null
      val first = arr.optJSONObject(0)
      val remaining = JSONArray()
      for (i in 1 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        remaining.put(item)
      }
      writeAlarmQueue(context, remaining)
      return first
    }

    @Synchronized
    fun removeQueuedAlarm(context: Context, scheduleId: String) {
      if (scheduleId.isBlank()) return
      val arr = readAlarmQueue(context)
      if (arr.length() == 0) return
      val remaining = JSONArray()
      var changed = false
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        if (item.optString("scheduleId", "") == scheduleId) {
          changed = true
        } else {
          remaining.put(item)
        }
      }
      if (changed) {
        writeAlarmQueue(context, remaining)
      }
    }

    @Synchronized
    fun queuedAlarmCount(context: Context): Int = readAlarmQueue(context).length()

    private fun readScheduledAlarms(context: Context): JSONObject {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_SCHEDULED_ALARMS, "{}") ?: "{}"
      return try {
        JSONObject(raw)
      } catch (_: Throwable) {
        JSONObject()
      }
    }

    private fun writeScheduledAlarms(context: Context, obj: JSONObject) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit().putString(KEY_SCHEDULED_ALARMS, obj.toString()).apply()
    }

    fun alarmTriggerRequestCode(triggerId: String): Int =
      (triggerId.hashCode() and 0x3FFFFFFF) + 30000

    fun nativeSnoozeRequestCode(scheduleId: String): Int =
      (scheduleId.hashCode() and 0x3FFFFFFF) + 10000

    fun nativeNotificationId(scheduleId: String): Int =
      (scheduleId.hashCode() and 0x3FFFFFFF) + 20000

    fun computeNextOccurrenceMs(
      hour: Int,
      minute: Int,
      repeatFrequency: String,
      weekday: Int,
      afterMs: Long
    ): Long {
      val cal = Calendar.getInstance().apply {
        timeInMillis = afterMs
        set(Calendar.HOUR_OF_DAY, hour.coerceIn(0, 23))
        set(Calendar.MINUTE, minute.coerceIn(0, 59))
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      }
      when (repeatFrequency) {
        "weekly" -> {
          val targetDay = weekday.coerceIn(Calendar.SUNDAY, Calendar.SATURDAY)
          cal.set(Calendar.DAY_OF_WEEK, targetDay)
          while (cal.timeInMillis <= afterMs) {
            cal.add(Calendar.WEEK_OF_YEAR, 1)
          }
        }
        else -> {
          while (cal.timeInMillis <= afterMs) {
            cal.add(Calendar.DAY_OF_YEAR, 1)
          }
        }
      }
      return cal.timeInMillis
    }

    @Synchronized
    fun scheduleAlarmEntry(context: Context, entry: JSONObject): String {
      val triggerId = entry.optString("id", "").ifBlank {
        entry.optString("scheduleId", "alarm_\${System.currentTimeMillis()}")
      }
      val triggerAtMs = entry.optLong("triggerAtMs", 0L)
      if (triggerAtMs <= 0L) return triggerId
      entry.put("id", triggerId)

      val map = readScheduledAlarms(context)
      if (triggerId != "test-alarm") {
        map.put(triggerId, entry)
        writeScheduledAlarms(context, map)
      }

      registerAlarmManager(context, triggerId, triggerAtMs, entry)
      return triggerId
    }

    fun registerAlarmManager(
      context: Context,
      triggerId: String,
      triggerAtMs: Long,
      entry: JSONObject
    ) {
      val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val requestCode = alarmTriggerRequestCode(triggerId)
      val receiverIntent = Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_ALARM_FIRE
        putExtra("triggerId", triggerId)
        putExtra("payloadJson", entry.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, entry)
      }
      val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      } else {
        PendingIntent.FLAG_UPDATE_CURRENT
      }
      val pi = PendingIntent.getBroadcast(context, requestCode, receiverIntent, piFlags)

      try {
        val showIntent = PendingIntent.getActivity(
          context,
          requestCode + 1,
          AlarmSnoozeReceiver.buildAlarmActivityIntent(context, receiverIntent, false),
          piFlags
        )
        am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAtMs, showIntent), pi)
      } catch (_: SecurityException) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
        } else {
          am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
        }
      }
    }

    @Synchronized
    fun removeScheduledAlarmEntry(context: Context, triggerId: String) {
      if (triggerId.isBlank()) return
      val map = readScheduledAlarms(context)
      if (map.has(triggerId)) {
        map.remove(triggerId)
        writeScheduledAlarms(context, map)
      }
    }

    @Synchronized
    fun cancelAlarmById(context: Context, triggerId: String) {
      if (triggerId.isBlank()) return
      removeScheduledAlarmEntry(context, triggerId)
      val requestCode = alarmTriggerRequestCode(triggerId)
      val intent = Intent(context, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_ALARM_FIRE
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
    }

    @Synchronized
    fun cancelAllAlarmsForScheduleInternal(context: Context, scheduleId: String) {
      if (scheduleId.isBlank()) return
      val map = readScheduledAlarms(context)
      val keysToRemove = mutableListOf<String>()
      val keys = map.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        val entry = map.optJSONObject(k)
        if (entry?.optString("scheduleId", "") == scheduleId || k == scheduleId) {
          keysToRemove.add(k)
        }
      }
      for (k in keysToRemove) {
        cancelAlarmById(context, k)
      }
      cancelAlarmById(context, "snooze_$scheduleId")
      cancelAlarmById(context, "med_$scheduleId")
      for (d in 1..7) {
        cancelAlarmById(context, "med_\${scheduleId}_d$d")
      }
      if (scheduleId == "test-alarm") {
        cancelAlarmById(context, "test-alarm")
      }
      cancelNativeSnoozeInternal(context, scheduleId)
      removeQueuedAlarm(context, scheduleId)
      AlarmSnoozeReceiver.dismissNotificationsForSchedule(context, scheduleId)
      AlarmService.stopIfMatching(context, scheduleId)
    }

    @Synchronized
    fun rescheduleAllFromPrefs(context: Context) {
      val map = readScheduledAlarms(context)
      val now = System.currentTimeMillis()
      val updated = JSONObject()
      val keys = map.keys()
      while (keys.hasNext()) {
        val triggerId = keys.next()
        if (triggerId == "test-alarm") continue
        val entry = map.optJSONObject(triggerId) ?: continue
        val repeatFreq = entry.optString("repeatFrequency", "none")
        var triggerAtMs = entry.optLong("triggerAtMs", 0L)
        if (triggerAtMs <= now) {
          if (repeatFreq == "daily" || repeatFreq == "weekly") {
            triggerAtMs = computeNextOccurrenceMs(
              entry.optInt("hour", 8),
              entry.optInt("minute", 0),
              repeatFreq,
              entry.optInt("weekday", Calendar.MONDAY),
              now + 1000L
            )
            entry.put("triggerAtMs", triggerAtMs)
          } else if (now - triggerAtMs <= 6 * 60 * 60 * 1000L) {
            triggerAtMs = now + 3000L
            entry.put("triggerAtMs", triggerAtMs)
          } else {
            continue
          }
        }
        updated.put(triggerId, entry)
        registerAlarmManager(context, triggerId, triggerAtMs, entry)
      }
      writeScheduledAlarms(context, updated)
    }

    fun cancelNativeSnoozeInternal(context: Context, scheduleId: String) {
      if (scheduleId.isBlank()) return
      cancelAlarmById(context, "snooze_$scheduleId")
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
  fun scheduleNativeAlarm(payloadJson: String, promise: Promise) {
    try {
      val entry = JSONObject(payloadJson)
      val id = scheduleAlarmEntry(reactApplicationContext, entry)
      promise.resolve(id)
    } catch (e: Throwable) {
      promise.reject("SCHEDULE_NATIVE_ALARM_ERROR", e.message, e)
    }
  }

  @ReactMethod
  fun cancelNativeAlarm(triggerId: String) {
    cancelAlarmById(reactApplicationContext, triggerId)
  }

  @ReactMethod
  fun cancelNativeAlarmsForSchedule(scheduleId: String) {
    cancelAllAlarmsForScheduleInternal(reactApplicationContext, scheduleId)
  }

  @ReactMethod
  fun getScheduledAlarmScheduleIds(promise: Promise) {
    try {
      val map = readScheduledAlarms(reactApplicationContext)
      val ids = mutableSetOf<String>()
      val keys = map.keys()
      while (keys.hasNext()) {
        val entry = map.optJSONObject(keys.next())
        val sid = entry?.optString("scheduleId", "") ?: ""
        if (sid.isNotBlank()) ids.add(sid)
      }
      val arr = JSONArray()
      for (sid in ids) arr.put(sid)
      promise.resolve(arr.toString())
    } catch (_: Throwable) {
      promise.resolve("[]")
    }
  }

  @ReactMethod
  fun cancelNativeSnooze(scheduleId: String) {
    cancelNativeSnoozeInternal(reactApplicationContext, scheduleId)
  }

  @ReactMethod
  fun silenceActiveAlarm() {
    AlarmService.silenceCurrent(reactApplicationContext)
  }

  @ReactMethod
  fun getActiveAlarmState(promise: Promise) {
    try {
      val payload = AlarmService.currentPayload
      val state = JSONObject().apply {
        put("active", AlarmService.hasActiveAlarm && payload != null)
        put("isRinging", AlarmService.isRinging)
        put("isSilenced", AlarmService.isSilenced)
        put("queuedCount", queuedAlarmCount(reactApplicationContext))
        if (payload != null) {
          put("payload", payload)
        }
      }
      promise.resolve(state.toString())
    } catch (_: Throwable) {
      promise.resolve("{\"active\":false}")
    }
  }

  @ReactMethod
  fun performActiveAlarmAction(action: String) {
    val ctx = reactApplicationContext
    when (action) {
      "take" -> AlarmService.sendAction(ctx, AlarmService.ACTION_TAKE)
      "snooze" -> AlarmService.sendAction(ctx, AlarmService.ACTION_SNOOZE)
      "skip" -> AlarmService.sendAction(ctx, AlarmService.ACTION_SKIP)
      "silence" -> AlarmService.silenceCurrent(ctx)
      "open" -> {
        val payload = AlarmService.currentPayload ?: return
        val openIntent = AlarmSnoozeReceiver.buildAlarmActivityIntentFromJson(
          ctx,
          payload,
          startSilent = false
        )
        try {
          ctx.startActivity(openIntent)
        } catch (_: Throwable) {}
      }
    }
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

const ALARM_BOOT_RECEIVER_KT = `package com.suvrogfz.medibuddy

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AlarmBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      AlarmLockScreenModule.rescheduleAllFromPrefs(context)
    }
  }
}
`;

const ALARM_SNOOZE_RECEIVER_KT = `package com.suvrogfz.medibuddy

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.Calendar
import org.json.JSONObject

class AlarmSnoozeReceiver : BroadcastReceiver() {

  companion object {
    const val ACTION_ALARM_FIRE = "com.suvrogfz.medibuddy.ACTION_ALARM_FIRE"
    const val ACTION_SNOOZE_FIRE = "com.suvrogfz.medibuddy.ACTION_SNOOZE_FIRE"
    const val ACTION_TAKE = "com.suvrogfz.medibuddy.ACTION_NATIVE_TAKE"
    const val ACTION_SNOOZE = "com.suvrogfz.medibuddy.ACTION_NATIVE_SNOOZE"
    const val ACTION_SKIP = "com.suvrogfz.medibuddy.ACTION_NATIVE_SKIP"
    const val EXTRA_AUTO_SNOOZE_COUNT = "autoSnoozeCount"
    const val EXTRA_START_SILENT = "startSilent"
    const val AUTO_STOP_TIMEOUT_MS = 60_000L
    const val MAX_AUTO_SNOOZES = 5
    const val SERVICE_CHANNEL_ID = "med-alarm-service"
    const val SILENT_CHANNEL_ID = "med-alarm-silent"

    private fun readAutoSnoozeCount(source: Intent): Int {
      val asString = source.getStringExtra(EXTRA_AUTO_SNOOZE_COUNT)?.toIntOrNull()
      if (asString != null) return asString.coerceAtLeast(0)
      return source.getIntExtra(EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0)
    }

    fun putPayloadFromJson(target: Intent, obj: JSONObject) {
      target.putExtra("scheduleId", obj.optString("scheduleId", ""))
      target.putExtra("medicationId", obj.optString("medicationId", ""))
      target.putExtra("medicationName", obj.optString("medicationName", "Medication").ifBlank { "Medication" })
      target.putExtra("dosage", obj.optString("dosage", ""))
      target.putExtra("notes", obj.optString("notes", ""))
      target.putExtra("scheduledTime", obj.optString("scheduledTime", ""))
      target.putExtra("presetName", obj.optString("presetName", ""))
      target.putExtra("daysSummary", obj.optString("daysSummary", ""))
      target.putExtra("profileId", obj.optString("profileId", ""))
      target.putExtra("profileName", obj.optString("profileName", ""))
      target.putExtra("profileEmoji", obj.optString("profileEmoji", ""))
      target.putExtra("profileAge", obj.optString("profileAge", ""))
      target.putExtra("isSnooze", obj.optString("isSnooze", "false"))
      target.putExtra(EXTRA_AUTO_SNOOZE_COUNT, obj.optInt(EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0))
    }

    fun intentToPayloadJson(source: Intent): JSONObject {
      val raw = source.getStringExtra("payloadJson")
      if (!raw.isNullOrBlank()) {
        try {
          return JSONObject(raw)
        } catch (_: Throwable) {}
      }
      return JSONObject().apply {
        put("scheduleId", source.getStringExtra("scheduleId") ?: "")
        put("medicationId", source.getStringExtra("medicationId") ?: "")
        put("medicationName", source.getStringExtra("medicationName") ?: "Medication")
        put("dosage", source.getStringExtra("dosage") ?: "")
        put("notes", source.getStringExtra("notes") ?: "")
        put("scheduledTime", source.getStringExtra("scheduledTime") ?: "")
        put("presetName", source.getStringExtra("presetName") ?: "")
        put("daysSummary", source.getStringExtra("daysSummary") ?: "")
        put("profileId", source.getStringExtra("profileId") ?: "")
        put("profileName", source.getStringExtra("profileName") ?: "")
        put("profileEmoji", source.getStringExtra("profileEmoji") ?: "")
        put("profileAge", source.getStringExtra("profileAge") ?: "")
        put("isSnooze", source.getStringExtra("isSnooze") ?: "false")
        put(EXTRA_AUTO_SNOOZE_COUNT, readAutoSnoozeCount(source))
      }
    }

    fun copyPayloadExtras(target: Intent, source: Intent) {
      val obj = intentToPayloadJson(source)
      putPayloadFromJson(target, obj)
      target.putExtra("payloadJson", obj.toString())
    }

    fun payloadExtrasBundle(obj: JSONObject): Bundle = Bundle().apply {
      putString("scheduleId", obj.optString("scheduleId", ""))
      putString("medicationId", obj.optString("medicationId", ""))
      putString("medicationName", obj.optString("medicationName", "Medication"))
      putString("dosage", obj.optString("dosage", ""))
      putString("notes", obj.optString("notes", ""))
      putString("scheduledTime", obj.optString("scheduledTime", ""))
      putString("presetName", obj.optString("presetName", ""))
      putString("daysSummary", obj.optString("daysSummary", ""))
      putString("profileId", obj.optString("profileId", ""))
      putString("profileName", obj.optString("profileName", ""))
      putString("profileEmoji", obj.optString("profileEmoji", ""))
      putString("profileAge", obj.optString("profileAge", ""))
      putString("isSnooze", obj.optString("isSnooze", "false"))
      putInt(EXTRA_AUTO_SNOOZE_COUNT, obj.optInt(EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0))
    }

    fun extractDataBundleFromNotification(sbn: StatusBarNotification): Bundle? {
      val extras = sbn.notification?.extras ?: return null
      if (!extras.getString("scheduleId").isNullOrBlank()) {
        return extras
      }
      val notifeeBundle = extras.getBundle("notifee.notification")
      val notifeeData = notifeeBundle?.getBundle("data")
      if (!notifeeData?.getString("scheduleId").isNullOrBlank()) {
        return notifeeData
      }
      return null
    }

    fun extractScheduleIdFromNotification(sbn: StatusBarNotification): String? =
      extractDataBundleFromNotification(sbn)?.getString("scheduleId")

    fun ensureServiceChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (nm.getNotificationChannel(SERVICE_CHANNEL_ID) != null) return
      val ch = NotificationChannel(
        SERVICE_CHANNEL_ID,
        "Medicine Alarms",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Active medicine alarms (audio controlled by AlarmService)"
        setSound(null, null)
        enableVibration(false)
        lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
        setBypassDnd(true)
      }
      nm.createNotificationChannel(ch)
    }

    fun ensureSilentChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (nm.getNotificationChannel(SILENT_CHANNEL_ID) != null) return
      val ch = NotificationChannel(
        SILENT_CHANNEL_ID,
        "Medicine Alarms (Status)",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        setSound(null, null)
        enableVibration(false)
        lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
      }
      nm.createNotificationChannel(ch)
    }

    fun buildAlarmActivityIntent(
      context: Context,
      payload: Intent,
      startSilent: Boolean = false
    ): Intent {
      return Intent(context, AlarmActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
        copyPayloadExtras(this, payload)
        putExtra(EXTRA_START_SILENT, startSilent)
      }
    }

    fun buildAlarmActivityIntentFromJson(
      context: Context,
      obj: JSONObject,
      startSilent: Boolean = false
    ): Intent {
      return Intent(context, AlarmActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
        putPayloadFromJson(this, obj)
        putExtra("payloadJson", obj.toString())
        putExtra(EXTRA_START_SILENT, startSilent)
      }
    }

    fun dismissNotificationsForSchedule(context: Context, scheduleId: String) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        for (sbn in nm.activeNotifications) {
          if (sbn.id == AlarmLockScreenModule.ACTIVE_ALARM_NOTIFICATION_ID) continue
          val tag = sbn.tag ?: ""
          val key = sbn.key ?: ""
          val extractedScheduleId = extractScheduleIdFromNotification(sbn) ?: ""
          val matches = scheduleId.isBlank() ||
            extractedScheduleId == scheduleId ||
            tag.contains(scheduleId) ||
            key.contains(scheduleId) ||
            sbn.id == AlarmLockScreenModule.nativeNotificationId(scheduleId)
          if (matches) {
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
      payload: JSONObject,
      snoozeMinutes: Int,
      autoSnoozeCount: Int = 0
    ) {
      val scheduleId = payload.optString("scheduleId", "")
      if (scheduleId.isBlank()) return
      val minutes = snoozeMinutes.coerceAtLeast(1)
      val triggerAt = System.currentTimeMillis() + minutes * 60_000L
      val snoozeObj = JSONObject(payload.toString()).apply {
        put("id", "snooze_$scheduleId")
        put("triggerAtMs", triggerAt)
        put("repeatFrequency", "none")
        put("isSnooze", "true")
        put(EXTRA_AUTO_SNOOZE_COUNT, autoSnoozeCount.coerceAtLeast(0))
      }
      AlarmLockScreenModule.scheduleAlarmEntry(context, snoozeObj)
    }

    fun buildActionJson(payload: JSONObject, action: String, snoozeMinutes: Int): JSONObject =
      JSONObject().apply {
        put("action", action)
        put("scheduleId", payload.optString("scheduleId", ""))
        put("medicationId", payload.optString("medicationId", ""))
        put("medicationName", payload.optString("medicationName", "Medication"))
        put("dosage", payload.optString("dosage", ""))
        put("notes", payload.optString("notes", ""))
        put("scheduledTime", payload.optString("scheduledTime", ""))
        put("presetName", payload.optString("presetName", ""))
        put("daysSummary", payload.optString("daysSummary", ""))
        put("profileId", payload.optString("profileId", ""))
        put("profileName", payload.optString("profileName", ""))
        put("profileEmoji", payload.optString("profileEmoji", ""))
        put("profileAge", payload.optString("profileAge", ""))
        put("snoozeMinutes", snoozeMinutes)
        put("autoSnoozeCount", payload.optInt(EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0))
        put("timestamp", System.currentTimeMillis())
      }
  }

  override fun onReceive(context: Context, intent: Intent) {
    val payload = intentToPayloadJson(intent)
    val scheduleId = payload.optString("scheduleId", "")
    if (scheduleId.isBlank()) return
    val medicationId = payload.optString("medicationId", "")
    val prefs = context.getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    when (intent.action) {
      ACTION_TAKE -> {
        if (AlarmService.isCurrentSchedule(scheduleId)) {
          AlarmService.sendAction(context, AlarmService.ACTION_TAKE, scheduleId)
          return
        }
        AlarmLockScreenModule.removeQueuedAlarm(context, scheduleId)
        AlarmLockScreenModule.cancelNativeSnoozeInternal(context, scheduleId)
        dismissNotificationsForSchedule(context, scheduleId)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            context,
            buildActionJson(payload, "taken", snoozeMinutes)
          )
        }
        return
      }
      ACTION_SKIP -> {
        if (AlarmService.isCurrentSchedule(scheduleId)) {
          AlarmService.sendAction(context, AlarmService.ACTION_SKIP, scheduleId)
          return
        }
        AlarmLockScreenModule.removeQueuedAlarm(context, scheduleId)
        AlarmLockScreenModule.cancelNativeSnoozeInternal(context, scheduleId)
        dismissNotificationsForSchedule(context, scheduleId)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            context,
            buildActionJson(payload, "skipped", snoozeMinutes)
          )
        }
        return
      }
      ACTION_SNOOZE -> {
        if (AlarmService.isCurrentSchedule(scheduleId)) {
          AlarmService.sendAction(context, AlarmService.ACTION_SNOOZE, scheduleId)
          return
        }
        AlarmLockScreenModule.removeQueuedAlarm(context, scheduleId)
        dismissNotificationsForSchedule(context, scheduleId)
        scheduleNativeSnooze(context, payload, snoozeMinutes, 0)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          AlarmLockScreenModule.appendPendingAction(
            context,
            buildActionJson(payload, "snoozed", snoozeMinutes)
          )
        }
        return
      }
    }

    // Regular or snoozed alarm fired: keep recurring schedules armed for next occurrence
    val triggerId = intent.getStringExtra("triggerId") ?: payload.optString("id", "")
    val repeatFrequency = payload.optString("repeatFrequency", "none")
    if (triggerId.isNotBlank()) {
      if (repeatFrequency == "daily" || repeatFrequency == "weekly") {
        val nextTriggerAt = AlarmLockScreenModule.computeNextOccurrenceMs(
          payload.optInt("hour", 8),
          payload.optInt("minute", 0),
          repeatFrequency,
          payload.optInt("weekday", Calendar.MONDAY),
          System.currentTimeMillis() + 1000L
        )
        payload.put("triggerAtMs", nextTriggerAt)
        AlarmLockScreenModule.scheduleAlarmEntry(context, payload)
      } else {
        AlarmLockScreenModule.removeScheduledAlarmEntry(context, triggerId)
      }
    }

    // Route strictly through the single foreground AlarmService FIFO queue
    val svcIntent = AlarmService.buildTriggerIntent(context, payload)
    try {
      ContextCompat.startForegroundService(context, svcIntent)
    } catch (_: Throwable) {
      context.startService(svcIntent)
    }
  }
}
`;

const ALARM_SERVICE_KT = `package com.suvrogfz.medibuddy

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import java.lang.ref.WeakReference
import org.json.JSONObject

/**
 * Single source of truth for active medicine alarms, audio/vibration playback,
 * 60s auto-snooze timeout, and the global FIFO alarm queue (locked or unlocked).
 * Owning MediaPlayer here (instead of Notification.FLAG_INSISTENT or AlarmActivity)
 * guarantees tapping the notification body never cuts off or restarts the sound.
 */
class AlarmService : Service() {

  interface StateListener {
    fun onAlarmStateChanged(payload: JSONObject?, isRinging: Boolean, isSilenced: Boolean, queuedCount: Int)
    fun onAlarmEnded()
  }

  companion object {
    const val ACTION_TRIGGER = "com.suvrogfz.medibuddy.SVC_TRIGGER"
    const val ACTION_TAKE = "com.suvrogfz.medibuddy.SVC_TAKE"
    const val ACTION_SNOOZE = "com.suvrogfz.medibuddy.SVC_SNOOZE"
    const val ACTION_SKIP = "com.suvrogfz.medibuddy.SVC_SKIP"
    const val ACTION_SILENCE = "com.suvrogfz.medibuddy.SVC_SILENCE"
    const val ACTION_STOP_SCHEDULE = "com.suvrogfz.medibuddy.SVC_STOP_SCHEDULE"
    const val ACTION_REPOST_BANNER = "com.suvrogfz.medibuddy.SVC_REPOST_BANNER"

    @Volatile
    var currentPayload: JSONObject? = null
      private set

    @Volatile
    var isRinging: Boolean = false
      private set

    @Volatile
    var isSilenced: Boolean = false
      private set

    @Volatile
    var hasActiveAlarm: Boolean = false
      private set

    @Volatile
    private var instanceRef: WeakReference<AlarmService>? = null

    @Volatile
    private var listenerRef: WeakReference<StateListener>? = null

    fun isCurrentSchedule(scheduleId: String): Boolean =
      hasActiveAlarm && scheduleId.isNotBlank() &&
        currentPayload?.optString("scheduleId", "") == scheduleId

    fun registerListener(listener: StateListener) {
      listenerRef = WeakReference(listener)
    }

    fun unregisterListener(listener: StateListener) {
      if (listenerRef?.get() === listener) {
        listenerRef = null
      }
    }

    fun markScreenInteractive() {
      instanceRef?.get()?.onScreenInteractive()
    }

    fun buildTriggerIntent(context: Context, payload: JSONObject): Intent =
      Intent(context, AlarmService::class.java).apply {
        action = ACTION_TRIGGER
        putExtra("payloadJson", payload.toString())
      }

    fun sendAction(context: Context, actionName: String, scheduleId: String = "") {
      if (!hasActiveAlarm) return
      val intent = Intent(context, AlarmService::class.java).apply {
        action = actionName
        if (scheduleId.isNotBlank()) putExtra("scheduleId", scheduleId)
      }
      try {
        context.startService(intent)
      } catch (_: Throwable) {}
    }

    fun silenceCurrent(context: Context) {
      if (!hasActiveAlarm) return
      sendAction(context, ACTION_SILENCE)
    }

    fun stopIfMatching(context: Context, scheduleId: String) {
      if (isCurrentSchedule(scheduleId)) {
        sendAction(context, ACTION_STOP_SCHEDULE, scheduleId)
      }
    }

    fun repostActiveBanner(context: Context) {
      if (hasActiveAlarm) {
        sendAction(context, ACTION_REPOST_BANNER)
      }
    }
  }

  private var mediaPlayer: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var hadScreenOn: Boolean = false
  private var interactiveAtMs: Long = 0L
  private var screenOffReceiverRegistered: Boolean = false
  private var isForeground: Boolean = false

  private val autoStopHandler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable {
    if (isRinging) {
      handleAutoTimeout()
    }
  }

  private val screenOffReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF) {
        val elapsed = System.currentTimeMillis() - interactiveAtMs
        if (hadScreenOn && elapsed > 600L && isRinging) {
          silenceInternal()
        }
      }
    }
  }

  override fun onCreate() {
    super.onCreate()
    instanceRef = WeakReference(this)
    registerScreenOffReceiver()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action ?: return START_NOT_STICKY

    when (action) {
      ACTION_TRIGGER -> {
        val raw = intent.getStringExtra("payloadJson") ?: ""
        val incoming = try {
          JSONObject(raw)
        } catch (_: Throwable) {
          null
        }
        if (incoming == null || incoming.optString("scheduleId", "").isBlank()) {
          if (!hasActiveAlarm) stopSelf()
          return START_NOT_STICKY
        }

        val incomingScheduleId = incoming.optString("scheduleId", "")
        if (currentPayload == null) {
          startAlarm(incoming, allowFullScreen = true)
        } else if (currentPayload?.optString("scheduleId", "") == incomingScheduleId) {
          // Ignore duplicate delivery of the currently ringing alarm
        } else {
          // Enqueue strictly FIFO — never ring or display two alarms simultaneously
          AlarmSnoozeReceiver.dismissNotificationsForSchedule(this, incomingScheduleId)
          AlarmLockScreenModule.enqueueAlarmPayload(this, incoming)
          updateActiveNotification(onlyAlertOnce = true, includeFullScreen = false)
          notifyListener()
        }
      }
      ACTION_TAKE -> handleResolution("taken")
      ACTION_SKIP -> handleResolution("skipped")
      ACTION_SNOOZE -> handleSnooze()
      ACTION_SILENCE -> silenceInternal()
      ACTION_REPOST_BANNER -> {
        if (hasActiveAlarm && currentPayload != null) {
          updateActiveNotification(onlyAlertOnce = false, includeFullScreen = false)
        }
      }
      ACTION_STOP_SCHEDULE -> {
        val sid = intent.getStringExtra("scheduleId") ?: ""
        if (currentPayload?.optString("scheduleId", "") == sid) {
          advanceQueueOrStop()
        }
      }
    }

    return START_NOT_STICKY
  }

  override fun onDestroy() {
    if (instanceRef?.get() === this) {
      instanceRef = null
    }
    stopFeedback()
    unregisterScreenOffReceiver()
    super.onDestroy()
  }

  private fun onScreenInteractive() {
    if (!hadScreenOn) {
      hadScreenOn = true
      interactiveAtMs = System.currentTimeMillis()
    }
  }

  private fun startAlarm(payload: JSONObject, allowFullScreen: Boolean) {
    val scheduleId = payload.optString("scheduleId", "")
    AlarmLockScreenModule.removeQueuedAlarm(this, scheduleId)
    AlarmSnoozeReceiver.dismissNotificationsForSchedule(this, scheduleId)

    currentPayload = payload
    hasActiveAlarm = true
    isSilenced = false

    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
    hadScreenOn = pm?.isInteractive == true
    interactiveAtMs = System.currentTimeMillis()

    postOrUpdateForegroundNotification(onlyAlertOnce = false, includeFullScreen = allowFullScreen)
    startFeedback()
    notifyListener()
  }

  private fun startFeedback() {
    stopFeedback()
    isRinging = true

    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
    try {
      wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MediBuddy:AlarmWakeLock")?.apply {
        setReferenceCounted(false)
        acquire(AlarmSnoozeReceiver.AUTO_STOP_TIMEOUT_MS + 10_000L)
      }
    } catch (_: Throwable) {}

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
            setDataSource(this@AlarmService, uri)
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

  private fun stopFeedback() {
    isRinging = false
    autoStopHandler.removeCallbacks(autoStopRunnable)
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
    try {
      wakeLock?.let {
        if (it.isHeld) it.release()
      }
    } catch (_: Throwable) {}
    wakeLock = null
  }

  private fun silenceInternal() {
    if (!hasActiveAlarm) return
    stopFeedback()
    isSilenced = true
    updateActiveNotification(onlyAlertOnce = true, includeFullScreen = false)
    notifyListener()
  }

  private fun handleResolution(actionName: String) {
    val payload = currentPayload ?: run {
      advanceQueueOrStop()
      return
    }
    val scheduleId = payload.optString("scheduleId", "")
    val medicationId = payload.optString("medicationId", "")
    val prefs = getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    if (scheduleId.isNotBlank()) {
      AlarmLockScreenModule.removeQueuedAlarm(this, scheduleId)
      AlarmLockScreenModule.cancelNativeSnoozeInternal(this, scheduleId)
      AlarmSnoozeReceiver.dismissNotificationsForSchedule(this, scheduleId)
      if (medicationId.isNotBlank() && medicationId != "test-med") {
        AlarmLockScreenModule.appendPendingAction(
          this,
          AlarmSnoozeReceiver.buildActionJson(payload, actionName, snoozeMinutes)
        )
      }
    }
    advanceQueueOrStop()
  }

  private fun handleSnooze() {
    val payload = currentPayload ?: run {
      advanceQueueOrStop()
      return
    }
    val scheduleId = payload.optString("scheduleId", "")
    val medicationId = payload.optString("medicationId", "")
    val prefs = getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    if (scheduleId.isNotBlank()) {
      AlarmLockScreenModule.removeQueuedAlarm(this, scheduleId)
      AlarmSnoozeReceiver.dismissNotificationsForSchedule(this, scheduleId)
      AlarmSnoozeReceiver.scheduleNativeSnooze(this, payload, snoozeMinutes, 0)
      if (medicationId.isNotBlank() && medicationId != "test-med") {
        AlarmLockScreenModule.appendPendingAction(
          this,
          AlarmSnoozeReceiver.buildActionJson(payload, "snoozed", snoozeMinutes)
        )
      }
    }
    advanceQueueOrStop()
  }

  private fun handleAutoTimeout() {
    val payload = currentPayload ?: run {
      advanceQueueOrStop()
      return
    }
    val scheduleId = payload.optString("scheduleId", "")
    val medicationId = payload.optString("medicationId", "")
    val medicationName = payload.optString("medicationName", "Medication")
    val dosage = payload.optString("dosage", "")
    val autoSnoozeCount = payload.optInt(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0)
    val prefs = getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    stopFeedback()

    if (scheduleId.isNotBlank()) {
      AlarmLockScreenModule.removeQueuedAlarm(this, scheduleId)
      val prefix = profilePrefix(payload)
      val label = if (dosage.isNotBlank()) "$medicationName ($dosage)" else medicationName
      if (autoSnoozeCount < AlarmSnoozeReceiver.MAX_AUTO_SNOOZES) {
        val nextCount = autoSnoozeCount + 1
        AlarmSnoozeReceiver.scheduleNativeSnooze(this, payload, snoozeMinutes, nextCount)
        if (medicationId.isNotBlank() && medicationId != "test-med") {
          val snoozePayload = JSONObject(payload.toString()).apply {
            put(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, nextCount)
          }
          AlarmLockScreenModule.appendPendingAction(
            this,
            AlarmSnoozeReceiver.buildActionJson(snoozePayload, "snoozed", snoozeMinutes)
          )
        }
        postStatusNotification(
          payload = payload,
          title = "💤 \${prefix}Auto-Snoozed ($nextCount/\${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES})",
          body = "$label — next reminder in \${snoozeMinutes}m",
          autoSnoozeCount = nextCount
        )
      } else {
        AlarmLockScreenModule.cancelNativeSnoozeInternal(this, scheduleId)
        postStatusNotification(
          payload = payload,
          title = "⏰ \${prefix}Missed Medicine",
          body = "$label — unanswered after \${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES} auto-snoozes",
          autoSnoozeCount = autoSnoozeCount
        )
      }
    }
    advanceQueueOrStop()
  }

  private fun advanceQueueOrStop() {
    stopFeedback()
    val next = AlarmLockScreenModule.dequeueNextAlarmPayload(this)
    if (next != null) {
      startAlarm(next, allowFullScreen = true)
      return
    }
    currentPayload = null
    hasActiveAlarm = false
    isSilenced = false
    listenerRef?.get()?.onAlarmEnded()
    AlarmLockScreenModule.emitAlarmState(null, isRinging = false, isSilenced = false, queuedCount = 0)
    if (isForeground) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
      isForeground = false
    }
    stopSelf()
  }

  private fun notifyListener() {
    val queued = AlarmLockScreenModule.queuedAlarmCount(this)
    listenerRef?.get()?.onAlarmStateChanged(currentPayload, isRinging, isSilenced, queued)
    AlarmLockScreenModule.emitAlarmState(currentPayload, isRinging, isSilenced, queued)
  }

  private fun profilePrefix(payload: JSONObject): String {
    val profileName = payload.optString("profileName", "")
    val profileEmoji = payload.optString("profileEmoji", "")
    return if (profileName.isNotBlank()) {
      (if (profileEmoji.isNotBlank()) "$profileEmoji " else "") + "$profileName: "
    } else {
      ""
    }
  }

  private fun buildActiveNotification(onlyAlertOnce: Boolean, includeFullScreen: Boolean): Notification {
    AlarmSnoozeReceiver.ensureServiceChannel(this)
    val payload = currentPayload ?: JSONObject()
    val prefs = getSharedPreferences(AlarmLockScreenModule.PREFS_NAME, Context.MODE_PRIVATE)
    val snoozeMinutes = prefs.getInt(AlarmLockScreenModule.KEY_SNOOZE_MINUTES, 10).coerceAtLeast(1)

    val medicationName = payload.optString("medicationName", "Medication").ifBlank { "Medication" }
    val dosage = payload.optString("dosage", "")
    val presetName = payload.optString("presetName", "")
    val isSnooze = payload.optString("isSnooze", "false") == "true"
    val autoSnoozeCount = payload.optInt(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0)
    val queued = AlarmLockScreenModule.queuedAlarmCount(this)
    val prefix = profilePrefix(payload)

    val baseTitle = when {
      isSilenced -> "🔇 \${prefix}Alarm Silenced"
      isSnooze && autoSnoozeCount > 0 -> "💤 \${prefix}Auto-Snoozed ($autoSnoozeCount/\${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES})"
      isSnooze -> "💤 \${prefix}Snoozed Reminder"
      else -> "💊 \${prefix}Time for your medicine!"
    }
    val title = if (queued > 0) "$baseTitle  (+$queued waiting)" else baseTitle
    val medLabel = if (dosage.isNotBlank()) "$medicationName ($dosage)" else medicationName
    val body = when {
      isSilenced -> "$medLabel — tap to take or snooze"
      presetName.isNotBlank() -> "$medLabel — $presetName"
      else -> medLabel
    }

    val notifId = AlarmLockScreenModule.ACTIVE_ALARM_NOTIFICATION_ID
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }

    val alarmIntent = AlarmSnoozeReceiver.buildAlarmActivityIntentFromJson(
      this,
      payload,
      startSilent = false
    )
    val alarmPi = PendingIntent.getActivity(this, notifId, alarmIntent, piFlags)

    val takePi = PendingIntent.getBroadcast(
      this,
      notifId + 1,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_TAKE
        putExtra("payloadJson", payload.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, payload)
      },
      piFlags
    )
    val snoozePi = PendingIntent.getBroadcast(
      this,
      notifId + 2,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_SNOOZE
        putExtra("payloadJson", payload.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, payload)
      },
      piFlags
    )
    val skipPi = PendingIntent.getBroadcast(
      this,
      notifId + 3,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_SKIP
        putExtra("payloadJson", payload.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, payload)
      },
      piFlags
    )

    val iconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
      .takeIf { it != 0 } ?: applicationInfo.icon

    val builder = NotificationCompat.Builder(this, AlarmSnoozeReceiver.SERVICE_CHANNEL_ID)
      .setSmallIcon(iconRes)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setOnlyAlertOnce(onlyAlertOnce)
      .addExtras(AlarmSnoozeReceiver.payloadExtrasBundle(payload))
      .setContentIntent(alarmPi)
      .addAction(0, "Take Now", takePi)
      .addAction(0, "Snooze \${snoozeMinutes}m", snoozePi)
      .addAction(0, "Skip", skipPi)

    if (includeFullScreen) {
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
      val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      val isLockedOrOff = (pm?.isInteractive != true) || (km?.isKeyguardLocked == true)
      if (isLockedOrOff) {
        builder.setFullScreenIntent(alarmPi, true)
      }
    }

    return builder.build()
  }

  private fun postOrUpdateForegroundNotification(onlyAlertOnce: Boolean, includeFullScreen: Boolean) {
    val notification = buildActiveNotification(onlyAlertOnce, includeFullScreen)
    if (!isForeground) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          AlarmLockScreenModule.ACTIVE_ALARM_NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        )
      } else {
        startForeground(AlarmLockScreenModule.ACTIVE_ALARM_NOTIFICATION_ID, notification)
      }
      isForeground = true
    } else {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      nm?.notify(AlarmLockScreenModule.ACTIVE_ALARM_NOTIFICATION_ID, notification)
    }
  }

  private fun updateActiveNotification(onlyAlertOnce: Boolean, includeFullScreen: Boolean) {
    if (!hasActiveAlarm) return
    postOrUpdateForegroundNotification(onlyAlertOnce, includeFullScreen)
  }

  private fun postStatusNotification(
    payload: JSONObject,
    title: String,
    body: String,
    autoSnoozeCount: Int
  ) {
    val scheduleId = payload.optString("scheduleId", "")
    if (scheduleId.isBlank()) return
    AlarmSnoozeReceiver.ensureSilentChannel(this)
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val statusObj = JSONObject(payload.toString()).apply {
      put("isSnooze", "true")
      put(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, autoSnoozeCount)
    }
    val notifId = AlarmLockScreenModule.nativeNotificationId(scheduleId)
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val openIntent = AlarmSnoozeReceiver.buildAlarmActivityIntentFromJson(
      this,
      statusObj,
      startSilent = true
    )
    val openPi = PendingIntent.getActivity(this, notifId, openIntent, piFlags)
    val takePi = PendingIntent.getBroadcast(
      this,
      notifId + 1,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_TAKE
        putExtra("payloadJson", statusObj.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, statusObj)
      },
      piFlags
    )
    val skipPi = PendingIntent.getBroadcast(
      this,
      notifId + 3,
      Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = AlarmSnoozeReceiver.ACTION_SKIP
        putExtra("payloadJson", statusObj.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, statusObj)
      },
      piFlags
    )
    val iconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
      .takeIf { it != 0 } ?: applicationInfo.icon
    val notification = NotificationCompat.Builder(this, AlarmSnoozeReceiver.SILENT_CHANNEL_ID)
      .setSmallIcon(iconRes)
      .setContentTitle(title)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .addExtras(AlarmSnoozeReceiver.payloadExtrasBundle(statusObj))
      .setContentIntent(openPi)
      .addAction(0, "Take Now", takePi)
      .addAction(0, "Skip", skipPi)
      .build()
    nm.notify(notifId, notification)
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

const ALARM_ACTIVITY_KT = `package com.suvrogfz.medibuddy

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import org.json.JSONObject

/**
 * Thin full-screen alarm UI bound to AlarmService.
 * Does not own MediaPlayer or Vibrator, so tapping the notification body
 * attaches smoothly without stopping or restarting the ringing tone.
 */
class AlarmActivity : Activity(), AlarmService.StateListener {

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
  private var startSilent: Boolean = false
  private var leavingViaIntentionalAction: Boolean = false
  private var boundPayload: JSONObject = JSONObject()

  private lateinit var statusBadgeView: TextView
  private lateinit var silencedBanner: TextView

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

    statusBadgeView = findViewById(R.id.alarmStatusBadge)
    silencedBanner = findViewById(R.id.alarmSilencedBanner)

    AlarmService.registerListener(this)
    bindFromIntentOrService(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    bindFromIntentOrService(intent)
  }

  override fun onResume() {
    super.onResume()
    leavingViaIntentionalAction = false
    AlarmService.registerListener(this)
    AlarmService.markScreenInteractive()
    syncKeepScreenOn(AlarmService.isRinging && !startSilent)
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (!leavingViaIntentionalAction && AlarmService.isRinging) {
      AlarmService.repostActiveBanner(this)
    }
  }

  override fun onDestroy() {
    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    AlarmService.unregisterListener(this)
    super.onDestroy()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_DOWN && AlarmService.isRinging) {
      when (event.keyCode) {
        KeyEvent.KEYCODE_VOLUME_UP,
        KeyEvent.KEYCODE_VOLUME_DOWN,
        KeyEvent.KEYCODE_VOLUME_MUTE -> {
          AlarmService.silenceCurrent(this)
          return true
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  @Suppress("OVERRIDE_DEPRECATION")
  override fun onBackPressed() {
    leavingViaIntentionalAction = true
    if (AlarmService.isRinging) {
      AlarmService.silenceCurrent(this)
    }
    super.onBackPressed()
  }

  override fun onAlarmStateChanged(
    payload: JSONObject?,
    isRinging: Boolean,
    isSilenced: Boolean,
    queuedCount: Int
  ) {
    runOnUiThread {
      if (payload != null && !startSilent) {
        applyPayloadObject(payload)
        bindUI(isSilenced = isSilenced, queuedCount = queuedCount)
        syncKeepScreenOn(isRinging)
      } else if (payload != null) {
        bindUI(isSilenced = true, queuedCount = queuedCount)
        syncKeepScreenOn(false)
      }
    }
  }

  override fun onAlarmEnded() {
    runOnUiThread {
      syncKeepScreenOn(false)
      if (!startSilent) {
        finish()
      }
    }
  }

  private fun syncKeepScreenOn(shouldKeepOn: Boolean) {
    if (shouldKeepOn) {
      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    } else {
      window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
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

  private fun bindFromIntentOrService(srcIntent: Intent?) {
    startSilent = srcIntent?.getBooleanExtra(AlarmSnoozeReceiver.EXTRA_START_SILENT, false) == true
    val active = AlarmService.currentPayload
    val payload = if (!startSilent && active != null) {
      active
    } else if (srcIntent != null) {
      AlarmSnoozeReceiver.intentToPayloadJson(srcIntent)
    } else {
      JSONObject()
    }
    applyPayloadObject(payload)
    val showSilenced = startSilent || AlarmService.isSilenced || active == null
    val queued = AlarmLockScreenModule.queuedAlarmCount(this)
    bindUI(isSilenced = showSilenced, queuedCount = queued)
    syncKeepScreenOn(AlarmService.isRinging && !showSilenced)
  }

  private fun applyPayloadObject(obj: JSONObject) {
    boundPayload = JSONObject(obj.toString())
    scheduleId = obj.optString("scheduleId", "")
    medicationId = obj.optString("medicationId", "")
    medicationName = obj.optString("medicationName", "Medication").ifBlank { "Medication" }
    dosage = obj.optString("dosage", "")
    notes = obj.optString("notes", "")
    scheduledTime = obj.optString("scheduledTime", "")
    presetName = obj.optString("presetName", "")
    daysSummary = obj.optString("daysSummary", "")
    profileId = obj.optString("profileId", "")
    profileName = obj.optString("profileName", "")
    profileEmoji = obj.optString("profileEmoji", "")
    profileAge = obj.optString("profileAge", "")
    isSnooze = obj.optString("isSnooze", "false") == "true"
    autoSnoozeCount = obj.optInt(AlarmSnoozeReceiver.EXTRA_AUTO_SNOOZE_COUNT, 0).coerceAtLeast(0)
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

  private fun bindUI(isSilenced: Boolean, queuedCount: Int) {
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

    val baseBadge = if (isSnooze && autoSnoozeCount > 0) {
      headline.text = "Snoozed Medicine Alarm"
      "💤  AUTO-SNOOZE $autoSnoozeCount/\${AlarmSnoozeReceiver.MAX_AUTO_SNOOZES}"
    } else if (isSnooze) {
      headline.text = "Snoozed Medicine Alarm"
      "💤  SNOOZED REMINDER"
    } else {
      headline.text = "Time for your medicine!"
      "⏰  SCHEDULED ALARM"
    }
    statusBadgeView.text = if (queuedCount > 0) "$baseBadge  •  +$queuedCount waiting" else baseBadge
    statusBadgeView.visibility = View.VISIBLE

    silencedBanner.visibility = if (isSilenced) View.VISIBLE else View.GONE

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

    takeBtn.setOnClickListener { handleAction(AlarmService.ACTION_TAKE, AlarmSnoozeReceiver.ACTION_TAKE) }
    snoozeBtn.setOnClickListener { handleAction(AlarmService.ACTION_SNOOZE, AlarmSnoozeReceiver.ACTION_SNOOZE) }

    if (medicationId.isNotBlank() && medicationId != "test-med") {
      detailsLink.visibility = View.VISIBLE
      detailsLink.setOnClickListener { handleViewDetails() }
    } else {
      detailsLink.visibility = View.GONE
    }
  }

  private fun handleAction(serviceAction: String, receiverAction: String) {
    leavingViaIntentionalAction = true
    if (!startSilent && AlarmService.isCurrentSchedule(scheduleId)) {
      AlarmService.sendAction(this, serviceAction, scheduleId)
      return
    }
    if (scheduleId.isNotBlank()) {
      val receiverIntent = Intent(this, AlarmSnoozeReceiver::class.java).apply {
        action = receiverAction
        putExtra("payloadJson", boundPayload.toString())
        AlarmSnoozeReceiver.putPayloadFromJson(this, boundPayload)
      }
      sendBroadcast(receiverIntent)
    }
    finish()
  }

  private fun handleViewDetails() {
    leavingViaIntentionalAction = true
    if (AlarmService.isRinging) {
      AlarmService.silenceCurrent(this)
    }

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
}
`;

module.exports = {
  ALARM_LOCK_SCREEN_KT,
  ALARM_BOOT_RECEIVER_KT,
  ALARM_SNOOZE_RECEIVER_KT,
  ALARM_SERVICE_KT,
  ALARM_ACTIVITY_KT,
};
