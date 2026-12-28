import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import * as IntentLauncher from 'expo-intent-launcher';
import { NativeModules, Platform, Alert } from 'react-native';
import {
  MedicationSchedule,
  Medication,
  NotificationSettings,
  DEFAULT_NOTIFICATION_SETTINGS,
  AlarmToneKey,
  ALL_DAYS,
  DAY_LABELS,
} from '../types';
import { nextOccurrence, nextOccurrenceForWeekday, addMins } from '../utils/time';
import {
  updateScheduleNotificationId,
  getSchedulesForPreset,
  getTodaySchedules,
} from '../db/schedules';
import { getTodayActionForSchedule, logIntake } from '../db/intake';
import { getProfile } from '../db/profiles';
import { getUserProfile } from './userProfile';
import AsyncStorage from '@react-native-async-storage/async-storage';

const SETTINGS_KEY = '@medibuddy:notification_settings';
const TONE_KEYS: AlarmToneKey[] = ['gentle_chime', 'steady_pulse', 'bright_alert'];
const SILENT_CHANNEL_ID = 'med-alarm-silent';

export const ALARM_AUTO_STOP_MS = 60_000;
export const ALARM_MAX_AUTO_SNOOZES = 5;

export type NotifeeLib = typeof import('@notifee/react-native');

/**
 * Lazily load @notifee/react-native only when its Android native module is
 * present (standalone / dev builds). Returns null in Expo Go, iOS, and Jest
 * unless mocked, so Expo Go falls back to expo-notifications cleanly.
 */
export function getNotifeeLib(): NotifeeLib | null {
  if (Platform.OS !== 'android' || !NativeModules.NotifeeApiModule) {
    return null;
  }
  try {
    return require('@notifee/react-native') as NotifeeLib;
  } catch {
    return null;
  }
}

function getChannelId(settings: NotificationSettings): string {
  return settings.soundEnabled ? `med-alarm-${settings.alarmTone}` : SILENT_CHANNEL_ID;
}

/** Set up the notification handler and alarm channels (call once at app start) */
export async function setupNotifications(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });

  if (Platform.OS !== 'android') return;

  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    const { default: notifee, AndroidImportance, AndroidVisibility } = notifeeLib;
    try {
      for (const tone of TONE_KEYS) {
        await notifee.createChannel({
          id: `med-alarm-${tone}`,
          name: `Medicine Alarms (${tone.replace('_', ' ')})`,
          importance: AndroidImportance.HIGH,
          sound: tone,
          vibration: true,
          vibrationPattern: [300, 500, 300, 500],
          lights: true,
          lightColor: '#14746F',
          bypassDnd: true,
          visibility: AndroidVisibility.PUBLIC,
        });
      }

      await notifee.createChannel({
        id: SILENT_CHANNEL_ID,
        name: 'Medicine Alarms (Silent)',
        importance: AndroidImportance.HIGH,
        vibration: true,
        vibrationPattern: [300, 500, 300, 500],
        lights: true,
        lightColor: '#14746F',
        bypassDnd: true,
        visibility: AndroidVisibility.PUBLIC,
      });
    } catch (e) {
      console.warn('Notifee channel setup failed:', (e as Error).message);
    }
  }

  // Also register Expo notification channels (used as fallback in Expo Go)
  try {
    const alarmAudioAttributes = {
      usage: Notifications.AndroidAudioUsage.ALARM,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
    };

    for (const tone of TONE_KEYS) {
      await Notifications.setNotificationChannelAsync(`med-alarm-${tone}`, {
        name: `Medicine Alarms (${tone.replace('_', ' ')})`,
        importance: Notifications.AndroidImportance.MAX,
        sound: `${tone}.wav`,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#14746F',
        bypassDnd: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        audioAttributes: alarmAudioAttributes,
      });
    }

    await Notifications.setNotificationChannelAsync(SILENT_CHANNEL_ID, {
      name: 'Medicine Alarms (Silent)',
      importance: Notifications.AndroidImportance.MAX,
      sound: null,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#14746F',
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  } catch (e) {
    console.warn('Notification channel setup skipped (Expo Go):', (e as Error).message);
  }
}

/** Request notification permissions */
export async function requestPermissions(): Promise<boolean> {
  if (!Device.isDevice) {
    console.warn('Notifications may not work on emulators');
    return true;
  }

  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    try {
      await notifeeLib.default.requestPermission();
    } catch (e) {
      console.warn('Notifee requestPermission failed:', e);
    }
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    Alert.alert(
      'Notifications Disabled',
      'MediBuddy needs notification permissions to remind you to take your medicines on time.',
      [{ text: 'OK' }]
    );
    return false;
  }

  return true;
}

export function hasNativeAlarmScheduler(): boolean {
  return (
    Platform.OS === 'android' &&
    typeof NativeModules.AlarmLockScreen?.scheduleNativeAlarm === 'function'
  );
}

