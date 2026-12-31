#![forbid(unsafe_code)]

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq)]
pub enum MetadataValue {
    String(String),
    Number(f64),
    Boolean(bool),
    Null,
    Array(Vec<Self>),
    Object(BTreeMap<String, Self>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct MarkdownDocument {
    pub metadata: BTreeMap<String, MetadataValue>,
    pub body: String,
}

pub fn parse_markdown_document(content: &str) -> Option<MarkdownDocument> {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let mut lines = content.split_inclusive('\n');
    if line_text(lines.next()?) != "---" {
        return None;
    }
    let mut header = Vec::new();
    loop {
        let line = line_text(lines.next()?);
        // An indented `---` belongs to a block scalar and does not close the header.
        if matches!(line.trim_end(), "---" | "...") {
            break;
        }
        header.push(line);
    }
    Some(MarkdownDocument {
        metadata: parse_header(&header),
        body: lines.collect::<String>().trim().to_owned(),
    })
}

fn line_text(line: &str) -> &str {
    line.trim_end_matches(['\r', '\n'])
}

fn parse_header(lines: &[&str]) -> BTreeMap<String, MetadataValue> {
    let (mut result, _) = parse_mapping(lines, 0, 0);
    if let Some(MetadataValue::Object(metadata)) = result.get("metadata")
        && let Some(value) = metadata.get("opencode/autoinvoke")
    {
        result.insert("opencode/autoinvoke".to_owned(), value.clone());
    }
    result
}

fn leading_whitespace(line: &str) -> usize {
    line.chars().take_while(|ch| ch.is_whitespace()).count()
}

fn is_trivia(line: &str) -> bool {
    let trimmed = line.trim();
    trimmed.is_empty() || trimmed.starts_with('#')
}

/// The text after the dash of a list item.
fn list_item(line: &str) -> Option<&str> {
    let rest = line.trim().strip_prefix('-')?;
    (rest.is_empty() || rest.starts_with(char::is_whitespace)).then(|| rest.trim_start())
}

fn parse_mapping(
    lines: &[&str],
    start: usize,
    indent: usize,
) -> (BTreeMap<String, MetadataValue>, usize) {
    let mut result = BTreeMap::new();
    let mut index = start;
    while index < lines.len() {
        let raw = lines[index];
        if is_trivia(raw) {
            index += 1;
            continue;
        }
        let current_indent = leading_whitespace(raw);
        if current_indent < indent {
            break;
        }
        let field = (current_indent == indent && list_item(raw).is_none())
            .then(|| mapping_field(raw).or_else(|| compact_field(raw, indent)))
            .flatten();
        let Some((key, value)) = field else {
            // Only this line is skipped: the fields after it still count.
            index += 1;
            continue;
        };
        let (parsed, next) = parse_value(lines, index + 1, value, indent);
        result.insert(key.to_owned(), parsed);
        index = next;
    }
    (result, index)
}

fn parse_sequence(lines: &[&str], start: usize, indent: usize) -> (MetadataValue, usize) {
    let mut values = Vec::new();
    let mut index = start;
    while index < lines.len() {
        let raw = lines[index];
        if is_trivia(raw) {
            index += 1;
            continue;
        }
        let current_indent = leading_whitespace(raw);
        if current_indent < indent {
            break;
        }
        if current_indent > indent {
            index += 1;
            continue;
        }
        let Some(item) = list_item(raw) else {
            if is_field(raw) || compact_field(raw, indent).is_some() {
                break;
            }
            index += 1;
            continue;
        };
        if item.is_empty() {
            // The next dash at the same indentation is a sibling, not a child of this item.
            let (value, next) = lines[index + 1..]
                .iter()
                .find(|line| !is_trivia(line))
                .filter(|line| leading_whitespace(line) > indent)
                .and_then(|_| parse_nested(lines, index + 1, indent))
                .unwrap_or((MetadataValue::Null, index + 1));
            values.push(value);
            index = next;
        } else if let Some((key, value)) = mapping_field(item) {
            let item_indent = raw.trim_end().chars().count() - item.chars().count();
            let (parsed, next) = parse_value(lines, index + 1, value, item_indent);
            let mut map = BTreeMap::from([(key.to_owned(), parsed)]);
            let (rest, next) = parse_mapping(lines, next, item_indent);
            map.extend(rest);
            values.push(MetadataValue::Object(map));
            index = next;
        } else {
            let (value, next) = parse_value(lines, index + 1, item, indent);
            values.push(value);
            index = next;
        }
    }
    (MetadataValue::Array(values), index)
}

fn parse_value(
    lines: &[&str],
    next_index: usize,
    raw_value: &str,
    parent_indent: usize,
) -> (MetadataValue, usize) {
    let raw_value = raw_value.trim();
    // `tools: # comment` opens a list or a map, while a lone `color: #fff` is a value people write.
    if raw_value.is_empty() || raw_value.starts_with('#') {
        return parse_nested(lines, next_index, parent_indent).unwrap_or_else(|| {
            let value = if raw_value.is_empty() {
                MetadataValue::Array(Vec::new())
            } else {
                MetadataValue::String(strip_comment(raw_value))
            };
            (value, next_index)
        });
    }
    let value = strip_comment(raw_value);
    if is_block_scalar(&value) {
        let (block, next) = take_block(lines, next_index, parent_indent);
        return (
            MetadataValue::String(block_scalar(&value, &block, parent_indent)),
            next,
        );
    }
    match join_lines(lines, next_index, &value, parent_indent) {
        Some((joined, next)) => (scalar(&joined), next),
        None => (scalar(&value), next_index),
    }
}

/// The list, map or text on the lines below a key or a dash that has no value of its own.
fn parse_nested(
    lines: &[&str],
    start: usize,
    parent_indent: usize,
) -> Option<(MetadataValue, usize)> {
    let child = (start..lines.len()).find(|index| !is_trivia(lines[*index]))?;
    let indent = leading_whitespace(lines[child]);
    // YAML lets the items of a list start at the indentation of its key.
    if indent >= parent_indent && list_item(lines[child]).is_some() {
        return Some(parse_sequence(lines, child, indent));
    }
    if indent <= parent_indent {
        return None;
    }
    if is_field(lines[child]) {
        let (map, next) = parse_mapping(lines, child, indent);
        return Some((MetadataValue::Object(map), next));
    }
    Some(parse_value(lines, child + 1, lines[child], parent_indent))
}

/// Joins a value that goes on over the next lines: brackets, a quoted string or plain text.
fn join_lines(
    lines: &[&str],
    start: usize,
    value: &str,
    parent_indent: usize,
) -> Option<(String, usize)> {
    let mut parts = vec![value.to_owned()];
    let mut next = start;
    if value.starts_with(['[', '{', '"', '\'']) {
        while scan_inline(&parts.join(" ")).1 {
            let raw = *lines.get(next)?;
            let line = raw.trim();
            // The value never closes when the next field starts first.
            if !line.is_empty()
                && leading_whitespace(raw) <= parent_indent
                && !line.starts_with([']', '}'])
            {
                return None;
            }
            next += 1;
            // A backslash at the end of a line glues it to the next one.
            if let Some(last) = parts.last_mut()
                && value.starts_with('"')
                && (last.len() - last.trim_end_matches('\\').len()) % 2 == 1
            {
                last.pop();
                last.push_str(line);
            } else if value.starts_with(['"', '\'']) {
                parts.push(line.to_owned());
            } else if !is_trivia(line) {
                parts.push(strip_comment(line));
            }
        }
    } else {
        let mut end = start;
        while let Some(line) = lines.get(next) {
            next += 1;
            if line.trim().is_empty() {
                parts.push(String::new());
                continue;
            }
            if line.trim().starts_with('#') || leading_whitespace(line) <= parent_indent {
                break;
            }
            if list_item(line).is_some() || is_field(line) {
                return None;
            }
            parts.push(strip_comment(line));
            end = next;
        }
        next = end;
    }
    (next > start).then(|| (fold_block(parts.join("\n").trim_end_matches('\n')), next))
}

/// Finds the commas outside quotes and brackets, and whether a quote or a bracket is still open at the end.
fn scan_inline(value: &str) -> (Vec<usize>, bool) {
    let mut commas = Vec::new();
    let mut quote = None;
    let mut depth = 0usize;
    let mut previous = ',';
    let mut chars = value.char_indices();
    while let Some((index, ch)) = chars.next() {
        if let Some(open) = quote {
            if ch == '\\' && open == '"' {
                chars.next();
            } else if ch == open {
                quote = None;
            }
            continue;
        }
        match ch {
            // An apostrophe inside a word, as in "don't", opens nothing.
            '"' | '\'' if matches!(previous, '[' | '{' | ',' | ':') => {
                quote = Some(ch);
                continue;
            }
            '[' | '{' => depth += 1,
            ']' | '}' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => commas.push(index),
            _ => {}
        }
        if !ch.is_whitespace() {
            previous = ch;
        }
    }
    (commas, quote.is_some() || depth > 0)
}

fn mapping_field(line: &str) -> Option<(&str, &str)> {
    let line = line.trim_start();
    if let Some(quote) = line.chars().next().filter(|ch| matches!(ch, '"' | '\'')) {
        let (key, rest) = line[1..].split_once(quote)?;
        let value = rest.trim_start().strip_prefix(':')?;
        if key.is_empty() || (!value.is_empty() && !value.starts_with(char::is_whitespace)) {
            return None;
        }
        return Some((key, value.trim()));
    }
    let (key, value) = line.split_once(':')?;
    let key = key.trim();
    if key.is_empty()
        || !key
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '/' | '.'))
    {
        return None;
    }
    if !value.is_empty() && !value.starts_with(char::is_whitespace) {
        return None;
    }
    Some((key, value.trim()))
}

