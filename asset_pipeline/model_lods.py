"""Optional, version-bound exports of the game's original mesh LODs.

The base asset is never replaced. LOD output has its own parser signature so
adding this capability does not invalidate the existing high-detail cache.
"""
import hashlib
import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from backend.storage import digest, write_json
from asset_pipeline.runtime import glb_document, package_path
from asset_pipeline.worker import ParserWorker


def triangle_count(document):
    return sum(document['accessors'][p['indices']]['count'] // 3
               for mesh in document['meshes'] for p in mesh.get('primitives', [])
               if p.get('mode', 4) == 4 and 'indices' in p)


def describe(runtime, relative, executable):
    path = Path(relative)
    package = package_path(path.with_suffix('.uasset').as_posix())
    if path.suffix != '.glb' or path.is_absolute() or '..' in path.parts or ':' in relative:
        raise ValueError('Invalid LOD asset path')
    base = runtime.directory / 'assets' / path
    # Public environment and decoration assets are prepared by their own APIs;
    # only offer LODs for assets that have actually been requested and validated.
    if not base.is_file():
        raise FileNotFoundError('Base model must be loaded first')
    original = triangle_count(glb_document(base))
    empty = {'schema': 1, 'version': runtime.version, 'base': runtime.asset_url(package),
             'triangles': original, 'levels': [], 'supported': False}
    if executable is None:
        return empty
    executable = Path(executable)
    signature = digest(executable)
    for assembly in [executable.with_suffix('.dll'), executable.with_name('CUE4Parse.dll'),
                     executable.with_name('CUE4Parse-Conversion.dll')]:
        if assembly.is_file():
            signature += digest(assembly)
    signature = hashlib.sha256(signature.encode()).hexdigest()[:20]
    prefix = Path('native-lods-v1') / signature
    target = runtime.directory / 'assets' / prefix / path
    manifest = target.with_suffix('.lods.json')
    with runtime._lod_guard:
        if manifest.is_file():
            result = json.loads(manifest.read_text(encoding='utf-8'))
            if all((runtime.directory / 'assets' / row['relative']).is_file() for row in result['levels']):
                return result
        if runtime._lod_worker is None:
            runtime._lod_worker = ParserWorker(executable, runtime.config, runtime.storage.cache / 'parser-temp')
        worker = runtime._lod_worker
        if not worker.info.get('nativeLods'):
            return empty
        result = {**empty, 'supported': True}
        runtime.select(package)
        with tempfile.TemporaryDirectory(prefix='native-lods-', dir=runtime.directory) as temp:
            output = Path(temp)
            exported = runtime.select(package)['package']
            reply = worker.export([exported], output, 'lods')
            if reply.get('errors'):
                raise ValueError('Native LOD export failed')
            source = output / Path(exported).with_suffix('.glb')
            files = []
            for file in source.parent.glob(source.stem + '_LOD*.glb'):
                match = re.fullmatch(re.escape(source.stem) + r'_LOD(\d+)\.glb', file.name)
                if not match:
                    continue
                doc = glb_document(file)
                count = triangle_count(doc)
                if not 0 < count < original:
                    continue
                files.append((int(match[1]), file, count))
            if not runtime.current(force=True):
                raise ValueError('Game changed during LOD export')
            previous = original
            for index, file, count in sorted(files):
                if count >= previous:
                    continue
                relative_lod = prefix / path.with_name(path.stem + f'_LOD{index}.glb')
                destination = runtime.directory / 'assets' / relative_lod
                destination.parent.mkdir(parents=True, exist_ok=True)
                temporary = destination.with_suffix('.partial')
                shutil.copyfile(file, temporary)
                os.replace(temporary, destination)
                result['levels'].append({'level': index, 'triangles': count, 'relative': relative_lod.as_posix(),
                                         'path': '/asset/' + runtime.version + '/' + relative_lod.as_posix()})
                previous = count
        write_json(manifest, result)
        return result