async function scheduleAlarmTrigger(params: {
  id?: string;
  title: string;
  body: string;
  triggerDate: Date;
  data: Record<string, string>;
  repeatFrequency?: 'daily' | 'weekly';
}): Promise<string> {
  const settings = await getNotificationSettings();
  const channelId = getChannelId(settings);
  const soundName = settings.soundEnabled ? settings.alarmTone : undefined;
  const { id, title, body, triggerDate, data, repeatFrequency } = params;

  // On Android native builds, route all alarms through our single AlarmService
  // + AlarmManager FIFO scheduler so two alarms can NEVER ring or display together
  // (locked or unlocked), sound never double-plays, and tapping the notification
  // body attaches smoothly to AlarmActivity without restarting the tone.
  if (hasNativeAlarmScheduler()) {
    const triggerId = id ?? data.scheduleId ?? `alarm_${Date.now()}`;
    const nativePayload = {
      ...data,
      id: triggerId,
      triggerAtMs: triggerDate.getTime(),
      repeatFrequency: repeatFrequency ?? 'none',
      hour: triggerDate.getHours(),
      minute: triggerDate.getMinutes(),
      weekday: triggerDate.getDay() + 1, // Calendar.SUNDAY=1..SATURDAY=7
    };
    return NativeModules.AlarmLockScreen.scheduleNativeAlarm(
      JSON.stringify(nativePayload)
    );
  }

  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    const {
      default: notifee,
      TriggerType,
      AlarmType,
      RepeatFrequency,
      AndroidCategory,
      AndroidImportance,
      AndroidVisibility,
    } = notifeeLib;

    const notifeeRepeat =
      repeatFrequency === 'daily'
        ? RepeatFrequency.DAILY
        : repeatFrequency === 'weekly'
          ? RepeatFrequency.WEEKLY
          : undefined;

    const notifeePayload = {
      ...(id && { id }),
      title,
      body,
      data,
      android: {
        channelId,
        category: AndroidCategory.ALARM,
        importance: AndroidImportance.HIGH,
        ...(soundName && { sound: soundName, loopSound: true }),
        timeoutAfter: ALARM_AUTO_STOP_MS,
        autoCancel: false,
        ongoing: true,
        lightUpScreen: true,
        pressAction: { id: 'default', launchActivity: 'default' },
        // Passing mainComponent ensures Notifee attaches the 'notification' Bundle
        // extra to the Intent delivered to our dedicated native AlarmActivity.
        fullScreenAction: {
          id: 'default',
          launchActivity: 'com.suvrogfz.medibuddy.AlarmActivity',
          mainComponent: 'MediBuddyAlarm',
        },
        actions: [
          { title: 'Take Now', pressAction: { id: 'take' } },
          { title: `Snooze ${settings.snoozeDurationMinutes}m`, pressAction: { id: 'snooze' } },
          { title: 'Skip', pressAction: { id: 'skip' } },
        ],
        visibility: AndroidVisibility.PUBLIC,
      },
    };

    try {
      return await notifee.createTriggerNotification(notifeePayload, {
        type: TriggerType.TIMESTAMP,
        timestamp: triggerDate.getTime(),
        ...(notifeeRepeat !== undefined && { repeatFrequency: notifeeRepeat }),
        alarmManager: { type: AlarmType.SET_ALARM_CLOCK },
      });
    } catch (exactErr) {
      console.warn('SET_ALARM_CLOCK failed, falling back to SET_AND_ALLOW_WHILE_IDLE:', exactErr);
      try {
        return await notifee.createTriggerNotification(notifeePayload, {
          type: TriggerType.TIMESTAMP,
          timestamp: triggerDate.getTime(),
          ...(notifeeRepeat !== undefined && { repeatFrequency: notifeeRepeat }),
          alarmManager: { type: AlarmType.SET_AND_ALLOW_WHILE_IDLE },
        });
      } catch (idleErr) {
        console.warn('Notifee trigger failed, falling back to expo-notifications:', idleErr);
      }
    }
  }

  const expoTrigger: Notifications.NotificationTriggerInput =
    repeatFrequency === 'daily'
      ? {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: triggerDate.getHours(),
          minute: triggerDate.getMinutes(),
          ...(Platform.OS === 'android' && { channelId }),
        }
      : repeatFrequency === 'weekly'
        ? {
            type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
            weekday: triggerDate.getDay() + 1, // Expo expects 1=Sun..7=Sat
            hour: triggerDate.getHours(),
            minute: triggerDate.getMinutes(),
            ...(Platform.OS === 'android' && { channelId }),
          }
        : {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: triggerDate,
            ...(Platform.OS === 'android' && { channelId }),
          };

  return Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data,
      sound: settings.soundEnabled,
      ...(Platform.OS === 'android' && { channelId }),
    },
    trigger: expoTrigger,
  });
}

