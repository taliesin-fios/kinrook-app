import { isCapacitor } from './platform';

// Note: the native splash screen itself (capacitor.config.ts) still paints
// its own static color before any JS runs - this call only fixes the status
// bar, which happens after loadAndApplyTheme() has resolved.
export async function initCapacitor(bgPage: string): Promise<void> {
  if (!isCapacitor()) return;

  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide();
  } catch { /* plugin not registered - fine in dev/test */ }

  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: bgPage });
  } catch { /* plugin not registered */ }

  try {
    const { App } = await import('@capacitor/app');
    App.addListener('backButton', ({ canGoBack }) => {
      if (!canGoBack) {
        App.exitApp();
      } else {
        window.history.back();
      }
    });
  } catch { /* plugin not registered */ }
}
