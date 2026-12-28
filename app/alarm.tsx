import React, { useEffect, useCallback, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Vibration,
  Platform,
  TouchableOpacity,
  NativeModules,
  DeviceEventEmitter,
  ScrollView,
} from 'react-native';
import { useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { colors, typography, spacing, borderRadius } from '../src/theme';
import { Button } from '../src/components';
import {
  ALARM_AUTO_STOP_MS,
  ALARM_MAX_AUTO_SNOOZES,
  getNotificationSettings,
  scheduleSnooze,
  dismissActiveAlarmNotifications,
  cancelPendingForSchedule,
} from '../src/services/notifications';
import { playAlarmTone, stopAlarmTone } from '../src/services/alarmSound';
import { logIntake } from '../src/db/intake';
import { formatTime } from '../src/utils/time';

export default function AlarmScreen() {
  const params = useLocalSearchParams<{
    scheduleId: string;
    medicationId: string;
    medicationName: string;
    dosage: string;
    notes: string;
    scheduledTime: string;
    presetName: string;
    daysSummary: string;
    profileId: string;
    profileName: string;
    profileEmoji: string;
    profileAge: string;
    isSnooze: string;
    autoSnoozeCount: string;
  }>();

  const {
    scheduleId = '',
    medicationId = '',
    medicationName = 'Medication',
    dosage = '',
    notes = '',
    scheduledTime = '',
    presetName = '',
    daysSummary = '',
    profileId = '',
    profileName = '',
    profileEmoji = '',
    profileAge = '',
    isSnooze = '',
    autoSnoozeCount = '0',
  } = params;

  const parsedAutoSnoozeCount = Math.max(0, parseInt(autoSnoozeCount || '0', 10) || 0);

  const [snoozeMinutes, setSnoozeMinutes] = useState(10);
  const [silenced, setSilenced] = useState(false);
  const vibrationIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleAutoTimeoutRef = useRef<() => void>(() => {});

  const stopFeedback = useCallback(async () => {
    if (autoStopTimerRef.current) {
      clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
    await stopAlarmTone();
    if (vibrationIntervalRef.current) {
      clearInterval(vibrationIntervalRef.current);
      vibrationIntervalRef.current = null;
    }
    if (Platform.OS !== 'web') Vibration.cancel();
  }, []);

  useEffect(() => {
    let active = true;

    if (Platform.OS === 'android') {
      NativeModules.AlarmLockScreen?.setInAppAlarmActive?.(true);
      NativeModules.AlarmLockScreen?.setInAppAlarmSilenced?.(false);
    }

    const silenceSub = DeviceEventEmitter.addListener('alarmHardwareSilence', () => {
      if (!active) return;
      stopFeedback();
      setSilenced(true);
    });

    async function startAlarm() {
      await dismissActiveAlarmNotifications(scheduleId || undefined);
      const settings = await getNotificationSettings();
      if (!active) return;
      setSnoozeMinutes(settings.snoozeDurationMinutes || 10);

      if (settings.soundEnabled) {
        await playAlarmTone(settings.alarmTone);
      }

      if (settings.vibrationEnabled && Platform.OS !== 'web' && active) {
        vibrationIntervalRef.current = setInterval(() => {
          Vibration.vibrate([0, 500, 300, 500]);
        }, 2500);
      }

      if (active) {
        autoStopTimerRef.current = setTimeout(() => {
          if (active) handleAutoTimeoutRef.current();
        }, ALARM_AUTO_STOP_MS);
      }
    }

    startAlarm();

    return () => {
      active = false;
      silenceSub.remove();
      if (Platform.OS === 'android') {
        NativeModules.AlarmLockScreen?.setInAppAlarmActive?.(false);
      }
      stopFeedback();
    };
  }, [scheduleId, stopFeedback]);

  // Stop audio/vibration immediately if the user navigates to another route/tab
  // while this JS fallback alarm screen remains mounted in the navigation stack.
  useFocusEffect(
    useCallback(() => {
      return () => {
        if (Platform.OS === 'android') {
          NativeModules.AlarmLockScreen?.setInAppAlarmActive?.(false);
        }
        stopFeedback();
        setSilenced(true);
      };
    }, [stopFeedback])
  );

  const dismiss = useCallback(async () => {
    if (Platform.OS === 'android') {
      NativeModules.AlarmLockScreen?.setInAppAlarmActive?.(false);
    }
    await stopFeedback();
    await dismissActiveAlarmNotifications(scheduleId || undefined);
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [scheduleId, stopFeedback]);

  const handleTake = useCallback(async () => {
    try {
      if (scheduleId && medicationId && medicationId !== 'test-med') {
        await logIntake({
          scheduleId,
          medicationId,
          scheduledTime,
          action: 'taken',
        });
        await cancelPendingForSchedule(scheduleId);
      }
    } catch (e) {
      console.warn('Failed to log intake:', e);
    }
    await dismiss();
  }, [scheduleId, medicationId, scheduledTime, dismiss]);

  const handleSnooze = useCallback(async () => {
    try {
      if (scheduleId && medicationId) {
        const settings = await getNotificationSettings();
        await scheduleSnooze(
          {
            id: medicationId,
            name: medicationName,
            dosage,
            notes,
            profileId: profileId || null,
            isActive: true,
            createdAt: '',
            updatedAt: '',
          },
          scheduleId,
          scheduledTime,
          settings.snoozeDurationMinutes,
          { presetName, daysSummary, autoSnoozeCount: 0 }
        );
        if (medicationId !== 'test-med') {
          await logIntake({
            scheduleId,
            medicationId,
            scheduledTime,
            action: 'snoozed',
          });
        }
      }
    } catch (e) {
      console.warn('Failed to snooze:', e);
    }
    await dismiss();
  }, [
    scheduleId,
    medicationId,
    medicationName,
    dosage,
    notes,
    profileId,
    scheduledTime,
    presetName,
    daysSummary,
    dismiss,
  ]);

  const handleAutoTimeout = useCallback(async () => {
    await stopFeedback();
    if (scheduleId && medicationId && parsedAutoSnoozeCount < ALARM_MAX_AUTO_SNOOZES) {
      try {
        const settings = await getNotificationSettings();
        await scheduleSnooze(
          {
            id: medicationId,
            name: medicationName,
            dosage,
            notes,
            profileId: profileId || null,
            isActive: true,
            createdAt: '',
            updatedAt: '',
          },
          scheduleId,
          scheduledTime,
          settings.snoozeDurationMinutes,
          {
            presetName,
            daysSummary,
            autoSnoozeCount: parsedAutoSnoozeCount + 1,
          }
        );
        if (medicationId !== 'test-med') {
          await logIntake({
            scheduleId,
            medicationId,
            scheduledTime,
            action: 'snoozed',
          });
        }
      } catch (e) {
        console.warn('Failed to auto-snooze:', e);
      }
    }
    await dismiss();
  }, [
    stopFeedback,
    scheduleId,
    medicationId,
    parsedAutoSnoozeCount,
    medicationName,
    dosage,
    notes,
    profileId,
    scheduledTime,
    presetName,
    daysSummary,
    dismiss,
  ]);

  useEffect(() => {
    handleAutoTimeoutRef.current = () => {
      handleAutoTimeout();
    };
  }, [handleAutoTimeout]);

  const patientParts: string[] = [];
  if (profileName) {
    patientParts.push(profileEmoji ? `${profileEmoji} ${profileName}` : profileName);
  }
  if (profileAge && profileAge !== '0') {
    patientParts.push(`Age ${profileAge}`);
  }
  const isSnoozedAlarm = isSnooze === 'true';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Status badge */}
        <View style={styles.statusBadge}>
          <Text style={styles.statusBadgeText}>
            {isSnoozedAlarm && parsedAutoSnoozeCount > 0
              ? `💤  AUTO-SNOOZE ${parsedAutoSnoozeCount}/${ALARM_MAX_AUTO_SNOOZES}`
              : isSnoozedAlarm
                ? '💤  SNOOZED REMINDER'
                : '⏰  SCHEDULED ALARM'}
          </Text>
        </View>

        {/* Pill icon */}
        <View style={styles.iconContainer}>
          <Text style={styles.iconEmoji}>💊</Text>
        </View>

        {/* Header */}
        <Text style={styles.title}>
          {isSnoozedAlarm ? 'Snoozed Medicine Alarm' : 'Time for your medicine!'}
        </Text>

        {/* Patient & Medication info */}
        <View style={styles.infoCard}>
          {patientParts.length > 0 ? (
            <View style={styles.profileBadge}>
              <Text style={styles.patientLabel}>PATIENT</Text>
              <Text style={styles.profileBadgeText}>
                {patientParts.join('  •  ')}
              </Text>
            </View>
          ) : null}

          <Text style={styles.medName}>{medicationName}</Text>
          {dosage ? <Text style={styles.medDosage}>Dosage: {dosage}</Text> : null}

          {notes ? (
            <View style={styles.notesBox}>
              <Text style={styles.notesLabel}>📋  INSTRUCTIONS / NOTES</Text>
              <Text style={styles.notesText}>{notes}</Text>
            </View>
          ) : null}

          <View style={styles.divider} />

          {presetName ? (
            <Text style={styles.presetLabel}>{presetName}</Text>
          ) : null}
          {scheduledTime ? (
            <Text style={styles.timeLabel}>{formatTime(scheduledTime)}</Text>
          ) : null}
          {daysSummary ? (
            <Text style={styles.daysLabel}>{daysSummary}</Text>
          ) : null}
        </View>

        {silenced ? (
          <View style={styles.silencedBanner}>
            <Text style={styles.silencedText}>
              🔇  Alarm silenced — tap Take or Snooze
            </Text>
          </View>
        ) : null}

        {/* Action buttons */}
        <View style={styles.actions}>
          <Button
            title="✅  Take Medicine"
            onPress={handleTake}
            size="lg"
            style={styles.takeBtn}
          />
          <Button
            title={`⏰  Snooze ${snoozeMinutes}m`}
            variant="secondary"
            onPress={handleSnooze}
            size="lg"
            style={styles.snoozeBtn}
          />
        </View>

        <Text style={styles.hint}>
          Press Volume or Power to silence the alarm
        </Text>

        {medicationId && medicationId !== 'test-med' ? (
          <TouchableOpacity
            style={styles.detailsLink}
            onPress={async () => {
              await stopFeedback();
              await dismissActiveAlarmNotifications(scheduleId || undefined);
              router.replace(`/medication/${medicationId}`);
            }}
          >
            <Text style={styles.detailsLinkText}>View Medicine Details →</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.primaryDark,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
  },
  statusBadge: {
    backgroundColor: 'rgba(126, 217, 166, 0.2)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs + 2,
    borderRadius: borderRadius.full,
    marginBottom: spacing.lg,
  },
  statusBadgeText: {
    ...typography.caption,
    color: colors.primaryLight,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  iconContainer: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: 'rgba(126, 217, 166, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  iconEmoji: {
    fontSize: 42,
  },
  title: {
    ...typography.h1,
    color: colors.textOnPrimary,
    textAlign: 'center',
    marginBottom: spacing.xl,
  },
  infoCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: borderRadius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    width: '100%',
    marginBottom: spacing.xl,
  },
  profileBadge: {
    backgroundColor: 'rgba(126, 217, 166, 0.2)',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  patientLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.7)',
    letterSpacing: 1,
  },
  profileBadgeText: {
    ...typography.body,
    color: colors.primaryLight,
    fontWeight: '700',
    marginTop: 2,
  },
  medName: {
    fontSize: 28,
    fontWeight: '700',
    color: colors.textOnPrimary,
    textAlign: 'center',
  },
  medDosage: {
    fontSize: 19,
    color: colors.primaryLight,
    marginTop: spacing.xs + 2,
    fontWeight: '600',
  },
  notesBox: {
    width: '100%',
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(126, 217, 166, 0.3)',
    padding: spacing.md,
    marginTop: spacing.md,
  },
  notesLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: 'rgba(126, 217, 166, 0.85)',
    letterSpacing: 0.6,
    marginBottom: spacing.xs,
  },
  notesText: {
    ...typography.body,
    color: 'rgba(255,255,255,0.92)',
    lineHeight: 20,
  },
  divider: {
    width: '100%',
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.16)',
    marginVertical: spacing.lg,
  },
  presetLabel: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.8)',
    fontWeight: '600',
  },
  timeLabel: {
    fontSize: 36,
    fontWeight: '700',
    color: colors.primaryLight,
    marginTop: spacing.xs,
  },
  daysLabel: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.68)',
    marginTop: spacing.xs,
  },
  silencedBanner: {
    width: '100%',
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.5)',
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  silencedText: {
    ...typography.bodySmall,
    color: '#FCD34D',
    fontWeight: '700',
    textAlign: 'center',
  },
  actions: {
    width: '100%',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  takeBtn: {
    backgroundColor: colors.success,
    paddingVertical: spacing.lg + 4,
  },
  snoozeBtn: {
    borderColor: colors.textOnPrimary,
    paddingVertical: spacing.lg + 4,
  },
  hint: {
    ...typography.caption,
    color: 'rgba(255,255,255,0.55)',
    textAlign: 'center',
  },
  detailsLink: {
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  detailsLinkText: {
    ...typography.bodySmall,
    color: colors.primaryLight,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
});