/** Schedule a one-off test alarm a few seconds from now for verifying lock-screen + sound */
export async function scheduleTestAlarm(secondsFromNow = 5): Promise<string> {
  await requestPermissions();
  await cancelTriggersForScheduleOnly('test-alarm', 'test-alarm');
  const triggerDate = new Date(Date.now() + secondsFromNow * 1000);
  return scheduleAlarmTrigger({
    id: 'test-alarm',
    title: '💊 MediBuddy Test Alarm',
    body: 'If you hear this and see the alarm screen, your device is ready!',
    triggerDate,
    data: {
      scheduleId: 'test-alarm',
      medicationId: 'test-med',
      medicationName: 'Test Medication',
      dosage: '500mg',
      notes: 'Take after meal with a full glass of water',
      scheduledTime: `${String(triggerDate.getHours()).padStart(2, '0')}:${String(triggerDate.getMinutes()).padStart(2, '0')}`,
      presetName: 'Test Alarm',
      daysSummary: 'Every day',
      profileName: 'Sample Patient',
      profileEmoji: '👤',
      profileAge: '30',
    },
  });
}

function formatDaysSummary(daysOfWeek?: string | null): string {
  const raw = (daysOfWeek || ALL_DAYS)
    .split(',')
    .map((d) => d.trim())
    .filter((d) => d in DAY_LABELS);
  const unique = Array.from(new Set(raw)).sort((a, b) => Number(a) - Number(b));
  if (unique.length === 0 || unique.length === 7) return 'Every day';
  return unique.map((d) => DAY_LABELS[d]).join(', ');
}

interface ResolvedProfileInfo {
  profileName: string;
  profileEmoji: string;
  profileAge: string;
}

async function resolveProfileInfo(
  profileId?: string | null
): Promise<ResolvedProfileInfo> {
  if (profileId) {
    try {
      const profile = await getProfile(profileId);
      if (profile) {
        return {
          profileName: profile.name,
          profileEmoji: profile.avatarEmoji,
          profileAge: profile.age > 0 ? String(profile.age) : '',
        };
      }
    } catch {}
  }

  try {
    const fallback = await getUserProfile();
    if (fallback?.name) {
      return {
        profileName: fallback.name,
        profileEmoji: '👤',
        profileAge: fallback.age > 0 ? String(fallback.age) : '',
      };
    }
  } catch {}

  return { profileName: '', profileEmoji: '', profileAge: '' };
}

/**
 * Schedule recurring notification(s) for a medication schedule (daily or per-weekday).
 * @param effectiveTimeOverride Optional override time (e.g., adjusted for travel timezone).
 * @param startTomorrow If true, skips today's occurrence and starts from tomorrow.
 */
export async function scheduleNotification(
  schedule: MedicationSchedule,
  medication: Medication,
  presetTime: string,
  presetName?: string,
  effectiveTimeOverride?: string,
  startTomorrow = false
): Promise<string> {
  const effectiveTime = effectiveTimeOverride ?? presetTime;
  await cancelTriggersForScheduleOnly(schedule.id, schedule.notificationId);

  const { profileName, profileEmoji, profileAge } = await resolveProfileInfo(medication.profileId);
  const profilePrefix = profileName
    ? `${profileEmoji ? `${profileEmoji} ` : ''}${profileName}: `
    : '';
  const body = presetName
    ? `${medication.name}${medication.dosage ? ` (${medication.dosage})` : ''} — ${presetName}`
    : `${medication.name}${medication.dosage ? ` (${medication.dosage})` : ''}`;

  const data = {
    scheduleId: schedule.id,
    medicationId: medication.id,
    medicationName: medication.name,
    dosage: medication.dosage ?? '',
    notes: medication.notes ?? '',
    scheduledTime: effectiveTime,
    presetName: presetName ?? '',
    daysSummary: formatDaysSummary(schedule.daysOfWeek),
    profileId: medication.profileId ?? '',
    profileName,
    profileEmoji,
    profileAge,
  };
  const title = `💊 ${profilePrefix}Time for your medicine!`;

  const parsedDays = (schedule.daysOfWeek || '1,2,3,4,5,6,7')
    .split(',')
    .map((d) => Number(d.trim()))
    .filter((d) => d >= 1 && d <= 7);
  const uniqueDays = Array.from(new Set(parsedDays));

  let primaryNotificationId = `med_${schedule.id}`;

  if (uniqueDays.length === 0 || uniqueDays.length === 7) {
    const trigger = nextOccurrence(effectiveTime, { startTomorrow });
    primaryNotificationId = await scheduleAlarmTrigger({
      id: `med_${schedule.id}`,
      title,
      body,
      triggerDate: trigger,
      data,
      repeatFrequency: 'daily',
    });
  } else {
    const ids: string[] = [];
    for (const day of uniqueDays) {
      const trigger = nextOccurrenceForWeekday(effectiveTime, day, startTomorrow);
      const id = await scheduleAlarmTrigger({
        id: `med_${schedule.id}_d${day}`,
        title,
        body,
        triggerDate: trigger,
        data,
        repeatFrequency: 'weekly',
      });
      ids.push(id);
    }
    primaryNotificationId = ids[0] ?? primaryNotificationId;
  }

  await updateScheduleNotificationId(schedule.id, primaryNotificationId);
  return primaryNotificationId;
}

