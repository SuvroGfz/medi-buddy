import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  NativeModules,
  DeviceEventEmitter,
  AppState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { borderRadius, spacing, typography, colors } from '../theme';
import { syncPendingAlarmActions } from '../services/notifications';
import { useScheduleStore } from '../stores/useScheduleStore';

interface ActiveAlarmPayload {
  scheduleId?: string;
  medicationName?: string;
  dosage?: string;
  profileName?: string;
  profileEmoji?: string;
  isSnooze?: string;
}

interface ActiveAlarmState {
  active: boolean;
  isRinging: boolean;
  isSilenced: boolean;
  queuedCount: number;
  payload?: ActiveAlarmPayload;
}

const INACTIVE_STATE: ActiveAlarmState = {
  active: false,
  isRinging: false,
  isSilenced: false,
  queuedCount: 0,
};

function parseAlarmState(raw: string | undefined): ActiveAlarmState {
  if (!raw) return INACTIVE_STATE;
  try {
    const parsed = JSON.parse(raw);
    return {
      active: Boolean(parsed?.active && parsed?.payload),
      isRinging: Boolean(parsed?.isRinging),
      isSilenced: Boolean(parsed?.isSilenced),
      queuedCount: Number(parsed?.queuedCount) || 0,
      payload: parsed?.payload,
    };
  } catch {
    return INACTIVE_STATE;
  }
}

/**
 * Floating persistent alarm bar rendered above every screen in MediBuddy while
 * native AlarmService has an active alarm (ringing or silenced), so switching
 * tabs or viewing medication details never hides Take / Snooze / Mute controls.
 */
export function ActiveAlarmBar() {
  const insets = useSafeAreaInsets();
  const [alarmState, setAlarmState] = useState<ActiveAlarmState>(INACTIVE_STATE);
  const lastScheduleIdRef = useRef<string | undefined>(undefined);

  const applyState = useCallback((next: ActiveAlarmState) => {
    const prevScheduleId = lastScheduleIdRef.current;
    const nextScheduleId = next.active ? next.payload?.scheduleId : undefined;
    lastScheduleIdRef.current = nextScheduleId;
    setAlarmState(next);

    // Refresh intake logs when an alarm resolves or advances to the next queued dose
    if (prevScheduleId && prevScheduleId !== nextScheduleId) {
      syncPendingAlarmActions().then(() => {
        useScheduleStore.getState().loadIntakeLogs();
      });
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    let cancelled = false;
    let stateVersion = 0;
    const fetchState = () => {
      const getter = NativeModules.AlarmLockScreen?.getActiveAlarmState;
      if (typeof getter !== 'function') return;
      const reqVersion = stateVersion;
      Promise.resolve(getter())
        .then((raw: string | undefined) => {
          if (!cancelled && reqVersion === stateVersion) {
            applyState(parseAlarmState(raw));
          }
        })
        .catch(() => {});
    };

    fetchState();

    const sub = DeviceEventEmitter.addListener(
      'alarmServiceStateChanged',
      (raw: string) => {
        if (!cancelled) {
          stateVersion += 1;
          applyState(parseAlarmState(raw));
        }
      }
    );

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        fetchState();
      }
    });

    return () => {
      cancelled = true;
      sub.remove();
      appStateSub.remove();
    };
  }, [applyState]);

  const sendAction = (action: 'take' | 'snooze' | 'skip' | 'silence' | 'open') => {
    NativeModules.AlarmLockScreen?.performActiveAlarmAction?.(action);
  };

  if (Platform.OS !== 'android' || !alarmState.active || !alarmState.payload) {
    return null;
  }

  const { medicationName = 'Medication', dosage = '', profileName = '', profileEmoji = '' } =
    alarmState.payload;
  const medLabel = dosage ? `${medicationName} (${dosage})` : medicationName;
  const statusLabel = alarmState.isRinging
    ? 'Ringing'
    : alarmState.isSilenced
      ? 'Silenced'
      : 'Active';
  const queueLabel =
    alarmState.queuedCount > 0 ? ` • +${alarmState.queuedCount} waiting` : '';
  const patientLabel = profileName
    ? `${profileEmoji ? `${profileEmoji} ` : ''}${profileName} • `
    : '';

  return (
    <View
      style={[
        styles.container,
        { top: Math.max(insets.top, 8) + 6 },
      ]}
      accessibilityRole="alert"
    >
      <TouchableOpacity
        style={styles.infoRow}
        onPress={() => sendAction('open')}
        accessibilityRole="button"
        accessibilityLabel={`Open alarm for ${medLabel}`}
      >
        <Text style={styles.icon}>{alarmState.isRinging ? '🔔' : '🔇'}</Text>
        <View style={styles.textWrap}>
          <Text style={styles.title} numberOfLines={1}>
            {patientLabel}
            {medLabel}
          </Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {statusLabel}
            {queueLabel} — tap for full screen
          </Text>
        </View>
      </TouchableOpacity>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.btn, styles.takeBtn]}
          onPress={() => sendAction('take')}
          accessibilityRole="button"
          accessibilityLabel="Take medicine now"
        >
          <Text style={styles.btnText}>Take</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, styles.snoozeBtn]}
          onPress={() => sendAction('snooze')}
          accessibilityRole="button"
          accessibilityLabel="Snooze alarm"
        >
          <Text style={styles.btnText}>Snooze</Text>
        </TouchableOpacity>
        {alarmState.isRinging ? (
          <TouchableOpacity
            style={[styles.btn, styles.muteBtn]}
            onPress={() => sendAction('silence')}
            accessibilityRole="button"
            accessibilityLabel="Mute alarm sound"
          >
            <Text style={styles.btnText}>Mute</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    zIndex: 999,
    elevation: 12,
    backgroundColor: colors.primaryDark,
    borderRadius: borderRadius.lg,
    borderWidth: 1.5,
    borderColor: colors.primaryLight,
    padding: spacing.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  icon: {
    fontSize: 22,
  },
  textWrap: {
    flex: 1,
  },
  title: {
    ...typography.bodySmall,
    color: colors.textOnPrimary,
    fontWeight: '700',
  },
  subtitle: {
    ...typography.caption,
    color: colors.primaryLight,
    marginTop: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  btn: {
    flex: 1,
    minHeight: 36,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  takeBtn: {
    backgroundColor: colors.success,
  },
  snoozeBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.5)',
  },
  muteBtn: {
    backgroundColor: 'rgba(245, 158, 11, 0.85)',
  },
  btnText: {
    ...typography.caption,
    color: colors.textOnPrimary,
    fontWeight: '700',
  },
});
