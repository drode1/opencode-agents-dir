# opencode-agents-dir

<p align="center">
  <a href="README.md">English</a> |
  <a href="README_RU.md"><strong>Русский</strong></a>
</p>

> **Дисклеймер.** Это независимый плагин. Он не связан с проектом OpenCode и компанией Anomaly, не одобрен и не поддерживается ими.

## Зачем это

Плагин подключает существующую структуру `.agents` к OpenCode без переноса файлов агентов и команд. Проектные и глобальные источники остаются привычными, а alias `model: "@role"` может быть разрешён плагином `opencode-roles`.

Плагин обеспечивает:

- регистрацию через публичные API агентов, команд, skills и MCP
- регистрацию серверов из отдельных файлов `mcp.json` и `mcp.jsonc` через публичный MCP transform API
- приоритет проекта над глобальными источниками
- приоритет нативных агентов, команд и MCP-серверов `.opencode`
- подстановку аргументов команд, включая `$ARGUMENTS`, позиционные `$1`-`$N`, добавление исходного ввода без placeholder и shell-интерполяцию `!`
- генерацию permissions из набора объявленных инструментов и передачу явных правил OpenCode

## Установка

Пакеты выпусков и immutable-теги публикуются в [GitHub Releases](https://github.com/drode1/opencode-agents-dir/releases).

Добавьте версионированную `git+ssh`-ссылку на плагин в список `plugins` глобального `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    {
      "package": "git+ssh://git@github.com/drode1/opencode-agents-dir.git#v1.2.1"
    }
  ]
}
```

После изменения конфигурации перезапустите OpenCode. Если агенты используют alias моделей, разместите этот плагин перед `opencode-roles`:

```md
---
name: code-review-agent
model: "@review"
---
```

Bridge убирает alias `@role` из нативного поля модели до разрешения `opencode-roles`. Без `opencode-roles` агент использует модель OpenCode по умолчанию.

Публичный репозиторий: [github.com/drode1/opencode-agents-dir](https://github.com/drode1/opencode-agents-dir).

## Откат

Для отката измените только версионированную `git+ssh`-ссылку в списке `plugins` глобального `~/.config/opencode/opencode.json`. Укажите предыдущий неизменяемый тег выпуска и перезапустите OpenCode:

```json
{
  "plugins": [
    {
      "package": "git+ssh://git@github.com/drode1/opencode-agents-dir.git#v1.2.0"
    }
  ]
}
```

## Что загружается

- проектные и глобальные Markdown-файлы `.agents/agent` и `.agents/agents`, включая вложенные
- проектные и глобальные Markdown-файлы `.agents/command` и `.agents/commands`, включая вложенные
- проектные и глобальные корни `.agents/skill` и `.agents/skills`, включая плоские `.md` skills и вложенные `SKILL.md` до шести уровней каталогов
- глобальные корни `~/.agents/` и `$XDG_CONFIG_HOME/.agents/`
- MCP-файлы из `~/.agents/mcp.json`, `$XDG_CONFIG_HOME/.agents/mcp.json`, `$XDG_CONFIG_HOME/opencode/mcp.json`, а также из `.agents/mcp.json`, `.opencode/mcp.json` или `mcp.json` проекта

Проектные файлы с тем же именем перекрывают глобальные. Уже загруженные OpenCode агенты, команды и MCP-серверы `.opencode` имеют приоритет над bridge-источниками. ID skill определяется по пути, как в OpenCode, а `name` из frontmatter остаётся отображаемым именем.

Для MCP проектные файлы перекрывают глобальные, а в одном каталоге `mcp.jsonc` имеет приоритет над `mcp.json`. Уже загруженные OpenCode MCP-серверы сохраняют приоритет над bridge-записями. Поддерживаются полная форма конфигурации OpenCode (`{ "mcp": { "servers": {...}, "timeout": {...} } }`), секция MCP (`{ "servers": {...}, "timeout": {...} }`) и прямое отображение серверов. В JSONC разрешены комментарии и завершающие запятые. Значения корневого `timeout` добавляются к таймаутам серверов, если сервер их не указал.

Передаются текущие поля MCP OpenCode: для local — `command`, `cwd`, `environment`; для remote — `url`, `headers`, `oauth`, `identity`; общие — `disabled`, `codemode`, `timeout`, `protocol`, `pool`. Неизвестные поля также сохраняются.

Bridge принимает поля агентов текущей конфигурации OpenCode:

- `name`, `description`, `mode`, `model`, `tools`, `spawns`
- `hidden`, `disabled`, `steps`, `color`
- `permissions` в формате правил OpenCode, включая блочные YAML-списки map-правил
- `request` с вложенными map `headers` и `body`

Команды принимают `name`, `description`, `agent`, `model`, `subtask` или `subagent`, а также `user-invocable`. В теле команды `$ARGUMENTS` вставляет весь текст аргументов, `$1`-`$N` вставляют позиционные аргументы, последний placeholder захватывает оставшиеся аргументы, а исходный ввод добавляется, если в template нет placeholder. `!` с командой в обратных кавычках вычисляется в каталоге проекта после подстановки аргументов. Команда с `subtask: true` или `subagent: true` создаёт дочернюю сессию через публичный session API, а `agent` и `model` переключают активную сессию перед запросом.

Skills принимают `name`, `description`, `disable-model-invocation` и `metadata.opencode/autoinvoke`. Булевы значения `true`, `yes`, `on` и `1` считаются истиной, а `false`, `no`, `off` и `0` - ложью.

Файлы загружаются при запуске сервера OpenCode. После изменения исходного файла перезапустите сервер.

Нативные возможности `.opencode` остаются вне этого bridge: нативные агенты, команды и конфигурация сохраняют приоритет, а темы, `tui.json`, глоссарии, `tool/`, `plugins/`, `env.d.ts`, системная и управляемая конфигурация, поиск в родительских каталогах, URL-источники skills и live reload обрабатываются OpenCode или не предоставляются этим плагином.

## Permissions и доверие

Содержимое проектного и глобального `.agents` считается доверенными исполняемыми инструкциями агента. Перед подключением плагина проверьте источники.

Если файл содержит `permissions`, плагин передаёт эти правила OpenCode без изменений. В остальных случаях он генерирует правила из объявленных инструментов и дочерних агентов. Сгенерированные правила включают запрет по умолчанию, поэтому перед использованием проверьте поведение в исходнике агента.

## Проверка

```bash
npm run check
```

Команда компилирует TypeScript, запускает тесты Node и проверяет совпадение версии выпуска с `package.json` и `package-lock.json`.

## Выпуск

Релизы используют неизменяемые теги `vX.Y.Z`. Workflow собирает отдельный sidecar-артефакт для каждой поддерживаемой цели и публикует проверенный npm-архив как asset выпуска.

Общая матрица sidecar:

| Каталог runtime | Rust target | Release-артефакт |
| --- | --- | --- |
| `darwin-arm64` | `aarch64-apple-darwin` | `agents-dir-sidecar-darwin-arm64` |
| `darwin-x64` | `x86_64-apple-darwin` | `agents-dir-sidecar-darwin-x64` |
| `linux-x64` | `x86_64-unknown-linux-gnu` | `agents-dir-sidecar-linux-x64` |
| `linux-arm64` | `aarch64-unknown-linux-gnu` | `agents-dir-sidecar-linux-arm64` |
| `win32-x64` | `x86_64-pc-windows-msvc` | `agents-dir-sidecar-win32-x64` |
| `win32-arm64` | `aarch64-pc-windows-msvc` | `agents-dir-sidecar-win32-arm64` |

Release workflow в GitHub Actions собирает все шесть sidecar, восстанавливает исполняемые права после artifact upload, запускает `.deploy/verify-sidecar-layout.mjs` и публикует проверенный npm-архив в GitHub Releases. Forgejo CI только проверяет ревизию, потому что его runner предоставляет `ubuntu-latest`, но не macOS-, Windows- и ARM-runners.

## Лицензия

MIT, см. [LICENSE](LICENSE).