/** Cancel a specific notification */
export async function cancelNotification(notificationId: string): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      NativeModules.AlarmLockScreen?.cancelNativeAlarm?.(notificationId);
    } catch {}
  }
  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    try {
      await notifeeLib.default.cancelNotification(notificationId);
    } catch (error) {
      console.warn('Failed to cancel Notifee notification:', error);
    }
  }
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
  } catch (error) {
    console.warn('Failed to cancel notification:', error);
  }
}

/** Dismiss displayed alarm notification(s) so looping system alarm sound stops */
export async function dismissActiveAlarmNotifications(scheduleId?: string): Promise<void> {
  const notifeeLib = getNotifeeLib();
  if (!notifeeLib) return;

  try {
    const displayed = await notifeeLib.default.getDisplayedNotifications();
    for (const item of displayed) {
      if (!scheduleId || item.notification.data?.scheduleId === scheduleId) {
        if (item.id) {
          await notifeeLib.default.cancelDisplayedNotification(item.id);
        }
      }
    }
  } catch (error) {
    console.warn('Failed to dismiss displayed alarm notifications:', error);
  }
}

async function cancelTriggersForScheduleOnly(
  scheduleId: string,
  knownNotificationId?: string | null
): Promise<void> {
  if (knownNotificationId) {
    await cancelNotification(knownNotificationId);
  }
  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    const knownTriggerIds = [
      ...(knownNotificationId ? [knownNotificationId] : []),
      `med_${scheduleId}`,
      `snooze_${scheduleId}`,
      ...[1, 2, 3, 4, 5, 6, 7].map((d) => `med_${scheduleId}_d${d}`),
    ];
    for (const triggerId of knownTriggerIds) {
      try {
        await notifeeLib.default.cancelTriggerNotification(triggerId);
      } catch (error) {
        console.warn('Failed to cancel Notifee trigger by id:', triggerId, error);
      }
    }
    try {
      const triggers = await notifeeLib.default.getTriggerNotifications();
      for (const item of triggers) {
        if (item.notification.data?.scheduleId === scheduleId && item.notification.id) {
          await notifeeLib.default.cancelTriggerNotification(item.notification.id);
        }
      }
    } catch (error) {
      console.warn('Failed to scan Notifee trigger notifications:', error);
    }
    await dismissActiveAlarmNotifications(scheduleId);
  }

  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of scheduled) {
      if (item.content?.data?.scheduleId === scheduleId) {
        await cancelNotification(item.identifier);
      }
    }
  } catch (error) {
    console.warn('Failed to scan scheduled Expo notifications:', error);
  }

  if (Platform.OS === 'android') {
    try {
      NativeModules.AlarmLockScreen?.cancelNativeAlarmsForSchedule?.(scheduleId);
      NativeModules.AlarmLockScreen?.cancelNativeSnooze?.(scheduleId);
    } catch {}
  }
}

/**
 * Cancel all pending notifications (scheduled + snoozed) for a given scheduleId.
 * When `rescheduleTomorrow` is true (e.g. marked Taken/Skipped for today),
 * re-arms the recurring alarm starting from tomorrow so future days keep firing.
 */
export async function cancelPendingForSchedule(
  scheduleId: string,
  rescheduleTomorrow = true
): Promise<void> {
  try {
    await cancelTriggersForScheduleOnly(scheduleId);
    await updateScheduleNotificationId(scheduleId, null);

    if (rescheduleTomorrow) {
      const all = await getTodaySchedules();
      const match = all.find((item) => item.schedule.id === scheduleId);
      if (match && match.effectiveTime) {
        await scheduleNotification(
          match.schedule,
          match.medication,
          match.effectiveTime,
          match.preset?.name,
          undefined,
          true
        );
      }
    }
  } catch (error) {
    console.warn('Failed to cancel pending notifications for schedule:', error);
  }
}

/** Cancel all notifications for a medication's schedules permanently */
export async function cancelAllForMedication(
  schedules: MedicationSchedule[]
): Promise<void> {
  for (const s of schedules) {
    await cancelPendingForSchedule(s.id, false);
  }
}

/**
 * Ensure every active schedule across all profiles has a pending recurring
 * alarm registered in the OS (e.g. after upgrading from one-shot alarms or reboot).
 */
