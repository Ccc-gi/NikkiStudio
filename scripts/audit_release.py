"""Audit an explicit release allowlist, independent of .gitignore."""
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = 'examples/hanami-arc.json'
TOP = {EXAMPLE, 'README.md', 'LICENSE', 'NOTICE.md', 'AGENTS.md', 'project-policy.json', '.gitignore', 'requirements.txt', 'requirements-build.txt',
       'package.json', 'package-lock.json', 'config.example.json', 'keys.example.json', 'start.py', 'launch.py'}
FOLDERS = {'frontend', 'backend', 'asset_pipeline', 'adapters', 'tests', 'docs', 'third_party', '.github'}
SCRIPTS = {'audit_release.py', 'build_release.py', 'setup_dependencies.py', 'build_parser_worker.py',
           'dev_preview.py', 'manage_cache.py', 'scene-cli.mjs', 'perf_budget.mjs', 'perf_interactions.mjs',
           'perf_passes.mjs', 'perf_report.mjs', 'perf_visibility.mjs'}
DOC_SCREENSHOTS = {'docs/images/editor-overview.png', 'docs/images/editor-properties.png',
                   'docs/images/editor-presets.png', 'docs/images/hanami-arc-overview.jpg',
                   'docs/images/hanami-arc-exterior.jpg', 'docs/images/hanami-arc-interior.jpg'}


def release_files():
    # A Git checkout can include private previews under frontend/. Only the
    # index defines candidates there. An extracted source ZIP has no index.
    if (ROOT / '.git').exists():
        # Preserve empty Git configuration values on Windows after environment patches.
        entries = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT, env=os.environ.copy())
        paths = [ROOT / item.decode('utf-8') for item in entries.split(b'\0') if item]
    else:
        paths = [ROOT / name for name in TOP if (ROOT / name).is_file()]
        paths.extend(ROOT / 'scripts' / name for name in SCRIPTS if (ROOT / 'scripts' / name).is_file())
        paths.extend(p for p in (ROOT / 'parser_worker').glob('*') if p.suffix in ('.cs', '.csproj'))
        for folder in FOLDERS:
            for directory, subdirs, files in os.walk(ROOT / folder):
                subdirs[:] = [d for d in subdirs if d not in {'local', '__pycache__'}]
                paths.extend(Path(directory) / f for f in files if not f.startswith('__local_'))
    for path in sorted(paths):
        rel = path.relative_to(ROOT)
        allowed = (rel.as_posix() in TOP or rel.parts[0] in FOLDERS or
                   rel.parent == Path('scripts') and path.name in SCRIPTS or
                   rel.parent == Path('parser_worker') and path.suffix in ('.cs', '.csproj'))
        if (not allowed or not path.is_file() or path.is_symlink() or 'local' in rel.parts or
                '__pycache__' in rel.parts or path.name.startswith('__local_') or
                not path.resolve().is_relative_to(ROOT)):
            raise ValueError(f'{rel}: file outside release allowlist')
        yield path


def audit(files=None):
    problems = []
    files = list(release_files() if files is None else files)
    for path in files:
        rel = path.relative_to(ROOT)
        if path.suffix.lower() in {'.ucas', '.utoc', '.pak', '.usmap', '.glb', '.exe', '.record'}:
            problems.append(str(rel) + ': forbidden game/private/binary input')
        screenshot = rel.as_posix() in DOC_SCREENSHOTS
        if path.stat().st_size > (8 if screenshot else 2) * 1024 * 1024:
            problems.append(str(rel) + ': unexpected large source file')
        # Only named, self-contained documentation screenshots are allowed.
        if screenshot and path.suffix == '.jpg':
            from PIL import Image
            try:
                with Image.open(path, formats=['JPEG']) as image:
                    if image.getexif() or image.info.get('comment'):
                        problems.append(str(rel) + ': unexpected documentation JPEG metadata')
                    image.load()
                if not path.read_bytes().endswith(b'\xff\xd9'):
                    problems.append(str(rel) + ': trailing documentation JPEG data')
            except (OSError, ValueError):
                problems.append(str(rel) + ': invalid documentation JPEG')
            continue
        if screenshot:
            raw = path.read_bytes()
            if not (raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'\x00\x00\x00\x00IEND\xaeB`\x82')):
                problems.append(str(rel) + ': invalid documentation PNG')
            continue
        if rel.as_posix() == 'frontend/app-icon.png':
            raw = path.read_bytes()
            if not (raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'\x00\x00\x00\x00IEND\xaeB`\x82')):
                problems.append(str(rel) + ': invalid application PNG')
            continue
        if rel.as_posix() == 'frontend/app-icon.ico':
            raw = path.read_bytes()
            if len(raw) < 22 or raw[:4] != b'\x00\x00\x01\x00':
                problems.append(str(rel) + ': invalid application ICO')
            continue
        try:
            text = path.read_text(encoding='utf-8')
        except UnicodeDecodeError:
            problems.append(str(rel) + ': unexpected binary file')
            continue
        if re.search(r'\b(?:BUILD|WORLDBUILD)_SAVEDATA_\d{6,}', text, re.I):
            problems.append(str(rel) + ': player-specific save filename')
        if re.search(r'[A-Z]:[\\/]Users[\\/][^\\/\s]+', text, re.I):
            problems.append(str(rel) + ': machine-specific user path')
        if re.search(r'[A-Z]:[\\/]games[\\/]', text, re.I):
            problems.append(str(rel) + ': machine-specific game path')
        # A literal 256-bit credential next to a key field is never a config example.
        if re.search(r'["\x27](?:mainKey|key)["\x27]\s*:\s*["\x27](?:0x)?[0-9a-fA-F]{64}["\x27]', text):
            problems.append(str(rel) + ': literal AES input')
    if problems:
        raise ValueError('\n'.join(problems))
    return {'files': len(files), 'sourceBytes': sum(p.stat().st_size for p in files), 'status': 'passed'}


if __name__ == '__main__':
    import json
    print(json.dumps(audit(), indent=2))
