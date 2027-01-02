# Changelog

## [Unreleased]

## [1.4.0] - 2027-01-02

MINOR release: плагин называется `opencode-agent-files`, потому что загружает не только `.agents`, но и `mcp.json`.

- Id плагина сменился с `agents-dir` на `agent-files`, его показывает список расширений и журнал. Настройки и поведение прежние.
- Старый адрес репозитория перенаправляется на новый, прежние теги на месте.
- Имя программы sidecar, переменная `OPENCODE_AGENTS_DIR_SIDECAR` и отметки правил в открытых сессиях не изменились.

## [1.3.0] - 2026-12-31

MINOR release: правила из `.agents/rules` загружаются сами, а сессия в подпапке видит агентов проекта.

- Правило с `paths` или `globs` приходит сообщением, когда модель читает или меняет подходящий файл: один раз за сессию, у субагентов тоже, и снова после сжатия.
- Правило с `alwaysApply: true` или без этих полей загружается всегда. Если OpenCode уже отправляет его сам, оно не повторяется.
- Агенты, команды, skills и правила ищутся от каталога сессии до корня проекта. При совпадении имён побеждает ближайший файл.
- Опция `rules: false` отключает правила.

### Исправлено

- Комментарий после ключа (`tools: # только чтение`) больше не превращает список в строку. Раньше такой агент получал полные права.
- Строка `---` внутри многострочного текста больше не обрывает заголовок, а список под нечитаемым ключом не отбрасывает поля ниже.
- Читаются списки в скобках, строки в кавычках и обычный текст на нескольких строках, `ключ:значение` без пробела и файлы с BOM. Имена вроде `1e3` и текст вроде `"\d+"` остаются как написаны.
- Ссылка на верхний каталог внутри `.agents` больше не размножает файлы и не вешает загрузку.
- Файл `mcp.json` с ошибкой в JSON называется в журнале, а не пропускается молча.
- Все файлы читает один процесс sidecar: 73 файла загружаются примерно за 40 мс вместо 360 мс.

## [1.2.2] - 2026-12-30

PATCH release: после установки v1.2.1 из Git агенты, команды и навыки пропадали.

- Положил в тег sidecar для macOS arm64 и Linux x64. `npm run check` падает, если файла нет или он старше исходников Rust.
- Плагин без рабочего sidecar теперь не загружается и называет причину, а не показывается активным с пустым списком. О пропущенном файле пишет в журнал.
- Исправил чтение списков без отступа, ключей в кавычках, `\uXXXX` и слов `nan` и `infinity` во frontmatter.

- Оставил в Forgejo CI только проверку ревизии: runner доступен только с меткой `ubuntu-latest` и не собирает macOS, Windows и ARM sidecars.
- Исправил GitHub release matrix для Intel macOS и добавил явную проверку executable mode у Unix sidecars.
- Перевёл установку и откат в README на `git+ssh` с версионированными тегами и убрал ручное клонирование.

## [1.2.0] - 2026-12-30

MINOR release: приблизил bridge `.agents` к текущему layout и конфигурации OpenCode.

- Добавил чтение каталогов `.agents/agent`, `.agents/agents`, `.agents/command`, `.agents/commands`, `.agents/skill` и `.agents/skills` с вложенными файлами.
- Добавил в команды позиционные аргументы `$1`-`$N`, добавление исходного ввода без placeholder и shell-интерполяцию.
- Добавил поля команд `agent`, `model` и `subtask`/`subagent` через публичный session API.
- Добавил вложенные `permissions` и `request` во frontmatter и привёл skill ID и булевы значения к поведению OpenCode.
- Исправил восстановление прав sidecar после artifact upload и запуск `rustup-init` в CI выпуска.

## [1.1.0] - 2026-12-30

MINOR release: добавил публичный мост MCP JSON и JSONC в OpenCode.

- Добавил преобразование MCP-конфигураций из проектных и глобальных `.agents` файлов.
- Сохранил приоритет проектных настроек и нативных конфигураций OpenCode.

## [1.0.1] - 2026-12-29

- Kept `disable-model-invocation` and `metadata.opencode/autoinvoke` for skills, so skills hidden from the model stay hidden.
- Fixed multi-line `>` and `|` descriptions, which were replaced with the block marker.

## [1.0.0] - 2026-12-29

- Added a complete bridge for `.agents/agents`, `.agents/commands`, and `.agents/skills` through public OpenCode plugin APIs.
- Added project-over-global discovery and native OpenCode precedence for all bridged entries.

## [0.1.0] - 2026-12-29

- Added a TypeScript bridge from project and global `.agents` files to OpenCode agents and commands.
- Added project-over-global discovery, native `.opencode` precedence, command argument substitution, and permission conversion.
- Added release manifests, CI workflows, and tagged package archives.
