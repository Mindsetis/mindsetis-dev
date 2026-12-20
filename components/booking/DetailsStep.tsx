'use client';

import { useTranslations } from 'next-intl';
import { type Ref } from 'react';

import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Textarea } from '@/components/ui/textarea';
import { SESSION_RULES } from '@/lib/sessions/rules';

import { EYEBROW } from './DateTimeStep';

type DetailsStepProps = {
  topics: string[];
  topic: string;
  onTopic: (topic: string) => void;
  message: string;
  onMessage: (message: string) => void;
  /** Already decoded, localized messages. */
  topicError: string | null;
  messageError: string | null;
  onContinue: () => void;
  headingRef: Ref<HTMLHeadingElement>;
};

/** Step 3 — "What's it about?" (Figma `1775:35464`; mobile `1790:39374`). */
export function DetailsStep({
  topics,
  topic,
  onTopic,
  message,
  onMessage,
  topicError,
  messageError,
  onContinue,
  headingRef,
}: DetailsStepProps) {
  const t = useTranslations('booking.step2');

  return (
    <div className="flex flex-col gap-6">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-[32px] leading-none outline-none md:text-h3"
      >
        {t('title')}
      </h1>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onContinue();
        }}
        className="flex flex-col gap-6 md:rounded-3xl md:border md:border-border md:bg-card md:p-12"
      >
        {topics.length > 0 ? (
          <section className="flex flex-col gap-3" aria-labelledby="booking-topic">
            <p id="booking-topic" className={EYEBROW}>
              {t('topic')}
            </p>
            <div
              role="group"
              aria-labelledby="booking-topic"
              aria-describedby={topicError ? 'booking-topic-error' : undefined}
              className="flex flex-wrap gap-2"
            >
              {topics.map((item) => (
                <Chip
                  key={item}
                  selected={item === topic}
                  showCheck
                  onClick={() => onTopic(item)}
                  className="h-[54px] px-4 text-base"
                >
                  {item}
                </Chip>
              ))}
            </div>
            {topicError ? (
              <p id="booking-topic-error" role="alert" className="text-sm font-medium text-error">
                {topicError}
              </p>
            ) : null}
          </section>
        ) : null}

        <section className="flex flex-col gap-2">
          <label htmlFor="booking-message" className={EYEBROW}>
            {t('request')}
          </label>
          <Textarea
            id="booking-message"
            value={message}
            onChange={(event) => onMessage(event.target.value)}
            placeholder={t('requestPlaceholder')}
            rows={4}
            aria-required="true"
            aria-invalid={messageError ? true : undefined}
            aria-describedby={
              messageError ? 'booking-message-error booking-message-count' : 'booking-message-count'
            }
            className="min-h-[110px] p-3 text-tiny font-normal md:min-h-[88px]"
          />
          <div className="flex items-start justify-between gap-3">
            {messageError ? (
              <p id="booking-message-error" role="alert" className="text-sm font-medium text-error">
                {messageError}
              </p>
            ) : (
              <span />
            )}
            <p
              id="booking-message-count"
              className="ml-auto shrink-0 text-tiny text-muted-foreground"
            >
              {t('characters', {
                count: message.length,
                max: SESSION_RULES.maxRequestMessageLength,
              })}
            </p>
          </div>
        </section>

        <Button type="submit" variant="primaryOutline" size="lg" className="w-full">
          {t('continue')}
        </Button>
      </form>
    </div>
  );
}
