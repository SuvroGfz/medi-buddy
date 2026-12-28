import { NativeModules, Platform } from 'react-native';

const mockCreateTriggerNotification = jest.fn().mockResolvedValue('notif-id');
const mockCancelNotification = jest.fn().mockResolvedValue(undefined);
const mockCancelTriggerNotification = jest.fn().mockResolvedValue(undefined);
const mockCancelDisplayedNotification = jest.fn().mockResolvedValue(undefined);
const mockGetDisplayedNotifications = jest.fn().mockResolvedValue([]);
const mockGetTriggerNotifications = jest.fn().mockResolvedValue([]);
const mockGetNotificationSettings = jest.fn().mockResolvedValue({ android: { alarm: 1 } });
const mockIsBatteryOptimizationEnabled = jest.fn().mockResolvedValue(false);
const mockGetPowerManagerInfo = jest.fn().mockResolvedValue({ manufacturer: 'Google', activity: null });

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    createChannel: jest.fn().mockResolvedValue(undefined),
    requestPermission: jest.fn().mockResolvedValue(undefined),
    createTriggerNotification: (...args: any[]) => mockCreateTriggerNotification(...args),
    cancelNotification: (...args: any[]) => mockCancelNotification(...args),
    cancelTriggerNotification: (...args: any[]) => mockCancelTriggerNotification(...args),
    cancelDisplayedNotification: (...args: any[]) => mockCancelDisplayedNotification(...args),
    getDisplayedNotifications: (...args: any[]) => mockGetDisplayedNotifications(...args),
    getTriggerNotifications: (...args: any[]) => mockGetTriggerNotifications(...args),
    getNotificationSettings: (...args: any[]) => mockGetNotificationSettings(...args),
    isBatteryOptimizationEnabled: (...args: any[]) => mockIsBatteryOptimizationEnabled(...args),
    getPowerManagerInfo: (...args: any[]) => mockGetPowerManagerInfo(...args),
  },
  TriggerType: { TIMESTAMP: 0 },
  AlarmType: { SET_ALARM_CLOCK: 1, SET_AND_ALLOW_WHILE_IDLE: 2 },
  RepeatFrequency: { DAILY: 1, WEEKLY: 2 },
  AndroidCategory: { ALARM: 'alarm' },
  AndroidImportance: { HIGH: 4 },
  AndroidVisibility: { PUBLIC: 1 },
  AndroidNotificationSetting: { ENABLED: 1, DISABLED: 0 },
  AuthorizationStatus: { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2 },
}));

const mockLogIntake = jest.fn().mockResolvedValue(undefined);
jest.mock('../../src/db/intake', () => ({
  logIntake: (...args: any[]) => mockLogIntake(...args),
  getTodayActionForSchedule: jest.fn().mockResolvedValue(null),
}));

jest.mock('../../src/db/profiles', () => ({
  getProfile: jest.fn().mockResolvedValue({
    id: 'p1',
    name: 'Rahim',
    age: 65,
    avatarEmoji: '👴',
    isDefault: true,
    createdAt: '',
  }),
}));

jest.mock('../../src/db/schedules', () => ({
  updateScheduleNotificationId: jest.fn().mockResolvedValue(undefined),
  getSchedulesForPreset: jest.fn().mockResolvedValue([]),
  getTodaySchedules: jest.fn().mockResolvedValue([]),
}));

import {
  scheduleNotification,
  scheduleSnooze,
  scheduleTestAlarm,
  handleNotificationAction,
  cancelAllForMedication,
  getAlarmReliabilityStatus,
  getMissingAlarmPermissions,
  promptFirstRunAlarmSetup,
  syncPendingAlarmActions,
} from '../../src/services/notifications';
import { Alert } from 'react-native';

