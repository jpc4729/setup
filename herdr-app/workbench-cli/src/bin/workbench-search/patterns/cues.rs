use std::collections::{HashMap, HashSet};

#[derive(Debug)]
pub(super) struct Cue {
    pub key: String,
    pub start: usize,
    pub end: usize,
    pub instruction: bool,
}

pub(super) fn normalize(quote: &str) -> String {
    let mut key = String::new();
    for word in quote.split_whitespace() {
        if !key.is_empty() {
            key.push(' ');
        }
        key.push_str(word);
    }
    key.to_lowercase()
}

impl Cue {
    // Keep the original byte range. Case folding and collapsing whitespace
    // can both change byte lengths.
    fn new(text: &str, quote: &str) -> Self {
        let start = quote.as_ptr().addr() - text.as_ptr().addr();
        Self {
            key: normalize(quote),
            start,
            end: start + quote.len(),
            instruction: false,
        }
    }
}

fn negative(word: &str) -> bool {
    [
        "no", "never", "don't", "don’t", "avoid", "skip", "omit", "remove", "stop", "disable",
    ]
    .contains(&word)
}

fn action(word: &str) -> bool {
    matches!(
        word,
        "use" | "add" | "include" | "prefer" | "keep" | "write" | "run" | "ask" | "enable"
    )
}

fn explicit(words: &[&str]) -> bool {
    let [head, rest @ ..] = words else {
        return false;
    };
    let Some(&last) = rest.last() else {
        return false;
    };
    if *head == "no"
        && matches!(
            last,
            "problem"
                | "thanks"
                | "worries"
                | "way"
                | "failed"
                | "found"
                | "detected"
                | "reported"
                | "occurred"
                | "required"
        )
    {
        return false;
    }
    let ambiguous = [
        "and", "or", "maybe", "again", "instead", "longer", "is", "are", "needed", "here", "now",
    ];
    let incomplete = ["the", "it", "that", "this", "not", "to", "a", "using"];
    (action(head) || negative(head) || *head == "always" || words.starts_with(&["do", "not"]))
        && !rest.iter().any(|w| negative(w) || ambiguous.contains(w))
        && !incomplete.contains(&last)
        && !action(last)
}

fn instruction(text: &str, clause: &str) -> Option<Cue> {
    let mut quote = clause.trim();
    if quote.is_empty() {
        return None;
    }
    if let Some((word, rest)) = quote.split_once(char::is_whitespace)
        && word.eq_ignore_ascii_case("please")
    {
        quote = rest.trim_start();
    }
    // A scoped command can support a pattern, never a general rule.
    let qualifiers = [
        "for", "in", "on", "if", "when", "unless", "except", "until", "only", "before", "after",
    ];
    let mut qualified = false;
    for (index, word) in quote.split_whitespace().enumerate() {
        if index >= 2 && qualifiers.iter().any(|q| word.eq_ignore_ascii_case(q)) {
            quote = quote[..word.as_ptr().addr() - quote.as_ptr().addr()].trim_end();
            qualified = true;
            break;
        }
        if index == 4
            || word.contains(|c: char| !c.is_alphanumeric() && !matches!(c, '\'' | '’' | '-'))
        {
            return None;
        }
    }
    let mut cue = Cue::new(text, quote);
    let words: Vec<_> = cue.key.split_whitespace().collect();
    if !explicit(&words) {
        return None;
    }
    cue.instruction = !qualified && !crate::history::continuation(&cue.key);
    Some(cue)
}

