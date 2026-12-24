jest.mock('../../assets/sounds/gentle_chime.wav', () => 'gentle_chime_asset', { virtual: true });
jest.mock('../../assets/sounds/steady_pulse.wav', () => 'steady_pulse_asset', { virtual: true });
jest.mock('../../assets/sounds/bright_alert.wav', () => 'bright_alert_asset', { virtual: true });

describe('Alarm Sound Service', () => {
  const mockPlayer = {
    loop: false,
    volume: 1.0,
    play: jest.fn(),
    pause: jest.fn(),
    release: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPlayer.loop = false;
    mockPlayer.volume = 1.0;
    const { createAudioPlayer } = require('expo-audio');
    createAudioPlayer.mockReturnValue(mockPlayer);
  });

  afterEach(async () => {
    const { stopAlarmTone } = require('../../src/services/alarmSound');
    await stopAlarmTone();
  });

  it('plays a tone with looping enabled', async () => {
    const { playAlarmTone } = require('../../src/services/alarmSound');
    const { createAudioPlayer, setAudioModeAsync } = require('expo-audio');

    await playAlarmTone('gentle_chime');

    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
      })
    );

    expect(createAudioPlayer).toHaveBeenCalled();
    expect(mockPlayer.loop).toBe(true);
    expect(mockPlayer.volume).toBe(1.0);
    expect(mockPlayer.play).toHaveBeenCalled();
  });

  it('previews a tone without looping', async () => {
    const { previewTone } = require('../../src/services/alarmSound');
    const { createAudioPlayer } = require('expo-audio');

    await previewTone('steady_pulse');

    expect(createAudioPlayer).toHaveBeenCalled();
    expect(mockPlayer.loop).toBe(false);
    expect(mockPlayer.play).toHaveBeenCalled();
  });

  it('stopAlarmTone does nothing when no sound is playing', async () => {
    const { stopAlarmTone } = require('../../src/services/alarmSound');
    await expect(stopAlarmTone()).resolves.not.toThrow();
  });
});
