import { createClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { apiBase, serverAuthClient } from "./serverAuth.js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = url && key ? createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : serverAuthClient;

export async function getProfile(userId) {
  if (url && key) return supabase.from("users").select("id,email,full_name,role").eq("id", userId).single();
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session?.access_token) throw new Error("Please sign in to continue.");
    const response = await fetch(`${apiBase}/api/auth`, {
      headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not load your account.");
    return { data: payload.user, error: null };
  } catch (error) { return { data: null, error }; }
}

export async function authenticatedFetch(url, options = {}) {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("Please sign in to continue.");
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${data.session.access_token}`);
  return fetch(url, { ...options, headers });
}

export function useAppAuth() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setInitialized(true);
      if (!data.session) setLoading(false);
    }).catch((failure) => {
      if (active) { setError(failure.message); setInitialized(true); setLoading(false); }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) setSession(nextSession);
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!initialized) return;
    if (!session?.user?.id) {
      setProfile(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError("");
    getProfile(session.user.id)
      .then(({ data, error: profileError }) => {
        if (!active) return;
        if (profileError) setError(profileError.message);
        else setError("");
        setProfile(data || null);
        setLoading(false);
      });
    return () => { active = false; };
  }, [initialized, session?.user?.id]);

  const currentProfile = profile?.id === session?.user?.id ? profile : null;
  return { session, profile: currentProfile, loading: loading || Boolean(session && !currentProfile && !error), error };
}
