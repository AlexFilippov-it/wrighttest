# WrightTest Security MVP: краткое руководство

Security работает внутри существующих проектов WrightTest. Он анализирует **сведения, уже собранные обычными Checks**: не запускает сканирование, не обращается к дополнительным адресам, не встраивает модель и не подтверждает наличие уязвимости автоматически.

## 1. Настройте разрешённое окружение

Откройте проект → **Security → Settings**, выберите существующее окружение. Включите конфигурацию, укажите разрешённые точные HTTP(S) origins и будущий срок действия (UTC). Отдельно включите сбор трафика. По умолчанию оба переключателя выключены. Ни один адрес не обходится только ради сохранения настроек. Укажите точные имена сессионных cookies, если знаете их назначение (не более 16, регистр учитывается). Вводятся только **имена**, а не значения и не пары `name=value`. Параметры частоты и параллельности остаются декларативными для будущего исполнителя.

Owner меняет периметр и имена cookies; другие активные участники могут его просматривать. Позднее изменение разрешения не расширяет ранее собранные данные автоматически. Для новых наблюдений нужен обычный Check в выбранном окружении.

## 2. Наполните каталог

Запустите обычный Browser или HTTP Check с явно выбранным окружением. На вкладке **Endpoints** появятся нормализованные пути разрешённых запросов. Дополнительно можно добавить endpoint вручную или импортировать локальный OpenAPI/Swagger JSON с выбранным разрешённым origin. Внешние ссылки, YAML и серверные префиксы автоматически не разрешаются. Не помещайте секреты в ручные пути. Неизвестные сегменты наблюдаемых путей заменяются `{value}`; неоднозначные пути могут быть обобщены, поэтому используйте ID при выборе.

## 3. Проанализируйте сохранённые наблюдения

Выберите endpoints и категории, нажмите Analyze. Это **не дополнительный сетевой запрос**. Доступны 20 правил по HTTPS/TLS, заголовкам, CORS, cookies, явным HTTP-статусам и существующим JSON-assertions. PASS/FAIL означает только результат конкретного правила по наблюдённым данным; NOT TESTED означает недостаток доказательств, N/A — неприменимость.

TLS: сведения берутся из уже согласованного соединения, когда они доступны. Оценивается срок действия сертификата относительно момента наблюдения, а не текущей даты; доверие — только по явному флагу проверки соединения, а версия — только реально согласованная. Browser не даёт надёжного результата проверки доверия, поэтому он может оставаться NOT TESTED. Не выполняется отдельное получение сертификата или перебор протоколов; не изменяется проверка TLS.

Session cookies: сравниваются только точные имена, заданные Owner, с уже доступными Set-Cookie; записываются только агрегаты Secure, HttpOnly, SameSite. Имена, значения, сырые заголовки, тела, содержимое сертификата и секретные URL-параметры не включаются в наблюдения или AI-экспорт. Если данных нет, не считать это FAIL или PASS. Общие cookie-сигналы не доказывают назначение cookies.

## 4. Работайте с находками и покрытием

Overview показывает фактические известные/проверенные endpoints, оценки по отдельным правилам и динамику. Findings сохраняет первичное и повторное обнаружение без дублей. FAIL создаёт неподтверждённую находку. Owner может подтвердить, принять риск, отметить ложное срабатывание или закрыть после более поздней успешной перепроверки другого запуска. PASS сам не закрывает, а NOT TESTED/N/A не закрывают и не подтверждают. Новое несоответствие после исправления вновь открывает находку. История связана с имеющимися Checks/Run.

## 5. Получите AI-рекомендации

Выберите **AI Assistant**, запросите страницу безопасного контекста, проверьте предпросмотр, скачайте JSON или скопируйте только выбранный контекст. Используйте готовый рекомендованный запрос в доверенном внешнем AI-клиенте. Дополнительные детали получаются по ID endpoints и правил; вся история проекта не выгружается. Даже безопасный контекст содержит сведения о периметре; не отправляйте его без осознанного решения и необходимых прав.

