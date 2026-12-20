"""Reuse a successful mount only for identical game inputs and adapter code."""
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

from backend.storage import digest

FIELDS = ('records', 'report', 'rows', 'mapping', 'metadata', 'constraints',
          'build_area', 'dye_configs', 'dye_schemes', 'catalog_items',
          'catalog_categories', 'catalog_report', '_ui_sources', 'missing_keys')


def signature():
    if getattr(sys, 'frozen', False):
        return digest(sys.executable)
    root = Path(__file__).resolve().parents[1]
    files = sorted(p for folder in ('adapters', 'asset_pipeline', 'backend')
                   for p in (root / folder).glob('*.py'))
    return hashlib.sha256(''.join(str(p.relative_to(root)) + digest(p)
                                  for p in files).encode()).hexdigest()


def read(runtime):
    try:
        value = json.loads((runtime.directory / 'mount-v1.json').read_bytes())
        if value['version'] != runtime.version or value['code'] != signature():
            return False
        state = value['state']
        for name in FIELDS:
            expected = list if name in ('records', 'report', 'missing_keys') else dict
            if not isinstance(state[name], expected):
                return False
        # Build off to the side so a damaged cache never leaves a partial mount.
        from asset_pipeline.iostore import PackageIndex
        packages = PackageIndex()
        for row in state['records']:
            packages.setdefault(row['package'], []).append(row)
        if not packages or not state['rows']:
            return False
        for name in FIELDS:
            setattr(runtime, name, state[name])
        # This file also holds blueprints resolved on demand since the mount.
        try:
            mapping = json.loads((runtime.directory / 'scene_mapping.json').read_bytes())
            if isinstance(mapping, dict) and all(isinstance(v, dict) for v in mapping.values()):
                runtime.mapping.update(mapping)
        except (OSError, ValueError):
            pass
        runtime.by_package = packages
        runtime.ui_packages = set(state['_ui_sources'])
        return True
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False


def write(runtime):
    value = {'version': runtime.version, 'code': signature(),
             'state': {name: getattr(runtime, name) for name in FIELDS}}
    # Unique temporary names also allow independent local instances to start.
    target = runtime.directory / 'mount-v1.json'
    name = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=target.parent,
                                         prefix='mount-', suffix='.tmp', delete=False) as stream:
            name = stream.name
            stream.write(json.dumps(value, ensure_ascii=False, separators=(',', ':')))
        os.replace(name, target)
    finally:
        if name:
            Path(name).unlink(missing_ok=True)
