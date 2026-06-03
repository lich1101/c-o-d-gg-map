'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  const handleSubmit = (event) => {
    event.preventDefault();
    setError('');
    startTransition(async () => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Đăng nhập thất bại.');
        return;
      }
      router.replace('/');
      router.refresh();
    });
  };

  return (
    <form className="stack-gap" onSubmit={handleSubmit}>
      <label className="field-block">
        <span>Tài khoản</span>
        <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="admin" />
      </label>
      <label className="field-block">
        <span>Mật khẩu</span>
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••" />
      </label>
      {error ? <div className="form-error">{error}</div> : null}
      <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
        {pending ? 'Đang đăng nhập...' : 'Đăng nhập'}
      </button>
    </form>
  );
}
