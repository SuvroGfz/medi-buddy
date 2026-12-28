const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withMainApplication,
  withMainActivity,
  withAppBuildGradle,
  withDangerousMod,
  AndroidConfig,
} = require('@expo/config-plugins');
const {
  ALARM_LOCK_SCREEN_KT,
  ALARM_BOOT_RECEIVER_KT,
  ALARM_SNOOZE_RECEIVER_KT,
  ALARM_SERVICE_KT,
  ALARM_ACTIVITY_KT,
} = require('./alarmKotlin');

const REMOVED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.RECORD_AUDIO',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

const ALARM_PERMISSIONS = [
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.VIBRATE',
];

const SOUND_FILES = [
  'gentle_chime.wav',
  'steady_pulse.wav',
  'bright_alert.wav',
];

const DRAWABLES = {
  'alarm_card_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#22FFFFFF" />
  <corners android:radius="20dp" />
  <stroke android:width="1dp" android:color="#33FFFFFF" />
</shape>`,
  'alarm_badge_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#337ED9A6" />
  <corners android:radius="999dp" />
</shape>`,
  'alarm_icon_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="oval">
  <solid android:color="#337ED9A6" />
</shape>`,
  'alarm_notes_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#26000000" />
  <corners android:radius="12dp" />
  <stroke android:width="1dp" android:color="#337ED9A6" />
</shape>`,
  'alarm_silenced_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#33F59E0B" />
  <corners android:radius="12dp" />
  <stroke android:width="1dp" android:color="#88F59E0B" />
</shape>`,
  'alarm_btn_take_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#2E7D32" />
  <corners android:radius="14dp" />
</shape>`,
  'alarm_btn_snooze_bg.xml': `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="#1AFFFFFF" />
  <corners android:radius="14dp" />
  <stroke android:width="1.5dp" android:color="#FFFFFFFF" />
</shape>`,
};

