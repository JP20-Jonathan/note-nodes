import { useState } from "react";
import { supabase } from "../../lib/supabaseClient.js";

// El registro de cuentas nuevas viene apagado: la app es de uso personal y
// la cuenta ya existe. Para abrirlo hay que poner VITE_ALLOW_SIGNUP=true al
// compilar (y permitirlo también en Supabase → Authentication → Sign In /
// Providers). Ocultar el botón no es la protección real — esa es desactivar
// "Allow new users to sign up" en Supabase —, pero evita invitar a nadie.
const ALLOW_SIGNUP = import.meta.env.VITE_ALLOW_SIGNUP === "true";

// mode: "signin" | "signup" | "forgot" | "recovery" (recovery = llegó desde
// el enlace del correo de "olvidé mi contraseña" y toca elegir una nueva).
export function AuthScreen({ recovery = false, onRecoveryDone }) {
  const [mode, setMode] = useState(recovery ? "recovery" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  function go(next) { setMode(next); setError(null); setNotice(null); setPassword(""); }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === "signin") {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      } else if (mode === "signup") {
        const { error: err } = await supabase.auth.signUp({ email, password });
        if (err) throw err;
        setNotice("Cuenta creada. Si Supabase pide confirmar el correo, revisa tu bandeja antes de entrar.");
      } else if (mode === "forgot") {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (err) throw err;
        setNotice("Enviamos un enlace a tu dirección de correo electrónico para restablecer la contraseña.");
      } else if (mode === "recovery") {
        const { error: err } = await supabase.auth.updateUser({ password });
        if (err) throw err;
        if (typeof onRecoveryDone === "function") onRecoveryDone();
      }
    } catch (err) {
      // Mismo mensaje para "correo no existe" y "contraseña incorrecta": no
      // se le confirma a un extraño qué correos tienen cuenta.
      const raw = (err && err.message) || "";
      // "Failed to fetch" (Chrome) / "Load failed" (Safari) / "NetworkError"
      // (Firefox) = la petición ni siquiera llegó a Supabase: sin internet, o
      // el proyecto de Supabase está pausado (plan gratuito, tras ~7 días sin uso).
      const sinConexion = /failed to fetch|load failed|networkerror/i.test(raw);
      setError(
        /invalid login credentials/i.test(raw) ? "Correo o contraseña incorrectos."
        : sinConexion ? "No se pudo conectar con la base de datos. Revisa tu internet; si está bien, puede que el proyecto de Supabase esté pausado (entra a supabase.com y pulsa \"Restore\")."
        : raw || "Algo salió mal, intenta de nuevo."
      );
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "signin" ? "Entrar a Note Nodes"
    : mode === "signup" ? "Crear cuenta"
    : mode === "forgot" ? "Recuperar contraseña"
    : "Elige una contraseña nueva";
  const strong = mode === "signup" || mode === "recovery";

  return (
    <div className="pnd-app center-screen">
      <form className="pnd-modal auth-card" style={{ position: "static" }} onSubmit={handleSubmit}>
        <div className="auth-logo" aria-hidden="true" />
        <h3 style={{ margin: 0, fontSize: 20, textAlign: "center" }}>{title}</h3>

        {mode !== "recovery" && (
          <div className="field">
            <label htmlFor="auth-email">Correo</label>
            <input
              id="auth-email" className="form-control" type="email" required autoFocus autoComplete="email" inputMode="email"
              value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tucorreo@ejemplo.com"
            />
          </div>
        )}
        {mode !== "forgot" && (
          <div className="field">
            <label htmlFor="auth-password">{mode === "recovery" ? "Contraseña nueva" : "Contraseña"}</label>
            <input
              id="auth-password" className="form-control" type="password" required minLength={strong ? 10 : 6}
              autoComplete={strong ? "new-password" : "current-password"} autoFocus={mode === "recovery"}
              value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder={strong ? "Mínimo 10 caracteres" : "Tu contraseña"}
            />
          </div>
        )}

        {error && <p className="field-error">{error}</p>}
        {notice && <p className="cap-note">{notice}</p>}

        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Un momento…" : mode === "signin" ? "Entrar" : mode === "signup" ? "Registrarme" : mode === "forgot" ? "Enviar enlace" : "Guardar contraseña"}
        </button>

        <div className="auth-links">
          {mode === "signin" && <button type="button" className="link-btn" onClick={() => go("forgot")}>Olvidé mi contraseña</button>}
          {mode === "signin" && ALLOW_SIGNUP && <button type="button" className="link-btn" onClick={() => go("signup")}>Crear cuenta nueva</button>}
          {(mode === "signup" || mode === "forgot") && <button type="button" className="link-btn" onClick={() => go("signin")}>Volver a entrar</button>}
        </div>

        {mode === "signin" && (
          <div className="auth-demo">
            <a className="btn btn-ghost btn-block" href="/demo">Probar la demo sin cuenta</a>
            <p className="cap-note">Con datos de ejemplo. Nada se guarda.</p>
          </div>
        )}
      </form>
    </div>
  );
}
