import React, { useState } from "react";
import { getProfile, supabase } from "../../auth.js";

export default function AuthPage({ navigate, redirect = "account", initialMode = "login" }) {
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const result = mode === "register"
        ? await supabase.auth.signUp({ email, password, options: { data: { full_name: name.trim() } } })
        : await supabase.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (!result.data.session) {
        setMessage("Check your email to confirm your account, then sign in.");
        return;
      }
      const { data: profile, error: profileError } = await getProfile(result.data.user.id);
      if (profileError) throw profileError;
      navigate(profile?.role === "admin" ? "admin" : redirect === "admin" ? "account" : redirect);
    } catch (failure) {
      setError(failure.message || "Could not sign in.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section style={{ padding: "64px 20px 96px" }}>
      <div className="card" style={{ maxWidth: 460, margin: "0 auto", padding: "clamp(24px, 5vw, 40px)" }}>
        <span className="eyebrow">Your Muse Albums account</span>
        <h1 style={{ fontSize: 34, margin: "12px 0 8px" }}>{mode === "register" ? "Create an account" : "Welcome back"}</h1>
        <p style={{ color: "var(--ink-3)", margin: "0 0 24px", lineHeight: 1.5 }}>
          {mode === "register" ? "Save designs and keep your orders together." : "Sign in to continue with your designs and orders."}
        </p>
        <form onSubmit={submit} style={{ display: "grid", gap: 16 }}>
          {mode === "register" && <label style={{ display: "grid", gap: 6 }}>Name<input className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required maxLength={120} /></label>}
          <label style={{ display: "grid", gap: 6 }}>Email<input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
          <label style={{ display: "grid", gap: 6 }}>Password<input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "register" ? "new-password" : "current-password"} minLength={8} required /></label>
          {error && <p role="alert" style={{ color: "var(--rust)", margin: 0 }}>{error}</p>}
          {message && <p role="status" style={{ color: "var(--ink-3)", margin: 0 }}>{message}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}</button>
        </form>
        <button type="button" onClick={() => { setMode(mode === "register" ? "login" : "register"); setError(""); setMessage(""); }} style={{ marginTop: 20, color: "var(--accent-deep)", textDecoration: "underline" }}>
          {mode === "register" ? "Already have an account? Sign in" : "New here? Create an account"}
        </button>
      </div>
    </section>
  );
}
