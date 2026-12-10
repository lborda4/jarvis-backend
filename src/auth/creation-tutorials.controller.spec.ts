import { CreationTutorialsController } from './creation-tutorials.controller';

function setup() {
  const seen = new Set<string>();
  const query = jest.fn(async (_sql: string, [userId, kind]: string[]) => {
    const key = `${userId}:${kind}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ tutorial_kind: kind }];
  });
  const controller = new CreationTutorialsController({ query } as never);
  const user = { userId: 'authenticated-user', companyId: 'company-a' } as never;
  return { controller, query, user };
}

it('permite una sola presentación automática por cuenta aunque las visitas sean de distintos equipos y empresas', async () => {
  const f = setup();
  expect(await f.controller.view(f.user, 'sales', {})).toEqual({ show: true });
  expect(await f.controller.view({ userId: 'authenticated-user', companyId: 'company-b' } as never, 'sales', {})).toEqual({ show: false });
  expect(f.query).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT (user_id, tutorial_kind) DO NOTHING'), ['authenticated-user', 'sales']);
});

it('solo una solicitud concurrente puede obtener la apertura automática', async () => {
  const f = setup();
  const replies = await Promise.all(Array.from({ length: 5 }, () => f.controller.view(f.user, 'sales', {})));
  expect(replies.filter(reply => reply.show)).toHaveLength(1);
});

it('migra un tutorial visto localmente sin volver a mostrarlo en otro equipo', async () => {
  const f = setup();
  expect(await f.controller.view(f.user, 'sales', { seenLocally: true })).toEqual({ show: false });
  expect(await f.controller.view(f.user, 'sales', { seenLocally: false })).toEqual({ show: false });
});

it('mantiene independientes los usuarios y cada uno de los tres tutoriales', async () => {
  const f = setup();
  for (const kind of ['sales', 'credit', 'product']) expect(await f.controller.view(f.user, kind)).toEqual({ show: true });
  expect(await f.controller.view({ userId: 'other-user' } as never, 'sales')).toEqual({ show: true });
});

it('usa exclusivamente la identidad autenticada aunque el cuerpo incluya otra cuenta', async () => {
  const f = setup();
  await f.controller.view(f.user, 'sales', { userId: 'another-user', seenLocally: false } as never);
  expect(f.query).toHaveBeenCalledWith(expect.any(String), ['authenticated-user', 'sales']);
});

it.each(['unknown', '', 'sales-invoice'])('rechaza tutoriales desconocidos (%s)', async kind => {
  const f = setup();
  await expect(f.controller.view(f.user, kind)).rejects.toThrow('Tutorial desconocido');
  expect(f.query).not.toHaveBeenCalled();
});

it.each(['false', 0, null])('rechaza estados locales inválidos (%s)', async seenLocally => {
  const f = setup();
  await expect(f.controller.view(f.user, 'sales', { seenLocally })).rejects.toThrow('verdadero o falso');
  expect(f.query).not.toHaveBeenCalled();
});