const ACTIVITY_ALARM_XML = `<?xml version="1.0" encoding="utf-8"?>
<ScrollView xmlns:android="http://schemas.android.com/apk/res/android"
  android:id="@+id/alarmRoot"
  android:layout_width="match_parent"
  android:layout_height="match_parent"
  android:background="#0F3D3E"
  android:fillViewport="true">

  <LinearLayout
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:orientation="vertical"
    android:gravity="center_horizontal"
    android:paddingStart="24dp"
    android:paddingEnd="24dp"
    android:paddingTop="28dp"
    android:paddingBottom="28dp">

    <!-- Status pill -->
    <TextView
      android:id="@+id/alarmStatusBadge"
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:background="@drawable/alarm_badge_bg"
      android:paddingStart="14dp"
      android:paddingEnd="14dp"
      android:paddingTop="6dp"
      android:paddingBottom="6dp"
      android:text="⏰  SCHEDULED ALARM"
      android:textColor="#7ED9A6"
      android:textSize="12sp"
      android:textStyle="bold"
      android:letterSpacing="0.06"
      android:layout_marginBottom="20dp" />

    <!-- Pill icon -->
    <FrameLayout
      android:layout_width="88dp"
      android:layout_height="88dp"
      android:background="@drawable/alarm_icon_bg"
      android:layout_marginBottom="16dp">
      <TextView
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_gravity="center"
        android:text="💊"
        android:textSize="42sp" />
    </FrameLayout>

    <!-- Headline -->
    <TextView
      android:id="@+id/alarmHeadline"
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:text="Time for your medicine!"
      android:textColor="#FFFFFF"
      android:textSize="24sp"
      android:textStyle="bold"
      android:gravity="center"
      android:layout_marginBottom="20dp" />

    <!-- Patient & Medication Info Card -->
    <LinearLayout
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:orientation="vertical"
      android:gravity="center_horizontal"
      android:background="@drawable/alarm_card_bg"
      android:padding="22dp"
      android:layout_marginBottom="20dp">

      <!-- Patient Section -->
      <LinearLayout
        android:id="@+id/alarmPatientSection"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:gravity="center_horizontal"
        android:background="@drawable/alarm_badge_bg"
        android:paddingStart="16dp"
        android:paddingEnd="16dp"
        android:paddingTop="8dp"
        android:paddingBottom="8dp"
        android:layout_marginBottom="16dp">

        <TextView
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:text="PATIENT"
          android:textColor="#B0FFFFFF"
          android:textSize="10sp"
          android:textStyle="bold"
          android:letterSpacing="0.08" />

        <TextView
          android:id="@+id/alarmPatientText"
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:textColor="#7ED9A6"
          android:textSize="16sp"
          android:textStyle="bold"
          android:gravity="center"
          android:layout_marginTop="2dp" />
      </LinearLayout>

      <!-- Medication Name -->
      <TextView
        android:id="@+id/alarmMedName"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:text="Medication"
        android:textColor="#FFFFFF"
        android:textSize="28sp"
        android:textStyle="bold"
        android:gravity="center" />

      <!-- Dosage -->
      <TextView
        android:id="@+id/alarmMedDosage"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:textColor="#7ED9A6"
        android:textSize="19sp"
        android:textStyle="bold"
        android:gravity="center"
        android:layout_marginTop="6dp" />

      <!-- Notes / Instructions -->
      <LinearLayout
        android:id="@+id/alarmNotesBox"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:background="@drawable/alarm_notes_bg"
        android:padding="12dp"
        android:layout_marginTop="14dp"
        android:visibility="gone">

        <TextView
          android:layout_width="wrap_content"
          android:layout_height="wrap_content"
          android:text="📋  INSTRUCTIONS / NOTES"
          android:textColor="#B07ED9A6"
          android:textSize="11sp"
          android:textStyle="bold"
          android:letterSpacing="0.06"
          android:layout_marginBottom="4dp" />

        <TextView
          android:id="@+id/alarmNotesText"
          android:layout_width="match_parent"
          android:layout_height="wrap_content"
          android:textColor="#EEFFFFFF"
          android:textSize="15sp"
          android:lineSpacingExtra="2dp" />
      </LinearLayout>

      <!-- Divider -->
      <View
        android:layout_width="match_parent"
        android:layout_height="1dp"
        android:background="#26FFFFFF"
        android:layout_marginTop="16dp"
        android:layout_marginBottom="14dp" />

      <!-- Schedule Info -->
      <TextView
        android:id="@+id/alarmPresetLabel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:textColor="#CCFFFFFF"
        android:textSize="16sp"
        android:textStyle="bold" />

      <TextView
        android:id="@+id/alarmTimeLabel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:textColor="#7ED9A6"
        android:textSize="36sp"
        android:textStyle="bold"
        android:layout_marginTop="4dp" />

      <TextView
        android:id="@+id/alarmDaysLabel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:textColor="#AAFFFFFF"
        android:textSize="13sp"
        android:layout_marginTop="4dp" />
    </LinearLayout>

    <!-- Silenced Banner -->
    <TextView
      android:id="@+id/alarmSilencedBanner"
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:background="@drawable/alarm_silenced_bg"
      android:padding="12dp"
      android:text="🔇  Alarm silenced — tap Take or Snooze"
      android:textColor="#FCD34D"
      android:textSize="14sp"
      android:textStyle="bold"
      android:gravity="center"
      android:layout_marginBottom="16dp"
      android:visibility="gone" />

    <!-- Action Buttons -->
    <Button
      android:id="@+id/alarmTakeBtn"
      android:layout_width="match_parent"
      android:layout_height="58dp"
      android:background="@drawable/alarm_btn_take_bg"
      android:text="✅  Take Medicine"
      android:textAllCaps="false"
      android:textColor="#FFFFFF"
      android:textSize="18sp"
      android:textStyle="bold"
      android:layout_marginBottom="12dp" />

    <Button
      android:id="@+id/alarmSnoozeBtn"
      android:layout_width="match_parent"
      android:layout_height="56dp"
      android:background="@drawable/alarm_btn_snooze_bg"
      android:text="⏰  Snooze 10m"
      android:textAllCaps="false"
      android:textColor="#FFFFFF"
      android:textSize="17sp"
      android:textStyle="bold"
      android:layout_marginBottom="16dp" />

    <TextView
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:text="Press Volume or Power to silence the alarm"
      android:textColor="#88FFFFFF"
      android:textSize="12sp"
      android:gravity="center" />

    <TextView
      android:id="@+id/alarmDetailsLink"
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:text="View Medicine Details →"
      android:textColor="#7ED9A6"
      android:textSize="14sp"
      android:textStyle="bold"
      android:padding="12dp"
      android:layout_marginTop="8dp" />
  </LinearLayout>
</ScrollView>
`;