/// `name:value` without a space counts for simple top-level keys only: deeper it is text, such as an address.
fn compact_field(line: &str, indent: usize) -> Option<(&str, &str)> {
    let (key, value) = line.split_once(':').filter(|_| indent == 0)?;
    let key = key.trim_end();
    let simple = |ch: char| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-');
    (!key.is_empty() && key.chars().all(simple)).then(|| (key, value.trim()))
}

/// Any `key: value` line, including keys that `mapping_field` does not read.
fn is_field(line: &str) -> bool {
    let line = line.trim();
    mapping_field(line).is_some()
        || !line.starts_with(['"', '\'', '[', '{']) && (line.contains(": ") || line.ends_with(':'))
}

fn is_block_scalar(value: &str) -> bool {
    value.strip_prefix(['>', '|']).is_some_and(|rest| {
        matches!(
            rest.trim_start_matches(|ch| matches!(ch, '1'..='9')),
            "" | "-" | "+"
        ) && rest.len() <= 2
    })
}

fn take_block<'a>(lines: &[&'a str], start: usize, parent_indent: usize) -> (Vec<&'a str>, usize) {
    let block = lines[start..]
        .iter()
        .copied()
        .take_while(|line| line.trim().is_empty() || leading_whitespace(line) > parent_indent)
        .collect::<Vec<_>>();
    let next = start + block.len();
    (block, next)
}

