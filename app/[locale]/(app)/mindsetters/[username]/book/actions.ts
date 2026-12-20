'use server';

import { createAction } from '@/lib/api';
import { ActionError } from '@/lib/api/errors';
import { notifySessionInApp } from '@/lib/notifications/server';
import { requestExpiresAt, SESSION_AGREEMENT_VERSION, SESSION_RULES } from '@/lib/sessions/rules';
import {
  getBookingEligibility,
  loadBookableMindsetter,
  loadBusyRanges,
  notifySession,
  type SessionRow,
} from '@/lib/sessions/server';
import { isSlotAvailable, isValidTimeZone } from '@/lib/sessions/slots';
import { createClient as createServiceClient } from '@/lib/supabase/service';
import { requestSessionSchema } from '@/lib/validation/sessions';

/** Postgres exclusion_violation — the database refused a second booking of the same time. */
const EXCLUSION_VIOLATION = '23P01';
/** Postgres unique_violation — a second open request to the same Mindsetter. */
const UNIQUE_VIOLATION = '23505';

/**
 * Send a FREE 1:1 session request (`docs/sessions-step1.md`). Everything the booking page showed
 * is checked again here: who may book, that the Mindsetter takes free requests, the duration and
 * topic, the open-request limits, and that the time is still free on their schedule. The row is
 * written with the service role (no client write policy on `sessions`); the database's own
 * exclusion constraint is the last word on double booking. The Mindsetter gets an email.
 */
export const requestSession = createAction(
  requestSessionSchema,
  async (input): Promise<{ sessionId: string }> => {
    const eligibility = await getBookingEligibility();
    if (eligibility.status === 'signin') {
      throw new ActionError('unauthenticated', 'Sign in to book a session.');
    }
    if (eligibility.status !== 'ok') {
      throw new ActionError(
        'forbidden',
        eligibility.status === 'profile'
          ? 'Finish your profile to book a session.'
          : 'Your account can’t book sessions right now.',
      );
    }
    const bookerId = eligibility.userId;

    const mindsetter = await loadBookableMindsetter(input.mindsetterUsername);
    if (!mindsetter) {
      throw new ActionError('not_found', 'This Mindsetter isn’t taking requests right now.');
    }
    if (mindsetter.id === bookerId) {
      throw new ActionError('forbidden', 'You can’t book a session with yourself.');
    }
    if (!mindsetter.durations.some((minutes) => minutes === input.durationMin)) {
      throw new ActionError('validation_error', 'Choose one of the offered durations.');
    }
    const topic = input.topic?.trim() || undefined;
    if (topic && mindsetter.topics.length > 0 && !mindsetter.topics.includes(topic)) {
      throw new ActionError('validation_error', 'Choose one of the offered topics.');
    }

    const service = createServiceClient();
    // Requests past their answer deadline still read `requested` until the 10-minute timer runs;
    // retire this booker's and this Mindsetter's ones now, so they hold neither the time nor the
    // limits (code review 01.12.2026). Ids come from the session / database, not from input.
    await service
      .from('sessions')
      .update({ status: 'expired' })
      .eq('status', 'requested')
      .eq('session_type', 'free')
      .lte('expires_at', new Date().toISOString())
      .or(`booker_id.eq.${bookerId},mindsetter_id.eq.${mindsetter.id}`);

    const { data: open, error: openError } = await service
      .from('sessions')
      .select('mindsetter_id')
      .eq('booker_id', bookerId)
      .eq('status', 'requested');
    if (openError) throw new ActionError('internal_error', 'Could not send the request.');
    if ((open ?? []).length >= SESSION_RULES.maxOpenRequestsPerBooker) {
      throw new ActionError(
        'rate_limited',
        `You already have ${SESSION_RULES.maxOpenRequestsPerBooker} requests waiting for an answer.`,
      );
    }
    const toSame = (open ?? []).filter((row) => row.mindsetter_id === mindsetter.id).length;
    if (toSame >= SESSION_RULES.maxOpenRequestsPerMindsetter) {
      throw new ActionError(
        'rate_limited',
        'You already have a request waiting for this Mindsetter’s answer.',
      );
    }
    // Requests SENT in the last 24 h, whatever became of them — a request → cancel loop must not
    // become a way to flood a Mindsetter's inbox (security review 01.12.2026). Counted in the
    // database, so it holds even where the IP rate limiter isn't configured.
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    const { data: recent, error: recentError } = await service
      .from('sessions')
      .select('mindsetter_id')
      .eq('booker_id', bookerId)
      .gte('created_at', dayAgo);
    if (recentError) throw new ActionError('internal_error', 'Could not send the request.');
    const recentToSame = (recent ?? []).filter((row) => row.mindsetter_id === mindsetter.id).length;
    if (
      (recent ?? []).length >= SESSION_RULES.maxRequestsPerDay ||
      recentToSame >= SESSION_RULES.maxRequestsPerMindsetterPerDay
    ) {
      throw new ActionError(
        'rate_limited',
        'You’ve sent the maximum number of requests for today.',
      );
    }

    const startsAt = new Date(input.startsAt);
    const busy = await loadBusyRanges(mindsetter.id, bookerId);
    const free = isSlotAvailable({
      weekly: mindsetter.weekly,
      timeZone: mindsetter.timeZone,
      durationMin: input.durationMin,
      busy,
      startsAt,
    });
    if (!free) {
      throw new ActionError('conflict', 'This time is no longer available. Please pick another.');
    }

    const now = new Date();
    const endsAt = new Date(startsAt.getTime() + input.durationMin * 60_000);
    const { data: row, error } = await service
      .from('sessions')
      .insert({
        mindsetter_id: mindsetter.id,
        booker_id: bookerId,
        session_type: 'free',
        status: 'requested',
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        duration_min: input.durationMin,
        topic: topic ?? null,
        request_message: input.message,
        booker_timezone: isValidTimeZone(input.timeZone) ? input.timeZone : null,
        expires_at: requestExpiresAt(now, startsAt).toISOString(),
        // The schema lets nothing through without the checkbox.
        agreement_accepted_at: now.toISOString(),
        agreement_version: SESSION_AGREEMENT_VERSION,
      })
      .select(
        'id, mindsetter_id, booker_id, starts_at, ends_at, duration_min, topic, request_message, booker_timezone, meet_url',
      )
      .single();
    if (error) {
      if (error.code === EXCLUSION_VIOLATION) {
        throw new ActionError('conflict', 'This time was just taken. Please pick another.');
      }
      if (error.code === UNIQUE_VIOLATION) {
        // `sessions_one_open_request_per_pair`: a parallel request to the same Mindsetter won.
        throw new ActionError(
          'rate_limited',
          'You already have a request waiting for this Mindsetter’s answer.',
        );
      }
      console.error('[sessions] request insert failed:', error.message);
      throw new ActionError('internal_error', 'Could not send the request. Please try again.');
    }

    await notifySession('request', row as SessionRow, 'mindsetter');
    await notifySessionInApp(
      'session_request',
      (row as SessionRow).id,
      mindsetter.id,
      {},
      `session_request:${(row as SessionRow).id}`,
    );
    return { sessionId: row.id };
  },
  { rateLimit: { key: 'sessions:request', limit: 10, window: '10 m' } },
);
