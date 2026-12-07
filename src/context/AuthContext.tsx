"use client";

import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from "react";
import type { SaaSUser, UserCapacity, PlanTier, SwitchableAccountItem } from "@/lib/saas/types";
import {
  getCurrentUser,
  setCurrentUserId,
  getSessionUser,
  setSessionUserId,
  getUserCapacity,
  getStoredUsers,
  saveStoredUsers,
  upsertStoredUser,
  clearAuthStorage,
  clearWorkspaceClientCache,
  updateSubscriber,
  subscribeToSaaSStore,
  canAddAccountForUser,
  getSwitchableAccountsForUser,
} from "@/lib/saas/store";
import { getPlanConfig } from "@/lib/saas/plans";
import { getActiveAccountForUser, setActiveAccountId } from "@/lib/unipile/store";

interface AuthContextType {
  currentUser: SaaSUser;
  sessionUser: SaaSUser;
  isImpersonating: boolean;
  isSuperAdmin: boolean;
  isClientAdmin: boolean;
  capacity: UserCapacity;
  allUsers: SaaSUser[];
  switchableUsers: SwitchableAccountItem[];
  canConnectAccount: boolean;
  switchUser: (userId: string) => void;
  resetToSessionUser: () => void;
  switchSessionUser: (userId: string) => void;
  syncAuthenticatedUser: (user: SaaSUser) => void;
  logout: () => Promise<void>;
  updateUserPlan: (planTier: PlanTier, customSlots?: number) => void;
  refreshUserData: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [sessionUser, setSessionUser] = useState<SaaSUser>(() => getSessionUser());
  const [currentUser, setUser] = useState<SaaSUser>(() => getCurrentUser());
  const [allUsers, setAllUsers] = useState<SaaSUser[]>(() => getStoredUsers());
  const [capacity, setCapacity] = useState<UserCapacity>(() => getUserCapacity());

  const syncState = useCallback(() => {
    const sUser = getSessionUser();
    const cUser = getCurrentUser();
    setSessionUser(sUser);
    setUser(cUser);
    setAllUsers(getStoredUsers());
    setCapacity(getUserCapacity(cUser.id));
  }, []);

