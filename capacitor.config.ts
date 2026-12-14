import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.kinrook.family',
  appName: 'KinRook',
  webDir: 'dist',
  plugins: {
    // Static, compile-time colors: these paint before any JS (web or
    // native) runs, so they can't read the user's saved theme the way
    // src/lib/theme.ts's boot-color mirror does for Electron/web. A user on
    // a non-default theme sees a brief native splash flash - fixing that
    // needs native-side preference storage, out of scope for now.
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: '#21252f',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#21252f',
    },
    // Native Google sign-in for Google Calendar (see google.ts). Only Google
    // is bundled: the Facebook SDK in particular would add advertising-ID
    // permissions a family app has no business carrying.
    SocialLogin: {
      providers: {
        google: true,
        facebook: false,
        apple: false,
        twitter: false,
      },
      logLevel: 1,
    },
  },
  ios: {
    contentInset: 'automatic',
  },
};

export default config;
