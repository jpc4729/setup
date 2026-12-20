mod render;

use anyhow::{Context, Result, ensure};
use clap::Parser;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};

/// Render the workbench snapshot for fzf.
#[derive(Debug, Parser)]
struct Args {
    dir: PathBuf,
    #[arg(value_parser = clap::value_parser!(u16).range(1..))]
    width: u16,
    #[arg(long)]
    pins: Option<PathBuf>,
    /// Reveal the next waiting pane after TARGET. Pass an empty target to start.
    #[arg(long, value_name = "TARGET", allow_hyphen_values = true)]
    next: Option<String>,
}

// _workbench_trow and _workbench_srow share this snapshot. Only the third field is displayed.
struct Row<'a> {
    kind: &'a str,
    target: &'a str,
    folder: &'a str,
    profile: &'a str,
    id: &'a str,
    parents: &'a str,
    children: &'a str,
    depth: usize,
    style: &'a str,
    name: &'a str,
    branch: &'a str,
    status: &'a str,
    git: &'a str,
    age: &'a str,
    account: &'a str,
    path: &'a str,
    repo: &'a str,
    owner: &'a str,
    expanded: bool,
    rank: usize,
}

impl<'a> Row<'a> {
    fn parse(record: &'a str) -> Result<Self> {
        let mut fields = record.split('\t');
        let mut columns = [""; 18];
        for col in &mut columns {
            *col = fields.next().context("short workbench snapshot row")?;
        }
        ensure!(
            fields.next().is_none(),
            "extra field in workbench snapshot row"
        );
        let path = columns[17];
        let repo = path
            .match_indices('/')
            .nth(1)
            .map_or(path, |(i, _)| &path[..i]);
        let owner = path.split_once('/').map_or(path, |(owner, _)| owner);
        Ok(Self {
            kind: columns[0],
            target: columns[1],
            folder: columns[3],
            profile: columns[4],
            id: columns[5],
            parents: columns[6],
            children: columns[7],
            depth: usize::from(columns[8].parse::<u8>()?),
            style: columns[9],
            name: columns[10],
            branch: columns[11],
            status: columns[12],
            git: columns[14],
            age: columns[15],
            account: columns[16],
            path,
            repo,
            owner,
            expanded: false,
            rank: usize::MAX,
        })
    }

    fn ancestors(&self) -> impl Iterator<Item = &'a str> {
        self.parents.split('|').filter(|id| !id.is_empty())
    }

    fn apply_folds(&mut self, open: &HashSet<&str>) -> bool {
        self.expanded = !self.children.is_empty() && open.contains(self.id);
        self.ancestors().all(|id| open.contains(id))
    }

    fn write(&self, out: &mut impl Write, display: &str) -> io::Result<()> {
        write!(
            out,
            "{}\t{}\t{display}\t{}\t{}\t{}\t{}\t{}\t{}\0",
            self.kind,
            self.target,
            self.folder,
            self.profile,
            self.id,
            self.parents,
            self.children,
            self.repo,
        )
    }
}

type Counts = [usize; 4];

#[derive(Default)]
struct Groups<'a> {
    waiting: Counts,
    folded: HashMap<&'a str, Counts>,
    owners: HashMap<&'a str, &'a str>,
    duplicates: HashSet<&'a str>,
}

impl<'a> Groups<'a> {
    fn observe(&mut self, row: &Row<'a>) {
        if row.style == "r" && *self.owners.entry(row.name).or_insert(row.owner) != row.owner {
            self.duplicates.insert(row.name);
        }
        // Count leaves even under closed folders, never the status of a parent.
        if row.kind == "s"
            && let Some(i) = render::live_state(row.status)
        {
            self.waiting[i] += 1;
            for parent in row.ancestors() {
                self.folded.entry(parent).or_default()[i] += 1;
            }
        }
    }
}