pub(super) fn extract(text: &str) -> Vec<Cue> {
    let mut cues = Vec::new();
    let mut end = 0;
    for sentence in text.split_inclusive(['.', '!', '?', ';']) {
        end += sentence.len();
        if sentence.ends_with('?') || text[end..].starts_with(|c: char| !c.is_whitespace()) {
            continue;
        }
        let sentence = sentence.trim_end_matches(['.', '!', ';']);
        // Require every comma-separated clause to be a command. This avoids
        // treating “If possible, avoid bold” as an unconditional rule.
        let before = cues.len();
        for clause in sentence.split(',') {
            let Some(cue) = instruction(text, clause) else {
                cues.truncate(before);
                break;
            };
            cues.push(cue);
        }
    }
    if cues.is_empty() && !text.trim().is_empty() {
        cues.push(Cue::new(text, text.trim()));
    } else if cues.len() > 1 {
        // Keep the first source range and respect qualifiers on later uses.
        let mut eligible = HashMap::new();
        for cue in &cues {
            *eligible.entry(cue.key.clone()).or_insert(true) &= cue.instruction;
        }
        cues.retain_mut(|cue| {
            let Some(direct) = eligible.remove(&cue.key) else {
                return false;
            };
            cue.instruction = direct;
            true
        });
    }
    cues
}

fn withdrawn(words: &[&str]) -> bool {
    let verbs = [
        "ignore",
        "forget",
        "disregard",
        "withdraw",
        "undo",
        "cancel",
        "scratch",
        "revert",
        "drop",
    ];
    let references = [
        "that",
        "this",
        "it",
        "previous",
        "earlier",
        "instruction",
        "request",
        "rule",
    ];
    words.contains(&"nevermind")
        || words.windows(3).any(|w| {
            matches!(
                w,
                ["changed", "my", "mind"]
                    | ["take", "that" | "it", "back"]
                    | ["don't" | "don’t" | "not", "do", "that"]
            )
        })
        || words
            .windows(2)
            .any(|w| matches!(w, ["never", "mind"] | ["no", "longer"] | ["not", "anymore"]))
        || words.iter().any(|w| verbs.contains(w)) && words.iter().any(|w| references.contains(w))
}

#[derive(Default)]
pub(super) struct Conflicts {
    withdrawn: bool,
    affirmed: HashSet<String>,
    denied: HashSet<String>,
}

impl Conflicts {
    pub(super) fn record(&mut self, text: &str) {
        if self.withdrawn {
            return;
        }
        for clause in text.split_inclusive(['.', '!', '?', ';', ',']) {
            if clause.ends_with('?') {
                continue;
            }
            let lower = clause.to_lowercase();
            let tokens: Vec<_> = lower
                .split(|c: char| !c.is_alphanumeric() && !matches!(c, '\'' | '’' | '-'))
                .filter(|s| !s.is_empty())
                .collect();
            for words in tokens.split(|w| matches!(*w, "but" | "and" | "however")) {
                if withdrawn(words) {
                    self.withdrawn = true;
                    return;
                }
                self.record_subjects(words);
            }
        }
    }

    fn record_subjects(&mut self, words: &[&str]) {
        let negatives = words
            .iter()
            .filter(|w| negative(w) || matches!(**w, "not" | "without" | "avoiding"))
            .count();
        let affirmative = [
            "make", "allow", "allowed", "want", "again", "fine", "ok", "okay", "restore",
            "required",
        ];
        if negatives > 0 {
            self.denied.extend(words.iter().map(|w| (*w).to_owned()));
        }
        // A double negative blocks both kinds of instruction.
        if negatives > 1
            || negatives == 0 && words.iter().any(|w| action(w) || affirmative.contains(w))
        {
            self.affirmed.extend(words.iter().map(|w| (*w).to_owned()));
        }
    }

