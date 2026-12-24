"""generate_patches.py — Helper CLI per generare patch notes dal blog.

Legge i commit git recenti con prefisso fix/chore, applica
sanitizzazione automatica e genera una entry JSON per blog/patches.json.

Modalita manuale (default):
    python scripts/generate_patches.py                   # mostra draft
    python scripts/generate_patches.py --apply           # scrive dopo conferma
    python scripts/generate_patches.py --since abc1234   # da un ref specifico
    python scripts/generate_patches.py --dry-run         # solo sanitizzazione
    python scripts/generate_patches.py --version 6.13.0  # versione esplicita

Modalita automatica (usata dal CI):
    python scripts/generate_patches.py --auto            # pubblica se soglia raggiunta
    python scripts/generate_patches.py --auto --min-commits 5  # soglia custom

Exit codes in modalita --auto:
    0  = patch note pubblicata con successo
    1  = soglia non raggiunta (niente da fare, non e un errore)
    2  = errore generico
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).parent.parent
PATCHES_FILE = ROOT / "blog" / "patches.json"
CONFIG_FILE = ROOT / "core" / "config.py"

# ──────────────────────────────────────────────────────────────────────────────
# COSTANTI DI SANITIZZAZIONE — NON MODIFICARE senza capire le implicazioni
# ──────────────────────────────────────────────────────────────────────────────

# Pattern che, se trovati in un testo, causano la rimozione dell'INTERO cambiamento
# (contengono informazioni di sicurezza critiche)
BLOCK_PATTERNS: list[re.Pattern] = [
    re.compile(r'\bHMAC\b', re.IGNORECASE),
    re.compile(r'\bSECRET\b', re.IGNORECASE),
    re.compile(r'\bPASSWORD\b', re.IGNORECASE),
    re.compile(r'\bPASSWORD_APP\b', re.IGNORECASE),
    re.compile(r'\bTOKEN\b', re.IGNORECASE),
    re.compile(r'\bAPI[\s_]KEY\b', re.IGNORECASE),
    re.compile(r'\bPRIVATE[\s_]KEY\b', re.IGNORECASE),
    re.compile(r'[\w.+-]+@[\w-]+\.[\w.]+'),  # qualsiasi indirizzo email
    re.compile(r'destinatari\.txt', re.IGNORECASE),
    re.compile(r'EMAIL_MITTENTE', re.IGNORECASE),
    re.compile(r'EMAIL_DESTINATARI', re.IGNORECASE),
    re.compile(r'HMAC_SECRET', re.IGNORECASE),
    re.compile(r'TURNSTILE', re.IGNORECASE),
    re.compile(r'GITHUB_APP', re.IGNORECASE),
]

# Pattern sostituiti con testo generico (non bloccano il cambiamento)
REPLACE_PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r'\bcore/\w+\.py\b'), 'il modulo di elaborazione'),
    (re.compile(r'\boutput/\w+\.py\b'), 'il modulo di output'),
    (re.compile(r'\bapi/_lib/\w+\.py\b'), 'il modulo API'),
    (re.compile(r'\bapi/\w+\.py\b'), "l'endpoint API"),
    (re.compile(r'\bscripts/\w+\.py\b'), 'lo script di build'),
    (re.compile(r'\b_[a-z][a-zA-Z_]+\(\)'), 'una funzione interna'),
    (re.compile(r'\b_[a-z][a-zA-Z_]+\b'), 'una variabile interna'),
    (re.compile(r'\bconfig\.json\b'), 'il file di configurazione'),
    (re.compile(r'\bstorico\.csv\b'), 'il file storico dati'),
    (re.compile(r'\bstorico_stazioni\.json\b'), 'il database stazioni'),
    (re.compile(r'\bstorico_iqr\.json\b'), 'i dati IQR'),
    (re.compile(r'\bosm_cache\.json\b'), 'la cache OpenStreetMap'),
]

# Prefissi commit da considerare
COMMIT_PREFIXES = ('fix', 'fix(', 'chore', 'refactor', 'style')

# Commit da escludere sempre (CI automatici o meta)
COMMIT_EXCLUDE_PATTERNS = [
    '[skip ci]',
    'aggiornamento storico e cache',
    'auto patch note',
    'Merge pull request',
    'Merge branch',
]

# Soglia di default: minimo di commit fix rilevanti prima di pubblicare
DEFAULT_MIN_COMMITS = 3

# Minimo di giorni tra un patch note e il successivo (anti-spam)
MIN_DAYS_BETWEEN_PATCHES = 1


# ──────────────────────────────────────────────────────────────────────────────
# LETTURA GIT
# ──────────────────────────────────────────────────────────────────────────────

def _git_log(since_ref: str | None = None, since_date: str | None = None) -> list[dict]:
    """Legge commit git, filtrati per prefisso rilevante."""
    cmd = ['git', 'log', '--oneline', '--no-merges']
    if since_ref:
        cmd.append(f'{since_ref}..HEAD')
    elif since_date:
        # git log --after="2026-05-07" include i commit con date > quella data
        cmd.extend([f'--after={since_date}'])
    else:
        cmd.extend(['-60'])

    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True, cwd=ROOT, check=True
        )
    except subprocess.CalledProcessError as e:
        print(f'ERRORE git log: {e.stderr}', file=sys.stderr)
        return []

    commits = []
    for line in result.stdout.strip().splitlines():
        if not line.strip():
            continue
        parts = line.split(' ', 1)
        if len(parts) < 2:
            continue
        sha, msg = parts[0], parts[1]

        if any(exc in msg for exc in COMMIT_EXCLUDE_PATTERNS):
            continue

        msg_lower = msg.lower()
        if not any(msg_lower.startswith(p) for p in COMMIT_PREFIXES):
            continue

        commits.append({'sha': sha, 'msg': msg})

    return commits


def _get_last_patch_info() -> tuple[str | None, str | None]:
    """
    Restituisce (version, date_iso) dell'ultima patch pubblicata.
    Ritorna (None, None) se patches.json non esiste o e vuoto.
    """
    if not PATCHES_FILE.exists():
        return None, None
    try:
        data = json.loads(PATCHES_FILE.read_text(encoding='utf-8'))
        if not data:
            return None, None
        last = data[0]  # ordine cronologico inverso — il primo e il piu recente
        return last.get('version'), last.get('date')
    except Exception:
        return None, None


def _get_already_published_ids() -> set[str]:
    """Restituisce gli ID delle patch gia pubblicate."""
    if not PATCHES_FILE.exists():
        return set()
    data = json.loads(PATCHES_FILE.read_text(encoding='utf-8'))
    return {entry['id'] for entry in data}


def _get_current_version() -> str:
    """Legge VERSIONE da core/config.py."""
    if not CONFIG_FILE.exists():
        return 'X.X.X'
    content = CONFIG_FILE.read_text(encoding='utf-8')
    m = re.search(r'VERSIONE\s*=\s*["\']([^"\']+)["\']', content)
    return m.group(1) if m else 'X.X.X'


# ──────────────────────────────────────────────────────────────────────────────
# SANITIZZAZIONE
# ──────────────────────────────────────────────────────────────────────────────

def _sanitize_text(text: str) -> tuple[str | None, list[str]]:
    """
    Sanitizza un testo.
    Ritorna (testo_sanitizzato, warning). Se trovati pattern bloccanti: (None, warning).
    """
    warnings: list[str] = []

    for pat in BLOCK_PATTERNS:
        if pat.search(text):
            warnings.append(f'BLOCCATO: pattern sensibile {pat.pattern!r}')
            return None, warnings

    result = text
    for pat, replacement in REPLACE_PATTERNS:
        if pat.search(result):
            warnings.append(f'RIMPIAZZATO {pat.pattern!r} → {replacement!r}')
            result = pat.sub(replacement, result)

    return result, warnings


def _sanitize_commit_msg(msg: str) -> tuple[str | None, list[str]]:
    """Pulisce un messaggio di commit (rimuove prefisso conventional commits)."""
    clean = re.sub(r'^[a-z]+(\([^)]+\))?:\s*', '', msg).strip()
    if clean:
        clean = clean[0].upper() + clean[1:]
    return _sanitize_text(clean)


# ──────────────────────────────────────────────────────────────────────────────
# GENERAZIONE DRAFT
# ──────────────────────────────────────────────────────────────────────────────

def _classify_commit(msg: str) -> str:
    m = msg.lower()
    if m.startswith('fix'):
        return 'fix'
    if m.startswith('refactor'):
        return 'refactor'
    return 'improve'


def generate_draft(commits: list[dict], version: str) -> tuple[dict, list[str]] | None:
    """Genera un draft della patch entry. Ritorna (entry, warnings) o None se vuoto."""
    changes = []
    all_warnings: list[str] = []
    skipped = 0

    for commit in commits:
        summary, warnings = _sanitize_commit_msg(commit['msg'])
        all_warnings.extend(warnings)
        if summary is None:
            skipped += 1
            continue
        changes.append({'type': _classify_commit(commit['msg']), 'summary': summary})

    if not changes:
        print('⚠️  Nessun cambiamento valido dopo la sanitizzazione.', file=sys.stderr)
        return None

    n = len(changes)
    fix_count = sum(1 for c in changes if c['type'] == 'fix')
    improve_count = n - fix_count

    parts = []
    if fix_count:
        parts.append(f'{fix_count} fix')
    if improve_count:
        parts.append(f'{improve_count} miglioramento{"" if improve_count == 1 else "i"}')
    excerpt = f'Aggiornamento v{version}: ' + ' e '.join(parts) + '.'

    body = [f'Questo aggiornamento include {n} {"modifica" if n == 1 else "modifiche"} al progetto.']
    if skipped:
        body.append(f'({skipped} {"modifica" if skipped == 1 else "modifiche"} non incluse per sicurezza.)')

    entry = {
        'id': f'patch-{version}',
        'version': version,
        'date': date.today().isoformat(),
        'title': f'Aggiornamenti e fix v{version}',
        'excerpt': excerpt,
        'body': body,
        'changes': changes,
    }

    return entry, all_warnings


# ──────────────────────────────────────────────────────────────────────────────
# OUTPUT
# ──────────────────────────────────────────────────────────────────────────────

def _print_draft(entry: dict, warnings: list[str]) -> None:
    sep = '─' * 56
    print(f'\n📋 Draft patch note per v{entry["version"]}:')
    print(sep)
    print(f'  ID      : {entry["id"]}')
    print(f'  Data    : {entry["date"]}')
    print(f'  Titolo  : {entry["title"]}')
    print(f'  Excerpt : {entry["excerpt"]}')
    print(f'\n  Cambiamenti ({len(entry["changes"])}):')
    for c in entry['changes']:
        bullet = '🔧' if c['type'] == 'fix' else '✨'
        print(f'    {bullet} [{c["type"]}] {c["summary"]}')
    if warnings:
        print(f'\n  ⚠️  Sanitizzazione ({len(warnings)} operazioni):')
        for w in warnings:
            print(f'    • {w}')
    else:
        print('\n  ✅ Sanitizzazione: 0 pattern sensibili trovati')
    print(sep)


def _append_to_patches(entry: dict) -> bool:
    """
    Aggiunge l'entry a patches.json. Ritorna True se aggiunta, False se gia presente.
    """
    if PATCHES_FILE.exists():
        data = json.loads(PATCHES_FILE.read_text(encoding='utf-8'))
    else:
        data = []

    existing_ids = {e['id'] for e in data}
    if entry['id'] in existing_ids:
        print(f'⚠️  ID {entry["id"]!r} gia presente. Nessuna modifica.')
        return False

    data.insert(0, entry)
    PATCHES_FILE.parent.mkdir(parents=True, exist_ok=True)
    PATCHES_FILE.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    print(f'✅ Entry {entry["id"]!r} aggiunta a {PATCHES_FILE.relative_to(ROOT)}')
    return True


# ──────────────────────────────────────────────────────────────────────────────
# LOGICA AUTO — usata dal CI
# ──────────────────────────────────────────────────────────────────────────────

def _should_publish_auto(version: str, min_commits: int) -> tuple[bool, str, list[dict]]:
    """
    Decide se pubblicare automaticamente.

    Ritorna (should_publish, reason, commits).

    Criteri (OR):
      A) La versione corrente != ultima pubblicata  (bump di versione esplicito)
      B) Ci sono >= min_commits commit fix dall'ultima patch

    Guardrail:
      - Non pubblica se l'ultima patch e di oggi (anti-spam stesso giorno)
      - Non pubblica se l'ID esiste gia
    """
    last_version, last_date_str = _get_last_patch_info()
    patch_id = f'patch-{version}'

    # Guardrail: ID gia presente
    if patch_id in _get_already_published_ids():
        return False, f'ID {patch_id!r} gia pubblicato', []

    # Guardrail: ultima patch di oggi
    if last_date_str:
        try:
            last_date = date.fromisoformat(last_date_str)
            if (date.today() - last_date).days < MIN_DAYS_BETWEEN_PATCHES:
                return False, f'Ultima patch pubblicata oggi ({last_date_str}), skip', []
        except ValueError:
            pass

    # Determina i commit da esaminare
    # Se c'è una data dell'ultima patch, cerchiamo commit dopo quella data
    since_date = last_date_str  # può essere None
    commits = _git_log(since_date=since_date)

    # Criterio A: versione cambiata
    if last_version and last_version != version:
        return True, f'Versione cambiata: {last_version} → {version}', commits

    # Criterio A (prima pubblicazione): nessuna patch precedente
    if last_version is None:
        if len(commits) >= min_commits:
            return True, f'Prima patch note ({len(commits)} commit rilevanti)', commits
        else:
            return False, f'Solo {len(commits)}/{min_commits} commit rilevanti (prima pubblicazione)', commits

    # Criterio B: abbastanza commit accumulati
    if len(commits) >= min_commits:
        return True, f'{len(commits)} commit rilevanti >= soglia {min_commits}', commits

    return False, f'Solo {len(commits)}/{min_commits} commit rilevanti, soglia non raggiunta', commits


# ──────────────────────────────────────────────────────────────────────────────
# CLI
# ──────────────────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description='Genera patch notes per il blog da git log.',
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument('--since', metavar='REF',
        help='Considera commit successivi a questo ref (sha o tag)')
    parser.add_argument('--version', metavar='X.Y.Z',
        help='Versione del patch note (default: legge da core/config.py)')
    parser.add_argument('--apply', action='store_true',
        help='Aggiunge il draft a patches.json (dopo conferma interattiva)')
    parser.add_argument('--dry-run', action='store_true',
        help='Mostra draft e sanitizzazione, non scrive nulla')
    parser.add_argument('--auto', action='store_true',
        help='Modalita CI: pubblica automaticamente se la soglia e raggiunta. '
             'Exit 0=pubblicato, 1=niente da fare, 2=errore')
    parser.add_argument('--min-commits', type=int, default=DEFAULT_MIN_COMMITS,
        metavar='N',
        help=f'Soglia minima commit fix per --auto (default: {DEFAULT_MIN_COMMITS})')
    args = parser.parse_args()

    version = args.version or _get_current_version()

    # ── MODALITA AUTO (CI) ──────────────────────────────────────────────────
    if args.auto:
        should, reason, commits = _should_publish_auto(version, args.min_commits)
        print(f'ℹ️  Valutazione auto: {reason}')

        if not should:
            print('⏭️  Nessuna patch note da pubblicare.')
            sys.exit(1)  # exit 1 = niente da fare, NON e un errore

        print(f'📥 {len(commits)} commit rilevanti trovati.')
        result = generate_draft(commits, version)
        if result is None:
            sys.exit(2)
        entry, warnings = result

        _print_draft(entry, warnings)

        written = _append_to_patches(entry)
        if not written:
            sys.exit(1)

        print('\n✅ Patch note pronta. Il workflow CI procedera con il build.')
        sys.exit(0)  # exit 0 = pubblicato, il workflow fa il commit

    # ── MODALITA MANUALE ─────────────────────────────────────────────────────
    patch_id = f'patch-{version}'
    published = _get_already_published_ids()

    if patch_id in published and not args.since:
        print(f'ℹ️  Patch {patch_id!r} gia presente in patches.json.')
        print('   Usa --since <ref> per specificare un range di commit diverso.')
        sys.exit(0)

    commits = _git_log(since_ref=args.since)
    if not commits:
        print('Nessun commit rilevante trovato.')
        sys.exit(0)

    print(f'📥 {len(commits)} commit rilevanti trovati.')

    result = generate_draft(commits, version)
    if result is None:
        sys.exit(1)
    entry, warnings = result

    if args.dry_run:
        _print_draft(entry, warnings)
        print('\n[dry-run] Nessuna modifica applicata.')
        sys.exit(0)

    _print_draft(entry, warnings)

    if args.apply:
        answer = input('\nAggiungere a patches.json? [s/N] ').strip().lower()
        if answer == 's':
            _append_to_patches(entry)
            print('\n💡 Ora esegui: python3 scripts/build_pages.py')
        else:
            print('Annullato.')
    else:
        print('\nUsa --apply per salvare in patches.json.')


if __name__ == '__main__':
    main()
