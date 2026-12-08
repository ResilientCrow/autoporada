/**
 * Branch arch-ui only: the whole state the Arch UI renders, read for one signed-in user.
 * Visibility follows the policy: the same scope SQL the repos use for points and future
 * items, staff-only parts (registry, outline, archive) behind `can`. Writes never pass
 * here: they go through the use cases (`run.ts`).
 */
import type { UseCase } from '@/application/core';
import type { UserPrincipal } from '@/application/ports';
import { readIssueTexts, readOutline, readOutlineItem } from '@/application/use-cases';
import { SETTINGS } from '@/contracts';
import { workingSlot } from '@/domain/calendar';
import { can } from '@/domain/policy';
import { instantToWallClock, parseWallTime, toIsoDate } from '@/domain/time';

import type { WebContainer } from '../container';
import { runRegistered } from '../pipeline';
import { archCalendar } from './arch-calendar';
import { archItems } from './arch-items';
import { lastGeneratedOf, liveFutures, livePoints, liveSince } from './arch-live';
import { archPlaceholders, withServerStatusOf } from './arch-placeholders';
import { cardsFor, peopleFor } from './arch-people';

type Json = Record<string, unknown>;

async function call<In, Out>(
  c: WebContainer,
  principal: UserPrincipal,
  useCase: UseCase<In, Out>,
  input: In,
  requestId = 'arch.state',
): Promise<Out | null> {
  const r = await runRegistered(c, useCase, { principal, requestId, input });
  return r.ok ? r.value : null;
}

