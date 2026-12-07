import { describe, expect, it } from 'vitest';

import { createArchStore } from '@/infra/db';

import { pointFixtures } from '../../support/points';
import { setupWorld } from '../../support/world';

const world = setupWorld();
const { start } = pointFixtures(world);

const versionOf = async (id: string) =>
  (await world.pg!.owner<{ version: number }>(`SELECT version FROM points WHERE id = $1`, [id]))[0]!
    .version;

describe('arch.retype in the database', () => {
  it('moves a draft proposal to the other kind and audits the kind only', async () => {
    const author = await world.seed.user({ role: 'reviewer' });
    const id = await start(author, 'pokyn');
    const arch = createArchStore(world.pg!.db);
    const before = await versionOf(id);

    const after = await arch.retype({
      id,
      authorId: author.id,
      expectedVersion: before,
      kind: 'finance',
    });

    expect(after).toBe(before + 1);
    const audit = (await world.inspect.audit()).filter((e) => e.action === 'point.retyped');
    expect(audit).toEqual([
      expect.objectContaining({ actorId: author.id, targetId: id, data: { kind: 'finance' } }),
    ]);
  });

  it('writes nothing for a stale version or someone else’s point', async () => {
    const author = await world.seed.user({ role: 'reviewer' });
    const other = await world.seed.user({ role: 'reviewer' });
    const id = await start(author, 'pokyn');
    const arch = createArchStore(world.pg!.db);
    const version = await versionOf(id);

    expect(
      await arch.retype({ id, authorId: author.id, expectedVersion: version + 5, kind: 'finance' }),
    ).toBeNull();
    expect(
      await arch.retype({ id, authorId: other.id, expectedVersion: version, kind: 'finance' }),
    ).toBeNull();
    expect((await world.inspect.audit()).some((e) => e.action === 'point.retyped')).toBe(false);
    expect(await versionOf(id)).toBe(version);
  });
});
