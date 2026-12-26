import { create } from 'zustand';
import { Medication } from '../types';
import * as db from '../db';
import { getPresetById } from '../db/presets';
import { getTodayActionForSchedule } from '../db/intake';
import { cancelAllForMedication, scheduleNotification } from '../services/notifications';

interface MedicationState {
  medications: Medication[];
  loading: boolean;
  error: string | null;

  loadMedications: (profileId?: string) => Promise<void>;
  addMedication: (data: Pick<Medication, 'name'> & Partial<Pick<Medication, 'dosage' | 'notes'>> & { profileId?: string }) => Promise<Medication>;
  editMedication: (id: string, data: Partial<Pick<Medication, 'name' | 'dosage' | 'notes' | 'isActive'>>) => Promise<void>;
  removeMedication: (id: string) => Promise<void>;
  searchMedications: (query: string, profileId?: string) => Promise<void>;
}

export const useMedicationStore = create<MedicationState>((set, get) => ({
  medications: [],
  loading: false,
  error: null,

  loadMedications: async (profileId?: string) => {
    set({ loading: true, error: null });
    try {
      const medications = await db.getAllMedications(false, profileId);
      set({ medications, loading: false });
    } catch (e: any) {
      set({ error: e.message, loading: false });
    }
  },

  addMedication: async (data) => {
    try {
      const medication = await db.createMedication(data);
      set((state) => ({
        medications: [...state.medications, medication].sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
      }));
      return medication;
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  editMedication: async (id, data) => {
    try {
      await db.updateMedication(id, data);

      if (data.isActive === false) {
        const schedules = await db.getSchedulesForMedication(id);
        await cancelAllForMedication(schedules);
      } else if (data.isActive === true) {
        const updatedMed = await db.getMedicationById(id);
        if (updatedMed) {
          const schedules = await db.getSchedulesForMedication(id);

          for (const schedule of schedules) {
            if (!schedule.isActive) continue;
            let effectiveTime = schedule.customTime ?? undefined;
            let presetName: string | undefined;
            if (schedule.timePresetId) {
              const preset = await getPresetById(schedule.timePresetId);
              if (preset) {
                effectiveTime = preset.time;
                presetName = preset.name;
              }
            }
            if (effectiveTime) {
              const todayLog = await getTodayActionForSchedule(schedule.id);
              const alreadyHandledToday =
                todayLog?.action === 'taken' || todayLog?.action === 'skipped';
              await scheduleNotification(
                schedule,
                updatedMed,
                effectiveTime,
                presetName,
                undefined,
                alreadyHandledToday
              );
            }
          }
        }
      }

      set((state) => ({
        medications: state.medications.map((m) =>
          m.id === id ? { ...m, ...data, updatedAt: new Date().toISOString() } : m
        ),
      }));
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  removeMedication: async (id) => {
    try {
      // Cancel notifications for this medication's schedules
      const schedules = await db.getSchedulesForMedication(id);
      const { cancelAllForMedication } = await import('../services/notifications');
      await cancelAllForMedication(schedules);

      await db.deleteMedication(id);
      set((state) => ({
        medications: state.medications.filter((m) => m.id !== id),
      }));
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  searchMedications: async (query, profileId?: string) => {
    set({ loading: true });
    try {
      const medications = query
        ? await db.searchMedications(query, profileId)
        : await db.getAllMedications(false, profileId);
      set({ medications, loading: false });
    } catch (e: any) {
      set({ error: e.message, loading: false });
    }
  },
}));
