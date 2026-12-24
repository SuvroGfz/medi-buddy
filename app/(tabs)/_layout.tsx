import React from 'react';
import { Tabs } from 'expo-router';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, useTheme } from '../../src/theme';
import { ProfileSwitcher } from '../../src/components';

export default function TabLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.divider,
          height: 60 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, 6),
          paddingTop: 8,
        },
        tabBarLabel: ({ focused, color, children }) => (
          <View style={styles.labelWrap}>
            <Text style={[styles.labelText, { color, fontWeight: focused ? '700' : '500' }]}>
              {children}
            </Text>
            <View
              style={[
                styles.underline,
                { backgroundColor: focused ? colors.primary : 'transparent' },
              ]}
            />
          </View>
        ),
        headerStyle: {
          backgroundColor: colors.primaryDark,
        },
        headerTintColor: colors.textOnPrimary,
        headerTitleStyle: {
          fontWeight: '700',
          fontSize: 20,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: ({ color }) => (
            <Text style={[styles.tabIcon, { color }]}>🏠</Text>
          ),
          tabBarAccessibilityLabel: 'Today tab - view today\'s medication schedule',
          headerRight: () => <ProfileSwitcher />,
        }}
      />
      <Tabs.Screen
        name="medications"
        options={{
          title: 'Medications',
          tabBarIcon: ({ color }) => (
            <Text style={[styles.tabIcon, { color }]}>💊</Text>
          ),
          tabBarAccessibilityLabel: 'Medications tab - manage your medications',
          headerRight: () => <ProfileSwitcher />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color }) => (
            <Text style={[styles.tabIcon, { color }]}>⚙️</Text>
          ),
          tabBarAccessibilityLabel: 'Settings tab - time presets and notification settings',
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabIcon: {
    fontSize: 22,
  },
  labelWrap: {
    alignItems: 'center',
  },
  labelText: {
    ...typography.caption,
  },
  underline: {
    marginTop: 3,
    height: 2.5,
    width: 24,
    borderRadius: 2,
  },
});
