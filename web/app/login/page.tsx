export default async function Login({ searchParams }: PageProps<'/login'>) {
  const e = (await searchParams).e;
  const failed = e !== undefined;
  return (
    <main className="wrap login">
      <form method="post" action="/api/login" className="login-box">
        <h1 className="display">ValoTracker</h1>
        <label className="eyebrow" htmlFor="passphrase">Passphrase</label>
        <input id="passphrase" name="passphrase" type="password" autoComplete="current-password" required autoFocus />
        {failed && <p className="login-error">{e === '2' ? 'Too many wrong tries. Wait 15 minutes and try again.' : 'Wrong passphrase.'}</p>}
        <button type="submit">Enter</button>
      </form>
    </main>
  );
}
