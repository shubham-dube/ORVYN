//! Whether a line of PowerShell only looks: reading commands, and arithmetic on what they give. A small grammar, on purpose:
//! what does not fit it completely is not called harmless (spec 0038, "asks first").
use super::guard::known;

#[derive(Debug, Clone, PartialEq)]
enum T {
    Word(String),
    Text(String),
    Num,
    /// `$_`, or the home folder
    Var,
    /// `.Name`, reading a property
    Dot(String),
    /// a type that only counts: `[math]::round`, `[int]`
    Type,
    Op,
    Sign(char),
}

/// what may be called on a value: it gives another value, and does nothing
const CALLS: &[&str] = &[
    "tostring",
    "adddays",
    "addhours",
    "addminutes",
    "round",
    "trim",
    "tolower",
    "toupper",
    "substring",
    "padleft",
    "padright",
];
const TYPES: &[&str] = &[
    "[math]::round",
    "[math]::floor",
    "[math]::ceiling",
    "[math]::truncate",
    "[int]",
    "[int64]",
    "[long]",
    "[double]",
    "[string]",
    "[datetime]",
];
const OPS: &[&str] = &[
    "-f",
    "-eq",
    "-ne",
    "-gt",
    "-ge",
    "-lt",
    "-le",
    "-like",
    "-notlike",
    "-match",
    "-notmatch",
    "-and",
    "-or",
    "-not",
    "-in",
    "-contains",
    "-replace",
    "-split",
    "-join",
];
const HOME: &[&str] = &["$home", "$env:userprofile"];

fn read(line: &str) -> Option<Vec<T>> {
    let c: Vec<char> = line.to_lowercase().chars().collect();
    let from = |i: usize| c[i..].iter().collect::<String>();
    let name = |i: usize| c[i..].iter().take_while(|x| x.is_alphanumeric() || **x == '_').count();
    let mut out = vec![];
    let mut i = 0;
    while i < c.len() {
        let rest = from(i);
        let tight = i > 0 && !c[i - 1].is_whitespace();
        match c[i] {
            ' ' | '\t' => i += 1,
            q @ ('"' | '\'') => {
                let end = i + 1 + c[i + 1..].iter().position(|x| *x == q)?;
                let mut s: String = c[i + 1..end].iter().collect();
                if q == '"' {
                    for h in HOME {
                        s = s.replace(h, "~");
                    }
                    if s.contains(['$', '`']) {
                        return None;
                    }
                }
                // two quotes in a row are one inside the text: not worth reading right
                if c.get(end + 1).is_some_and(|x| *x == q) {
                    return None;
                }
                out.push(T::Text(s));
                i = end + 1;
            }
            '$' => {
                let h = HOME.iter().find(|h| rest.starts_with(**h)).copied();
                let v = h.or(rest.starts_with("$_").then_some("$_"))?;
                i += v.chars().count();
                if name(i) > 0 {
                    return None;
                }
                out.push(T::Var);
                // the rest of a path: $home\downloads
                if h.is_some() && c.get(i) == Some(&'\\') {
                    i += c[i..].iter().take_while(|x| path(**x)).count();
                }
            }
            '[' => {
                let t = TYPES.iter().find(|t| rest.starts_with(**t))?;
                i += t.len();
                if name(i) > 0 {
                    return None;
                }
                out.push(T::Type);
            }
            '.' if tight && name(i + 1) > 0 && matches!(out.last(), Some(T::Var | T::Dot(_) | T::Sign(')'))) => {
                let n = name(i + 1);
                out.push(T::Dot(c[i + 1..=i + n].iter().collect()));
                i += 1 + n;
            }
            '@' if c.get(i + 1) == Some(&'{') => {
                out.push(T::Sign('@'));
                i += 2;
            }
            x @ ('(' | ')' | '{' | '}' | ';' | '|' | ',' | '=' | '%' | '?') => {
                out.push(T::Sign(x));
                i += 1;
            }
            '+' | '*' | '/' if !path(*c.get(i + 1).unwrap_or(&' ')) || c[i] != '*' => {
                out.push(T::Op);
                i += 1;
            }
            x if x.is_ascii_digit() => {
                let n = c[i..]
                    .iter()
                    .take_while(|x| x.is_ascii_alphanumeric() || **x == '.')
                    .count();
                let w: String = c[i..i + n].iter().collect();
                let digits = w.trim_end_matches(
                    ["kb", "mb", "gb", "tb"]
                        .iter()
                        .find(|u| w.ends_with(**u))
                        .unwrap_or(&"-"),
                );
                if digits.parse::<f64>().is_ok() {
                    out.push(T::Num);
                } else {
                    out.push(T::Word(w));
                }
                i += n;
            }
            '-' if c.get(i + 1).is_some_and(char::is_ascii_digit) => {
                out.push(T::Op);
                i += 1;
            }
            x if path(x) => {
                let n = c[i..].iter().take_while(|x| path(**x)).count();
                let w: String = c[i..i + n].iter().collect();
                if w.contains("\\\\") || w.contains("//") {
                    return None;
                }
                out.push(if w == "-" || OPS.contains(&w.as_str()) {
                    T::Op
                } else {
                    T::Word(w)
                });
                i += n;
            }
            _ => return None,
        }
    }
    Some(out)
}
fn path(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '\\' | '/' | ':' | '*' | '~')
}