  const syncAuthenticatedUser = useCallback(
    (user: SaaSUser) => {
      const prevSession = getSessionUser();
      if (prevSession?.id && prevSession.id !== user.id) {
        clearWorkspaceClientCache();
      }
      upsertStoredUser(user);
      setSessionUserId(user.id);
      setCurrentUserId(user.id);
      const targetAcc = getActiveAccountForUser(user);
      if (targetAcc) {
        setActiveAccountId(targetAcc.id);
      }
      syncState();
    },
    [syncState]
  );

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore network error and still clear local state
    }
    clearAuthStorage();
    syncState();
  }, [syncState]);

  useEffect(() => {
    syncState();
    const unsubscribe = subscribeToSaaSStore(syncState);

    let cancelled = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { authenticated?: boolean; user?: SaaSUser | null };
      })
      .then((data: { authenticated?: boolean; user?: SaaSUser | null; actingUser?: SaaSUser | null; globalResetAt?: string | null } | null) => {
        if (cancelled || !data?.authenticated || !data.user) return;
        if (typeof window !== "undefined" && data.globalResetAt) {
          try {
            const lastApplied = localStorage.getItem("inhubflow_last_applied_reset_at") || "";
            if (data.globalResetAt > lastApplied) {
              const emptyKeys = [
                "inhubflow_leads_360",
                "inhubflow_leads_lists",
                "inhubflow_signals_l1",
                "inhubflow_signals_l2",
                "inhubflow_signals_l3",
                "inhubflow_signals_l3_groups",
                "inhubflow_signals_leads",
                "inhubflow_linear_campaigns",
                "inhubflow_campaign_leads_tracker_v1",
                "inhubflow_pipeline_deals",
                "inhubflow_pipeline_deleted_deals",
                "inhubflow_inbox_conversations",
                "inhubflow_created_posts",
              ];
              for (const k of emptyKeys) localStorage.setItem(k, "[]");
              const removeKeys = [
                "inhubflow_active_campaign",
                "inhubflow_modeling_template",
                "inhubflow_editing_created_post",
                "inhubflow_viral_radar_cache",
                "inhubbot_sessions_v1",
                "inhubbot_active_session_v1",
              ];
              for (const k of removeKeys) localStorage.removeItem(k);
              localStorage.setItem("inhubflow_last_applied_reset_at", data.globalResetAt);
            }
          } catch {}
        }
        const remoteUser = data.user;
        const prevSession = getSessionUser();
        if (prevSession?.id && prevSession.id !== remoteUser.id) {
          clearWorkspaceClientCache();
        }
        upsertStoredUser(remoteUser);
        setSessionUserId(remoteUser.id);
        if (remoteUser.role === "super_admin") {
          // Sincronizar lista real de suscriptores desde SQLite para el menú "Trocar Conta"
          fetch("/api/saas/subscribers", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((subData) => {
              if (!cancelled && Array.isArray(subData?.subscribers) && subData.subscribers.length > 0) {
                saveStoredUsers(subData.subscribers);
              }
            })
            .catch(() => {});
        }
        if (remoteUser.role === "super_admin" && data.actingUser && data.actingUser.id !== remoteUser.id) {
          upsertStoredUser(data.actingUser);
          setCurrentUserId(data.actingUser.id);
        } else if (remoteUser.role !== "super_admin") {
          setCurrentUserId(remoteUser.id);
        } else {
          setCurrentUserId(remoteUser.id);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [syncState]);

  const isImpersonating = useMemo(() => {
    return currentUser.id !== sessionUser.id;
  }, [currentUser, sessionUser]);

  const isSuperAdmin = useMemo(() => {
    return (
      sessionUser.role === "super_admin" ||
      sessionUser.email.trim().toLowerCase() === "inhubflow@gmail.com" ||
      currentUser.role === "super_admin"
    );
  }, [sessionUser, currentUser]);

  const isClientAdmin = useMemo(() => {
    return sessionUser.role === "client_admin" || isSuperAdmin;
  }, [sessionUser, isSuperAdmin]);

  const canConnectAccount = useMemo(() => {
    return canAddAccountForUser(currentUser.id);
  }, [currentUser, capacity]);

  const switchableUsers = useMemo(() => {
    return getSwitchableAccountsForUser(currentUser, sessionUser);
  }, [currentUser, sessionUser, allUsers]);

  const switchUser = (userId: string) => {
    if (sessionUser.role !== "super_admin" && userId !== sessionUser.id) {
      return;
    }
    setCurrentUserId(userId);
    const targetUser = getStoredUsers().find((u) => u.id === userId);
    if (targetUser) {
      const targetAcc = getActiveAccountForUser(targetUser);
      if (targetAcc) {
        setActiveAccountId(targetAcc.id);
      }
    }
    if (sessionUser.role === "super_admin") {
      fetch("/api/auth/switch-workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: userId }),
      }).catch(() => {});
    }
  };

  const resetToSessionUser = () => {
    switchUser(sessionUser.id);
  };

  const switchSessionUser = (newSessionUserId: string) => {
    if (sessionUser.role !== "super_admin" && newSessionUserId !== sessionUser.id) {
      return;
    }
    setSessionUserId(newSessionUserId);
    setCurrentUserId(newSessionUserId);
    const targetUser = getStoredUsers().find((u) => u.id === newSessionUserId);
    if (targetUser) {
      const targetAcc = getActiveAccountForUser(targetUser);
      if (targetAcc) {
        setActiveAccountId(targetAcc.id);
      }
    }
  };

  const updateUserPlan = (planTier: PlanTier, customSlots?: number) => {
    const plan = getPlanConfig(planTier);
    const slots = customSlots || plan.slots;
    updateSubscriber(currentUser.id, {
      planTier,
      slotsLimit: slots,
    });
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        sessionUser,
        isImpersonating,
        isSuperAdmin,
        isClientAdmin,
        capacity,
        allUsers,
        switchableUsers,
        canConnectAccount,
        switchUser,
        resetToSessionUser,
        switchSessionUser,
        syncAuthenticatedUser,
        logout,
        updateUserPlan,
        refreshUserData: syncState,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth debe ser utilizado dentro de un AuthProvider");
  }
  return context;
};
