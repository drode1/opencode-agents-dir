# opencode-agents-dir

<p align="center">
  <a href="README.md">English</a> |
  <a href="README_RU.md"><strong>Русский</strong></a>
</p>

> **Дисклеймер.** Это независимый плагин. Он не связан с проектом OpenCode и компанией Anomaly, не одобрен и не поддерживается ими.

## Зачем это

Плагин подключает существующую структуру `.agents` к OpenCode без переноса файлов агентов и команд. Проектные и глобальные источники остаются привычными, а alias `model: "@role"` может быть разрешён плагином `opencode-roles`.

Плагин обеспечивает:

- регистрацию через публичные API агентов и команд
- регистрацию серверов из отдельных файлов `mcp.json` и `mcp.jsonc` через публичный MCP transform API
- приоритет проекта над глобальными источниками
- приоритет нативных агентов и команд `.opencode`
- подстановку аргументов команд
- генерацию permissions из набора объявленных инструментов

## Установка

Пакеты выпусков и immutable-теги публикуются в [GitHub Releases](https://github.com/drode1/opencode-agents-dir/releases).

Склонируйте тег выпуска:

```bash
git clone --branch v1.0.1 --depth 1 git@github.com:drode1/opencode-agents-dir.git
```

Добавьте checkout в список `plugins` глобального `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    {
      "package": "/path/to/opencode-agents-dir"
    }
  ]
}
```

Для локальной разработки укажите в `package` checkout, который изменяете. Если агенты используют alias моделей, разместите этот плагин перед `opencode-roles`:

```md
---
name: code-review-agent
model: "@review"
---
```

Bridge убирает alias `@role` из нативного поля модели до разрешения `opencode-roles`. Без `opencode-roles` агент использует модель OpenCode по умолчанию.

Публичный репозиторий: [github.com/drode1/opencode-agents-dir](https://github.com/drode1/opencode-agents-dir).

## Что загружается

- `.agents/agents/*.md` проекта
- `.agents/commands/*.md` проекта
- глобальные каталоги `~/.agents/` и `$XDG_CONFIG_HOME/.agents/` для агентов и команд
- MCP-файлы из `~/.agents/mcp.json`, `$XDG_CONFIG_HOME/.agents/mcp.json`, `$XDG_CONFIG_HOME/opencode/mcp.json`, а также из `.agents/mcp.json`, `.opencode/mcp.json` или `mcp.json` проекта

Проектные файлы с тем же именем перекрывают глобальные. Уже загруженные OpenCode-файлы из `.opencode/agents` и `.opencode/commands` имеют приоритет над bridge-источниками.

Для MCP проектные файлы перекрывают глобальные, а в одном каталоге `mcp.jsonc` имеет приоритет над `mcp.json`. Уже загруженные OpenCode MCP-серверы сохраняют приоритет над bridge-записями. Поддерживаются полная форма конфигурации OpenCode (`{ "mcp": { "servers": {...}, "timeout": {...} } }`), секция MCP (`{ "servers": {...}, "timeout": {...} }`) и прямое отображение серверов. В JSONC разрешены комментарии и завершающие запятые. Значения корневого `timeout` добавляются к таймаутам серверов, если сервер их не указал.

Передаются текущие поля MCP OpenCode: для local — `command`, `cwd`, `environment`; для remote — `url`, `headers`, `oauth`, `identity`; общие — `disabled`, `codemode`, `timeout`, `protocol`, `pool`. Неизвестные поля также сохраняются.

Bridge принимает используемые текущими `.agents` поля:

- `name`, `description`, `mode`, `model`, `tools`, `spawns`
- `hidden`, `disabled`, `steps`, `color`
- `permissions`, если они уже записаны в формате правил OpenCode

`$ARGUMENTS` в теле команды заменяется аргументами команды. Файлы загружаются при запуске сервера OpenCode; после изменения исходного файла перезапустите сервер.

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

Шаг упаковки скачивает все шесть артефактов, запускает `.deploy/verify-sidecar-layout.mjs` и проверяет каждый sidecar-путь внутри итогового npm-архива.

## Лицензия

MIT, см. [LICENSE](LICENSE).