/**
 * Configures Android manifest permissions (deduplicated), a dedicated lock-screen-only
 * AlarmActivity for true USE_FULL_SCREEN_INTENT delivery, native USAGE_ALARM playback,
 * Volume/Power silencing, AlarmSnoozeReceiver, AlarmLockScreenModule, and bundled WAV tones.
 */
function withAlarmSupport(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults;

    for (const permission of ALARM_PERMISSIONS) {
      AndroidConfig.Permissions.addPermission(manifest, permission);
    }

    // Deduplicate <uses-permission> entries and strip unused high-risk permissions
    manifest.manifest.$ = manifest.manifest.$ || {};
    if (!manifest.manifest.$['xmlns:tools']) {
      manifest.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    const removedSet = new Set(REMOVED_PERMISSIONS);
    const existingPerms = Array.isArray(manifest.manifest['uses-permission'])
      ? manifest.manifest['uses-permission']
      : [];
    const seen = new Set();
    const cleanedPerms = existingPerms.filter((entry) => {
      const name = entry.$?.['android:name'];
      if (!name || removedSet.has(name) || seen.has(name)) return false;
      seen.add(name);
      return true;
    });
    for (const perm of REMOVED_PERMISSIONS) {
      cleanedPerms.push({
        $: {
          'android:name': perm,
          'tools:node': 'remove',
        },
      });
    }
    manifest.manifest['uses-permission'] = cleanedPerms;

    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const activities = mainApp.activity || [];
    const mainActivity = activities.find(
      (a) =>
        a.$?.['android:name'] === '.MainActivity' ||
        a.$?.['android:name']?.endsWith('.MainActivity')
    );

    // MainActivity stays strictly behind the lock screen at all times
    if (mainActivity && mainActivity.$) {
      delete mainActivity.$['android:showWhenLocked'];
      delete mainActivity.$['android:turnScreenOn'];
    }

    // Register dedicated lock-screen-only AlarmActivity
    const existingAlarmActivity = activities.find(
      (a) =>
        a.$?.['android:name'] === '.AlarmActivity' ||
        a.$?.['android:name']?.endsWith('.AlarmActivity')
    );
    const alarmActivityEntry = {
      $: {
        'android:name': '.AlarmActivity',
        'android:exported': 'false',
        'android:showWhenLocked': 'true',
        'android:turnScreenOn': 'true',
        'android:excludeFromRecents': 'true',
        'android:launchMode': 'singleInstance',
        'android:taskAffinity': '',
        'android:screenOrientation': 'portrait',
        'android:theme': '@android:style/Theme.DeviceDefault.NoActionBar',
      },
    };
    if (existingAlarmActivity) {
      existingAlarmActivity.$ = alarmActivityEntry.$;
    } else {
      activities.push(alarmActivityEntry);
      mainApp.activity = activities;
    }

    // Register AlarmSnoozeReceiver
    const receivers = mainApp.receiver || [];
    const existingReceiver = receivers.find(
      (r) =>
        r.$?.['android:name'] === '.AlarmSnoozeReceiver' ||
        r.$?.['android:name']?.endsWith('.AlarmSnoozeReceiver')
    );
    const receiverEntry = {
      $: {
        'android:name': '.AlarmSnoozeReceiver',
        'android:exported': 'false',
      },
    };
    if (existingReceiver) {
      existingReceiver.$ = receiverEntry.$;
    } else {
      receivers.push(receiverEntry);
      mainApp.receiver = receivers;
    }

    // Register AlarmBootReceiver (reschedules native alarms after reboot/update)
    const existingBootReceiver = receivers.find(
      (r) =>
        r.$?.['android:name'] === '.AlarmBootReceiver' ||
        r.$?.['android:name']?.endsWith('.AlarmBootReceiver')
    );
    const bootReceiverEntry = {
      $: {
        'android:name': '.AlarmBootReceiver',
        'android:enabled': 'true',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [
            { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
            { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
          ],
        },
      ],
    };
    if (existingBootReceiver) {
      Object.assign(existingBootReceiver, bootReceiverEntry);
    } else {
      receivers.push(bootReceiverEntry);
      mainApp.receiver = receivers;
    }

    // Register foreground AlarmService (single owner of audio, timeout & FIFO queue)
    const services = mainApp.service || [];
    const existingAlarmService = services.find(
      (s) =>
        s.$?.['android:name'] === '.AlarmService' ||
        s.$?.['android:name']?.endsWith('.AlarmService')
    );
    const alarmServiceEntry = {
      $: {
        'android:name': '.AlarmService',
        'android:exported': 'false',
        'android:foregroundServiceType': 'mediaPlayback',
      },
    };
    if (existingAlarmService) {
      existingAlarmService.$ = alarmServiceEntry.$;
    } else {
      services.push(alarmServiceEntry);
      mainApp.service = services;
    }

    return mod;
  });

  config = withMainApplication(config, (mod) => {
    if (!mod.modResults.contents.includes('AlarmLockScreenPackage()')) {
      mod.modResults.contents = mod.modResults.contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n          add(AlarmLockScreenPackage())'
      );
    }
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    let src = mod.modResults.contents;

    // Remove legacy MainActivity lock-screen hack if present
    src = src.replace(/\s*AlarmLockScreenModule\.handleLaunchWhileLocked\(this\)\n?/g, '\n');

    const importsToAdd = [
      'import android.content.BroadcastReceiver',
      'import android.content.Context',
      'import android.content.Intent',
      'import android.content.IntentFilter',
      'import android.view.KeyEvent',
      'import androidx.core.view.WindowCompat',
      'import androidx.core.view.WindowInsetsCompat',
      'import androidx.core.view.WindowInsetsControllerCompat',
    ];
    for (const imp of importsToAdd) {
      if (!src.includes(imp)) {
        src = src.replace('import android.os.Bundle', `${imp}\nimport android.os.Bundle`);
      }
    }

    if (!src.includes('alarmScreenOffReceiver')) {
      src = src.replace(
        'override fun getMainComponentName(): String = "main"',
        `private var alarmScreenOffRegistered = false
  private val alarmScreenOffReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF &&
        AlarmLockScreenModule.isInAppAlarmActive &&
        !AlarmLockScreenModule.isInAppAlarmSilenced
      ) {
        AlarmLockScreenModule.isInAppAlarmSilenced = true
        AlarmLockScreenModule.emitHardwareSilence()
      }
    }
  }

  private fun hideSystemNavigationBar() {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    controller.hide(WindowInsetsCompat.Type.navigationBars())
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      hideSystemNavigationBar()
    }
  }

  override fun onResume() {
    super.onResume()
    hideSystemNavigationBar()
    if (!alarmScreenOffRegistered) {
      val filter = IntentFilter(Intent.ACTION_SCREEN_OFF)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        registerReceiver(alarmScreenOffReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        registerReceiver(alarmScreenOffReceiver, filter)
      }
      alarmScreenOffRegistered = true
    }
  }

  override fun onPause() {
    if (alarmScreenOffRegistered) {
      try {
        unregisterReceiver(alarmScreenOffReceiver)
      } catch (_: Throwable) {}
      alarmScreenOffRegistered = false
    }
    super.onPause()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_DOWN) {
      when (event.keyCode) {
        KeyEvent.KEYCODE_VOLUME_UP,
        KeyEvent.KEYCODE_VOLUME_DOWN,
        KeyEvent.KEYCODE_VOLUME_MUTE -> {
          if (AlarmService.isRinging) {
            AlarmService.silenceCurrent(this)
            return true
          }
          if (AlarmLockScreenModule.isInAppAlarmActive &&
            !AlarmLockScreenModule.isInAppAlarmSilenced
          ) {
            AlarmLockScreenModule.isInAppAlarmSilenced = true
            AlarmLockScreenModule.emitHardwareSilence()
            return true
          }
        }
      }
    }
    return super.dispatchKeyEvent(event)
  }

  override fun getMainComponentName(): String = "main"`
      );
    }

    mod.modResults.contents = src;
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    const releaseSigningSnippet = `
def medibuddyKeystorePropsFile = new File(System.getProperty("user.home"), ".config/medibuddy/keystore.properties")
def medibuddyKeystoreProps = new Properties()
if (medibuddyKeystorePropsFile.exists()) {
    medibuddyKeystorePropsFile.withInputStream { medibuddyKeystoreProps.load(it) }
}
def medibuddyStoreFile = System.getenv("MEDIBUDDY_UPLOAD_STORE_FILE") ?: medibuddyKeystoreProps.getProperty("storeFile")
def medibuddyStorePassword = System.getenv("MEDIBUDDY_UPLOAD_STORE_PASSWORD") ?: medibuddyKeystoreProps.getProperty("storePassword")
def medibuddyKeyAlias = System.getenv("MEDIBUDDY_UPLOAD_KEY_ALIAS") ?: medibuddyKeystoreProps.getProperty("keyAlias")
def medibuddyKeyPassword = System.getenv("MEDIBUDDY_UPLOAD_KEY_PASSWORD") ?: medibuddyKeystoreProps.getProperty("keyPassword")
def hasMedibuddyReleaseSigning = medibuddyStoreFile != null && new File(medibuddyStoreFile).exists() && medibuddyStorePassword != null && medibuddyKeyAlias != null && medibuddyKeyPassword != null
`;

    if (!contents.includes('medibuddyKeystorePropsFile')) {
      contents = contents.replace('android {', `${releaseSigningSnippet}\nandroid {`);
    }

    if (!contents.includes('signingConfigs.release') && contents.includes('signingConfigs {')) {
      contents = contents.replace(
        /signingConfigs\s*\{\s*\n\s*debug\s*\{([\s\S]*?)\}\s*\n\s*\}/,
        `signingConfigs {
        debug {$1}
        release {
            if (hasMedibuddyReleaseSigning) {
                storeFile file(medibuddyStoreFile)
                storePassword medibuddyStorePassword
                keyAlias medibuddyKeyAlias
                keyPassword medibuddyKeyPassword
                enableV1Signing false
                enableV2Signing true
                enableV3Signing true
            }
        }
    }`
      );

      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?\n\s{8}release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
        '$1signingConfig hasMedibuddyReleaseSigning ? signingConfigs.release : signingConfigs.debug'
      );
    }

    mod.modResults.contents = contents;
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const platformRoot = mod.modRequest.platformProjectRoot;

      // Copy WAV alarm sounds into res/raw
      const rawDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(rawDir, { recursive: true });
      for (const file of SOUND_FILES) {
        const src = path.join(projectRoot, 'assets', 'sounds', file);
        const dest = path.join(rawDir, file);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dest);
        }
      }

      // Write drawable XML resources
      const drawableDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'drawable');
      fs.mkdirSync(drawableDir, { recursive: true });
      for (const [name, content] of Object.entries(DRAWABLES)) {
        fs.writeFileSync(path.join(drawableDir, name), content, 'utf8');
      }

      // Write layout/activity_alarm.xml
      const layoutDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'layout');
      fs.mkdirSync(layoutDir, { recursive: true });
      fs.writeFileSync(path.join(layoutDir, 'activity_alarm.xml'), ACTIVITY_ALARM_XML, 'utf8');

      // Write Kotlin native files
      const pkgDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'suvrogfz',
        'medibuddy'
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'AlarmLockScreenModule.kt'), ALARM_LOCK_SCREEN_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'AlarmBootReceiver.kt'), ALARM_BOOT_RECEIVER_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'AlarmSnoozeReceiver.kt'), ALARM_SNOOZE_RECEIVER_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'AlarmService.kt'), ALARM_SERVICE_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'AlarmActivity.kt'), ALARM_ACTIVITY_KT, 'utf8');

      return mod;
    },
  ]);

  return config;
}

module.exports = withAlarmSupport;
