import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured } from '@/domain/env';
import type { Profile, Vehicle, VehicleType } from '@/domain/types';
import {
  ensureDefaultVehicle,
  fetchMyProfile,
  fetchMyVehicles,
} from '@/services/api';
import { getSupabaseClient } from '@/services/supabase';

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  profileLoading: boolean;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  vehicles: Vehicle[];
  selectedVehicleType: VehicleType;
  setSelectedVehicleType: (type: VehicleType) => void;
  isAuthority: boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<Profile | null>;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  getOrCreateVehicle: (type: VehicleType) => Promise<Vehicle>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [loading, setLoading] = useState(configured);
  const [profileLoading, setProfileLoading] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedVehicleType, setSelectedVehicleType] = useState<VehicleType>(() => {
    try {
      const saved = localStorage.getItem('parklink_vehicle_type');
      return saved === 'two_wheeler' ? 'two_wheeler' : 'car';
    } catch {
      return 'car';
    }
  });

  const handleVehicleTypeChange = useCallback((type: VehicleType) => {
    setSelectedVehicleType(type);
    try {
      localStorage.setItem('parklink_vehicle_type', type);
    } catch {
      // Ignore
    }
  }, []);

  const loadAccountData = useCallback(async (): Promise<Profile | null> => {
    if (!configured) return null;
    setProfileLoading(true);
    try {
      const [p, v] = await Promise.all([fetchMyProfile(), fetchMyVehicles()]);
      setProfile(p);
      setVehicles(v);
      return p;
    } catch (err) {
      console.error('[ParkLink Auth] Failed to load profile/vehicles:', err);
      return null;
    } finally {
      setProfileLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    if (!configured) {
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }

    let mounted = true;
    void sb.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      if (data.session) {
        await loadAccountData();
      }
      if (mounted) setLoading(false);
    });

    const { data: listener } = sb.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        void loadAccountData();
      } else {
        setProfile(null);
        setVehicles([]);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [configured, loadAccountData]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<Profile | null> => {
      const sb = getSupabaseClient();
      if (!sb) throw new Error('Supabase is not configured.');
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(error.message);
      return await loadAccountData();
    },
    [loadAccountData]
  );

  const signUp = useCallback(async (email: string, password: string, displayName: string) => {
    const sb = getSupabaseClient();
    if (!sb) throw new Error('Supabase is not configured.');
    const { error } = await sb.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { display_name: displayName.trim() },
      },
    });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) return;
    await sb.auth.signOut();
    setProfile(null);
    setVehicles([]);
    setSession(null);
  }, []);

  const getOrCreateVehicle = useCallback(
    async (type: VehicleType): Promise<Vehicle> => {
      if (!session?.user) throw new Error('UNAUTHENTICATED');
      const existing = vehicles.find((v) => v.vehicle_type === type);
      if (existing) return existing;
      const created = await ensureDefaultVehicle(session.user.id, type);
      setVehicles((prev) => [...prev, created]);
      return created;
    },
    [session?.user, vehicles]
  );

  const refreshProfile = useCallback(async () => {
    await loadAccountData();
  }, [loadAccountData]);

  const role = profile?.role ?? 'citizen';

  return (
    <AuthContext.Provider
      value={{
        configured,
        loading,
        profileLoading,
        session,
        user: session?.user ?? null,
        profile,
        vehicles,
        selectedVehicleType,
        setSelectedVehicleType: handleVehicleTypeChange,
        isAuthority: role === 'operator' || role === 'admin',
        isAdmin: role === 'admin',
        signIn,
        signUp,
        signOut,
        refreshProfile,
        getOrCreateVehicle,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
