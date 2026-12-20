use super::{Groups, Row};
use std::borrow::Cow;
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

const RESET: &str = "\x1b[0m";
const HEADER: &str = "\x1b[1;38;2;145;153;166m";
const REPO: &str = "\x1b[1;38;2;229;229;229m";
const TEXT: &str = "\x1b[38;2;204;204;204m";
const MUTED: &str = "\x1b[38;2;170;178;190m";
const DIM: &str = "\x1b[38;2;145;153;166m";
const ACCENT: &str = "\x1b[38;2;189;147;249m";
const RED: &str = "\x1b[38;2;244;135;113m";
const GREEN: &str = "\x1b[38;2;137;209;133m";
const GRAY: &str = "\x1b[38;2;133;133;133m";
const GOLD: &str = "\x1b[38;2;220;220;170m";
const SAVED: &str = "\x1b[38;2;154;168;189m";

// Keep Herdr's urgency order for both the header and closed folders.
const LIVE: [(&str, &str, &str); 4] = [
    ("blocked", "×", RED),
    ("done", "✓", GREEN),
    ("working", "◐", GRAY),
    ("idle", "○", GRAY),
];

pub fn live_state(status: &str) -> Option<usize> {
    let word = status.split_whitespace().next_back()?;
    LIVE.iter().position(|(name, ..)| *name == word)
}

fn live_icon(status: &str) -> (&'static str, &'static str, &'static str) {
    live_state(status).map_or(("unknown", "·", DIM), |i| LIVE[i])
}

// Treat Git's old SGR colors and controls in session titles as data, never as
// instructions for fzf. The renderer supplies its own foreground colors.
fn clean(s: &str) -> Cow<'_, str> {
    if !s.contains(char::is_control) {
        return s.into();
    }
    let mut out = String::new();
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.next_if_eq(&'[').is_some() {
            chars.find(|c| ('@'..='~').contains(c));
        } else if !c.is_control() {
            out.push(c);
        }
    }
    out.into()
}

fn spaces(out: &mut String, n: usize) {
    out.extend(std::iter::repeat_n(' ', n));
}

fn colored(out: &mut String, color: &str, text: &str) {
    out.push_str(color);
    out.push_str(text);
    out.push_str(RESET);
}

fn term(search: &mut String, word: &str) {
    search.push(' ');
    search.push_str(word);
}

// Measure plain text, then color only the part that fits. Segmentation is
// necessary only for the span crossed by the cut.
fn cell(out: &mut String, spans: &[(&str, &str)], width: usize) -> bool {
    let clipped = spans.iter().map(|(_, text)| text.width()).sum::<usize>() > width;
    let mut left = width.saturating_sub(usize::from(clipped));
    for &(color, text) in spans {
        if left == 0 {
            break;
        }
        if text.is_empty() {
            continue;
        }
        out.push_str(color);
        let size = text.width();
        if size > left {
            for g in text.graphemes(true) {
                let size = g.width();
                if size > left {
                    break;
                }
                out.push_str(g);
                left -= size;
            }
            out.push_str(RESET);
            break;
        }
        out.push_str(text);
        out.push_str(RESET);
        left -= size;
    }
    if clipped && width > 0 {
        out.push('…');
    }
    spaces(out, left);
    clipped
}

#[derive(Default)]
struct State {
    text: String,
    width: usize,
    glyph_end: usize,
}

impl State {
    fn add(&mut self, color: &str, glyph: &str, space: &str, suffix: &str, gap: &str) {
        if self.width != 0 {
            self.text.push_str(gap);
            self.width += gap.len();
        }
        self.text.push_str(color);
        self.text.push_str(glyph);
        if self.width == 0 {
            self.glyph_end = self.text.len();
        }
        self.text.push_str(space);
        self.text.push_str(suffix);
        self.text.push_str(RESET);
        self.width += 1 + space.len() + suffix.width();
    }

    fn summary(&mut self, counts: &[usize], space: &str, gap: &str) {
        for ((_, glyph, color), &n) in LIVE.iter().zip(counts) {
            if n != 0 {
                self.add(color, glyph, space, &n.to_string(), gap);
            }
        }
    }

    fn for_row(&mut self, row: &Row, groups: &Groups) {
        self.text.clear();
        self.width = 0;
        if row.expanded || row.style == "s" {
            return;
        }
        if let Some(counts) = groups.folded.get(row.id) {
            return self.summary(counts, "", " ");
        }
        let (word, glyph, color) = match row.kind {
            "c" if row.status == "+ new" => ("new", "+", ACCENT),
            _ if row.status.is_empty() => return,
            _ => live_icon(row.status),
        };
        self.add(color, glyph, " ", word, "");
    }
}

#[derive(Default)]
pub struct Buffers {
    out: String,
    search: String,
    indent: String,
    state: State,
}

