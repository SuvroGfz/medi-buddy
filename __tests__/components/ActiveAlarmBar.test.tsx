import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { ActiveAlarmBar } from '../../src/components/ActiveAlarmBar';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../src/services/notifications', () => ({
  syncPendingAlarmActions: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/stores/useScheduleStore', () => ({
  useScheduleStore: {
    getState: () => ({
      loadIntakeLogs: jest.fn().mockResolvedValue(undefined),
    }),
  },
}));

describe('ActiveAlarmBar', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as any).OS = 'android';
    NativeModules.AlarmLockScreen = {
      getActiveAlarmState: jest.fn().mockResolvedValue(JSON.stringify({ active: false })),
      performActiveAlarmAction: jest.fn(),
    };
  });

  afterAll(() => {
    (Platform as any).OS = originalOS;
  });

  it('renders nothing when no alarm is active', async () => {
    const view = await render(<ActiveAlarmBar />);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('renders ringing alarm controls with queue count and forwards Take/Snooze/Mute/Open actions', async () => {
    NativeModules.AlarmLockScreen.getActiveAlarmState.mockResolvedValue(
      JSON.stringify({
        active: true,
        isRinging: true,
        isSilenced: false,
        queuedCount: 2,
        payload: {
          scheduleId: 'sched-1',
          medicationName: 'Metformin',
          dosage: '500mg',
          profileName: 'Rahim',
          profileEmoji: '👴',
        },
      })
    );

    const view = await render(<ActiveAlarmBar />);

    expect(await view.findByText(/Rahim • Metformin \(500mg\)/)).toBeTruthy();
    expect(view.getByText(/Ringing • \+2 waiting/)).toBeTruthy();

    await fireEvent.press(view.getByText('Take'));
    await fireEvent.press(view.getByText('Snooze'));
    await fireEvent.press(view.getByText('Mute'));
    await fireEvent.press(view.getByLabelText('Open alarm for Metformin (500mg)'));

    expect(NativeModules.AlarmLockScreen.performActiveAlarmAction).toHaveBeenCalledWith('take');
    expect(NativeModules.AlarmLockScreen.performActiveAlarmAction).toHaveBeenCalledWith('snooze');
    expect(NativeModules.AlarmLockScreen.performActiveAlarmAction).toHaveBeenCalledWith('silence');
    expect(NativeModules.AlarmLockScreen.performActiveAlarmAction).toHaveBeenCalledWith('open');
  });

  it('updates on live event and hides Mute button once alarm is silenced', async () => {
    const view = await render(<ActiveAlarmBar />);

    await act(async () => {
      DeviceEventEmitter.emit(
        'alarmServiceStateChanged',
        JSON.stringify({
          active: true,
          isRinging: false,
          isSilenced: true,
          queuedCount: 0,
          payload: {
            scheduleId: 'sched-1',
            medicationName: 'Metformin',
          },
        })
      );
    });

    expect(await view.findByText(/Silenced/)).toBeTruthy();
    expect(view.queryByText('Mute')).toBeNull();
    expect(view.getByText('Take')).toBeTruthy();
    expect(view.getByText('Snooze')).toBeTruthy();
  });
});
