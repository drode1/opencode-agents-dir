# opencode-agents-dir

[English](README.md) | **Русский**

## Зачем это

Плагин подключает существующую структуру `.agents` к OpenCode без переноса файлов агентов и команд. Проектные и глобальные источники сохраняются привычными, а alias `model: "@role"` передаётся в `opencode-roles` для выбора конкретной модели.

Он обеспечивает:

- регистрацию агентов и команд через публичный API
- приоритет проекта над глобальными источниками
- приоритет нативных файлов `.opencode`
- подстановку аргументов команд и преобразование permissions

Плагин подключает существующую структуру `.agents/` к OpenCode через публичный API.

Он регистрирует:

- `.agents/agents/*.md` в проекте
- `.agents/commands/*.md` в проекте
- глобальные каталоги `$XDG_CONFIG_HOME/.agents/` и `~/.agents/` для агентов и команд.

Проектные файлы с тем же именем перекрывают глобальные. Уже загруженные OpenCode-файлы из `.opencode/agents` и `.opencode/commands` имеют приоритет над bridge-источниками.

## Однократное подключение

Добавьте плагин в список `plugins` глобального `~/.config/opencode/opencode.json`. Для локальной разработки можно указать checkout:

```json
{
  "package": "/Users/remezov/Documents/projects/personal-dev/opencode/plugins/opencode-agents-dir"
}
```

Для опубликованного репозитория используйте SSH Git URL с immutable release tag.

Исходный репозиторий: `https://github.com/drode1/opencode-agents-dir`. Его зеркало GitHub: `git@github.com:drode1/opencode-agents-dir.git`.

Разместите bridge перед `opencode-roles` в глобальном списке плагинов. Тогда Roles увидит зарегистрированные из `.agents/agents` агенты и разрешит:

```md
---
name: code-review-agent
model: "@review"
---
```

Bridge убирает alias из нативного поля модели до разрешения `opencode-roles`. Без `opencode-roles` агент использует модель OpenCode по умолчанию.

## Совместимость

Bridge принимает используемые текущими `.agents` поля OMP:

- `name`, `description`, `mode`, `model`, `tools`, `spawns`
- `hidden`, `disabled`, `steps`, `color`
- `permissions`, если они уже записаны в формате правил OpenCode.

`$ARGUMENTS` в теле команды заменяется аргументами команды. Файлы загружаются при запуске сервера OpenCode. После изменения файла перезапустите сервер.

Содержимое проектного и глобального `.agents` считается доверенными исполняемыми инструкциями агента. Если файл содержит `permissions`, плагин передаёт эти правила OpenCode без изменений; перед подключением проверьте источники.

Проверка:

```sh
npm run check
```
