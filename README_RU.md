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
- приоритет проекта над глобальными источниками
- приоритет нативных агентов и команд `.opencode`
- подстановку аргументов команд
- генерацию permissions из набора объявленных инструментов

## Установка

Пакеты выпусков и immutable-теги публикуются в [GitHub Releases](https://github.com/drode1/opencode-agents-dir/releases).

Склонируйте тег выпуска:

```bash
git clone --branch v0.1.0 --depth 1 git@github.com:drode1/opencode-agents-dir.git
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

Публичное зеркало: [github.com/drode1/opencode-agents-dir](https://github.com/drode1/opencode-agents-dir). Исходный репозиторий: `https://github.com/drode1/opencode-agents-dir`.

## Что загружается

- `.agents/agents/*.md` проекта
- `.agents/commands/*.md` проекта
- глобальные каталоги `~/.agents/` и `$XDG_CONFIG_HOME/.agents/` для агентов и команд

Проектные файлы с тем же именем перекрывают глобальные. Уже загруженные OpenCode-файлы из `.opencode/agents` и `.opencode/commands` имеют приоритет над bridge-источниками.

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

Релизы используют неизменяемые теги `vX.Y.Z`. Workflow проверяет ревизию тега и публикует архив npm-пакета как asset выпуска.

## Лицензия

MIT, см. [LICENSE](LICENSE).
