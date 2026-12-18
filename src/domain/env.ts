export interface AppEnv {
  supabaseUrl: string;
  supabasePublishableKey: string;
  mapTileUrl: string;
  mapAttribution: string;
  enableDemoSimulation: boolean;
}

export function getAppEnv(): AppEnv {
  return {
    supabaseUrl: (import.meta.env.VITE_SUPABASE_URL ?? '').trim(),
    supabasePublishableKey: (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim(),
    mapTileUrl:
      (import.meta.env.VITE_MAP_TILE_URL ?? '').trim() ||
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    mapAttribution:
      (import.meta.env.VITE_MAP_ATTRIBUTION ?? '').trim() ||
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    enableDemoSimulation: import.meta.env.VITE_ENABLE_DEMO_SIMULATION === 'true',
  };
}

export function isSupabaseConfigured(): boolean {
  const env = getAppEnv();
  return (
    Boolean(env.supabaseUrl) &&
    Boolean(env.supabasePublishableKey) &&
    !env.supabaseUrl.includes('YOUR_PROJECT_REF') &&
    !env.supabasePublishableKey.includes('YOUR_SUPABASE_PUBLISHABLE')
  );
}
