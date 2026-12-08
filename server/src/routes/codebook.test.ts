import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, makeTestServer } from '../../test/helpers.js';
import { seedCodebook } from '../../scripts/seed-codebook.js';

async function registerMember(app: import('express').Express, adminToken: string, email: string, groupId = 1): Promise<string> {
  const inv = await request(app).post('/api/invites').set(auth(adminToken)).send({ groupId });
  const reg = await request(app).post('/api/auth/register').send({
    inviteToken: inv.body.token, email, password: 'longenough', displayName: email, acceptedPolicy: true,
  });
  return reg.body.token as string;
}

const KINDS = [
  { id: 'a', label: 'Restates', category: 'Cat 1', type: 'other' },
  { id: 'b', label: 'Recall', category: 'Cat 2', type: 'question' },
  { id: 'c', label: 'Calculation', category: 'Cat 2', type: 'question' },
];

async function init(app: import('express').Express, token: string) {
  return request(app).post('/api/groups/1/codebook/init').set(auth(token)).send({ kinds: KINDS });
}

describe('codebook', () => {
  it('init then GET returns kinds in order; second init is 409', async () => {
    const { app, adminToken } = await makeTestServer();
    const r = await init(app, adminToken);
    expect(r.status).toBe(200);
    const got = await request(app).get('/api/groups/1/codebook').set(auth(adminToken));
    expect(got.body.kinds.map((k: { id: string }) => k.id)).toEqual(['a', 'b', 'c']);
    expect(got.body.kinds[0]).toEqual({
      id: 'a', label: 'Restates', category: 'Cat 1', categoryId: expect.any(String), type: 'other',
      status: 'active', mergedInto: null, position: 0,
    });
    expect((await init(app, adminToken)).status).toBe(409);
  });

  it('labels are unique ignoring case; a merged kind label may be reused', async () => {
    const { app, adminToken } = await makeTestServer();
    await init(app, adminToken);
    const dup = await request(app).post('/api/groups/1/codebook/kinds').set(auth(adminToken))
      .send({ label: 'restates', category: 'X', type: 'other' });
    expect(dup.status).toBe(409);
    const dupId = await request(app).post('/api/groups/1/codebook/kinds').set(auth(adminToken))
      .send({ id: 'a', label: 'Fresh', category: 'X', type: 'other' });
    expect(dupId.status).toBe(409);
    await request(app).post('/api/groups/1/codebook/kinds/a/merge').set(auth(adminToken)).send({ into: 'b' });
    const reuse = await request(app).post('/api/groups/1/codebook/kinds').set(auth(adminToken))
      .send({ label: 'restates', category: 'X', type: 'other' });
    expect(reuse.status).toBe(200);
    expect(typeof reuse.body.id).toBe('string');
    expect(reuse.body.position).toBe(3);
  });

  it('rename keeps id and logs the change with the user name', async () => {
    const { app, adminToken } = await makeTestServer();
    const member = await registerMember(app, adminToken, 'peer@uga.edu');
    await init(app, adminToken);
    const p = await request(app).patch('/api/groups/1/codebook/kinds/b').set(auth(member)).send({ label: 'Remember' });
    expect(p.status).toBe(200);
    const got = await request(app).get('/api/groups/1/codebook').set(auth(member));
    expect(got.body.kinds[1]).toMatchObject({ id: 'b', label: 'Remember' });
    const log = await request(app).get('/api/groups/1/codebook/log').set(auth(member));
    const updates = log.body.entries.filter((e: { action: string }) => e.action === 'update');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ user: 'peer@uga.edu', kindId: 'b' });
    expect(updates[0].before.label).toBe('Recall');
    expect(updates[0].after.label).toBe('Remember');
    expect(log.body.entries[0].action).toBe('update');
    const clash = await request(app).patch('/api/groups/1/codebook/kinds/b').set(auth(member)).send({ label: 'CALCULATION' });
    expect(clash.status).toBe(409);
  });

  it('merge flattens chains', async () => {
    const { app, adminToken } = await makeTestServer();
    await init(app, adminToken);
    const m1 = await request(app).post('/api/groups/1/codebook/kinds/a/merge').set(auth(adminToken)).send({ into: 'b' });
    expect(m1.status).toBe(200);
    const m2 = await request(app).post('/api/groups/1/codebook/kinds/b/merge').set(auth(adminToken)).send({ into: 'c' });
    expect(m2.status).toBe(200);
    const byId = Object.fromEntries(m2.body.kinds.map((k: { id: string }) => [k.id, k]));
    expect(byId.a).toMatchObject({ mergedInto: 'c', status: 'retired' });
    expect(byId.b).toMatchObject({ mergedInto: 'c', status: 'retired' });
    expect(byId.c).toMatchObject({ mergedInto: null, status: 'active' });
    const react = await request(app).patch('/api/groups/1/codebook/kinds/a').set(auth(adminToken)).send({ status: 'active' });
    expect(react.status).toBe(400);
  });

  it('merge rejects self, merged, and retired targets', async () => {
    const { app, adminToken } = await makeTestServer();
    await init(app, adminToken);
    const merge = (id: string, into: string) =>
      request(app).post(`/api/groups/1/codebook/kinds/${id}/merge`).set(auth(adminToken)).send({ into });
    expect((await merge('a', 'a')).status).toBe(400);
    await merge('a', 'b');
    expect((await merge('c', 'a')).status).toBe(400); // merged target
    await request(app).patch('/api/groups/1/codebook/kinds/c').set(auth(adminToken)).send({ status: 'retired' });
    expect((await merge('b', 'c')).status).toBe(400); // retired target
  });

  it('non-member gets 403 on GET and POST', async () => {
    const { app, adminToken, db } = await makeTestServer();
    db.prepare("INSERT INTO groups (name) VALUES ('Other')").run();
    const outsider = await registerMember(app, adminToken, 'out@uga.edu', 2);
    const g = await request(app).get('/api/groups/1/codebook').set(auth(outsider));
    expect(g.status).toBe(403);
    const p = await request(app).post('/api/groups/1/codebook/init').set(auth(outsider)).send({ kinds: KINDS });
    expect(p.status).toBe(403);
  });

  it('seed upserts and is idempotent', async () => {
    const { app, adminToken, db } = await makeTestServer();
    await request(app).post('/api/groups/1/codebook/init').set(auth(adminToken))
      .send({ kinds: [{ id: 'displays', label: 'Displays', category: '[uncategorized]', type: 'other' }] });
    const seed = { kinds: [
      { id: 'displays', label: 'Displays', category: 'Showing', type: 'other' as const },
      { id: 'recall', label: 'Recall', category: 'Cat 2', type: 'question' as const },
    ] };
    const first = seedCodebook(db, 1, seed);
    expect(first).toEqual({ added: 1, updated: 1, unchanged: 0 });
    const second = seedCodebook(db, 1, seed);
    expect(second).toEqual({ added: 0, updated: 0, unchanged: 2 });
    const got = await request(app).get('/api/groups/1/codebook').set(auth(adminToken));
    expect(got.body.kinds.map((k: { id: string; category: string }) => [k.id, k.category]))
      .toEqual([['displays', 'Showing'], ['recall', 'Cat 2']]);
    const log = await request(app).get('/api/groups/1/codebook/log').set(auth(adminToken));
    expect(log.body.entries.filter((e: { action: string }) => e.action === 'seed')).toHaveLength(2);
  });
  describe('categories', () => {
    const cb = (path = '') => `/api/groups/1/codebook${path}`;

    it('GET returns categories and each kind\'s categoryId and category label', async () => {
      const { app, adminToken } = await makeTestServer();
      await init(app, adminToken);
      const got = await request(app).get(cb()).set(auth(adminToken));
      expect(got.status).toBe(200);
      const cats = got.body.categories as { id: string; label: string; type: string; status: string; position: number }[];
      expect(cats.map((c) => [c.label, c.type, c.status])).toEqual([
        ['Cat 1', 'other', 'active'], ['Cat 2', 'question', 'active'],
      ]);
      expect(cats.map((c) => c.position)).toEqual([0, 1]);
      const byLabel = Object.fromEntries(cats.map((c) => [c.label, c.id]));
      const kinds = got.body.kinds as { id: string; category: string; categoryId: string }[];
      expect(kinds.map((k) => [k.id, k.category, k.categoryId])).toEqual([
        ['a', 'Cat 1', byLabel['Cat 1']], ['b', 'Cat 2', byLabel['Cat 2']], ['c', 'Cat 2', byLabel['Cat 2']],
      ]);
    });

    it('adding a kind with a category label creates the category once, per type', async () => {
      const { app, adminToken } = await makeTestServer();
      const add = (label: string, type: string) =>
        request(app).post(cb('/kinds')).set(auth(adminToken)).send({ label, category: 'Directing', type });
      const one = await add('Tells', 'other');
      const two = await add('Instructs', 'other');
      expect(one.status).toBe(200);
      expect(two.status).toBe(200);
      expect(one.body.categoryId).toBe(two.body.categoryId);
      expect(one.body.category).toBe('Directing');
      const q = await add('Asks to direct', 'question');
      expect(q.status).toBe(200);
      expect(q.body.categoryId).not.toBe(one.body.categoryId);
      const got = await request(app).get(cb()).set(auth(adminToken));
      expect(got.body.categories.map((c: { label: string; type: string }) => [c.label, c.type]))
        .toEqual([['Directing', 'other'], ['Directing', 'question']]);
    });

    it('POST /categories rejects a duplicate label in the same type (409) but allows it in the other type', async () => {
      const { app, adminToken } = await makeTestServer();
      const post = (label: string, type: string) =>
        request(app).post(cb('/categories')).set(auth(adminToken)).send({ label, type });
      const first = await post('Probing', 'question');
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ id: expect.any(String), label: 'Probing', type: 'question', status: 'active', position: 0 });
      const dup = await post('PROBING', 'question');
      expect(dup.status).toBe(409);
      expect(dup.body.error).toBe('category label already in use');
      const other = await post('Probing', 'other');
      expect(other.status).toBe(200);
      expect(other.body.position).toBe(1);
      const log = await request(app).get(cb('/log')).set(auth(adminToken));
      const adds = log.body.entries.filter((e: { action: string }) => e.action === 'addCategory');
      expect(adds).toHaveLength(2);
      expect(adds[1]).toMatchObject({ kindId: first.body.id, before: null, after: first.body });
    });

    it('renaming a category changes every kind\'s category label in GET', async () => {
      const { app, adminToken } = await makeTestServer();
      await init(app, adminToken);
      const before = await request(app).get(cb()).set(auth(adminToken));
      const cat2 = before.body.categories.find((c: { label: string }) => c.label === 'Cat 2');
      const p = await request(app).patch(cb(`/categories/${cat2.id}`)).set(auth(adminToken)).send({ label: 'Remembering' });
      expect(p.status).toBe(200);
      expect(p.body).toMatchObject({ id: cat2.id, label: 'Remembering', type: 'question' });
      const got = await request(app).get(cb()).set(auth(adminToken));
      expect(got.body.kinds.map((k: { id: string; category: string }) => [k.id, k.category]))
        .toEqual([['a', 'Cat 1'], ['b', 'Remembering'], ['c', 'Remembering']]);
      const missing = await request(app).patch(cb('/categories/nope')).set(auth(adminToken)).send({ label: 'X' });
      expect(missing.status).toBe(404);
      expect(missing.body.error).toBe('category not found');
      await request(app).post(cb('/categories')).set(auth(adminToken)).send({ label: 'Other Q', type: 'question' });
      const clash = await request(app).patch(cb(`/categories/${cat2.id}`)).set(auth(adminToken)).send({ label: 'other q' });
      expect(clash.status).toBe(409);
    });

    it('retiring a category sets status retired and logs updateCategory', async () => {
      const { app, adminToken } = await makeTestServer();
      const made = await request(app).post(cb('/categories')).set(auth(adminToken)).send({ label: 'Probing', type: 'question' });
      const p = await request(app).patch(cb(`/categories/${made.body.id}`)).set(auth(adminToken)).send({ status: 'retired' });
      expect(p.status).toBe(200);
      expect(p.body).toMatchObject({ id: made.body.id, label: 'Probing', status: 'retired' });
      const got = await request(app).get(cb()).set(auth(adminToken));
      expect(got.body.categories[0].status).toBe('retired');
      const log = await request(app).get(cb('/log')).set(auth(adminToken));
      expect(log.body.entries[0]).toMatchObject({
        action: 'updateCategory', kindId: made.body.id, before: { status: 'active' }, after: { status: 'retired' },
      });
    });

    it('PATCH kind with categoryId of the other type → 400', async () => {
      const { app, adminToken } = await makeTestServer();
      await init(app, adminToken);
      const got = await request(app).get(cb()).set(auth(adminToken));
      const otherCat = got.body.categories.find((c: { type: string }) => c.type === 'other');
      const p = await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ categoryId: otherCat.id });
      expect(p.status).toBe(400);
      expect(p.body.error).toBe('category type does not match kind type');
      // Same category id is fine when the type changes with it.
      const ok = await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ categoryId: otherCat.id, type: 'other' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ type: 'other', categoryId: otherCat.id, category: 'Cat 1' });
    });

    it('POST /kinds accepts a categoryId; an unknown or other-type id is 400', async () => {
      const { app, adminToken } = await makeTestServer();
      const cat = await request(app).post(cb('/categories')).set(auth(adminToken)).send({ label: 'Probing', type: 'question' });
      const add = (body: object) => request(app).post(cb('/kinds')).set(auth(adminToken)).send(body);
      const ok = await add({ label: 'Why', categoryId: cat.body.id, type: 'question' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ categoryId: cat.body.id, category: 'Probing' });
      expect((await add({ label: 'Nope', categoryId: 'missing', type: 'question' })).status).toBe(400);
      const wrong = await add({ label: 'Wrong', categoryId: cat.body.id, type: 'other' });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error).toBe('category type does not match kind type');
      expect((await add({ label: 'No category', type: 'other' })).status).toBe(400);
    });

    // The request a tab on the pre-categories bundle sends when it edits a kind's category.
    it('old-tab PATCH kind with a new category label creates the category; the response keeps the label', async () => {
      const { app, adminToken } = await makeTestServer();
      await init(app, adminToken);
      const p = await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ category: 'Brand new' });
      expect(p.status).toBe(200);
      expect(p.body).toMatchObject({ id: 'b', type: 'question', category: 'Brand new', categoryId: expect.any(String) });
      const got = await request(app).get(cb()).set(auth(adminToken));
      const made = got.body.categories.find((c: { label: string }) => c.label === 'Brand new');
      expect(made).toMatchObject({ id: p.body.categoryId, type: 'question', status: 'active', position: 2 });
      expect(got.body.kinds.find((k: { id: string }) => k.id === 'b')).toMatchObject({ category: 'Brand new', categoryId: made.id });
      // Kind c stays in Cat 2.
      expect(got.body.kinds.find((k: { id: string }) => k.id === 'c').category).toBe('Cat 2');
    });

    it('old-tab PATCH kind with an existing same-type category label reuses its id (ignoring case); another type\'s is not reused', async () => {
      const { app, adminToken } = await makeTestServer();
      await init(app, adminToken);
      const probing = await request(app).post(cb('/categories')).set(auth(adminToken)).send({ label: 'Probing', type: 'question' });
      const p = await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ category: 'probing' });
      expect(p.status).toBe(200);
      expect(p.body).toMatchObject({ id: 'b', categoryId: probing.body.id, category: 'Probing' });
      // 'Cat 1' is an Other category; a Question kind gets a Question 'Cat 1' of its own.
      const cat1Other = (await request(app).get(cb()).set(auth(adminToken))).body.categories
        .find((c: { label: string; type: string }) => c.label === 'Cat 1' && c.type === 'other');
      const q = await request(app).patch(cb('/kinds/c')).set(auth(adminToken)).send({ category: 'Cat 1' });
      expect(q.status).toBe(200);
      expect(q.body.category).toBe('Cat 1');
      expect(q.body.categoryId).not.toBe(cat1Other.id);
      const got = await request(app).get(cb()).set(auth(adminToken));
      expect(got.body.categories.filter((c: { label: string }) => c.label.toLowerCase() === 'probing')).toHaveLength(1);
    });

    describe('categories created along the way are logged as addCategory', () => {
      const addCategoryRows = async (app: import('express').Express, token: string) =>
        ((await request(app).get(cb('/log')).set(auth(token))).body.entries as {
          action: string; user: string; kindId: string; before: unknown; after: { id: string; label: string; type: string };
        }[]).filter((e) => e.action === 'addCategory');

      it('init: one row per category it creates, by the user', async () => {
        const { app, adminToken } = await makeTestServer();
        await init(app, adminToken);
        const got = await request(app).get(cb()).set(auth(adminToken));
        const rows = await addCategoryRows(app, adminToken);
        expect(rows.map((r) => [r.after.label, r.after.type]).sort()).toEqual([['Cat 1', 'other'], ['Cat 2', 'question']]);
        for (const r of rows) {
          expect(r.before).toBeNull();
          expect(r.kindId).toBe(r.after.id);
          expect(r.after).toEqual(got.body.categories.find((c: { id: string }) => c.id === r.kindId));
        }
        expect(new Set(rows.map((r) => r.user)).size).toBe(1);
        expect(rows[0].user).not.toBe('seed');
      });

      it('POST /kinds and PATCH /kinds by label log only a category they create', async () => {
        const { app, adminToken } = await makeTestServer();
        await init(app, adminToken);
        const start = (await addCategoryRows(app, adminToken)).length;
        await request(app).post(cb('/kinds')).set(auth(adminToken)).send({ label: 'Tells', category: 'Directing', type: 'other' });
        await request(app).post(cb('/kinds')).set(auth(adminToken)).send({ label: 'Instructs', category: 'directing', type: 'other' });
        await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ category: 'Cat 2' }); // existing
        await request(app).patch(cb('/kinds/c')).set(auth(adminToken)).send({ category: 'Brand new' });
        const rows = await addCategoryRows(app, adminToken);
        expect(rows.slice(0, rows.length - start).map((r) => [r.after.label, r.after.type]))
          .toEqual([['Brand new', 'question'], ['Directing', 'other']]);
      });

      it('a kind type move that creates the same-label category logs it', async () => {
        const { app, adminToken } = await makeTestServer();
        await init(app, adminToken);
        const p = await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ type: 'other' });
        expect(p.status).toBe(200);
        const rows = await addCategoryRows(app, adminToken);
        expect(rows[0]).toMatchObject({ kindId: p.body.categoryId, after: { label: 'Cat 2', type: 'other' } });
        // Moving c too reuses that category: no new row.
        await request(app).patch(cb('/kinds/c')).set(auth(adminToken)).send({ type: 'other' });
        expect(await addCategoryRows(app, adminToken)).toHaveLength(rows.length);
      });

      it('the seed logs the categories it creates (user seed), and a re-run logs nothing', async () => {
        const { app, adminToken, db } = await makeTestServer();
        await init(app, adminToken);
        const start = (await addCategoryRows(app, adminToken)).length;
        const seed = { kinds: [
          { id: 'a', label: 'Restates', category: 'Showing', type: 'other' as const },
          { id: 'b', label: 'Recall', category: 'Cat 2', type: 'question' as const },
        ] };
        seedCodebook(db, 1, seed);
        const rows = await addCategoryRows(app, adminToken);
        expect(rows).toHaveLength(start + 1);
        expect(rows[0]).toMatchObject({ user: 'seed', after: { label: 'Showing', type: 'other' } });
        seedCodebook(db, 1, seed);
        expect(await addCategoryRows(app, adminToken)).toHaveLength(start + 1);
      });
    });

    it('PATCH kind type without category moves it to the same-label category of the new type', async () => {
      const { app, adminToken } = await makeTestServer();
      await init(app, adminToken);
      const p = await request(app).patch(cb('/kinds/b')).set(auth(adminToken)).send({ type: 'other' });
      expect(p.status).toBe(200);
      expect(p.body).toMatchObject({ id: 'b', type: 'other', category: 'Cat 2' });
      const got = await request(app).get(cb()).set(auth(adminToken));
      const cats = got.body.categories as { id: string; label: string; type: string }[];
      const newCat = cats.find((c) => c.label === 'Cat 2' && c.type === 'other')!;
      expect(newCat).toBeDefined();
      expect(p.body.categoryId).toBe(newCat.id);
      // The question category stays for kind c.
      const c = got.body.kinds.find((k: { id: string }) => k.id === 'c');
      expect(c.categoryId).toBe(cats.find((x) => x.label === 'Cat 2' && x.type === 'question')!.id);
    });
  });

  it('seed aborts without writing when a label belongs to another unmerged kind', async () => {
    const { app, adminToken, db } = await makeTestServer();
    await request(app).post('/api/groups/1/codebook/init').set(auth(adminToken)).send({ kinds: [
      { id: 'mine', label: 'Recall', category: 'Cat 2', type: 'question' },
      { id: 'old', label: 'Displays', category: 'k', type: 'other' },
      { id: 'keep', label: 'Keep', category: 'k', type: 'other' },
    ] });
    // A merged kind may share a label; it does not count.
    const merged = await request(app).post('/api/groups/1/codebook/kinds/old/merge').set(auth(adminToken)).send({ into: 'keep' });
    expect(merged.status).toBe(200);
    const seed = { kinds: [
      { id: 'new', label: 'Brand new', category: 'k', type: 'other' as const },
      { id: 'displays', label: 'Displays', category: 'Showing', type: 'other' as const },
      { id: 'recall', label: ' recall ', category: 'Cat 2', type: 'question' as const },
    ] };
    expect(() => seedCodebook(db, 1, seed)).toThrow(/recall.*mine/is);
    const got = await request(app).get('/api/groups/1/codebook').set(auth(adminToken));
    expect(got.body.kinds.map((k: { id: string }) => k.id)).toEqual(['mine', 'old', 'keep']);
    const log = await request(app).get('/api/groups/1/codebook/log').set(auth(adminToken));
    expect(log.body.entries.filter((e: { action: string }) => e.action === 'seed')).toHaveLength(0);
  });
});
