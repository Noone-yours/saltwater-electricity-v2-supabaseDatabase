import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { logoutUser } from "../services/auth.service";
import { userRepository } from "../services/supabase/userRepository";
import { USER_STATUS } from "../services/user.service";
import { logger } from "../utils/logger";
import { AuthContext } from "./useAuth";
import { ROLES } from "../constants/roles";
import { isSuperAdmin, isAdmin } from "../utils/rbac";
import { supabaseClient } from "../services/supabase/client";

export const AuthProvider = ({ children }) => {
  const [currentUser, setCurrentUser] = useState(null); // Supabase Auth User
  const [user, setUser] = useState(null); // Flattened DB Data
  const [isSessionExpired, setIsSessionExpired] = useState(false);
  const [loading, setLoading] = useState(true);

  const listeners = useRef({ role: null, account: null });

  const syncUserContext = useCallback(async (supabaseUser) => {
    try {
      if (supabaseUser) {
        const data = await userRepository.getFullUserData(supabaseUser.id);
        setCurrentUser(supabaseUser);
        setUser(data || null);
      } else {
        setCurrentUser(null);
        setUser(null);
      }
    } catch (error) {
      logger.error("Auth Sync Error:", error);
      setCurrentUser(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const forceTokenRefresh = useCallback(async () => {
    if (!currentUser) return;
    await syncUserContext(currentUser);
  }, [currentUser, syncUserContext]);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabaseClient.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        setIsSessionExpired(false);
        syncUserContext(session.user);
      } else {
        setCurrentUser(null);
        setUser(null);
      }
    });
    return () => subscription.unsubscribe();
  }, [syncUserContext]);

  useEffect(() => {
    if (!currentUser?.id || isSessionExpired) {
      if (listeners.current.role) listeners.current.role();
      if (listeners.current.account) listeners.current.account();
      listeners.current = { role: null, account: null };
      return;
    }

    const uid = currentUser.id;

    listeners.current.role = supabaseClient
      .channel(`user-role-${uid}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "user_roles", filter: `user_id=eq.${uid}` },
        () => {
          forceTokenRefresh();
        }
      )
      .subscribe();

    listeners.current.account = supabaseClient
      .channel(`user-account-${uid}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "account_settings",
          filter: `user_id=eq.${uid}`,
        },
        () => {
          syncUserContext(currentUser);
        }
      )
      .subscribe();

    return () => {
      if (listeners.current.role) supabaseClient.removeChannel(listeners.current.role);
      if (listeners.current.account) supabaseClient.removeChannel(listeners.current.account);
    };
  }, [currentUser, forceTokenRefresh, syncUserContext, isSessionExpired]);

  const value = useMemo(() => {
    const status = user?.status || null;
    const role = user?.role || ROLES.RESIDENT;

    return {
      currentUser,
      user,
      userRole: role,
      accountStatus: status,
      claims: user?.claims || {},
      isDisabled: status === USER_STATUS.DISABLED,
      mustChangePassword: user?.requiresPasswordChange || false,
      isSuperAdmin: isSuperAdmin(user),
      isAdmin: isAdmin(user),
      isSessionExpired,
      setIsSessionExpired,
      forceTokenRefresh,
      loading,
    };
  }, [currentUser, user, loading, forceTokenRefresh, isSessionExpired]);

  if (user?.status === USER_STATUS.DISABLED) {
    return (
      <div className="fixed inset-0 bg-white flex items-center justify-center p-8 text-center font-sans antialiased">
        <div className="max-w-md space-y-4 animate-in fade-in zoom-in-95 duration-500">
          <div className="w-16 h-16 bg-red-50 text-red-600 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2.5}
              stroke="currentColor"
              className="w-8 h-8"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
              />
            </svg>
          </div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tighter uppercase">
            Access <span className="text-red-600">Denied</span>
          </h1>

          <p className="text-slate-500 font-medium leading-relaxed">
            Your <strong>Saltwater Electricity</strong> account has been suspended. <br />
            Contact your Facility Manager for San Andres to restore access.
          </p>
          <button
            onClick={() => logoutUser()}
            className="mt-4 font-bold uppercase text-xs tracking-widest text-slate-400"
          >
            Logout
          </button>
        </div>
      </div>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
