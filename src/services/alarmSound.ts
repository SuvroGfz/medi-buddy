import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from 'expo-audio';
import { AlarmToneKey } from '../types';

const TONE_FILES: Record<AlarmToneKey, number> = {
  gentle_chime: require('../../assets/sounds/gentle_chime.wav'),
  steady_pulse: require('../../assets/sounds/steady_pulse.wav'),
  bright_alert: require('../../assets/sounds/bright_alert.wav'),
};

let currentPlayer: AudioPlayer | null = null;
let previewTimer: ReturnType<typeof setTimeout> | null = null;

/** Play the selected alarm tone in a loop */
export async function playAlarmTone(tone: AlarmToneKey): Promise<void> {
  try {
    await stopAlarmTone();

    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    });

    const player = createAudioPlayer(TONE_FILES[tone]);
    player.loop = true;
    player.volume = 1.0;
    player.play();

    currentPlayer = player;
  } catch (e) {
    console.warn('Failed to play alarm tone:', e);
  }
}

/** Stop any currently playing alarm tone */
export async function stopAlarmTone(): Promise<void> {
  if (previewTimer) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  try {
    if (currentPlayer) {
      currentPlayer.pause();
      currentPlayer.release();
      currentPlayer = null;
    }
  } catch (e) {
    console.warn('Failed to stop alarm tone:', e);
  }
}

/** Play a short preview of a tone (for settings) */
export async function previewTone(tone: AlarmToneKey): Promise<void> {
  try {
    await stopAlarmTone();

    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    });

    const player = createAudioPlayer(TONE_FILES[tone]);
    player.loop = false;
    player.volume = 1.0;
    player.play();

    currentPlayer = player;

    // Stop after 3 seconds
    previewTimer = setTimeout(() => {
      stopAlarmTone();
    }, 3000);
  } catch (e) {
    console.warn('Failed to preview tone:', e);
  }
}
