# НАШ КРУГ — заметки для продолжения работы (27.12.2026)

Семейная соцсеть: HTML/CSS/JavaScript, Supabase (бесплатный), GitHub Pages, PWA, интерфейс на русском.
Сайт: https://zubcoalexandru13-bit.github.io/nash-krug/  ·  репозиторий `nash-krug`, все файлы в корне.
Английский (отдельный репозиторий `alex-english`): https://zubcoalexandru13-bit.github.io/alex-english/
Игра «Выживший» (отдельный репозиторий): https://zubcoalexandru13-bit.github.io/vyzhivshiy-online/

## Правила
Отвечать по-русски. Работать экономно, не переписывать готовое, менять только то, что просят.
Секретные ключи не класть в клиентский код и в репозиторий.

## Сделано
Вход и семья, лента, чаты, аудиозвонки, календарь, уведомления, игры, шапка и обои личных чатов,
тёмный дизайн, истории на 24 часа (вместо «Воспоминаний»).

## База (SQL по порядку)
supabase.sql, -2, -3, -cleanup, -4 (хранится только у владельца: внутри секретный ключ push), -5, -6, -7 (истории),
-8 (удаление «Воспоминаний», выполнен). Для английского: supabase-english.sql (в репозитории alex-english).
Edge Function `push` = push-function.ts, «Verify JWT» выключен.

## Что можно делать дальше (из первого плана, ещё не сделано)
Семейные игры и викторина, голосования и планы, вопрос дня, семейная карта, достижения, поиск, финальная проверка.

## Рация (supabase-11.sql, radio.js)
- Таблицы radio_sessions/radio_signals, функции radio_start/answer/end/ping. Звонки (calls.js, supabase-5.sql) не менялись, звонок закрывает рацию.
- Push о вызове и пропущенном вызове по рации: supabase-12.sql (push_jobs оборачивает push_jobs_base). Если позже менять push_jobs, после этого снова выполнить supabase-12.sql.
- В chat.js только две строки: window.radioList / window.radioHead.

## Видеозвонки (supabase-13.sql, video.js)
- Тот же звонок с calls.video=true; вызов/занятость/пропущенные общие с аудио. Группового режима нет.
- supabase-13 переопределяет push_jobs (после 11 и 12).

## Статус «В сети» (supabase-14.sql, presence.js)
- Таблица presence: строка на вкладку, heartbeat 25 с, онлайн = активна и не старше 60 с.

## NEXORA FIT (supabase-15.sql, fit.js)
- Только ручной ввод (source=manual). HealthKit требует нативного iOS-приложения, не реализовано.
- Подробности видит владелец (RLS); семья только через fit_family, opt-in, за сегодня.

## Слабая сеть (callnet.js, supabase-16.sql)
- Сигналы повторяются; таймаут соединения 45 с с повторами на 14 и 28 с. Журнал: select * from private.call_log limit 10;

## Ответы и реакции в чатах (2026-12-31)
msgactions.js (меню по удержанию, свайп вправо, цитаты, реакции), supabase-17.sql (messages.reply_to, message_reactions, react_message). chat.js — только точки подключения. Без SQL чат работает как раньше. Кэш nash-krug-v20. На реальных iPhone/Android не проверено.
