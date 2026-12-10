#!/usr/bin/env bash
set -euo pipefail

# PreToolUse on Bash: refuses a `cat`, `sed` (not `-i`), `head`, `tail` (not
# `-f`) or `nl` that prints a file, because the rule to use Read with a line
# range does not hold as text alone.
#
# The command is split into simple commands at `&&`, `||`, `;`, `&`, a
# newline and `(` `)`, so `cd src && head x` is caught too. Text in quotes, in
# backticks, in `$(...)` or `<(...)`, or after a backslash never splits, so a
# commit message that holds `; cat` passes, and so does `v=$(cat VERSION)`. A
# `#` comment is dropped, and a backslash at a line end joins the lines. Only the command before the first pipe counts, so
# `sed -n 1,9p x | cut -c1-80` is caught, and so is `cat x | rg y`, which
# `rg y x` replaces. Before the command name, a keyword (`if`, `then`, `do`,
# `{`, `!`), a wrapper (`env`, `command`, `quiet`, `time`, `nice`, `exec`,
# `sudo`, `xargs`) with its options and their values, and each `VAR=value`
# are skipped, and the name counts without its folder, its quotes or a
# leading backslash. `command -v` and `export`, `local`, `readonly`, `declare`
# and `typeset` run no command. The command of a `find -exec` is checked with
# the folder of the find in place of `{}`. The command of an `xargs` counts
# after a pipe too: its files are the names on stdin, which count as the
# folder of the `find` that starts the pipe, or that is the last command of
# the group that starts it, else as the current folder. A
# file given by `< f` counts like a file argument.
#
# A command passes when its output goes to a file (`> f`, `>> f`, `&> f`);
# `>&2`, `2> f` and `<<< x` change nothing. The whole command passes
# when it has a heredoc, whose body can hold `cat` or `sed` lines. Files under
# /tmp, /private/tmp, /var/folders and /dev pass, as does a path that starts
# with `$TMPDIR`, with `$(mktemp` or `$(scratch`, or with a variable that the
# command last set to such a path or that a `for` takes only from such paths,
# and a relative path after a `cd` or `pushd` to one. A path with `..` never
# counts as a temp path.
#
# This hook is a nudge, not a sandbox, and has no shell parser. These get past
# it: a wrapper it does not name, such as `doas cat` or `timeout 5 cat`; a
# command in a string, such as `bash -c 'cat x'`, `env -S 'cat x'` or `eval`;
# a name that a variable, an alias or a function gives; a `((x << 2))`, which
# reads as a heredoc; a `cd` in a subshell, which still counts after it; and
# a temp path with a variable in it, such as `/tmp/$x`, where `$x` can hold
# `..`. A `)` with no `(` inside `$(...)`, as in a `case`, ends it early, so
# the rest of it is checked as commands. An `xargs` that reads names of temp
# files from a command other than `find`, such as `ls /tmp/x/* | xargs cat`,
# is blocked.
#
# perl reads the command in one pass, so the run time grows with its length:
# jq takes seconds to match a pattern some thousand times in one string, and
# Claude Code lets the call through when a hook passes its timeout. Exit 2
# blocks the call and shows the reason. Any other failure, such as bad JSON,
# no jq or no perl, lets the call through.