struct Reader(Vec<T>, usize);
impl Reader {
    fn at(&self) -> Option<&T> {
        self.0.get(self.1)
    }
    fn sign(&mut self, s: char) -> bool {
        let yes = self.at() == Some(&T::Sign(s));
        self.1 += usize::from(yes);
        yes
    }
    fn ends(&self) -> bool {
        matches!(self.at(), None | Some(T::Sign(')' | '}' | ';' | '|')))
    }

    /// Commands and values, one after another.
    fn lines(&mut self) -> bool {
        loop {
            let fine = match self.at() {
                Some(T::Word(_) | T::Sign('%' | '?')) => self.command(),
                _ => self.value(),
            };
            if !fine {
                return false;
            }
            if !(self.sign(';') || self.sign('|')) {
                return true;
            }
            if self.at().is_none() {
                return true; // a last ;
            }
        }
    }

    fn command(&mut self) -> bool {
        let mut w: Vec<String> = vec![];
        match self.at() {
            Some(T::Sign('%')) => w.push("foreach-object".into()),
            Some(T::Sign('?')) => w.push("where-object".into()),
            Some(T::Word(x)) => w.push(x.clone()),
            _ => return false,
        }
        self.1 += 1;
        while !self.ends() {
            match self.at().cloned() {
                Some(T::Word(x) | T::Text(x)) => w.push(x),
                Some(T::Num | T::Var | T::Op | T::Dot(_) | T::Sign(',')) => w.push("0".into()),
                Some(T::Sign('{')) => {
                    self.1 += 1;
                    if !self.value() || self.at() != Some(&T::Sign('}')) {
                        return false;
                    }
                    w.push("0".into());
                }
                Some(T::Sign('@')) => {
                    if !self.table() {
                        return false;
                    }
                    w.push("0".into());
                    continue;
                }
                Some(T::Sign('(')) => {
                    self.1 += 1;
                    if !self.lines() || self.at() != Some(&T::Sign(')')) {
                        return false;
                    }
                    w.push("0".into());
                }
                _ => return false,
            }
            self.1 += 1;
        }
        let w: Vec<&str> = w.iter().map(String::as_str).collect();
        known(&w) || reads(&w)
    }

    /// `@{ name = '…'; expression = { … } }`
    fn table(&mut self) -> bool {
        self.1 += 1;
        loop {
            let Some(T::Word(k)) = self.at().cloned() else {
                return false;
            };
            if !["n", "name", "l", "label", "e", "expression", "descending", "ascending"].contains(&k.as_str()) {
                return false;
            }
            self.1 += 1;
            if !self.sign('=') {
                return false;
            }
            let block = self.sign('{');
            if !self.value() || (block && !self.sign('}')) {
                return false;
            }
            if !self.sign(';') {
                return self.sign('}');
            }
            if self.sign('}') {
                return true;
            }
        }
    }