#[derive(Default)]
pub struct Layout {
    logos: Logos,
    name: usize,
    state: usize,
    git: usize,
    age: usize,
    account: usize,
    path: usize,
    owner: usize,
}

fn take(room: &mut usize, size: usize, min: usize) -> usize {
    if size == 0 || size.max(min) + 2 > *room {
        return 0;
    }
    *room -= size.max(min) + 2;
    size.max(min)
}

#[derive(Default)]
enum Logos {
    #[default]
    Text,
    Font,
    Kitty([String; 3]),
}

impl Logos {
    fn new(width: usize) -> Self {
        match std::env::var("WORKBENCH_LOGOS").as_deref() {
            Ok("font") => Self::Font,
            Ok("kitty") if width >= 4 => {
                let rgb = std::env::var("WORKBENCH_LOGO_RGB").unwrap_or_default();
                if let Some((red, green)) = rgb.split_once(';')
                    && let (Ok(r), Ok(g)) = (red.parse::<u8>(), green.parse::<u8>())
                {
                    return Self::Kitty([1, 2, 3].map(|b| format!("\x1b[38;2;{r};{g};{b}m")));
                }
                Self::Text
            }
            _ => Self::Text,
        }
    }

    fn tool<'a>(&'a self, mark: &'a str) -> Option<(&'static str, &'a str, &'a str)> {
        let (index, name, brand, glyph) = match mark {
            "✻" => (0, "Claude", "\x1b[38;2;217;119;87m", "\u{fc001}"),
            "⬡" => (1, "Codex", "\x1b[38;2;122;157;255m", "\u{fc002}"),
            "✦" => (2, "Agy", "\x1b[38;2;49;134;255m", "\u{fc003}"),
            _ => return None,
        };
        // Two placeholder cells, row 0 and columns 0 and 1.
        const IMAGE: &str = "\u{10eeee}\u{305}\u{305}\u{10eeee}\u{305}\u{30d}";
        Some(match self {
            Self::Text => (name, brand, mark),
            Self::Font => (name, brand, glyph),
            Self::Kitty(ids) => (name, &ids[index], IMAGE),
        })
    }
}

fn git_note(out: &mut String, note: &str, width: usize) {
    let git = clean(note);
    let mut used = 0;
    for word in git.split_whitespace() {
        if used != 0 {
            out.push(' ');
            used += 1;
        }
        let color = match word.chars().next() {
            Some('±') => GOLD,
            Some('↑') => GREEN,
            Some('↓') => RED,
            _ => DIM,
        };
        colored(out, color, word);
        used += word.width();
    }
    spaces(out, width.saturating_sub(used));
}

impl Layout {
    pub fn new(rows: &[&mut Row], groups: &Groups, width: usize) -> Self {
        let mut cols = Self::default();
        let mut state = State::default();
        for r in rows {
            state.for_row(r, groups);
            cols.state = cols.state.max(state.width);
            cols.git = cols.git.max(clean(r.git).width());
            cols.age = cols.age.max(r.age.width());
            cols.account = cols.account.max(r.account.width());
            cols.path = cols.path.max(r.path.width());
            cols.owner = cols.owner.max(r.owner.width());
        }
        // Keep at least half the list for the name. Add metadata from highest
        // priority to lowest, then give the name every spare column.
        let minimum = width.min(width.div_ceil(2).max(14));
        let mut room = width - minimum;
        let icon = take(&mut room, cols.state.min(1), 1);
        cols.git = take(&mut room, cols.git, 3);
        cols.age = take(&mut room, cols.age, 3);
        cols.state = if icon != 0 && cols.state.max(5) - 1 <= room {
            room -= cols.state.max(5) - 1;
            cols.state.max(5)
        } else {
            icon
        };
        let account = cols.account.min(12).min(room.saturating_sub(2));
        cols.account = take(&mut room, account, 4);
        cols.path = take(&mut room, cols.path, 4);
        cols.owner = if cols.path == 0 {
            take(&mut room, cols.owner, 5)
        } else {
            0
        };
        cols.name = minimum + room;
        cols.logos = Logos::new(cols.name);
        cols
    }

    pub fn title(&self, groups: &Groups) -> String {
        let mut out = String::from(HEADER);
        let label = "Spaces";
        let mut used = self.name.min(label.len());
        out.push_str(&label[..used]);
        let mut waiting = State::default();
        waiting.summary(&groups.waiting[..2], " ", "  ");
        if waiting.width != 0 && used + 3 + waiting.width <= self.name {
            out.push_str("   ");
            out.push_str(RESET);
            out.push_str(&waiting.text);
            used += 3 + waiting.width;
            if used + 10 <= self.name {
                out.push_str(&format!("   {ACCENT}^O{DIM} next"));
                used += 10;
            }
        }
        spaces(&mut out, self.name - used);
        out.push_str(RESET);
        for (width, title) in [
            (self.state, if self.state > 1 { "State" } else { "" }),
            (self.git, "Git"),
            (self.age, "Age"),
            (self.account, "Acct"),
            (self.path, "Path"),
            (self.owner, "Owner"),
        ] {
            if width > 0 {
                out.push_str(&format!("  {HEADER}{title:<width$}{RESET}"));
            }
        }
        out
    }