export async function syncActiveAlarms(): Promise<void> {
  try {
    const activeSchedules = await getTodaySchedules();
    if (activeSchedules.length === 0) return;

    const scheduledIds = new Set<string>();
    const notifeeLib = getNotifeeLib();
    if (hasNativeAlarmScheduler()) {
      // Remove any legacy Notifee trigger alarms left over from older versions
      // so upgrading users never get both an old Notifee alarm and a native one.
      if (notifeeLib) {
        try {
          const legacyTriggers = await notifeeLib.default.getTriggerNotifications();
          for (const item of legacyTriggers) {
            if (item.notification.id) {
              await notifeeLib.default.cancelTriggerNotification(item.notification.id);
            }
          }
        } catch {}
      }
      try {
        const raw: string | undefined =
          await NativeModules.AlarmLockScreen?.getScheduledAlarmScheduleIds?.();
        const ids: string[] = raw ? JSON.parse(raw) : [];
        if (Array.isArray(ids)) {
          for (const sid of ids) {
            if (typeof sid === 'string') scheduledIds.add(sid);
          }
        }
      } catch {}
    } else if (notifeeLib) {
      const triggers = await notifeeLib.default.getTriggerNotifications();
      for (const item of triggers) {
        const sid = item.notification.data?.scheduleId;
        if (typeof sid === 'string') scheduledIds.add(sid);
      }
    } else {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      for (const item of scheduled) {
        const sid = item.content?.data?.scheduleId;
        if (typeof sid === 'string') scheduledIds.add(sid);
      }
    }

    for (const item of activeSchedules) {
      if (scheduledIds.has(item.schedule.id) || !item.effectiveTime) continue;
      const todayLog = await getTodayActionForSchedule(item.schedule.id);
      const alreadyHandledToday =
        todayLog?.action === 'taken' || todayLog?.action === 'skipped';

      await scheduleNotification(
        item.schedule,
        item.medication,
        item.effectiveTime,
        item.preset?.name,
        undefined,
        alreadyHandledToday
      );
    }
  } catch (error) {
    console.warn('Failed to sync active alarms:', error);
  }
}

/** Re-schedule all notifications for a preset (after time change) */
export async function reschedulePresetNotifications(
  presetId: string,
  newTime: string,
  presetName: string
): Promise<void> {
  const schedules = await getSchedulesForPreset(presetId);
  const { getAllMedications } = await import('../db/medications');
  const medications = await getAllMedications();
  const medMap = new Map(medications.map((m) => [m.id, m]));

  for (const schedule of schedules) {
    const medication = medMap.get(schedule.medicationId);
    if (!medication || !medication.isActive || !schedule.isActive) continue;

    await scheduleNotification(schedule, medication, newTime, presetName);
  }
}

/** Cancel only any pending/displayed snooze for a schedule, keeping recurring triggers intact */
async function cancelSnoozeOnly(scheduleId: string): Promise<void> {
  const snoozeId = `snooze_${scheduleId}`;
  await cancelNotification(snoozeId);

  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    try {
      await notifeeLib.default.cancelTriggerNotification(snoozeId);
    } catch {}
    await dismissActiveAlarmNotifications(scheduleId);
  }

  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of scheduled) {
      if (
        item.content?.data?.scheduleId === scheduleId &&
        item.content?.data?.isSnooze === 'true'
      ) {
        await cancelNotification(item.identifier);
      }
    }
  } catch {}

  if (Platform.OS === 'android') {
    try {
      NativeModules.AlarmLockScreen?.cancelNativeSnooze?.(scheduleId);
    } catch {}
  }
}

/** Schedule a snooze notification (replaces any existing snooze for the same schedule) */
export async function scheduleSnooze(
  medication: Medication,
  scheduleId: string,
  scheduledTime: string,
  minutesFromNow?: number,
  meta?: { presetName?: string; daysSummary?: string; autoSnoozeCount?: number }
): Promise<string> {
  const settings = await getNotificationSettings();
  const delay = minutesFromNow ?? settings.snoozeDurationMinutes;
  const trigger = addMins(new Date(), delay);
  const { profileName, profileEmoji, profileAge } = await resolveProfileInfo(medication.profileId);
  const profilePrefix = profileName
    ? `${profileEmoji ? `${profileEmoji} ` : ''}${profileName}: `
    : '';
  const autoSnoozeCount = Math.max(0, meta?.autoSnoozeCount ?? 0);

  await cancelSnoozeOnly(scheduleId);

  return scheduleAlarmTrigger({
    id: `snooze_${scheduleId}`,
    title:
      autoSnoozeCount > 0
        ? `💊 ${profilePrefix}Auto-Snoozed (${autoSnoozeCount}/${ALARM_MAX_AUTO_SNOOZES})`
        : `💊 ${profilePrefix}Snoozed Reminder`,
    body:
      autoSnoozeCount > 0
        ? `${medication.name}${medication.dosage ? ` (${medication.dosage})` : ''} — auto-snoozed ${delay}min (${autoSnoozeCount}/${ALARM_MAX_AUTO_SNOOZES})`
        : `${medication.name}${medication.dosage ? ` (${medication.dosage})` : ''} — snoozed ${delay}min`,
    triggerDate: trigger,
    data: {
      scheduleId,
      medicationId: medication.id,
      medicationName: medication.name,
      dosage: medication.dosage ?? '',
      notes: medication.notes ?? '',
      scheduledTime,
      presetName: meta?.presetName ?? '',
      daysSummary: meta?.daysSummary
        ? /^[1-7,\s]+$/.test(meta.daysSummary)
          ? formatDaysSummary(meta.daysSummary)
          : meta.daysSummary
        : '',
      profileId: medication.profileId ?? '',
      profileName,
      profileEmoji,
      profileAge,
      isSnooze: 'true',
      autoSnoozeCount: String(autoSnoozeCount),
    },
  });
}