    /// Numbers, texts, properties and what is worked out from them. No command, unless in brackets and only looking itself.
    fn value(&mut self) -> bool {
        let start = self.1;
        while !self.ends() {
            match self.at().cloned() {
                Some(T::Num | T::Text(_) | T::Var | T::Op | T::Type | T::Sign(',')) => self.1 += 1,
                Some(T::Dot(n)) => {
                    self.1 += 1;
                    if self.at() == Some(&T::Sign('(')) && !CALLS.contains(&n.as_str()) {
                        return false;
                    }
                }
                Some(T::Sign('(')) => {
                    self.1 += 1;
                    let empty = self.at() == Some(&T::Sign(')'));
                    if !(empty || self.lines()) || !self.sign(')') {
                        return false;
                    }
                }
                _ => return false,
            }
        }
        self.1 > start
    }
}

/// More commands that only read, with nothing in them about another computer.
fn reads(w: &[&str]) -> bool {
    let known = [
        "where-object",
        "where",
        "foreach-object",
        "group-object",
        "group",
        "get-ciminstance",
        "get-disk",
        "get-physicaldisk",
        "get-partition",
        "get-hotfix",
        "get-uptime",
        "get-culture",
        "get-timezone",
        "import-csv",
        "convertfrom-json",
        "convertto-json",
        "get-filehash",
        "get-netadapter",
        "get-service",
        "get-unique",
    ];
    known.contains(&w[0])
        && !w.iter().any(|x| {
            ["-comp", "-cn", "-cims", "-cred", "-asjob", "-q"]
                .iter()
                .any(|b| x.starts_with(b))
        })
}

pub fn only_looks(line: &str) -> bool {
    let Some(t) = read(line) else { return false };
    let mut r = Reader(t, 0);
    r.lines() && r.at().is_none()
}

#[cfg(test)]
mod tests {
    use super::super::guard::harmless;

    #[test]
    fn lines_that_look_and_count_need_no_yes() {
        for ok in [
            r#"Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{Name="FreeSpace(GB)";Expression={'{0:N2}' -f ($_.Free / 1GB)}} | Out-String"#,
            "(Get-CimInstance Win32_PhysicalMemory | Measure-Object -Property Capacity -Sum).Sum / 1GB",
            "[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)",
            r#"Get-ChildItem "$HOME\Downloads" -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty Name"#,
            r"Get-ChildItem $env:USERPROFILE\Downloads | Where-Object { $_.Length -gt 10MB } | Select-Object -First 5",
            r"(Get-ChildItem D:\Projects\x\src -Filter *.ts -File).Count",
            r#"Import-Csv ~\PilotTrial\sales.csv | Measure-Object amount -Sum | ForEach-Object { $_.Sum }"#,
            "Get-Process | ? { $_.CPU -gt 100 } | sort CPU -Descending | select -First 3 Name, CPU",
            "(Get-Date).AddDays(-7).ToString('yyyy-MM-dd')",
        ] {
            assert!(harmless(ok), "{ok}");
        }
    }

    #[test]
    fn anything_hidden_among_them_still_asks() {
        for bad in [
            "Get-Process | % { $_.Kill() }",
            "(Get-Process x).Kill()",
            "Get-ChildItem | % { Remove-Item $_ }",
            "ls | ForEach-Object Delete",
            "Get-ChildItem | ForEach-Object -MemberName Delete",
            "Get-Process | select @{n='a';e={Stop-Process $_.Id}}",
            "Get-Process | select @{n='a';e={$_.Kill()}}",
            "(Remove-Item x)",
            "ls | ? { (rm x) }",
            "$x = 5",
            "$_ = rm",
            "[IO.File]::Delete('x')",
            "[math]::RoundX(1)",
            r#"echo "$(rm x)""#,
            r#"echo "`$(rm x)""#,
            "echo $env:KEY",
            "Get-CimInstance Win32_Process -ComputerName other",
            "Get-CimInstance -Query 'x'",
            "& calc",
            "(ls) > a.txt",
            "(Get-CimInstance Win32_PhysicalMemory).Sum | Out-File ram.txt",
            "ls (rm x)",
            "Get-Content $HOME\\.ssh\\id_rsa",
            "Get-Content $HOMEx",
            "ls | Set-Content a",
            "ls }; rm x",
            "'a''b'",
            "Get-ChildItem | Where-Object Delete { rm }",
            ". .\\x.ps1",
            ".\\x.ps1",
            "(1).GetType().InvokeMember('x')",
        ] {
            assert!(!harmless(bad), "{bad}");
        }
    }
}