describe('notifications (USE_FULL_SCREEN_INTENT + reliable Snooze)', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as any).OS = 'android';
    NativeModules.NotifeeApiModule = {};
    NativeModules.AlarmLockScreen = {
      canUseFullScreenIntent: jest.fn().mockResolvedValue(false),
      cancelNativeAlarm: jest.fn(),
      cancelNativeAlarmsForSchedule: jest.fn(),
      cancelNativeSnooze: jest.fn(),
      scheduleNativeAlarm: jest.fn().mockResolvedValue('native-id'),
      getScheduledAlarmScheduleIds: jest.fn().mockResolvedValue('[]'),
      consumePendingAlarmActions: jest.fn().mockResolvedValue('[]'),
      syncAlarmPreferences: jest.fn(),
    };
  });

  afterAll(() => {
    (Platform as any).OS = originalOS;
  });

  it('configures dedicated AlarmActivity fullScreenAction, silent Take Now, and full patient/med data (Notifee fallback)', async () => {
    delete NativeModules.AlarmLockScreen.scheduleNativeAlarm;
    await scheduleNotification(
      {
        id: 'sched-1',
        medicationId: 'med-1',
        timePresetId: 'preset-1',
        customTime: null,
        notificationId: null,
        daysOfWeek: '1,3,5',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'med-1',
        name: 'Metformin',
        dosage: '500mg',
        notes: 'Take after breakfast',
        profileId: 'p1',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      '08:00',
      'Morning'
    );

    expect(mockCreateTriggerNotification).toHaveBeenCalled();
    const payload = mockCreateTriggerNotification.mock.calls[0][0];

    expect(payload.android.timeoutAfter).toBe(60_000);
    expect(payload.android.fullScreenAction).toEqual({
      id: 'default',
      launchActivity: 'com.suvrogfz.medibuddy.AlarmActivity',
      mainComponent: 'MediBuddyAlarm',
    });
    expect(payload.android.actions[0]).toEqual({
      title: 'Take Now',
      pressAction: { id: 'take' },
    });
    expect(payload.android.actions[2]).toEqual({
      title: 'Skip',
      pressAction: { id: 'skip' },
    });
    expect(payload.data).toMatchObject({
      scheduleId: 'sched-1',
      medicationId: 'med-1',
      medicationName: 'Metformin',
      dosage: '500mg',
      notes: 'Take after breakfast',
      presetName: 'Morning',
      daysSummary: 'Mon, Wed, Fri',
      profileName: 'Rahim',
      profileEmoji: '👴',
      profileAge: '65',
    });
  });

  it('schedules deterministic snooze_<scheduleId> and cancels prior snooze first (Notifee fallback)', async () => {
    delete NativeModules.AlarmLockScreen.scheduleNativeAlarm;
    await scheduleSnooze(
      {
        id: 'med-1',
        name: 'Metformin',
        dosage: '500mg',
        notes: 'Take after breakfast',
        profileId: 'p1',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      'sched-1',
      '08:00',
      15,
      { presetName: 'Morning', daysSummary: 'Every day' }
    );

    expect(mockCancelTriggerNotification).toHaveBeenCalledWith('snooze_sched-1');
    expect(NativeModules.AlarmLockScreen.cancelNativeSnooze).toHaveBeenCalledWith('sched-1');

    const payload = mockCreateTriggerNotification.mock.calls[0][0];
    expect(payload.id).toBe('snooze_sched-1');
    expect(payload.data).toMatchObject({
      isSnooze: 'true',
      autoSnoozeCount: '0',
      notes: 'Take after breakfast',
      presetName: 'Morning',
      daysSummary: 'Every day',
      profileAge: '65',
    });

    await scheduleSnooze(
      {
        id: 'med-1',
        name: 'Metformin',
        dosage: '500mg',
        notes: 'Take after breakfast',
        profileId: 'p1',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      'sched-1',
      '08:00',
      15,
      { presetName: 'Morning', daysSummary: 'Every day', autoSnoozeCount: 3 }
    );

    const autoPayload = mockCreateTriggerNotification.mock.calls[1][0];
    expect(autoPayload.title).toContain('Auto-Snoozed (3/5)');
    expect(autoPayload.data.autoSnoozeCount).toBe('3');
  });

  it('handles foreground/background take and snooze actions consistently (Notifee fallback)', async () => {
    delete NativeModules.AlarmLockScreen.scheduleNativeAlarm;
    await handleNotificationAction(
      'snooze',
      {
        scheduleId: 'sched-1',
        medicationId: 'med-1',
        medicationName: 'Metformin',
        dosage: '500mg',
        notes: 'After meal',
        scheduledTime: '08:00',
        presetName: 'Morning',
        daysSummary: 'Every day',
        profileId: 'p1',
      },
      'displayed-1'
    );

    expect(mockCreateTriggerNotification).toHaveBeenCalled();
    expect(mockLogIntake).toHaveBeenCalledWith({
      scheduleId: 'sched-1',
      medicationId: 'med-1',
      scheduledTime: '08:00',
      action: 'snoozed',
    });
    expect(mockCancelDisplayedNotification).toHaveBeenCalledWith('displayed-1');

    jest.clearAllMocks();

    await handleNotificationAction(
      'take',
      {
        scheduleId: 'sched-1',
        medicationId: 'med-1',
        scheduledTime: '08:00',
      },
      'displayed-2'
    );

    expect(mockLogIntake).toHaveBeenCalledWith({
      scheduleId: 'sched-1',
      medicationId: 'med-1',
      scheduledTime: '08:00',
      action: 'taken',
    });
    expect(mockCancelDisplayedNotification).toHaveBeenCalledWith('displayed-2');

    jest.clearAllMocks();

    await handleNotificationAction(
      'skip',
      {
        scheduleId: 'sched-1',
        medicationId: 'med-1',
        scheduledTime: '08:00',
      },
      'displayed-3'
    );

    expect(mockLogIntake).toHaveBeenCalledWith({
      scheduleId: 'sched-1',
      medicationId: 'med-1',
      scheduledTime: '08:00',
      action: 'skipped',
    });
    expect(mockCancelDisplayedNotification).toHaveBeenCalledWith('displayed-3');
  });

  it('cancels deterministic Notifee trigger IDs, snoozes, and native alarms when disabling a medication', async () => {
    await cancelAllForMedication([
      {
        id: 'sched-1',
        medicationId: 'med-1',
        timePresetId: 'preset-1',
        customTime: null,
        notificationId: 'med_sched-1',
        daysOfWeek: '1,2,3,4,5,6,7',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
    ]);

    expect(mockCancelTriggerNotification).toHaveBeenCalledWith('med_sched-1');
    expect(mockCancelTriggerNotification).toHaveBeenCalledWith('snooze_sched-1');
    expect(mockCancelTriggerNotification).toHaveBeenCalledWith('med_sched-1_d1');
    expect(mockCancelTriggerNotification).toHaveBeenCalledWith('med_sched-1_d7');
    expect(NativeModules.AlarmLockScreen.cancelNativeSnooze).toHaveBeenCalledWith('sched-1');
  });

  it('lists all missing alarm permissions and prompts on boot without persisting suppression', async () => {
    mockGetNotificationSettings.mockResolvedValueOnce({
      authorizationStatus: 0,
      android: { alarm: 0 },
    });
    mockIsBatteryOptimizationEnabled.mockResolvedValueOnce(true);

    const status = await getAlarmReliabilityStatus();
    expect(status.notificationsAllowed).toBe(false);
    expect(status.exactAlarmAllowed).toBe(false);
    expect(status.batteryOptimizationEnabled).toBe(true);
    expect(status.fullScreenIntentAllowed).toBe(false);

    const missing = getMissingAlarmPermissions(status);
    expect(missing.map((m) => m.key)).toEqual([
      'notifications',
      'battery',
      'exactAlarm',
      'fullScreenIntent',
    ]);

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockGetNotificationSettings.mockResolvedValueOnce({
      authorizationStatus: 0,
      android: { alarm: 0 },
    });
    mockIsBatteryOptimizationEnabled.mockResolvedValueOnce(true);

    await promptFirstRunAlarmSetup({ force: true });
    expect(alertSpy).toHaveBeenCalledWith(
      'Keep Medicine Alarms Reliable',
      expect.stringContaining('• Full-Screen Lock-Screen Alarm'),
      expect.any(Array)
    );
    alertSpy.mockRestore();
  });

  it('reports real fullScreenIntentAllowed from AlarmLockScreen.canUseFullScreenIntent', async () => {
    const status = await getAlarmReliabilityStatus();
    expect(status.fullScreenIntentAllowed).toBe(false);
    expect(NativeModules.AlarmLockScreen.canUseFullScreenIntent).toHaveBeenCalled();
  });

  it('drains pending native alarm actions queued by AlarmActivity / AlarmSnoozeReceiver', async () => {
    NativeModules.AlarmLockScreen.consumePendingAlarmActions.mockResolvedValue(
      JSON.stringify([
        { action: 'taken', scheduleId: 'sched-1', medicationId: 'med-1', scheduledTime: '08:00' },
        { action: 'snoozed', scheduleId: 'sched-2', medicationId: 'med-2', scheduledTime: '09:00' },
        { action: 'skipped', scheduleId: 'sched-3', medicationId: 'med-3', scheduledTime: '10:00' },
      ])
    );

    await syncPendingAlarmActions();

    expect(mockLogIntake).toHaveBeenCalledWith({
      scheduleId: 'sched-1',
      medicationId: 'med-1',
      scheduledTime: '08:00',
      action: 'taken',
    });
    expect(mockLogIntake).toHaveBeenCalledWith({
      scheduleId: 'sched-2',
      medicationId: 'med-2',
      scheduledTime: '09:00',
      action: 'snoozed',
    });
    expect(mockLogIntake).toHaveBeenCalledWith({
      scheduleId: 'sched-3',
      medicationId: 'med-3',
      scheduledTime: '10:00',
      action: 'skipped',
    });
  });

  it('uses a deterministic test-alarm id and cancels prior test alarms before scheduling', async () => {
    await scheduleTestAlarm(5);

    expect(mockCancelTriggerNotification).toHaveBeenCalledWith('test-alarm');
    expect(NativeModules.AlarmLockScreen.cancelNativeAlarmsForSchedule).toHaveBeenCalledWith('test-alarm');
    expect(NativeModules.AlarmLockScreen.cancelNativeSnooze).toHaveBeenCalledWith('test-alarm');
    expect(NativeModules.AlarmLockScreen.scheduleNativeAlarm).toHaveBeenCalledTimes(1);
    const nativePayload = JSON.parse(
      NativeModules.AlarmLockScreen.scheduleNativeAlarm.mock.calls[0][0]
    );
    expect(nativePayload).toMatchObject({
      id: 'test-alarm',
      scheduleId: 'test-alarm',
      medicationId: 'test-med',
      repeatFrequency: 'none',
    });
    expect(mockCreateTriggerNotification).not.toHaveBeenCalled();
  });

  it('routes scheduled alarms through native AlarmService FIFO scheduler on Android native builds', async () => {
    await scheduleNotification(
      {
        id: 'sched-native',
        medicationId: 'med-1',
        timePresetId: 'preset-1',
        customTime: null,
        notificationId: null,
        daysOfWeek: '1,2,3,4,5,6,7',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'med-1',
        name: 'Metformin',
        dosage: '500mg',
        notes: 'After breakfast',
        profileId: 'p1',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      '08:30',
      'Morning'
    );

    expect(mockCreateTriggerNotification).not.toHaveBeenCalled();
    expect(NativeModules.AlarmLockScreen.scheduleNativeAlarm).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(
      NativeModules.AlarmLockScreen.scheduleNativeAlarm.mock.calls[0][0]
    );
    expect(payload).toMatchObject({
      id: 'med_sched-native',
      scheduleId: 'sched-native',
      medicationName: 'Metformin',
      repeatFrequency: 'daily',
      hour: 8,
      minute: 30,
      profileName: 'Rahim',
    });
  });

  it('cancels native alarms for schedule when disabling a medication without calling cancelNativeAlarmsForSchedule on snooze', async () => {
    await scheduleSnooze(
      {
        id: 'med-1',
        name: 'Metformin',
        dosage: '500mg',
        notes: 'After meal',
        profileId: 'p1',
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      'sched-1',
      '08:00',
      10
    );

    expect(NativeModules.AlarmLockScreen.cancelNativeAlarmsForSchedule).not.toHaveBeenCalled();
    expect(NativeModules.AlarmLockScreen.cancelNativeAlarm).toHaveBeenCalledWith('snooze_sched-1');
    const payload = JSON.parse(
      NativeModules.AlarmLockScreen.scheduleNativeAlarm.mock.calls[0][0]
    );
    expect(payload).toMatchObject({
      id: 'snooze_sched-1',
      scheduleId: 'sched-1',
      isSnooze: 'true',
      repeatFrequency: 'none',
    });
  });
});
