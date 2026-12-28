import { create } from 'zustand';
import { ScheduleWithDetails, TimeGroup, IntakeLog, MedicationSchedule } from '../types';
import * as db from '../db';
import { getMedicationById } from '../db/medications';
import { getPresetById } from '../db/presets';
import { cancelPendingForSchedule, scheduleNotification } from '../services/notifications';

interface ScheduleState {
  todaySchedules: ScheduleWithDetails[];
  timeGroups: TimeGroup[];
  intakeLogs: IntakeLog[];
  loading: boolean;
  error: string | null;

  loadTodaySchedules: (profileId?: string) => Promise<void>;
  loadIntakeLogs: () => Promise<void>;
  addSchedule: (data: {
    medicationId: string;
    timePresetId?: string;
    customTime?: string;
    daysOfWeek?: string;
  }) => Promise<MedicationSchedule>;
  toggleSchedule: (id: string, isActive: boolean) => Promise<void>;
  removeSchedule: (id: string) => Promise<void>;
  logAction: (data: {
    scheduleId: string;
    medicationId: string;
    scheduledTime: string;
    action: 'taken' | 'skipped' | 'snoozed';
  }) => Promise<void>;
  getSchedulesForMedication: (medicationId: string) => Promise<MedicationSchedule[]>;
}

export const useScheduleStore = create<ScheduleState>((set, get) => ({
  todaySchedules: [],
  timeGroups: [],
  intakeLogs: [],
  loading: false,
  error: null,

  loadTodaySchedules: async (profileId?: string) => {
    set({ loading: true, error: null });
    try {
      const todaySchedules = await db.getTodaySchedules(profileId);
      const timeGroups = db.groupSchedulesByTime(todaySchedules);
      set({ todaySchedules, timeGroups, loading: false });
    } catch (e: any) {
      set({ error: e.message, loading: false });
    }
  },

  loadIntakeLogs: async () => {
    try {
      const intakeLogs = await db.getTodayIntakeLogs();
      set({ intakeLogs });
    } catch (e: any) {
      set({ error: e.message });
    }
  },

  addSchedule: async (data) => {
    try {
      const schedule = await db.createSchedule(data);

      // Schedule the notification
      if (data.timePresetId || data.customTime) {
        const { getMedicationById } = await import('../db/medications');
        const { getPresetById } = await import('../db/presets');
        const { scheduleNotification } = await import('../services/notifications');

        const medication = await getMedicationById(data.medicationId);
        let effectiveTime = data.customTime;
        let presetName: string | undefined;

        if (data.timePresetId) {
          const preset = await getPresetById(data.timePresetId);
          if (preset) {
            effectiveTime = preset.time;
            presetName = preset.name;
          }
        }

        if (medication && medication.isActive && effectiveTime) {
          await scheduleNotification(schedule, medication, effectiveTime, presetName);
        }
      }

      // Reload
      const todaySchedules = await db.getTodaySchedules();
      const timeGroups = db.groupSchedulesByTime(todaySchedules);
      set({ todaySchedules, timeGroups });

      return schedule;
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  toggleSchedule: async (id, isActive) => {
    try {
      await db.updateScheduleActive(id, isActive);

      if (!isActive) {
        await cancelPendingForSchedule(id, false);
      } else {
        const schedule = await db.getScheduleById(id);
        if (schedule) {
          const medication = await getMedicationById(schedule.medicationId);
          let effectiveTime = schedule.customTime ?? undefined;
          let presetName: string | undefined;

          if (schedule.timePresetId) {
            const preset = await getPresetById(schedule.timePresetId);
            if (preset) {
              effectiveTime = preset.time;
              presetName = preset.name;
            }
          }

          if (medication && medication.isActive && effectiveTime) {
            const todayLog = await db.getTodayActionForSchedule(id);
            const alreadyHandledToday =
              todayLog?.action === 'taken' || todayLog?.action === 'skipped';
            await scheduleNotification(
              schedule,
              medication,
              effectiveTime,
              presetName,
              undefined,
              alreadyHandledToday
            );
          }
        }
      }

      const todaySchedules = await db.getTodaySchedules();
      const timeGroups = db.groupSchedulesByTime(todaySchedules);
      set({ todaySchedules, timeGroups });
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  removeSchedule: async (id) => {
    try {
      // Cancel all triggers & snoozes permanently for this deleted schedule
      const { cancelPendingForSchedule } = await import('../services/notifications');
      await cancelPendingForSchedule(id, false);

      await db.deleteSchedule(id);

      const todaySchedules = await db.getTodaySchedules();
      const timeGroups = db.groupSchedulesByTime(todaySchedules);
      set({ todaySchedules, timeGroups });
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  logAction: async (data) => {
    try {
      await db.logIntake(data);

      if (data.action === 'snoozed') {
        const { getMedicationById } = await import('../db/medications');
        const { scheduleSnooze } = await import('../services/notifications');
        const medication = await getMedicationById(data.medicationId);
        if (medication) {
          const match = get().todaySchedules.find(
            (s) => s.schedule.id === data.scheduleId
          );
          await scheduleSnooze(medication, data.scheduleId, data.scheduledTime, undefined, {
            presetName: match?.preset?.name ?? '',
            daysSummary: match?.schedule.daysOfWeek ?? '',
          });
        }
      } else if (data.action === 'taken' || data.action === 'skipped') {
        // Remove any pending/snoozed alarm for this schedule so it won't still go off
        const { cancelPendingForSchedule } = await import('../services/notifications');
        await cancelPendingForSchedule(data.scheduleId);
      }

      const intakeLogs = await db.getTodayIntakeLogs();
      set({ intakeLogs });
    } catch (e: any) {
      set({ error: e.message });
      throw e;
    }
  },

  getSchedulesForMedication: async (medicationId) => {
    return db.getSchedulesForMedication(medicationId);
  },
}));
