import { AlarmToneKey } from '../types';

const TONE_FILES: Record<AlarmToneKey, any> = {
  gentle_chime: require('../../assets/sounds/gentle_chime.wav'),
  steady_pulse: require('../../assets/sounds/steady_pulse.wav'),
  bright_alert: require('../../assets/sounds/bright_alert.wav'),
};

let currentSound: any = null;

let _audioAPI: any | null | undefined = undefined;

/**
 * Lazily load the expo-av Audio API at call time.
 *
 * In Expo Go (SDK 53+) the ExponentAV native module is absent, so importing
 * expo-av at the top level crashes the app. We guard with a try-catch around
 * the static require — Metro can analyze it, and if the native module is
 * missing at runtime the catch returns null gracefully.
 */
function getAudioAPI(): any | null {
  if (_audioAPI !== undefined) return _audioAPI;
  try {
    // Check native module existence BEFORE requiring expo-av, because expo-av
    // calls requireNativeModule('ExponentAV') at module evaluation time.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo-modules-core');
    if (!requireOptionalNativeModule('ExponentAV')) {
      _audioAPI = null;
      return null;
    }

    // Static require so Metro can resolve it; only executed when ExponentAV exists.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Audio } = require('expo-av');
    if (Audio?.Sound) {
      _audioAPI = Audio;
      return Audio;
    }
    _audioAPI = null;
    return null;
  } catch {
    _audioAPI = null;
    return null;
  }
}

/** Play the selected alarm tone in a loop */
export async function playAlarmTone(tone: AlarmToneKey): Promise<void> {
  const Audio = getAudioAPI();
  if (!Audio) return;

  try {
    await stopAlarmTone();

    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: true,
      shouldDuckAndroid: false,
    });

    const { sound } = await Audio.Sound.createAsync(TONE_FILES[tone], {
      isLooping: true,
      volume: 1.0,
      shouldPlay: true,
    });

    currentSound = sound;
  } catch (e) {
    console.warn('Failed to play alarm tone:', e);
  }
}

/** Stop any currently playing alarm tone */
export async function stopAlarmTone(): Promise<void> {
  try {
    if (currentSound) {
      await currentSound.stopAsync();
      await currentSound.unloadAsync();
      currentSound = null;
    }
  } catch (e) {
    console.warn('Failed to stop alarm tone:', e);
  }
}

/** Play a short preview of a tone (for settings) */
export async function previewTone(tone: AlarmToneKey): Promise<void> {
  const Audio = getAudioAPI();
  if (!Audio) return;

  try {
    await stopAlarmTone();

    const { sound } = await Audio.Sound.createAsync(TONE_FILES[tone], {
      isLooping: false,
      volume: 1.0,
      shouldPlay: true,
    });

    currentSound = sound;

    // Stop after 3 seconds
    setTimeout(() => {
      stopAlarmTone();
    }, 3000);
  } catch (e) {
    console.warn('Failed to preview tone:', e);
  }
}
