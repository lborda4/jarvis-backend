import { PurchaseNextpymeLimiter, PURCHASE_REQUEST_INTERVAL_MS } from './purchase-nextpyme-limiter';

function sharedGate() {
  let now = 0, next = 0;
  const db = { query: jest.fn(async (sql: string, args: number[]) => {
    if (sql.includes('WITH acquired')) {
      const allowed = next <= now;
      if (allowed) next = now + args[0];
      return [{ allowed, retryAfterMs: Math.max(1, next - now) }];
    }
    next = Math.max(next, now + args[0]);
    return [];
  }) };
  return { db, time: () => now, advance: (ms: number) => { now += ms; } };
}

it('coordina 250 consultas entre instancias sin superar 100 en ninguna ventana móvil de un minuto', async () => {
  const gate = sharedGate();
  const clients = Array.from({ length: 3 }, () => new PurchaseNextpymeLimiter(gate.db as never));
  const starts: number[] = [];
  while (starts.length < 250) {
    const results = await Promise.all(clients.map(client => client.take()));
    for (const result of results) if (result.allowed) starts.push(gate.time());
    expect(results.filter(result => result.allowed)).toHaveLength(1);
    gate.advance(Math.min(...results.filter(result => !result.allowed).map(result => result.retryAfterMs)));
  }
  for (const start of starts) expect(starts.filter(time => time > start - 60000 && time <= start).length).toBeLessThanOrEqual(100);
  expect(starts[100]).toBe(100 * PURCHASE_REQUEST_INTERVAL_MS);
  expect(gate.db.query.mock.calls[0][0]).toContain('next_request_at<=clock_timestamp()');
});

it('conserva la espera después de recrear el limitador y comparte el enfriamiento de un 429', async () => {
  const gate = sharedGate();
  const first = new PurchaseNextpymeLimiter(gate.db as never);
  expect((await first.take()).allowed).toBe(true);
  const restarted = new PurchaseNextpymeLimiter(gate.db as never);
  expect((await restarted.take()).allowed).toBe(false);
  await first.coolDown(120000);
  gate.advance(119999);
  expect((await restarted.take()).allowed).toBe(false);
  gate.advance(1);
  expect((await restarted.take()).allowed).toBe(true);
});

it('falla cerrado si falta el control compartido en la base', async () => {
  const limiter = new PurchaseNextpymeLimiter({ query: jest.fn().mockResolvedValue([]) } as never);
  await expect(limiter.take()).rejects.toThrow(/control de consultas/);
});
