import { ReadCache } from './read-cache';

afterEach(() => jest.useRealTimers());

it('comparte lecturas simultáneas, aísla mutaciones del resultado y vence sin temporizadores', async () => {
  jest.useFakeTimers();
  const cache = new ReadCache();
  const load = jest.fn(async () => ({ items: ['saved'] }));
  const [first, second] = await Promise.all([cache.get('plans', 60000, load), cache.get('plans', 60000, load)]);
  first.items.push('modified');
  expect(second.items).toEqual(['saved']);
  expect((await cache.get('plans', 60000, load)).items).toEqual(['saved']);
  expect(load).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(60000);
  await cache.get('plans', 60000, load);
  expect(load).toHaveBeenCalledTimes(2);
  expect(jest.getTimerCount()).toBe(0);
});

it('no repone una lectura invalidada por un cambio de catálogo', async () => {
  const cache = new ReadCache();
  let resolve!: (value: string) => void;
  const pending = new Promise<string>(done => { resolve = done; });
  const old = cache.get('plans', 60000, () => pending);
  cache.invalidate('plans');
  expect(await cache.get('plans', 60000, async () => 'new')).toBe('new');
  resolve('old');
  await old;
  expect(await cache.get('plans', 60000, async () => 'wrong')).toBe('new');
});

it('no guarda errores y mantiene un máximo de entradas', async () => {
  const cache = new ReadCache(2);
  await expect(cache.get('failed', 60000, async () => { throw Error('offline'); })).rejects.toThrow('offline');
  expect(await cache.get('failed', 60000, async () => 'retry')).toBe('retry');
  await cache.get('one', 60000, async () => 1);
  await cache.get('two', 60000, async () => 2);
  const reload = jest.fn(async () => 'reloaded');
  expect(await cache.get('failed', 60000, reload)).toBe('reloaded');
  expect(reload).toHaveBeenCalledTimes(1);
});