/**
 * Shared action handler for notification buttons (Take Now / Snooze / Skip),
 * used by both foreground (app/_layout.tsx) and background (notifeeBackground.ts).
 */
export async function handleNotificationAction(
  actionId: string | undefined,
  data: Record<string, string | number | object> | undefined,
  notificationId?: string
): Promise<void> {
  if (!actionId || !data?.scheduleId) return;

  const scheduleId = String(data.scheduleId);
  const medicationId = String(data.medicationId ?? '');
  const medicationName = String(data.medicationName ?? 'Medication');
  const dosage = String(data.dosage ?? '');
  const notes = String(data.notes ?? '');
  const scheduledTime = String(data.scheduledTime ?? '');
  const presetName = String(data.presetName ?? '');
  const daysSummary = String(data.daysSummary ?? '');
  const profileId = data.profileId ? String(data.profileId) : null;
  const isRealMed = Boolean(medicationId && medicationId !== 'test-med');

  if (actionId === 'take') {
    try {
      if (isRealMed) {
        await logIntake({
          scheduleId,
          medicationId,
          scheduledTime,
          action: 'taken',
        });
        await cancelPendingForSchedule(scheduleId, true);
      } else {
        await cancelSnoozeOnly(scheduleId);
      }
    } catch (e) {
      console.warn('Take notification action failed:', e);
    }
  } else if (actionId === 'skip') {
    try {
      if (isRealMed) {
        await logIntake({
          scheduleId,
          medicationId,
          scheduledTime,
          action: 'skipped',
        });
        await cancelPendingForSchedule(scheduleId, true);
      } else {
        await cancelSnoozeOnly(scheduleId);
      }
    } catch (e) {
      console.warn('Skip notification action failed:', e);
    }
  } else if (actionId === 'snooze' && medicationId) {
    try {
      const med: Medication = {
        id: medicationId,
        name: medicationName,
        dosage,
        notes,
        profileId,
        isActive: true,
        createdAt: '',
        updatedAt: '',
      };
      await scheduleSnooze(med, scheduleId, scheduledTime, undefined, {
        presetName,
        daysSummary,
      });
      if (isRealMed) {
        await logIntake({
          scheduleId,
          medicationId,
          scheduledTime,
          action: 'snoozed',
        });
      }
    } catch (e) {
      console.warn('Snooze notification action failed:', e);
    }
  }

  const notifeeLib = getNotifeeLib();
  if (notifeeLib && notificationId) {
    try {
      await notifeeLib.default.cancelDisplayedNotification(notificationId);
    } catch {}
  }
}

interface PendingNativeAlarmAction {
  action: 'taken' | 'skipped' | 'snoozed';
  scheduleId: string;
  medicationId: string;
  scheduledTime: string;
  timestamp?: number;
}

/** Drain Take/Skip/Snooze actions queued by native AlarmActivity / AlarmSnoozeReceiver while JS was killed */
export async function syncPendingAlarmActions(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const raw: string | undefined =
      await NativeModules.AlarmLockScreen?.consumePendingAlarmActions?.();
    if (!raw || raw === '[]') return;
    const actions: PendingNativeAlarmAction[] = JSON.parse(raw);
    if (!Array.isArray(actions) || actions.length === 0) return;

    for (const item of actions) {
      if (!item?.scheduleId || !item?.medicationId) continue;
      if (item.action === 'taken') {
        await logIntake({
          scheduleId: item.scheduleId,
          medicationId: item.medicationId,
          scheduledTime: item.scheduledTime ?? '',
          action: 'taken',
        });
        await cancelPendingForSchedule(item.scheduleId, true);
      } else if (item.action === 'skipped') {
        await logIntake({
          scheduleId: item.scheduleId,
          medicationId: item.medicationId,
          scheduledTime: item.scheduledTime ?? '',
          action: 'skipped',
        });
        await cancelPendingForSchedule(item.scheduleId, true);
      } else if (item.action === 'snoozed') {
        await logIntake({
          scheduleId: item.scheduleId,
          medicationId: item.medicationId,
          scheduledTime: item.scheduledTime ?? '',
          action: 'snoozed',
        });
      }
    }
  } catch (e) {
    console.warn('Failed to sync pending native alarm actions:', e);
  }
}

export interface AlarmReliabilityStatus {
  isNotifeeActive: boolean;
  notificationsAllowed: boolean;
  exactAlarmAllowed: boolean;
  batteryOptimizationEnabled: boolean;
  fullScreenIntentAllowed: boolean;
  powerManagerManufacturer: string | null;
  hasPowerManagerActivity: boolean;
}

