# Листи модерації, повторний розгляд, амбасадори, скарги — ручний тест

> Зібрано 15.12.2026, пункти 5–9 з [плану після дзвінка 10.12](call-2026-12-10-plan.md). Працює лише
> локально на тестовій базі, на дев ще не викладено. Тексти листів — наші чернетки.
>
> Ручний тест пройдено 20.12.2026 за зведеним файлом [manual-test-2026-12-18.md](manual-test-2026-12-18.md).

Сайт: http://localhost:3000. Паролі — у таблиці на початку `docs/moderation-manual-test.md`. Потрібні
два вікна: звичайне для адміна `test_mindsetter_r4`, приватне для Member `m1lkyway2033`. Листи
приходять за 1–2 хвилини.

## 1. Reject з листом (адмін)

- [x] 1.1. Users → `m1lkyway2033` → **Reject…**: вікно з полем «What to change», темою й готовим текстом.
- [x] 1.2. **Reject and send** з порожнім «What to change»: «Write what the person has to change.»
- [x] 1.3. Напишіть, що змінити, допишіть щось у текст листа → **Reject and send**. Статус **Not approved**.
- [x] 1.4. Лист прийшов на пошту `m1lkyway2033`: ваш текст, список змін, кнопка «Edit your profile».

## 2. Повторний розгляд (Member, потім адмін)

- [x] 2.1. У кабінеті червона плашка «Your profile needs a few changes» з вашою приміткою.
- [x] 2.2. Змініть щось у профілі й, не зберігаючи, натисніть **Send for review again**: сайт просить
      спершу зберегти.
- [x] 2.3. Збережіть і натисніть ще раз: плашка «Your profile is back in review», кнопки більше немає.
- [x] 2.4. На `romanloza211@gmail.com` прийшов лист «A profile was sent for review again».
- [x] 2.5. Адмін: біля **Profile review** лічильник, у людини позначка **Sent for review again**.
- [x] 2.6. **Approve**: людині прийшов лист про схвалення, плашка зникла.

## 3. Block account (адмін)

- [x] 3.1. `m1lkyway2033` → **Block account…**: готовий лист про відмову, без кнопки «Edit your profile».
- [x] 3.2. Зніміть **Send this email**: поля листа зникли, кнопка стала **Block without an email**.
- [x] 3.3. Поверніть прапорець → **Block and send**: акаунт заблоковано, лист прийшов.
- [x] 3.4. **Unblock account**: усе як було, листа немає.

## 4. Заявки амбасадорів (адмін)

Беріть лише заявку **tes test** (`romanloza211@gmail.com`): інші адреси можуть бути чужими.

- [x] 4.1. **Accept…** → **Accept and send** одразу: сайт просить замінити текст у [квадратних дужках].
- [x] 4.2. Впишіть наступний крок → **Accept and send**: статус **Approved**, лист прийшов.
- [x] 4.3. **Move back to New**, потім **Decline…** → **Decline and send**: статус **Rejected**, лист прийшов.

## 5. Скарга з новими причинами

- [x] 5.1. `romanloza211t03` → Bookings → Sessions with me → минула сесія 16.12 о 10:30 → **Report a
      problem**: вісім причин. Скаргу приймаємо 7 днів після сесії, тобто тут до 23.12.
- [x] 5.2. Виберіть одну з нових причин → **Send report**. В адмінці → Reports скарга з цією причиною.

## 6. Новий Mindsetter (за бажанням)

- [x] 6.1. Member проходить **Upgrade** до сторінки «Congratulations!»: на `romanloza211@gmail.com`
      приходить лист «A member became a Mindsetter». Назад у Member акаунт сам не повернеться.
