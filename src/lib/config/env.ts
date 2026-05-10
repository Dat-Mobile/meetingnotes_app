import Constants from 'expo-constants';

type Extra = {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  apiUrl?: string;
  easProjectId?: string;
};

function getExtra(): Extra {
  return (Constants.expoConfig?.extra ?? {}) as Extra;
}

function required(key: keyof Extra): string {
  const value = getExtra()[key] ?? '';
  if (!value && __DEV__) {
    console.warn(`[env] Missing required config key: ${key}. Check .env.example.`);
  }
  return value;
}

export const env = {
  SUPABASE_URL: required('supabaseUrl'),
  SUPABASE_ANON_KEY: required('supabaseAnonKey'),
  API_URL: required('apiUrl'),
  EAS_PROJECT_ID: getExtra().easProjectId ?? '',
} as const;

export type Env = typeof env;
