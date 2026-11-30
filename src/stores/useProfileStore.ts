import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Profile,
  getAllProfiles,
  addProfile,
  setDefaultProfile,
} from '../db/profiles';
import { getUserProfile } from '../services/userProfile';
import { getDatabase } from '../db/migrations';

export const ACTIVE_PROFILE_KEY = '@medibuddy_active_profile_id';

interface ProfileState {
  profiles: Profile[];
  activeProfile: Profile | null;
  loading: boolean;

  loadProfiles: () => Promise<void>;
  selectProfile: (profile: Profile) => Promise<void>;
}

export const useProfileStore = create<ProfileState>((set) => ({
  profiles: [],
  activeProfile: null,
  loading: false,

  loadProfiles: async () => {
    set({ loading: true });
    try {
      let all = await getAllProfiles();

      // If fresh install completed onboarding after v4 migration ran,
      // seed the default profile from AsyncStorage into the profiles table.
      if (all.length === 0) {
        const legacyUser = await getUserProfile();
        if (legacyUser) {
          const created = await addProfile(legacyUser.name, legacyUser.age, '👤');
          await setDefaultProfile(created.id);
          const db = await getDatabase();
          await db.runAsync(
            'UPDATE medications SET profile_id = ? WHERE profile_id IS NULL',
            created.id
          );
          all = await getAllProfiles();
        }
      }

      const savedId = await AsyncStorage.getItem(ACTIVE_PROFILE_KEY);
      const active =
        all.find((p) => p.id === savedId) ??
        all.find((p) => p.isDefault) ??
        all[0] ??
        null;

      if (active && active.id !== savedId) {
        await AsyncStorage.setItem(ACTIVE_PROFILE_KEY, active.id);
      }

      set({ profiles: all, activeProfile: active, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  selectProfile: async (profile: Profile) => {
    await AsyncStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
    set({ activeProfile: profile });
  },
}));