export type MissingAlarmPermissionKey =
  | 'notifications'
  | 'battery'
  | 'exactAlarm'
  | 'fullScreenIntent';

export interface MissingAlarmPermission {
  key: MissingAlarmPermissionKey;
  label: string;
  open: () => Promise<void>;
}

/** Inspect Android notification, exact-alarm, battery optimization, full-screen intent, and OEM power-manager status */
export async function getAlarmReliabilityStatus(): Promise<AlarmReliabilityStatus> {
  const notifeeLib = getNotifeeLib();
  if (!notifeeLib) {
    return {
      isNotifeeActive: false,
      notificationsAllowed: true,
      exactAlarmAllowed: true,
      batteryOptimizationEnabled: false,
      fullScreenIntentAllowed: true,
      powerManagerManufacturer: null,
      hasPowerManagerActivity: false,
    };
  }

  const { default: notifee, AndroidNotificationSetting, AuthorizationStatus } = notifeeLib;
  try {
    const [notifSettings, batteryOpt, powerInfo, fullScreenAllowed] = await Promise.all([
      notifee.getNotificationSettings(),
      notifee.isBatteryOptimizationEnabled(),
      notifee.getPowerManagerInfo(),
      NativeModules.AlarmLockScreen?.canUseFullScreenIntent
        ? Promise.resolve(NativeModules.AlarmLockScreen.canUseFullScreenIntent())
        : Promise.resolve(true),
    ]);
    const deniedValue = AuthorizationStatus?.DENIED ?? 0;
    const notificationsAllowed = notifSettings.authorizationStatus !== deniedValue;
    return {
      isNotifeeActive: true,
      notificationsAllowed,
      exactAlarmAllowed: notifSettings.android.alarm === AndroidNotificationSetting.ENABLED,
      batteryOptimizationEnabled: batteryOpt,
      fullScreenIntentAllowed: Boolean(fullScreenAllowed),
      powerManagerManufacturer: powerInfo.manufacturer ?? null,
      hasPowerManagerActivity: Boolean(powerInfo.activity),
    };
  } catch {
    return {
      isNotifeeActive: true,
      notificationsAllowed: true,
      exactAlarmAllowed: true,
      batteryOptimizationEnabled: false,
      fullScreenIntentAllowed: true,
      powerManagerManufacturer: null,
      hasPowerManagerActivity: false,
    };
  }
}

export async function openNotificationSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    try {
      await notifeeLib.default.openNotificationSettings();
      return;
    } catch {}
  }
  await IntentLauncher.startActivityAsync(
    'android.settings.APP_NOTIFICATION_SETTINGS',
    { extra: { 'android.provider.extra.APP_PACKAGE': 'com.suvrogfz.medibuddy' } }
  );
}

export async function openBatteryOptimizationSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await IntentLauncher.startActivityAsync(
      'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
      { data: 'package:com.suvrogfz.medibuddy' }
    );
    return;
  } catch {}

  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    await notifeeLib.default.openBatteryOptimizationSettings();
    return;
  }
  await IntentLauncher.startActivityAsync(
    'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'
  );
}

export async function openExactAlarmSettings(): Promise<void> {
  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    await notifeeLib.default.openAlarmPermissionSettings();
  }
}

export async function openPowerManagerSettings(): Promise<void> {
  const notifeeLib = getNotifeeLib();
  if (notifeeLib) {
    await notifeeLib.default.openPowerManagerSettings();
  }
}

export async function openFullScreenIntentSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (Number(Platform.Version) >= 34) {
      await IntentLauncher.startActivityAsync(
        'android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT',
        { data: 'package:com.suvrogfz.medibuddy' }
      );
      return;
    }
    await IntentLauncher.startActivityAsync(
      'android.settings.APP_NOTIFICATION_SETTINGS',
      { extra: { 'android.provider.extra.APP_PACKAGE': 'com.suvrogfz.medibuddy' } }
    );
  } catch {
    const notifeeLib = getNotifeeLib();
    if (notifeeLib) {
      await notifeeLib.default.openNotificationSettings();
    }
  }
}

/** Return the ordered list of Android permissions still missing for reliable alarms */
export function getMissingAlarmPermissions(
  status: AlarmReliabilityStatus
): MissingAlarmPermission[] {
  if (!status.isNotifeeActive) return [];
  const missing: MissingAlarmPermission[] = [];
  if (!status.notificationsAllowed) {
    missing.push({
      key: 'notifications',
      label: 'Notifications',
      open: openNotificationSettings,
    });
  }
  if (status.batteryOptimizationEnabled) {
    missing.push({
      key: 'battery',
      label: 'Unrestricted Battery',
      open: openBatteryOptimizationSettings,
    });
  }
  if (!status.exactAlarmAllowed) {
    missing.push({
      key: 'exactAlarm',
      label: 'Exact Alarms',
      open: openExactAlarmSettings,
    });
  }
  if (!status.fullScreenIntentAllowed) {
    missing.push({
      key: 'fullScreenIntent',
      label: 'Full-Screen Lock-Screen Alarm',
      open: openFullScreenIntentSettings,
    });
  }
  return missing;
}