fn block_scalar(style: &str, lines: &[&str], parent_indent: usize) -> String {
    let text_lines = lines.iter().filter(|line| !line.trim().is_empty());
    let indent = match style.chars().find_map(|ch| ch.to_digit(10)) {
        Some(explicit) => parent_indent + explicit as usize,
        None => text_lines
            .map(|line| leading_whitespace(line))
            .min()
            .unwrap_or(0),
    };
    let content = lines
        .iter()
        .map(|line| {
            let line = line.trim_end();
            let cut = indent.min(leading_whitespace(line));
            line.chars().skip(cut).collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    let content = content.trim_end_matches('\n');
    let text = if style.starts_with('>') {
        fold_block(content)
    } else {
        content.to_owned()
    };
    if style.ends_with('-') || text.is_empty() {
        text
    } else {
        format!("{text}\n")
    }
}

/// One line break becomes a space, more of them lose the first one, and breaks before the text all stay.
fn fold_block(content: &str) -> String {
    let mut output = String::new();
    let mut breaks = 0;
    let mut started = false;
    for line in content.split('\n') {
        if line.is_empty() {
            breaks += 1;
            continue;
        }
        if started && breaks == 0 {
            output.push(' ');
        }
        output.extend(std::iter::repeat_n('\n', breaks));
        output.push_str(line);
        breaks = 0;
        started = true;
    }
    output
}

/// Deeper brackets stay text: reading them takes quadratic time and then the whole stack.
const MAXIMUM_INLINE_DEPTH: usize = 64;

fn scalar(value: &str) -> MetadataValue {
    inline_scalar(value, 0)
}

fn inline_scalar(value: &str, depth: usize) -> MetadataValue {
    let trimmed = strip_comment(value);
    if trimmed.is_empty() {
        return MetadataValue::String(String::new());
    }
    if trimmed == "null" || trimmed == "~" {
        return MetadataValue::Null;
    }
    if trimmed == "true" {
        return MetadataValue::Boolean(true);
    }
    if trimmed == "false" {
        return MetadataValue::Boolean(false);
    }
    if is_number(&trimmed)
        && let Ok(number) = trimmed.parse()
    {
        return MetadataValue::Number(number);
    }
    if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
        let text = &trimmed[1..trimmed.len() - 1];
        // An unknown escape, as in "\d+" or a Windows path, leaves the text the way it is written.
        return MetadataValue::String(
            unescape_double_quoted(text).unwrap_or_else(|| text.to_owned()),
        );
    }
    if trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2 {
        return MetadataValue::String(trimmed[1..trimmed.len() - 1].replace("''", "'"));
    }
    if depth == MAXIMUM_INLINE_DEPTH {
        return MetadataValue::String(trimmed);
    }
    if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
        return MetadataValue::Array(
            split_inline(&trimmed[1..trimmed.len() - 1])
                .into_iter()
                .filter(|item| !item.is_empty())
                .map(|item| inline_scalar(item, depth + 1))
                .collect(),
        );
    }
    if trimmed.starts_with('{') && trimmed.ends_with('}') && trimmed.len() >= 2 {
        let mut map = BTreeMap::new();
        for item in split_inline(&trimmed[1..trimmed.len() - 1]) {
            if let Some((key, value)) = mapping_field(item).or_else(|| item.split_once(':')) {
                let key = key.trim().trim_matches(['\'', '"']);
                map.insert(key.to_owned(), inline_scalar(value.trim(), depth + 1));
            }
        }
        return MetadataValue::Object(map);
    }
    MetadataValue::String(trimmed)
}