/** Arch's `State` for this viewer; `vers` holds the versions the writes must send back. */
export async function archState(
  c: WebContainer,
  principal: UserPrincipal,
  requestId: string,
): Promise<Json> {
  const db = c.arch;
  const actor = principal.actor;
  const ctx = { principal, now: c.app.clock.now(), requestId };
  const staff = can(actor, { action: 'issue.preview' });
  const head = can(actor, { action: 'issue.edit' });
  const now = c.app.clock.now();
  const today = instantToWallClock(now).date;
  const vers: Record<string, number> = {};

  // ---- settings ----
  const stored = new Map(
    (await db.settings()).map((r) => [r.key, { value: r.value, version: r.version }]),
  );
  const setting = <K extends keyof typeof SETTINGS>(k: K) => {
    const row = stored.get(k);
    vers[`settings:${k}`] = row?.version ?? 0;
    const parsed = row ? SETTINGS[k].schema.safeParse(row.value) : null;
    return (parsed?.success ? parsed.data : SETTINGS[k].default) as (typeof SETTINGS)[K]['default'];
  };
  const deadline = setting('deadline');
  const reminders = setting('reminders');
  const annex1 = setting('texts.annex1');
  const planned = setting('calendar').plannedThrough;
  const rule = { dayOffset: deadline.dayOffset, time: parseWallTime(deadline.time) };

  // ---- issues ----
  const issueRows = await db.issues();
  const { plannedThrough, slots, poradas } = archCalendar(issueRows, planned, today, rule);

  // ---- points and future items, as the policy lets this viewer see them ----
  // Only the live working set (ADR 0070): nothing generated, withdrawn or over is sent again.
  const cut = lastGeneratedOf(issueRows);
  const since = liveSince(cut, toIsoDate(today));
  const futureRows = liveFutures(await db.futures(ctx, since), actor.id, since);
  const liveAkceIds = new Set(futureRows.map((f) => f.id));
  const pointRows = livePoints(
    await db.points(ctx, cut, [...liveAkceIds]),
    actor.id,
    cut,
    liveAkceIds,
  );
  const pIds = pointRows.map((p) => p.id);
  const fIds = futureRows.map((f) => f.id);
  const pEvents = await db.pointEvents(pIds);
  const fEvents = await db.futureEvents(fIds);
  const { archPoints, archFutures } = archItems({
    pointRows,
    futureRows,
    pEvents,
    fEvents,
    vers,
    today,
    poradas,
    viewerId: actor.id,
    staff,
  });

  // ---- people ----
  const userRows = await db.users(null);
  // Cards are for whoever writes people into a point; a student copies only themselves.
  const viewer = !can(actor, { action: 'point.create' })
    ? 'none'
    : actor.isStudent
      ? 'student'
      : 'staff';
  const functions = await db.functions(head || viewer === 'staff' ? null : [actor.id]);
  const archUsers = peopleFor({
    rows: userRows,
    actorId: actor.id,
    head,
    staff,
    named: new Set<string>([
      actor.id,
      ...pointRows.map((p) => p.authorId),
      ...futureRows.map((f) => f.authorId),
      ...(staff ? [...pEvents, ...fEvents].flatMap((e) => (e.actorId ? [e.actorId] : [])) : []),
    ]),
    functions,
    vers,
  });
  const cards = cardsFor({ rows: userRows, actorId: actor.id, viewer, functions });

  const work = workingSlot(today, slots) ?? slots[0];
  const ph = await archPlaceholders(db, { staff, head }, futureRows, vers);
  const docs = staff ? await db.documents() : [];
  // A generated porada is metadata only: its content is read on demand (`documents.read`).
  // A virtual porada (no row yet, ADR 0054) keeps annexes too: `arch.annexes` saves them.
  const openMondays = [
    ...issueRows.filter((r) => r.status === 'open').map((r) => r.monday),
    ...slots.filter((sl) => !sl.stored).map((sl) => toIsoDate(sl.monday)),
  ];
  const annexList = staff ? await db.annexes(openMondays) : [];
  const annexRows = new Map<string, unknown>(annexList.map((r) => [r.monday, r.annexes]));
  // What `arch.annexes` sends back; a Monday with no row yet saves against 0.
  for (const r of annexList) vers[`annexes:${r.monday}`] = r.version;
  const annexSetting = (m: string): unknown[] => {
    const v = annexRows.get(m);
    return Array.isArray(v) ? (v as unknown[]) : [];
  };

  const issueOut = async (
    monday: string,
    row: (typeof issueRows)[number] | undefined,
    slot: { meetingDate: unknown; deadlineAt: Date; status: string } | undefined,
  ) => {
    if (row) vers[`issue:${monday}`] = row.version;
    const open = (row?.status ?? 'open') === 'open';
    const content = staff && open;
    // Without the outline, the two generated slots still frame a preview of one's own report.
    let rows: Json[] = staff
      ? []
      : (['meetings', 'events'] as const).map((slot) => ({
          id: `slot-${slot}`,
          section: 'pokyny',
          slot,
          persistence: 'standing',
          title: slot === 'meetings' ? 'Zatím známá jednání' : 'Zatím známé akce',
          body: { type: 'doc', content: [] },
          quotes: [],
          pointId: null,
        }));
    // Texts of a porada are staff's until it is published (issue.preview).
    let present = content ? (row?.presentText ?? '') : '';
    let guests = content ? (row?.guestsText ?? '') : '';
    let annex2: unknown = content ? (row?.annex2 ?? null) : null;
    // What the porada stores itself, not carried or derived: what a drop hands over (ADR 0054).
    let ownRows = false;
    if (content) {
      const items = row ? await db.issueItems(row.id) : [];
      ownRows = items.length > 0;
      if (items.length) {
        rows = items.map((it) => ({
          id: it.lineageId,
          section: it.section,
          slot: it.slot,
          persistence: it.persistence,
          title: it.title ?? '',
          body: it.body ?? { type: 'doc', content: [] },
          quotes: it.quotes,
          pointId: it.sourcePointId,
        }));
      } else {
        const outline = await call(c, principal, readOutline, { monday });
        if (outline) {
          for (const section of ['pokyny', 'hospodareni'] as const) {
            for (const r of outline[section]) {
              const item = r.proposal
                ? null
                : await call(c, principal, readOutlineItem, { monday, lineageId: r.lineageId });
              rows.push({
                id: r.lineageId,
                section,
                slot: r.slot,
                persistence: r.persistence,
                title: r.title,
                body: item?.body ?? { type: 'doc', content: [] },
                quotes: item?.quotes ?? [],
                pointId: r.proposal?.pointId ?? null,
                ...(r.proposal?.isNew && { isNew: true }),
              });
            }
          }
        }
      }
      const texts = await call(c, principal, readIssueTexts, { monday });
      if (texts) {
        present = texts.present;
        guests = texts.guests;
        annex2 = texts.annex2.content.length ? texts.annex2 : null;
      }
    }
    const doc =
      row && docs.filter((d) => d.issueId === row.id).sort((a, b) => b.version - a.version)[0];
    let docOut: Json | undefined;
    if (doc) {
      docOut = {
        at: doc.generatedAt.toISOString(),
        by: '',
        pdf:
          doc.pdfStatus === 'ready' ? 'ready' : doc.pdfStatus === 'failed' ? 'failed' : 'rendering',
        ...(doc.pdfFailure && { pdfFailure: doc.pdfFailure }),
      };
    }
    return {
      monday,
      meetingDate: row?.meetingDate ?? (slot ? toIsoDate(slot.meetingDate as never) : monday),
      deadlineAt: (row?.deadlineAt ?? slot?.deadlineAt ?? now).toISOString(),
      status: row?.status ?? slot?.status ?? 'open',
      present,
      guests,
      annex2,
      annexes: content ? annexSetting(monday) : [],
      own: {
        rows: ownRows,
        present: content && (row?.presentText ?? null) !== null,
        guests: content && (row?.guestsText ?? null) !== null,
        annex2: content && (row?.annex2 ?? null) !== null,
      },
      rows,
      placeholders: open ? ph.placeholders : {},
      ...(docOut && { doc: docOut }),
    };
  };
  const archIssues: Json[] = [];
  for (const r of issueRows) archIssues.push(await issueOut(r.monday, r, undefined));
  // The working porada and the one a point handed in now goes to, when they have no row yet.
  const handIn = slots.find((x) => x.status === 'open' && x.deadlineAt.getTime() > now.getTime());
  // Earlier open ones too: the preflight sends the headmaster to close them first.
  const last =
    [work, handIn]
      .filter(Boolean)
      .map((x) => toIsoDate(x!.monday))
      .sort()
      .at(-1) ?? '';
  for (const sl of slots) {
    const m = toIsoDate(sl.monday);
    if (!sl.stored && m <= last) archIssues.push(await issueOut(m, undefined, sl));
  }
  archIssues.sort((a, b) => String(a['monday']).localeCompare(String(b['monday'])));
  // The headmaster's placeholder status is the server's reading of each open porada (ADR 0061).
  const placeholderChecks = head
    ? await withServerStatusOf(c, principal, ph.placeholderChecks, archIssues)
    : ph.placeholderChecks;

  // ---- registry ----
  let registry: Json[] = [];
  if (can(actor, { action: 'registry.view' })) {
    const { lists, entries } = await db.registry();
    registry = lists.map((l) => {
      vers[l.id] = l.version;
      return {
        key: l.key,
        id: l.id,
        purpose: l.purpose,
        docLabel: l.docLabel,
        name: l.title,
        archived: !l.active,
        entries: entries
          .filter((e) => e.listId === l.id)
          .map((e) => ({
            id: e.id,
            givenName: e.givenName,
            familyName: e.familyName,
            classCode: e.classCode,
            isNew: e.firstPublishedIssueId === null,
          })),
      };
    });
  }

  // ---- access requests ----
  const reqRows = await db.accessRequests(head ? null : actor.id);
  const byId = new Map(userRows.map((u) => [u.id, u]));
  const requests = reqRows.map((r) => {
    vers[r.id] = r.version;
    const u = byId.get(r.userId);
    return {
      id: r.id,
      name: u?.displayName ?? '',
      email: u?.email ?? '',
      reason: r.reason,
      at: r.createdAt.toISOString(),
      state: r.state,
      ...(r.decidedAt && { decidedAt: r.decidedAt.toISOString() }),
      userId: r.userId,
    };
  });

  return {
    v: 0,
    now: now.toISOString(),
    userId: actor.id,
    users: archUsers,
    cards,
    points: archPoints,
    futures: archFutures,
    issues: archIssues,
    placeholderChecks,
    plannedThrough: toIsoDate(plannedThrough),
    registry,
    requests,
    settings: {
      dayOffset: deadline.dayOffset,
      time: deadline.time,
      remindSoft: reminders.soft,
      remindHard: reminders.hard,
      annex1Heading: annex1.heading,
      annex1Intro: annex1.intro,
    },
    mails: [],
    stepUpAt: principal.authTime.toISOString(),
    seq: Date.now(),
    audit: [],
    vers,
  };
}
