import { useScheduleStore } from '../../src/stores/useScheduleStore';

const mockUpdateScheduleActive = jest.fn().mockResolvedValue(undefined);
const mockGetScheduleById = jest.fn();
const mockGetTodayActionForSchedule = jest.fn().mockResolvedValue(null);
const mockGetTodaySchedules = jest.fn().mockResolvedValue([]);
const mockGroupSchedulesByTime = jest.fn().mockReturnValue([]);
const mockGetMedicationById = jest.fn();
const mockGetPresetById = jest.fn();
const mockCancelPendingForSchedule = jest.fn().mockResolvedValue(undefined);
const mockScheduleNotification = jest.fn().mockResolvedValue('notif-1');

jest.mock('../../src/db', () => ({
  updateScheduleActive: (...args: any[]) => mockUpdateScheduleActive(...args),
  getScheduleById: (...args: any[]) => mockGetScheduleById(...args),
  getTodayActionForSchedule: (...args: any[]) => mockGetTodayActionForSchedule(...args),
  getTodaySchedules: (...args: any[]) => mockGetTodaySchedules(...args),
  groupSchedulesByTime: (...args: any[]) => mockGroupSchedulesByTime(...args),
  getTodayIntakeLogs: jest.fn().mockResolvedValue([]),
  getSchedulesForMedication: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../src/db/medications', () => ({
  getMedicationById: (...args: any[]) => mockGetMedicationById(...args),
}));

jest.mock('../../src/db/presets', () => ({
  getPresetById: (...args: any[]) => mockGetPresetById(...args),
}));

jest.mock('../../src/services/notifications', () => ({
  cancelPendingForSchedule: (...args: any[]) => mockCancelPendingForSchedule(...args),
  scheduleNotification: (...args: any[]) => mockScheduleNotification(...args),
}));

describe('useScheduleStore.toggleSchedule', () => {
  const sampleSchedule = {
    id: 'sched-1',
    medicationId: 'med-1',
    timePresetId: 'preset-1',
    customTime: null,
    notificationId: 'med_sched-1',
    daysOfWeek: '1,2,3,4,5,6,7',
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };

  const sampleMed = {
    id: 'med-1',
    name: 'Napa',
    dosage: '500mg',
    notes: null,
    profileId: 'p1',
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetScheduleById.mockResolvedValue(sampleSchedule);
    mockGetMedicationById.mockResolvedValue(sampleMed);
    mockGetPresetById.mockResolvedValue({
      id: 'preset-1',
      name: 'Morning',
      time: '08:00',
      icon: '🌅',
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    });
    mockGetTodayActionForSchedule.mockResolvedValue(null);
  });

  it('cancels alarms permanently when a single schedule is paused', async () => {
    await useScheduleStore.getState().toggleSchedule('sched-1', false);

    expect(mockUpdateScheduleActive).toHaveBeenCalledWith('sched-1', false);
    expect(mockCancelPendingForSchedule).toHaveBeenCalledWith('sched-1', false);
    expect(mockScheduleNotification).not.toHaveBeenCalled();
  });

  it('reschedules when a single schedule is enabled and its medication is active', async () => {
    mockGetTodayActionForSchedule.mockResolvedValue({ action: 'taken' });

    await useScheduleStore.getState().toggleSchedule('sched-1', true);

    expect(mockUpdateScheduleActive).toHaveBeenCalledWith('sched-1', true);
    expect(mockScheduleNotification).toHaveBeenCalledWith(
      sampleSchedule,
      sampleMed,
      '08:00',
      'Morning',
      undefined,
      true
    );
  });

  it('does not reschedule when parent medication is paused', async () => {
    mockGetMedicationById.mockResolvedValue({ ...sampleMed, isActive: false });

    await useScheduleStore.getState().toggleSchedule('sched-1', true);

    expect(mockUpdateScheduleActive).toHaveBeenCalledWith('sched-1', true);
    expect(mockScheduleNotification).not.toHaveBeenCalled();
  });
});
