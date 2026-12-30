#![forbid(unsafe_code)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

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
    pub source: PathBuf,
    pub metadata: BTreeMap<String, MetadataValue>,
    pub body: String,
}

impl MetadataValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(value) if !value.trim().is_empty() => Some(value.trim()),
            _ => None,
        }
    }

    pub fn as_string_array(&self) -> Vec<&str> {
        match self {
            Self::Array(values) => values.iter().filter_map(Self::as_str).collect(),
            _ => Vec::new(),
        }
    }
}

pub fn source_roots(
    project_directory: impl AsRef<Path>,
    home_directory: impl AsRef<Path>,
    xdg_config_home: Option<&Path>,
    include_global: bool,
) -> Vec<PathBuf> {
    let home = home_directory.as_ref();
    let config = xdg_config_home
        .map(Path::to_path_buf)
        .unwrap_or_else(|| home.join(".config"));
    let mut roots = Vec::new();

    if include_global {
        push_unique(&mut roots, home.join(".agents"));
        push_unique(&mut roots, config.join(".agents"));
    }
    push_unique(&mut roots, project_directory.as_ref().join(".agents"));
    roots
}

pub fn parse_markdown_document(
    content: &str,
    source: impl Into<PathBuf>,
) -> Option<MarkdownDocument> {
    let mut lines = content.split_inclusive('\n').collect::<Vec<_>>();
    if lines
        .first()
        .is_none_or(|line| line.trim_end_matches(&['\r', '\n'][..]) != "---")
    {
        return None;
    }
    lines.remove(0);

    let closing = lines.iter().position(|line| {
        matches!(
            line.trim_end_matches(&['\r', '\n'][..]).trim(),
            "---" | "..."
        )
    })?;
    let header = lines[..closing]
        .iter()
        .map(|line| line.trim_end_matches(&['\r', '\n'][..]))
        .collect::<Vec<_>>();
    let body = lines[closing + 1..]
        .iter()
        .copied()
        .collect::<String>()
        .trim()
        .to_owned();

    Some(MarkdownDocument {
        source: source.into(),
        metadata: parse_header(&header),
        body,
    })
}

fn push_unique(values: &mut Vec<PathBuf>, value: PathBuf) {
    if !values.iter().any(|existing| existing == &value) {
        values.push(value);
    }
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
    line.find(|ch: char| !ch.is_whitespace())
        .unwrap_or(line.len())
}

fn skip_trivia(lines: &[&str], mut index: usize) -> usize {
    while index < lines.len() {
        let trimmed = lines[index].trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            index += 1;
        } else {
            break;
        }
    }
    index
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
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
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
        if trimmed == "-" || trimmed.starts_with("- ") {
            break;
        }
        let Some((key, value)) = mapping_field(raw) else {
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
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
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
        let Some(rest) = trimmed.strip_prefix("- ") else {
            break;
        };
        let item = rest.trim();
        if item.is_empty() {
            let next_index = skip_trivia(lines, index + 1);
            if next_index < lines.len() && leading_whitespace(lines[next_index]) > indent {
                let child_indent = leading_whitespace(lines[next_index]);
                if lines[next_index].trim().starts_with("- ") {
                    let (value, next) = parse_sequence(lines, next_index, child_indent);
                    values.push(value);
                    index = next;
                } else {
                    let (map, next) = parse_mapping(lines, next_index, child_indent);
                    values.push(MetadataValue::Object(map));
                    index = next;
                }
            } else {
                values.push(MetadataValue::Null);
                index += 1;
            }
            continue;
        }
        if let Some((key, value)) = mapping_field(item) {
            let item_indent = raw.find(item).unwrap_or(indent + 2);
            let mut map = BTreeMap::new();
            let (parsed, next) = parse_value(lines, index + 1, value, item_indent);
            map.insert(key.to_owned(), parsed);
            let mut next_index = next;
            if next_index < lines.len() {
                let next_line = lines[next_index];
                let next_trimmed = next_line.trim();
                if !next_trimmed.is_empty()
                    && !next_trimmed.starts_with('#')
                    && leading_whitespace(next_line) == item_indent
                    && !next_trimmed.starts_with("- ")
                {
                    let (rest_map, after) = parse_mapping(lines, next_index, item_indent);
                    map.extend(rest_map);
                    next_index = after;
                }
            }
            values.push(MetadataValue::Object(map));
            index = next_index;
            continue;
        }
        values.push(scalar(item));
        index += 1;
    }
    (MetadataValue::Array(values), index)
}