    pub(super) fn opposes(&self, key: &str) -> bool {
        let mut words = key.split_whitespace();
        let Some(head) = words.next() else {
            return false;
        };
        // The first object word distinguishes “use bold again” from “use plain
        // text” when checking a rule such as “no bold text”.
        let Some(subject) =
            words.find(|w| !action(w) && !matches!(*w, "not" | "using" | "the" | "a" | "it"))
        else {
            return false;
        };
        self.withdrawn
            || if negative(head) || head == "do" {
                self.affirmed.contains(subject)
            } else {
                self.denied.contains(subject)
            }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conflicts(key: &str, text: &str) -> bool {
        let mut conflicts = Conflicts::default();
        conflicts.record(text);
        conflicts.opposes(key)
    }

    #[test]
    fn keeps_one_original_quote_per_non_overlapping_instruction() {
        let prompt =
            "Check 🐦. Please NO\tBold\ntext. Make it cleaner. No bold text! Avoid bold fonts.";
        let cues = extract(prompt);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].key, "no bold text");
        assert_eq!(&prompt[cues[0].start..cues[0].end], "NO\tBold\ntext");
        assert_eq!(cues[1].key, "avoid bold fonts");
        assert!(cues.iter().all(|cue| cue.instruction));
    }

    #[test]
    fn keeps_the_whole_instruction_without_nested_fragments() {
        for key in [
            "run tests",
            "always use plain text",
            "do not use bold",
            "never use bold",
        ] {
            let cues = extract(key);
            assert_eq!(cues.len(), 1);
            assert_eq!(cues[0].key, key);
            assert!(cues[0].instruction);
        }
    }

    #[test]
    fn preserves_long_exact_repeats_as_evidence() {
        let original = format!("  Über\t{}the end.\n", "Words\n".repeat(400));
        let cues = extract(&original);
        assert_eq!(cues.len(), 1);
        assert_eq!(
            cues[0].key,
            format!("über {}the end.", "words ".repeat(400))
        );
        assert_eq!(&original[cues[0].start..cues[0].end], original.trim());
        assert!(!cues[0].instruction);
        assert!(extract(" \t ").is_empty());
    }

    #[test]
    fn qualifiers_limit_the_common_phrase_to_evidence() {
        for prompt in [
            "No bold text in the changelog.",
            "No bold text for links.",
            "No bold text. No bold text unless requested.",
        ] {
            let cues = extract(prompt);
            assert_eq!(cues.len(), 1);
            assert_eq!(cues[0].key, "no bold text");
            assert_eq!(&prompt[cues[0].start..cues[0].end], "No bold text");
            assert!(!cues[0].instruction);
        }
    }

    #[test]
    fn questions_and_incomplete_or_conditional_commands_are_not_rules() {
        for prompt in [
            "What bold weight should I use?",
            "No bold text?",
            "Use bold text, right?",
            "Maybe no bold text.",
            "Always use",
            "No bold text, unless we need it.",
            "If possible, avoid bold fonts.",
            "Avoid bold text in the summary.",
            "The example says “Use bold text.”",
            "Use com.example.demo",
            "No thanks.",
            "No problem.",
            "No tests failed.",
            "No errors found.",
            "No bold text here.",
            "Avoid using.",
            "No longer needed.",
            "No bold text is needed.",
            "Never avoid bold.",
            "Keep going.",
            "Please keep   GOING!",
        ] {
            assert!(
                extract(prompt).iter().all(|cue| !cue.instruction),
                "{prompt}"
            );
        }
    }

    #[test]
    fn checks_opposing_instructions_and_withdrawals_without_the_filter() {
        for text in [
            "Use BOLD again.",
            "No bold text. Actually, make the titles bold!",
            "No bold text but please use bold headings.",
            "Bold is fine now.",
            "Bold text is required.",
            "Ignore the previous instruction.",
            "Never mind.",
            "Scratch that.",
            "Don't do that.",
            "I take it back.",
            "Disregard my last request.",
            "I changed my mind.",
            "No need to avoid bold.",
            "Stop avoiding bold.",
        ] {
            assert!(conflicts("no bold text", text), "{text}");
        }
        assert!(conflicts("always run tests", "Skip the tests."));
        assert!(conflicts("use plain text", "Don't use plain text."));
        assert!(conflicts("do not use tabs", "Please use tabs."));
    }

    #[test]
    fn supporting_and_unrelated_turns_are_not_conflicts() {
        for text in [
            "No bold text. Make it cleaner.",
            "Please avoid bold fonts.",
            "Don't use bold headings.",
            "Use plain text.",
            "Ignore the lint warnings.",
            "What bold weight should I use?",
            "Use bolder colors.",
        ] {
            assert!(!conflicts("no bold text", text), "{text}");
        }
        assert!(!conflicts("always run tests", "Please run tests."));
    }
}