# Reads the command, and prints `block` when it prints a file outside the temp
# folders.
judge() {
  perl -e '
    use strict;
    use warnings;
    # The words before a command name: each wrapper with the letters of its
    # options that take a value, then the keywords.
    my %skip = (
      env => "CPu", command => "", quiet => "", time => "", nice => "n", exec => "a",
      sudo => "CDghpRrTtUu", xargs => "adEIJLnPRSs",
      map { $_ => "" } qw(if then else elif do while until ! {),
    );
    # These set variables and run no command.
    my %declares = map { $_ => 1 } qw(export local readonly declare typeset);
    # Options that take the next word as their value.
    my %value_opts = (cat => "", head => "ncb", tail => "ncb", nl => "bdfhilnsvw", sed => "ef");
    # Names that hold a temp path: TMPDIR, and each one the command sets to a
    # temp path, such as `d=$(mktemp -d)`.
    my %temp_vars = (TMPDIR => 1);
    # 1 after a `cd` to a temp folder, so a relative path is a temp path.
    my $temp_cwd = 0;
    # Where the names that the first command of the pipe prints are: the
    # folder of a `find`, else the current folder.
    my $source = ".";
    my $blocked = 0;
    # The simple command so far: its words, the word in progress, the kind of
    # redirect that waits for its target, the file that `<` gives, 1 when the
    # output goes to a file, and 1 after a pipe.
    my (@words, $word, $in);
    my ($target, $out, $piped) = ("", 0, 0);

    sub temp_path {
      my ($path) = @_;
      return 0 if $path =~ m{(?:^|/)\.\.(?:/|$)};
      return 1 if $path =~ m{^/(?:tmp|private/tmp|var/folders|dev)(?:/|$)};
      return 1 if $path =~ /^(?:\$\(|`)(?:mktemp|scratch)/;
      return $temp_vars{$1} ? 1 : 0 if $path =~ /^\$\{?([A-Za-z0-9_]*)/;
      return 0 if $path =~ m{^[/~]};
      return $temp_cwd;
    }

    # Arguments: the words of one simple command. True when it prints a file
    # outside the temp folders.
    sub reads_file {
      my ($name, @args) = @_;
      my ($options, $skip_next, $script_seen, $found, $temp_only) = (1, 0, $name ne "sed", 0, 1);
      for my $arg (@args) {
        if ($skip_next) {
          $skip_next = 0;
          next;
        }
        if ($options && ($arg =~ /^-./ || $name eq "tail" && $arg =~ /^\+/)) {
          if ($arg eq "--") {
            $options = 0;
            next;
          }
          my $short = $arg !~ /^--/;
          return 0 if $name eq "tail" && ($arg =~ /^--follow/ || $short && $arg =~ /[fF]/);
          if ($name eq "sed") {
            return 0 if $arg =~ /^--in-place/ || $short && $arg =~ /[iI]/;
            $script_seen = 1 if $arg =~ /^(?:-[ef]|--(?:expression|file)(?:=|$))/;
          }
          $skip_next = 1 if $arg =~ /^-(.)$/ && index($value_opts{$name}, $1) >= 0;
          $skip_next = 1 if $arg =~ /^--(?:lines|bytes|expression|file)$/;
          next;
        }
        if (!$script_seen) {
          $script_seen = 1;
          next;
        }
        # `-` is stdin, and `<(...)` is the output of a command.
        next if $arg eq "-" || $arg =~ /^<\(/;
        $found = 1;
        $temp_only = 0 if !temp_path($arg);
      }
      return $found && !$temp_only;
    }

    # Arguments: 1 when the output goes to a file, 1 after a pipe, then the
    # words. The words before the command name are skipped, and the name loses
    # its folder. After a pipe, only the command of an `xargs` counts.
    sub command {
      my ($out, $piped, @args) = @_;
      # The value letters of the last wrapper, 1 after `xargs`, and the word
      # that its `-I` puts each name in place of.
      my ($letters, $xargs, $replace) = ("", 0);
      while (@args) {
        (my $wrapper = $args[0]) =~ s{^.*/}{}s;
        last if !exists $skip{$wrapper} && !$declares{$args[0]} && $args[0] !~ /^(?:-|[0-9]+$|[A-Za-z_][A-Za-z0-9_]*=)/;
        my $arg = shift @args;
        # `command -v cat` names a command and does not run it.
        return if $arg eq "command" && @args && $args[0] =~ /^-[vV]/;
        if (exists $skip{$wrapper}) {
          $letters = $skip{$wrapper};
          $xargs ||= $wrapper eq "xargs";
        } elsif ($letters ne "" && $arg =~ /^-[^-$letters]*([$letters])(.*)$/s) {
          # The value is the rest of the word, or the next word.
          my ($letter, $value) = ($1, $2);
          $value = shift @args if $value eq "" && @args;
          $replace = $value if $letter =~ /[IJ]/;
        } elsif ($xargs && $arg =~ /^(?:-i|--replace)(?:=(.*))?$/s) {
          $replace = $1 // "{}";
        } elsif ($arg =~ /^--(?:user|group|other-user|host|prompt|chdir|chroot|role|type|unset|delimiter|arg-file)$/) {
          shift @args;
        }
        next if $piped;
        # A value that is no temp path takes the name out again.
        for my $set ($declares{$arg} ? splice @args : $arg) {
          $temp_vars{$1} = temp_path($2) if $set =~ /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
        }
      }
      return if $piped && !$xargs;
      my $name = @args ? shift @args : "";
      $name =~ s{^.*/}{}s;
      # The end of a group prints nothing: its commands start the pipe.
      $source = "." if !$piped && $name !~ /^(?:\}|fi|done|esac)$/;
      if ($xargs) {
        # The names come from stdin, and no `cd` in it changes the folder.
        @args = map { defined $replace && $_ eq $replace ? $source : $_ } @args;
        push @args, $source if !defined $replace;
        $blocked = 1 if !$out && exists $value_opts{$name} && reads_file($name, @args);
      } elsif ($name eq "cd" || $name eq "pushd") {
        # The folder is the first word that is not an option. A bare `cd` and
        # `cd -` count as home.
        my ($folder) = grep { !/^-/ } @args;
        $temp_cwd = temp_path($folder // "~");
      } elsif ($name eq "popd") {
        $temp_cwd = 0;
      } elsif ($name eq "for" && @args > 2 && $args[1] eq "in") {
        $temp_vars{$args[0]} = !grep { !temp_path($_) } @args[2 .. $#args];
      } elsif ($name eq "find") {
        my $folder = @args && $args[0] !~ /^-/ ? $args[0] : ".";
        for my $i (0 .. $#args) {
          next if $args[$i] !~ /^-(?:exec|execdir|ok|okdir)$/;
          my @run;
          for my $arg (@args[$i + 1 .. $#args]) {
            last if $arg eq ";" || $arg eq "+";
            push @run, $arg eq "{}" ? $folder : $arg;
          }
          command($out, 0, @run);
        }
        $source = $folder;
      } elsif (!$out && exists $value_opts{$name} && reads_file($name, @args, $in // ())) {
        $blocked = 1;
      }
    }

    # The word after a redirect is its target, not an argument.
    sub end_word {
      return if !defined $word;
      if (!$target) {
        push @words, $word;
      } elsif ($target eq "in") {
        $in = $word;
      } elsif ($target eq "file" ? $word !~ m{^/dev/(?:stdout|stderr|tty|fd/[0-9]+)$} : $target eq "copy" && $word !~ /^(?:[0-9]+-?|-)$/) {
        $out = 1;
      }
      $target = "";
      undef $word;
    }

    sub end_command {
      end_word();
      command($out, $piped, @words) if @words;
      @words = ();
      undef $in;
      $target = "";
      $out = 0;
    }

    local $/;
    my $text = <STDIN> // "";

    # Reads on from an open double quote to its end, and returns the text. A
    # `$(...)` in it can hold quotes of its own. Step by step: one pattern for
    # the whole string stops after 65534 steps. A string with no end runs to
    # the end of the command.
    sub quoted {
      my $kept = "";
      while (1) {
        if ($text =~ /\G([^"\\\$]++|\\[\s\S])/gc) {
          $kept .= $1;
        } elsif ($text =~ /\G\$\(/gc) {
          $kept .= "\$(" . substitution();
        } elsif ($text =~ /\G\$/gc) {
          $kept .= "\$";
        } else {
          $text =~ /\G"/gc;
          return $kept;
        }
      }
    }

    # Reads on from an open `$(` or `<(` to its `)`, and returns the text.
    # Quotes in it can hold a `(` or `)`.
    sub substitution {
      my ($kept, $depth) = ("", 1);
      while ($depth) {
        if ($text =~ /\G([^()\x27"\\]++|\\[\s\S]|\x27[^\x27]*\x27)/gc) {
          $kept .= $1;
        } elsif ($text =~ /\G"/gc) {
          $kept .= "\"" . quoted() . "\"";
        } elsif ($text =~ /\G([()\x27])/gc) {
          $kept .= $1;
          $depth += $1 eq "(" ? 1 : $1 eq ")" ? -1 : 0;
        } else {
          last;
        }
      }
      return $kept;
    }

    while (
      $text =~ /\G(?:
          ((?<![^\s;&|()])\#[^\n]*|\\\n)                  # 1: comment, or a line that goes on
        | \\([\s\S])                                      # 2: backslash and a character
        | \x27([^\x27]*)\x27                              # 3: single quotes
        | \$\x27((?:[^\x27\\]++|\\[\s\S])*+)\x27          # 4: $ and single quotes
        | (")                                             # 5: double quotes, read by quoted
        | (`[^`]*`)                                       # 6: backticks
        | ([\$<>]\()                                      # 7: $(...) or <(...), read by substitution
        | (&>>?|[0-9]*(?:<<<|<<-?|<&|<>|>>|>\||>&|<|>))   # 8: redirect
        | (&&|\|\||;;?|\|&?|&|\n|[()])                    # 9: end of a simple command
        | [ \t\r]+
        | ([^ \t\r\n;&|<>()\x27"\\`\$\#]+|[\$\#])         # 10: plain text
        | [\s\S]                                          # a quote with no end
      )/gcx
    ) {
      next if defined $1;
      my ($kept, $quote, $open, $redirect, $end) = ($2 // $3 // $4 // $6 // $10, $5, $7, $8, $9);
      if (defined $quote) {
        $word = ($word // "") . quoted();
      } elsif (defined $open) {
        $word = ($word // "") . $open . substitution();
      } elsif (defined $kept) {
        $word = ($word // "") . $kept;
      } elsif (defined $redirect) {
        end_word();
        my ($fd, $op) = $redirect =~ /^([0-9]*)(.*)$/;
        # A heredoc: its body can hold `cat` or `sed` lines.
        exit 0 if $op eq "<<" || $op eq "<<-";
        $target = $op eq "<" && $fd =~ /^0?$/ ? "in" : $op =~ /^</ || $fd !~ /^1?$/ ? "drop" : $op eq ">&" ? "copy" : "file";
      } elsif (defined $end) {
        # A newline right after a pipe does not end the pipe.
        my $goes_on = $piped && $end eq "\n" && !@words && !defined $word;
        end_command();
        $piped = $goes_on || $end eq "|" || $end eq "|&";
      } else {
        end_word();
      }
    }
    end_command();
    print "block\n" if $blocked;'
}

{ payload=$(< /dev/stdin); } 2> /dev/null || payload=$(cat)
verdict=$(jq -r '.tool_input.command // empty' <<< "$payload" 2> /dev/null | judge 2> /dev/null) || exit 0
[[ $verdict == block ]] || exit 0
echo "Read the file with Read and a line range (offset and limit), or find the lines with \`rg -n\` first." >&2
exit 2
