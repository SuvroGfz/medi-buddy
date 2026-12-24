import { getNotifeeLib, handleNotificationAction } from './notifications';

const notifeeLib = getNotifeeLib();

if (notifeeLib) {
  const { default: notifee, EventType } = notifeeLib;

  notifee.onBackgroundEvent(async ({ type, detail }) => {
    const notification = detail.notification;
    if (!notification?.id || type !== EventType.ACTION_PRESS) {
      return;
    }

    await handleNotificationAction(
      detail.pressAction?.id,
      notification.data,
      notification.id
    );
  });
}
