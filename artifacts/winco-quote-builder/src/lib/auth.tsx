import React, { createContext, useContext, useEffect } from "react";
import { useGetCurrentUser, useLogin, useLogout } from "@workspace/api-client-react";
import type { User, LoginInput } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import ChangePassword from "@/pages/change-password";

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (data: LoginInput) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [_, setLocation] = useLocation();
  const { data: user, isLoading, error, refetch } = useGetCurrentUser({ query: { retry: false, queryKey: ["/api/auth/me"] } });
  
  const loginMutation = useLogin();
  const logoutMutation = useLogout();

  const login = async (data: LoginInput) => {
    try {
      await loginMutation.mutateAsync({ data });
      await refetch();
      setLocation("/");
      toast({ title: "Logged in successfully" });
    } catch (err) {
      toast({ title: "Login failed", description: "Invalid credentials", variant: "destructive" });
      throw err;
    }
  };

  const logout = async () => {
    try {
      await logoutMutation.mutateAsync();
      await refetch();
      setLocation("/login");
    } catch (err) {
      toast({ title: "Logout failed", variant: "destructive" });
    }
  };

  const refresh = async () => {
    await refetch();
  };

  return (
    <AuthContext.Provider value={{ user: user || null, isLoading, login, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export function ProtectedRoute({ component: Component, allowedRoles }: { component: React.ComponentType<any>, allowedRoles?: string[] }) {
  const { user, isLoading } = useAuth();
  const [_, setLocation] = useLocation();

  useEffect(() => {
    if (!isLoading && !user) {
      setLocation("/login");
    }
  }, [user, isLoading, setLocation]);

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  if (!user) {
    return null;
  }

  if (user.mustChangePassword) {
    return <ChangePassword />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col">
        <h1 className="text-2xl font-bold mb-2">Access Denied</h1>
        <p className="text-muted-foreground mb-4">You do not have permission to view this page.</p>
        <button onClick={() => setLocation("/")} className="text-primary hover:underline">Return to Dashboard</button>
      </div>
    );
  }

  return <Component />;
}
