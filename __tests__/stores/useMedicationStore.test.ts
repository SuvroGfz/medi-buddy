import { useMedicationStore } from '../../src/stores/useMedicationStore';

const mockUpdateMedication = jest.fn().mockResolvedValue(undefined);
const mockGetMedicationById = jest.fn();
const mockGetSchedulesForMedication = jest.fn();
const mockGetPresetById = jest.fn();
const mockGetTodayActionForSchedule = jest.fn().mockResolvedValue(null);
const mockCancelAllForMedication = jest.fn().mockResolvedValue(undefined);
const mockScheduleNotification = jest.fn().mockResolvedValue('notif-1');

jest.mock('../../src/db', () => ({
  getAllMedications: jest.fn().mockResolvedValue([]),
  createMedication: jest.fn(),
  updateMedication: (...args: any[]) => mockUpdateMedication(...args),
  deleteMedication: jest.fn(),
  searchMedications: jest.fn().mockResolvedValue([]),
  getSchedulesForMedication: (...args: any[]) => mockGetSchedulesForMedication(...args),
  getMedicationById: (...args: any[]) => mockGetMedicationById(...args),
}));

jest.mock('../../src/db/presets', () => ({
  getPresetById: (...args: any[]) => mockGetPresetById(...args),
}));

jest.mock('../../src/db/intake', () => ({
  getTodayActionForSchedule: (...args: any[]) => mockGetTodayActionForSchedule(...args),
}));

jest.mock('../../src/services/notifications', () => ({
  cancelAllForMedication: (...args: any[]) => mockCancelAllForMedication(...args),
  scheduleNotification: (...args: any[]) => mockScheduleNotification(...args),
}));

describe('useMedicationStore.editMedication alarm sync', () => {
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

  const activeSchedule = {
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

  beforeEach(() => {
    jest.clearAllMocks();
    useMedicationStore.setState({ medications: [sampleMed], loading: false, error: null });
    mockGetSchedulesForMedication.mockResolvedValue([activeSchedule]);
    mockGetMedicationById.mockResolvedValue({ ...sampleMed, isActive: true });
    mockGetPresetById.mockResolvedValue({ id: 'preset-1', name: 'Morning', time: '08:00', icon: '🌅', sortOrder: 0, createdAt: '', updatedAt: '' });
    mockGetTodayActionForSchedule.mockResolvedValue(null);
  });

  it('cancels all alarms when a medication is toggled off', async () => {
    await useMedicationStore.getState().editMedication('med-1', { isActive: false });

    expect(mockUpdateMedication).toHaveBeenCalledWith('med-1', { isActive: false });
    expect(mockGetSchedulesForMedication).toHaveBeenCalledWith('med-1');
    expect(mockCancelAllForMedication).toHaveBeenCalledWith([activeSchedule]);
    expect(mockScheduleNotification).not.toHaveBeenCalled();
    expect(useMedicationStore.getState().medications[0].isActive).toBe(false);
  });

  it('reschedules active alarms when a medication is toggled back on', async () => {
    mockGetTodayActionForSchedule.mockResolvedValue({ action: 'taken' });

    await useMedicationStore.getState().editMedication('med-1', { isActive: true });

    expect(mockUpdateMedication).toHaveBeenCalledWith('med-1', { isActive: true });
    expect(mockScheduleNotification).toHaveBeenCalledWith(
      activeSchedule,
      { ...sampleMed, isActive: true },
      '08:00',
      'Morning',
      undefined,
      true
    );
    expect(mockCancelAllForMedication).not.toHaveBeenCalled();
  });
});