fn parse_value(
    lines: &[&str],
    next_index: usize,
    raw_value: &str,
    parent_indent: usize,
) -> (MetadataValue, usize) {
    let value = strip_comment(raw_value.trim());
    if is_block_scalar(&value) {
        let (block, next) = take_block(lines, next_index);
        return (MetadataValue::String(block_scalar(&value, &block)), next);
    }
    if !value.is_empty() {
        return (scalar(&value), next_index);
    }
    let child = skip_trivia(lines, next_index);
    // YAML lets the items of a list start at the indentation of its key.
    if child < lines.len()
        && leading_whitespace(lines[child]) == parent_indent
        && lines[child].trim().starts_with("- ")
    {
        return parse_sequence(lines, child, parent_indent);
    }
    if child < lines.len() && leading_whitespace(lines[child]) > parent_indent {
        let child_indent = leading_whitespace(lines[child]);
        if lines[child].trim().starts_with("- ") {
            parse_sequence(lines, child, child_indent)
        } else {
            let (map, next) = parse_mapping(lines, child, child_indent);
            (MetadataValue::Object(map), next)
        }
    } else {
        (MetadataValue::Array(Vec::new()), next_index)
    }
}

fn mapping_field(line: &str) -> Option<(&str, &str)> {
    let line = line.trim_start();
    if line.is_empty() {
        return None;
    }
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

fn is_indented(line: &str) -> bool {
    line.chars().next().is_some_and(char::is_whitespace)
}

fn is_block_scalar(value: &str) -> bool {
    matches!(value, ">" | ">-" | ">+" | "|" | "|-" | "|+")
}

fn take_block<'a>(lines: &'a [&'a str], start: usize) -> (Vec<&'a str>, usize) {
    let mut block = Vec::new();
    let mut index = start;
    while index < lines.len() {
        if lines[index].trim().is_empty() || is_indented(lines[index]) {
            block.push(lines[index]);
            index += 1;
        } else {
            break;
        }
    }
    (block, index)
}

fn block_scalar(style: &str, lines: &[&str]) -> String {
    let indent = lines
        .iter()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| line.find(|ch: char| !ch.is_whitespace()))
        .min()
        .unwrap_or(0);
    let content = lines
        .iter()
        .map(|line| line.get(indent..).unwrap_or("").trim_end())
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end_matches('\n')
        .to_owned();
    let text = if style.starts_with('>') {
        fold_block(&content)
    } else {
        content
    };
    if style.ends_with('-') || text.is_empty() {
        text
    } else {
        format!("{text}\n")
    }
}

fn fold_block(content: &str) -> String {
    let lines = content.lines().collect::<Vec<_>>();
    let mut output = String::new();
    for (index, line) in lines.iter().enumerate() {
        output.push_str(line);
        let Some(next) = lines.get(index + 1) else {
            continue;
        };
        if line.is_empty() {
            if next.is_empty() {
                output.push('\n');
            }
        } else if next.is_empty() {
            output.push('\n');
        } else {
            output.push(' ');
        }
    }
    output
}

fn scalar(value: &str) -> MetadataValue {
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
    // Rust also parses words such as "nan" and "infinity", which are plain names here.
    if let Ok(number) = trimmed.parse::<f64>()
        && number.is_finite()
        && trimmed.contains(|ch: char| ch.is_ascii_digit())
    {
        return MetadataValue::Number(number);
    }
    if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
        return MetadataValue::String(unescape_double_quoted(&trimmed[1..trimmed.len() - 1]));
    }
    if trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2 {
        return MetadataValue::String(trimmed[1..trimmed.len() - 1].replace("''", "'"));
    }
    if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
        return MetadataValue::Array(
            split_inline(&trimmed[1..trimmed.len() - 1])
                .into_iter()
                .filter(|item| !item.is_empty())
                .map(|item| scalar(&item))
                .collect(),
        );
    }
    if trimmed.starts_with('{') && trimmed.ends_with('}') && trimmed.len() >= 2 {
        let mut map = BTreeMap::new();
        for item in split_inline(&trimmed[1..trimmed.len() - 1]) {
            if item.is_empty() {
                continue;
            }
            if let Some((key, value)) = item.split_once(':') {
                let key = key.trim().trim_matches(['\'', '"']);
                map.insert(key.to_owned(), scalar(value.trim()));
            }
        }
        return MetadataValue::Object(map);
    }
    MetadataValue::String(trimmed.to_owned())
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

