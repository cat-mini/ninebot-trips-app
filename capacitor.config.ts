import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.ninebot.trips',
  appName: '九号行程看板',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  // WebView 有 CORS；九号接口无 CORS 头 → 走原生 HTTP 绕过
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
  },
}

export default config