// Track per-boot state in memory (NOT AsyncStorage) so missing permissions are
// re-prompted on every cold boot until configured, without looping in one session.
let hasPromptedPermissionsThisSession = false;
let guidedSetupActive = false;
const attemptedStepsThisSession = new Set<MissingAlarmPermissionKey>();

/**
 * On every boot on Android while any alarm permission is missing (Notifications,
 * Unrestricted Battery, Exact Alarms, Full-Screen Lock-Screen Intent), guide the
 * user through each missing setting one screen at a time.
 */
export async function promptFirstRunAlarmSetup(options?: {
  force?: boolean;
  onResume?: boolean;
}): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (options?.onResume && !guidedSetupActive) return;
  if (!options?.force && !options?.onResume && hasPromptedPermissionsThisSession) return;

  try {
    const status = await getAlarmReliabilityStatus();
    const missing = getMissingAlarmPermissions(status);

    if (missing.length === 0) {
      guidedSetupActive = false;
      attemptedStepsThisSession.clear();
      return;
    }

    if (options?.force) {
      attemptedStepsThisSession.clear();
    }

    const remaining = missing.filter((item) => !attemptedStepsThisSession.has(item.key));
    if (remaining.length === 0) {
      guidedSetupActive = false;
      return;
    }

    const next = remaining[0];
    hasPromptedPermissionsThisSession = true;

    const listText = missing.map((item) => `• ${item.label}`).join('\n');
    const isFollowUp = Boolean(options?.onResume && attemptedStepsThisSession.size > 0);
    const title = isFollowUp
      ? `Next Permission: ${next.label}`
      : 'Keep Medicine Alarms Reliable';
    const message = isFollowUp
      ? `Still needed for reliable alarms:\n${listText}\n\nTap below to configure ${next.label}.`
      : `To ring on time and wake your lock screen, please enable:\n${listText}`;

    Alert.alert(title, message, [
      {
        text: 'Later',
        style: 'cancel',
        onPress: () => {
          guidedSetupActive = false;
        },
      },
      {
        text: `Configure ${remaining.length > 1 ? 'Next' : 'Now'}`,
        onPress: async () => {
          guidedSetupActive = true;
          attemptedStepsThisSession.add(next.key);
          await next.open();
        },
      },
    ]);
  } catch (e) {
    console.warn('Alarm setup prompt failed:', e);
  }
}

/** Mirror notification settings into Android SharedPreferences for native AlarmActivity */
export async function syncAlarmPreferencesToNative(
  settingsOverride?: NotificationSettings
): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const settings = settingsOverride ?? (await getNotificationSettings());
    NativeModules.AlarmLockScreen?.syncAlarmPreferences?.(
      settings.alarmTone,
      settings.soundEnabled,
      settings.vibrationEnabled,
      settings.snoozeDurationMinutes
    );
  } catch {}
}

/** Re-register active recurring triggers so updated tone/channel/snooze label take effect */
export async function refreshActiveAlarmTriggers(): Promise<void> {
  try {
    const activeSchedules = await getTodaySchedules();
    for (const item of activeSchedules) {
      if (!item.effectiveTime) continue;
      const todayLog = await getTodayActionForSchedule(item.schedule.id);
      const alreadyHandledToday =
        todayLog?.action === 'taken' || todayLog?.action === 'skipped';
      await scheduleNotification(
        item.schedule,
        item.medication,
        item.effectiveTime,
        item.preset?.name,
        undefined,
        alreadyHandledToday
      );
    }
  } catch (error) {
    console.warn('Failed to refresh active alarm triggers:', error);
  }
}

/** Get notification settings from AsyncStorage */
export async function getNotificationSettings(): Promise<NotificationSettings> {
  try {
    const json = await AsyncStorage.getItem(SETTINGS_KEY);
    if (json) return { ...DEFAULT_NOTIFICATION_SETTINGS, ...JSON.parse(json) };
  } catch {}
  return DEFAULT_NOTIFICATION_SETTINGS;
}

/** Save notification settings and sync native prefs / active trigger labels */
export async function saveNotificationSettings(
  settings: Partial<NotificationSettings>
): Promise<void> {
  const current = await getNotificationSettings();
  const updated = { ...current, ...settings };
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
  await syncAlarmPreferencesToNative(updated);

  const triggersNeedRefresh =
    updated.snoozeDurationMinutes !== current.snoozeDurationMinutes ||
    updated.alarmTone !== current.alarmTone ||
    updated.soundEnabled !== current.soundEnabled;
  if (triggersNeedRefresh) {
    await refreshActiveAlarmTriggers();
  }
}