fn pins(file: Option<&Path>) -> io::Result<HashMap<String, usize>> {
    let mut ranks = HashMap::new();
    let Some(file) = file else { return Ok(ranks) };
    let text = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
            ) =>
        {
            return Ok(ranks);
        }
        Err(e) => return Err(e),
    };
    for (rank, line) in text.lines().enumerate() {
        let name = line.replace(char::is_whitespace, "");
        if !name.is_empty() {
            ranks.entry(name).or_insert(rank);
        }
    }
    Ok(ranks)
}

// Walk all leaves in pinned order, blocked first, then done. Opening the
// ancestors before counting visible rows keeps fzf's one-based position valid.
fn reveal<'a>(
    dir: &Path,
    rows: &[&mut Row<'a>],
    current: &str,
    expanded: &str,
    open: &mut HashSet<&'a str>,
) -> io::Result<Option<&'a str>> {
    let mut waiting = (0..2).flat_map(|state| {
        rows.iter()
            .filter(move |r| r.kind == "s" && render::live_state(r.status) == Some(state))
    });
    let Some(first) = waiting.next() else {
        return Ok(None);
    };
    let row = if !current.is_empty()
        && (first.target == current || waiting.any(|r| r.target == current))
    {
        waiting.next().unwrap_or(first)
    } else {
        first
    };
    let mut missing = row.ancestors().filter(|id| open.insert(id)).peekable();
    if missing.peek().is_some() {
        let mut file = fs::OpenOptions::new().append(true).open(dir.join("open"))?;
        if !expanded.is_empty() && !expanded.ends_with('\n') {
            writeln!(file)?;
        }
        for id in missing {
            writeln!(file, "{id}")?;
        }
    }
    Ok(Some(row.target))
}

fn main() -> Result<()> {
    let Args {
        dir,
        width,
        pins: file,
        next,
    } = Args::parse();
    let pins = pins(file.as_deref())?;
    let expanded = fs::read_to_string(dir.join("open"))?;
    let mut open: HashSet<_> = expanded.lines().collect();
    let all = dir.join("all").try_exists()?;
    let snapshot = fs::read_to_string(dir.join("rows"))?;
    let mut groups = Groups::default();
    let mut parsed = Vec::new();
    for record in snapshot.split('\0').filter(|r| !r.is_empty()) {
        let mut row = Row::parse(record)?;
        groups.observe(&row);
        if all {
            row.expanded = !row.children.is_empty();
        } else if next.is_none() && !row.apply_folds(&open) {
            continue;
        }
        // A flat session stays after all checkouts, even when its repo is pinned.
        if row.depth > 0 || row.style == "r" {
            row.rank = pins.get(row.repo).copied().unwrap_or(usize::MAX);
        }
        parsed.push(row);
    }
    // Stable sorting and folding move only pointers, even for large snapshots.
    let mut rows: Vec<_> = parsed.iter_mut().collect();
    if !pins.is_empty() {
        rows.sort_by_key(|r| r.rank);
    }
    if let Some(current) = next {
        let mut position = String::new();
        if !all {
            let target = reveal(&dir, &rows, &current, &expanded, &mut open)?;
            rows.retain_mut(|row| row.apply_folds(&open));
            if let Some(i) = rows
                .iter()
                .position(|r| r.kind == "s" && Some(r.target) == target)
            {
                position = (i + 1).to_string();
            }
        }
        fs::write(dir.join("next"), position)?;
    }

    let layout = render::Layout::new(&rows, &groups, usize::from(width));
    fs::write(dir.join("title"), layout.title(&groups))?;
    let mut positions = Vec::new();
    let mut out = BufWriter::new(io::stdout().lock());
    let mut buffers = render::Buffers::default();
    for (i, row) in rows.into_iter().enumerate() {
        if row.expanded && !all {
            write!(positions, "{}\0{}\0", row.id, i + 1)?;
        }
        row.write(&mut out, layout.display(row, &groups, &mut buffers))?;
    }
    if !positions.is_empty() {
        fs::write(dir.join("positions"), positions)?;
    }
    out.flush()?;
    Ok(())
}