/// Plain decimals only: names such as `1e3` and `infinity` stay strings.
fn is_number(value: &str) -> bool {
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    let value = value.strip_prefix('-').unwrap_or(value);
    match value.split_once('.') {
        Some((whole, fraction)) => digits(whole) && digits(fraction),
        None => digits(value),
    }
}

fn strip_comment(value: &str) -> String {
    let chars = value.chars().collect::<Vec<_>>();
    let mut quote = None;
    for index in 0..chars.len() {
        let ch = chars[index];
        if (ch == '"' || ch == '\'') && (index == 0 || chars[index - 1] != '\\') {
            if quote.is_none() {
                quote = Some(ch);
            } else if quote == Some(ch) {
                quote = None;
            }
        }
        if ch == '#' && quote.is_none() && index > 0 && chars[index - 1].is_whitespace() {
            return chars[..index].iter().collect::<String>().trim().to_owned();
        }
    }
    value.trim().to_owned()
}

fn split_inline(value: &str) -> Vec<&str> {
    let mut result = Vec::new();
    let mut start = 0;
    for comma in scan_inline(value).0 {
        result.push(value[start..comma].trim());
        start = comma + 1;
    }
    result.push(value[start..].trim());
    result
}

/// Nothing for an escape that neither JSON nor YAML's `\x` and `\U` know.
fn unescape_double_quoted(value: &str) -> Option<String> {
    let mut output = String::new();
    let mut rest = value;
    while let Some(position) = rest.find('\\') {
        output.push_str(&rest[..position]);
        rest = &rest[position + 1..];
        let kind = rest.chars().next()?;
        rest = &rest[kind.len_utf8()..];
        let digits = match kind {
            'x' => 2,
            'u' => 4,
            'U' => 8,
            _ => {
                output.push(match kind {
                    '"' | '\\' | '/' | ' ' => kind,
                    'b' => '\u{8}',
                    'f' => '\u{c}',
                    'n' => '\n',
                    'r' => '\r',
                    't' => '\t',
                    _ => return None,
                });
                continue;
            }
        };
        let mut code = code_unit(rest, digits)?;
        rest = &rest[digits..];
        if (0xd800..0xdc00).contains(&code)
            && let Some(low) = rest.strip_prefix("\\u").and_then(|tail| code_unit(tail, 4))
            && (0xdc00..0xe000).contains(&low)
        {
            code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
            rest = &rest[6..];
        }
        output.push(char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER));
    }
    output.push_str(rest);
    Some(output)
}

