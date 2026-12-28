import { useState, type FormEvent } from 'react';
import { authApi } from '../api/client';
import type { User } from '../api/types';
import { Spinner } from './Icons';

export default function AuthPage({ onAuthenticated }: { onAuthenticated: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ email: '', password: '', firstName: '', lastName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const user =
        mode === 'login' ? await authApi.login(form.email, form.password) : await authApi.register(form);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const isRegister = mode === 'register';

  return (
    <div className="center-screen auth-bg">
      <form className="auth-card" onSubmit={submit} noValidate>
        <div className="auth-logo" aria-hidden>
          <img src="/favicon.svg" alt="" width={40} height={40} />
        </div>
        <h1>{isRegister ? 'Create your account' : 'Welcome back'}</h1>
        <p className="muted">{isRegister ? 'Start chatting in seconds.' : 'Log in to continue your chats.'}</p>

        {isRegister && (
          <div className="row">
            <label className="field">
              <span>First name</span>
              <input value={form.firstName} onChange={set('firstName')} autoComplete="given-name" required />
            </label>
            <label className="field">
              <span>Last name</span>
              <input value={form.lastName} onChange={set('lastName')} autoComplete="family-name" required />
            </label>
          </div>
        )}
        <label className="field">
          <span>Email</span>
          <input type="email" value={form.email} onChange={set('email')} autoComplete="email" required />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            minLength={isRegister ? 6 : undefined}
            required
          />
        </label>

        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}

        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <Spinner size={16} /> : isRegister ? 'Sign up' : 'Log in'}
        </button>

        <p className="muted small center">
          {isRegister ? 'Already have an account?' : "Don't have an account?"}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(isRegister ? 'login' : 'register');
              setError(null);
            }}
          >
            {isRegister ? 'Log in' : 'Sign up'}
          </button>
        </p>
      </form>
    </div>
  );
}