    fn session_name(&self, r: &Row, out: &mut String, search: &mut String) {
        let name = clean(r.name);
        let (brand, logo, title) = if let Some((mark, title)) = name.split_once(' ')
            && let Some((tool, brand, icon)) = self.logos.tool(mark)
        {
            search.push_str(tool);
            if tool == "Codex" && !r.account.is_empty() {
                search.push('-');
                search.push_str(&clean(r.account));
            }
            (brand, icon, title)
        } else {
            (DIM, "", name.as_ref())
        };
        let (words, glyph, color) = match r.kind {
            "x" | "a" | "r" => ("saved resume", "↺", SAVED),
            _ => live_icon(r.status),
        };
        term(search, words);
        if words == "unknown" && !r.status.is_empty() {
            term(search, &clean(r.status));
        }

        // Keep the state and logo in view before spending cells on indentation.
        let logo_width = 1 + usize::from(matches!(self.logos, Logos::Kitty(_)));
        let indent = 2 * r.depth.min(self.name.saturating_sub(2 + logo_width) / 2);
        spaces(out, indent);
        let width = self.name - indent;
        cell(out, &[(color, glyph)], width.min(2));
        let logo_cell = width.saturating_sub(2).min(logo_width + 1);
        cell(out, &[(brand, logo)], logo_cell);
        if cell(out, &[(MUTED, title)], width.saturating_sub(3 + logo_width)) {
            term(search, title);
        }
    }

    fn folder_name(&self, r: &Row, groups: &Groups, buffers: &mut Buffers) {
        let label = clean(if r.style == "r" && groups.duplicates.contains(r.name) {
            r.repo
        } else {
            r.name
        });
        let mark = if r.expanded {
            "▾ "
        } else if r.children.is_empty() {
            "  "
        } else {
            "▸ "
        };
        let branch = clean(r.branch);
        let tone = match r.style {
            "r" => REPO,
            "b" => MUTED,
            _ => TEXT,
        };
        let star = if r.depth == 0 && r.rank != usize::MAX {
            " ★"
        } else {
            ""
        };
        let separator = if branch.is_empty() { "" } else { " · " };
        buffers.indent.clear();
        spaces(&mut buffers.indent, 2 * r.depth);
        let spans = [
            (DIM, buffers.indent.as_str()),
            (DIM, mark),
            (tone, &label),
            (GOLD, star),
            (DIM, separator),
            (MUTED, &branch),
        ];
        if cell(&mut buffers.out, &spans, self.name) {
            term(&mut buffers.search, &label);
            term(&mut buffers.search, &branch);
        }
    }

    pub fn display<'a>(&self, r: &Row, groups: &Groups, buffers: &'a mut Buffers) -> &'a str {
        buffers.out.clear();
        buffers.search.clear();
        if r.style == "s" {
            self.session_name(r, &mut buffers.out, &mut buffers.search);
        } else {
            self.folder_name(r, groups, buffers);
            if !r.expanded && (self.state <= 1 || groups.folded.contains_key(r.id)) {
                term(&mut buffers.search, &clean(r.status));
            }
        }
        let Buffers {
            out, search, state, ..
        } = buffers;
        if self.state != 0 {
            state.for_row(r, groups);
            out.push_str("  ");
            if self.state == 1 && state.width != 0 {
                out.push_str(&state.text[..state.glyph_end]);
                out.push_str(RESET);
            } else {
                out.push_str(&state.text);
                spaces(out, self.state - state.width);
            }
        }
        if self.git != 0 {
            out.push_str("  ");
            git_note(out, r.git, self.git);
        }
        if self.age != 0 {
            let age = clean(r.age);
            spaces(out, self.age.saturating_sub(age.width()) + 2);
            colored(out, DIM, &age);
        }
        for (width, value, tone) in [
            (self.account, r.account, MUTED),
            (self.path, r.path, DIM),
            (self.owner, r.owner, DIM),
        ] {
            if width != 0 {
                out.push_str("  ");
                cell(out, &[(tone, &clean(value))], width);
            }
        }
        if self.account < r.account.width() {
            term(search, &clean(r.account));
        }
        if self.path == 0 {
            term(search, &clean(r.path));
        }
        // fzf searches the display field. Leave a margin past the list edge.
        out.push_str("        ");
        colored(out, DIM, search);
        out
    }
}