fn code_unit(value: &str, digits: usize) -> Option<u32> {
    let code = value.get(..digits)?;
    if !code.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return None;
    }
    u32::from_str_radix(code, 16).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use MetadataValue::{Array, Boolean, Null, Number, Object};

    fn text(value: &str) -> MetadataValue {
        MetadataValue::String(value.to_owned())
    }

    fn texts(values: &[&str]) -> MetadataValue {
        Array(values.iter().map(|value| text(value)).collect())
    }

    fn map(fields: &[(&str, MetadataValue)]) -> MetadataValue {
        Object(object(fields))
    }

    fn object(fields: &[(&str, MetadataValue)]) -> BTreeMap<String, MetadataValue> {
        fields
            .iter()
            .map(|(key, value)| ((*key).to_owned(), value.clone()))
            .collect()
    }

    /// Reads the header with a field after it, so a value that swallows or ends the header early is seen.
    #[track_caller]
    fn check(header: &str, fields: &[(&str, MetadataValue)]) {
        for line_end in ["\n", "\r\n"] {
            let content = format!("---\n{header}\nlast: here\n---\n\nBody\n\n---\nx\n");
            let document =
                parse_markdown_document(&content.replace('\n', line_end)).expect("frontmatter");
            let mut expected = object(fields);
            expected.insert("last".to_owned(), text("here"));
            assert_eq!(document.metadata, expected, "{header}");
            assert_eq!(
                document.body.replace(line_end, "\n"),
                "Body\n\n---\nx",
                "{header}"
            );
        }
    }

    #[test]
    fn reads_scalars() {
        for (value, expected) in [
            ("Review: carefully", text("Review: carefully")),
            ("'it''s' # comment", text("it's")),
            ("C# code", text("C# code")),
            ("#fff", text("#fff")),
            ("true", Boolean(true)),
            ("~", Null),
            ("-1.5", Number(-1.5)),
            ("1e3", text("1e3")),
            ("nan", text("nan")),
            ("infinity", text("infinity")),
            (
                r#""\u0416 \x41 \ud83d\ude00 \\u0041 \b\/""#,
                text("Ж A 😀 \\u0041 \u{8}/"),
            ),
            (r#""\d+""#, text(r"\d+")),
            (r#""\d+\n C:\Users \u12""#, text(r"\d+\n C:\Users \u12")),
            (
                "[read, 'a, b', [x]]",
                Array(vec![text("read"), text("a, b"), texts(&["x"])]),
            ),
            ("[don't, \"]\"]", texts(&["don't", "]"])),
            (
                "{ headers: { Authorization: \"Bearer x\" }, \"a:b\": 1, body: {} }",
                map(&[
                    ("headers", map(&[("Authorization", text("Bearer x"))])),
                    ("a:b", Number(1.0)),
                    ("body", map(&[])),
                ]),
            ),
        ] {
            check(&format!("key: {value}"), &[("key", expected)]);
        }
        check(
            "key:value\n'quoted/key': a",
            &[("key", text("value")), ("quoted/key", text("a"))],
        );
    }

    #[test]
    fn stops_at_a_depth_that_would_exhaust_the_stack() {
        let brackets = 100_000;
        let mut value = scalar(&format!("{}{}", "[".repeat(brackets), "]".repeat(brackets)));
        let mut depth = 0;
        while let Array(mut items) = value {
            value = items.remove(0);
            depth += 1;
        }
        assert_eq!(depth, MAXIMUM_INLINE_DEPTH);
    }

    #[test]
    fn reads_lists_and_maps() {
        let tools = [("tools", texts(&["read", "task"]))];
        for header in [
            "tools:\n  - read\n  - task",
            "tools:\n- read\n- task",
            "tools: # comment\n  - read\n\n  # comment\n  -\ttask # comment",
            "tools: [\n  read, # comment\n  # comment\n  task\n]",
            "tools:\n  [read,\n   task]",
        ] {
            check(header, &tools);
        }
        check("tools:", &[("tools", Array(vec![]))]);
        check(
            "key:\n- a\n-\n- [b]\n-\n  - c\n-\n  d: e",
            &[(
                "key",
                Array(vec![
                    text("a"),
                    Null,
                    texts(&["b"]),
                    texts(&["c"]),
                    map(&[("d", text("e"))]),
                ]),
            )],
        );
        check(
            "permissions:\n- action: read\n  resource: \"*\"\n- action: edit\n  effect: ask\nrequest:\n  headers:\n    X-Test: yes\n  body:\n    prompt: |\n      a\n    model: test",
            &[
                (
                    "permissions",
                    Array(vec![
                        map(&[("action", text("read")), ("resource", text("*"))]),
                        map(&[("action", text("edit")), ("effect", text("ask"))]),
                    ]),
                ),
                (
                    "request",
                    map(&[
                        ("headers", map(&[("X-Test", text("yes"))])),
                        (
                            "body",
                            map(&[("prompt", text("a\n")), ("model", text("test"))]),
                        ),
                    ]),
                ),
            ],
        );
    }

    #[test]
    fn keeps_the_fields_after_a_line_it_cannot_read() {
        check(
            "ключ:\n- a\n- b\ntwo words: x\n- c\njunk\nname: demo",
            &[("name", text("demo"))],
        );
    }

    #[test]
    fn lifts_autoinvoke_out_of_the_metadata_map() {
        for header in [
            "metadata:\n  opencode/autoinvoke: false",
            "metadata: { \"opencode/autoinvoke\": false }",
        ] {
            check(
                header,
                &[
                    ("metadata", map(&[("opencode/autoinvoke", Boolean(false))])),
                    ("opencode/autoinvoke", Boolean(false)),
                ],
            );
        }
    }

    #[test]
    fn reads_text_of_several_lines() {
        let block = "\n  First\n  second: line\n\n  ---\n    Next";
        for (value, expected) in [
            (format!(">{block}"), "First second: line\n---   Next\n"),
            (format!(">-{block}"), "First second: line\n---   Next"),
            (format!("|{block}"), "First\nsecond: line\n\n---\n  Next\n"),
            (format!("|4-{block}"), "First\nsecond: line\n\n---\nNext"),
            (">\n\n\n  a".to_owned(), "\n\na\n"),
            ("one\n  two # comment\n  three".to_owned(), "one two three"),
            ("'it''s\n  two'".to_owned(), "it's two"),
            (
                r#""one\\ \
  \ two""#
                    .to_owned(),
                r"one\  two",
            ),
            ("\n  one\n  two".to_owned(), "one two"),
            ("one\n\n  two\n\n".to_owned(), "one\ntwo"),
            (
                "\"one\n  two: three\n\n  four\"".to_owned(),
                "one two: three\nfour",
            ),
        ] {
            check(&format!("key: {value}"), &[("key", text(expected))]);
        }
        check(
            "list:\n  - |\n    a\n    b\n  - c",
            &[("list", texts(&["a\nb\n", "c"]))],
        );
        // Nothing closes the bracket or the quote, so the next lines stay fields of their own.
        check(
            "a: [x\nb: y]\nc: 'tis\nd: it's",
            &[
                ("a", text("[x")),
                ("b", text("y]")),
                ("c", text("'tis")),
                ("d", text("it's")),
            ],
        );
    }

    #[test]
    fn finds_where_the_header_ends() {
        for content in [
            "",
            "Review",
            "---",
            "---\nname: a",
            " ---\n---\n",
            "---\n ---\n",
        ] {
            assert_eq!(parse_markdown_document(content), None, "{content}");
        }
        for (content, body) in [
            ("---\n---\n", ""),
            ("\u{feff}---\n--- \nBody", "Body"),
            ("---\n...\n---\nBody", "---\nBody"),
        ] {
            let document = parse_markdown_document(content).expect("frontmatter");
            assert_eq!((document.metadata.len(), document.body.as_str()), (0, body));
        }
    }
}