Если клиент поддерживает MCP stdio, Owner явно создаёт ограниченный токен в AI Assistant (1–30 дней, одноразовое отображение), сохраняет его отдельно в менеджере секретов и использует готовый пример конфигурации с выбранным backend URL. Профиль `security-read` содержит только `get_security_context` и `get_security_details`. Токен `wts_` не даёт доступа к изменению проекта, браузеру, сетевым проверкам или принятию риска. Обычный MCP с 32 инструментами остаётся отдельным. Облачный или локальный AI-клиент должен поддерживать локальный stdio MCP или доступный пользователю безопасный способ его подключения; автоматически не связываем аккаунты/провайдеров. Примеры не содержат фактического токена. Подробности: [MCP-запуск](mcp-server.md#security-read-only-profile-security-stage-3).

## 6. Импортируйте и подтвердите план

Скачайте шаблон JSON, передайте модели безопасный контекст и запросите план в указанной структуре. Модель не должна предлагать неподтверждённые уязвимости как факт, выполнять команды или добавлять новые сетевые адреса. Импортируйте JSON в AI Assistant, исправьте неизвестные IDs или ошибки формата, измените рекомендуемые правила и приоритет/обоснование, выделите только нужные строки, подтвердите. Backend получит исключительно выбранные ID существующих endpoints и rule IDs; текст модели не является командой и не отправляется в backend. Применяется только офлайн-анализ уже сохранённых наблюдений. Ни AI, ни его read-only токен не могут самостоятельно применить план. Для свежих сведений сначала запустите обычный Check самостоятельно в разрешённом окружении.

## 7. Демонстрация

Историческая локальная приёмка использовала отдельный синтетический сценарий во временном окружении, без рабочей БД, внешних сайтов и реальной модели. Текущий интерфейс, демонстрационные снимки и последовательность действий описаны в [Passive Security Analysis](security-analysis.md) и [Product Tour](product-tour.md). Если используете локальный AI-клиент, подключайте ограниченный MCP-профиль согласно инструкции, отдельно проверив доступы. Отдельная модель не требуется для обычного пассивного анализа.

## Известные ограничения и выпуск

Это пассивный MVP. Нет активного сетевого исполнителя, полного анализа TLS/цепочки сертификатов, проверки всех поддерживаемых протоколов, активной классификации CORS, полной проверки значений заголовков, автоматической идентификации сессионной роли cookies, произвольной проверки схем OpenAPI или проверки всех сценариев авторизации. Сбор ограничен 50 наблюдениями на Run, четырьмя pending обработчиками, bounded timeout, точными origins, opt-in и сроком. Не все ресурсы/редиректы наблюдаются; пропуски остаются NOT TESTED. История AI деталей ограничена; рекомендации остаются предположениями до человеческой проверки. Ранее заблокированный полный E2E Stage 0 не повторялся и остаётся NOT TESTED; MVP не является разрешением на production-релиз или активное исполнение.

## Security MVP Stage 4 — targeted acceptance (2026-12-24, local)

| Scenario | Status | Evidence / limits |
|---|---|---|
| Additive configuration migration | PASS | All 30 migrations applied to fresh disposable PostgreSQL; new Owner-only exact cookie-name list defaults empty. Working DB untouched. |
| Native passive rules and scope | PASS | 12/12 focused backend tests, no skips. 20 rules; synthetic TLS certificate validity at observation time (historical validity), explicit trust and observed protocol, missing/HTTP applicability, session-cookie counts with configured exact names, role/config/revision gate. No raw fields or declared cookie names in observed/AI data. |
| Receipt time and concurrency fix | PASS | Targeted 4/4 re-run (subset of the backend tests), same-scope concurrent old/new event order, stale/equal replay, invalid future timestamp and later-persisted distinct older run. Internal passive recording serializes under existing scope lock and uses real response receipt timestamp; ordinary and role/config transaction semantics preserved. No new migration. |
| Passive metadata collection | PASS | 8/8 focused pure backend collector/projector tests; bounded Browser local metadata retrieval, exact matching, UTC/protocol and trust projection, unknown data and receipt-time preservation. No live TLS handshake was exercised; no trust bypass. |
| MCP | PASS | 27/27 small MCP suite, 20-rule schema, bounded evidence, restricted profile unchanged (two Security tools, ordinary 32). |
| AI Assistant and locales | PASS | 12/12 frontend unit; isolated Owner mock-browser checks reject cookie=value, save exact name, localized rules, safe context excludes names and tokens, context/template downloads, distinct invalid JSON error, concrete config examples without tokens, 390 px no overflow. All 20 rule titles, descriptions and remediation texts RU/EN. |
| Practical new passive demo | PASS | Fresh disposable named DB, ordinary mixed HTTP+Browser Check 3/3 steps PASS. Two normalized endpoints linked to Check; exactly two expected fixture GET requests overall. Offline 40 results (20×2): 9 PASS, 5 FAIL, 7 NOT_TESTED, 19 N/A; five synthetic findings. Actual MCP stdio context against the same disposable backend returns only two Security tools and confirms same two endpoints/counts. Synthetic JSON plan imported and fixture-only confirmed; one selected contract-status PASS appended, new result ID verified, no additional target requests. First run had an incomplete-catalog technical assertion; corrected concurrent passive recording/time semantics and final demo passed. Owned temporary processes/data cleaned. This is historical targeted fixture evidence; see the current [Security guide](security-analysis.md). |
| TypeScript and localization | PASS | Final backend/frontend/MCP tsc, i18n (1751 English/Russian messages), git diff --check. |
| Live TLS / real model | NOT TESTED | TLS metadata and rules tested on synthetic structured facts; practical demo uses local HTTP, not live TLS. Browser trust unavailable by design; no separate handshake or verification bypass. No configured local model runtime or installed model found on Mac in common locations/processes, so not installed or run. |
| Prior Stage 0 comprehensive E2E | NOT TESTED | Not repeated, bypassed, or reclassified. No broad repeat of earlier audit or regression. |

**Decision:** scoped passive Security MVP implementation and new synthetic workflow complete locally. This is not a production release/active executor approval. Existing working data and production remain unchanged, no new mandatory services/dependencies, commit, push or deploy. Remaining limitations are documented in the MVP guide and known-limitations.
