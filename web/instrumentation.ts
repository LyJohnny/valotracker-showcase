// When running on the PC (not Vercel), keep the shop fresh in the background so it's already
// fetched after reset and the Riot cookies keep rolling even if the app isn't opened.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL || process.env.NODE_ENV !== 'production') return;
  const { getShop } = await import('./lib/shop');
  const tick = () => getShop().catch(e => console.error('[background refresh]', e));
  setTimeout(tick, 10_000);
  // getShop only contacts Riot when the stored shop has expired, so polling is cheap.
  setInterval(tick, 15 * 60_000);
}
