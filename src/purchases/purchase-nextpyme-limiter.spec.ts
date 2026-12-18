import { PurchaseNextpymeLimiter, PURCHASE_REQUEST_INTERVAL_MS } from './purchase-nextpyme-limiter';

function sharedGate() {
  let now = 0, next = 0, lease = '', expires = 0;
  const db = { query: jest.fn(async (sql: string, args: any[]) => {
    if (sql.includes('WITH acquired')) {
      const allowed = next <= now && (!lease || expires <= now);
      if (allowed) { next = now + args[0]; lease = args[1]; expires = now + 60000; }
      return [{ allowed, leaseId: allowed ? args[1] : null, retryAfterMs: Math.max(1, next - now, !allowed && lease ? 1000 : 0) }];
    }
    if (sql.includes('SET lease_id=NULL')) { if (args[0] === lease) lease = ''; return []; }
    next = Math.max(next, now + args[0]);
    return [];
  }) };
  return { db, time: () => now, advance: (ms: number) => { now += ms; } };
}

it('coordina 250 consultas entre instancias sin superar 200 en ninguna ventana móvil de un minuto', async () => {
  const gate = sharedGate();
  const clients = Array.from({ length: 3 }, () => new PurchaseNextpymeLimiter(gate.db as never));
  const starts: number[] = [];
  while (starts.length < 250) {
    const results = await Promise.all(clients.map(client => client.take()));
    for (const result of results) if (result.allowed) {
      starts.push(gate.time());
      await clients[0].release(result.leaseId!);
    }
    expect(results.filter(result => result.allowed)).toHaveLength(1);
    gate.advance(PURCHASE_REQUEST_INTERVAL_MS);
  }
  for (const start of starts) expect(starts.filter(time => time > start - 60000 && time <= start).length).toBeLessThanOrEqual(200);
  expect(starts[200]).toBe(60000);
  expect(gate.db.query.mock.calls[0][0]).toContain('next_request_at<=clock_timestamp()');
});

it('conserva la espera después de recrear el limitador y comparte el enfriamiento de un 429', async () => {
  const gate = sharedGate();
  const first = new PurchaseNextpymeLimiter(gate.db as never);
  const held = await first.take();
  expect(held.allowed).toBe(true);
  const restarted = new PurchaseNextpymeLimiter(gate.db as never);
  expect((await restarted.take()).allowed).toBe(false);
  await first.coolDown(120000);
  await first.release(held.leaseId!);
  gate.advance(119999);
  expect((await restarted.take()).allowed).toBe(false);
  gate.advance(1);
  expect((await restarted.take()).allowed).toBe(true);
});

it('no permite otra petición mientras la anterior sigue activa aunque haya transcurrido el intervalo', async () => {
  const gate = sharedGate();
  const first = new PurchaseNextpymeLimiter(gate.db as never);
  const other = new PurchaseNextpymeLimiter(gate.db as never);
  const held = await first.take();
  gate.advance(2000);
  expect((await other.take()).allowed).toBe(false);
  await other.release('wrong-owner');
  expect((await other.take()).allowed).toBe(false);
  await first.release(held.leaseId!);
  expect((await other.take()).allowed).toBe(true);
});

it('recupera una petición tras la caída de su instancia sin que una liberación tardía borre al nuevo dueño', async () => {
  const gate = sharedGate();
  const first = new PurchaseNextpymeLimiter(gate.db as never);
  const held = await first.take();
  gate.advance(60000);
  const restarted = new PurchaseNextpymeLimiter(gate.db as never);
  const recovered = await restarted.take();
  expect(recovered.allowed).toBe(true);
  await first.release(held.leaseId!);
  gate.advance(300);
  expect((await first.take()).allowed).toBe(false);
  await restarted.release(recovered.leaseId!);
  expect((await first.take()).allowed).toBe(true);
});

it('falla cerrado si falta el control compartido en la base', async () => {
  const limiter = new PurchaseNextpymeLimiter({ query: jest.fn().mockResolvedValue([]) } as never);
  await expect(limiter.take()).rejects.toThrow(/control de consultas/);
});
