import { useCallback, useEffect, useState } from 'react';
import { ApiError, authApi, setUnauthorizedHandler } from './api/client';
import type { User } from './api/types';
import AuthPage from './components/AuthPage';
import ChatApp from './components/ChatApp';
import { Spinner } from './components/Icons';

type AuthState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'out' } | { status: 'in'; user: User };

export default function App() {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });

  const checkSession = useCallback(async () => {
    setAuth({ status: 'loading' });
    try {
      setAuth({ status: 'in', user: await authApi.me() });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setAuth({ status: 'out' });
      else setAuth({ status: 'error', message: err instanceof Error ? err.message : 'Something went wrong' });
    }
  }, []);

  useEffect(() => {
    checkSession();
    // Any 401 (e.g. the cookie expired) sends the user back to login.
    setUnauthorizedHandler(() => setAuth({ status: 'out' }));
    return () => setUnauthorizedHandler(null);
  }, [checkSession]);

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      window.location.hash = '';
      setAuth({ status: 'out' });
    }
  };

  if (auth.status === 'loading') {
    return (
      <div className="center-screen">
        <Spinner size={28} />
      </div>
    );
  }
  if (auth.status === 'error') {
    return (
      <div className="center-screen">
        <div className="state-card">
          <h2>Can't connect</h2>
          <p className="muted">{auth.message}</p>
          <button className="btn btn-primary" onClick={checkSession}>
            Retry
          </button>
        </div>
      </div>
    );
  }
  if (auth.status === 'out') {
    return <AuthPage onAuthenticated={(user) => setAuth({ status: 'in', user })} />;
  }
  return <ChatApp user={auth.user} onLogout={logout} />;
}
