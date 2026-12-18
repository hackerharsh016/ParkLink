import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.junction2027.parklink',
  appName: 'ParkLink',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_parklink',
      iconColor: '#087F76',
    },
  },
};

export default config;