fn split_inline(value: &str) -> Vec<String> {
    let chars = value.chars().collect::<Vec<_>>();
    let mut result = Vec::new();
    let mut start = 0;
    let mut quote = None;
    let mut depth = 0i32;
    for (index, ch) in chars.iter().copied().enumerate() {
        if (ch == '"' || ch == '\'') && (index == 0 || chars[index - 1] != '\\') {
            if quote.is_none() {
                quote = Some(ch);
            } else if quote == Some(ch) {
                quote = None;
            }
        } else if quote.is_none() && matches!(ch, '[' | '{') {
            depth += 1;
        } else if quote.is_none() && matches!(ch, ']' | '}') {
            depth -= 1;
        } else if quote.is_none() && ch == ',' && depth == 0 {
            result.push(
                chars[start..index]
                    .iter()
                    .collect::<String>()
                    .trim()
                    .to_owned(),
            );
            start = index + 1;
        }
    }
    result.push(chars[start..].iter().collect::<String>().trim().to_owned());
    result
}

fn unescape_double_quoted(value: &str) -> String {
    let mut output = String::new();
    let mut rest = value.chars();
    while let Some(ch) = rest.next() {
        if ch != '\\' {
            output.push(ch);
            continue;
        }
        match rest.next() {
            Some('n') => output.push('\n'),
            Some('r') => output.push('\r'),
            Some('t') => output.push('\t'),
            Some(kind @ ('x' | 'u' | 'U')) => {
                let digits = match kind {
                    'x' => 2,
                    'u' => 4,
                    _ => 8,
                };
                match code_unit(rest.as_str(), digits) {
                    Some(high @ 0xd800..=0xdbff) => {
                        let pair = rest
                            .as_str()
                            .get(digits..)
                            .and_then(|tail| tail.strip_prefix("\\u"))
                            .and_then(|tail| code_unit(tail, 4))
                            .filter(|low| (0xdc00..=0xdfff).contains(low))
                            .and_then(|low| {
                                char::from_u32(0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00))
                            });
                        output.push(pair.unwrap_or(char::REPLACEMENT_CHARACTER));
                        let used = if pair.is_some() { digits + 6 } else { digits };
                        rest = rest.as_str()[used..].chars();
                    }
                    Some(code) => {
                        output.push(char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER));
                        rest = rest.as_str()[digits..].chars();
                    }
                    None => output.push(kind),
                }
            }
            Some(other) => output.push(other),
            None => output.push('\\'),
        }
    }
    output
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

    #[test]
    fn parses_frontmatter_and_body() {
        let document = parse_markdown_document(
            "---\nname: reviewer\ndescription: \"Review: carefully\"\nmodel: '@review'\ntools:\n  - read\n  - task\nspawns:\n  - child-agent\n---\n# Review\n\nInspect the patch.\n",
            "/project/.agents/agents/reviewer.md",
        )
        .expect("frontmatter");

        assert_eq!(
            document.metadata["name"],
            MetadataValue::String("reviewer".into())
        );
        assert_eq!(
            document.metadata["description"],
            MetadataValue::String("Review: carefully".into())
        );
        assert_eq!(
            document.metadata["tools"].as_string_array(),
            vec!["read", "task"]
        );
        assert_eq!(document.body, "# Review\n\nInspect the patch.");
    }

    #[test]
    fn keeps_fields_after_a_list_at_the_indentation_of_its_key() {
        let document = parse_markdown_document(
            "---\nname: reviewer\ntools:\n- read\n- action: edit\n  effect: ask\nmodel: '@review'\nmetadata:\n  \"opencode/autoinvoke\": false\n---\nBody",
            "agent.md",
        )
        .expect("frontmatter");
        let Some(MetadataValue::Array(tools)) = document.metadata.get("tools") else {
            panic!("tools array missing");
        };
        assert_eq!(tools[0], MetadataValue::String("read".into()));
        assert_eq!(
            tools[1],
            MetadataValue::Object(BTreeMap::from([
                ("action".to_owned(), MetadataValue::String("edit".into())),
                ("effect".to_owned(), MetadataValue::String("ask".into())),
            ]))
        );
        assert_eq!(
            document.metadata["model"],
            MetadataValue::String("@review".into())
        );
        assert_eq!(
            document.metadata["opencode/autoinvoke"],
            MetadataValue::Boolean(false)
        );
    }

    #[test]
    fn keeps_words_and_unicode_escapes() {
        for word in ["nan", "infinity", "-inf"] {
            assert_eq!(scalar(word), MetadataValue::String(word.into()));
        }
        assert_eq!(scalar("-1.5"), MetadataValue::Number(-1.5));
        assert_eq!(
            scalar(r#""\u0416 \x41 \ud83d\ude00 \u12 \\u0041""#),
            MetadataValue::String("Ж A 😀 u12 \\u0041".into())
        );
    }

    #[test]
    fn parses_block_scalars() {
        let folded = parse_markdown_document(
            "---\ndescription: >\n  First line\n  second: line\n\n  Next\nname: demo\n---\n",
            "",
        )
        .expect("frontmatter");
        assert_eq!(
            folded.metadata["description"],
            MetadataValue::String("First line second: line\nNext\n".into())
        );

        let literal = parse_markdown_document(
            "---\ndescription: |-\n  First line\n  second: line\n\n  Next\n---\n",
            "",
        )
        .expect("frontmatter");
        assert_eq!(
            literal.metadata["description"],
            MetadataValue::String("First line\nsecond: line\n\nNext".into())
        );
    }

    #[test]
    fn preserves_source_precedence_order() {
        let roots = source_roots(
            "/project",
            "/home/operator",
            Some(Path::new("/home/operator/.config")),
            true,
        );
        assert_eq!(
            roots,
            vec![
                PathBuf::from("/home/operator/.agents"),
                PathBuf::from("/home/operator/.config/.agents"),
                PathBuf::from("/project/.agents"),
            ]
        );
    }

    #[test]
    fn parses_nested_maps_and_rule_arrays() {
        let document = parse_markdown_document(
            "---\npermissions:\n  - action: read\n    resource: \"*\"\n    effect: allow\n  - action: edit\n    resource: src/**\n    effect: ask\nrequest:\n  headers:\n    X-Test: yes\n  body:\n    model: test\n---\nBody",
            "agent.md",
        )
        .expect("frontmatter");
        let Some(MetadataValue::Array(rules)) = document.metadata.get("permissions") else {
            panic!("permissions array missing");
        };
        assert_eq!(
            rules[0],
            MetadataValue::Object(BTreeMap::from([
                ("action".to_owned(), MetadataValue::String("read".into())),
                ("resource".to_owned(), MetadataValue::String("*".into())),
                ("effect".to_owned(), MetadataValue::String("allow".into())),
            ]))
        );
        assert_eq!(
            rules[1],
            MetadataValue::Object(BTreeMap::from([
                ("action".to_owned(), MetadataValue::String("edit".into())),
                (
                    "resource".to_owned(),
                    MetadataValue::String("src/**".into())
                ),
                ("effect".to_owned(), MetadataValue::String("ask".into())),
            ]))
        );
        let Some(MetadataValue::Object(request)) = document.metadata.get("request") else {
            panic!("request map missing");
        };
        assert_eq!(
            request.get("headers"),
            Some(&MetadataValue::Object(BTreeMap::from([(
                "X-Test".to_owned(),
                MetadataValue::String("yes".into())
            )])))
        );
        assert_eq!(
            request.get("body"),
            Some(&MetadataValue::Object(BTreeMap::from([(
                "model".to_owned(),
                MetadataValue::String("test".into())
            )])))
        );
    }

    #[test]
    fn parses_flow_map_and_nested_metadata() {
        let document = parse_markdown_document(
            "---\nmetadata:\n  opencode/autoinvoke: \"false\"\nrequest: { headers: { Authorization: \"Bearer x\" }, body: {} }\n---\nBody",
            "skill.md",
        )
        .expect("frontmatter");
        assert_eq!(
            document.metadata.get("opencode/autoinvoke"),
            Some(&MetadataValue::String("false".into()))
        );
        let Some(MetadataValue::Object(request)) = document.metadata.get("request") else {
            panic!("request map missing");
        };
        assert_eq!(
            request.get("body"),
            Some(&MetadataValue::Object(BTreeMap::new()))
        );
        let Some(MetadataValue::Object(headers)) = request.get("headers") else {
            panic!("headers map missing");
        };
        assert_eq!(
            headers.get("Authorization"),
            Some(&MetadataValue::String("Bearer x".into()))
        );
    }

    #[test]
    fn rejects_documents_without_frontmatter() {
        assert_eq!(parse_markdown_document("Review", "review.md"), None);
    }
}
