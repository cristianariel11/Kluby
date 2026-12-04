"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { Role, User } from "./types";

type RegisterInput = {
  name: string;
  email: string;
  password: string;
  phone?: string;
  role: Role;
};

type AuthContextValue = {
  user: User | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function persist(token: string, user: User) {
  localStorage.setItem("kluby_token", token);
  return user;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("kluby_token");
    if (!token) {
      setReady(true);
      return;
    }
    api<{ user: User }>("/auth/me")
      .then((data) => setUser(data.user))
      .catch(() => localStorage.removeItem("kluby_token"))
      .finally(() => setReady(true));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      ready,
      async login(email, password) {
        const data = await api<{ token: string; user: User }>("/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        setUser(persist(data.token, data.user));
        return data.user;
      },
      async register(input) {
        const data = await api<{ token: string; user: User }>("/auth/register", {
          method: "POST",
          body: JSON.stringify(input),
        });
        setUser(persist(data.token, data.user));
        return data.user;
      },
      logout() {
        localStorage.removeItem("kluby_token");
        setUser(null);
      },
    }),
    [ready, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth tiene que usarse dentro de AuthProvider");
  return value;
}
