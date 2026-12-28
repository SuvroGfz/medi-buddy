import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet, AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { router } from 'expo-router';
import { ThemeProvider, useTheme } from '../src/theme';
import '../src/services/notifeeBackground';
import {
  getNotifeeLib,
  setupNotifications,
  requestPermissions,
  syncActiveAlarms,
  syncPendingAlarmActions,
  syncAlarmPreferencesToNative,
  handleNotificationAction,
} from '../src/services/notifications';
import { getDatabase } from '../src/db/migrations';
import { isOnboardingComplete } from '../src/services/userProfile';
import { useScheduleStore } from '../src/stores/useScheduleStore';
import { ActiveAlarmBar } from '../src/components';

// Keep the splash screen visible while we load
SplashScreen.preventAutoHideAsync();

// Set up notification handler immediately
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

function RootLayoutInner() {
  const [appReady, setAppReady] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const hasHandledInitialLayout = useRef(false);
  const lastAlarmOpenRef = useRef<{ scheduleId: string; ts: number } | null>(null);
  const { colors, statusBarStyle } = useTheme();

  useEffect(() => {
    async function init() {
      try {
        await getDatabase();
        await setupNotifications();
        await syncAlarmPreferencesToNative();
        await requestPermissions();
        await syncPendingAlarmActions();
        await syncActiveAlarms();
        const onboarded = await isOnboardingComplete();
        setNeedsOnboarding(!onboarded);
      } catch (e) {
        console.error('Initialization error:', e);
      } finally {
        setAppReady(true);
      }
    }
    init();
  }, []);

  const onLayoutReady = useCallback(async () => {
    if (appReady && !hasHandledInitialLayout.current) {
      hasHandledInitialLayout.current = true;
      await SplashScreen.hideAsync();

      // Navigate to onboarding if this is the first launch
      if (needsOnboarding) {
        router.replace('/onboarding');
      }
    }
  }, [appReady, needsOnboarding]);

  const navigateToAlarm = useCallback((data: Record<string, unknown> | undefined) => {
    if (!data?.scheduleId) return;
    const scheduleId = String(data.scheduleId);
    const now = Date.now();
    if (
      lastAlarmOpenRef.current &&
      lastAlarmOpenRef.current.scheduleId === scheduleId &&
      now - lastAlarmOpenRef.current.ts < 2000
    ) {
      return;
    }
    lastAlarmOpenRef.current = { scheduleId, ts: now };

    router.push({
      pathname: '/alarm',
      params: {
        scheduleId,
        medicationId: String(data.medicationId ?? ''),
        medicationName: String(data.medicationName ?? 'Medication'),
        dosage: String(data.dosage ?? ''),
        notes: String(data.notes ?? ''),
        scheduledTime: String(data.scheduledTime ?? ''),
        presetName: String(data.presetName ?? ''),
        daysSummary: String(data.daysSummary ?? ''),
        profileId: String(data.profileId ?? ''),
        profileName: String(data.profileName ?? ''),
        profileEmoji: String(data.profileEmoji ?? ''),
        profileAge: String(data.profileAge ?? ''),
        isSnooze: String(data.isSnooze ?? ''),
        autoSnoozeCount: String(data.autoSnoozeCount ?? '0'),
      },
    });
  }, []);

  useEffect(() => {
    if (!appReady) return;

    const notifeeLib = getNotifeeLib();
    let unsubscribeNotifee: (() => void) | undefined;

    if (notifeeLib) {
      const { default: notifee, EventType } = notifeeLib;

      notifee.getInitialNotification().then((initial) => {
        const actionId = initial?.pressAction?.id;
        if (
          initial?.notification?.data?.scheduleId &&
          (!actionId || actionId === 'default')
        ) {
          navigateToAlarm(initial.notification.data as Record<string, unknown>);
        }
      });

      unsubscribeNotifee = notifee.onForegroundEvent(({ type, detail }) => {
        const data = detail.notification?.data as Record<string, string | number | object> | undefined;
        // When the user is actively using the app, let the notification with
        // Take Now / Snooze action buttons show instead of hijacking the screen.
        if (type === EventType.PRESS) {
          navigateToAlarm(data as Record<string, unknown> | undefined);
        } else if (type === EventType.ACTION_PRESS) {
          handleNotificationAction(
            detail.pressAction?.id,
            data,
            detail.notification?.id
          ).then(() => {
            useScheduleStore.getState().loadIntakeLogs();
          });
        }
      });
    } else {
      Notifications.getLastNotificationResponseAsync().then((response) => {
        if (
          response &&
          response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER
        ) {
          const data = response.notification.request.content.data as Record<string, unknown> | undefined;
          navigateToAlarm(data);
        }
      });
    }

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncPendingAlarmActions().then(() => syncActiveAlarms());
      }
    });

    // Navigate to alarm screen when user taps a notification (Expo Go / iOS)
    const responseSub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
          navigateToAlarm(response.notification.request.content.data as Record<string, unknown>);
        }
      }
    );

    return () => {
      unsubscribeNotifee?.();
      appStateSub.remove();
      responseSub.remove();
    };
  }, [appReady, navigateToAlarm]);

  if (!appReady) {
    return null; // Splash screen is still showing
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.surface }]} onLayout={onLayoutReady}>
      <StatusBar style={statusBarStyle} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.primaryDark },
          headerTintColor: colors.textOnPrimary,
          headerTitleStyle: { fontWeight: '600' },
          contentStyle: { backgroundColor: colors.surface },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="onboarding"
          options={{
            headerShown: false,
            animation: 'fade',
          }}
        />
        <Stack.Screen
          name="medication/add"
          options={{
            title: 'Add Medication',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="medication/[id]"
          options={{
            title: 'Medication Details',
          }}
        />
        <Stack.Screen
          name="preset/add"
          options={{
            title: 'Add Time Preset',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="preset/[id]"
          options={{
            title: 'Edit Time Preset',
          }}
        />
        <Stack.Screen
          name="alarm"
          options={{
            headerShown: false,
            presentation: 'fullScreenModal',
            animation: 'fade',
          }}
        />
        <Stack.Screen
          name="profile/add"
          options={{
            title: 'Add Profile',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="profile/[id]"
          options={{
            title: 'Edit Profile',
          }}
        />
      </Stack>
      <ActiveAlarmBar />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootLayoutInner />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
