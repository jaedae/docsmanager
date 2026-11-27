import { useState } from 'react';
import { fetchMe, login } from '../api.js';

function WorkspaceMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#3e6b56" />
      <path d="M8 10h9l2.2 2.2H24V22a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 8 22V10z" fill="#f3f1ec" />
    </svg>
  );
}

export default function LoginScreen({ onSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();

    if (!username.trim() || !password) {
      setErrorMessage('아이디와 비밀번호를 입력하세요.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage('');

    try {
      const result = await login(username.trim(), password);
      if (result?.user) {
        onSuccess(result.user);
        return;
      }
      const session = await fetchMe();
      onSuccess(session.user);
    } catch (error) {
      if (error.status === 401) {
        setErrorMessage(error.message || '아이디 또는 비밀번호가 올바르지 않습니다.');
      } else {
        setErrorMessage(error.message || '로그인하지 못했습니다.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="login-screen">
      <section className="login-card">
        <WorkspaceMark />
        <h1 className="login-title">내 작업 공간</h1>
        <p className="login-lead">폴더와 문서를 모아 두는 개인 작업 공간</p>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-username">아이디</label>
            <input
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              disabled={isSubmitting}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">비밀번호</label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              disabled={isSubmitting}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {errorMessage ? (
            <p className="form-error" role="alert">
              {errorMessage}
            </p>
          ) : null}
          <button type="submit" className="primary-button login-submit" disabled={isSubmitting}>
            {isSubmitting ? '로그인 중…' : '로그인'}
          </button>
        </form>
      </section>
    </main>
  );
}
